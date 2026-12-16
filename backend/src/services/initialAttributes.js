const { randomInt, randomUUID } = require('node:crypto')
const { getCollection, runBatch } = require('../config/db')

const attributeKeys = ['vocal', 'dance', 'charm']
const participantRoles = { role: { $in: ['player', 'captain'] } }
const eligiblePlayers = { ...participantRoles, status: { $ne: 'eliminated' } }
const unclaimed = { initialAttributesClaim: { $exists: false } }
const defaultConfig = {
  enabled: false,
  mode: 'random',
  ranges: Object.fromEntries(attributeKeys.map(key => [key, { min: 30, max: 80 }])),
  rerolls: 3,
  version: null
}

class InitialAttributesError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

let pending = Promise.resolve()

// Keep the window and player writes ordered on standalone MongoDB as well.
function serializePreseasonMutation(operation) {
  const result = pending.then(operation)
  pending = result.catch(() => {})
  return result
}

function isPreseason(season) {
  return season?.currentRound === 1 && ['setup', 'preparation'].includes(season.currentStage)
}

function canConfigure(season) {
  if (!season || season.initialAttributesLocked) return false
  // 正常赛前窗口，或管理员在赛程中途重新开放的补抽窗口
  return isPreseason(season) || season.initialAttributesReopened === true
}

function canAssign(season) {
  return isPreseason(season) && !season.initialAttributesLocked
}

function getConfig(season) {
  const saved = season.initialAttributeConfig
  if (!saved) return defaultConfig
  const ranges = Object.fromEntries(attributeKeys.map(key => {
    const { min, max } = saved.ranges[key]
    return [key, { min: Math.min(min, 99), max: Math.min(max, 99) }]
  }))
  return { ...defaultConfig, ...saved, ranges }
}

function validateConfig(input) {
  const { enabled, mode, ranges, rerolls = defaultConfig.rerolls } = input || {}
  if (typeof enabled !== 'boolean' || !['random', 'fixed'].includes(mode)) {
    throw new InitialAttributesError(400, 'INVALID_INITIAL_RULE', '请选择领取状态和分配方式')
  }
  if (!Number.isSafeInteger(rerolls) || rerolls < 0) {
    throw new InitialAttributesError(400, 'INVALID_INITIAL_REROLLS', '必用重抽次数须为非负整数')
  }

  const normalized = {}
  for (const key of attributeKeys) {
    const { min, max } = ranges?.[key] || {}
    if (!Number.isInteger(min) || !Number.isInteger(max) ||
        min < 0 || max > 99 || min > max || (mode === 'fixed' && min !== max)) {
      throw new InitialAttributesError(400, 'INVALID_INITIAL_RANGE', '起始属性须为 0 至 99 的整数，下限不得高于上限')
    }
    normalized[key] = { min, max }
  }
  return { enabled, mode, ranges: normalized, rerolls }
}

function playerDrawProgress(player, editable, reopened) {
  const { id, initialAttributesClaim: claim, initialAttributesDraw: draw } = player
  const name = player.name || id
  const redraw = reopened && claim?.automatic === true && player.initialAttributesReopenEligible === true
  if (editable && draw) {
    return { id, name, status: redraw ? 'redrawing' : 'drawing', used: draw.used, required: draw.required }
  }
  if (redraw) return { id, name, status: 'pending-redraw' }
  if (!claim) return { id, name, status: 'unstarted' }
  const source = claim.assignedByAdmin ? 'admin' : claim.automatic ? 'system' : 'player'
  return { id, name, status: 'locked', source }
}

