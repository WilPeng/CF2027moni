const { generateId, getCurrentSeason, randomInt } = require('../utils/helpers')
const Round = require('../models/Round')
const RoundTeam = require('../models/RoundTeam')
const RoundTeamMember = require('../models/RoundTeamMember')
const TeamPerformance = require('../models/TeamPerformance')
const PlayerPerformance = require('../models/PlayerPerformance')
const Elimination = require('../models/Elimination')
const SafeTeam = require('../models/SafeTeam')
const User = require('../models/User')
const AudienceVoteFinalRanking = require('../models/AudienceVoteFinalRanking')
const AudienceVote = require('../models/AudienceVote')
const AudienceMember = require('../models/AudienceMember')
const DangerConfirm = require('../models/DangerConfirm')
const EliminationPk = require('../models/EliminationPk')
const { findShowFormat, roundIds, withRoundMutation } = require('./performanceMutation')
const { showSafety } = require('./performanceSafety')
const { getCollection } = require('../config/db')
const AudienceVoteSession = require('../models/AudienceVoteSession')

async function getStageEliminationPlan(round) {
  const session = await AudienceVoteSession.findOne({ roundId: { $in: roundIds(round) } })
  return session?.eliminationPlan
}

async function ensureStagePkOpen(round) {
  const plan = await getStageEliminationPlan(round)
  if (plan && plan.phase !== 'pk') throw new Error('确认舞台结果后才可进行 PK')
}

async function roundSafety(round, includeUnpublished = false) {
  const [format, manual] = await Promise.all([
    findShowFormat(round, { projection: {
      revealed: 1, published: 1, safetyRules: 1, 'result.safeTeams': 1,
      'result.shows.kind': 1, 'result.shows.safeTeams': 1, 'stageResults.kind': 1, 'stageResults.safeTeams': 1
    } }),
    SafeTeam.find({ round: round.index })
  ])
  const automatic = showSafety(format, includeUnpublished)
  const manualIds = new Set(manual.map(team => team.teamId))
  const members = manual.length ? await RoundTeamMember.find({ roundId: { $in: roundIds(round) } }) : []
  const teams = new Map(automatic.map(team => [team.teamId, team]))
  for (const team of manual) {
    const previous = teams.get(team.teamId)
    const playerIds = members.filter(member => member.teamId === team.teamId).map(member => member.playerId)
    teams.set(team.teamId, {
      teamId: team.teamId, teamName: team.teamName,
      playerIds: [...new Set([...(previous?.playerIds ?? []), ...playerIds])], reasons: previous?.reasons ?? []
    })
  }
  return {
    format, teams: [...teams.values()], manualIds,
    playerIds: new Set([...teams.values()].flatMap(team => team.playerIds))
  }
}

async function ensurePkEligible(round, ids) {
  const safety = await roundSafety(round, true)
  if (safety.format?.safetyRules?.length && !safety.format.published) {
    throw new Error('请先公布本轮安全资格和公演总榜')
  }
  if (ids.some(id => safety.playerIds.has(id))) throw new Error('已获安全资格的选手不能参加淘汰 PK 或被淘汰')
}

// ====================== 轮次解析工具 ======================

/**
 * 解析轮次索引（支持 round-1 / round_1 / 1 三种格式）
 */
function parseRoundIndex(roundIdOrIndex) {
  if (typeof roundIdOrIndex === 'number') return roundIdOrIndex
  if (typeof roundIdOrIndex !== 'string') return null
  const match = roundIdOrIndex.match(/^round[_-](\d+)$/)
  if (match) return parseInt(match[1])
  const num = parseInt(roundIdOrIndex)
  if (!isNaN(num)) return num
  return null
}

/**
 * 队伍/成员等数据在不同历史阶段可能使用数据库 UUID 或前端 round-N 两种 roundId，
 * 统一生成兼容两种格式的查询条件，避免同一轮数据查不到。
 */
function roundIdFilter(round) {
  if (!round) return null
  const variants = [round.id, `round-${round.index}`].filter(Boolean)
  return variants.length > 1 ? { $in: variants } : variants[0]
}

/**
 * 获取 Round 对象（数据库 UUID），同时返回 frontRoundId
 */
async function resolveRoundDetail(roundIdOrIndex) {
  const idx = parseRoundIndex(roundIdOrIndex)
  if (idx === null) return null

  const season = await getCurrentSeason()
  if (!season) return null

  let round = await Round.findOne({ seasonId: season.id, index: idx })
  const frontRoundId = `round-${idx}`

  if (!round) {
    round = new Round({
      id: generateId(),
      seasonId: season.id,
      index: idx,
      stage: 'elimination',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    })
    await round.save()
  }

  return { round, frontRoundId, roundIndex: idx }
}

// ====================== 1. 获取淘汰统计 ======================

async function getEliminationStats(roundIndex) {
  const season = await getCurrentSeason()
  if (!season) {
    return {
      totalPlayers: 0, eliminatedCount: 0, activeCount: 0,
      eliminationRate: 0, currentRound: 0, eliminatedList: []
    }
  }

  const users = await User.find({})
  const players = users.filter(u => u.role !== 'admin')

  const totalPlayers = players.length
  const eliminatedPlayers = players.filter(u => u.status === 'eliminated')
  const activePlayers = players.filter(u => u.status !== 'eliminated')
  const eliminatedCount = eliminatedPlayers.length
  const activeCount = activePlayers.length
  const eliminationRate = totalPlayers > 0 ? parseFloat(((eliminatedCount / totalPlayers) * 100).toFixed(1)) : 0

  // 获取已淘汰选手列表
  const roundDetail = roundIndex !== undefined ? await resolveRoundDetail(roundIndex) : null
  const elimFilter = roundDetail ? { roundId: roundDetail.round.id, eliminated: true } : { eliminated: true }
  const elimRecords = await Elimination.find(elimFilter)
  elimRecords.sort((a, b) => (a.rank || 999) - (b.rank || 999))

  const eliminatedList = elimRecords.map(e => ({
    id: e.id,
    userId: e.playerId || e.userId,
    userName: e.userName,
    teamName: e.teamName || null,
    round: e.roundIndex ?? null,
    rank: e.rank ?? null,
    finalScore: e.finalScore ?? null,
    reason: e.reason || '',
    eliminated: e.eliminated,
    eliminatedAt: e.eliminatedAt || null
  }))

  // 获取当前轮次
  let currentRound = season.currentRound
  if (roundDetail) {
    currentRound = roundDetail.roundIndex
  }

  return {
    totalPlayers,
    eliminatedCount,
    activeCount,
    eliminationRate,
    currentRound,
    eliminatedList
  }
}

// ====================== 2. 获取当前淘汰名单 ======================

async function getEliminationList(roundIndex) {
  const roundDetail = roundIndex !== undefined ? await resolveRoundDetail(roundIndex) : null
  const filter = roundDetail
    ? { roundId: roundDetail.round.id, eliminated: true }
    : { eliminated: true }

  const elimRecords = await Elimination.find(filter)
  elimRecords.sort((a, b) => (a.rank || 999) - (b.rank || 999))

  return elimRecords.map(e => ({
    id: e.id,
    userId: e.playerId || e.userId,
    userName: e.userName,
    teamName: e.teamName || null,
    round: e.roundIndex ?? null,
    rank: e.rank ?? null,
    finalScore: e.finalScore ?? null,
    reason: e.reason || '',
    eliminated: e.eliminated,
    eliminatedAt: e.eliminatedAt || null
  }))
}

// ====================== 3. 获取完整淘汰历史 ======================

