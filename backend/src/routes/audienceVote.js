const express = require('express')
const { auth, requireAdmin } = require('../middleware/auth')
const { getCurrentSeason, logAction } = require('../utils/helpers')
const Round = require('../models/Round')
const PerformanceRoundState = require('../models/PerformanceRoundState')
const TeamPerformance = require('../models/TeamPerformance')
const { getCollection } = require('../config/db')
const { roundIds, findShowFormat, withRoundMutation, replaceRoundData } = require('../services/performanceMutation')
const RoundTeam = require('../models/RoundTeam')
const User = require('../models/User')
const PlayerPerformance = require('../models/PlayerPerformance')
const AudienceVoteSession = require('../models/AudienceVoteSession')
const AudienceMember = require('../models/AudienceMember')
const AudienceVote = require('../models/AudienceVote')
const AudienceTeamVote = require('../models/AudienceTeamVote')
const AudienceVoteFinalRanking = require('../models/AudienceVoteFinalRanking')
const { generateAudienceVoteForRound, clearAudienceVote, teamMatrixVisible, AUDIENCE_COUNT, VOTES_PER_AUDIENCE } = require('../services/audienceVoteService')
const {
  eligibleStagePlayers, stagePlayers, normalizeStageEntries, normalizeStageTheme, visibleStage
} = require('../services/audienceStage')
const { createRevealPortraitRouter } = require('./revealPortraits')

const router = express.Router()

// ===== roundId 兼容解析（支持 round-1 / round_1 / 数字） =====
async function resolveRoundFromBody(req) {
  const { roundId, roundIndex, round } = req.body || {}
  return resolveRound(req.gameId, roundId, roundIndex ?? round)
}

async function resolveRoundFromQuery(req) {
  const { roundId, roundIndex, round } = req.query
  return resolveRound(req.gameId, roundId, roundIndex ?? round)
}

router.use('/reveal-portrait', createRevealPortraitRouter(resolveRoundFromQuery))

async function resolveRound(gameId, roundId, roundNumber) {
  const season = await getCurrentSeason(gameId) || await getCurrentSeason()
  if (!season) return null
  if (typeof roundId === 'string') {
    const exact = await Round.findOne({ id: roundId, seasonId: season.id })
    if (exact) return exact
  }
  const alias = typeof roundId === 'string' && roundId.match(/^round[_-](\d+)$/)
  const index = Number(alias ? alias[1] : roundNumber ?? roundId)
  if (!Number.isInteger(index) || index < 1) return null
  return await Round.findOne({ seasonId: season.id, index })
    || await Round.findOne({ seasonId: season.id, roundIndex: index })
}

async function findReleasedRanking(round) {
  return AudienceVoteFinalRanking.findOne({ roundId: { $in: roundIds(round) } })
}

function tallyRankings(playerPerfs, votes, users, teams) {
  const usersById = new Map(users.map(user => [user.id, user]))
  const teamsById = new Map(teams.map(team => [team.id, team]))
  const counts = new Map()
  for (const { playerId } of votes) counts.set(playerId, (counts.get(playerId) || 0) + 1)
  return playerPerfs.map(perf => ({
    playerId: perf.playerId,
    playerName: perf.playerName || usersById.get(perf.playerId)?.name || null,
    teamId: perf.teamId || null,
    teamName: teamsById.get(perf.teamId)?.name || perf.teamName || null,
    votes: counts.get(perf.playerId) || 0,
    totalWeight: perf.popularityWeight || 0
  }))
    .sort((a, b) => b.votes - a.votes || a.playerId.localeCompare(b.playerId))
    .map((entry, index) => ({ ...entry, rank: index + 1 }))
}

const revealFields = ['playerName', 'teamName', 'votes']

function visibleReveal(rankings, progress, released = false) {
  const cells = {}
  for (const field of revealFields) cells[field] = new Set(progress?.cells[field])

  return {
    started: released || Boolean(progress),
    released,
    rows: rankings.map(entry => {
      const row = { rank: entry.rank }
      for (const field of revealFields) {
        if (released || cells[field].has(entry.rank)) row[field] = entry[field]
      }
      return row
    }),
    groups: released ? [] : progress?.groups || []
  }
}

async function revealWithStage(gameId, rankings, progress, released = false, admin = false, theme) {
  const state = visibleReveal(rankings, progress, released)
  const stage = await visibleStage(gameId, progress?.stage, admin)
  if (stage) state.stage = stage
  state.stageTheme = normalizeStageTheme(theme)
  return state
}

function isStageLive(stage) {
  return stage && stage.revealedCount < stage.players.length
}

function isAdmin(req) {
  return req.user?.role === 'admin'
}

