const express = require('express')
const { auth, requireAdmin } = require('../middleware/auth')
const { generateId, logAction, getCurrentSeason, randomInt, ACTION_TYPES } = require('../utils/helpers')
const { getCollection } = require('../config/db')
const {
  computeAttrDelta, weightedRandomCard, addTrainingAttributes, invertDelta, claimPoolCard, persistDraw, poolCardDetails,
  performTrainingDraws
} = require('../services/trainingDrawService')
const TrainingCard = require('../models/TrainingCard')
const TrainingRecord = require('../models/TrainingRecord')
const TrainingCardPool = require('../models/TrainingCardPool')
const TrainingStatus = require('../models/TrainingStatus')
const Round = require('../models/Round')
const RoundTeamMember = require('../models/RoundTeamMember')
const User = require('../models/User')
const {
  queueTrainingMutation, roundScope, playerRecordsFilter, countDrawsByPlayer, poolSlotFilter, attributes,
  validDrawCount, roundDrawLimit, validAttributeChoice, attributeChoice, selfSelectChoice, pendingAttributeChoice, choiceDelta
} = require('../services/trainingMutationService')

// 确保自主特训卡存在（首次抽卡时创建）
async function ensureSelfSelectCard() {
  try {
    const existing = await TrainingCard.findOne({ type: 'self_select' })
    if (!existing) {
      const card = new TrainingCard({
        id: generateId(),
        name: '自主特训',
        type: 'self_select',
        description: '自由选择一项属性增加',
        effect: { selfSelect: 5 },
        weight: 8,
        enabled: true
      })
      await card.save()
      console.log('[Training] 已创建自主特训卡')
    }
  } catch (e) {
    console.warn('[Training] 初始化自主特训卡失败:', e.message)
  }
}

const router = express.Router()
const mutateTraining = handler => (req, res) => queueTrainingMutation(() => handler(req, res))

async function getRound(roundId, seasonRequest) {
  if (roundId) {
    if (typeof roundId !== 'string' && !Number.isInteger(roundId)) return null
    const value = String(roundId)
    const r = await Round.findOne({ id: value })
    if (r) return r
    // 兼容 round-1 / round_1 格式
    const match = value.match(/^(?:round[_-])?(\d+)$/)
    if (match) {
      const idx = parseInt(match[1])
      const season = await (seasonRequest ?? getCurrentSeason())
      if (season) {
        const r2 = await Round.findOne({ seasonId: season.id, index: idx }) ||
          await Round.findOne({ seasonId: season.id, roundIndex: idx })
        if (r2 && r2.index == null) r2.index = idx
        if (r2) return r2
        return { id: `round-${idx}`, index: idx }
      }
    }
    return null
  }
  const season = await (seasonRequest ?? getCurrentSeason())
  if (!season) return null
  return await Round.findOne({ seasonId: season.id, index: season.currentRound })
}

async function ensureDrawAllowed(req, res, actor, round, scope, season) {
  if (!actor || actor.role === 'admin' || actor.status === 'eliminated') {
    res.status(403).json({ success: false, error: '该账号无法参与排练抽卡', code: 'DRAW_NOT_ALLOWED' })
    return false
  }
  if (req.user.role !== 'admin' && actor.id !== req.user.userId) {
    res.status(403).json({ success: false, error: '只能为本人抽卡', code: 'FORBIDDEN' })
    return false
  }
  if (!(round instanceof Round)) {
    res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    return false
  }
  if (req.user.role !== 'admin') {
    if (round.index !== season?.currentRound || !round.trainingReleased) {
      res.status(403).json({ success: false, error: '训练尚未开放', code: 'TRAINING_NOT_RELEASED' })
      return false
    }
    const finished = await TrainingStatus.findOne({ roundId: { $in: scope }, playerId: actor.id, finished: true })
    if (finished) {
      res.status(409).json({ success: false, error: '你已确认训练结束', code: 'TRAINING_FINISHED' })
      return false
    }
  }
  return true
}

// 规范化effect，确保始终包含 vocal/dance/charm 三个字段
function normalizeEffect(eff) {
  const result = { vocal: 0, dance: 0, charm: 0 }
  if (eff) {
    if (typeof eff.vocal === 'number') result.vocal = eff.vocal
    if (typeof eff.dance === 'number') result.dance = eff.dance
    if (typeof eff.charm === 'number') result.charm = eff.charm
    if (typeof eff.selfSelect === 'number') result.selfSelect = eff.selfSelect
  }
  return result
}

// 规范化attributesAfter，确保始终包含 vocal/dance/charm 三个字段
function normalizeAttributesAfter(attrs) {
  return {
    vocal: (attrs && typeof attrs.vocal === 'number') ? attrs.vocal : 0,
    dance: (attrs && typeof attrs.dance === 'number') ? attrs.dance : 0,
    charm: (attrs && typeof attrs.charm === 'number') ? attrs.charm : 0
  }
}

// ===== GET /api/training/config - 获取训练配置 =====
router.get('/config', auth, async (req, res) => {
  try {
    const [season, round] = await Promise.all([getCurrentSeason(), getRound(req.query?.roundId)])
    if (!season) {
      return res.json({ drawsPerPlayer: 3, currentRound: 1, totalRounds: 3 })
    }
    const pool = round && await TrainingCardPool.findOne({ roundId: { $in: roundScope(round, req.query?.roundId) } })
    res.json({
      drawsPerPlayer: roundDrawLimit(round, pool, season),
      currentRound: season.currentRound || 1,
      totalRounds: season.totalRounds || 3
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '获取训练配置失败', code: 'SERVER_ERROR' })
  }
})