async function getEliminationHistory() {
  const elimRecords = await Elimination.find({})
  elimRecords.sort((a, b) => {
    if (a.roundIndex !== b.roundIndex) return (a.roundIndex || 0) - (b.roundIndex || 0)
    return (a.rank || 999) - (b.rank || 999)
  })

  return elimRecords.map(e => ({
    id: e.id,
    userId: e.playerId || e.userId,
    userName: e.userName,
    teamName: e.teamName || null,
    round: e.roundIndex ?? null,
    rank: e.rank ?? null,
    finalScore: e.finalScore ?? null,
    reason: e.reason || '',
    eliminated: e.eliminated,
    eliminatedAt: e.eliminatedAt || null,
    restoredAt: e.restoredAt || null
  }))
}

// ====================== 获取大众喜爱度排名（辅助函数） ======================

/**
 * 获取选手个人喜爱度排名数据（按得票数排序）
 * 优先级：AudienceVoteFinalRanking > AudienceVote原始票数 > PlayerPerformance.rank
 * @param {object} round - Round 数据库对象
 * @returns {Map<string, {votes: number, popularityRank: number}>} playerId -> 票数和排名
 */
async function getPopularityRankings(round) {
  // 1. 优先使用已释放的最终排名
  const finalRanking = await AudienceVoteFinalRanking.findOne({ roundId: round.id })
  if (finalRanking && Array.isArray(finalRanking.rankings) && finalRanking.rankings.length > 0) {
    const result = new Map()
    for (const r of finalRanking.rankings) {
      result.set(r.playerId, { votes: r.votes || 0, popularityRank: r.rank || 999 })
    }
    return result
  }

  // 2. 其次从 AudienceVote 统计票数
  const votes = await AudienceVote.find({ roundId: round.id })
  if (votes.length > 0) {
    const voteCounts = {}
    for (const v of votes) {
      voteCounts[v.playerId] = (voteCounts[v.playerId] || 0) + 1
    }
    // 按票数排序
    const sorted = Object.entries(voteCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([playerId, count], idx) => ({ playerId, votes: count, rank: idx + 1 }))
    const result = new Map()
    for (const r of sorted) result.set(r.playerId, { votes: r.votes, popularityRank: r.rank })
    return result
  }

  // 3. 无可用的喜爱度数据，返回空
  return new Map()
}

// ====================== 4. 获取排名列表 ======================

async function getRankingList(roundIndex) {
  const roundDetail = roundIndex !== undefined ? await resolveRoundDetail(roundIndex) : null
  if (!roundDetail) {
    // 没有轮次信息，返回所有活跃选手
    const users = await User.find({})
    const players = users.filter(u => u.role !== 'admin')
    const rankings = players.map((u, i) => ({
      rank: i + 1,
      userId: u.id,
      name: u.name,
      teamId: null,
      teamName: null,
      finalScore: null,
      status: u.status === 'eliminated' ? 'eliminated' : 'safe',
      isDanger: false
    }))
    return { rankings }
  }

  const { round, frontRoundId } = roundDetail

  // 获取公演结果（用 dbRoundId 查询）
  const playerPerfs = await PlayerPerformance.find({ roundId: round.id })

  // 获取大众喜爱度排名（按得票数）
  const popularityRankings = await getPopularityRankings(round)

  // 按喜爱度排序（优先按喜爱度票数，无可比的数据用 PlayerPerformance.rank）
  const hasPopularity = popularityRankings.size > 0
  // 合并选手表现与喜爱度数据
  const enrichedPlayerPerfs = playerPerfs.map(pp => {
    const pop = popularityRankings.get(pp.playerId)
    return {
      ...(pp.toObject ? pp.toObject() : pp),
      popularityVotes: pop?.votes || 0,
      popularityRank: pop?.popularityRank || 999
    }
  })
  if (hasPopularity) {
    // 按喜爱度票数降序，同票按原始 rank 升序
    enrichedPlayerPerfs.sort((a, b) => b.popularityVotes - a.popularityVotes || (a.rank || 999) - (b.rank || 999))
  } else {
    // 无喜爱度数据，按原始公演排名
    enrichedPlayerPerfs.sort((a, b) => (a.rank || 999) - (b.rank || 999))
  }

  // 获取安全团
  const safety = await roundSafety(round)

  // 获取淘汰记录
  const elimRecords = await Elimination.find({ roundId: round.id, eliminated: true })
  const eliminatedPlayerIds = new Set()
  for (const e of elimRecords) {
    if (e.playerId) eliminatedPlayerIds.add(e.playerId)
    if (e.userId) eliminatedPlayerIds.add(e.userId)
  }

  // 获取用户信息
  const users = await User.find({})
  const userMap = {}
  for (const u of users) userMap[u.id] = u

  // 获取队伍信息（兼容 UUID / round-N 两种存储方式）
  const members = await RoundTeamMember.find({ roundId: roundIdFilter(round) })
  const playerToTeam = new Map()
  for (const m of members) playerToTeam.set(m.playerId, m.teamId)

  const teams = await RoundTeam.find({ roundId: roundIdFilter(round) })
  const teamMap = {}
  for (const t of teams) teamMap[t.id] = t

  const totalPlayers = enrichedPlayerPerfs.length
  const dangerLine = Math.ceil(totalPlayers / 2) // 后50%是危险区

  const rankings = enrichedPlayerPerfs.map((pp, idx) => {
    const rank = idx + 1
    const userId = pp.playerId
    const user = userMap[userId]
    const teamId = playerToTeam.get(userId) || pp.teamId || null
    const team = teamId ? teamMap[teamId] : null

    let status = 'safe'
    let isDanger = false

    if (eliminatedPlayerIds.has(userId)) {
      status = 'eliminated'
    } else if (rank > dangerLine && !safety.playerIds.has(userId) && !safety.manualIds.has(teamId)) {
      status = 'danger'
      isDanger = true
    } else if (safety.playerIds.has(userId) || safety.manualIds.has(teamId)) {
      status = 'safe'
    } else {
      status = rank <= dangerLine ? 'safe' : 'danger'
      isDanger = status === 'danger'
    }

    return {
      rank,
      userId,
      name: pp.playerName || (user?.name) || userId,
      teamId,
      teamName: team?.name || pp.teamName || null,
      finalScore: (pp.stageRating ? pp.playerScore : pp.finalScore) ?? null,
      popularityVotes: pp.popularityVotes || 0,
      status,
      isDanger
    }
  })

  return { rankings }
}

// ====================== 5. 获取淘汰候选选手 ======================