// 兼容旧版已开启的舞台（只有 playerIds / farewellIds，不包含顺序和逐人结果）。
function legacyStageEntries(body, roster) {
  const { playerIds, farewellIds } = body || {}
  if (!Array.isArray(playerIds) || !Array.isArray(farewellIds)) return null
  if (playerIds.length !== roster.size || new Set(playerIds).size !== roster.size) return null
  const farewell = new Set(farewellIds)
  if ([...farewell].some(id => !roster.has(id))) return null
  const entries = playerIds.map(playerId => roster.has(playerId)
    ? { playerId, outcome: farewell.has(playerId) ? 'farewell' : 'safe' }
    : null)
  return entries.every(Boolean) ? entries : null
}

function stageEntriesFromBody(body, roster) {
  return normalizeStageEntries(body?.players, roster) || legacyStageEntries(body, roster)
}

async function loadVoteResults(filter) {
  const [votes, candidates, users, teams] = await Promise.all([
    AudienceVote.find(filter), PlayerPerformance.find(filter), User.find({}), RoundTeam.find(filter)
  ])
  return votes.length && candidates.length ? tallyRankings(candidates, votes, users, teams) : []
}

router.get('/reveal', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })
    res.set('Cache-Control', 'no-store')
    const filter = { roundId: { $in: roundIds(round) } }
    const [final, session] = await Promise.all([
      findReleasedRanking(round), AudienceVoteSession.findOne(filter)
    ])
    if (final) {
      const state = await revealWithStage(req.gameId, final.rankings, session?.reveal, true, isAdmin(req), session?.stageTheme)
      const own = final.rankings.find(row => row.playerId === req.user.userId)
      if (own) state.myRank = own.rank
      return res.json({ success: true, data: state })
    }
    const progress = session?.reveal
    return res.json({
      success: true,
      data: await revealWithStage(req.gameId, progress?.rankings ?? [], progress, false, isAdmin(req), session?.stageTheme)
    })
  } catch (error) {
    console.error('Get audience reveal error:', error)
    res.status(500).json({ success: false, error: '获取喜爱度揭晓进度失败', code: 'SERVER_ERROR' })
  }
})

router.get('/reveal/stage-preview', auth, requireAdmin, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store')
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })
    const filter = { roundId: { $in: roundIds(round) } }
    const [session, final] = await Promise.all([AudienceVoteSession.findOne(filter), findReleasedRanking(round)])
    const rankings = session && (session.reveal?.rankings ?? await loadVoteResults(filter))
    const players = !final && rankings?.length ? await eligibleStagePlayers(round, rankings) : []
    return res.json({ success: true, data: await stagePlayers(req.gameId, players) })
  } catch (error) {
    console.error('Preview audience stage failed:', error)
    res.status(500).json({ success: false, error: '读取上台名单失败' })
  }
})

