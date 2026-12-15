const express = require('express')
const router = express.Router()
const { auth, requireAdmin } = require('../middleware/auth')
const { logAction, ACTION_TYPES, getCurrentSeason } = require('../utils/helpers')
const eliminationService = require('../services/eliminationService')
const { withRoundMutation } = require('../services/performanceMutation')

async function mutateEliminationRound(roundIndex, operation) {
  const round = (await eliminationService.resolveRoundDetail(roundIndex))?.round
  if (!round) throw new Error('未找到淘汰轮次')
  return withRoundMutation(round, () => operation(round))
}

async function manualEliminate(params) {
  const index = params.round ?? (await getCurrentSeason())?.currentRound
  if (!index) return eliminationService.manualEliminate(params)
  return mutateEliminationRound(index, async round => {
    if (await eliminationService.getStageEliminationPlan(round)) {
      throw Object.assign(new Error('请在舞台工作区设置暂别舞台，或在现场 PK 裁定淘汰'), { status: 409 })
    }
    return eliminationService.manualEliminate(params)
  })
}

// ====================== 接口 1: GET /api/elimination/stats - 获取淘汰统计 ======================

router.get('/stats', auth, async (req, res) => {
  try {
    const roundIndex = req.query.round !== undefined ? parseInt(req.query.round) : undefined
    const stats = await eliminationService.getEliminationStats(roundIndex)
    res.json(stats)
  } catch (e) {
    console.error('Get elimination stats error:', e)
    res.status(500).json({ success: false, error: '获取淘汰统计失败', code: 'SERVER_ERROR' })
  }
})

// ====================== 接口 2: GET /api/elimination?round= - 获取当前淘汰名单 ======================

router.get('/', auth, async (req, res) => {
  try {
    const roundIndex = req.query.round !== undefined ? parseInt(req.query.round) : undefined
    const list = await eliminationService.getEliminationList(roundIndex)
    res.json({ success: true, data: list })
  } catch (e) {
    console.error('Get elimination list error:', e)
    res.status(500).json({ success: false, error: '获取淘汰名单失败', code: 'SERVER_ERROR' })
  }
})

// ====================== 接口 3: GET /api/elimination/history - 获取完整淘汰历史 ======================

router.get('/history', auth, requireAdmin, async (req, res) => {
  try {
    const history = await eliminationService.getEliminationHistory()
    res.json({ success: true, data: history })
  } catch (e) {
    console.error('Get elimination history error:', e)
    res.status(500).json({ success: false, error: '获取淘汰历史失败', code: 'SERVER_ERROR' })
  }
})

// ====================== 接口 4: GET /api/elimination/ranking - 获取排名列表 ======================

router.get('/ranking', auth, requireAdmin, async (req, res) => {
  try {
    const roundIndex = req.query.round !== undefined ? parseInt(req.query.round) : undefined
    const result = await eliminationService.getRankingList(roundIndex)
    res.json(result)
  } catch (e) {
    console.error('Get ranking error:', e)
    res.status(500).json({ success: false, error: '获取排名列表失败', code: 'SERVER_ERROR' })
  }
})

// ====================== 接口 5: GET /api/elimination/candidates - 获取淘汰候选选手 ======================

router.get('/candidates', auth, requireAdmin, async (req, res) => {
  try {
    const { roundId } = req.query
    if (!roundId) {
      return res.status(400).json({ success: false, error: '缺少 roundId 参数', code: 'MISSING_PARAM' })
    }
    const candidates = await eliminationService.getEliminationCandidates(roundId)
    res.json({ success: true, data: candidates })
  } catch (e) {
    console.error('Get candidates error:', e)
    res.status(500).json({ success: false, error: e.message || '获取候选选手失败', code: 'SERVER_ERROR' })
  }
})

// ====================== 接口 6: POST /api/elimination/manual - 手动批量淘汰 ======================