async function getEliminationCandidates(roundIdOrIndex) {
  const roundDetail = await resolveRoundDetail(roundIdOrIndex)
  if (!roundDetail) throw new Error('无效的轮次参数')

  const { round, frontRoundId } = roundDetail

  // 获取安全团
  const safety = await roundSafety(round)

  // 获取已淘汰的选手
  const elimRecords = await Elimination.find({ roundId: round.id, eliminated: true })
  const eliminatedPlayerIds = new Set()
  for (const e of elimRecords) {
    if (e.playerId) eliminatedPlayerIds.add(e.playerId)
    if (e.userId) eliminatedPlayerIds.add(e.userId)
  }

  // 获取公演结果
  const playerPerfs = await PlayerPerformance.find({ roundId: round.id })

  // 获取大众喜爱度排名（按得票数）
  const popularityRankings = await getPopularityRankings(round)

  // 按喜爱度排序
  const hasPopularity = popularityRankings.size > 0
  const enrichedPlayerPerfs = playerPerfs.map(pp => {
    const pop = popularityRankings.get(pp.playerId)
    return {
      ...(pp.toObject ? pp.toObject() : pp),
      popularityVotes: pop?.votes || 0,
      popularityRank: pop?.popularityRank || 999
    }
  })
  if (hasPopularity) {
    enrichedPlayerPerfs.sort((a, b) => b.popularityVotes - a.popularityVotes || (a.rank || 999) - (b.rank || 999))
  } else {
    enrichedPlayerPerfs.sort((a, b) => (a.rank || 999) - (b.rank || 999))
  }

  const teamPerfs = await TeamPerformance.find({ roundId: round.id })
  const teamPerfMap = {}
  for (const tp of teamPerfs) teamPerfMap[tp.teamId] = tp

  // 获取队伍信息（兼容 UUID / round-N 两种存储方式）
  const members = await RoundTeamMember.find({ roundId: roundIdFilter(round) })
  const playerToTeam = new Map()
  for (const m of members) playerToTeam.set(m.playerId, m.teamId)

  const teams = await RoundTeam.find({ roundId: roundIdFilter(round) })
  const teamMap = {}
  for (const t of teams) teamMap[t.id] = t

  // 获取用户
  const users = await User.find({})
  const userMap = {}
  for (const u of users) userMap[u.id] = u

  const totalPlayers = enrichedPlayerPerfs.length
  const dangerLine = Math.ceil(totalPlayers / 2)

  // 筛选危险区选手（未被淘汰 + 喜爱度排名在后50% + 不在安全团）
  const candidates = enrichedPlayerPerfs
    .filter((pp, idx) => {
      if (eliminatedPlayerIds.has(pp.playerId)) return false
      if (safety.playerIds.has(pp.playerId) || safety.manualIds.has(pp.teamId)) return false
      return (idx + 1) > dangerLine
    })
    .map(pp => {
      const userId = pp.playerId
      const user = userMap[userId]
      const teamId = playerToTeam.get(userId) || pp.teamId || null
      const team = teamId ? teamMap[teamId] : null
      const tp = teamId ? teamPerfMap[teamId] : null

      return {
        userId,
        userName: pp.playerName || (user?.name) || userId,
        teamName: team?.name || pp.teamName || null,
        teamId,
        teamShowScore: tp?.finalVotes ?? tp?.finalScore ?? null,
        personalScore: (pp.stageRating ? pp.playerScore : pp.finalScore) ?? null,
        popularityVotes: pp.popularityVotes || 0,
        rank: pp.rank ?? null
      }
    })

  return candidates
}

// ====================== 6. 手动批量淘汰 ======================

async function manualEliminate(params) {
  const { userIds, playerIds, reason = '管理员手动淘汰', round: roundIndex } = params
  const ids = Array.isArray(userIds) && userIds.length > 0 ? userIds : (Array.isArray(playerIds) ? playerIds : [])

  if (ids.length === 0) {
    throw new Error('请选择要淘汰的选手')
  }

  // 解析轮次
  let dbRoundId = null
  let roundIdx = roundIndex
  if (roundIndex !== undefined) {
    const roundDetail = await resolveRoundDetail(roundIndex)
    if (roundDetail) {
      dbRoundId = roundDetail.round.id
      roundIdx = roundDetail.roundIndex
    }
  }

  // 如果没有指定轮次，使用当前赛季轮次
  if (!dbRoundId) {
    const season = await getCurrentSeason()
    if (season) {
      const rd = await resolveRoundDetail(season.currentRound)
      if (rd) {
        dbRoundId = rd.round.id
        roundIdx = rd.roundIndex
      }
    }
  }

  const users = await User.find({})
  const userMap = {}
  for (const u of users) userMap[u.id] = u

  // 获取公演结果
  const playerPerfs = dbRoundId ? await PlayerPerformance.find({ roundId: dbRoundId }) : []
  const playerPerfMap = new Map()
  for (const pp of playerPerfs) playerPerfMap.set(pp.playerId, pp)

  // 获取队伍信息（兼容 UUID / round-N 两种存储方式）
  const frontRoundId = `round-${roundIdx || 1}`
  const roundIdVariants = [dbRoundId, frontRoundId].filter(Boolean)
  const roundFilter = roundIdVariants.length > 1 ? { $in: roundIdVariants } : roundIdVariants[0]
  const members = await RoundTeamMember.find({ roundId: roundFilter })
  const playerToTeam = new Map()
  for (const m of members) playerToTeam.set(m.playerId, m.teamId)

  const teams = await RoundTeam.find({ roundId: roundFilter })
  const teamMap = {}
  for (const t of teams) teamMap[t.id] = t

  const eliminatedList = []
  const failedList = []

  // 获取安全团列表（如果指定了轮次）
  const safety = dbRoundId ? await roundSafety({ id: dbRoundId, index: roundIdx }, true) : null
  if (safety?.format?.safetyRules?.length && !safety.format.published) {
    throw new Error('请先公布本轮安全资格和公演总榜')
  }

  for (const userId of ids) {
    const user = userMap[userId]
    if (!user) {
      failedList.push({ userId, reason: '用户不存在' })
      continue
    }
    if (user.role === 'admin') {
      failedList.push({ userId, userName: user.name, reason: '不能淘汰管理员' })
      continue
    }
    if (user.status === 'eliminated') {
      failedList.push({ userId, userName: user.name, reason: '该选手已被淘汰' })
      continue
    }

    // 检查是否在安全团（如果能确定队伍）
    const teamId = playerToTeam.get(userId) || null
    if (safety?.playerIds.has(userId) || safety?.manualIds.has(teamId)) {
      failedList.push({ userId, userName: user.name, reason: '该选手在安全团中，不能淘汰' })
      continue
    }

    // 更新用户状态
    user.status = 'eliminated'
    await user.save()

    const pp = playerPerfMap.get(userId)
    const teamName = teamId ? teamMap[teamId]?.name || null : null

    // 写入淘汰记录
    const elim = new Elimination({
      id: generateId(),
      roundId: dbRoundId,
      roundIndex: roundIdx,
      playerId: userId,
      userId,
      userName: user.name,
      teamId,
      teamName,
      finalScore: (pp?.stageRating ? pp.playerScore : pp?.finalScore) ?? null,
      rank: pp?.rank ?? null,
      reason,
      eliminated: true,
      eliminatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString()
    })
    await elim.save()

    eliminatedList.push({
      userId,
      userName: user.name,
      rank: pp?.rank ?? null,
      finalScore: (pp?.stageRating ? pp.playerScore : pp?.finalScore) ?? null
    })
  }

  return {
    round: roundIdx,
    eliminatedList,
    eliminatedCount: eliminatedList.length,
    failedList,
    failedCount: failedList.length
  }
}

// ====================== 7. 恢复被淘汰选手 ======================

async function restorePlayer(userId) {
  const user = await User.findOne({ id: userId })
  if (!user) throw new Error('用户不存在')

  user.status = 'active'
  await user.save()

  // 将最新的淘汰记录标记为已恢复
  const elimRecords = await Elimination.find({ playerId: userId, eliminated: true })
  elimRecords.sort((a, b) => new Date(b.eliminatedAt || b.createdAt) - new Date(a.eliminatedAt || a.createdAt))
  if (elimRecords.length > 0) {
    const latest = elimRecords[0]
    latest.eliminated = false
    latest.restoredAt = new Date().toISOString()
    await latest.save()
  }

  return {
    userId: user.id,
    name: user.name,
    status: 'active'
  }
}

// ====================== 8. 标记安全团 ======================

