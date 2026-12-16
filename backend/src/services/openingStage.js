const { randomInt, randomUUID } = require('node:crypto')
const { getCollection } = require('../config/db')
const { drawOpeningStageScore, isPreseason, serializePreseasonMutation } = require('./initialAttributes')
const { stageImageData } = require('./teamStagePhotos')

const FLIP_MS = 850
const DRAW_MS = 2800
const DIGIT_MS = 2240
const CUE_MS = 450
const digits = ['hundreds', 'tens', 'units']
const defaultAbstention = { min: 5, max: 15 }
const stages = () => getCollection('OpeningStage')
const photos = () => getCollection('OpeningStagePhoto')

class OpeningStageError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
    this.code = 'OPENING_STAGE'
  }
}

function assert(condition, message, status = 409) {
  if (!condition) throw new OpeningStageError(status, message)
}

function phase(stage, now) {
  if (!stage?.players) return 'draft'
  const match = stage.match
  if (!match) return 'select'
  if (!match.leftAt) return 'left'
  if (!match.right) return 'rolling'
  if (now < match.stopAt + DRAW_MS) return 'stopping'
  if (!match.rightAt) return 'right'
  if (now < match.rightAt + FLIP_MS || !match.starts.units || now < match.starts.units + DIGIT_MS) return 'votes'
  return stage.history.length * 2 + 2 === stage.players.length ? 'complete' : 'between'
}

async function guardOpeningStageProgress(seasonId, options) {
  const stage = await stages().findOne({ _id: seasonId }, options)
  assert(!stage?.players || phase(stage, Date.now()) === 'complete', '请先完成初舞台 1V1 PK，再进入正式赛程')
}

function activeRoster() {
  return getCollection('User').find({
    role: { $in: ['player', 'captain'] }, status: { $ne: 'eliminated' }
  }, {
    projection: { _id: 0, id: 1, name: 1, attributes: 1, initialAttributesClaim: 1, initialAttributesDraw: 1,
      openingStageScore: 1, initialAttributesReopenEligible: 1 },
    sort: { name: 1, id: 1 }
  }).toArray()
}

function pendingAttributes(season, players) {
  return players.filter(player => player.initialAttributesDraw || player.initialAttributesReopenEligible ||
    (season.initialAttributesOpened && !season.initialAttributesLocked && !player.initialAttributesClaim)).length
}

function draft(seasonId) {
  return { _id: seasonId, version: null, photoRefs: [], keywords: [], abstention: defaultAbstention }
}

function drawVotes(leftWeight, rightWeight, abstention) {
  const absent = randomInt(abstention.min * 10, abstention.max * 10 + 1)
  const valid = 1000 - absent
  let left = 0
  for (let vote = 0; vote < valid; vote++) {
    if (randomInt(leftWeight + rightWeight) < leftWeight) left++
  }
  left = Math.max(100, Math.min(valid - 100, left))
  return [left, valid - left]
}

function publicStage(stage, now = Date.now()) {
  const state = phase(stage, now)
  if (state === 'draft') return { status: 'draft' }
  const { match, history, players } = stage
  const completed = ['between', 'complete'].includes(state) ? [...history, match] : history
  const used = new Set(history.flatMap(pair => [pair.left, pair.right]))
  const byId = new Map(players.map(player => [player.cardId, player]))
  const ranking = completed.flatMap(pair => [pair.left, pair.right].map((id, side) => ({
    id, name: byId.get(id).name, votes: pair.votes[side]
  }))).sort((a, b) => b.votes - a.votes).map((player, index) => ({ ...player, rank: index + 1 }))

  const cards = players.map(({ cardId: id, keyword, name }) => {
    const revealed = used.has(id) || (match?.left === id && !!match.leftAt) || (match?.right === id && !!match.rightAt)
    return {
      id, keyword, ...(revealed ? { name } : {}),
      used: used.has(id) || (match?.left === id) || (match?.right === id && state !== 'stopping')
    }
  })
  const active = match && {
    left: match.left, leftAt: match.leftAt, right: match.right, rightAt: match.rightAt, stopAt: match.stopAt,
    pool: players.filter(player => !used.has(player.cardId) && player.cardId !== match.left).map(player => player.cardId),
    starts: match.starts,
    displays: match.votes?.map(votes => Array.from(String(votes), (value, i) => match.starts[digits[i]] ? value : '?').join('')),
    abstained: ['between', 'complete'].includes(state) ? 1000 - match.votes[0] - match.votes[1] : null
  }
  return { status: state === 'complete' ? 'complete' : 'live', phase: state, cards, active, ranking,
    matchNumber: history.length + (match ? 1 : 0), serverNow: now }
}