router.post('/manual', auth, requireAdmin, async (req, res) => {
  try {
    const { userIds, playerIds, reason, round } = req.body
    const ids = Array.isArray(userIds) && userIds.length > 0 ? userIds : (Array.isArray(playerIds) ? playerIds : [])
    if (ids.length === 0) {
      return res.status(400).json({ success: false, error: '请选择要淘汰的选手', code: 'NO_IDS' })
    }

    const result = await manualEliminate({ userIds: ids, playerIds: ids, reason, round })

    try {
      await logAction(req.user.userId, req.user.name, req.user.role,
        ACTION_TYPES.ELIMINATION || 'ELIMINATION',
        'elimination', result.round ? `round-${result.round}` : '',
        `手动淘汰 ${result.eliminatedCount} 位选手（第 ${result.round} 轮）`)
    } catch (logErr) { console.warn(logErr) }

    res.json({
      success: true,
      data: {
        round: result.round,
        eliminatedList: result.eliminatedList,
        eliminatedCount: result.eliminatedCount,
        failedList: result.failedList,
        failedCount: result.failedCount
      }
    })
  } catch (e) {
    console.error('Manual elimination error:', e)
    res.status(e.status ?? 500).json({ success: false, error: e.message || '手动淘汰失败', code: 'MANUAL_ELIMINATION_FAILED' })
  }
})

// ====================== 接口 7: POST /api/elimination/restore/:userId - 恢复被淘汰选手 ======================

async function handleRestore(req, res) {
  try {
    const userId = req.params.userId
    const result = await eliminationService.restorePlayer(userId)

    try {
      await logAction(req.user.userId, req.user.name, req.user.role,
        'RESTORE', 'user', userId, `恢复选手 ${result.name}`)
    } catch (logErr) { console.warn(logErr) }

    res.json({ success: true, data: result })
  } catch (e) {
    console.error('Restore player error:', e)
    if (e.message === '用户不存在') {
      return res.status(404).json({ success: false, error: '用户不存在', code: 'NOT_FOUND' })
    }
    res.status(500).json({ success: false, error: '恢复失败', code: 'SERVER_ERROR' })
  }
}

router.post('/restore/:userId', auth, requireAdmin, handleRestore)
router.patch('/restore/:userId', auth, requireAdmin, handleRestore)

// ====================== 危险名单与 PK 淘汰 ======================

// POST /api/elimination/danger/confirm - 确认危险名单（管理员）
router.post('/danger/confirm', auth, requireAdmin, async (req, res) => {
  try {
    const { round, playerIds } = req.body
    if (typeof round !== 'number' || round < 1) {
      return res.status(400).json({ success: false, error: 'round 必填', code: 'INVALID_ROUND' })
    }
    const result = await eliminationService.confirmDangerList(round, playerIds)
    try {
      await logAction(req.user.userId, req.user.name, req.user.role,
        ACTION_TYPES.ELIMINATION || 'ELIMINATION', 'elimination', `round-${round}`,
        `确认危险名单 ${result.confirmedPlayerIds.length} 人（第 ${round} 轮）`)
    } catch (logErr) { console.warn(logErr) }
    res.json({ success: true, data: result })
  } catch (e) {
    console.error('Confirm danger list error:', e)
    res.status(400).json({ success: false, error: e.message || '确认危险名单失败', code: 'SERVER_ERROR' })
  }
})