async function markSafeTeams(roundIndex, teamIds) {
  if (!Array.isArray(teamIds) || teamIds.length === 0) {
    throw new Error('请选择要标记的队伍')
  }
  if (typeof roundIndex !== 'number' || roundIndex < 1) {
    throw new Error('无效的轮次参数')
  }

  // 获取队伍信息（兼容 UUID / round-N 两种存储方式）
  const markRoundDetail = await resolveRoundDetail(roundIndex)
  if (!markRoundDetail) throw new Error('无效的轮次参数')
  const { round } = markRoundDetail

  return withRoundMutation(round, async () => {
    const [format, danger, teams] = await Promise.all([
      findShowFormat(round, { projection: { safetyRules: 1 } }),
      DangerConfirm.findOne({ roundId: round.id, confirmed: true }),
      RoundTeam.find({ roundId: roundIdFilter(round) })
    ])
    const teamMap = new Map(teams.map(team => [team.id, team]))
    if (format?.safetyRules?.length) throw new Error('本轮按预先准备的规则自动判定安全团')
    if (danger || await getStageEliminationPlan(round)) throw new Error('已进入舞台或确认危险名单，安全团已锁定')
    if (teamIds.some(id => !teamMap.has(id))) throw new Error('所选队伍不属于本轮')
    await SafeTeam.deleteMany({ round: roundIndex })
    const results = []
    const now = new Date().toISOString()
    for (const teamId of new Set(teamIds)) {
      const safeTeam = new SafeTeam({
        id: `st-${teamId}`, round: roundIndex, teamId, teamName: teamMap.get(teamId).name,
        markedAt: now, createdAt: now, updatedAt: now
      })
      await safeTeam.save()
      results.push(safeTeam.toObject())
    }
    return results
  })
}

// ====================== 9. 获取安全团列表 ======================

async function getSafeTeams(roundIndex) {
  if (Number.isInteger(roundIndex) && roundIndex > 0) {
    const season = await getCurrentSeason()
    const round = season && await Round.findOne({ seasonId: season.id, index: roundIndex })
    if (round) {
      const { teams } = await roundSafety(round)
      return teams.map(team => ({ ...team, id: `st-${team.teamId}`, round: roundIndex }))
    }
  }
  const filter = {}
  if (roundIndex !== undefined) {
    filter.round = roundIndex
  }

  const safeTeams = await SafeTeam.find(filter)
  safeTeams.sort((a, b) => (a.round || 0) - (b.round || 0))

  return safeTeams.map(st => ({
    id: st.id,
    round: st.round,
    teamId: st.teamId,
    teamName: st.teamName || null,
    markedAt: st.markedAt || st.createdAt || null
  }))
}

// ====================== 10. 危险名单与 PK 淘汰 ======================

const PK_ATTRIBUTES = ['vocal', 'dance', 'charm']
const AUDIENCE_COUNT = 1000
const PK_SIZE_DEFAULT = 3
const PK_SIZE_MIN = 2
const PK_SIZE_MAX = 10
// 危险区选手固定色板（按队列顺序分配，持久化到后端，全员一致展示）
const DANGER_COLOR_PALETTE = ['#e74c3c', '#f39c12', '#27ae60', '#2980b9', '#8e44ad', '#16a085', '#c0392b', '#d35400', '#2c3e50', '#7f8c8d']

/**
 * 获取本轮个人喜爱度（得票数）映射：playerId -> { votes, popularityRank }
 * 优先级：AudienceVoteFinalRanking > AudienceVote 票数统计
 */
async function getRoundPopularityMap(round) {
  const map = new Map()
  const filter = { roundId: { $in: roundIds(round) } }
  const [finalRanking, session] = await Promise.all([
    AudienceVoteFinalRanking.findOne(filter), AudienceVoteSession.findOne(filter)
  ])
  const rankings = finalRanking?.rankings ?? session?.reveal?.rankings
  if (rankings?.length) {
    for (const r of rankings) {
      map.set(r.playerId, { votes: r.votes || 0, popularityRank: r.rank || 999 })
    }
    return map
  }
  const votes = await AudienceVote.find(filter)
  const voteCounts = {}
  for (const v of votes) voteCounts[v.playerId] = (voteCounts[v.playerId] || 0) + 1
  const sorted = Object.entries(voteCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([playerId, count], idx) => ({ playerId, votes: count, rank: idx + 1 }))
  for (const r of sorted) map.set(r.playerId, { votes: r.votes, popularityRank: r.rank })
  return map
}

/**
 * 组装队列条目：补充选手姓名/队伍/喜爱度信息
 * @param {boolean} keepOrder - true 时保持传入 playerIds 的顺序（用于管理员手动排序）
 */
async function buildQueueEntries(round, frontRoundId, playerIds, keepOrder = false) {
  const users = await User.find({})
  const userMap = {}
  for (const u of users) userMap[u.id] = u

  const members = await RoundTeamMember.find({ roundId: { $in: [round.id, frontRoundId].filter(Boolean) } })
  const playerToTeam = new Map()
  for (const m of members) playerToTeam.set(m.playerId, m.teamId)

  const teams = await RoundTeam.find({ roundId: { $in: [round.id, frontRoundId].filter(Boolean) } })
  const teamMap = {}
  for (const t of teams) teamMap[t.id] = t

  const popularityMap = await getRoundPopularityMap(round)

  const entries = playerIds.map(pid => {
    const u = userMap[pid]
    const teamId = playerToTeam.get(pid) || null
    const team = teamId ? teamMap[teamId] : null
    const pop = popularityMap.get(pid)
    return {
      playerId: pid,
      playerName: u?.name || pid,
      teamId,
      teamName: team?.name || null,
      popularityVotes: pop?.votes || 0,
      popularityRank: pop?.popularityRank || 999
    }
  })

  if (!keepOrder) {
    // 按个人喜爱度从低到高排序（票数少的排前面）
    entries.sort((a, b) => a.popularityVotes - b.popularityVotes || a.popularityRank - b.popularityRank)
  }
  return entries
}

/**
 * 确认危险名单（管理员圈定若干人，进入淘汰环节前）
 * @param {number} roundIndex
 * @param {string[]} playerIds
 */
async function confirmDangerList(roundIndex, playerIds) {
  const roundDetail = await resolveRoundDetail(roundIndex)
  if (!roundDetail) throw new Error('无效的轮次参数')
  const { round, frontRoundId } = roundDetail
  return withRoundMutation(round, () => confirmRoundDanger(round, frontRoundId, playerIds))
}

async function confirmRoundDanger(round, frontRoundId, playerIds) {
  const roundIndex = round.index
  if (!Array.isArray(playerIds)) {
    throw new Error('请选择至少一名危险选手')
  }
  if (await getStageEliminationPlan(round)) throw new Error('请在舞台与淘汰工作区确认舞台结果')
  const safety = await roundSafety(round, true)
  if (safety.format && !safety.format.published) throw new Error('请先公布公演总榜')
  if (playerIds.some(id => safety.playerIds.has(id))) {
    throw new Error('已获安全资格的选手不能加入危险名单')
  }

  // 去重并过滤已淘汰选手
  const users = await User.find({})
  const userMap = {}
  for (const u of users) userMap[u.id] = u
  const validIds = [...new Set(playerIds)].filter(pid => {
    const u = userMap[pid]
    return u && u.role !== 'admin' && u.status !== 'eliminated'
  })
  if (validIds.length === 0) {
    const roundPlayers = playerIds.length === 0 && await PlayerPerformance.find({ roundId: { $in: roundIds(round) } })
    const allSafe = roundPlayers && roundPlayers.length > 0 && roundPlayers.every(player => safety.playerIds.has(player.playerId))
    if (!allSafe) throw new Error('没有有效的危险选手')
  }

  // 清除旧的名单与 PK 记录（保留管理员已设置的 PK 人数）
  const prevConfirm = await DangerConfirm.findOne({ roundId: round.id })
  const prevPkSize = normalizePkSize(prevConfirm?.pkSize)
  await DangerConfirm.deleteMany({ roundId: round.id })
  await EliminationPk.deleteMany({ roundId: round.id })

  // 按喜爱度从低到高排序
  const queue = await buildQueueEntries(round, frontRoundId, validIds)

  // 为每位危险选手分配固定颜色（按队列顺序）
  const colors = {}
  queue.forEach((q, idx) => {
    colors[q.playerId] = DANGER_COLOR_PALETTE[idx % DANGER_COLOR_PALETTE.length]
  })

  const confirm = new DangerConfirm({
    id: generateId(),
    roundId: round.id,
    roundIndex,
    playerIds: queue.map(q => q.playerId),
    colors,
    queueOrder: queue.map(q => q.playerId),
    pkSize: prevPkSize,
    confirmed: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  })
  await confirm.save()

  return {
    roundIndex,
    confirmedPlayerIds: queue.map(q => q.playerId),
    queue,
    colors
  }
}

