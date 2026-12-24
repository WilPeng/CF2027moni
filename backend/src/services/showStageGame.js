const { createHash, randomInt } = require('node:crypto')
const { getCollection } = require('../config/db')
const { roundIds } = require('./performanceMutation')
const { SHOW_GAME_MODES, BALLOON_GAME_RULES, showGameKey } = require('./showStageGameConfig')

const strategyRanges = { safe: [30, 50], balanced: [20, 70], gamble: [0, 100] }

const pickRecord = ({ mode, value, score }) => ({ mode, value, score })
const collection = () => getCollection('ShowGamePlay')

function gameRecordId({ roundId, kind, stageId, playerId, mode }) {
  const key = JSON.stringify([roundId, kind, stageId, playerId, mode])
  return createHash('sha256').update(key).digest('hex')
}

function readValue(value, max) {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw Object.assign(new Error('玩法成绩超出可提交的范围'), { status: 400 })
  }
  return value
}

const normalize = (value, min, max) => Math.round(100 * Math.max(0, Math.min(1, (value - min) / (max - min))))

function calculateShowGame(mode, { value, tier }, random = randomInt) {
  const balloonRules = BALLOON_GAME_RULES.get(mode)
  if (balloonRules) {
    return { value: readValue(value, balloonRules.maxValue), score: normalize(value, 0, balloonRules.fullScore) }
  }
  switch (mode) {
    case 'random': {
      const rolled = random(0, 101)
      return { value: rolled, score: rolled }
    }
    case 'strategy': {
      if (!Object.hasOwn(strategyRanges, tier)) {
        throw Object.assign(new Error('请选择可用的策略档位'), { status: 400 })
      }
      const [min, max] = strategyRanges[tier]
      const rolled = random(min, max + 1)
      return { value: rolled, score: rolled }
    }
    case 'pointer': return { value: readValue(value, 100), score: value }
    case 'speed': return { value: readValue(value, 500), score: normalize(value, 0, 100) }
    case 'reflex': return { value: readValue(value, 60000), score: 100 - normalize(value, 150, 1000) }
    case 'memory': return { value: readValue(value, 86400), score: 100 - normalize(value, 10, 120) }
    case 'bomb': return { value: readValue(value, 8), score: normalize(value, 0, 8) }
    case 'spot_diff': return { value: readValue(value, 90), score: 100 - normalize(value, 5, 90) }
    case 'math': return { value: readValue(value, 100), score: normalize(value, 0, 20) }
    default: throw Object.assign(new Error('该舞台未配置玩法'), { status: 400 })
  }
}

async function loadShowGameContributions(round, shows) {
  const records = await collection().find({ roundId: { $in: roundIds(round) } }).toArray()
  const currentModes = new Map((shows ?? []).map(show => [show.kind, show.gameMode]))
  const scores = new Map()
  for (const { kind, stageId, playerId, mode, score } of records) {
    if (!shows || currentModes.get(kind) === mode) scores.set(showGameKey(kind, stageId, playerId), { mode, score })
  }
  return scores
}

async function getShowGame(scope) {
  const record = await collection().findOne({ _id: gameRecordId(scope) })
  return record ? pickRecord(record) : null
}

async function writeShowGame(scope, payload) {
  const previous = await getShowGame(scope)
  if (previous) return previous
  const _id = gameRecordId(scope)
  const record = { _id, ...scope, ...calculateShowGame(scope.mode, payload), createdAt: new Date().toISOString() }
  await collection().updateOne({ _id }, { $setOnInsert: record }, { upsert: true })
  return getShowGame(scope)
}

module.exports = {
  SHOW_GAME_MODES, showGameKey, calculateShowGame, loadShowGameContributions, getShowGame, writeShowGame
}