async function view(season, stage, admin, roster) {
  const data = publicStage(stage)
  if (!admin) return data
  const management = { version: stage.version, editable: data.status === 'draft' && isPreseason(season) }
  if (data.status === 'draft') {
    const players = roster ?? await activeRoster()
    const stored = new Map(stage.keywords.map(row => [row.playerId, row.keyword]))
    const imageIds = new Set(stage.photoRefs.map(row => row.playerId))
    const order = new Map(stage.keywords.map((row, index) => [row.playerId, index]))
    Object.assign(management, {
      players: players.slice().sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity))
        .map(({ id, name }) => ({ id, name, keyword: stored.get(id) ?? '', hasPhoto: imageIds.has(id) })),
      abstention: stage.abstention,
      pendingAttributes: pendingAttributes(season, players)
    })
  }
  return { ...data, management }
}

async function getOpeningStage(season, admin) {
  return view(season, await stages().findOne({ _id: season.id }) ?? draft(season.id), admin)
}

function configure(stage, roster, { keywords, abstention }) {
  assert(Array.isArray(keywords) && keywords.length === roster.length, '请为每位选手填写一个关键词', 400)
  const remaining = new Set(roster.map(player => player.id))
  const labels = new Set()
  stage.keywords = keywords.map(row => {
    const playerId = row?.playerId
    const keyword = typeof row?.keyword === 'string' ? row.keyword.trim() : ''
    const label = keyword.normalize('NFKC').toLowerCase()
    assert(remaining.delete(playerId) && keyword && [...keyword].length <= 40 && !labels.has(label),
      '选手必须一一对应，关键词不能重复，每个关键词限 40 字', 400)
    labels.add(label)
    return { playerId, keyword }
  })
  const { min, max } = abstention ?? {}
  assert(Number.isInteger(min) && Number.isInteger(max) && min >= 0 && max <= 80 && min <= max,
    '弃权率须为 0 至 80 的整数百分比，且下限不得高于上限', 400)
  stage.abstention = { min, max }
}

async function launch(season, stage, roster) {
  assert(roster.length >= 2 && roster.length % 2 === 0, '初舞台需要至少两位选手，且人数为偶数')
  assert(!pendingAttributes(season, roster), '还有选手的初始属性未锁定')
  const byId = new Map(roster.map(player => [player.id, player]))
  const byPhoto = new Map(stage.photoRefs.map(photo => [photo.playerId, photo.id]))
  assert(stage.keywords.length === roster.length && stage.keywords.every(({ playerId }) => byId.has(playerId)),
    '参赛名单有变动，请重新保存关键词')
  assert(roster.every(player => byPhoto.has(player.id)), '请上传每位选手的初舞台定装照')

  stage.players = []
  for (const { playerId, keyword } of stage.keywords) {
    const player = byId.get(playerId)
    let score = player.openingStageScore
    if (score == null) {
      const users = getCollection('User')
      await users.updateOne({ id: playerId, openingStageScore: { $exists: false } },
        { $set: { openingStageScore: drawOpeningStageScore() } })
      score = (await users.findOne({ id: playerId })).openingStageScore
    }
    const { charm = 0, vocal = 0, dance = 0 } = player.initialAttributesClaim?.attributes ?? player.attributes ?? {}
    const weight = Math.max(1, Math.round(2 * charm + vocal + dance + score))
    stage.players.push({ cardId: randomUUID(), keyword, name: player.name, photoId: byPhoto.get(playerId), weight })
  }
  stage.match = null
  stage.history = []
}

function runMatch(stage, input, now) {
  const state = phase(stage, now)
  const { match, history, players } = stage
  const cue = now + CUE_MS
  switch (input.action) {
    case 'select': {
      const used = new Set(history.flatMap(pair => [pair.left, pair.right]))
      assert(state === 'select' && players.some(card => card.cardId === input.cardId && !used.has(card.cardId)),
        '请选择一张未出场的关键词卡')
      stage.match = { left: input.cardId, right: null, leftAt: null, rightAt: null, stopAt: null, starts: {} }
      break
    }
    case 'flip-left':
      assert(state === 'left', '请先选定左侧关键词')
      match.leftAt = cue
      break
    case 'stop': {
      assert(state === 'rolling' && now >= match.leftAt + FLIP_MS, '请等待对手抽取开始')
      const used = new Set(history.flatMap(pair => [pair.left, pair.right]))
      const pool = players.filter(card => card.cardId !== match.left && !used.has(card.cardId))
      match.right = pool[randomInt(pool.length)].cardId
      match.stopAt = cue
      break
    }
    case 'flip-right': {
      assert(state === 'right', '请等待对手抽取结束')
      match.rightAt = cue
      const weights = [match.left, match.right].map(id => players.find(card => card.cardId === id).weight)
      match.votes = drawVotes(...weights, stage.abstention)
      break
    }
    case 'reveal-digit': {
      assert(state === 'votes' && now >= match.rightAt + FLIP_MS, '请先翻开两位选手')
      const position = digits.findIndex(digit => !match.starts[digit])
      assert(position >= 0 && input.digit === digits[position] &&
        (position === 0 || now >= match.starts[digits[position - 1]] + DIGIT_MS), '请按百位、十位、个位依次揭晓')
      match.starts[input.digit] = cue
      break
    }
    case 'next':
      assert(state === 'between', '请等待双方票数揭晓完毕')
      history.push(match)
      stage.match = null
      break
    default:
      throw new OpeningStageError(400, '无效的初舞台操作')
  }
}