async function applyStageDecisions(round, decisions, rules) {
  const farewell = decisions.filter(player => player.outcome === 'farewell')
  const dangerIds = decisions.filter(player => player.outcome === 'danger').map(player => player.playerId)
  const frontRoundId = `round-${round.index}`
  const queue = await buildQueueEntries(round, frontRoundId, dangerIds)
  const eliminated = await buildQueueEntries(round, frontRoundId, farewell.map(player => player.playerId), true)
  const reasonByMethod = { popularity: '团内个人喜爱度淘汰', ballot: '团内投票淘汰', manual: '团内管理员指定淘汰' }
  const records = getCollection('Elimination')
  const users = getCollection('User')
  const now = new Date().toISOString()
  for (const [index, player] of eliminated.entries()) {
    const rule = rules.find(item => item.teamId === farewell[index].ruleTeamId)
    const id = `stage-elimination-${round.id}-${player.playerId}`
    await records.updateOne({ _id: id }, { $setOnInsert: {
      id, roundId: round.id, roundIndex: round.index, playerId: player.playerId,
      userId: player.playerId, userName: player.playerName, teamId: player.teamId, teamName: player.teamName,
      reason: farewell[index].overallStep ? '全场个人喜爱度淘汰' : reasonByMethod[rule?.method] ?? '舞台揭晓淘汰', eliminated: true,
      eliminatedAt: now, createdAt: now, updatedAt: now
    } }, { upsert: true })
    await users.updateOne({ id: player.playerId }, { $set: { status: 'eliminated' } })
  }
  if (!queue.length) return
  const order = queue.map(player => player.playerId)
  const colors = Object.fromEntries(order.map((id, index) => [id, DANGER_COLOR_PALETTE[index % DANGER_COLOR_PALETTE.length]]))
  const previous = await DangerConfirm.findOne({ roundId: round.id })
  await new DangerConfirm({
    ...previous?.toObject(), id: previous?.id ?? `stage-danger-${round.id}`, roundId: round.id, roundIndex: round.index,
    playerIds: order, queueOrder: order, colors, confirmed: true, pkSize: normalizePkSize(previous?.pkSize), updatedAt: now
  }).save()
}

async function closeStageDanger(round) {
  const confirm = await DangerConfirm.findOne({ roundId: round.id, confirmed: true })
  if (confirm) {
    confirm.confirmed = false
    confirm.updatedAt = new Date().toISOString()
    await confirm.save()
  }
}

async function hasReleasedPopularity(round) {
  return Boolean(await AudienceVoteFinalRanking.findOne({ roundId: { $in: roundIds(round) } }))
}

function hideQueuePopularity(queue) {
  return queue?.map(({ popularityVotes, popularityRank, ...entry }) => entry)
}

function hidePkPopularity(pk) {
  return pk && { ...pk, queueBefore: hideQueuePopularity(pk.queueBefore), queueAfter: hideQueuePopularity(pk.queueAfter) }
}

/**
 * 获取危险名单状态（已确认名单 + 队列 + 选手信息）
 * @param {number} roundIndex
 * @param {boolean} isAdmin - 是否管理员（影响 pendingPk 是否含敏感信息）
 */
async function getDangerStatus(roundIndex, isAdmin = false) {
  const roundDetail = await resolveRoundDetail(roundIndex)
  if (!roundDetail) throw new Error('无效的轮次参数')
  const { round, frontRoundId } = roundDetail

  const [confirm, safety] = await Promise.all([
    DangerConfirm.findOne({ roundId: round.id }), roundSafety(round)
  ])
  if (!confirm?.confirmed) {
    return { roundIndex, confirmed: false, playerIds: [], queue: [], colors: {}, pkSize: PK_SIZE_DEFAULT, safeTeams: safety.teams }
  }

  // 已处理的选手（被 PK 裁定为安全或淘汰）
  const pks = await EliminationPk.find({ roundId: round.id, status: 'resolved' })

  const users = await User.find({})
  const userMap = {}
  for (const u of users) userMap[u.id] = u

  const processedIds = new Set()
  for (const pk of pks) {
    for (const p of pk.players) {
      if (p.decision === 'safe' || p.decision === 'eliminated') processedIds.add(p.playerId)
    }
  }
  const isActivePending = (pid) => {
    const u = userMap[pid]
    if (!u) return false
    if (u.status === 'eliminated') return false
    if (processedIds.has(pid) || safety.playerIds.has(pid)) return false
    return true
  }

  // 队列顺序来源：管理员手动调整的 queueOrder > 最近一场 queueAfter 快照 > 初始名单
  let baseOrder = null
  if (Array.isArray(confirm.queueOrder) && confirm.queueOrder.length > 0) {
    baseOrder = confirm.queueOrder
  } else if (pks.length > 0) {
    const latest = pks[pks.length - 1]
    if (Array.isArray(latest.queueAfter) && latest.queueAfter.length > 0) {
      baseOrder = latest.queueAfter.map(q => q.playerId)
    }
  }
  if (!baseOrder) baseOrder = confirm.playerIds

  const orderedIds = baseOrder.filter(isActivePending)
  // 兜底：把名单中遗漏的选手补到队尾
  for (const pid of (confirm.playerIds || [])) {
    if (!orderedIds.includes(pid) && isActivePending(pid)) orderedIds.push(pid)
  }

  const queue = await buildQueueEntries(round, frontRoundId, orderedIds, true)
  const popularityVisible = isAdmin || await hasReleasedPopularity(round)
  const pendingPk = sanitizePendingPk(await getPendingPk(round), isAdmin)

  return {
    roundIndex,
    confirmed: true,
    playerIds: confirm.playerIds.filter(id => !safety.playerIds.has(id)),
    safeTeams: safety.teams,
    colors: confirm.colors || {},
    pkSize: normalizePkSize(confirm.pkSize),
    queue: popularityVisible ? queue : hideQueuePopularity(queue),
    pendingPk: popularityVisible ? pendingPk : hidePkPopularity(pendingPk)
  }
}

/** 规范化 PK 人数（2~10，默认 3） */
function normalizePkSize(size) {
  const n = parseInt(size)
  if (!Number.isFinite(n)) return PK_SIZE_DEFAULT
  return Math.min(Math.max(n, PK_SIZE_MIN), PK_SIZE_MAX)
}

/**
 * 对 pendingPk 脱敏：管理员可见完整（含权重/票数）；选手端可见评审投票投给谁（查票区），但不展示具体票数
 */