async function getAdminStatus(season) {
  const players = await getCollection('User').find(participantRoles, {
    projection: { _id: 0, id: 1, name: 1, status: 1, attributes: 1, initialAttributesClaim: 1,
      initialAttributesDraw: 1, initialAttributesReopenEligible: 1, openingStageScore: 1 }
  }).toArray()
  players.sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id, 'zh-CN'))
  const active = players.filter(player => player.status !== 'eliminated')
  const editable = canConfigure(season)
  const assignable = canAssign(season)
  const reopened = Boolean(season?.initialAttributesReopened) && !season?.initialAttributesLocked
  const redrawCandidates = active.filter(player => player.initialAttributesClaim?.automatic === true).map(player => ({
    id: player.id,
    name: player.name,
    attributes: player.attributes ?? null,
    claimedAt: player.initialAttributesClaim?.claimedAt ?? null,
    selected: player.initialAttributesReopenEligible === true,
    drawing: Boolean(player.initialAttributesDraw)
  }))
  return {
    config: getConfig(season),
    editable,
    assignable,
    assignmentCandidates: assignable ? active.filter(player => !Object.hasOwn(player, 'initialAttributesClaim')).map(player => ({
      id: player.id, name: player.name, drawing: Boolean(player.initialAttributesDraw)
    })) : [],
    total: players.length,
    claimed: players.filter(player => Object.hasOwn(player, 'initialAttributesClaim')).length,
    drawing: active.filter(player => Object.hasOwn(player, 'initialAttributesDraw')).length,
    openingScoresDrawn: players.filter(({ openingStageScore: score }) => typeof score === 'number' && score >= 100 && score <= 300).length,
    redraw: redrawCandidates.filter(candidate => candidate.selected).length,
    redrawCandidates,
    playerProgress: active.map(player => playerDrawProgress(player, editable, reopened)),
    locked: Boolean(season?.initialAttributesLocked),
    reopened
  }
}

function playerResult(player) {
  return {
    claim: player?.initialAttributesClaim ?? null,
    draw: player?.initialAttributesDraw ?? null,
    attributes: player?.attributes ?? null,
    openingStageScore: player?.openingStageScore ?? null
  }
}

async function getInitialAttributesStatus(seasonId, user) {
  const season = await getCollection('Season').findOne({ id: seasonId })
  if (user.role === 'admin') return getAdminStatus(season)

  const users = getCollection('User')
  const filter = { ...participantRoles, id: user.userId }
  let player = await users.findOne(filter)
  if (player?.openingStageScore == null && (player?.initialAttributesClaim || player?.initialAttributesDraw)) {
    player = await serializePreseasonMutation(() => fillLegacyOpeningScore(users, filter))
  }
  const config = getConfig(season)
  const eligible = player && player.status !== 'eliminated' && canConfigure(season)
  const redraw = Boolean(player?.initialAttributesReopenEligible === true &&
    player?.initialAttributesClaim?.automatic === true)
  return {
    open: Boolean(eligible && (config.enabled || player.initialAttributesDraw)),
    mode: config.mode,
    ranges: config.ranges,
    rerolls: config.rerolls,
    version: config.version,
    ...playerResult(player),
    claim: redraw ? null : player?.initialAttributesClaim ?? null,
    redraw
  }
}

async function configureInitialAttributes(seasonId, input) {
  const rule = validateConfig(input)
  return serializePreseasonMutation(async () => {
    const seasons = getCollection('Season')
    const season = await seasons.findOne({ id: seasonId })
    if (!canConfigure(season)) {
      throw new InitialAttributesError(409, 'INITIAL_ATTRIBUTES_CLOSED', '本赛季的初始属性领取已结束')
    }
    const previous = season.initialAttributeConfig
    if ((input.version ?? null) !== (previous?.version ?? null)) {
      throw new InitialAttributesError(409, 'INITIAL_RULE_CHANGED', '领取规则已更新，请刷新后再修改')
    }
    const config = { ...rule, version: randomUUID() }
    const updates = { initialAttributeConfig: config }
    if (config.enabled) updates.initialAttributesOpened = true
    const filter = {
      id: seasonId,
      initialAttributesLocked: { $ne: true },
      'initialAttributeConfig.version': previous?.version ?? null
    }
    // 补抽开放时允许在赛程中途修改规则；正常赛前窗口仍绑定一公预先准备
    if (!season.initialAttributesReopened) {
      filter.currentRound = 1
      filter.currentStage = season.currentStage
    }
    const result = await seasons.updateOne(filter, { $set: updates })
    if (!result.matchedCount) {
      throw new InitialAttributesError(409, 'INITIAL_RULE_CHANGED', '领取状态已更新，请刷新后再修改')
    }
    return getAdminStatus({ ...season, initialAttributeConfig: config })
  })
}

function drawAttributes(config) {
  return Object.fromEntries(attributeKeys.map(key => {
    const { min, max } = config.ranges[key]
    return [key, randomInt(min, max + 1)]
  }))
}

