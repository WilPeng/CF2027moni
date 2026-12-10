const db = require('../config/db')
const { generateId } = require('../utils/helpers')
const TrainingRecord = require('../models/TrainingRecord')
const { attributes, attributeChoice } = require('./trainingMutationService')

// 十位与个位互换：37 → 73，134 → 143，100 保持不变
function swapTensOnes(value) {
  const n = Math.max(0, Math.round(Number(value) || 0))
  const ones = n % 10
  const tens = Math.floor(n / 10) % 10
  return n + 9 * (ones - tens)
}

function computeAttrDelta(drawn, user) {
  const attrDelta = { vocal: 0, dance: 0, charm: 0 }
  const eff = drawn.effect || {}
  const cur = user && user.attributes ? user.attributes : { vocal: 30, dance: 30, charm: 30 }

  if (typeof eff.vocal === 'number') attrDelta.vocal = eff.vocal
  if (typeof eff.dance === 'number') attrDelta.dance = eff.dance
  if (typeof eff.charm === 'number') attrDelta.charm = eff.charm

  if (typeof eff.randomOne === 'number') {
    const keys = ['vocal', 'dance', 'charm']
    const k = keys[Math.floor(Math.random() * 3)]
    attrDelta[k] += eff.randomOne
  }

  if (typeof eff.randomTwo === 'number') {
    const keys = ['vocal', 'dance', 'charm']
    const shuffled = keys.slice().sort(() => Math.random() - 0.5)
    for (const k of shuffled.slice(0, 2)) attrDelta[k] += eff.randomTwo
  }

  if (typeof eff.lowest === 'number') {
    const k = Object.keys(cur).reduce((m, x) => cur[x] < cur[m] ? x : m, 'vocal')
    attrDelta[k] += eff.lowest
  }

  if (typeof eff.highest === 'number') {
    const k = Object.keys(cur).reduce((m, x) => cur[x] > cur[m] ? x : m, 'vocal')
    attrDelta[k] += eff.highest
  }

  // 倍数效果：根据当前属性值将倍数转换为加减值
  // delta = Math.round(current_value × (multiply - 1))
  if (typeof eff.multiply === 'number' && eff.multiply > 0) {
    const factor = eff.multiply - 1
    const keys = ['vocal', 'dance', 'charm']
    const k = keys[Math.floor(Math.random() * 3)]
    attrDelta[k] += Math.round(cur[k] * factor)
  }

  if (typeof eff.multiplyAll === 'number' && eff.multiplyAll > 0) {
    const factor = eff.multiplyAll - 1
    for (const k of ['vocal', 'dance', 'charm']) {
      attrDelta[k] += Math.round(cur[k] * factor)
    }
  }

  // 取整效果：随机一项属性向上/向下取整至指定倍数的整数，结算时转化为加减数量
  // 例：属性97，roundDown=30 → 向下取整至30的倍数=90，delta=90-97=-7
  //     roundUp=30 → 向上取整至30的倍数=120，delta=120-97=+23
  if (typeof eff.roundDown === 'number' && eff.roundDown > 0) {
    const keys = ['vocal', 'dance', 'charm']
    const k = keys[Math.floor(Math.random() * 3)]
    const m = Math.max(1, Math.floor(eff.roundDown))
    const newVal = Math.floor(cur[k] / m) * m
    attrDelta[k] += newVal - cur[k]
  }

  if (typeof eff.roundUp === 'number' && eff.roundUp > 0) {
    const keys = ['vocal', 'dance', 'charm']
    const k = keys[Math.floor(Math.random() * 3)]
    const m = Math.max(1, Math.floor(eff.roundUp))
    const newVal = Math.ceil(cur[k] / m) * m
    attrDelta[k] += newVal - cur[k]
  }

  // 均衡化：向三者均值靠拢，缩小属性差距
  // balance>0 时提高最低项、降低最高项各 balance 点；balance<0 时反向拉大差距
  if (typeof eff.balance === 'number' && eff.balance !== 0) {
    const keys = ['vocal', 'dance', 'charm']
    const sorted = keys.slice().sort((a, b) => cur[a] - cur[b])
    const minK = sorted[0]
    const maxK = sorted[2]
    const b = Math.max(-10, Math.min(10, eff.balance))
    attrDelta[minK] += b
    attrDelta[maxK] -= b
  }

  // 幸运加成：随机一项大幅提升
  if (typeof eff.lucky === 'number' && eff.lucky !== 0) {
    const keys = ['vocal', 'dance', 'charm']
    const k = keys[Math.floor(Math.random() * 3)]
    attrDelta[k] += eff.lucky
  }

  // 团队共振：三项等额提升（适合综合/队伍增益卡）
  if (typeof eff.teamAll === 'number' && eff.teamAll !== 0) {
    for (const k of ['vocal', 'dance', 'charm']) {
      attrDelta[k] += eff.teamAll
    }
  }

  // 数字互换：随机一项属性的十位与个位数字互换
  if (typeof eff.swapDigits === 'number' && eff.swapDigits !== 0) {
    const keys = ['vocal', 'dance', 'charm']
    const k = keys[Math.floor(Math.random() * 3)]
    attrDelta[k] += swapTensOnes(cur[k]) - (Number(cur[k]) || 0)
  }

  // 数字互换：三项属性的十位与个位数字全部互换
  if (typeof eff.swapDigitsAll === 'number' && eff.swapDigitsAll !== 0) {
    for (const k of ['vocal', 'dance', 'charm']) {
      attrDelta[k] += swapTensOnes(cur[k]) - (Number(cur[k]) || 0)
    }
  }

  return attrDelta
}