router.post('/reveal/stage', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRoundFromBody(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })
    return await withRoundMutation(round, async () => {
      const filter = { roundId: { $in: roundIds(round) } }
      const [session, final, format] = await Promise.all([
        AudienceVoteSession.findOne(filter), findReleasedRanking(round), findShowFormat(round)
      ])
      const { action, index } = req.body
      const fail = (status, error) => res.status(status).json({ success: false, error })
      if (final) return fail(409, '本轮喜爱度已完成揭晓')
      if (!session) return fail(409, '请先生成大众评审投票')
      if (format && !format.published) return fail(409, '请先公布本轮公演总榜')

      const progress = session.reveal
      const stage = progress?.stage
      const collection = getCollection('AudienceVoteSession')
      const sessionFilter = { ...filter, id: session.id }
      const respond = async next => res.json({
        success: true, data: await revealWithStage(req.gameId, next.rankings, next, false, true, session.stageTheme)
      })

      if (action === 'open') {
        if (stage) return respond(progress)
        const rankings = progress?.rankings ?? await loadVoteResults(filter)
        const players = await eligibleStagePlayers(round, rankings)
        if (!players.length) return fail(409, '本轮没有可揭晓的上台选手')
        const roster = new Map(players.map(player => [player.playerId, player]))
        const entries = stageEntriesFromBody(req.body, roster)
        if (!entries) {
          const provided = Array.isArray(req.body?.players)
            ? req.body.players.length
            : Array.isArray(req.body?.playerIds) ? req.body.playerIds.length : -1
          return provided === roster.size
            ? fail(400, '请为每位上台选手设置揭晓结果')
            : fail(409, '上台名单已变更，请刷新预览')
        }
        const next = {
          ...(progress ?? { rankings, cells: {}, groups: [] }),
          stage: {
            revealedCount: 0,
            players: entries.map(entry => ({
              playerId: entry.playerId,
              playerName: roster.get(entry.playerId).playerName,
              outcome: entry.outcome
            }))
          }
        }
        const saved = await collection.updateOne(
          { ...sessionFilter, 'reveal.stage': { $exists: false } }, { $set: { reveal: next } }
        )
        return saved.modifiedCount ? respond(next) : fail(409, '揭晓进度已变更，请刷新后重试')
      }

      if (action === 'configure') {
        if (!stage) return fail(409, '请先开启舞台揭晓')
        const roster = new Map(stage.players.map(player => [player.playerId, player]))
        const entries = stageEntriesFromBody(req.body, roster)
        if (!entries) return fail(400, '请为每位上台选手设置揭晓结果')
        const revealed = stage.players.slice(0, stage.revealedCount)
        if (revealed.some((player, position) => entries[position].playerId !== player.playerId ||
            entries[position].outcome !== player.outcome)) {
          return fail(409, '已揭晓的选手不能更改')
        }
        const next = {
          ...progress,
          stage: {
            ...stage,
            players: entries.map(entry => ({
              playerId: entry.playerId,
              playerName: roster.get(entry.playerId).playerName,
              outcome: entry.outcome
            }))
          }
        }
        const saved = await collection.updateOne(
          { ...sessionFilter, 'reveal.stage.revealedCount': stage.revealedCount },
          { $set: { reveal: next } }
        )
        return saved.matchedCount ? respond(next) : fail(409, '揭晓进度已变更，请刷新后重试')
      }

      if (action === 'reset') {
        if (!stage) return fail(409, '请先开启舞台揭晓')
        if (stage.revealedCount === 0) return respond(progress)
        const saved = await collection.updateOne(
          { ...sessionFilter, 'reveal.stage.revealedCount': stage.revealedCount },
          { $set: { 'reveal.stage.revealedCount': 0 } }
        )
        if (!saved.modifiedCount) return fail(409, '揭晓进度已变更，请刷新后重试')
        stage.revealedCount = 0
        return respond(progress)
      }

      if (action !== 'next') return fail(400, '未知的舞台操作')
      if (!stage || !Number.isInteger(index) || index < 0 || index >= stage.players.length ||
          index > stage.revealedCount) return fail(409, '揭晓进度已变更，请刷新后重试')
      if (index < stage.revealedCount) return respond(progress)
      const saved = await collection.updateOne(
        { ...sessionFilter, 'reveal.stage.revealedCount': index }, { $inc: { 'reveal.stage.revealedCount': 1 } }
      )
      if (!saved.modifiedCount) return fail(409, '揭晓进度已变更，请刷新后重试')
      stage.revealedCount++
      return respond(progress)
    })
  } catch (error) {
    console.error('Update audience stage failed:', error)
    res.status(500).json({ success: false, error: '更新舞台揭晓失败' })
  }
})

router.post('/reveal/stage-theme', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRoundFromBody(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })
    return await withRoundMutation(round, async () => {
      const filter = { roundId: { $in: roundIds(round) } }
      const session = await AudienceVoteSession.findOne(filter)
      if (!session) {
        return res.status(409).json({ success: false, error: '请先生成大众评审投票', code: 'NOT_GENERATED' })
      }
      const theme = normalizeStageTheme(req.body?.theme)
      const saved = await getCollection('AudienceVoteSession').updateOne(
        { ...filter, id: session.id }, { $set: { stageTheme: theme } }
      )
      if (!saved.matchedCount) {
        return res.status(409).json({ success: false, error: '本轮投票已变更，请刷新后重试', code: 'SESSION_CHANGED' })
      }
      return res.json({
        success: true,
        data: await revealWithStage(req.gameId, session.reveal?.rankings ?? [], session.reveal, false, true, theme)
      })
    })
  } catch (error) {
    console.error('Update audience stage theme failed:', error)
    res.status(500).json({ success: false, error: '保存舞台配色失败' })
  }
})