function rerollDigit(value, scale) {
  const digit = Math.floor(value / scale) % 10
  const draw = randomInt(9)
  const replacement = draw < digit ? draw : draw + 1
  return value + (replacement - digit) * scale
}

function drawOpeningStageScore() {
  return randomInt(100, 301)
}

async function fillLegacyOpeningScore(users, filter, options) {
  const updated = await users.findOneAndUpdate({
    ...filter, openingStageScore: null,
    $or: [{ initialAttributesClaim: { $exists: true } }, { initialAttributesDraw: { $exists: true } }]
  }, { $set: { openingStageScore: drawOpeningStageScore() } }, { ...options, returnDocument: 'after' })
  return updated ?? users.findOne(filter, options)
}

function saveClaim(users, filter, attributes, automatic, options, openingStageScore, assignedByAdmin = false) {
  const claimedAt = new Date().toISOString()
  const claim = { attributes, claimedAt, automatic }
  if (assignedByAdmin) claim.assignedByAdmin = true
  return users.findOneAndUpdate(filter, {
    $set: { initialAttributesClaim: claim, attributes, openingStageScore, updatedAt: claimedAt },
    $unset: { initialAttributesDraw: '', initialAttributesReopenEligible: '' }
  }, { ...options, returnDocument: 'after' })
}

async function assignInitialAttributes(seasonId, input) {
  const { playerIds, version } = input || {}
  if (!Array.isArray(playerIds) || !playerIds.length || playerIds.some(id => typeof id !== 'string' || !id)) {
    throw new InitialAttributesError(400, 'INVALID_INITIAL_ASSIGNMENT', '请选择至少一位需要代抽的选手')
  }
  const ids = [...new Set(playerIds)]

  return serializePreseasonMutation(async () => {
    const seasons = getCollection('Season')
    const users = getCollection('User')
    const season = await runBatch(async options => {
      const current = await seasons.findOne({ id: seasonId }, options)
      if (!canAssign(current)) {
        throw new InitialAttributesError(409, 'INITIAL_ATTRIBUTES_CLOSED', '当前阶段无法代抽初始属性')
      }
      const config = getConfig(current)
      if (version !== config.version) {
        throw new InitialAttributesError(409, 'INITIAL_RULE_CHANGED', '领取规则已更新，请查看新规则后再代抽')
      }
      if (options.session) {
        await seasons.updateOne({ id: seasonId }, { $inc: { initialAttributeClaimSequence: 1 } }, options)
      }

      const filter = { ...eligiblePlayers, ...unclaimed }
      const players = await users.find({ ...filter, id: { $in: ids } }, options).toArray()
      const unavailable = () => new InitialAttributesError(
        409, 'INITIAL_ASSIGNMENT_CHANGED', '代抽名单已更新，请重新选择选手'
      )
      if (players.length !== ids.length) throw unavailable()

      for (const player of players) {
        const updated = await settleInitialAttributeDraw(users, filter, player, config, options, true)
        if (!updated) throw unavailable()
      }
      return current
    })

    return { settings: await getAdminStatus(season), assigned: ids.length }
  })
}

function mutatePlayerDraw(seasonId, userId, operation) {
  return serializePreseasonMutation(() => runBatch(async options => {
    const seasons = getCollection('Season')
    const users = getCollection('User')
    const playerFilter = { ...eligiblePlayers, id: userId }
    const player = await users.findOne(playerFilter, options)
    if (!player) {
      throw new InitialAttributesError(403, 'INITIAL_ATTRIBUTES_INELIGIBLE', '此参赛身份无法领取初始属性')
    }
    const season = await seasons.findOne({ id: seasonId }, options)
    if (options.session) {
      // Serialize draw writes with rule changes and the transition out of preseason.
      await seasons.updateOne({ id: seasonId }, { $inc: { initialAttributeClaimSequence: 1 } }, options)
    }
    return operation(player, season, users, { ...playerFilter, ...unclaimed }, options)
  }))
}