function mutateOpeningStage(seasonId, version, input) {
  return serializePreseasonMutation(async () => {
    const season = await getCollection('Season').findOne({ id: seasonId })
    assert(season && isPreseason(season), '初舞台仅可在一公开始前操作')
    const stage = await stages().findOne({ _id: seasonId }) ?? draft(seasonId)
    assert(stage.version === version, '初舞台已更新，请确认当前状态后重试')
    const expected = stage.version
    let roster
    const newPhotos = []
    let previousPhotoIds = []
    if (['configure', 'photos', 'launch'].includes(input.action)) {
      assert(!stage.players, '初舞台开始后，关键词、照片和规则已锁定')
      roster = await activeRoster()
      if (input.action === 'configure') configure(stage, roster, input)
      if (input.action === 'launch') await launch(season, stage, roster)
      if (input.action === 'photos') {
        const eligible = new Set(roster.map(player => player.id))
        const assigned = new Set()
        const refs = input.assignments.map(({ playerId, image }) => {
          assert(eligible.has(playerId), '选手不存在或已离开参赛名单', 404)
          assert(!assigned.has(playerId), '同一批次中每位选手只能分配一张照片', 400)
          assigned.add(playerId)
          const id = randomUUID()
          newPhotos.push({ _id: id, seasonId, image })
          return { playerId, id }
        })
        previousPhotoIds = stage.photoRefs.filter(row => assigned.has(row.playerId)).map(row => row.id)
        stage.photoRefs = [...stage.photoRefs.filter(row => !assigned.has(row.playerId)), ...refs]
        try {
          await photos().insertMany(newPhotos)
        } catch (error) {
          await photos().deleteMany({ _id: { $in: newPhotos.map(photo => photo._id) } })
          throw error
        }
      }
    } else {
      assert(stage.players, '初舞台尚未开始')
      runMatch(stage, input, Date.now())
    }

    stage.version = randomUUID()
    if (expected === null) {
      try {
        await stages().insertOne(stage)
      } catch (error) {
        if (error.code !== 11000) throw error
        if (newPhotos.length) await photos().deleteMany({ _id: { $in: newPhotos.map(photo => photo._id) } })
        throw new OpeningStageError(409, '初舞台已更新，请确认当前状态后重试')
      }
    } else {
      const result = await stages().replaceOne({ _id: seasonId, version: expected }, stage)
      if (!result.matchedCount && newPhotos.length) {
        await photos().deleteMany({ _id: { $in: newPhotos.map(photo => photo._id) } })
      }
      assert(result.matchedCount, '初舞台已更新，请确认当前状态后重试')
    }
    if (previousPhotoIds.length) await photos().deleteMany({ _id: { $in: previousPhotoIds } })
    return view(season, stage, true, roster)
  })
}

async function getOpeningPhoto(seasonId, id, admin) {
  const stage = await stages().findOne({ _id: seasonId })
  let key
  if (!stage?.players) {
    if (admin) key = stage?.photoRefs.find(row => row.playerId === id)?.id
  } else {
    const revealed = publicStage(stage).cards.find(card => card.id === id)?.name
    if (revealed) key = stage.players.find(player => player.cardId === id)?.photoId
  }
  if (!key) return null
  const saved = await photos().findOne({ _id: key, seasonId })
  if (!saved) return null
  return stageImageData(Buffer.isBuffer(saved.image) ? saved.image : Buffer.from(saved.image.value()))
}

module.exports = {
  OpeningStageError, getOpeningStage, mutateOpeningStage, getOpeningPhoto, guardOpeningStageProgress,
  drawVotes, publicStage
}