router.post('/reveal', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRoundFromBody(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })
    return await withRoundMutation(round, async () => {
      const filter = { roundId: { $in: roundIds(round) } }
      const [final, session, format] = await Promise.all([
        findReleasedRanking(round), AudienceVoteSession.findOne(filter), findShowFormat(round)
      ])
      if (final) {
        return res.json({ success: true, data: await revealWithStage(req.gameId, final.rankings, session?.reveal, true, true, session?.stageTheme) })
      }
      if (format && !format.published) {
        return res.status(409).json({ success: false, error: '请先公布本轮公演总榜', code: 'SHOW_FORMAT_UNPUBLISHED' })
      }
      const { action, fields, ranks, teamId, rank, votes } = req.body
      if (action !== 'open' && !session?.reveal) {
        return res.status(409).json({ success: false, error: '请先发布喜爱度揭晓', code: 'AUDIENCE_UNPUBLISHED' })
      }
      if (action === 'open' && session?.reveal) {
        return res.json({ success: true, data: await revealWithStage(req.gameId, session.reveal.rankings, session.reveal, false, true, session.stageTheme) })
      }
      if (isStageLive(session?.reveal?.stage)) {
        return res.status(409).json({ success: false, error: '请先完成舞台揭晓', code: 'STAGE_REVEAL_IN_PROGRESS' })
      }
      const rankings = session && (session.reveal?.rankings ?? await loadVoteResults(filter))
      if (!rankings?.length) {
        return res.status(409).json({ success: false, error: '请先生成完整的大众评审投票', code: 'NOT_GENERATED' })
      }

      const progress = session.reveal || { rankings, cells: {}, groups: [] }
      const byRank = new Map(rankings.map(row => [row.rank, row]))
      const selected = ranks === 'all' && action === 'cells'
        ? rankings.map(row => row.rank)
        : Array.isArray(ranks) && ranks.every(rank => byRank.has(rank))
          ? [...new Set(ranks)].sort((a, b) => a - b)
          : []
      const addCells = (field, positions) => {
        progress.cells[field] = [...new Set([...(progress.cells[field] || []), ...positions])]
      }

      if (action === 'rank' && byRank.has(rank)) {
        addCells('playerName', [rank])
        addCells('teamName', [rank])
      } else if (action === 'votes' && Number.isInteger(votes) && votes === byRank.get(rank)?.votes) {
        for (const field of revealFields) addCells(field, [rank])
      } else if (action === 'cells' && selected.length && Array.isArray(fields) && fields.length &&
          fields.every(field => revealFields.includes(field))) {
        for (const field of fields) addCells(field, selected)
      } else if (action === 'team' && typeof teamId === 'string' && teamId &&
          rankings.some(row => row.teamId === teamId)) {
        addCells('teamName', rankings.filter(row => row.teamId === teamId).map(row => row.rank))
      } else if (action === 'group' && selected.length >= 2) {
        const key = selected.join(',')
        if (!progress.groups.some(group => group.ranks.join(',') === key)) {
          const names = selected.map(rank => byRank.get(rank).playerName || '未命名选手')
          // Sort independently of rank so response order never pairs a name with a rank.
          names.sort()
          names.sort((left, right) => left.localeCompare(right, 'zh-CN'))
          progress.groups.push({ ranks: selected, names })
        }
      } else if (action !== 'open') {
        return res.status(400).json({ success: false, error: '请选择有效的名次、票数、揭晓项目或团', code: 'INVALID_REVEAL' })
      }

      const saved = await getCollection('AudienceVoteSession').updateOne(
        { ...filter, id: session.id }, { $set: { reveal: progress } }
      )
      if (!saved.matchedCount) {
        return res.status(409).json({ success: false, error: '本轮投票已变更，请刷新后重试', code: 'SESSION_CHANGED' })
      }
      return res.json({ success: true, data: await revealWithStage(req.gameId, rankings, progress, false, true, session?.stageTheme) })
    })
  } catch (error) {
    console.error('Update audience reveal error:', error)
    res.status(500).json({ success: false, error: '喜爱度揭晓失败', code: 'SERVER_ERROR' })
  }
})

// ================================================================
// POST /generate - 生成大众评审投票（管理员）
// ================================================================
router.post('/generate', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRoundFromBody(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次（请传 roundId 或 roundIndex）', code: 'NO_ROUND' })

    const result = await generateAudienceVoteForRound(round)

    res.json({
      success: true,
      sessionId: result.sessionId,
      totalAudience: result.totalAudience,
      totalVotes: result.totalVotes,
      rankings: result.rankings,
      weights: result.weights
    })
  } catch (e) {
    if (!e.status || e.status >= 500) console.error('Generate audience vote error:', e)
    const code = e.code || (e.message.includes('尚未生成') ? 'NO_PERFORMANCE_RESULT' : 'SERVER_ERROR')
    res.status(e.status || (code === 'NO_PERFORMANCE_RESULT' ? 409 : 500)).json({ success: false, error: e.message || '生成大众评审投票失败', code })
  }
})