function sanitizePendingPk(pk, isAdmin) {
  if (!pk) return null
  const isResolved = pk.status === 'resolved'
  const sanitized = { ...pk }
  if (!isAdmin) {
    sanitized.players = (pk.players || []).map(p => ({
      playerId: p.playerId,
      playerName: p.playerName,
      teamId: p.teamId || null,
      teamName: p.teamName || null,
      votes: isResolved ? (p.votes || 0) : null,
      decision: p.decision || null
    }))
    // 选手端保留评审投票明细（展示查票区），但不展示具体票数
    sanitized.voteDetails = (pk.voteDetails || []).map(v => ({
      seatNumber: v.seatNumber,
      audienceName: v.audienceName,
      gender: v.gender || null,
      age: v.age || null,
      occupation: v.occupation || null,
      playerId: v.playerId
    }))
    // 不向选手暴露属性权重
    if (sanitized.players) {
      sanitized.players = sanitized.players.map(p => ({ ...p, weight: undefined }))
    }
  }
  return sanitized
}

/**
 * 获取当前待处理的 PK（proposed 或 voting 状态，尚未裁定）
 * 刷新容错：管理员在发起/投票/裁定前刷新页面，可从这里恢复进行中的 PK
 */
async function getPendingPk(round) {
  const pk = await EliminationPk.findOne({ roundId: round.id, status: { $in: ['proposed', 'voting'] } })
  return pk ? pk.toObject() : null
}

/**
 * 获取 PK 队列（当前危险名单中仍可参与 PK 的选手）
 */
async function getPkQueue(roundIndex, isAdmin = false) {
  const status = await getDangerStatus(roundIndex, isAdmin)
  return status.queue
}

/**
 * 选手提交 PK 申请（队首挑战者 + 2 名对手；属性由管理员在发起时选择）
 * @param {number} roundIndex
 * @param {object} params { challengerId, opponentIds, proposerId }
 */
async function proposePk(roundIndex, { challengerId, opponentIds, proposerId }) {
  const roundDetail = await resolveRoundDetail(roundIndex)
  if (!roundDetail) throw new Error('无效的轮次参数')
  const { round, frontRoundId } = roundDetail
  await ensureStagePkOpen(round)

  const confirm = await DangerConfirm.findOne({ roundId: round.id })
  if (!confirm || !confirm.confirmed) throw new Error('尚未确认危险名单')

  const pkSize = normalizePkSize(confirm.pkSize)
  const opponentCount = pkSize - 1

  if (!challengerId) throw new Error('缺少挑战者')
  if (!Array.isArray(opponentIds) || opponentIds.length !== opponentCount) {
    throw new Error(`请选择 ${opponentCount} 名对手`)
  }

  // 队首必须是挑战者
  const queue = await getPkQueue(roundIndex, true)
  if (queue.length === 0) throw new Error('危险队列已为空')
  if (queue[0].playerId !== challengerId) {
    throw new Error('只能由队列第一人发起 PK')
  }

  // 申请人必须是队首挑战者本人
  if (proposerId && proposerId !== challengerId) {
    throw new Error('只有队首本人可以发起 PK')
  }

  // 对手校验：不能是挑战者、不能重复、必须在危险队列中
  const opponentSet = new Set(opponentIds)
  if (opponentSet.has(challengerId)) throw new Error('对手不能包含挑战者')
  if (opponentSet.size !== opponentCount) throw new Error('对手不能重复')
  for (const oid of opponentIds) {
    if (!queue.some(q => q.playerId === oid)) {
      throw new Error('对手必须在危险队列中')
    }
  }

  // 已有待处理的 PK（proposed/voting）则不允许重复提交
  const existing = await EliminationPk.findOne({ roundId: round.id, status: { $in: ['proposed', 'voting'] } })
  if (existing) throw new Error('已有待处理的 PK，请等待管理员处理')

  // 组装选手信息（不含属性权重，属性由管理员发起时选择）
  const users = await User.find({})
  const userMap = {}
  for (const u of users) userMap[u.id] = u

  const pkPlayerIds = [challengerId, ...opponentIds]
  await ensurePkEligible(round, pkPlayerIds)
  const players = pkPlayerIds.map(pid => {
    const u = userMap[pid]
    const q = queue.find(x => x.playerId === pid)
    return {
      playerId: pid,
      playerName: u?.name || pid,
      teamId: q?.teamId || null,
      teamName: q?.teamName || null,
      weight: 0,          // 属性未定，管理员发起时填充
      votes: 0,
      decision: null
    }
  })

  const pkCount = await EliminationPk.countDocuments({ roundId: round.id })
  const pk = new EliminationPk({
    id: generateId(),
    roundId: round.id,
    roundIndex,
    pkIndex: pkCount + 1,
    attribute: null,          // 管理员发起时选择
    challengerId,
    proposerId,
    players,
    queueBefore: queue.map(q => ({ ...q })),
    queueAfter: [],
    status: 'proposed',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  })
  await pk.save()

  return pk.toObject()
}

/**
 * 发起一场 PK：队首（挑战者）+ 2 名对手，选择 PK 属性
 * 支持两种调用：
 *  - 管理员直接发起（提供 challengerId/opponentIds/attribute）
 *  - 管理员对选手已提交的申请（pkId）选属性发起
 * @param {number} roundIndex
 * @param {object} params { pkId?, challengerId?, opponentIds?, attribute, initiatorId }
 */
async function startPk(roundIndex, { pkId, challengerId, opponentIds, attribute, initiatorId }) {
  const roundDetail = await resolveRoundDetail(roundIndex)
  if (!roundDetail) throw new Error('无效的轮次参数')
  const { round, frontRoundId } = roundDetail
  await ensureStagePkOpen(round)

  const confirm = await DangerConfirm.findOne({ roundId: round.id })
  if (!confirm || !confirm.confirmed) throw new Error('尚未确认危险名单')

  const pkSize = normalizePkSize(confirm.pkSize)
  const opponentCount = pkSize - 1

  if (!PK_ATTRIBUTES.includes(attribute)) {
    throw new Error('PK 属性必须为 vocal/dance/charm 之一')
  }

  let pk = null

  // 场景一：管理员对已提交的申请发起
  if (pkId) {
    pk = await EliminationPk.findOne({ id: pkId })
    if (!pk) throw new Error('PK 申请不存在')
    if (pk.status !== 'proposed') throw new Error('该 PK 已发起或已结束')
    if (pk.roundId !== round.id) throw new Error('PK 轮次不匹配')
    await ensurePkEligible(round, pk.players.map(player => player.playerId))
    // 校验当前队首仍是申请者（刷新容错后队列可能已变化）
    const queue = await getPkQueue(roundIndex, true)
    if (queue.length === 0) throw new Error('危险队列已为空')
    if (queue[0].playerId !== pk.challengerId) {
      throw new Error('当前队首已变化，请重新发起 PK')
    }
    // 填充属性权重
    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u
    pk.players = pk.players.map(p => ({
      ...p,
      weight: userMap[p.playerId]?.attributes?.[attribute] || 0
    }))
    pk.attribute = attribute
    pk.status = 'voting'
    pk.updatedAt = new Date().toISOString()
    await pk.save()
    return pk.toObject()
  }

  // 场景二：直接发起（管理员）
  if (!challengerId) throw new Error('缺少挑战者')
  if (!Array.isArray(opponentIds) || opponentIds.length !== opponentCount) {
    throw new Error(`请选择 ${opponentCount} 名对手`)
  }

  // 队首必须是挑战者
  const queue = await getPkQueue(roundIndex, true)
  if (queue.length === 0) throw new Error('危险队列已为空')
  if (queue[0].playerId !== challengerId) {
    throw new Error('只能由队列第一人发起 PK')
  }

  // 发起人校验：管理员可代发；选手本人必须是队首挑战者
  if (initiatorId && initiatorId !== challengerId) {
    throw new Error('只有队首本人可以发起 PK')
  }

  // 对手必须来自队列中（不能是挑战者自己，不能重复）
  const opponentSet = new Set(opponentIds)
  if (opponentSet.has(challengerId)) throw new Error('对手不能包含挑战者')
  if (opponentSet.size !== opponentCount) throw new Error('对手不能重复')
  for (const oid of opponentIds) {
    if (!queue.some(q => q.playerId === oid)) {
      throw new Error('对手必须在危险队列中')
    }
  }

  // 已有待处理的 PK 不允许重复发起
  const existing = await EliminationPk.findOne({ roundId: round.id, status: { $in: ['proposed', 'voting'] } })
  if (existing) throw new Error('已有待处理的 PK，请先处理')

  // 队伍成员补充（用于展示）
  const users = await User.find({})
  const userMap = {}
  for (const u of users) userMap[u.id] = u

  const pkPlayerIds = [challengerId, ...opponentIds]
  await ensurePkEligible(round, pkPlayerIds)
  const players = pkPlayerIds.map(pid => {
    const u = userMap[pid]
    const q = queue.find(x => x.playerId === pid)
    return {
      playerId: pid,
      playerName: u?.name || pid,
      teamId: q?.teamId || null,
      teamName: q?.teamName || null,
      weight: u?.attributes?.[attribute] || 0,
      votes: 0,
      decision: null
    }
  })

  const pkCount = await EliminationPk.countDocuments({ roundId: round.id })
  pk = new EliminationPk({
    id: generateId(),
    roundId: round.id,
    roundIndex,
    pkIndex: pkCount + 1,
    attribute,
    challengerId,
    players,
    queueBefore: queue.map(q => ({ ...q })),
    queueAfter: [],
    status: 'voting',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  })
  await pk.save()

  return pk.toObject()
}