function weightedRandomCard(cards) {
  const totalWeight = cards.reduce((s, c) => s + (c.weight || 0), 0)
  let rand = Math.random() * totalWeight
  let drawn = cards[0]
  for (const c of cards) {
    if (rand < (c.weight || 0)) { drawn = c; break }
    rand -= (c.weight || 0)
  }
  return drawn
}

async function addTrainingAttributes(playerId, delta, count = 0) {
  const changes = { updatedAt: new Date().toISOString() }
  const updatedAttributes = {}
  for (const key of attributes) {
    updatedAttributes[key] = { $add: [
      { $ifNull: [`$attributes.${key}`, { $cond: [{ $eq: [{ $ifNull: ['$attributes', null] }, null] }, 30, 0] }] },
      delta[key] || 0
    ] }
  }
  changes.attributes = { $mergeObjects: ['$attributes', updatedAttributes] }
  if (count) changes.trainingCount = { $max: [0, { $add: [{ $ifNull: ['$trainingCount', 0] }, count] }] }
  const result = await db.getCollection('User').findOneAndUpdate({ id: playerId }, [{ $set: changes }], { returnDocument: 'after' })
  const user = result?.value !== undefined ? result.value : result
  if (!user) throw new Error('训练记录对应的选手不存在')
  return user.attributes
}

function invertDelta(delta) {
  return Object.fromEntries(attributes.map(key => [key, -(delta[key] || 0)]))
}

async function claimPoolCard(filter, actor) {
  const result = await db.getCollection('TrainingCardPool').findOneAndUpdate(
    { ...filter, drawnBy: null },
    { $set: { drawnBy: actor.id, drawnByName: actor.name, drawnAt: new Date().toISOString() } },
    { returnDocument: 'after', sort: { index: -1 } }
  )
  return result?.value !== undefined ? result.value : result
}

async function releaseClaimedCard(card, playerId) {
  if (card) await db.getCollection('TrainingCardPool').updateOne(
    { _id: card._id, drawnBy: playerId },
    { $set: { drawnBy: null, drawnByName: '', drawnAt: null } }
  )
}

async function persistDraw(round, actor, drawn, poolCard = null) {
  const effect = drawn.effect || {}
  const pendingChoice = attributeChoice(effect)
  const attrDelta = pendingChoice ? { vocal: 0, dance: 0, charm: 0 } : computeAttrDelta(drawn, actor)
  const record = new TrainingRecord({
    id: generateId(), roundId: round.id, roundIndex: round.index,
    userId: actor.id, userName: actor.name, playerId: actor.id,
    cardId: drawn.id, cardName: drawn.name, cardType: drawn.type,
    cardIndex: poolCard?.index ?? null, poolCardId: poolCard?.id ?? null,
    effect, attrDelta, countedTrainingDraw: true, createdAt: new Date().toISOString()
  })
  let attributesUpdated = false
  try {
    record.attributesAfter = await addTrainingAttributes(actor.id, attrDelta, 1)
    attributesUpdated = true
    await record.save()
    actor.attributes = record.attributesAfter
    return record
  } catch (error) {
    if (await TrainingRecord.findOne({ id: record.id })) return record
    if (attributesUpdated) await addTrainingAttributes(actor.id, invertDelta(attrDelta), -1)
    await releaseClaimedCard(poolCard, actor.id)
    throw error
  }
}

function poolCardDetails(card) {
  return { id: card.cardId, name: card.cardName, type: card.cardType, effect: card.effect || {} }
}

async function performTrainingDraws(round, player, count, poolFilter, cards) {
  const records = []
  for (let i = 0; i < count; i++) {
    const poolCard = poolFilter ? await claimPoolCard(poolFilter, player) : null
    if (poolFilter && !poolCard) throw new Error('本轮卡池剩余卡牌不足')
    const card = poolCard ? poolCardDetails(poolCard) : weightedRandomCard(cards)
    records.push(await persistDraw(round, player, card, poolCard))
  }
  return records
}

module.exports = {
  computeAttrDelta, swapTensOnes, weightedRandomCard, addTrainingAttributes, invertDelta, claimPoolCard, persistDraw, poolCardDetails,
  performTrainingDraws
}