// ================================================================
// GET /ranking - 喜爱度排行榜（登录用户可访问）
// ================================================================
router.get('/ranking', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })
    res.set('Cache-Control', 'no-store')

    if (req.user.role !== 'admin') {
      const released = await findReleasedRanking(round)
      if (!released) return res.json({ success: true, totalAudience: 0, totalVotes: 0, rankings: [], weights: [] })
      const totalVotes = released.rankings.reduce((sum, entry) => sum + entry.votes, 0)
      return res.json({ success: true, totalAudience: AUDIENCE_COUNT, totalVotes, rankings: released.rankings, weights: [] })
    }

    const roundIdFilter = { roundId: { $in: roundIds(round) } }
    const [session, final] = await Promise.all([
      AudienceVoteSession.findOne(roundIdFilter), findReleasedRanking(round)
    ])

    const [votes, playerPerfs, users, teams] = await Promise.all([
      session ? AudienceVote.find(roundIdFilter) : Promise.resolve([]),
      PlayerPerformance.find(roundIdFilter),
      User.find({}),
      RoundTeam.find(roundIdFilter)
    ])

    const userMap = {}
    for (const u of users) userMap[u.id] = u

    const teamMap = {}
    for (const t of teams) teamMap[t.id] = t

    const rankings = final?.rankings || session?.reveal?.rankings || tallyRankings(playerPerfs, votes, users, teams)

    // 构建权重详情
    const weights = playerPerfs.map(pp => {
      const team = teamMap[pp.teamId]
      return {
        playerId: pp.playerId,
        playerName: pp.playerName || (userMap[pp.playerId]?.name) || null,
        teamId: pp.teamId || null,
        teamName: team?.name || pp.teamName || null,
        baseContribution: pp.baseContribution || 0,
        performanceContribution: pp.performanceContribution || 0,
        teamRankBonus: pp.teamRankBonus || 0,
        mvpBonus: pp.mvpBonus || 0,
        audienceLuck: pp.audienceAffinity || 0,
        totalWeight: pp.popularityWeight || 0
      }
    })

    res.json({
      success: true,
      generated: Boolean(final || (session && votes.length)),
      totalAudience: AUDIENCE_COUNT,
      totalVotes: votes.length,
      rankings,
      weights
    })
  } catch (e) {
    console.error('Get audience vote ranking error:', e)
    res.status(500).json({ success: false, error: '获取喜爱度排名失败', code: 'SERVER_ERROR' })
  }
})

// ================================================================
// GET /seats - 评审席座位列表（管理员）
// ================================================================
router.get('/seats', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    const members = await AudienceMember.find({ roundId: round.id })
    const memberMap = {}
    for (const m of members) memberMap[m.seatNumber] = m

    // 固定返回 1000 个座位，已投票的标记 voted: true，附带评审档案
    const seats = []
    for (let i = 1; i <= AUDIENCE_COUNT; i++) {
      const m = memberMap[i]
      seats.push({
        id: `seat-${i}`,
        seatNumber: i,
        voted: !!m,
        name: m ? m.name : null,
        gender: m ? m.gender : null,
        age: m ? m.age : null,
        occupation: m ? m.occupation : null
      })
    }

    res.json({
      success: true,
      totalSeats: AUDIENCE_COUNT,
      seats
    })
  } catch (e) {
    console.error('Get audience seats error:', e)
    res.status(500).json({ success: false, error: '获取大众评审席失败', code: 'SERVER_ERROR' })
  }
})

// ================================================================
// GET /seat/:seatNumber - 某评审投票详情（管理员）
// ================================================================
router.get('/seat/:seatNumber', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    const seatNumber = parseInt(req.params.seatNumber)
    if (isNaN(seatNumber) || seatNumber < 1 || seatNumber > AUDIENCE_COUNT) {
      return res.status(400).json({ success: false, error: '座位号必须在 1-1000 之间', code: 'INVALID_SEAT' })
    }

    const member = await AudienceMember.findOne({ roundId: round.id, seatNumber })
    if (!member) {
      // 该座位未投票，返回空票
      return res.json({
        success: true,
        detail: {
          seatNumber,
          votes: []
        }
      })
    }

    const [votes, teamVotes] = await Promise.all([
      AudienceVote.find({ roundId: round.id, audienceId: member.id }),
      AudienceTeamVote.find({ roundId: round.id, audienceId: member.id, votedYes: true })
    ])
    votes.sort((a, b) => a.voteOrder - b.voteOrder)
    teamVotes.sort((a, b) => a.teamName.localeCompare(b.teamName, 'zh-CN'))

    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u

    res.json({
      success: true,
      detail: {
        seatNumber,
        name: member.name || null,
        gender: member.gender || null,
        age: member.age || null,
        occupation: member.occupation || null,
        teamVotes: teamVotes.map(tv => ({ teamId: tv.teamId, teamName: tv.teamName })),
        votes: votes.map(v => ({
          voteOrder: v.voteOrder,
          playerId: v.playerId,
          playerName: userMap[v.playerId]?.name || null
        }))
      }
    })
  } catch (e) {
    console.error('Get audience seat error:', e)
    res.status(500).json({ success: false, error: '获取评审投票失败', code: 'SERVER_ERROR' })
  }
})