/**
 * 生成 PK 投票：1000 名大众评审按 3 人属性权重进行三选一投票
 * @param {string} pkId
 */
async function generatePkVotes(pkId) {
  const pk = await EliminationPk.findOne({ id: pkId })
  if (!pk) throw new Error('PK 记录不存在')
  if (pk.status !== 'voting') throw new Error('PK 已结束')
  await ensurePkEligible({ id: pk.roundId, index: pk.roundIndex }, pk.players.map(player => player.playerId))

  // 计算权重（该属性值），全部为 0 时等权
  const totalWeight = pk.players.reduce((s, p) => s + Math.max(p.weight || 0, 1), 0)

  // 获取该轮评审（复用；若不存在则生成 1000 人）
  let members = await AudienceMember.find({ roundId: pk.roundId })
  if (members.length === 0) {
    const { randomChineseName, randomGender, randomAge, randomOccupation } = require('./audienceVoteService')
    const newMembers = []
    for (let i = 1; i <= AUDIENCE_COUNT; i++) {
      const age = randomAge()
      const gender = randomGender()
      newMembers.push({
        id: generateId(),
        roundId: pk.roundId,
        seatNumber: i,
        name: randomChineseName(gender),
        gender,
        age,
        occupation: randomOccupation(age)
      })
    }
    members = await AudienceMember.insertMany(newMembers)
  }

  // 每位评审按权重在 N 名选手中进行选择
  const votes = {}
  for (const p of pk.players) votes[p.playerId] = 0
  const voteDetails = []
  for (let i = 0; i < members.length; i++) {
    let rand = Math.random() * totalWeight
    let chosen = pk.players[0].playerId
    for (const p of pk.players) {
      const w = Math.max(p.weight || 0, 1)
      if (rand < w) { chosen = p.playerId; break }
      rand -= w
    }
    votes[chosen] = (votes[chosen] || 0) + 1
    const m = members[i]
    voteDetails.push({
      seatNumber: m.seatNumber,
      audienceName: m.name,
      gender: m.gender || null,
      age: m.age || null,
      occupation: m.occupation || null,
      playerId: chosen
    })
  }

  pk.players = pk.players.map(p => ({ ...p, votes: votes[p.playerId] || 0 }))
  pk.voteDetails = voteDetails
  await pk.save()

  return pk.toObject()
}

/**
 * 获取 PK 详情（含投票结果）
 */
async function getPkDetail(pkId, isAdmin = false) {
  const pk = await EliminationPk.findOne({ id: pkId })
  if (!pk) throw new Error('PK 记录不存在')
  const detail = sanitizePendingPk(pk.toObject(), isAdmin)
  return isAdmin || await hasReleasedPopularity({ id: pk.roundId, index: pk.roundIndex }) ? detail : hidePkPopularity(detail)
}

/**
 * 获取该轮全部 PK 记录（脱敏属性权重）
 * 需求8：对选手端，投票中（proposed/voting）的 PK 不展示具体票数（保留悬念），裁定（resolved）后公布
 * @param {number} roundIndex
 * @param {boolean} isAdmin - 是否管理员（管理员可见完整票数）
 */
async function getPkHistory(roundIndex, isAdmin = false) {
  const roundDetail = await resolveRoundDetail(roundIndex)
  if (!roundDetail) throw new Error('无效的轮次参数')
  const { round } = roundDetail

  const pks = await EliminationPk.find({ roundId: round.id })
  const popularityVisible = isAdmin || await hasReleasedPopularity(round)
  pks.sort((a, b) => (a.pkIndex || 0) - (b.pkIndex || 0))

  return pks.map(pk => {
    const obj = pk.toObject ? pk.toObject() : { ...pk }
    const isResolved = obj.status === 'resolved'
    // 脱敏：不向选手暴露属性权重；票数以「逐位揭晓」方式呈现（未揭晓的位持续滚动）
    obj.players = obj.players.map(p => ({
      playerId: p.playerId,
      playerName: p.playerName,
      teamId: p.teamId || null,
      teamName: p.teamName || null,
      votes: p.votes || 0,
      decision: p.decision || null
    }))
    // 查票区（每位评审投给谁）；投票中仅管理员可见明细，选手端裁定后可见
    obj.voteDetails = (obj.voteDetails || []).map(v => ({
      seatNumber: v.seatNumber,
      audienceName: v.audienceName,
      gender: v.gender || null,
      age: v.age || null,
      occupation: v.occupation || null,
      playerId: v.playerId
    }))
    return popularityVisible ? obj : hidePkPopularity(obj)
  })
}

/**
 * 裁定一场 PK 的结果：三人的状态（安全/待定/淘汰）
 * - 安全: 退出队列
 * - 待定: 留在队列原位置；若是队首则排到队尾
 * - 淘汰: 退出队列并淘汰
 * @param {string} pkId
 * @param {object} decisions { playerId: 'safe' | 'pending' | 'eliminated' }
 */