function claimInitialAttributes(seasonId, userId, version) {
  return mutatePlayerDraw(seasonId, userId, async (player, season, users, filter, options) => {
    const redraw = player.initialAttributesReopenEligible === true &&
      player.initialAttributesClaim?.automatic === true
    if ((player.initialAttributesClaim && !redraw) || player.initialAttributesDraw) {
      const current = player.openingStageScore == null
        ? await fillLegacyOpeningScore(users, { ...eligiblePlayers, id: userId }, options)
        : player
      return playerResult(current)
    }

    const config = getConfig(season)
    if (!canConfigure(season) || !config.enabled) {
      throw new InitialAttributesError(409, 'INITIAL_ATTRIBUTES_CLOSED', '初始属性领取当前未开放')
    }
    if (version !== config.version) {
      throw new InitialAttributesError(409, 'INITIAL_RULE_CHANGED', '领取规则已更新，请查看新规则后再领取')
    }

    const attributes = drawAttributes(config)
    const baseFilter = { ...filter }
    delete baseFilter.initialAttributesClaim
    const claimable = redraw
      ? { ...baseFilter, 'initialAttributesClaim.automatic': true, initialAttributesReopenEligible: true }
      : { ...filter, initialAttributesDraw: { $exists: false } }
    const draw = { id: randomUUID(), attributes, required: config.rerolls, used: 0 }
    const openingStageScore = player.openingStageScore ?? drawOpeningStageScore()
    const updated = config.rerolls === 0
      ? await saveClaim(users, claimable, attributes, false, options, openingStageScore)
      : await users.findOneAndUpdate(claimable, { $set: { initialAttributesDraw: draw, openingStageScore } }, {
        ...options, returnDocument: 'after'
      })
    if (updated) return playerResult(updated)

    const current = await users.findOne({ ...eligiblePlayers, id: userId }, options)
    if (current?.initialAttributesClaim || current?.initialAttributesDraw) return playerResult(current)
    throw new InitialAttributesError(403, 'INITIAL_ATTRIBUTES_INELIGIBLE', '此参赛身份无法领取初始属性')
  })
}

function rerollInitialAttribute(seasonId, userId, input) {
  const { drawId, digit, used } = input || {}
  if (!Number.isInteger(digit) || digit < 0 || digit >= attributeKeys.length * 2) {
    throw new InitialAttributesError(400, 'INVALID_INITIAL_DIGIT', '请选择要重抽的一位数字')
  }
  return mutatePlayerDraw(seasonId, userId, async (player, season, users, filter, options) => {
    const redraw = player.initialAttributesReopenEligible === true &&
      player.initialAttributesClaim?.automatic === true
    if ((player.initialAttributesClaim && !redraw) || !canConfigure(season)) {
      throw new InitialAttributesError(409, 'INITIAL_ATTRIBUTES_CLOSED', '初始属性已锁定')
    }
    const draw = player.initialAttributesDraw
    if (!draw || draw.id !== drawId || draw.used !== used) {
      throw new InitialAttributesError(409, 'INITIAL_DRAW_CHANGED', '抽取进度已更新，请查看当前数字')
    }

    const key = attributeKeys[Math.floor(digit / 2)]
    const attributes = { ...draw.attributes, [key]: rerollDigit(draw.attributes[key], digit % 2 === 0 ? 10 : 1) }
    const next = { ...draw, attributes, used: used + 1 }
    const baseFilter = { ...filter }
    delete baseFilter.initialAttributesClaim
    const expected = { ...baseFilter, 'initialAttributesDraw.id': drawId, 'initialAttributesDraw.used': used }
    const openingStageScore = player.openingStageScore ?? drawOpeningStageScore()
    const updated = next.used === draw.required
      ? await saveClaim(users, expected, attributes, false, options, openingStageScore)
      : await users.findOneAndUpdate(expected, { $set: { initialAttributesDraw: next, openingStageScore } }, {
        ...options, returnDocument: 'after'
      })
    if (updated) return playerResult(updated)
    throw new InitialAttributesError(409, 'INITIAL_DRAW_CHANGED', '抽取进度已更新，请查看当前数字')
  })
}