// GET /api/elimination/danger?round= - 获取危险名单状态
router.get('/danger', auth, async (req, res) => {
  try {
    const roundIndex = req.query.round !== undefined ? parseInt(req.query.round) : undefined
    if (!roundIndex) return res.status(400).json({ success: false, error: '缺少 round 参数', code: 'MISSING_PARAM' })
    const isAdmin = req.user.role === 'admin'
    const result = await eliminationService.getDangerStatus(roundIndex, isAdmin)
    res.json({ success: true, data: result })
  } catch (e) {
    console.error('Get danger status error:', e)
    res.status(500).json({ success: false, error: '获取危险名单失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/elimination/danger/reorder - 手动调整危险名单顺序
router.post('/danger/reorder', auth, requireAdmin, async (req, res) => {
  try {
    const body = req.body || {}
    let roundIndex = body.round !== undefined ? parseInt(body.round) : (body.roundIndex !== undefined ? parseInt(body.roundIndex) : undefined)
    if (roundIndex === undefined || Number.isNaN(roundIndex)) {
      const season = await getCurrentSeason()
      roundIndex = season ? season.currentRound : undefined
    }
    const ordered = Array.isArray(body.orderedPlayerIds) ? body.orderedPlayerIds : []
    const status = await eliminationService.reorderDangerList(roundIndex, ordered)
    res.json({ success: true, data: status })
  } catch (e) {
    console.error('Reorder danger error:', e)
    res.status(400).json({ success: false, error: e.message || '调整顺序失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/elimination/danger/pk-size - 调整每场 PK 人数（2~10）
router.post('/danger/pk-size', auth, requireAdmin, async (req, res) => {
  try {
    const body = req.body || {}
    let roundIndex = body.round !== undefined ? parseInt(body.round) : (body.roundIndex !== undefined ? parseInt(body.roundIndex) : undefined)
    if (roundIndex === undefined || Number.isNaN(roundIndex)) {
      const season = await getCurrentSeason()
      roundIndex = season ? season.currentRound : undefined
    }
    const status = await eliminationService.setPkSize(roundIndex, body.pkSize)
    try {
      await logAction(req.user.userId, req.user.name, req.user.role,
        ACTION_TYPES.ELIMINATION || 'ELIMINATION', 'elimination', `round-${roundIndex}`,
        `调整 PK 人数为 ${status.pkSize} 人`)
    } catch (logErr) { console.warn(logErr) }
    res.json({ success: true, data: status })
  } catch (e) {
    console.error('Set PK size error:', e)
    res.status(400).json({ success: false, error: e.message || '调整 PK 人数失败', code: 'SERVER_ERROR' })
  }
})

// GET /api/elimination/pk/queue?round= - 获取 PK 队列
router.get('/pk/queue', auth, async (req, res) => {
  try {
    const roundIndex = req.query.round !== undefined ? parseInt(req.query.round) : undefined
    if (!roundIndex) return res.status(400).json({ success: false, error: '缺少 round 参数', code: 'MISSING_PARAM' })
    const queue = await eliminationService.getPkQueue(roundIndex, req.user.role === 'admin')
    res.json({ success: true, data: queue })
  } catch (e) {
    console.error('Get PK queue error:', e)
    res.status(500).json({ success: false, error: '获取 PK 队列失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/elimination/pk/propose - 选手提交 PK 申请（队首挑战者 + 2 对手，不选属性）
router.post('/pk/propose', auth, async (req, res) => {
  try {
    const { round, challengerId, opponentIds } = req.body
    if (typeof round !== 'number' || round < 1) {
      return res.status(400).json({ success: false, error: 'round 必填', code: 'INVALID_ROUND' })
    }
    const pk = await mutateEliminationRound(round, () => eliminationService.proposePk(round, {
      challengerId,
      opponentIds,
      proposerId: req.user.userId
    }))
    try {
      await logAction(req.user.userId, req.user.name, req.user.role,
        ACTION_TYPES.ELIMINATION || 'ELIMINATION', 'elimination', `round-${round}`,
        `选手提交 PK 申请：${pk.players.map(p => p.playerName).join('、')}`)
    } catch (logErr) { console.warn(logErr) }
    res.json({ success: true, data: eliminationService.hidePkPopularity(pk) })
  } catch (e) {
    console.error('Propose PK error:', e)
    res.status(400).json({ success: false, error: e.message || '提交 PK 申请失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/elimination/pk/start - 发起 PK（管理员：从申请发起或直接发起，选属性）
router.post('/pk/start', auth, requireAdmin, async (req, res) => {
  try {
    const { round, pkId, challengerId, opponentIds, attribute } = req.body
    if (typeof round !== 'number' || round < 1) {
      return res.status(400).json({ success: false, error: 'round 必填', code: 'INVALID_ROUND' })
    }
    const pk = await mutateEliminationRound(round, () => eliminationService.startPk(round, {
      pkId,
      challengerId,
      opponentIds,
      attribute
    }))
    try {
      await logAction(req.user.userId, req.user.name, req.user.role,
        ACTION_TYPES.ELIMINATION || 'ELIMINATION', 'elimination', `round-${round}`,
        `发起 PK（第${pk.pkIndex}场，属性${pk.attribute}）：${pk.players.map(p => p.playerName).join('、')}`)
    } catch (logErr) { console.warn(logErr) }
    res.json({ success: true, data: pk })
  } catch (e) {
    console.error('Start PK error:', e)
    res.status(400).json({ success: false, error: e.message || '发起 PK 失败', code: 'SERVER_ERROR' })
  }
})

// GET /api/elimination/pk/history?round= - 获取该轮全部 PK 记录（选手端脱敏属性与投票中票数）
router.get('/pk/history', auth, async (req, res) => {
  try {
    const roundIndex = req.query.round !== undefined ? parseInt(req.query.round) : undefined
    if (!roundIndex) return res.status(400).json({ success: false, error: '缺少 round 参数', code: 'MISSING_PARAM' })
    const isAdmin = req.user.role === 'admin'
    const history = await eliminationService.getPkHistory(roundIndex, isAdmin)
    res.json({ success: true, data: history })
  } catch (e) {
    console.error('Get PK history error:', e)
    res.status(500).json({ success: false, error: '获取 PK 记录失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/elimination/pk/reveal-digit - 逐位揭晓 PK 得票（百/十/个）
router.post('/pk/reveal-digit', auth, requireAdmin, async (req, res) => {
  try {
    const { pkId, playerId, digit, revealed } = req.body || {}
    const data = await eliminationService.revealPkVoteDigit(pkId, playerId, digit, revealed)
    res.json({ success: true, data })
  } catch (e) {
    console.error('Reveal PK digit error:', e)
    res.status(400).json({ success: false, error: e.message || '揭晓失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/elimination/pk/:pkId/vote - 生成 PK 投票（1000 评审三选一）
router.post('/pk/:pkId/vote', auth, requireAdmin, async (req, res) => {
  try {
    const pk = await eliminationService.generatePkVotes(req.params.pkId)
    res.json({ success: true, data: pk })
  } catch (e) {
    console.error('Generate PK vote error:', e)
    res.status(400).json({ success: false, error: e.message || '生成 PK 投票失败', code: 'SERVER_ERROR' })
  }
})

// GET /api/elimination/pk/:pkId - 获取 PK 详情（含投票结果）
router.get('/pk/:pkId', auth, async (req, res) => {
  try {
    const pk = await eliminationService.getPkDetail(req.params.pkId, req.user.role === 'admin')
    res.json({ success: true, data: pk })
  } catch (e) {
    console.error('Get PK detail error:', e)
    res.status(500).json({ success: false, error: '获取 PK 详情失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/elimination/pk/:pkId/resolve - 裁定 PK 结果（安全/待定/淘汰）
router.post('/pk/:pkId/resolve', auth, requireAdmin, async (req, res) => {
  try {
    const { roundIndex } = await eliminationService.getPkDetail(req.params.pkId, true)
    const result = await mutateEliminationRound(roundIndex, () => eliminationService.resolvePk(req.params.pkId, req.body.decisions))
    try {
      await logAction(req.user.userId, req.user.name, req.user.role,
        ACTION_TYPES.ELIMINATION || 'ELIMINATION', 'elimination', req.params.pkId,
        `裁定 PK 结果：${JSON.stringify(req.body.decisions)}，本轮已淘汰 ${result.eliminatedCount} 人`)
    } catch (logErr) { console.warn(logErr) }
    res.json({ success: true, data: result })
  } catch (e) {
    console.error('Resolve PK error:', e)
    res.status(400).json({ success: false, error: e.message || '裁定 PK 失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/elimination/pk/:pkId/revoke - 撤回（删除）一场 PK
router.post('/pk/:pkId/revoke', auth, requireAdmin, async (req, res) => {
  try {
    const { roundIndex, status } = await eliminationService.getPkDetail(req.params.pkId, true)
    const result = await mutateEliminationRound(roundIndex, async round => {
      if (await eliminationService.getStageEliminationPlan(round)) {
        const current = await eliminationService.getPkDetail(req.params.pkId, true)
        if (status === 'resolved' || current.status === 'resolved') throw new Error('舞台淘汰流程中已裁定的 PK 已锁定')
      }
      return eliminationService.revokePk(req.params.pkId)
    })
    try {
      await logAction(req.user.userId, req.user.name, req.user.role,
        ACTION_TYPES.ELIMINATION || 'ELIMINATION', 'elimination', req.params.pkId, `撤回 PK 记录`)
    } catch (logErr) { console.warn(logErr) }
    res.json({ success: true, data: result })
  } catch (e) {
    console.error('Revoke PK error:', e)
    res.status(400).json({ success: false, error: e.message || '撤回 PK 失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/elimination/stop - 结束淘汰环节，进入下一轮
router.post('/stop', auth, requireAdmin, async (req, res) => {
  try {
    const { round } = req.body
    if (typeof round !== 'number' || round < 1) {
      return res.status(400).json({ success: false, error: 'round 必填', code: 'INVALID_ROUND' })
    }
    const result = await eliminationService.stopElimination(round)
    try {
      await logAction(req.user.userId, req.user.name, req.user.role,
        ACTION_TYPES.ELIMINATION || 'ELIMINATION', 'elimination', `round-${round}`,
        `结束第 ${round} 轮淘汰环节`)
    } catch (logErr) { console.warn(logErr) }
    res.json({ success: true, data: result })
  } catch (e) {
    console.error('Stop elimination error:', e)
    res.status(500).json({ success: false, error: '结束淘汰环节失败', code: 'SERVER_ERROR' })
  }
})

// ====================== 保留兼容旧端点 ======================

// POST /api/elimination/batch - 批量淘汰（旧端点，保持兼容，内部复用 manualEliminate）
router.post('/batch', auth, requireAdmin, async (req, res) => {
  try {
    const { playerIds, userIds, reason, round } = req.body
    const ids = Array.isArray(playerIds) && playerIds.length > 0
      ? playerIds
      : (Array.isArray(userIds) ? userIds : [])
    if (ids.length === 0) {
      return res.status(400).json({ success: false, error: '请选择要淘汰的选手', code: 'NO_IDS' })
    }

    const result = await manualEliminate({ userIds: ids, reason, round })

    res.json({
      success: true,
      data: {
        eliminatedList: result.eliminatedList,
        failed: result.failedList,
        eliminatedCount: result.eliminatedCount,
        failedCount: result.failedCount
      }
    })
  } catch (e) {
    console.error('Batch elimination error:', e)
    res.status(e.status ?? 500).json({ success: false, error: e.message || '批量淘汰失败', code: 'MANUAL_ELIMINATION_FAILED' })
  }
})

// DELETE /api/elimination/:id - 删除淘汰记录
router.delete('/:id', auth, requireAdmin, async (req, res) => {
  try {
    const Elimination = require('../models/Elimination')
    await Elimination.deleteOne({ id: req.params.id })
    res.json({ success: true })
  } catch (e) {
    res.status(500).json({ success: false, error: '删除失败', code: 'SERVER_ERROR' })
  }
})

// GET /api/elimination/summary - 淘汰摘要
router.get('/summary', auth, async (req, res) => {
  try {
    const roundIndex = req.query.round !== undefined ? parseInt(req.query.round) : undefined
    const stats = await eliminationService.getEliminationStats(roundIndex)
    res.json({
      success: true,
      data: {
        totalPlayers: stats.totalPlayers,
        eliminatedCount: stats.eliminatedCount,
        activeCount: stats.activeCount,
        eliminationRate: stats.eliminationRate,
        currentRound: stats.currentRound
      }
    })
  } catch (e) {
    res.status(500).json({ success: false, error: '获取总结失败', code: 'SERVER_ERROR' })
  }
})

module.exports = router