// ===== PUT /api/training/config - 更新训练配置 =====
router.put('/config', auth, requireAdmin, async (req, res) => {
  try {
    const { drawsPerPlayer, currentRound, totalRounds } = req.body

    if (drawsPerPlayer !== undefined && (typeof drawsPerPlayer !== 'number' || drawsPerPlayer < 1)) {
      return res.status(400).json({ success: false, error: 'drawsPerPlayer 必须 >= 1', code: 'INVALID_DRAWS' })
    }
    if (currentRound !== undefined && (typeof currentRound !== 'number' || currentRound < 1)) {
      return res.status(400).json({ success: false, error: 'currentRound 必须 >= 1', code: 'INVALID_ROUND' })
    }
    if (totalRounds !== undefined && (typeof totalRounds !== 'number' || totalRounds < 1 || totalRounds > 10)) {
      return res.status(400).json({ success: false, error: 'totalRounds 必须在 1-10 之间', code: 'INVALID_TOTAL_ROUNDS' })
    }

    const season = await getCurrentSeason()
    if (!season) {
      return res.status(500).json({ success: false, error: '赛季不存在', code: 'NO_SEASON' })
    }

    if (currentRound !== undefined && totalRounds !== undefined && currentRound > totalRounds) {
      return res.status(400).json({ success: false, error: 'currentRound 不能大于 totalRounds', code: 'ROUND_EXCEEDS_TOTAL' })
    }

    if (drawsPerPlayer !== undefined) season.trainingDrawsPerPlayer = drawsPerPlayer
    if (currentRound !== undefined) season.currentRound = currentRound
    if (totalRounds !== undefined) season.totalRounds = totalRounds
    season.updatedAt = new Date().toISOString()
    await season.save()

    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TRAINING_CONFIG, 'season', season.id,
      `更新训练配置: drawsPerPlayer=${season.trainingDrawsPerPlayer}, currentRound=${season.currentRound}, totalRounds=${season.totalRounds}`)

    res.json({
      drawsPerPlayer: season.trainingDrawsPerPlayer,
      currentRound: season.currentRound,
      totalRounds: season.totalRounds
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '更新训练配置失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/training/finish-status-all - 管理员查看所有选手训练结束状态 =====
router.get('/finish-status-all', auth, requireAdmin, async (req, res) => {
  try {
    const { roundId } = req.query
    const round = await getRound(roundId)
    const rId = round ? round.id : (roundId || 'default-round')
    const list = await TrainingStatus.find({ roundId: rId })
    res.json({ success: true, data: { roundId: rId, list: list.map((s) => ({ playerId: s.playerId, finished: !!s.finished, finishedAt: s.finishedAt || null })) } })
  } catch (e) {
    res.status(500).json({ success: false, error: '查询失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/training/finish - 选手确认训练结束 =====
router.post('/finish', auth, mutateTraining(async (req, res) => {
  try {
    const { roundId, finished } = req.body || {}
    const round = await getRound(roundId)
    if (!(round instanceof Round)) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const rId = round.id
    const rIdx = round.index
    const pid = req.user.userId
    const user = await User.findOne({ id: pid })
    if (!user || user.role === 'admin' || user.status === 'eliminated') {
      return res.status(403).json({ success: false, error: '该选手已被淘汰', code: 'ELIMINATED' })
    }
    const season = await getCurrentSeason()
    if (round.index !== season?.currentRound || !round.trainingReleased) {
      return res.status(403).json({ success: false, error: '该轮训练未开放', code: 'TRAINING_NOT_RELEASED' })
    }
    const wantFinish = finished !== false
    if (!wantFinish) return res.status(403).json({ success: false, error: '请联系管理员重新开放训练', code: 'FINISH_LOCKED' })
    const scope = roundScope(round, roundId)
    const records = await TrainingRecord.find(playerRecordsFilter(scope, pid))
    if (records.some(pendingAttributeChoice)) {
      return res.status(409).json({ success: false, error: '还有卡牌待选择属性', code: 'PENDING_SELF_SELECT' })
    }
    let st = await TrainingStatus.findOne({ roundId: { $in: scope }, playerId: pid })
    if (!st) {
      st = new TrainingStatus({
        id: generateId(), roundId: rId, roundIndex: rIdx, playerId: pid,
        finished: wantFinish, finishedAt: wantFinish ? new Date().toISOString() : null,
        createdAt: new Date().toISOString()
      })
    } else {
      st.finished = wantFinish
      st.finishedAt = wantFinish ? (st.finishedAt || new Date().toISOString()) : null
      st.updatedAt = new Date().toISOString()
    }
    await st.save()
    res.json({ success: true, data: { roundId: rId, finished: st.finished, finishedAt: st.finishedAt } })
  } catch (e) {
    console.error('Training finish error:', e)
    res.status(500).json({ success: false, error: '确认训练结束失败', code: 'SERVER_ERROR' })
  }
}))

// ===== GET /api/training/finish-status - 查询本人本轮训练结束状态 =====
router.get('/finish-status', auth, async (req, res) => {
  try {
    const { roundId } = req.query
    const round = await getRound(roundId)
    const rId = round ? round.id : (roundId || 'default-round')
    const pid = req.user.userId
    const st = await TrainingStatus.findOne({ roundId: rId, playerId: pid })
    res.json({ success: true, data: { roundId: rId, finished: !!(st && st.finished), finishedAt: st ? st.finishedAt : null } })
  } catch (e) {
    res.status(500).json({ success: false, error: '查询训练状态失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/training/finish-status/set - 管理员修改选手训练结束状态 =====
router.post('/finish-status/set', auth, requireAdmin, mutateTraining(async (req, res) => {
  try {
    const { roundId, playerId, finished } = req.body || {}
    if (!playerId) return res.status(400).json({ success: false, error: 'playerId 必填', code: 'MISSING_PARAM' })
    const round = await getRound(roundId)
    const rId = round ? round.id : (roundId || 'default-round')
    const rIdx = round ? round.index : null
    const wantFinish = finished !== false
    if (wantFinish && (await TrainingRecord.find(playerRecordsFilter(roundScope(round, roundId), playerId))).some(pendingAttributeChoice)) {
      return res.status(409).json({ success: false, error: '该选手还有卡牌待选择属性', code: 'PENDING_SELF_SELECT' })
    }
    let st = await TrainingStatus.findOne({ roundId: rId, playerId })
    if (!st) {
      st = new TrainingStatus({
        id: generateId(), roundId: rId, roundIndex: rIdx, playerId,
        finished: wantFinish, finishedAt: wantFinish ? new Date().toISOString() : null,
        createdAt: new Date().toISOString()
      })
    } else {
      st.finished = wantFinish
      st.finishedAt = wantFinish ? (st.finishedAt || new Date().toISOString()) : null
      st.updatedAt = new Date().toISOString()
    }
    await st.save()
    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TRAINING_CONFIG, 'training', rId,
      `${wantFinish ? '标记' : '取消'}选手 ${playerId} 训练结束`)
    res.json({ success: true, data: { roundId: rId, playerId, finished: st.finished, finishedAt: st.finishedAt } })
  } catch (e) {
    console.error('Set finish status error:', e)
    res.status(500).json({ success: false, error: '修改训练结束状态失败', code: 'SERVER_ERROR' })
  }
}))

// ===== GET /api/training/cards - 训练卡列表 =====
router.get('/cards', auth, async (req, res) => {
  try {
    let cards = await TrainingCard.find({})
    if (req.user.role !== 'admin') cards = cards.filter(c => c.enabled !== false)
    cards.sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    res.json({ success: true, data: cards, total: cards.length })
  } catch (e) {
    res.status(500).json({ success: false, error: '获取训练卡失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/training/cards/reset - 重置为预设训练卡 =====
router.post('/cards/reset', auth, requireAdmin, async (req, res) => {
  try {
    const presets = [
      { id: 'tc001', name: '声乐老师加课', type: 'vocal', description: '声乐老师单独辅导，Vocal大幅提升', effect: { vocal: 5 }, weight: 15, enabled: true },
      { id: 'tc002', name: '高强度舞蹈课', type: 'dance', description: '魔鬼训练，Dance能力大幅提升', effect: { dance: 5 }, weight: 15, enabled: true },
      { id: 'tc003', name: '镜头感爆发', type: 'charm', description: '突然开窍，Charm大幅提升', effect: { charm: 5 }, weight: 15, enabled: true },
      { id: 'tc004', name: '状态稳定', type: 'mixed', description: '状态良好，三项属性均有提升', effect: { vocal: 2, dance: 2, charm: 2 }, weight: 20, enabled: true },
      { id: 'tc005', name: '摆烂一天', type: 'event', description: '状态不佳，随机一项属性下降', effect: { randomOne: -4 }, weight: 10, enabled: true },
      { id: 'tc006', name: '黑马时刻', type: 'event', description: '潜力爆发，最低属性大幅提升', effect: { lowest: 6 }, weight: 10, enabled: true },
      { id: 'tc007', name: '全能特训', type: 'mixed', description: '全面训练，两项属性提升', effect: { randomTwo: 3 }, weight: 10, enabled: true },
      { id: 'tc008', name: '巅峰突破', type: 'event', description: '突破瓶颈，最高属性大幅提升', effect: { highest: 4 }, weight: 5, enabled: true },
      { id: 'tc009', name: '轻声吟唱', type: 'vocal', description: '轻声练习，Vocal小幅提升', effect: { vocal: 3 }, weight: 18, enabled: true },
      { id: 'tc010', name: '舞蹈基础', type: 'dance', description: '基础舞步练习，Dance小幅提升', effect: { dance: 3 }, weight: 18, enabled: true },
      { id: 'tc011', name: '表情管理', type: 'charm', description: '学习表情管理，Charm小幅提升', effect: { charm: 3 }, weight: 18, enabled: true },
      { id: 'tc012', name: '综合练习', type: 'mixed', description: '综合能力训练', effect: { vocal: 1, dance: 1, charm: 1 }, weight: 25, enabled: true },
      { id: 'tc013', name: '超级摆烂', type: 'event', description: '彻底休息，随机两项属性下降', effect: { randomTwo: -3 }, weight: 8, enabled: true },
      { id: 'tc014', name: '潜力觉醒', type: 'event', description: '潜力觉醒，最低属性中幅提升', effect: { lowest: 4 }, weight: 12, enabled: true },
      { id: 'tc015', name: '突破极限', type: 'event', description: '突破自身极限，最高属性中幅提升', effect: { highest: 3 }, weight: 10, enabled: true },
      { id: 'tc017', name: '数字魔方', type: 'event', description: '随机一项属性的十位与个位互换，37 可能变 73，73 也可能变 37', effect: { swapDigits: 1 }, weight: 4, enabled: true }
    ]
    const now = new Date().toISOString()
    await TrainingCard.deleteMany({})
    const created = await TrainingCard.insertMany(
      presets.map(p => new TrainingCard({ ...p, createdAt: now, updatedAt: now }))
    )
    res.json({ success: true, data: { resetCount: created.length, cards: created } })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '重置训练卡失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/training/cards/:id - 获取单张训练卡 =====
router.get('/cards/:id', auth, async (req, res) => {
  try {
    const card = await TrainingCard.findOne({ id: req.params.id })
    if (!card) return res.status(404).json({ success: false, error: '训练卡不存在', code: 'NOT_FOUND' })
    res.json({ success: true, data: card })
  } catch (e) {
    res.status(500).json({ success: false, error: '获取训练卡失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/training/cards - 新增训练卡 =====
router.post('/cards', auth, requireAdmin, async (req, res) => {
  try {
    const { name, type, description, effect, weight, enabled } = req.body
    if (!name) return res.status(400).json({ success: false, error: 'name 必填', code: 'INVALID_PARAMS' })
    if (effect?.attributeChoice !== undefined && !validAttributeChoice(effect.attributeChoice)) {
      return res.status(400).json({ success: false, error: '请选择至少两项候选属性，并填写有效的自选效果数值', code: 'INVALID_CHOICE' })
    }
    const card = new TrainingCard({
      id: generateId(), name, type: type || 'mixed', description: description || '',
      effect: effect || { vocal: 1 }, weight: typeof weight === 'number' ? weight : 10,
      enabled: enabled !== false, createdAt: new Date().toISOString()
    })
    await card.save()
    res.json({ success: true, data: card })
  } catch (e) {
    res.status(500).json({ success: false, error: '新增失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/training/cards/batch - 批量导入训练卡 =====
router.post('/cards/batch', auth, requireAdmin, async (req, res) => {
  try {
    const { cards, replace } = req.body || {}
    if (!Array.isArray(cards) || cards.length === 0) {
      return res.status(400).json({ success: false, error: 'cards 数组必填且不能为空', code: 'INVALID_PARAMS' })
    }
    if (cards.length > 1000) {
      return res.status(400).json({ success: false, error: '单次最多导入 1000 张卡牌', code: 'INVALID_PARAMS' })
    }
    const validTypes = ['vocal', 'dance', 'charm', 'mixed', 'event', 'self_select']
    const now = new Date().toISOString()
    const prepared = []
    for (let i = 0; i < cards.length; i++) {
      const item = cards[i]
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return res.status(400).json({ success: false, error: `第 ${i + 1} 项不是有效的卡牌`, code: 'INVALID_PARAMS' })
      }
      const name = typeof item.name === 'string' ? item.name.trim() : ''
      if (!name) {
        return res.status(400).json({ success: false, error: `第 ${i + 1} 张卡牌缺少名称`, code: 'INVALID_PARAMS' })
      }
      const type = validTypes.includes(item.type) ? item.type : 'mixed'
      const effect = item.effect && typeof item.effect === 'object' && !Array.isArray(item.effect) ? item.effect : {}
      if (effect.attributeChoice !== undefined && !validAttributeChoice(effect.attributeChoice)) {
        return res.status(400).json({ success: false, error: `第 ${i + 1} 张卡牌的选手抉择配置无效`, code: 'INVALID_CHOICE' })
      }
      const weight = Number(item.weight)
      if (!Number.isInteger(weight) || weight < 1 || weight > 100) {
        return res.status(400).json({ success: false, error: `第 ${i + 1} 张卡牌的抽卡权重须为 1–100 的整数`, code: 'INVALID_PARAMS' })
      }
      prepared.push({
        name,
        type,
        description: typeof item.description === 'string' ? item.description : '',
        effect,
        weight,
        enabled: item.enabled !== false,
        createdAt: now,
        updatedAt: now
      })
    }
    if (replace === true) await TrainingCard.deleteMany({})
    const created = await TrainingCard.insertMany(
      prepared.map(item => new TrainingCard({ ...item, id: generateId() }))
    )
    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TRAINING_CONFIG, 'trainingCard', 'batch', `${replace === true ? '覆盖' : '批量'}导入 ${created.length} 张训练卡`)
    res.json({ success: true, data: created, count: created.length })
  } catch (e) {
    console.error('批量导入训练卡失败:', e)
    res.status(500).json({ success: false, error: '批量导入失败', code: 'SERVER_ERROR' })
  }
})

// ===== PUT /api/training/cards/:id =====
router.put('/cards/:id', auth, requireAdmin, async (req, res) => {
  try {
    const card = await TrainingCard.findOne({ id: req.params.id })
    if (!card) return res.status(404).json({ success: false, error: '训练卡不存在', code: 'NOT_FOUND' })
    const choice = req.body.effect?.attributeChoice
    if (choice !== undefined && !validAttributeChoice(choice)) {
      return res.status(400).json({ success: false, error: '请选择至少两项候选属性，并填写有效的自选效果数值', code: 'INVALID_CHOICE' })
    }
    const fields = ['name', 'type', 'description', 'effect', 'weight', 'enabled']
    for (const f of fields) if (req.body[f] !== undefined) card[f] = req.body[f]
    card.updatedAt = new Date().toISOString()
    await card.save()
    res.json({ success: true, data: card })
  } catch (e) {
    res.status(500).json({ success: false, error: '更新失败', code: 'SERVER_ERROR' })
  }
})

// ===== DELETE /api/training/cards/:id =====
router.delete('/cards/:id', auth, requireAdmin, async (req, res) => {
  try {
    const collection = getCollection('TrainingCard')
    const result = await collection.deleteOne({ id: req.params.id })
    // 直接使用原生 MongoDB deleteOne，绕开 normalizeQuery，确保删除生效
    if (result.deletedCount === 0) {
      return res.status(404).json({ success: false, error: '训练卡不存在', code: 'NOT_FOUND' })
    }
    res.json({ success: true })
  } catch (e) {
    res.status(500).json({ success: false, error: '删除失败', code: 'SERVER_ERROR' })
  }
})

router.put('/round-quota', auth, requireAdmin, mutateTraining(async (req, res) => {
  try {
    const { roundId, drawsPerPlayer } = req.body || {}
    if (!validDrawCount(drawsPerPlayer)) {
      return res.status(400).json({ success: false, error: '每人抽卡上限必须为 1–9999 的整数', code: 'INVALID_DRAWS' })
    }
    const round = await getRound(roundId)
    if (!(round instanceof Round)) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const filter = { roundId: { $in: roundScope(round, roundId) } }
    const [records, players, pool] = await Promise.all([
      TrainingRecord.find(filter),
      User.find({ role: { $ne: 'admin' }, status: { $ne: 'eliminated' } }),
      TrainingCardPool.findOne(filter)
    ])
    const used = countDrawsByPlayer(records)
    if ([...used.values()].some(count => count > drawsPerPlayer)) {
      return res.status(409).json({ success: false, error: '已有选手抽卡超过这个张数', code: 'QUOTA_BELOW_USED' })
    }
    if (pool) {
      const required = players.reduce((sum, player) => sum + Math.max(0, drawsPerPlayer - (used.get(player.id) || 0)), 0)
      const available = await TrainingCardPool.countDocuments({ ...filter, drawnBy: null })
      if (required > available) {
        return res.status(409).json({ success: false, error: `卡池还需 ${required} 张，当前剩余 ${available} 张`, code: 'QUOTA_EXCEEDS_POOL' })
      }
    }
    await getCollection('Round').updateOne({ id: round.id }, { $set: { trainingDrawsPerPlayer: drawsPerPlayer } })
    await logAction(req.user.userId, req.user.name, req.user.role, ACTION_TYPES.TRAINING_CONFIG, 'round', round.id,
      `保存抽卡上限：每人可抽 ${drawsPerPlayer} 张`).catch(() => {})
    res.json({ success: true, data: { roundId: round.id, drawsPerPlayer } })
  } catch (error) {
    console.error('Round quota error:', error)
    res.status(500).json({ success: false, error: '保存本轮抽卡上限失败', code: 'SERVER_ERROR' })
  }
}))

const DEFAULT_CARD_DISPLAY = { mode: 'fixed', cardCount: 10 }
const MAX_DISPLAY_CARD_COUNT = 50

function validDisplayCardCount(value) {
  return Number.isInteger(value) && value >= 1 && value <= MAX_DISPLAY_CARD_COUNT
}

router.put('/card-display', auth, requireAdmin, mutateTraining(async (req, res) => {
  try {
    const { roundId, mode, cardCount } = req.body || {}
    if (!['fixed', 'player'].includes(mode) || !validDisplayCardCount(cardCount)) {
      return res.status(400).json({
        success: false, error: '请选择展示方式，并填写 1–50 之间的整数', code: 'INVALID_CARD_DISPLAY'
      })
    }
    const round = await getRound(roundId)
    if (!(round instanceof Round)) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const display = { mode, cardCount }
    await getCollection('Round').updateOne({ id: round.id }, { $set: { trainingCardDisplay: display } })
    res.json({ success: true, data: display })
  } catch (error) {
    console.error('Training card display error:', error)
    res.status(500).json({ success: false, error: '保存卡牌展示设置失败', code: 'SERVER_ERROR' })
  }
}))

// ===== 每轮有限卡池 =====
router.post('/pool/setup', auth, requireAdmin, mutateTraining(async (req, res) => {
  try {
    const { roundId, roundIndex, perPersonDrawCount, totalCards, counts } = req.body || {}
    const per = Number(perPersonDrawCount)
    if (!validDrawCount(per)) {
      return res.status(400).json({ success: false, error: '每人抽取数量必须为 1-9999 的整数', code: 'INVALID_PER' })
    }
    const roundInput = roundId ?? (roundIndex != null ? `round-${roundIndex}` : null)
    const round = await getRound(roundInput)
    if (!(round instanceof Round)) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const scope = roundScope(round, roundInput)
    const filter = { roundId: { $in: scope } }
    const poolCollection = getCollection('TrainingCardPool')
    const existing = await poolCollection.find(filter).toArray()
    if (existing.some(card => card.drawnBy)) {
      return res.status(409).json({ success: false, error: '本轮卡池已有抽取记录，撤销相关记录后才能重建', code: 'POOL_ALREADY_USED' })
    }
    const records = await TrainingRecord.find(filter)
    if ([...countDrawsByPlayer(records).values()].some(count => count > per)) {
      return res.status(409).json({ success: false, error: '已有选手抽卡超过这个张数', code: 'QUOTA_BELOW_USED' })
    }

    const alive = await User.countDocuments({ role: { $ne: 'admin' }, status: { $ne: 'eliminated' } })
    const cards = (await TrainingCard.find({})).filter(card => card.enabled !== false)
    if (!cards.length) return res.status(400).json({ success: false, error: '没有可用训练卡', code: 'NO_CARDS' })
    const cardMap = new Map(cards.map(card => [card.id, card]))
    const distribution = Array.isArray(counts) && counts.length
      ? counts.map(item => ({ card: cardMap.get(item?.cardId), count: Number(item?.count) }))
      : [{ card: null, count: Number(totalCards) }]
    if (distribution.some(({ card, count }) => !Number.isInteger(count) || count < 1 || (Array.isArray(counts) && counts.length && !card))) {
      return res.status(400).json({ success: false, error: '请填写有效卡牌和分配数量', code: 'INVALID_TOTAL' })
    }
    const total = distribution.reduce((sum, item) => sum + item.count, 0)
    if (total > 99999 || per * alive > total) {
      return res.status(400).json({ success: false, error: `卡池需要至少 ${per * alive} 张，最多 99999 张`, code: 'INVALID_POOL_SIZE' })
    }

    const flat = []
    for (const { card, count } of distribution) {
      for (let i = 0; i < count; i++) flat.push(card || weightedRandomCard(cards))
    }
    shuffle(flat, Math.random)
    const now = new Date().toISOString()
    const pool = flat.map((card, index) => ({
      id: generateId(), roundId: round.id, roundIndex: round.index, index: index + 1,
      perPersonDrawCount: per, totalCards: total, cardId: card.id, cardName: card.name,
      cardType: card.type, effect: card.effect || {}, drawnBy: null, gameId: req.gameId, createdAt: now
    }))
    await TrainingCardPool.deleteMany(filter)
    try {
      await TrainingCardPool.insertMany(pool)
      if (round.trainingDrawsPerPlayer !== per) {
        await getCollection('Round').updateOne({ id: round.id }, { $set: { trainingDrawsPerPlayer: per } })
      }
    } catch (error) {
      await TrainingCardPool.deleteMany(filter)
      if (existing.length) await poolCollection.insertMany(existing)
      throw error
    }
    await logAction(req.user.userId, req.user.name, req.user.role, ACTION_TYPES.TRAINING_CONFIG, 'round', round.id,
      `生成卡池：共 ${total} 张，每人可抽 ${per} 张`).catch(() => {})
    res.json({ success: true, data: { roundId: round.id, roundIndex: round.index, totalCards: total, perPersonDrawCount: per } })
  } catch (error) {
    console.error('Pool setup error:', error)
    res.status(500).json({ success: false, error: '生成卡池失败', code: 'SERVER_ERROR' })
  }
}))

function shuffle(items, random) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[items[i], items[j]] = [items[j], items[i]]
  }
}

function samplingRandom(seed) {
  if (!seed) return Math.random
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

router.get('/pool', auth, mutateTraining(async (req, res) => {
  try {
    const { roundId } = req.query
    const round = await getRound(roundId)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const scope = roundScope(round, roundId)
    const page = Math.max(1, parseInt(req.query.page) || 1)
    const pageSize = Math.max(0, parseInt(req.query.pageSize) || 0)
    const display = round.trainingCardDisplay ?? DEFAULT_CARD_DISPLAY
    const requestedSample = Number(req.query.sample)
    const isAdmin = req.user.role === 'admin'
    const sample = isAdmin
      ? Math.max(0, parseInt(req.query.sample) || 0)
      : (display.mode === 'player' && validDisplayCardCount(requestedSample) ? requestedSample : display.cardCount)
    const playerId = req.user.userId
    const [cards, records, season] = await Promise.all([
      TrainingCardPool.find({ roundId: { $in: scope } }),
      TrainingRecord.find(playerRecordsFilter(scope, playerId)),
      getCurrentSeason()
    ])
    cards.sort((a, b) => a.index - b.index)
    const unopened = cards.filter(card => !card.drawnBy)
    const mine = cards.filter(card => card.drawnBy === playerId)
    const perPersonDrawCount = roundDrawLimit(round, cards[0], season)
    const matching = req.query.filter === 'unopened' ? unopened : cards
    let visible
    if (sample > 0) {
      shuffle(unopened, samplingRandom(parseInt(req.query.seed) || 0))
      // 即使展示上限低于已抽张数，也为仍可训练的选手保留一个可抽卡位。
      const needsUnopenedSlot = unopened.length > 0 && records.length < perPersonDrawCount
      const ownVisible = mine.slice(0, needsUnopenedSlot ? sample - 1 : sample)
      visible = [...ownVisible, ...unopened.slice(0, sample - ownVisible.length)]
    } else {
      visible = pageSize ? matching.slice((page - 1) * pageSize, page * pageSize) : matching
    }
    const recordsByPoolId = new Map(records.filter(record => record.poolCardId).map(record => [record.poolCardId, record]))
    const legacyRecordsByIndex = new Map(records.filter(record => !record.poolCardId).map(record => [record.cardIndex, record]))
    const list = visible.map(card => {
      const ownCard = card.drawnBy === playerId
      const record = ownCard ? recordsByPoolId.get(card.id) || legacyRecordsByIndex.get(card.index) : null
      const pendingChoice = pendingAttributeChoice(record)
      return {
        index: card.index, drawn: !!card.drawnBy, mine: ownCard,
        drawnByName: card.drawnBy ? card.drawnByName : '',
        delta: record?.attrDelta || null,
        recordId: record?.id || null,
        pendingSelfSelect: !!pendingChoice,
        pendingChoice,
        card: ownCard || isAdmin ? poolCardDetails(card) : null
      }
    })
    res.json({
      success: true,
      data: {
        roundId: round.id, totalCards: cards.length, perPersonDrawCount, display,
        myDrawnCount: records.length, totalFiltered: sample > 0 ? unopened.length : matching.length,
        page, pageSize, cards: list
      }
    })
  } catch (error) {
    console.error('Pool get error:', error)
    res.status(500).json({ success: false, error: '获取卡池失败', code: 'SERVER_ERROR' })
  }
}))

router.post('/pool/draw', auth, mutateTraining(async (req, res) => {
  try {
    const { roundId, slotIndex, playerId, userId } = req.body || {}
    const pid = playerId || userId || req.user.userId
    if (typeof pid !== 'string') return res.status(400).json({ success: false, error: '选手 ID 无效', code: 'INVALID_PLAYER_ID' })
    const seasonRequest = getCurrentSeason()
    const [actor, round, season] = await Promise.all([
      User.findOne({ id: pid }), getRound(roundId, seasonRequest), seasonRequest
    ])
    const scope = roundScope(round, roundId)
    if (!(await ensureDrawAllowed(req, res, actor, round, scope, season))) return
    const index = Number(slotIndex)
    if (!Number.isInteger(index) || index < 1) {
      return res.status(400).json({ success: false, error: '缺少有效的卡牌序号', code: 'INVALID_SLOT' })
    }

    const slotFilter = { roundId: { $in: scope }, index }
    const [existing, records] = await Promise.all([
      TrainingCardPool.findOne(slotFilter), TrainingRecord.find(playerRecordsFilter(scope, pid))
    ])
    if (!existing) return res.status(404).json({ success: false, error: '卡牌不存在', code: 'CARD_NOT_FOUND' })
    const limit = roundDrawLimit(round, existing, season)
    let record = existing.drawnBy === pid && records.find(entry =>
      entry.poolCardId === existing.id || (!entry.poolCardId && entry.cardIndex === index && entry.cardId === existing.cardId)
    )
    let drawCount = records.length
    if (!record) {
      if (existing.drawnBy) {
        return res.status(409).json({ success: false, error: '该卡牌已被抽走，请刷新卡池', code: 'CARD_TAKEN' })
      }
      if (drawCount >= limit) {
        return res.status(409).json({ success: false, error: '已达本轮抽取上限', code: 'DRAW_LIMIT_REACHED' })
      }
      const card = await claimPoolCard({ ...slotFilter, id: existing.id }, actor)
      if (!card) return res.status(409).json({ success: false, error: '该卡牌已被抽走，请刷新卡池', code: 'CARD_TAKEN' })
      record = await persistDraw(round, actor, poolCardDetails(card), card)
      drawCount++
    }

    const pendingChoice = pendingAttributeChoice(record)
    res.json({
      success: true,
      data: {
        recordId: record.id, cardIndex: existing.index, card: poolCardDetails(existing),
        isSelfSelect: !!pendingChoice, pendingChoice,
        attrDelta: record.attrDelta, attributesAfter: actor.attributes,
        remainingDraws: Math.max(0, limit - drawCount), drawsTotal: limit
      }
    })
  } catch (error) {
    console.error('Pool draw error:', error)
    res.status(500).json({ success: false, error: '抽卡失败', code: 'SERVER_ERROR' })
  }
}))

router.post('/draw', auth, mutateTraining(async (req, res) => {
  try {
    const { roundId, roundIndex, round: roundNumber, playerId, userId } = req.body || {}
    const pid = playerId || userId || req.user.userId
    if (typeof pid !== 'string') return res.status(400).json({ success: false, error: '选手 ID 无效', code: 'INVALID_PLAYER_ID' })
    const index = roundIndex ?? roundNumber
    const roundInput = roundId ?? (index != null ? `round-${index}` : null)
    const seasonRequest = getCurrentSeason()
    const [actor, round, season] = await Promise.all([
      User.findOne({ id: pid }), getRound(roundInput, seasonRequest), seasonRequest
    ])
    const scope = roundScope(round, roundInput)
    if (!(await ensureDrawAllowed(req, res, actor, round, scope, season))) return
    const poolFilter = { roundId: { $in: scope } }
    const [pool, records] = await Promise.all([
      TrainingCardPool.findOne(poolFilter), TrainingRecord.find(playerRecordsFilter(scope, pid))
    ])
    const drawsTotal = roundDrawLimit(round, pool, season)
    if (records.length >= drawsTotal) {
      return res.status(409).json({ success: false, error: '已达训练上限', code: 'DRAW_LIMIT_REACHED' })
    }

    const poolCard = pool ? await claimPoolCard(poolFilter, actor) : null
    if (pool && !poolCard) {
      return res.status(409).json({ success: false, error: '本轮卡池已抽完', code: 'POOL_EXHAUSTED' })
    }
    let drawn
    if (poolCard) {
      drawn = poolCardDetails(poolCard)
    } else {
      await ensureSelfSelectCard()
      const cards = (await TrainingCard.find({})).filter(card => card.enabled !== false)
      if (!cards.length) return res.status(400).json({ success: false, error: '没有可用训练卡', code: 'NO_CARDS' })
      drawn = weightedRandomCard(cards)
    }

    const record = await persistDraw(round, actor, drawn, poolCard)
    logAction(pid, actor.name, req.user.role, ACTION_TYPES.TRAINING_DRAW, 'card', drawn.id, `抽到 ${drawn.name}`)
    const drawsUsed = records.length + 1
    const remainingDraws = Math.max(0, drawsTotal - drawsUsed)
    const attributesAfter = normalizeAttributesAfter(record.attributesAfter)
    res.json({
      success: true,
      data: {
        record: {
          id: record.id, userId: record.userId, userName: record.userName,
          cardId: record.cardId, cardName: record.cardName, cardType: record.cardType, cardIndex: record.cardIndex,
          effect: normalizeEffect(record.effect?.selfSelect ? record.effect : record.attrDelta),
          pendingChoice: pendingAttributeChoice(record),
          attributesAfter, round: record.roundIndex, createdAt: record.createdAt
        },
        user: { id: actor.id, name: actor.name, attributes: attributesAfter, trainingCount: drawsUsed, remainingDraws },
        remainingDraws, drawsUsed, drawsTotal
      }
    })
  } catch (error) {
    console.error('Training draw error:', error)
    res.status(500).json({ success: false, error: '抽卡失败', code: 'SERVER_ERROR' })
  }
}))

// ===== POST /api/training/apply-self-select - 自主特训卡选择属性 =====
router.post('/apply-self-select', auth, mutateTraining(async (req, res) => {
  try {
    const { recordId, selectedAttr } = req.body || {}
    if (typeof recordId !== 'string' || !recordId || !selectedAttr) {
      return res.status(400).json({ success: false, error: 'recordId 和 selectedAttr 必填', code: 'MISSING_PARAM' })
    }
    if (!attributes.includes(selectedAttr)) {
      return res.status(400).json({ success: false, error: 'selectedAttr 必须是 vocal/dance/charm', code: 'INVALID_PARAM' })
    }

    const record = await TrainingRecord.findOne({ id: recordId })
    if (!record) {
      return res.status(404).json({ success: false, error: '训练记录不存在', code: 'RECORD_NOT_FOUND' })
    }

    const playerId = record.playerId || record.userId
    if (req.user.role !== 'admin' && req.user.userId !== playerId) {
      return res.status(403).json({ success: false, error: '只能选择本人的训练属性', code: 'FORBIDDEN' })
    }
    const user = await User.findOne({ id: playerId })
    if (!user || user.status === 'eliminated' || user.role === 'admin') {
      return res.status(403).json({ success: false, error: '该选手无法选择训练属性', code: 'DRAW_NOT_ALLOWED' })
    }
    const effectChoice = attributeChoice(record.effect)
    if (!effectChoice) {
      return res.status(400).json({ success: false, error: '该记录不是自主特训卡', code: 'NOT_SELF_SELECT' })
    }

    const choice = selfSelectChoice(record)
    if (choice && choice !== selectedAttr) {
      return res.status(409).json({ success: false, error: '这张卡已选择属性', code: 'ALREADY_SELECTED' })
    }
    if (choice) {
      return res.json({
        success: true,
        data: { selectedAttr: choice, delta: record.attrDelta?.[choice] || 0, attrDelta: record.attrDelta, attributes: user.attributes }
      })
    }
    if (!effectChoice.attributes.includes(selectedAttr)) {
      return res.status(400).json({ success: false, error: '这张卡不能选择该属性', code: 'CHOICE_NOT_ALLOWED' })
    }
    const round = await getRound(record.roundId)
    const scope = roundScope(round, record.roundId)
    if (req.user.role !== 'admin') {
      const season = await getCurrentSeason()
      if (round?.index !== season?.currentRound || !round?.trainingReleased) {
        return res.status(403).json({ success: false, error: '该轮训练未开放，请联系管理员', code: 'TRAINING_NOT_RELEASED' })
      }
      if (await TrainingStatus.findOne({ roundId: { $in: scope }, playerId, finished: true })) {
        return res.status(409).json({ success: false, error: '训练已结束，请联系管理员', code: 'TRAINING_FINISHED' })
      }
    }
    const current = user.attributes || { vocal: 30, dance: 30, charm: 30 }
    const attrDelta = computeAttrDelta(record, user)
    for (const [key, amount] of Object.entries(choiceDelta(effectChoice, selectedAttr, current))) attrDelta[key] += amount
    const updatedAttributes = await addTrainingAttributes(playerId, attrDelta)
    try {
      record.attrDelta = attrDelta
      record.selectedAttribute = selectedAttr
      record.settledAt = new Date().toISOString()
      record.attributesAfter = updatedAttributes
      await record.save()
    } catch (error) {
      if ((await TrainingRecord.findOne({ id: record.id }))?.selectedAttribute !== selectedAttr) {
        await addTrainingAttributes(playerId, invertDelta(attrDelta))
        throw error
      }
    }
    res.json({ success: true, data: { selectedAttr, delta: attrDelta[selectedAttr], attrDelta, attributes: updatedAttributes } })
  } catch (e) {
    console.error('Apply self select error:', e)
    res.status(500).json({ success: false, error: '应用自主特训失败', code: 'SERVER_ERROR' })
  }
}))

// ===== 管理员补全排练 =====
async function autoCompleteTraining(req, res, randomCount) {
  try {
    const { roundId, roundIndex, round: roundNumber, userId, batchMode } = req.body || {}
    if (userId !== undefined && (typeof userId !== 'string' || !userId.trim())) {
      return res.status(400).json({ success: false, error: '选手 ID 无效', code: 'INVALID_PLAYER_ID' })
    }
    const index = roundIndex ?? roundNumber
    const supplied = roundId ?? (index != null ? `round-${index}` : null)
    const round = await getRound(supplied)
    if (!(round instanceof Round)) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const scope = roundScope(round, supplied)
    const poolFilter = { roundId: { $in: scope } }
    const completeRemaining = randomCount && batchMode === 'fill'
    const [season, pool, trainingCards, players] = await Promise.all([
      getCurrentSeason(), TrainingCardPool.findOne(poolFilter), TrainingCard.find({}),
      User.find({ role: { $ne: 'admin' }, status: 'active', ...(userId && { id: userId }) })
    ])
    if (userId && !players.length) return res.status(404).json({ success: false, error: '选手不存在或已无法训练', code: 'PLAYER_NOT_FOUND' })
    const limit = roundDrawLimit(round, pool, season)
    const cards = trainingCards.filter(card => card.enabled !== false)
    if (!pool && cards.length === 0) return res.status(400).json({ success: false, error: '没有可用训练卡', code: 'NO_CARDS' })
    const finished = randomCount && (batchMode === 'random' || completeRemaining)
      ? new Set((await TrainingStatus.find({ ...poolFilter, finished: true })).map(status => status.playerId))
      : new Set()
    const plans = []
    for (const player of players) {
      if (finished.has(player.id)) continue
      const used = await TrainingRecord.countDocuments(playerRecordsFilter(scope, player.id))
      const count = randomCount && !completeRemaining ? (used ? 0 : randomInt(1, limit)) : Math.max(0, limit - used)
      if (count > 0) plans.push({ player, count })
    }
    const required = plans.reduce((sum, plan) => sum + plan.count, 0)
    if (pool && required > await TrainingCardPool.countDocuments({ ...poolFilter, drawnBy: null })) {
      return res.status(409).json({ success: false, error: '本轮卡池剩余卡牌不足', code: 'POOL_EXHAUSTED' })
    }

    const results = []
    let totalDraws = 0
    for (const { player, count } of plans) {
      const records = await performTrainingDraws(round, player, count, pool ? poolFilter : null, cards)
      const draws = records.map(record => ({
        cardName: record.cardName,
        effect: normalizeEffect(record.attrDelta),
        pendingChoice: pendingAttributeChoice(record)
      }))
      totalDraws += records.length
      results.push({
        playerId: player.id, playerName: player.name, drawsCount: count, draws,
        finalAttributes: normalizeAttributesAfter(player.attributes)
      })
    }

    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TRAINING_CONFIG, 'training', round.id,
      `补全训练：处理 ${results.length} 位选手，共 ${totalDraws} 次抽卡`)
    if (randomCount) {
      return res.json({ success: true, data: {
        processedCount: results.length, totalDraws, skippedCount: players.length - results.length, results
      } })
    }
    const details = results.map(({ playerId, playerName, drawsCount }) => ({ playerId, playerName, drawsGenerated: drawsCount }))
    res.json({ success: true, data: { generatedCount: totalDraws, drawsPerPlayer: limit, details } })
  } catch (error) {
    console.error('Auto complete training error:', error)
    res.status(500).json({ success: false, error: '补全训练失败', code: 'SERVER_ERROR' })
  }
}

router.post('/auto-complete', auth, requireAdmin, mutateTraining((req, res) => autoCompleteTraining(req, res, false)))
router.post('/auto-complete-all', auth, requireAdmin, mutateTraining((req, res) => autoCompleteTraining(req, res, true)))

async function reverseTrainingRecords(records) {
  const recordCollection = getCollection('TrainingRecord')
  const poolCollection = getCollection('TrainingCardPool')
  let deletedCount = 0
  let releasedCards = 0
  const affectedUsers = new Set()
  for (const record of records) {
    const playerId = record.playerId || record.userId
    const user = playerId && await User.findOne({ id: playerId })
    const delta = record.attrDelta || record.effect || {}
    const count = record.countedTrainingDraw ? 1 : 0
    const query = { id: record.id }
    const round = await getRound(record.roundId)
    const scope = roundScope(round || { index: record.roundIndex }, record.roundId)
    const slotFilter = record.poolCardId
      ? { id: record.poolCardId, roundId: { $in: scope }, drawnBy: playerId }
      : poolSlotFilter(record, scope)
    if (user) await addTrainingAttributes(playerId, invertDelta(delta), -count)
    try {
      const deletion = await recordCollection.deleteOne(query)
      if (!deletion.deletedCount) {
        if (user) await addTrainingAttributes(playerId, delta, count)
        continue
      }
    } catch (error) {
      if (await recordCollection.findOne(query)) {
        if (user) await addTrainingAttributes(playerId, delta, count)
        throw error
      }
    }

    try {
      if (slotFilter) {
        const released = await poolCollection.updateOne(slotFilter, { $set: { drawnBy: null, drawnByName: '', drawnAt: null } })
        releasedCards += released.modifiedCount || 0
      }
    } catch (error) {
      if (!slotFilter || await poolCollection.findOne(slotFilter)) {
        await record.save()
        if (user) await addTrainingAttributes(playerId, delta, count)
        throw error
      }
    }
    if (user) affectedUsers.add(playerId)
    deletedCount++
  }
  return { deletedCount, affectedUsers: affectedUsers.size, releasedCards }
}

function trainingRecordRoundInput({ roundId, roundIndex, round }) {
  const value = roundId ?? round ?? roundIndex
  if (typeof value === 'number' || /^\d+$/.test(String(value))) return `round-${value}`
  return value
}

router.delete('/clear-user-records', auth, requireAdmin, mutateTraining(async (req, res) => {
  try {
    const supplied = trainingRecordRoundInput({ ...req.body, ...req.query })
    const round = await getRound(supplied)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const scope = roundScope(round, supplied)
    const playerId = req.query.userId || req.body?.userId
    const filter = playerId ? playerRecordsFilter(scope, playerId) : { roundId: { $in: scope } }
    const result = await reverseTrainingRecords(await TrainingRecord.find(filter))
    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TRAINING_CONFIG, 'training', round.id,
      `取消训练成果：删除 ${result.deletedCount} 条记录，回滚 ${result.affectedUsers} 位选手属性`)
    res.json({ success: true, data: result })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: '取消训练成果失败', code: 'SERVER_ERROR' })
  }
}))

// ===== GET /api/training/records - 训练记录列表（分页，支持时间筛选） =====
router.get('/records', auth, async (req, res) => {
  try {
    const { roundId, playerId, userId, cardId, cardType, page = 1, pageSize = 10, startTime, endTime } = req.query
    const pid = playerId || userId

    // roundId 可选：传了按该轮过滤；没传且指定了选手则返回该选手全部轮次记录；
    // 没传且未指定选手则默认当前轮（与统计接口保持一致）
    let roundFilter = null
    if (roundId) {
      const round = await getRound(roundId)
      if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
      roundFilter = { roundId: { $in: roundScope(round, roundId) } }
    } else if (!pid) {
      const round = await getRound()
      if (round) {
        roundFilter = { roundId: { $in: roundScope(round) } }
      }
    }

    const conditions = []
    if (roundFilter) conditions.push(roundFilter)
    if (pid) conditions.push({ $or: [{ playerId: pid }, { userId: pid }] })
    if (cardId) conditions.push({ cardId })
    if (cardType) conditions.push({ cardType })
    if (startTime || endTime) {
      const timeFilter = {}
      if (startTime) timeFilter.$gte = startTime
      if (endTime) timeFilter.$lte = endTime
      conditions.push({ createdAt: timeFilter })
    }
    const filter = conditions.length > 0 ? { $and: conditions } : {}

    const allRecords = await TrainingRecord.find(filter)
    allRecords.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))

    const currentPage = Math.max(1, parseInt(page) || 1)
    const currentPageSize = Math.max(1, parseInt(pageSize) || 10)
    const skip = (currentPage - 1) * currentPageSize
    const total = allRecords.length
    const totalPages = Math.ceil(total / currentPageSize) || 1
    const list = allRecords.slice(skip, skip + currentPageSize)

    // 补充用户信息
    const userIds = [...new Set(list.map(r => r.playerId).filter(Boolean))]
    const users = await User.find({ id: { $in: userIds } })
    const userMap = {}
    for (const u of users) userMap[u.id] = u

    const enriched = list.map(r => ({
      id: r.id,
      userId: r.userId || r.playerId,
      userName: r.userName || (userMap[r.playerId] ? userMap[r.playerId].name : r.playerId),
      cardId: r.cardId,
      cardName: r.cardName,
      cardType: r.cardType,
      cardIndex: r.cardIndex ?? null,
      pendingSelfSelect: pendingAttributeChoice(r) ? r.effect?.selfSelect ?? null : null,
      pendingChoice: pendingAttributeChoice(r),
      effect: normalizeEffect(r.attrDelta || r.effect),
      attributesAfter: normalizeAttributesAfter(r.attributesAfter),
      round: r.roundIndex,
      roundId: r.roundId,
      settledAt: r.settledAt,
      createdAt: r.createdAt
    }))

    console.log(`[GET /api/training/records] query:`, JSON.stringify(req.query), `filter:`, JSON.stringify(filter), `total:`, total, `returned:`, enriched.length)

    res.json({
      success: true,
      data: { list: enriched, total, page: currentPage, pageSize: currentPageSize, totalPages }
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '获取训练记录失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/training/stats - 训练统计（roundId 可选，缺省为当前轮）=====
router.get('/stats', auth, async (req, res) => {
  try {
    const { roundId } = req.query
    const round = roundId ? await getRound(roundId) : await getRound()
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const rId = round.id
    const frontRoundId = `round-${round.index}`

    // 兼容 roundId 查询：使用 DB UUID 和前端 roundId 两种格式
    const orConditions = [{ roundId: rId }]
    if (rId !== frontRoundId) {
      orConditions.push({ roundId: frontRoundId })
    }
    if (roundId && roundId !== rId && roundId !== frontRoundId) {
      orConditions.push({ roundId })
    }
    const filter = orConditions.length > 1 ? { $or: orConditions } : { roundId: rId }

    const teamFilter = [rId, frontRoundId].filter((v, i, arr) => v && arr.indexOf(v) === i)
    const teamQuery = teamFilter.length > 1 ? { $in: teamFilter } : teamFilter[0]

    const [records, allUsers, teamMembers] = await Promise.all([
      TrainingRecord.find(filter),
      User.find({ role: { $ne: 'admin' } }),
      RoundTeamMember.find({ roundId: teamQuery })
    ])

    const [season, pool] = await Promise.all([getCurrentSeason(), TrainingCardPool.findOne(filter)])
    const drawsPerPlayer = roundDrawLimit(round, pool, season)

    const players = allUsers.filter(u => u.role !== 'admin')
    const userMap = {}
    for (const u of players) userMap[u.id] = u
    const activePlayers = players.filter(u => u.status === 'active').length
    const playersInTeamSet = new Set((teamMembers || []).map(m => m.playerId))
    const playersInTeams = playersInTeamSet.size
    const playersNotInTeams = players.length - playersInTeams

    const totalTrainingCount = records.length
    const averageTrainingCount = players.length ? +(totalTrainingCount / players.length).toFixed(1) : 0

    // 每个选手的训练次数
    const playerDrawCount = {}
    for (const r of records) {
      playerDrawCount[r.playerId] = (playerDrawCount[r.playerId] || 0) + 1
    }
    const completedTrainingPlayers = Object.values(playerDrawCount).filter(c => c >= drawsPerPlayer).length
    const completionRate = players.length ? +((completedTrainingPlayers / players.length) * 100).toFixed(1) : 0

    // 训练类型分布
    const trainingDistribution = {}
    for (const r of records) {
      const type = r.cardType || 'mixed'
      trainingDistribution[type] = (trainingDistribution[type] || 0) + 1
    }

    // 进步最多的选手：按 attrDelta 总和计算
    const playerImprovement = {}
    for (const r of records) {
      const delta = r.attrDelta || r.effect || {}
      const sum = (delta.vocal || 0) + (delta.dance || 0) + (delta.charm || 0)
      playerImprovement[r.playerId] = (playerImprovement[r.playerId] || 0) + sum
    }
    const topImprovers = Object.entries(playerImprovement)
      .map(([userId, improvement]) => ({ userId, name: userMap[userId] ? userMap[userId].name : userId, improvement }))
      .sort((a, b) => b.improvement - a.improvement)
      .slice(0, 10)

    res.json({
      success: true,
      data: {
        totalPlayers: players.length,
        activePlayers,
        playersInTeams,
        playersNotInTeams,
        totalTrainingCount,
        averageTrainingCount,
        completedTrainingPlayers,
        completionRate,
        trainingDistribution,
        topImprovers
      }
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '获取训练统计失败', code: 'SERVER_ERROR' })
  }
})

// ===== 撤销训练记录 =====
router.delete('/records/user/:userId', auth, requireAdmin, mutateTraining(async (req, res) => {
  try {
    const supplied = trainingRecordRoundInput(req.query)
    const round = await getRound(supplied)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const { userId } = req.params
    const records = await TrainingRecord.find(playerRecordsFilter(roundScope(round, supplied), userId))
    const result = await reverseTrainingRecords(records)
    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TRAINING_CONFIG, 'trainingRecord', userId, `清空用户训练记录 ${result.deletedCount} 条`)
    res.json({ success: true, data: result })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: '清空训练记录失败', code: 'SERVER_ERROR' })
  }
}))

router.delete('/records/batch', auth, requireAdmin, mutateTraining(async (req, res) => {
  try {
    const { ids } = req.body || {}
    if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !id.trim())) {
      return res.status(400).json({ success: false, error: '请提供要撤销的记录 ID 列表', code: 'INVALID_PARAMS' })
    }
    const records = await TrainingRecord.find({ id: { $in: ids } })
    const result = await reverseTrainingRecords(records)
    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TRAINING_CONFIG, 'trainingRecord', 'batch', `批量撤销训练记录 ${result.deletedCount} 条`)
    res.json({ success: true, data: result })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: '批量撤销失败', code: 'SERVER_ERROR' })
  }
}))

router.delete('/records/:id', auth, requireAdmin, mutateTraining(async (req, res) => {
  try {
    const record = await TrainingRecord.findOne({ id: req.params.id })
    if (!record) return res.status(404).json({ success: false, error: '记录不存在', code: 'NOT_FOUND' })
    const result = await reverseTrainingRecords([record])
    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TRAINING_CONFIG, 'trainingRecord', record.playerId, `撤销训练记录 ${record.cardName}`)
    res.json({ success: true, data: result })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: '撤销失败', code: 'SERVER_ERROR' })
  }
}))

// ===== GET /api/training/history（roundId 必填）=====
router.get('/history', auth, async (req, res) => {
  try {
    const { roundId } = req.query
    if (!roundId) return res.status(400).json({ success: false, error: 'roundId 必填', code: 'MISSING_ROUND_ID' })
    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const rId = round.id

    // 兼容 roundId 查询：使用 DB UUID 和前端 roundId 两种格式
    const orConditions = [{ roundId: rId }]
    if (rId !== roundId) {
      orConditions.push({ roundId: roundId })
    }
    const query = orConditions.length > 1 ? { $or: orConditions } : { roundId: rId }

    const records = await TrainingRecord.find(query)
    records.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    res.json({ success: true, data: records, total: records.length })
  } catch (e) {
    res.status(500).json({ success: false, error: '获取历史失败', code: 'SERVER_ERROR' })
  }
})

module.exports = router
