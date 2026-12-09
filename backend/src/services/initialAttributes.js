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

async function getAdminStatus(season) {
  const users = getCollection('User')
  const [total, claimed, drawing] = await Promise.all([
    users.countDocuments(participantRoles),
    users.countDocuments({ ...participantRoles, initialAttributesClaim: { $exists: true } }),
    users.countDocuments({ ...eligiblePlayers, initialAttributesDraw: { $exists: true } })
  ])
  return { config: getConfig(season), editable: canConfigure(season), total, claimed, drawing }
}

function playerResult(player) {
  return {
    claim: player?.initialAttributesClaim ?? null,
    draw: player?.initialAttributesDraw ?? null,
    attributes: player?.attributes ?? null
  }
}

async function getInitialAttributesStatus(seasonId, user) {
  const season = await getCollection('Season').findOne({ id: seasonId })
  if (user.role === 'admin') return getAdminStatus(season)

  const player = await getCollection('User').findOne({ ...participantRoles, id: user.userId })
  const config = getConfig(season)
  const eligible = player && player.status !== 'eliminated' && canConfigure(season)
  return {
    open: Boolean(eligible && (config.enabled || player.initialAttributesDraw)),
    mode: config.mode,
    ranges: config.ranges,
    rerolls: config.rerolls,
    version: config.version,
    ...playerResult(player)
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
    const result = await seasons.updateOne({
      id: seasonId, currentRound: 1, currentStage: season.currentStage, initialAttributesLocked: { $ne: true },
      'initialAttributeConfig.version': previous?.version ?? null
    }, { $set: updates })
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

function saveClaim(users, filter, attributes, automatic, options) {
  const claimedAt = new Date().toISOString()
  return users.findOneAndUpdate(filter, {
    $set: { initialAttributesClaim: { attributes, claimedAt, automatic }, attributes, updatedAt: claimedAt },
    $unset: { initialAttributesDraw: '' }
  }, { ...options, returnDocument: 'after' })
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
    if (player.initialAttributesClaim || player.initialAttributesDraw) return playerResult(player)

    const config = getConfig(season)
    if (!canConfigure(season) || !config.enabled) {
      throw new InitialAttributesError(409, 'INITIAL_ATTRIBUTES_CLOSED', '初始属性领取当前未开放')
    }
    if (version !== config.version) {
      throw new InitialAttributesError(409, 'INITIAL_RULE_CHANGED', '领取规则已更新，请查看新规则后再领取')
    }

    const attributes = drawAttributes(config)
    const undrawn = { ...filter, initialAttributesDraw: { $exists: false } }
    const draw = { id: randomUUID(), attributes, required: config.rerolls, used: 0 }
    const updated = config.rerolls === 0
      ? await saveClaim(users, undrawn, attributes, false, options)
      : await users.findOneAndUpdate(undrawn, { $set: { initialAttributesDraw: draw } }, {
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
    if (player.initialAttributesClaim || !canConfigure(season)) {
      throw new InitialAttributesError(409, 'INITIAL_ATTRIBUTES_CLOSED', '初始属性已锁定')
    }
    const draw = player.initialAttributesDraw
    if (!draw || draw.id !== drawId || draw.used !== used) {
      throw new InitialAttributesError(409, 'INITIAL_DRAW_CHANGED', '抽取进度已更新，请查看当前数字')
    }

    const key = attributeKeys[Math.floor(digit / 2)]
    const attributes = { ...draw.attributes, [key]: rerollDigit(draw.attributes[key], digit % 2 === 0 ? 10 : 1) }
    const next = { ...draw, attributes, used: used + 1 }
    const expected = { ...filter, 'initialAttributesDraw.id': drawId, 'initialAttributesDraw.used': used }
    const updated = next.used === draw.required
      ? await saveClaim(users, expected, attributes, false, options)
      : await users.findOneAndUpdate(expected, { $set: { initialAttributesDraw: next } }, {
        ...options, returnDocument: 'after'
      })
    if (updated) return playerResult(updated)
    throw new InitialAttributesError(409, 'INITIAL_DRAW_CHANGED', '抽取进度已更新，请查看当前数字')
  })
}

async function settleIncompleteInitialAttributes(season, options) {
  const config = getConfig(season)
  const users = getCollection('User')
  const filter = { ...eligiblePlayers, ...unclaimed }
  if (!config.enabled && !season.initialAttributesOpened) filter.initialAttributesDraw = { $exists: true }
  const players = await users.find(filter, options).toArray()
  for (const player of players) {
    const base = player.initialAttributesDraw?.attributes ?? drawAttributes(config)
    const attributes = Object.fromEntries(attributeKeys.map(key => [key, rerollDigit(base[key], 1)]))
    await saveClaim(users, { ...filter, id: player.id }, attributes, true, options)
  }
}

module.exports = {
  InitialAttributesError, serializePreseasonMutation, isPreseason,
  getInitialAttributesStatus, configureInitialAttributes, claimInitialAttributes,
  rerollInitialAttribute, settleIncompleteInitialAttributes
}