// ================================================================
// DELETE / - 清空大众评审投票（管理员）
// ================================================================
router.delete('/', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRoundFromBody(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    const cleared = await withRoundMutation(round, async () => {
      if (await findReleasedRanking(round)) return 'released'
      if (await AudienceVoteSession.findOne({
        roundId: { $in: roundIds(round) }, reveal: { $exists: true }
      })) return 'revealing'
      await replaceRoundData(round, ['AudienceVoteSession', 'AudienceVote', 'AudienceVoteFinalRanking'],
        () => clearAudienceVote(roundIds(round)))
      return 'cleared'
    })
    if (cleared === 'released') return res.status(409).json({ success: false, error: '结果已释放，请先重置本轮公演', code: 'ALREADY_RELEASED' })
    if (cleared === 'revealing') return res.status(409).json({ success: false, error: '喜爱度已开始揭晓，请先重置本轮公演', code: 'AUDIENCE_LOCKED' })
    res.json({ success: true, message: `已清空第 ${round.index || '?'} 轮大众评审投票` })
  } catch (e) {
    console.error('Delete audience vote error:', e)
    res.status(500).json({ success: false, error: '清空失败', code: 'SERVER_ERROR' })
  }
})

// ===== PUT /api/audience-vote/seat/:seatNumber - 微调某个评审的投票 =====
router.put('/seat/:seatNumber', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRoundFromBody(req) || await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'NO_ROUND' })

    const seatNumber = Number(req.params.seatNumber)
    if (!Number.isInteger(seatNumber) || seatNumber < 1 || seatNumber > AUDIENCE_COUNT) {
      return res.status(400).json({ success: false, error: '座位号必须在 1-1000 之间', code: 'INVALID_SEAT' })
    }
    const { playerIds, votes } = req.body || {}
    const selected = playerIds ?? (Array.isArray(votes) ? votes.map(vote => vote?.playerId) : null)
    if (!Array.isArray(selected) || selected.some(id => typeof id !== 'string') || new Set(selected).size !== selected.length) {
      return res.status(400).json({ success: false, error: '每张票必须投给不同的本轮选手', code: 'INVALID_VOTES' })
    }

    return await withRoundMutation(round, async () => {
      if (await findReleasedRanking(round)) {
        return res.status(409).json({ success: false, error: '结果已释放，不能修改投票', code: 'ALREADY_RELEASED' })
      }
      const filter = { roundId: { $in: roundIds(round) } }
      const [member, session, candidates] = await Promise.all([
        AudienceMember.findOne({ ...filter, seatNumber }),
        AudienceVoteSession.findOne(filter),
        PlayerPerformance.find(filter)
      ])
      if (!member || !session) return res.status(404).json({ success: false, error: '该座位尚未投票', code: 'SEAT_NOT_VOTED' })
      if (session.reveal) {
        return res.status(409).json({ success: false, error: '喜爱度已开始揭晓，不能修改投票', code: 'AUDIENCE_LOCKED' })
      }
      const candidateIds = new Set(candidates.map(candidate => candidate.playerId))
      if (selected.length !== Math.min(VOTES_PER_AUDIENCE, candidateIds.size) || selected.some(id => !candidateIds.has(id))) {
        return res.status(400).json({ success: false, error: '请选择规定数量的不同本轮选手', code: 'INVALID_VOTES' })
      }

      const collection = getCollection('AudienceVote')
      const seatFilter = { roundId: filter.roundId, audienceId: member.id }
      const previous = await collection.find(seatFilter).toArray()
      const now = new Date().toISOString()
      const replacements = selected.map((playerId, index) => ({
        id: `${session.id}-seat-${seatNumber}-${index + 1}`,
        roundId: round.id, audienceId: member.id, seatNumber,
        voteOrder: index + 1, playerId, createdAt: now, updatedAt: now
      }))
      try {
        await collection.deleteMany(seatFilter)
        await collection.insertMany(replacements)
      } catch (error) {
        await collection.deleteMany(seatFilter)
        if (previous.length) await collection.insertMany(previous)
        throw error
      }
      return res.json({ success: true })
    })
  } catch (error) {
    console.error('Update seat vote error:', error)
    res.status(500).json({ success: false, error: '修改投票失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/audience-vote/release - 释放最终排名，锁定结果 =====
router.post('/release', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRoundFromBody(req)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'NO_ROUND' })

    return await withRoundMutation(round, async () => {
      const existing = await findReleasedRanking(round)
      if (existing) return res.json({ success: true, data: { released: true, rankings: existing.rankings } })

      const format = await findShowFormat(round)
      if (format && !format.published) {
        return res.status(409).json({ success: false, error: '请先公布本轮公演总榜', code: 'SHOW_FORMAT_UNPUBLISHED' })
      }

      const filter = { roundId: { $in: roundIds(round) } }
      const session = await AudienceVoteSession.findOne(filter)
      if (isStageLive(session?.reveal?.stage)) {
        return res.status(409).json({ success: false, error: '请先完成舞台揭晓', code: 'STAGE_REVEAL_IN_PROGRESS' })
      }
      const rankings = session?.reveal?.rankings
      if (!rankings?.length) {
        return res.status(409).json({ success: false, error: '请先发布喜爱度揭晓', code: 'AUDIENCE_UNPUBLISHED' })
      }

      const now = new Date().toISOString()
      await new AudienceVoteFinalRanking({
        id: `audience-ranking-${round.id}`, roundId: round.id, roundIndex: round.index,
        rankings, releasedAt: now, createdAt: now
      }).save()
      try {
        await logAction(req.user.userId, req.user.name || 'admin', 'admin', 'AUDIENCE_RELEASE',
          'round', round.id, `释放第 ${round.index} 轮大众评审投票最终结果，共 ${rankings.length} 位选手`)
      } catch (error) { console.warn('Unable to log audience release:', error) }

      return res.json({ success: true, data: { released: true, roundId: round.id, roundIndex: round.index, rankings } })
    })
  } catch (error) {
    console.error('Release audience vote error:', error)
    res.status(500).json({ success: false, error: '释放失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/audience-vote/final-ranking - 获取最终个人喜爱度排名 =====
router.get('/final-ranking', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次（请传 roundId 或 round）', code: 'NO_ROUND' })

    const finalRanking = await findReleasedRanking(round)

    if (!finalRanking) {
      return res.json({
        success: true,
        released: false,
        rankings: []
      })
    }

    res.json({
      success: true,
      released: true,
      roundId: finalRanking.roundId,
      roundIndex: finalRanking.roundIndex,
      releasedAt: finalRanking.releasedAt,
      rankings: finalRanking.rankings
    })
  } catch (e) {
    console.error('Get final ranking error:', e)
    res.status(500).json({ success: false, error: '获取最终排名失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/audience-vote/player-seats - 选手端查看评审席（不要求 admin）=====
router.get('/player-seats', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })
    if (req.user.role !== 'admin' && !await findReleasedRanking(round)) {
      return res.status(403).json({ success: false, error: '评审席尚未释放', code: 'NOT_RELEASED' })
    }

    const members = await AudienceMember.find({ roundId: round.id })
    const memberMap = {}
    for (const m of members) memberMap[m.seatNumber] = m

    const seats = []
    for (let i = 1; i <= AUDIENCE_COUNT; i++) {
      const m = memberMap[i]
      seats.push({
        id: `seat-${i}`,
        seatNumber: i,
        voted: !!m,
        name: m ? m.name : null,
        gender: m ? m.gender : null,
        age: m ? m.age : null,
        occupation: m ? m.occupation : null
      })
    }

    res.json({
      success: true,
      totalSeats: AUDIENCE_COUNT,
      seats
    })
  } catch (e) {
    console.error('Get player seats error:', e)
    res.status(500).json({ success: false, error: '获取评审席失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/audience-vote/team-matrix - 查看某支队伍的大众评审投票矩阵（管理员）=====
router.get('/team-matrix', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    const { teamId } = req.query
    if (!teamId) return res.status(400).json({ success: false, error: '缺少 teamId', code: 'MISSING_TEAM_ID' })

    const [members, teamVotes] = await Promise.all([
      AudienceMember.find({ roundId: round.id }),
      AudienceTeamVote.find({ roundId: round.id, teamId, votedYes: true })
    ])

    const memberMap = {}
    for (const m of members) memberMap[m.seatNumber] = m

    const votedSeatSet = new Set()
    for (const tv of teamVotes) votedSeatSet.add(tv.seatNumber)

    const seats = []
    for (let i = 1; i <= AUDIENCE_COUNT; i++) {
      const m = memberMap[i]
      seats.push({
        seatNumber: i,
        votedYes: votedSeatSet.has(i),
        name: m ? m.name : null,
        gender: m ? m.gender : null,
        age: m ? m.age : null,
        occupation: m ? m.occupation : null
      })
    }

    res.json({
      success: true,
      totalSeats: AUDIENCE_COUNT,
      yesCount: teamVotes.length,
      teamId,
      seats
    })
  } catch (e) {
    console.error('Get team matrix error:', e)
    res.status(500).json({ success: false, error: '获取团队投票矩阵失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/audience-vote/player-team-matrix - 选手端查看某支队伍的评审投票矩阵（不返回总数）=====
router.get('/player-team-matrix', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    const { teamId } = req.query
    if (typeof teamId !== 'string' || !teamId) return res.status(400).json({ success: false, error: '缺少 teamId', code: 'MISSING_TEAM_ID' })

    if (req.user.role !== 'admin') {
      const filter = { roundId: { $in: roundIds(round) } }
      const [team, state, released] = await Promise.all([
        TeamPerformance.findOne({ ...filter, teamId }), PerformanceRoundState.findOne(filter), findReleasedRanking(round)
      ])
      if (!team || team.isShowTotal || !teamMatrixVisible(team, state, Boolean(released))) {
        return res.status(403).json({ success: false, error: '该队伍的评审矩阵暂未向选手开放', code: 'NOT_REVEALED' })
      }
    }

    const [members, teamVotes] = await Promise.all([
      AudienceMember.find({ roundId: round.id }),
      AudienceTeamVote.find({ roundId: round.id, teamId })
    ])

    const memberMap = {}
    for (const m of members) memberMap[m.seatNumber] = m

    const voteMap = {}
    for (const tv of teamVotes) voteMap[tv.seatNumber] = tv.votedYes

    const seats = []
    for (let i = 1; i <= AUDIENCE_COUNT; i++) {
      const m = memberMap[i]
      seats.push({
        seatNumber: i,
        votedYes: voteMap[i] === true,
        name: m ? m.name : null,
        gender: m ? m.gender : null,
        age: m ? m.age : null,
        occupation: m ? m.occupation : null
      })
    }

    res.set('Cache-Control', 'no-store').json({
      success: true,
      totalSeats: AUDIENCE_COUNT,
      teamId,
      seats
    })
  } catch (e) {
    console.error('Get player team matrix error:', e)
    res.status(500).json({ success: false, error: '获取评审投票矩阵失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/audience-vote/player-seat/:seatNumber - 选手端查看某个评审投票详情 =====
router.get('/player-seat/:seatNumber', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })
    const admin = req.user.role === 'admin'
    if (!admin && !await findReleasedRanking(round)) {
      return res.status(403).json({ success: false, error: '评审席尚未释放', code: 'NOT_RELEASED' })
    }

    const seatNumber = parseInt(req.params.seatNumber)
    if (isNaN(seatNumber) || seatNumber < 1 || seatNumber > AUDIENCE_COUNT) {
      return res.status(400).json({ success: false, error: '座位号必须在 1-1000 之间', code: 'INVALID_SEAT' })
    }

    const member = await AudienceMember.findOne({ roundId: round.id, seatNumber })
    if (!member) {
      return res.json({
        success: true,
        detail: { seatNumber, votes: [] }
      })
    }

    const [votes, teamVotes] = await Promise.all([
      AudienceVote.find({ roundId: round.id, audienceId: member.id }),
      AudienceTeamVote.find({ roundId: round.id, audienceId: member.id, votedYes: true })
    ])
    let visibleTeamVotes = teamVotes
    if (!admin && teamVotes.length) {
      const filter = { roundId: { $in: roundIds(round) } }
      const [teams, state] = await Promise.all([
        TeamPerformance.find({ ...filter, teamId: { $in: teamVotes.map(vote => vote.teamId) } }),
        PerformanceRoundState.findOne(filter)
      ])
      const visibleIds = new Set(teams.filter(team => !team.isShowTotal && teamMatrixVisible(team, state, true)).map(team => team.teamId))
      visibleTeamVotes = teamVotes.filter(vote => visibleIds.has(vote.teamId))
    }
    votes.sort((a, b) => a.voteOrder - b.voteOrder)
    visibleTeamVotes.sort((a, b) => a.teamName.localeCompare(b.teamName, 'zh-CN'))

    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u

    return res.set('Cache-Control', 'no-store').json({
      success: true,
      detail: {
        seatNumber,
        name: member.name || null,
        gender: member.gender || null,
        age: member.age || null,
        occupation: member.occupation || null,
        teamVotes: visibleTeamVotes.map(tv => ({ teamId: tv.teamId, teamName: tv.teamName })),
        votes: votes.map(v => ({
          voteOrder: v.voteOrder,
          playerId: v.playerId,
          playerName: userMap[v.playerId]?.name || null
        }))
      }
    })
  } catch (e) {
    console.error('Get player seat detail error:', e)
    res.status(500).json({ success: false, error: '获取评审投票详情失败', code: 'SERVER_ERROR' })
  }
})

module.exports = router