async function reopenInitialAttributes(seasonId, playerIds = []) {
  const requested = Array.isArray(playerIds)
    ? [...new Set(playerIds.filter(id => typeof id === 'string' && id))]
    : []
  if (!requested.length) {
    throw new InitialAttributesError(400, 'INITIAL_REDRAW_EMPTY', '请选择至少一位需要补抽的选手')
  }
  const requestedSet = new Set(requested)

  return serializePreseasonMutation(async () => {
    const seasons = getCollection('Season')
    const users = getCollection('User')
    const season = await seasons.findOne({ id: seasonId })
    if (!season) throw new InitialAttributesError(404, 'SEASON_NOT_FOUND', '赛季不存在')

    const candidates = await users.find({
      ...eligiblePlayers,
      'initialAttributesClaim.automatic': true
    }).toArray()
    const candidateIds = new Set(candidates.map(player => player.id))
    if (requested.some(id => !candidateIds.has(id))) {
      throw new InitialAttributesError(400, 'INITIAL_REDRAW_INVALID', '所选选手已不在可补抽名单中，请刷新后重试')
    }
    const selected = candidates.map(player => player.id).filter(id => requestedSet.has(id))
    const deselected = candidates.map(player => player.id).filter(id => !requestedSet.has(id))

    await runBatch(async options => {
      if (!season.initialAttributesReopened || season.initialAttributesLocked) {
        const config = { ...getConfig(season), enabled: true, version: randomUUID() }
        const result = await seasons.updateOne({ id: seasonId }, {
          $set: {
            initialAttributesLocked: false,
            initialAttributesReopened: true,
            initialAttributesReopenedAt: new Date().toISOString(),
            initialAttributesOpened: true,
            initialAttributeConfig: config
          }
        }, options)
        if (!result.matchedCount) {
          throw new InitialAttributesError(409, 'INITIAL_ATTRIBUTES_BUSY', '初始属性正在切换状态，请稍后重试')
        }
      }
      if (selected.length) {
        await users.updateMany({ id: { $in: selected } }, {
          $set: { initialAttributesReopenEligible: true }
        }, options)
      }
      if (deselected.length) {
        await users.updateMany({ id: { $in: deselected } }, {
          $unset: { initialAttributesReopenEligible: '', initialAttributesDraw: '' }
        }, options)
      }
    })

    const updated = await seasons.findOne({ id: seasonId })
    return getAdminStatus(updated)
  })
}

async function closeInitialAttributes(seasonId) {
  return serializePreseasonMutation(async () => {
    const seasons = getCollection('Season')
    const users = getCollection('User')
    const season = await seasons.findOne({ id: seasonId })
    if (!season) throw new InitialAttributesError(404, 'SEASON_NOT_FOUND', '赛季不存在')
    if (season.initialAttributesLocked && !season.initialAttributesReopened) {
      return getAdminStatus(season)
    }

    await runBatch(async options => {
      // 补抽结束时，仍未抽取的选手按规则自动锁定，避免出现没有初始属性的选手
      await settleIncompleteInitialAttributes(season, options)
      await users.updateMany({ initialAttributesReopenEligible: true }, {
        $unset: { initialAttributesReopenEligible: '', initialAttributesDraw: '' }
      }, options)
      await users.updateMany({ initialAttributesDraw: { $exists: true } }, {
        $unset: { initialAttributesDraw: '' }
      }, options)
      await seasons.updateOne({ id: seasonId }, {
        $set: { initialAttributesLocked: true, initialAttributesReopened: false }
      }, options)
    })

    const updated = await seasons.findOne({ id: seasonId })
    return getAdminStatus(updated)
  })
}

async function settleIncompleteInitialAttributes(season, options) {
  const config = getConfig(season)
  const users = getCollection('User')
  const filter = { ...eligiblePlayers, ...unclaimed }
  if (!config.enabled && !season.initialAttributesOpened) filter.initialAttributesDraw = { $exists: true }
  const players = await users.find(filter, options).toArray()
  for (const player of players) {
    await settleInitialAttributeDraw(users, filter, player, config, options)
  }
}

function settleInitialAttributeDraw(users, filter, player, config, options, assignedByAdmin = false) {
  const base = player.initialAttributesDraw?.attributes ?? drawAttributes(config)
  const attributes = Object.fromEntries(attributeKeys.map(key => [key, rerollDigit(base[key], 1)]))
  return saveClaim(users, { ...filter, id: player.id }, attributes, true, options,
    player.openingStageScore ?? drawOpeningStageScore(), assignedByAdmin)
}

module.exports = {
  InitialAttributesError, serializePreseasonMutation, isPreseason,
  getInitialAttributesStatus, configureInitialAttributes, assignInitialAttributes, claimInitialAttributes,
  rerollInitialAttribute, settleIncompleteInitialAttributes,
  reopenInitialAttributes, closeInitialAttributes, drawOpeningStageScore
}
