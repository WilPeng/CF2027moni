const express = require('express')
const router = express.Router()
const { auth, requireAdmin } = require('../middleware/auth')
const {
  generateId, logAction, getCurrentSeason,
  STAGE_ORDER, STAGE_NAME, getStageStatus, getStageName, getStageIndex, getNextStage,
  ACTION_TYPES
} = require('../utils/helpers')
const Season = require('../models/Season')
const Round = require('../models/Round')
const RoundTeam = require('../models/RoundTeam')
const RoundTeamMember = require('../models/RoundTeamMember')
const TeamPerformance = require('../models/TeamPerformance')
const PlayerPerformance = require('../models/PlayerPerformance')
const PerformanceRoundState = require('../models/PerformanceRoundState')
const AudienceVoteFinalRanking = require('../models/AudienceVoteFinalRanking')
const Elimination = require('../models/Elimination')
const { getCollection } = require('../config/db')
const { findShowFormat, lockShowRulesForStage, roundIds } = require('../services/performanceMutation')
const { visibleFormatResults, hiddenTeamRatingPlayers } = require('../services/performanceFormatReveal')
const { changeSeason, LifecycleBusyError } = require('../services/seasonLifecycle')
const { eliminationProgressError } = require('../services/eliminationPlan')
const { recruitmentProgressError } = require('../services/recruitment')
const { OpeningStageError } = require('../services/openingStage')
const {
  InitialAttributesError, getInitialAttributesStatus, configureInitialAttributes, assignInitialAttributes, claimInitialAttributes,
  rerollInitialAttribute, reopenInitialAttributes, closeInitialAttributes
} = require('../services/initialAttributes')

// ===== 辅助函数 =====

async function ensureSeason() {
  let season = await getCurrentSeason()
  if (!season) {
    season = new Season({
      id: generateId(),
      name: '乘风2027',
      currentRound: 1,
      currentStage: 'preparation',
      totalRounds: 3,
      status: 'running'
    })
    await season.save()
  }
  return season
}

function serializeSeason(s) {
  const obj = s.toObject ? s.toObject() : { ...s }
  delete obj._id
  delete obj.collectionName
  return obj
}

function initialAttributesHandler(operation) {
  return async (req, res) => {
    try {
      const season = await ensureSeason()
      const data = await operation(season.id, req)
      res.set('Cache-Control', 'no-store').json({ success: true, data })
    } catch (error) {
      if (error instanceof InitialAttributesError) {
        return res.status(error.status).json({ success: false, error: error.message, code: error.code })
      }
      console.error('Initial attributes failed:', error)
      res.status(500).json({ success: false, error: '初始属性操作失败，请重试', code: 'SERVER_ERROR' })
    }
  }
}

router.get('/initial-attributes', auth, initialAttributesHandler(
  (id, req) => getInitialAttributesStatus(id, req.user)
))
router.put('/initial-attributes', auth, requireAdmin, initialAttributesHandler(
  (id, req) => configureInitialAttributes(id, req.body)
))
router.post('/initial-attributes/assign', auth, requireAdmin, initialAttributesHandler(async (id, req) => {
  const { settings, assigned } = await assignInitialAttributes(id, req.body)
  await logAction(
    req.user.userId, req.user.name, req.user.role,
    'initial_attributes_assign', 'season', id, `代抽并锁定初始属性（${assigned} 人）`
  )
  return { settings, assigned }
}))
router.post('/initial-attributes/claim', auth, initialAttributesHandler(
  (id, req) => claimInitialAttributes(id, req.user.userId, req.body?.version)
))
router.post('/initial-attributes/reroll', auth, initialAttributesHandler(
  (id, req) => rerollInitialAttribute(id, req.user.userId, req.body)
))
router.post('/initial-attributes/reopen', auth, requireAdmin, initialAttributesHandler(async (id, req) => {
  const data = await reopenInitialAttributes(id, req.body?.playerIds)
  await logAction(
    req.user.userId, req.user.name, req.user.role,
    'initial_attributes_reopen', 'season', id, `重新开放初始属性补抽（${data.redraw} 人）`
  )
  return data
}))
router.post('/initial-attributes/close', auth, requireAdmin, initialAttributesHandler(async (id, req) => {
  const data = await closeInitialAttributes(id)
  await logAction(
    req.user.userId, req.user.name, req.user.role,
    'initial_attributes_close', 'season', id, '结束初始属性补抽并锁定'
  )
  return data
}))