async function resolvePk(pkId, decisions) {
  const pk = await EliminationPk.findOne({ id: pkId })
  if (!pk) throw new Error('PK 记录不存在')
  if (pk.status !== 'voting') throw new Error('PK 已结束')
  await ensurePkEligible({ id: pk.roundId, index: pk.roundIndex }, pk.players.map(player => player.playerId))

  const validDecisions = ['safe', 'pending', 'eliminated']
  if (!decisions || typeof decisions !== 'object') throw new Error('缺少裁定结果')

  // 校验每个选手都有裁定
  const decisionMap = new Map()
  for (const p of pk.players) {
    const d = decisions[p.playerId]
    if (!validDecisions.includes(d)) {
      throw new Error(`选手 ${p.playerName || p.playerId} 缺少有效裁定`)
    }
    decisionMap.set(p.playerId, d)
  }

  // 更新 PK 记录
  pk.players = pk.players.map(p => ({ ...p, decision: decisionMap.get(p.playerId) }))
  pk.status = 'resolved'
  pk.updatedAt = new Date().toISOString()

  // 处理用户状态与淘汰记录
  const users = await User.find({})
  const userMap = {}
  for (const u of users) userMap[u.id] = u

  const members = await RoundTeamMember.find({ roundId: `round-${pk.roundIndex}` })
  const playerToTeam = new Map()
  for (const m of members) playerToTeam.set(m.playerId, m.teamId)
  const teams = await RoundTeam.find({ roundId: `round-${pk.roundIndex}` })
  const teamMap = {}
  for (const t of teams) teamMap[t.id] = t

  const eliminatedList = []
  for (const p of pk.players) {
    const decision = decisionMap.get(p.playerId)
    const user = userMap[p.playerId]
    if (decision === 'eliminated' && user && user.status !== 'eliminated') {
      user.status = 'eliminated'
      await user.save()
      const teamId = playerToTeam.get(p.playerId) || null
      const elim = new Elimination({
        id: generateId(),
        roundId: pk.roundId,
        roundIndex: pk.roundIndex,
        playerId: p.playerId,
        userId: p.playerId,
        userName: user.name,
        teamId,
        teamName: teamId ? teamMap[teamId]?.name || null : null,
        reason: `PK淘汰（第${pk.pkIndex}场，属性${pk.attribute}）`,
        eliminated: true,
        eliminatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      })
      await elim.save()
      eliminatedList.push({ userId: p.playerId, userName: user.name })
    }
  }

  // 计算新队列：从 queueBefore 中应用裁定
  const newQueue = []
  for (const q of pk.queueBefore) {
    const d = decisionMap.get(q.playerId)
    if (d === 'safe' || d === 'eliminated') continue   // 退出队列
    newQueue.push({ ...q })                             // pending 留在队列
  }
  // 待定且是队首 → 排到队尾
  if (newQueue.length > 1 && newQueue[0].playerId === pk.challengerId) {
    const head = newQueue.shift()
    newQueue.push(head)
  }
  pk.queueAfter = newQueue

  await pk.save()

  // 同步危险名单当前队列顺序（供管理员手动排序/双端展示）
  const confirm = await DangerConfirm.findOne({ roundId: pk.roundId })
  if (confirm) {
    confirm.queueOrder = newQueue.map(q => q.playerId)
    confirm.updatedAt = new Date().toISOString()
    await confirm.save()
  }

  return {
    pk: pk.toObject(),
    queue: newQueue,
    eliminatedList,
    eliminatedCount: eliminatedList.length
  }
}

/**
 * 结束本轮淘汰环节（管理员确认淘汰数量足够），进入下一轮公演流程
 */
async function stopElimination(roundIndex) {
  const roundDetail = await resolveRoundDetail(roundIndex)
  if (!roundDetail) throw new Error('无效的轮次参数')
  const { round } = roundDetail
  if (await getStageEliminationPlan(round)) throw new Error('请在舞台与淘汰工作区确认最终淘汰名单')

  const confirm = await DangerConfirm.findOne({ roundId: round.id })
  if (confirm) {
    confirm.confirmed = false
    confirm.updatedAt = new Date().toISOString()
    await confirm.save()
  }

  return { roundIndex, stopped: true, message: '淘汰环节已结束' }
}

// ====================== 投票工具（供 PK 复用） ======================

function weightedPick(candidates, totalWeight) {
  let rand = Math.random() * totalWeight
  for (const c of candidates) {
    const w = Math.max(c.weight || 0, 1)
    if (rand < w) return c.playerId
    rand -= w
  }
  return candidates[candidates.length - 1].playerId
}

/** 逐位揭晓 PK 得票（百/十/个） */
async function revealPkVoteDigit(pkId, playerId, digit, revealed = true) {
  const pk = await EliminationPk.findOne({ id: pkId })
  if (!pk) throw new Error('PK 记录不存在')
  if (!['hundreds', 'tens', 'units'].includes(digit)) throw new Error('digit 非法')
  pk.voteReveal = pk.voteReveal || {}
  pk.voteReveal[playerId] = pk.voteReveal[playerId] || {}
  pk.voteReveal[playerId][digit] = revealed !== false
  pk.updatedAt = new Date().toISOString()
  await pk.save()
  return { pkId, playerId, digit, revealed: pk.voteReveal[playerId][digit] }
}

/** 撤回一场 PK（删除记录，队列按未裁定重新计算） */
async function revokePk(pkId) {
  const pk = await EliminationPk.findOne({ id: pkId })
  if (!pk) throw new Error('PK 记录不存在')
  await EliminationPk.deleteMany({ id: pkId })
  return { id: pkId, revoked: true }
}

/** 手动调整危险名单顺序 */
async function reorderDangerList(roundIndex, orderedPlayerIds) {
  const roundDetail = await resolveRoundDetail(roundIndex)
  if (!roundDetail) throw new Error('无效的轮次参数')
  const confirm = await DangerConfirm.findOne({ roundId: roundDetail.round.id })
  if (!confirm) throw new Error('尚未确认危险名单')
  const existing = new Set(confirm.playerIds || [])
  const ordered = (orderedPlayerIds || []).filter(id => existing.has(id))
  for (const id of (confirm.playerIds || [])) if (!ordered.includes(id)) ordered.push(id)
  confirm.playerIds = ordered
  confirm.queueOrder = ordered
  confirm.updatedAt = new Date().toISOString()
  await confirm.save()
  return getDangerStatus(roundIndex, true)
}

/** 调整每场 PK 人数（挑战者 + N-1 名对手，2~10） */
async function setPkSize(roundIndex, size) {
  const roundDetail = await resolveRoundDetail(roundIndex)
  if (!roundDetail) throw new Error('无效的轮次参数')
  const confirm = await DangerConfirm.findOne({ roundId: roundDetail.round.id })
  if (!confirm) throw new Error('尚未确认危险名单')
  const n = parseInt(size)
  if (!Number.isFinite(n) || n < PK_SIZE_MIN || n > PK_SIZE_MAX) {
    throw new Error(`PK 人数需在 ${PK_SIZE_MIN}~${PK_SIZE_MAX} 之间`)
  }
  const pending = await EliminationPk.findOne({ roundId: roundDetail.round.id, status: { $in: ['proposed', 'voting'] } })
  if (pending) throw new Error('有进行中的 PK，请先处理后再调整人数')
  confirm.pkSize = n
  confirm.updatedAt = new Date().toISOString()
  await confirm.save()
  return getDangerStatus(roundIndex, true)
}

module.exports = {
  getStageEliminationPlan,
  applyStageDecisions,
  closeStageDanger,
  getPendingPk,
  hidePkPopularity,
  ensurePkEligible,
  roundSafety,
  parseRoundIndex,
  resolveRoundDetail,
  getEliminationStats,
  getEliminationList,
  getEliminationHistory,
  getRankingList,
  getEliminationCandidates,
  manualEliminate,
  restorePlayer,
  markSafeTeams,
  getSafeTeams,
  confirmDangerList,
  getDangerStatus,
  getPkQueue,
  proposePk,
  startPk,
  generatePkVotes,
  getPkDetail,
  getPkHistory,
  resolvePk,
  stopElimination,
  revealPkVoteDigit,
  revokePk,
  reorderDangerList,
  setPkSize
}