/**
 * 清除指定轮次的业务数据（进入新轮次时调用）
 * 需求6：保留历史组队/公演/得票数据（各轮数据按 roundId 天然隔离），不再删除
 * 选手一公、二公、三公的队伍/公演/得票记录全部保留，可通过 /api/season/history 查阅
 * @param {number} roundIndex - 要清除的轮次索引（1-based，保留处理，不再实际删除）
 */
async function clearRoundData(roundIndex) {
  // 需求6：历史轮次数据全部保留，不再清理。
  // 若需要真正清除历史（如完全重置赛季），使用 POST /api/season/reset 或 /api/season/restart。
  return
}

// ===== GET /api/season =====
router.get('/', auth, async (req, res) => {
  try {
    const season = await ensureSeason()
    res.json({ success: true, data: serializeSeason(season) })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '获取赛季信息失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/season/rounds =====
router.get('/rounds', auth, async (req, res) => {
  try {
    const season = await ensureSeason()
    const rounds = []
    for (let i = 1; i <= season.totalRounds; i++) {
      rounds.push({
        id: `round-${i}`,
        index: i,
        name: `第${i}轮`,
        status: i < season.currentRound ? 'completed'
          : i === season.currentRound ? 'active'
          : 'pending'
      })
    }
    res.json({ success: true, data: rounds })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '获取轮次列表失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/season/stages =====
router.get('/stages', auth, (req, res) => {
  const stages = STAGE_ORDER.map((key, index) => ({
    key,
    index,
    name: STAGE_NAME[key]
  }))
  res.json({ success: true, data: stages })
})

// ===== PUT /api/season/set =====
/**
 * 管理员设置进度（POST /api/season/set）
 * 请求体: { round: 2, stage: 'TRAINING' }
 * 直接设置 currentRound 和 currentStage
 */
router.post('/set', auth, requireAdmin, async (req, res) => {
  try {
    const { round, stage } = req.body

    // 校验 round
    if (typeof round !== 'number' || round < 1) {
      return res.status(400).json({ success: false, error: 'round 必须为 >= 1 的整数', code: 'INVALID_ROUND' })
    }

    // 校验 stage
    if (!STAGE_ORDER.includes(stage)) {
      return res.status(400).json({
        success: false,
        error: `无效的 stage，可选值: ${STAGE_ORDER.join(', ')}`,
        code: 'INVALID_STAGE'
      })
    }

    const season = await ensureSeason()

    const prevRound = season.currentRound
    const prevStage = season.currentStage
    const handoffError = await recruitmentProgressError(season, round, stage) || await eliminationProgressError(season, round, stage)
    if (handoffError) return res.status(409).json({ success: false, error: handoffError })
    if (round !== prevRound || stage === 'preparation') await lockShowRulesForStage(season.id, prevRound, prevStage)
    await lockShowRulesForStage(season.id, round, stage)

    // 如果轮次变化了，清除上一轮的业务数据
    if (round !== prevRound) {
      await clearRoundData(prevRound)
    }

    season.currentRound = round
    season.currentStage = stage
    season.updatedAt = new Date().toISOString()
    await season.save()

    // 日志
    const roundName = `${round}公`
    const stageName = getStageName(stage)
    await logAction(
      req.user.userId, req.user.name || 'admin', 'admin',
      ACTION_TYPES.PROGRESS_SET,
      'season', season.id,
      `进度设置: ${prevRound}公 ${getStageName(prevStage)} → ${roundName} ${stageName}`
    )

    res.json({ success: true, data: serializeSeason(season) })
  } catch (e) {
    console.error(e)
    if (e instanceof OpeningStageError) return res.status(e.status).json({ success: false, error: e.message, code: e.code })
    res.status(500).json({ success: false, error: '设置进度失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/season/next =====
/**
 * 自动推进到下一阶段（POST /api/season/next）
 * 如果当前是 ELIMINATION → 自动进入下一轮 PREPARATION
 */
router.post('/next', auth, requireAdmin, async (req, res) => {
  try {
    const season = await ensureSeason()

    const nextStage = getNextStage(season.currentStage)
    const prevRound = season.currentRound
    const prevStage = season.currentStage
    const nextRound = nextStage ? prevRound : prevRound + 1
    const destination = nextStage ?? 'preparation'
    const handoffError = await recruitmentProgressError(season, nextRound, destination) ||
      await eliminationProgressError(season, nextRound, destination)
    if (handoffError) return res.status(409).json({ success: false, error: handoffError })
    await lockShowRulesForStage(season.id, prevRound, nextStage ?? prevStage)

    if (nextStage === null) {
      // 当前是最后一个阶段（ELIMINATION），自动进入下一轮
      const newRound = season.currentRound + 1
      if (newRound > season.totalRounds) {
        return res.status(400).json({
          success: false,
          error: '已经是最后一轮，无法继续推进',
          code: 'NO_MORE_ROUNDS'
        })
      }
      // 清除上一轮的业务数据（队伍、队长、选歌等）
      await clearRoundData(prevRound)
      season.currentRound = newRound
      season.currentStage = 'preparation'
    } else {
      season.currentStage = nextStage
    }
    season.updatedAt = new Date().toISOString()
    await season.save()

    const desc = nextStage === null
      ? `淘汰 → 进入第${season.currentRound}公 预先准备`
      : `${getStageName(prevStage)} → ${getStageName(nextStage)}`

    await logAction(
      req.user.userId, req.user.name || 'admin', 'admin',
      ACTION_TYPES.PROGRESS_NEXT,
      'season', season.id,
      `自动推进: ${desc}`
    )

    res.json({ success: true, data: serializeSeason(season) })
  } catch (e) {
    console.error(e)
    if (e instanceof OpeningStageError) return res.status(e.status).json({ success: false, error: e.message, code: e.code })
    res.status(500).json({ success: false, error: '推进失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/season/progress/matrix =====
/**
 * 赛程矩阵（前端期望的路径）
 * 与 02 文档 §2.2 一致
 */
router.get('/progress/matrix', auth, async (req, res) => {
  try {
    const season = await ensureSeason()

    // 当实际进度已超过配置的 totalRounds 时，以当前轮次为有效总轮次
    const effectiveTotalRounds = Math.max(season.totalRounds || 10, season.currentRound || 1)

    // 构建矩阵：每轮 × 每阶段
    const matrix = []
    for (let r = 1; r <= effectiveTotalRounds; r++) {
      for (const st of STAGE_ORDER) {
        matrix.push({
          round: r,
          stage: st,
          stageName: STAGE_NAME[st],
          status: getStageStatus(r, st, season.currentRound, season.currentStage)
        })
      }
    }

    res.json({
      success: true,
      data: {
        currentRound: season.currentRound,
        currentStage: season.currentStage,
        currentStageName: getStageName(season.currentStage),
        totalRounds: effectiveTotalRounds,
        matrix
      }
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '获取赛程进度失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/season/progress =====
/**
 * 赛程矩阵（GET /api/season/progress）
 * 返回每一轮每一阶段的状态，全部动态计算，不存储完成标记
 *
 * 返回格式:
 * {
 *   currentRound: 2,
 *   currentStage: 'TRAINING',
 *   totalRounds: 3,
 *   stageOrder: ['PREPARATION', ...],
 *   stageNameMap: { PREPARATION: '预先准备', ... },
 *   matrix: [
 *     { round: 1, stage: 'PREPARATION', status: 'completed' },
 *     { round: 1, stage: 'CAPTAIN_VOTE', status: 'completed' },
 *     ...
 *     { round: 2, stage: 'TRAINING', status: 'current' },
 *     { round: 2, stage: 'REHEARSAL', status: 'future' },
 *     ...
 *   ]
 * }
 */
router.get('/progress', auth, async (req, res) => {
  try {
    const season = await ensureSeason()

    // 当实际进度已超过配置的 totalRounds 时，以当前轮次为有效总轮次，
    // 确保侧边栏树能展示到当前所在的公演
    const effectiveTotalRounds = Math.max(season.totalRounds || 10, season.currentRound || 1)

    // 构建 stageNameMap 供前端使用
    const stageNameMap = {}
    for (const s of STAGE_ORDER) stageNameMap[s] = STAGE_NAME[s]

    // 构建矩阵：每轮 × 每阶段
    const matrix = []
    for (let r = 1; r <= effectiveTotalRounds; r++) {
      for (const st of STAGE_ORDER) {
        matrix.push({
          round: r,
          stage: st,
          stageName: STAGE_NAME[st],
          status: getStageStatus(r, st, season.currentRound, season.currentStage)
        })
      }
    }

    res.json({
      success: true,
      data: {
        currentRound: season.currentRound,
        currentStage: season.currentStage,
        currentStageName: getStageName(season.currentStage),
        totalRounds: effectiveTotalRounds,
        stageOrder: STAGE_ORDER,
        stageNameMap,
        matrix
      }
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '获取赛程进度失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/season/menu =====
/**
 * 菜单权限列表（GET /api/season/menu）
 * 返回当前可访问的菜单项，供前端渲染侧边栏/顶部导航
 *
 * 规则：
 *   completed → 可点击，只读
 *   current  → 可点击，可操作
 *   future   → 不可点击，disabled
 */
router.get('/menu', auth, async (req, res) => {
  try {
    const season = await ensureSeason()

    const menu = []
    for (let r = 1; r <= season.totalRounds; r++) {
      for (const st of STAGE_ORDER) {
        const status = getStageStatus(r, st, season.currentRound, season.currentStage)
        menu.push({
          round: r,
          stage: st,
          stageName: STAGE_NAME[st],
          status,
          clickable: status !== 'future',
          editable: status === 'current'
        })
      }
    }

    // 附加当前状态
    const currentStageIdx = STAGE_ORDER.indexOf(season.currentStage)

    res.json({
      success: true,
      data: {
        currentRound: season.currentRound,
        currentStage: season.currentStage,
        currentStageName: getStageName(season.currentStage),
        currentStageIndex: currentStageIdx,
        totalRounds: season.totalRounds,
        isAdmin: req.user.role === 'admin',
        menu
      }
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '获取菜单失败', code: 'SERVER_ERROR' })
  }
})

// ===== PUT /api/season/round =====
/**
 * 设置总轮次和每轮训练次数（PUT /api/season/round）
 * { totalRounds, trainingDrawsPerPlayer }
 */
router.put('/round', auth, requireAdmin, async (req, res) => {
  try {
    const season = await ensureSeason()
    const { totalRounds, trainingDrawsPerPlayer } = req.body

    if (typeof totalRounds === 'number' && totalRounds >= 1) {
      season.totalRounds = totalRounds
      // 如果当前轮超过了新的总轮次，自动回退
      if (season.currentRound > totalRounds) {
        season.currentRound = totalRounds
      }
    }
    if (typeof trainingDrawsPerPlayer === 'number' && trainingDrawsPerPlayer >= 0) {
      season.trainingDrawsPerPlayer = trainingDrawsPerPlayer
    }
    season.updatedAt = new Date().toISOString()
    await season.save()

    res.json({ success: true, data: serializeSeason(season) })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '更新轮次配置失败', code: 'SERVER_ERROR' })
  }
})

// ===== PUT /api/season/config =====
router.put('/config', auth, requireAdmin, async (req, res) => {
  try {
    const season = await ensureSeason()
    const allowFields = [
      'name', 'totalRounds', 'trainingDrawsPerPlayer',
      'baseScore', 'scoreMultiplier', 'randomMin', 'randomMax',
      'teamRankBonusBase', 'teamRankBonusMultiplier',
      'teamRandomMin', 'teamRandomMax', 'chatEnabled'
    ]
    for (const f of allowFields) {
      if (req.body[f] !== undefined) season[f] = req.body[f]
    }
    season.updatedAt = new Date().toISOString()
    await season.save()
    res.json({ success: true, data: serializeSeason(season) })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '更新配置失败', code: 'SERVER_ERROR' })
  }
})

function lifecycleHandler(preserveHistory) {
  return async (req, res) => {
    const label = preserveHistory ? '重新开始' : '完全重置'
    try {
      const season = await ensureSeason()
      const result = await changeSeason(season.id, { preserveHistory })
      require('../services/notifications').notifyStageChange(req.gameId, season, result.newState)
      await logAction(
        req.user.userId, req.user.name, req.user.role,
        preserveHistory ? ACTION_TYPES.SEASON_RESTART : ACTION_TYPES.SEASON_RESET,
        'season', season.id, label
      )

      if (preserveHistory) {
        const data = { ...serializeSeason(season), ...result.newState, updatedAt: result.updatedAt, newState: result.newState }
        return res.json({ success: true, data })
      }
      res.json({ success: true, data: { resetStats: result.resetStats, message: '赛季已重置', newState: result.newState } })
    } catch (e) {
      if (e instanceof LifecycleBusyError) {
        return res.status(409).json({ success: false, error: '正在调整赛季，请稍后重试', code: 'SEASON_BUSY' })
      }
      console.error('Season lifecycle failed:', e)
      res.status(500).json({ success: false, error: `${label}失败`, code: 'SERVER_ERROR' })
    }
  }
}

router.post('/restart', auth, requireAdmin, lifecycleHandler(true))
router.post('/reset', auth, requireAdmin, lifecycleHandler(false))

function visibleHistoryTeam(result, released) {
  const visible = { teamId: result.teamId, teamName: result.teamName, songName: result.songName }
  const allDigitsRevealed = result.revealHundreds && result.revealTens && result.revealUnits
  if (released || allDigitsRevealed) visible.finalVotes = result.finalVotes ?? result.finalScore
  if (released) visible.rank = result.rank
  return visible
}

function visibleHistoryPlayer(result) {
  return {
    playerId: result.playerId,
    playerScore: result.playerScore,
    finalScore: result.finalScore,
    stageRating: result.stageRating,
    performanceValue: result.performanceValue
  }
}

// ===== GET /api/season/history（roundId 必填，兼容 round-1 / 纯数字 / DB id）=====
router.get('/history', auth, async (req, res) => {
  try {
    const { roundId } = req.query
    if (typeof roundId !== 'string' || !roundId) {
      return res.status(400).json({ success: false, error: 'roundId 必填', code: 'MISSING_ROUND_ID' })
    }

    const season = await ensureSeason()

    // 解析轮次：优先按数据库 id 查找，其次按 round-N / 纯数字解析为轮次序号
    let round = await Round.findOne({ id: roundId, seasonId: season.id })
    const archives = getCollection('RoundArchive')
    let archived = round ? null : await archives.findOne({ id: roundId, seasonId: season.id })
    const match = roundId.match(/^(?:round[_-])?(\d+)$/)
    const roundIndex = round?.index ?? archived?.index ?? (match ? Number(match[1]) : null)
    if (!round && !archived && Number.isSafeInteger(roundIndex) && roundIndex > 0) {
      round = await Round.findOne({ seasonId: season.id, index: roundIndex })
      if (!round) round = await Round.findOne({ seasonId: season.id, roundIndex })
      if (!round) archived = await archives.findOne({ seasonId: season.id, index: roundIndex }, { sort: { archivedAt: -1 } })
    }

    // 尚无该轮数据时返回空结果，避免前端历史页整页报错
    if (!round && !archived && (!Number.isSafeInteger(roundIndex) || roundIndex < 1)) {
      return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    }

    const rId = round?.id ?? archived?.id
    const rIndex = round?.index ?? round?.roundIndex ?? archived?.index ?? roundIndex
    const idVariants = round && rIndex ? [rId, `round-${rIndex}`, `round_${rIndex}`] : [rId]
    const filter = { roundId: { $in: idVariants } }
    const isAdmin = req.user.role === 'admin'
    const playerFilter = isAdmin ? filter : { ...filter, playerId: req.user.userId }
    const [teamPerf, playerPerf, eliminations, teams, members, ranking, state, showFormat] = rId
      ? await Promise.all([
        TeamPerformance.find(filter),
        PlayerPerformance.find(playerFilter),
        Elimination.find(filter),
        RoundTeam.find(filter),
        RoundTeamMember.find(filter),
        isAdmin ? null : AudienceVoteFinalRanking.findOne(filter),
        isAdmin ? null : PerformanceRoundState.findOne(filter),
        findShowFormat({ id: rId })
      ])
      : [[], [], [], [], [], null, null, null]

    const revealedTeamIds = new Set(state?.revealedTeamIds || [])
    const visibleTeams = isAdmin ? teamPerf : teamPerf
      .filter(team => ranking || revealedTeamIds.has(team.teamId))
      .map(team => visibleHistoryTeam(team, Boolean(ranking)))
    const visibleEliminations = isAdmin ? eliminations : eliminations
      .filter(result => result.eliminated)
      .map(({ playerId, userName }) => ({ playerId, userName }))
    const hiddenRatings = isAdmin ? new Set() : hiddenTeamRatingPlayers(showFormat)
    const visiblePlayers = isAdmin ? playerPerf : showFormat && !showFormat.published
      ? [] : playerPerf.filter(player => !hiddenRatings.has(player.playerId)).map(visibleHistoryPlayer)

    res.json({
      success: true,
      data: {
        roundId: rId || roundId,
        roundIndex: rIndex,
        totalRounds: season.totalRounds,
        currentRound: season.currentRound,
        teams,
        members,
        teamPerformances: visibleTeams,
        playerPerformances: visiblePlayers,
        showFormat: showFormat ? visibleFormatResults(showFormat, isAdmin) : null,
        eliminations: visibleEliminations
      }
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '获取历史失败', code: 'SERVER_ERROR' })
  }
})

module.exports = router
