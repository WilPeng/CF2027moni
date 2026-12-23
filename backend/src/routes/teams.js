const express = require('express')
const { auth, requireAdmin } = require('../middleware/auth')
const { generateId, logAction, maskPlayer, getCurrentSeason, ACTION_TYPES } = require('../utils/helpers')
const { getCollection } = require('../config/db')
const { planTeamSetup } = require('../services/teamSetupService')
const { loadPreviousTeamRoster, planRosterImport } = require('../services/previousTeamRoster')
const { roundIds, replaceRoundData, teamShowSettled, clearPerformanceRating } = require('../services/performanceMutation')
const { RATING_TEXTS } = require('../services/playerPerformanceScoring')
const { needsFreeTeamApproval } = require('../services/freeTeamMembership')
const { loadTeamSongs, planFreeTeamSetup, saveFreeTeamSetup } = require('../services/freeTeamSetup')
const RoundTeam = require('../models/RoundTeam')
const RoundTeamMember = require('../models/RoundTeamMember')
const RoundCaptain = require('../models/RoundCaptain')
const User = require('../models/User')
const Round = require('../models/Round')
const TeamInvite = require('../models/TeamInvite')
const TeamApplication = require('../models/TeamApplication')
const Song = require('../models/Song')
const RoundSong = require('../models/RoundSong')
const RoundDraft = require('../models/RoundDraft')
const TeamSong = require('../models/TeamSong')
const { createStagePhotoRouter } = require('./stagePhotos')
const { createTeamChatRouter } = require('./teamChat')
const { guardTeamSongWrite } = require('./songBallot')
const { findRoundSong, resolveSongType } = require('../services/roundSongTypes')
const { GROUPING_MODES } = require('../services/recruitment')
const { createRecruitmentRouter, guardRecruitmentRosterWrite } = require('./recruitment')

const router = express.Router()

async function hasRolledPerformanceRating(round, playerId) {
  if (!round) return false
  const rating = await getCollection('PerformanceValue').findOne({
    roundId: { $in: roundIds(round) }, playerId, rating: { $in: Object.keys(RATING_TEXTS) }
  }, { projection: { _id: 1 } })
  return Boolean(rating)
}

async function assertPerformanceSelectionOpen(round, playerId, res) {
  if (!(await hasRolledPerformanceRating(round, playerId))) return true
  res.status(409).json({
    success: false, error: '本轮已投掷公演骰子，不能换队或换歌', code: 'PERFORMANCE_SELECTION_LOCKED'
  })
  return false
}

function assertTeamRosterUnlocked(team, res) {
  if (!team?.locked) return true
  res.status(403).json({ success: false, error: '队伍已锁定，无法修改成员', code: 'TEAM_LOCKED' })
  return false
}

async function findLockedMemberTeam(members) {
  if (!members.length) return null
  return RoundTeam.findOne({ id: { $in: members.map(member => member.teamId) }, locked: true })
}

// ===== 工具: 已淘汰选手不得参与组队/选歌等环节 =====
async function assertActivePlayer(req, res) {
  const u = await User.findOne({ id: req.user?.userId })
  if (!u || u.status === 'eliminated') {
    res.status(403).json({ success: false, error: '你已被淘汰，无法参与该环节', code: 'ELIMINATED' })
    return false
  }
  return true
}
async function assertPlayerNotEliminated(playerId, res) {
  const u = await User.findOne({ id: playerId })
  if (u && u.status === 'eliminated') {
    res.status(400).json({ success: false, error: '该选手已被淘汰，无法参与该环节', code: 'USER_ELIMINATED' })
    return false
  }
  return true
}

// ===== 工具: 获取指定 roundId 对应的 Round（兼容 round-1 / round_1 / 纯数字 / roundIndex 字段错误） =====
async function getRound(roundId) {
  if (roundId != null && typeof roundId !== 'string' && !Number.isInteger(roundId)) return null
  if (roundId) {
    const r = await Round.findOne({ id: roundId })
    if (r) {
      r.index ??= r.roundIndex
      return r
    }
    // 尝试匹配 "round-1" 或 "round_1" 格式
    const match = String(roundId).match(/^round[_-](\d+)$/)
    let idx = match ? parseInt(match[1]) : null
    // 如果正则不匹配，尝试解析为纯数字（如 "1"）
    if (idx === null) {
      const num = parseInt(roundId)
      if (!isNaN(num) && num > 0) idx = num
    }
    if (idx !== null) {
      const season = await getCurrentSeason()
      if (season) {
        let r2 = await Round.findOne({ seasonId: season.id, index: idx })
        if (r2) return r2
        // 兼容 seed 数据中 roundIndex 字段名错误的情况
        r2 = await Round.findOne({ seasonId: season.id, roundIndex: idx })
        if (r2) { r2.index = idx; await r2.save(); return r2 }
        return { id: `round-${idx}`, index: idx }
      }
    }
    return null
  }
  const season = await getCurrentSeason()
  if (!season) return null
  let r = await Round.findOne({ seasonId: season.id, index: season.currentRound })
  if (!r) r = await Round.findOne({ seasonId: season.id, roundIndex: season.currentRound })
  return r
}

router.use('/:teamId/stage-photo', auth, requireAdmin, createStagePhotoRouter(getRound))
router.use('/chat', createTeamChatRouter(getRound))
router.use('/recruitment', createRecruitmentRouter(getRound))

const rosterWrites = /^\/(?:setup|admin\/(?:manual-assign|random-assign|previous-lineup)|auto-form|free\/(?:join|leave|manage)|draft\/(?:start|pick|reset)|select-song|preference|(?:match|assign)-preferences|invites\/[^/]+\/(?:accept|reject)|[^/]+\/(?:captain|members\/(?:add|remove)|lock|unlock|invite|apply|applications\/[^/]+\/(?:accept|reject)))\/?$/i

// 按实际队伍所属轮次锁定名单写入，与公演掷骰串行执行。
const checkRosterWrite = guardRecruitmentRosterWrite(async req => {
  const [, first, second] = req.path.split('/')
  const resource = first.toLowerCase()
  const action = second?.toLowerCase()
  let linkedRound
  if (resource === 'invites') {
    const invite = await TeamInvite.findOne({ id: decodeURIComponent(second) })
    if (invite) linkedRound = (await RoundTeam.findOne({ id: invite.teamId }))?.roundId || invite.roundId
  } else if (resource === 'free' && action === 'join') {
    if (typeof req.body?.teamId === 'string') linkedRound = (await RoundTeam.findOne({ id: req.body.teamId }))?.roundId
  } else if (resource !== 'setup' && (req.method !== 'POST' || ['captain', 'members', 'lock', 'unlock', 'invite', 'apply', 'applications'].includes(action))) {
    linkedRound = (await RoundTeam.findOne({ id: decodeURIComponent(first) }))?.roundId
  }
  const reference = linkedRound || req.body?.roundId || (resource === 'free' ? undefined : req.query.roundId)
  return getRound(reference)
})

router.use((req, res, next) => {
  const teamEdit = ['DELETE', 'PUT'].includes(req.method) && /^\/[^/]+\/?$/.test(req.path)
  if (!teamEdit && !(req.method === 'POST' && rosterWrites.test(req.path))) return next()
  auth(req, res, () => checkRosterWrite(req, res, next))
})

// ===== 工具: 格式化成员为前端期望格式 { playerId, player: { id, name, avatar, role, status, attributes, trainingCount } } =====
function formatMember(user) {
  if (!user) return null
  return {
    playerId: user.id,
    player: {
      id: user.id,
      name: user.name,
      avatar: user.avatar || null,
      role: user.role || 'player',
      status: user.status || 'active',
      attributes: user.attributes || { vocal: 0, dance: 0, charm: 0 },
      trainingCount: typeof user.trainingCount === 'number' ? user.trainingCount : 0
    }
  }
}

// ===== GET /api/teams - 按轮次列出队伍（roundId 必填）=====
router.get('/', auth, async (req, res) => {
  try {
    const { roundId } = req.query
    if (!roundId) return res.status(400).json({ success: false, error: 'roundId 必填', code: 'MISSING_ROUND_ID' })
    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const filter = { roundId: { $in: roundIds(round) } }

    let teams = await RoundTeam.find(filter)
    teams = teams.sort((a, b) => (a.index || 0) - (b.index || 0))

    // 同时查成员
    const members = await RoundTeamMember.find(filter)
    const userMap = {}
    const users = await User.find({})
    for (const u of users) userMap[u.id] = u

    const membersByTeam = {}
    for (const m of members) {
      if (!membersByTeam[m.teamId]) membersByTeam[m.teamId] = []
      if (userMap[m.playerId]) membersByTeam[m.teamId].push(userMap[m.playerId])
    }

    const enriched = teams.map(t => ({
      id: t.id,
      roundId: t.roundId,
      roundIndex: t.roundIndex,
      name: t.name,
      index: t.index,
      maxMembers: t.maxMembers,
      captainId: t.captainId,
      captainName: t.captainId && userMap[t.captainId] ? userMap[t.captainId].name : null,
      presetCaptainId: t.presetCaptainId === t.captainId ? t.presetCaptainId : null,
      locked: t.locked || false,
      createdAt: t.createdAt,
      memberIds: (membersByTeam[t.id] || []).map(u => u.id),
      members: (membersByTeam[t.id] || []).map(formatMember),
      memberCount: (membersByTeam[t.id] || []).length
    }))

    res.json({ success: true, data: enriched, total: enriched.length })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '获取队伍列表失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/teams/stats/summary（roundId 必填）=====
router.get('/stats/summary', auth, async (req, res) => {
  try {
    const { roundId } = req.query
    if (!roundId) return res.status(400).json({ success: false, error: 'roundId 必填', code: 'MISSING_ROUND_ID' })
    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const rId = round.id

    const filter = roundId !== rId ? { $or: [{ roundId: rId }, { roundId: roundId }] } : { roundId: rId }

    const [teams, members] = await Promise.all([
      RoundTeam.find(filter),
      RoundTeamMember.find(filter)
    ])
    const countMap = {}
    for (const m of members) {
      countMap[m.teamId] = (countMap[m.teamId] || 0) + 1
    }

    const stats = teams.map(t => ({
      id: t.id,
      name: t.name,
      index: t.index,
      maxMembers: t.maxMembers,
      memberCount: countMap[t.id] || 0,
      roundIndex: t.roundIndex,
      captainId: t.captainId
    }))

    const assignedIds = new Set(members.map(m => m.playerId))
    const users = await User.find({})
    const unassignedCount = users.filter(u =>
      u.role !== 'admin' && u.status !== 'eliminated' && !assignedIds.has(u.id)
    ).length

    res.json({
      success: true,
      data: {
        totalTeams: teams.length,
        totalMembers: members.length,
        unassignedCount,
        averageMembersPerTeam: teams.length ? +(members.length / teams.length).toFixed(1) : 0,
        teams: stats
      }
    })
  } catch (e) {
    res.status(500).json({ success: false, error: '获取统计失败', code: 'SERVER_ERROR' })
  }
})

// ===== 共享: 创建/更新轮次队伍配置 =====
async function setupTeams(req, res) {
  try {
    const { roundId, teamCount, teamSizes, teamNames, groupingMode, freeTeamOptions } = req.body
    // 队伍数量不设固定上限：最多为当前可用选手数（每队至少 1 人）
    const activePlayerCount = await User.countDocuments({ role: { $ne: 'admin' }, status: { $ne: 'eliminated' } })
    const maxTeams = Math.max(1, activePlayerCount)
    if (!Number.isInteger(teamCount) || teamCount < 1 || teamCount > maxTeams ||
        !Array.isArray(teamSizes) || teamSizes.length !== teamCount ||
        teamSizes.some(size => !Number.isInteger(size) || size < 1 || size > 20) ||
        (teamNames !== undefined && (!Array.isArray(teamNames) || teamNames.some(name => typeof name !== 'string')))) {
      return res.status(400).json({
        success: false,
        error: `队伍数量需为 1-${maxTeams} 支（每队 1-20 人），当前可用选手 ${activePlayerCount} 人`,
        code: 'INVALID_PARAMS'
      })
    }

    if (typeof roundId !== 'string' || !roundId.trim()) {
      return res.status(400).json({ success: false, error: '轮次必填', code: 'MISSING_ROUND_ID' })
    }
    let round = await getRound(roundId)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    if (!(round instanceof Round)) {
      const season = await getCurrentSeason()
      if (!season || round.index < 1 || round.index > season.totalRounds) {
        return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
      }
      round = new Round({ id: generateId(), index: round.index, seasonId: season.id })
    }
    const rId = round.id
    const rIdx = round.index
    const scope = { roundId: { $in: [...new Set([rId, roundId, `round-${rIdx}`, `round_${rIdx}`])] } }
    const rebuild = req.body.rebuild === true || req.method === 'POST'
    const [existingTeams, members] = await Promise.all([RoundTeam.find(scope), RoundTeamMember.find(scope)])
    let retained = teamSizes.map((maxMembers, index) => ({ index: index + 1, maxMembers }))
    let removed = existingTeams
    if (!rebuild) {
      const related = await Promise.all([TeamApplication.find(scope), TeamInvite.find(scope), TeamSong.find(scope)])
      const plan = planTeamSetup(existingTeams, members, new Set(related.flat().map(item => item.teamId)), teamSizes)
      if (plan.error) return res.status(409).json({ success: false, error: plan.error, code: 'TEAM_SETUP_CONFLICT' })
      ;({ retained, removed } = plan)
    }

    const now = new Date().toISOString()
    const teams = retained.map(({ team, index, maxMembers }) => ({
      ...team,
      id: team?.id || `${rId}-team-${index}`,
      roundId: team?.roundId || rId,
      roundIndex: rIdx,
      name: teamNames?.[index - 1]?.trim() || team?.name || `第${index}团`,
      index,
      maxMembers,
      captainId: team?.captainId || null,
      locked: team?.locked || false,
      updatedAt: now
    }))
    const hasFreeOptions = (groupingMode || round.groupingMode) === 'free' && freeTeamOptions !== undefined
    const freeSetup = hasFreeOptions
      ? await planFreeTeamSetup({ round, teams, existingTeams, members, removed, rebuild, options: freeTeamOptions })
      : null
    if (freeSetup?.error) {
      return res.status(freeSetup.status).json({ success: false, error: freeSetup.error, code: 'FREE_TEAM_SETUP_CONFLICT' })
    }

    const teamCollection = getCollection('RoundTeam')
    const activeIds = new Set(teams.map(team => team.id))
    const deletedIds = removed.filter(team => !activeIds.has(team.id)).map(team => team.id)
    if (freeSetup) {
      for (const [teamId, fields] of freeSetup.captains) Object.assign(teams.find(team => team.id === teamId), fields)
    }
    const save = async () => {
      await teamCollection.bulkWrite([
        ...teams.map(team => ({ updateOne: {
          filter: { id: team.id },
          update: {
            $set: {
              roundId: team.roundId, roundIndex: rIdx, name: team.name,
              index: team.index, maxMembers: team.maxMembers, updatedAt: now,
              ...(rebuild && { captainId: null, presetCaptainId: null, locked: false, lockedByCaptain: false }),
              ...freeSetup?.captains.get(team.id)
            },
            $setOnInsert: { id: team.id, createdAt: now, ...(!rebuild && {
              locked: false, ...(!freeSetup?.captains.has(team.id) && { captainId: null })
            }) }
          },
          upsert: true
        } })),
        ...(deletedIds.length ? [{ deleteMany: { filter: { id: { $in: deletedIds } } } }] : [])
      ])
      if (rebuild) {
        await RoundTeamMember.deleteMany(scope)
        if (freeSetup) await RoundCaptain.deleteMany(scope)
        await TeamApplication.deleteMany(scope)
        await TeamInvite.deleteMany(scope)
        await RoundDraft.deleteMany(scope)
        await getCollection('RoundRecruitment').deleteMany(scope)
        await getCollection('RoundRecruitmentMessage').deleteMany(scope)
        if (deletedIds.length) await TeamSong.deleteMany({ ...scope, teamId: { $in: deletedIds } })
      }
      if (freeSetup) await saveFreeTeamSetup(round, freeSetup, req.user.userId)

      const savedRound = await Round.findOne({ id: rId })
      const settings = { teamCount, teamSizes, updatedAt: now }
      if (GROUPING_MODES.includes(groupingMode)) settings.groupingMode = groupingMode
      if (savedRound) {
        await getCollection('Round').updateOne({ id: rId }, { $set: settings })
      } else {
        Object.assign(round, settings)
        await round.save()
      }
    }
    if (freeSetup) {
      await replaceRoundData(round, ['RoundTeam', 'RoundTeamMember', ...(freeSetup.songChanges.size ? ['RoundSong', 'TeamSong'] : []),
        ...(rebuild ? ['TeamApplication', 'TeamInvite', 'RoundDraft', 'RoundRecruitment', 'RoundRecruitmentMessage', 'RoundCaptain'] : [])
      ], save)
    } else {
      await save()
    }
    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TEAM_CHANGE, 'round', rId, `${rebuild ? '重建' : '配置'} ${teamCount} 支队伍`)

    res.json({
      success: true,
      data: teams.map(t => ({
        id: t.id,
        roundId: t.roundId,
        roundIndex: t.roundIndex,
        name: t.name,
        index: t.index,
        maxMembers: t.maxMembers,
        captainId: t.captainId,
        locked: t.locked,
        presetCaptainId: t.presetCaptainId || null,
        memberIds: (freeSetup?.members || (rebuild ? [] : members)).filter(member => member.teamId === t.id).map(member => member.playerId),
        memberCount: (freeSetup?.members || (rebuild ? [] : members)).filter(member => member.teamId === t.id).length,
        createdAt: t.createdAt || now
      }))
    })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '配置队伍失败', code: 'SERVER_ERROR' })
  }
}

// ===== POST /api/teams/setup - 创建轮次队伍 =====
router.post('/setup', auth, requireAdmin, setupTeams)

// ===== PUT /api/teams/setup - 更新轮次队伍（前端使用 PUT 方法） =====
router.put('/setup', auth, requireAdmin, setupTeams)

router.get('/free/setup-options', auth, requireAdmin, async (req, res) => {
  try {
    const round = await getRound(req.query.roundId)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    res.json({ success: true, data: await loadTeamSongs(round) })
  } catch (error) {
    console.error('Free team setup options failed:', error)
    res.status(500).json({ success: false, error: '读取本轮曲目失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/teams/admin/manual-assign - 手动分配成员 =====
router.post('/admin/manual-assign', auth, requireAdmin, async (req, res) => {
  try {
    const { roundId, assignments } = req.body
    if (!Array.isArray(assignments)) {
      return res.status(400).json({ success: false, error: 'assignments 必须是数组', code: 'INVALID_PARAMS' })
    }

    const round = await getRound(roundId)
    const rId = round ? round.id : (roundId || null)
    if (!rId) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    // 兼容两种 roundId 格式：UUID 或前端格式
    let teams = await RoundTeam.find({ roundId: rId })
    if (teams.length === 0 && rId !== roundId) {
      teams = await RoundTeam.find({ roundId })
    }
    const teamIds = new Set(teams.map(t => t.id))

    // 清空该轮的成员（同时兼容两种 roundId 格式）
    await RoundTeamMember.deleteMany({ roundId: { $in: [rId, roundId].filter(Boolean) } })

    // 按 assignments 分配
    const userMap = {}
    const users = await User.find({})
    for (const u of users) userMap[u.id] = u

    const createdMembers = []
    for (const assignment of assignments) {
      if (!teamIds.has(assignment.teamId)) continue
      const team = teams.find(t => t.id === assignment.teamId)
      if (!team) continue
      const playerIds = assignment.playerIds || assignment.userIds || []
      for (const pid of playerIds.slice(0, team.maxMembers)) {
        if (!userMap[pid]) continue
        if (userMap[pid].status === 'eliminated') continue
        const m = new RoundTeamMember({
          id: generateId(),
          roundId: team.roundId || rId,
          roundIndex: team.roundIndex ?? (round ? round.index : null),
          teamId: team.id,
          playerId: pid,
          createdAt: new Date().toISOString()
        })
        await m.save()
        createdMembers.push(m)
      }
    }

    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TEAM_MANUAL_ASSIGN, 'round', rId, `手动分配 ${createdMembers.length} 名成员`)

    // 返回更新后的队伍列表（兼容 UUID / round-N 两种存储方式）
    const updated = await RoundTeam.find({ roundId: { $in: [rId, roundId].filter(Boolean) } })
    const membersByTeam = {}
    for (const m of createdMembers) {
      if (!membersByTeam[m.teamId]) membersByTeam[m.teamId] = []
      if (userMap[m.playerId]) membersByTeam[m.teamId].push(userMap[m.playerId])
    }

    const result = updated.map(t => ({
      id: t.id, roundId: t.roundId, roundIndex: t.roundIndex,
      name: t.name, index: t.index, maxMembers: t.maxMembers, captainId: t.captainId,
      memberIds: (membersByTeam[t.id] || []).map(u => u.id),
      members: (membersByTeam[t.id] || []).map(formatMember),
      memberCount: (membersByTeam[t.id] || []).length
    }))

    res.json({ success: true, data: result })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '手动分配失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/teams/admin/random-assign - 自动分配成员 =====
router.post('/admin/random-assign', auth, requireAdmin, async (req, res) => {
  try {
    const { roundId } = req.body
    const round = await getRound(roundId)
    const rId = round ? round.id : (roundId || null)
    if (!rId) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    // 兼容两种 roundId 格式：UUID（Round 文档的 id）或前端格式（如 "round-1"）
    let teams = await RoundTeam.find({ roundId: rId })
    // 如果 UUID 查不到，尝试用前端格式 roundId 再查（兼容 roundId 存为 "round-1" 格式的情况）
    if (teams.length === 0 && rId !== roundId) {
      teams = await RoundTeam.find({ roundId })
    }
    if (teams.length === 0) {
      return res.status(400).json({ success: false, error: '请先配置队伍', code: 'NO_TEAMS' })
    }
    // 确定实际使用的 roundId（优先用找到队伍时的 roundId）
    const actualRoundId = teams[0].roundId

    let existingMembers = await RoundTeamMember.find({ roundId: actualRoundId })
    // 如果实际 roundId 不同于 rId，也查一下 rId 下的成员
    if (actualRoundId !== rId) {
      const rIdMembers = await RoundTeamMember.find({ roundId: rId })
      if (rIdMembers.length > 0) existingMembers = rIdMembers
    }
    const assignedPlayerIds = new Set(existingMembers.map(m => m.playerId))

    // 所有 active 未被淘汰的选手
    const users = await User.find({})
    const players = users.filter(u => u.role !== 'admin' && u.status !== 'eliminated')

    // 未入队的选手
    const unassigned = players.filter(p => !assignedPlayerIds.has(p.id))

    // 随机打乱
    for (let i = unassigned.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[unassigned[i], unassigned[j]] = [unassigned[j], unassigned[i]]
    }

    // 每个队伍已有的成员数
    const teamCount = {}
    for (const t of teams) teamCount[t.id] = 0
    for (const m of existingMembers) {
      if (teamCount[m.teamId] !== undefined) teamCount[m.teamId]++
    }

    // 逐一向还有空位的队伍分配
    let assignedCount = 0
    for (const player of unassigned) {
      const available = teams.filter(t => (teamCount[t.id] || 0) < t.maxMembers)
      if (available.length === 0) break
      const t = available[Math.floor(Math.random() * available.length)]
      const m = new RoundTeamMember({
        id: generateId(),
        roundId: actualRoundId,
        roundIndex: round ? round.index : null,
        teamId: t.id,
        playerId: player.id,
        createdAt: new Date().toISOString()
      })
      await m.save()
      teamCount[t.id]++
      assignedCount++
    }

    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TEAM_RANDOM_ASSIGN, 'round', actualRoundId, `自动分配 ${assignedCount} 名未组队选手`)

    // 返回更新后的队伍列表
    const allMembers = await RoundTeamMember.find({ roundId: actualRoundId })
    const userMap = {}
    for (const u of users) userMap[u.id] = u
    const membersByTeam = {}
    for (const m of allMembers) {
      if (!membersByTeam[m.teamId]) membersByTeam[m.teamId] = []
      if (userMap[m.playerId]) membersByTeam[m.teamId].push(userMap[m.playerId])
    }

    const result = teams.map(t => ({
      id: t.id, roundId: t.roundId, roundIndex: t.roundIndex,
      name: t.name, index: t.index, maxMembers: t.maxMembers, captainId: t.captainId,
      memberIds: (membersByTeam[t.id] || []).map(u => u.id),
      members: (membersByTeam[t.id] || []).map(formatMember),
      memberCount: (membersByTeam[t.id] || []).length
    }))

    res.json({ success: true, data: { teams: result, assigned: assignedCount, totalUnassigned: Math.max(0, unassigned.length - assignedCount) } })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '自动分配失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/teams/auto-form - 一键按分组模式自动组队 =====
// mode: random(随机分组) | balanced(实力均衡) | captain_draft(队长蛇形选人)
router.post('/auto-form', auth, requireAdmin, async (req, res) => {
  try {
    const { roundId, mode, captainIds } = req.body || {}
    const allowed = ['random', 'balanced', 'captain_draft']
    const formMode = allowed.includes(mode) ? mode : 'random'

    const round = await getRound(roundId)
    const rId = round ? round.id : (roundId || null)
    if (!rId) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    let teams = await RoundTeam.find({ roundId: rId })
    if (teams.length === 0 && rId !== roundId) teams = await RoundTeam.find({ roundId })
    if (teams.length === 0) return res.status(400).json({ success: false, error: '请先配置队伍结构', code: 'NO_TEAMS' })
    const actualRoundId = teams[0].roundId
    teams.sort((a, b) => (a.index || 0) - (b.index || 0))

    // 记录分组模式
    if (round && typeof round.save === 'function') {
      round.groupingMode = formMode
      round.updatedAt = new Date().toISOString()
      await round.save()
    }

    await RoundTeamMember.deleteMany({ roundId: { $in: [actualRoundId, rId, roundId].filter(Boolean) } })

    const users = await User.find({})
    const players = users.filter(u => u.role !== 'admin' && u.status !== 'eliminated')
    const userMap = {}
    for (const u of users) userMap[u.id] = u
    const power = (p) => (p.attributes?.vocal || 0) + (p.attributes?.dance || 0) + (p.attributes?.charm || 0)

    const assignment = {}
    for (const t of teams) assignment[t.id] = []

    // 队长
    let captains = []
    if (formMode === 'captain_draft') {
      const explicit = Array.isArray(captainIds) ? captainIds.filter(id => userMap[id]) : []
      captains = explicit.length
        ? explicit.slice(0, teams.length)
        : [...players].sort((a, b) => power(b) - power(a)).slice(0, teams.length).map(p => p.id)
      captains.forEach((cid, i) => { if (teams[i]) assignment[teams[i].id].push(cid) })
    }
    const captainSet = new Set(captains)

    if (formMode === 'random') {
      const pool = players.filter(p => !captainSet.has(p.id))
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[pool[i], pool[j]] = [pool[j], pool[i]]
      }
      let ti = 0
      for (const p of pool) {
        let placed = false
        for (let attempt = 0; attempt < teams.length; attempt++) {
          const t = teams[ti]
          ti = (ti + 1) % teams.length
          if (assignment[t.id].length < (t.maxMembers || 5)) { assignment[t.id].push(p.id); placed = true; break }
        }
        if (!placed) break
      }
    } else {
      // balanced / captain_draft：剩余选手按实力降序，蛇形分配
      const pool = players.filter(p => !captainSet.has(p.id)).sort((a, b) => power(b) - power(a))
      let s = 0
      for (const p of pool) {
        let placed = false
        for (let attempt = 0; attempt < teams.length; attempt++) {
          const roundNo = Math.floor(s / teams.length)
          const pos = s % teams.length
          const tIdx = roundNo % 2 === 0 ? pos : (teams.length - 1 - pos)
          const t = teams[tIdx]
          s++
          if (assignment[t.id].length < (t.maxMembers || 5)) { assignment[t.id].push(p.id); placed = true; break }
        }
        if (!placed) break
      }
    }

    // 写入成员 + 更新队长
    let assignedCount = 0
    for (const t of teams) {
      const capId = assignment[t.id].find(pid => captainSet.has(pid)) || null
      if (capId) { t.captainId = capId; await t.save() }
      for (const pid of assignment[t.id]) {
        const m = new RoundTeamMember({
          id: generateId(), roundId: actualRoundId, roundIndex: round ? round.index : null,
          teamId: t.id, playerId: pid, createdAt: new Date().toISOString()
        })
        await m.save()
        assignedCount++
      }
    }

    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TEAM_RANDOM_ASSIGN, 'round', actualRoundId, `按「${formMode}」自动组队 ${assignedCount} 人`)

    const result = teams.map(t => ({
      id: t.id, roundId: t.roundId, roundIndex: t.roundIndex,
      name: t.name, index: t.index, maxMembers: t.maxMembers, captainId: t.captainId,
      memberIds: assignment[t.id],
      members: assignment[t.id].map(pid => formatMember(userMap[pid])),
      memberCount: assignment[t.id].length
    }))

    res.json({ success: true, data: { mode: formMode, teams: result, assigned: assignedCount } })
  } catch (e) {
    console.error('auto-form error:', e)
    res.status(500).json({ success: false, error: '自动组队失败', code: 'SERVER_ERROR' })
  }
})

// ===== 自由组队（free）：选手自行入队，队长管理队伍 =====
async function freeTeamManagementOpen(round) {
  if (round?.groupingMode !== 'free' || !round.teamReleased) return false
  const season = await getCurrentSeason()
  return Boolean(season && season.id === round.seasonId && season.currentRound === round.index && season.currentStage === 'concurrent')
}

// GET /api/teams/free/list
router.get('/free/list', auth, async (req, res) => {
  try {
    const round = await getRound(req.query.roundId)
    const rId = round ? round.id : (req.query.roundId || null)
    if (!rId) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })
    const scope = { roundId: { $in: [...new Set([...(round ? roundIds(round) : [rId]), req.query.roundId].filter(Boolean))] } }
    const myId = req.user.userId
    const [teams, members, users, ratings, captainManagementOpen] = await Promise.all([
      RoundTeam.find(scope),
      RoundTeamMember.find(scope),
      User.find({}),
      getCollection('PerformanceValue').find({ ...scope, rating: { $in: Object.keys(RATING_TEXTS) } }).toArray(),
      freeTeamManagementOpen(round)
    ])
    const ratedPlayerIds = new Set(ratings.map(row => row.playerId))
    const userMap = {}
    for (const u of users) userMap[u.id] = u
    let myTeamId = null
    const byTeam = {}
    for (const m of members) {
      if (m.playerId === myId) myTeamId = m.teamId
      if (!byTeam[m.teamId]) byTeam[m.teamId] = []
      byTeam[m.teamId].push(m)
    }
    const list = teams.sort((a, b) => (a.index || 0) - (b.index || 0)).map(t => ({
      id: t.id, name: t.name, index: t.index, maxMembers: t.maxMembers, captainId: t.captainId,
      presetCaptainId: t.presetCaptainId === t.captainId ? t.presetCaptainId : null,
      locked: Boolean(t.locked), lockedByCaptain: Boolean(t.locked && t.lockedByCaptain),
      memberCount: (byTeam[t.id] || []).length,
      members: (byTeam[t.id] || []).map(m => ({
        ...(formatMember(userMap[m.playerId]) || { playerId: m.playerId }),
        awaitingCaptainApproval: needsFreeTeamApproval(round, m),
        ...(t.captainId === myId && { ratingRolled: ratedPlayerIds.has(m.playerId) })
      }))
    }))
    res.json({ success: true, data: { roundId: rId, myTeamId, selectionLocked: ratedPlayerIds.has(myId), captainManagementOpen, teams: list } })
  } catch (e) {
    console.error('free list error:', e)
    res.status(500).json({ success: false, error: '获取队伍失败', code: 'SERVER_ERROR' })
  }
})

async function addFreeTeamMember(round, team, actor) {
  const becomesCaptain = !team.captainId
  const awaitingCaptainApproval = !becomesCaptain && team.captainId !== actor.id
  const member = new RoundTeamMember({
    id: generateId(), roundId: team.roundId || round.id, roundIndex: team.roundIndex ?? round.index,
    teamId: team.id, playerId: actor.id, awaitingCaptainApproval
  })
  await member.save()
  if (becomesCaptain) {
    try {
      team.captainId = actor.id
      team.presetCaptainId = null
      if (actor.name) team.name = `${actor.name}团`
      await team.save()
    } catch (error) {
      await RoundTeamMember.deleteOne({ id: member.id })
      throw error
    }
  }
  return awaitingCaptainApproval
}

// POST /api/teams/free/join  { roundId, teamId }
router.post('/free/join', auth, async (req, res) => {
  try {
    const { roundId, teamId } = req.body || {}
    const pid = req.user.userId
    if (typeof teamId !== 'string' || !teamId) {
      return res.status(400).json({ success: false, error: '请选择队伍', code: 'INVALID_PARAMS' })
    }
    const actor = await User.findOne({ id: pid })
    if (!actor || actor.role === 'admin' || actor.status === 'eliminated') {
      return res.status(403).json({ success: false, error: '该选手已被淘汰，无法组队', code: 'ELIMINATED' })
    }
    const team = await RoundTeam.findOne({ id: teamId })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'TEAM_NOT_FOUND' })
    const round = await getRound(team.roundId || roundId)
    if (!(await assertPerformanceSelectionOpen(round, pid, res))) return
    if (!assertTeamRosterUnlocked(team, res)) return
    const teamRoundId = team.roundId || round?.id || roundId || null
    const existing = await RoundTeamMember.findOne({
      roundId: { $in: round ? [...new Set([...roundIds(round), teamRoundId])] : [teamRoundId] }, playerId: pid
    })
    if (existing) return res.status(409).json({ success: false, error: '你已加入队伍', code: 'ALREADY_IN_TEAM' })
    const cnt = await RoundTeamMember.countDocuments({
      roundId: { $in: round ? roundIds(round) : [teamRoundId] }, teamId: team.id
    })
    if (cnt >= (team.maxMembers || 5)) {
      return res.status(409).json({ success: false, error: '该队已满员', code: 'TEAM_FULL' })
    }
    const awaitingCaptainApproval = await addFreeTeamMember(round || { id: teamRoundId }, team, actor)
    logAction(pid, actor.name, req.user.role, ACTION_TYPES.TEAM_CHANGE || 'TEAM_CHANGE', 'team', team.id, `加入队伍 ${team.name}`)
    res.json({ success: true, data: { teamId: team.id, awaitingCaptainApproval } })
  } catch (e) {
    console.error('free join error:', e)
    res.status(500).json({ success: false, error: '加入队伍失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/teams/free/leave  { roundId }
router.post('/free/leave', auth, async (req, res) => {
  try {
    const { roundId } = req.body || {}
    const pid = req.user.userId
    const round = await getRound(roundId)
    if (!(await assertPerformanceSelectionOpen(round, pid, res))) return
    const ids = round ? roundIds(round) : []
    if (roundId && !ids.includes(roundId)) ids.push(roundId)
    const scope = { roundId: { $in: ids } }
    const membership = { ...scope, playerId: pid }
    const teams = await RoundTeam.find({ ...scope, captainId: pid })
    if (round?.groupingMode === 'free' && teams.some(team => team.presetCaptainId === pid)) {
      return res.status(409).json({ success: false, error: '你是预先指定的队长，请联系管理员调整', code: 'PRESET_CAPTAIN' })
    }
    if (!assertTeamRosterUnlocked(teams.find(team => team.locked), res)) return
    const members = await RoundTeamMember.find(membership)
    if (!assertTeamRosterUnlocked(await findLockedMemberTeam(members), res)) return
    await RoundTeamMember.deleteMany(membership)
    for (const team of teams) {
      const others = await RoundTeamMember.find({ ...scope, teamId: team.id })
      const successor = others.find(member => !needsFreeTeamApproval(round, member)) || others[0]
      if (needsFreeTeamApproval(round, successor)) {
        await getCollection('RoundTeamMember').updateOne({ id: successor.id }, { $unset: { awaitingCaptainApproval: '' } })
      }
      team.captainId = successor?.playerId || null
      await team.save()
    }
    res.json({ success: true })
  } catch (e) {
    console.error('free leave error:', e)
    res.status(500).json({ success: false, error: '退出队伍失败', code: 'SERVER_ERROR' })
  }
})

router.post('/free/manage', auth, async (req, res) => {
  try {
    const { roundId, teamId, action, playerId } = req.body || {}
    if (typeof roundId !== 'string' || !roundId || typeof teamId !== 'string' || !teamId ||
        !['approve', 'kick', 'lock', 'unlock'].includes(action) ||
        (['approve', 'kick'].includes(action) && (typeof playerId !== 'string' || !playerId))) {
      return res.status(400).json({ success: false, error: '请选择轮次、队伍和管理操作', code: 'INVALID_PARAMS' })
    }
    const round = await getRound(roundId)
    if (!(await freeTeamManagementOpen(round))) {
      return res.status(403).json({ success: false, error: '当前未开放自由组队管理', code: 'TEAM_NOT_RELEASED' })
    }
    const actorId = req.user.userId
    const scope = { roundId: { $in: roundIds(round) } }
    const team = await RoundTeam.findOne({ ...scope, id: teamId })
    if (!team) return res.status(404).json({ success: false, error: '本轮队伍不存在', code: 'TEAM_NOT_FOUND' })
    const roster = { ...scope, teamId: team.id }
    if (!['player', 'captain'].includes(req.user.role) || team.captainId !== actorId ||
        !(await RoundTeamMember.findOne({ ...roster, playerId: actorId }))) {
      return res.status(403).json({ success: false, error: '只有本队队长可以管理队伍', code: 'NOT_CAPTAIN' })
    }
    if (!(await assertActivePlayer(req, res))) return

    let ratingReset = false
    if (action === 'kick' || action === 'approve') {
      if (playerId === actorId) {
        return res.status(400).json({ success: false, error: '队长可以通过退出队伍离队', code: 'CANNOT_KICK_CAPTAIN' })
      }
      const membership = { ...roster, playerId }
      const member = await RoundTeamMember.findOne(membership)
      if (!member) {
        return res.status(404).json({ success: false, error: '该选手已不在本队', code: 'MEMBER_NOT_FOUND' })
      }
      const pending = needsFreeTeamApproval(round, member)
      if (team.locked && (!team.lockedByCaptain || !pending) && !assertTeamRosterUnlocked(team, res)) return
      if (action === 'approve') {
        if (!(await assertPlayerNotEliminated(playerId, res))) return
        if (pending) await getCollection('RoundTeamMember').updateOne({ id: member.id }, { $unset: { awaitingCaptainApproval: '' } })
      } else {
        if (await teamShowSettled(round)) {
          return res.status(409).json({ success: false, error: '本轮团秀已结算，无法移出队员', code: 'ALREADY_SETTLED' })
        }
        ratingReset = await hasRolledPerformanceRating(round, playerId)
        await replaceRoundData(round, ['PerformanceValue', 'RoundTeamMember'], async playerScope => {
          await clearPerformanceRating(playerScope, { detachTeam: true })
          await RoundTeamMember.deleteMany(membership)
        }, { playerId })
      }
    } else {
      if (team.locked && !team.lockedByCaptain) {
        return res.status(403).json({ success: false, error: '队伍已由管理员锁定，请联系管理员解锁', code: 'TEAM_LOCKED' })
      }
      const locked = action === 'lock'
      if (locked !== Boolean(team.locked)) {
        await getCollection('RoundTeam').updateOne({ id: team.id, roundId: team.roundId }, {
          $set: { locked, lockedByCaptain: locked }
        })
      }
    }

    res.json({ success: true, data: { ratingReset } })
  } catch (error) {
    console.error('Free team management failed:', error)
    res.status(500).json({ success: false, error: '管理队伍失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/teams/free/assign-songs  { roundId, assignments: [{ songId, teamId }] }
// 管理员为自由组建预分配：每首歌对应第几个团（覆盖式设置）
router.post('/free/assign-songs', auth, requireAdmin, guardTeamSongWrite(req => getRound(req.body?.roundId), async (req, res) => {
  try {
    const { roundId, assignments } = req.body || {}
    if (!Array.isArray(assignments)) {
      return res.status(400).json({ success: false, error: 'assignments 必填', code: 'INVALID_PARAMS' })
    }
    const TeamSong = require('../models/TeamSong')
    const round = await getRound(roundId)
    const rId = round ? round.id : roundId
    const frontRoundId = round ? `round-${round.index}` : null
    const filter = { $in: [rId, frontRoundId].filter(Boolean) }

    const roundSongs = await RoundSong.find({ roundId: filter })
    const songIds = new Set(roundSongs.map(rs => rs.songId))

    // 覆盖式：清空旧映射
    await TeamSong.deleteMany({ roundId: filter })
    for (const rs of roundSongs) rs.assignedTeamId = null

    const usedTeams = new Set()
    const pairs = []
    for (const a of assignments) {
      if (!a || !a.songId || !a.teamId) continue
      if (!songIds.has(a.songId)) continue
      if (usedTeams.has(a.teamId)) continue
      usedTeams.add(a.teamId)
      pairs.push({ songId: a.songId, teamId: a.teamId })
    }
    const songToTeam = {}
    for (const p of pairs) songToTeam[p.songId] = p.teamId

    for (const rs of roundSongs) {
      if (songToTeam[rs.songId]) {
        rs.assignedTeamId = songToTeam[rs.songId]
        rs.updatedAt = new Date().toISOString()
      }
      await rs.save()
    }
    for (const p of pairs) {
      const ts = new TeamSong({
        id: generateId(), roundId: frontRoundId || rId, roundIndex: round ? round.index : null,
        teamId: p.teamId, songId: p.songId, assignedBy: req.user.userId, createdAt: new Date().toISOString()
      })
      await ts.save()
    }

    try {
      await logAction(req.user.userId, req.user.name || 'admin', 'admin',
        ACTION_TYPES.TEAM_SONG_ASSIGN, 'round', rId, `自由组建歌曲分配 ${pairs.length} 首`)
    } catch (logErr) { console.warn(logErr) }

    res.json({ success: true, data: { assigned: pairs.length } })
  } catch (e) {
    console.error('free assign songs error:', e)
    res.status(500).json({ success: false, error: '分配歌曲失败', code: 'SERVER_ERROR' })
  }
}))

// ================================================================
// 分组模式：队长蛇形选人（groupingMode = 'captain_draft'）互动选秀
// 队长在轮到自己时从可用选手中点选一人，蛇形轮流
// ================================================================

function playerPower(p) {
  return (p?.attributes?.vocal || 0) + (p?.attributes?.dance || 0) + (p?.attributes?.charm || 0)
}

async function buildDraftState(draft) {
  const ids = draft.roundIndex != null ? roundIds({ id: draft.roundId, index: draft.roundIndex }) : [draft.roundId]
  const scope = { roundId: { $in: ids } }
  const teams = await RoundTeam.find(scope)
  teams.sort((a, b) => (a.index || 0) - (b.index || 0))
  const members = await RoundTeamMember.find(scope)
  const users = await User.find({})
  const userMap = {}
  for (const u of users) userMap[u.id] = u

  const byTeam = {}
  for (const m of members) {
    if (!byTeam[m.teamId]) byTeam[m.teamId] = []
    byTeam[m.teamId].push(m)
  }
  const pickedIds = new Set((draft.picks || []).map(p => p.playerId))
  const captainIds = new Set(Object.values(draft.captains || {}))
  // 同一组队环节：任何已入队成员（含自动分配/手动分配）都应从可选名单移除
  const assignedIds = new Set(members.map(m => m.playerId))
  const available = users
    .filter(u => u.role !== 'admin' && u.status !== 'eliminated' && !pickedIds.has(u.id) && !captainIds.has(u.id) && !assignedIds.has(u.id))
    .map(u => ({ id: u.id, name: u.name, avatar: u.avatar || null, attributes: u.attributes || {} }))

  const current = draft.sequence[draft.step] || null
  const teamsView = teams.map(t => {
    const capId = draft.captains[t.id] || t.captainId || null
    return {
      id: t.id, name: t.name, index: t.index, maxMembers: t.maxMembers, captainId: capId, locked: Boolean(t.locked),
      members: (byTeam[t.id] || []).map(m => {
        const u = userMap[m.playerId]
        return { playerId: m.playerId, playerName: u?.name || m.playerId, avatar: u?.avatar || null, isCaptain: capId === m.playerId }
      })
    }
  })

  return {
    exists: true,
    roundId: draft.roundId,
    roundIndex: draft.roundIndex,
    status: draft.status,
    step: draft.step,
    sequence: draft.sequence,
    currentTeamId: current ? current.teamId : null,
    captains: draft.captains,
    picks: draft.picks,
    teams: teamsView,
    available
  }
}

// GET /api/teams/draft?roundId= - 获取选秀状态
router.get('/draft', auth, async (req, res) => {
  try {
    const round = await getRound(req.query.roundId)
    const rId = round ? round.id : (req.query.roundId || null)
    if (!rId) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })
    const draft = await RoundDraft.findOne({ roundId: rId })
    if (!draft) return res.json({ success: true, data: { exists: false } })
    res.json({ success: true, data: await buildDraftState(draft) })
  } catch (e) {
    console.error('Get draft error:', e)
    res.status(500).json({ success: false, error: '获取选秀状态失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/teams/draft/start - 管理员开始互动选秀（初始化队长与蛇形顺序）
router.post('/draft/start', auth, requireAdmin, async (req, res) => {
  try {
    const { roundId, captainIds } = req.body || {}
    const round = await getRound(roundId)
    const rId = round ? round.id : roundId
    const frontRoundId = round ? `round-${round.index}` : rId
    if (!rId) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    const teams = await findTeamsForRound(rId, roundId)
    if (teams.length === 0) return res.status(400).json({ success: false, error: '请先配置队伍结构', code: 'NO_TEAMS' })
    teams.sort((a, b) => (a.index || 0) - (b.index || 0))

    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u
    const active = users.filter(u => u.role !== 'admin' && u.status !== 'eliminated')

    // 队长来源：显式指定 > 管理员指派记录 > 队伍现有队长 > 综合分最高
    const roundCaptains = await RoundCaptain.find({ roundId: rId })
    const assignedMap = {}
    for (const c of roundCaptains) assignedMap[c.teamId] = c.playerId
    const explicit = Array.isArray(captainIds) ? captainIds.filter(id => userMap[id]) : []

    const captains = {}
    const usedCaptains = new Set()
    teams.forEach((t, i) => {
      let cid = null
      if (explicit[i] && !usedCaptains.has(explicit[i])) cid = explicit[i]
      else if (assignedMap[t.id] && !usedCaptains.has(assignedMap[t.id])) cid = assignedMap[t.id]
      else if (t.captainId && !usedCaptains.has(t.captainId)) cid = t.captainId
      else {
        const pool = active.filter(u => !usedCaptains.has(u.id)).sort((a, b) => playerPower(b) - playerPower(a))
        cid = pool[0] ? pool[0].id : null
      }
      if (cid) { captains[t.id] = cid; usedCaptains.add(cid) }
    })

    // 清空本轮成员与旧选秀，写入队长
    await RoundTeamMember.deleteMany({ roundId: { $in: [rId, frontRoundId].filter(Boolean) } })
    await RoundDraft.deleteMany({ roundId: rId })

    for (const t of teams) {
      const cid = captains[t.id]
      if (cid) {
        t.captainId = cid
        // 需求3：设置队长后同步把队伍名改为「XX团」
        t.name = `${userMap[cid]?.name || cid}团`
        await t.save()
        const m = new RoundTeamMember({
          id: generateId(), roundId: rId, roundIndex: round ? round.index : null,
          teamId: t.id, playerId: cid, createdAt: new Date().toISOString()
        })
        await m.save()
      }
    }

    // 构建蛇形选秀序列（队长已占用 1 个名额）
    const capacity = {}
    for (const t of teams) capacity[t.id] = Math.max((t.maxMembers || 5) - (captains[t.id] ? 1 : 0), 0)
    const sequence = []
    let roundNo = 0
    while (Object.values(capacity).some(c => c > 0) && roundNo < 200) {
      const order = roundNo % 2 === 0 ? teams : [...teams].reverse()
      for (const t of order) {
        if (capacity[t.id] > 0) {
          sequence.push({ teamId: t.id, no: sequence.length + 1 })
          capacity[t.id]--
        }
      }
      roundNo++
    }

    const draft = new RoundDraft({
      id: generateId(), roundId: rId, roundIndex: round ? round.index : null,
      teamOrder: teams.map(t => t.id), captains, sequence, step: 0, picks: [],
      status: sequence.length === 0 ? 'completed' : 'active',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    })
    await draft.save()

    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TEAM_RANDOM_ASSIGN, 'round', rId, `开始队长互动选秀（${teams.length} 队）`)
    res.json({ success: true, data: await buildDraftState(draft) })
  } catch (e) {
    console.error('Start draft error:', e)
    res.status(500).json({ success: false, error: '开始选秀失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/teams/draft/pick - 队长（或管理员代选）选人
router.post('/draft/pick', auth, async (req, res) => {
  try {
    const { roundId, playerId } = req.body || {}
    const round = await getRound(roundId)
    const rId = round ? round.id : roundId
    if (!rId) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    const draft = await RoundDraft.findOne({ roundId: rId })
    if (!draft) return res.status(404).json({ success: false, error: '选秀尚未开始', code: 'DRAFT_NOT_STARTED' })
    if (draft.status !== 'active') return res.status(400).json({ success: false, error: '选秀已结束', code: 'DRAFT_COMPLETED' })

    const current = draft.sequence[draft.step]
    if (!current) return res.status(400).json({ success: false, error: '选秀已结束', code: 'DRAFT_COMPLETED' })

    const actorId = req.user.userId
    const isAdmin = req.user.role === 'admin'
    if (!isAdmin) {
      const actorUser = await User.findOne({ id: actorId })
      if (actorUser && actorUser.status === 'eliminated') {
        return res.status(403).json({ success: false, error: '你已被淘汰，无法参与选人', code: 'ELIMINATED' })
      }
    }
    const isCaptain = draft.captains[current.teamId] === actorId
    if (!isAdmin && !isCaptain) {
      return res.status(403).json({ success: false, error: '尚未轮到你选人', code: 'NOT_YOUR_TURN' })
    }

    if (!playerId) return res.status(400).json({ success: false, error: '请选择选手', code: 'INVALID_PARAMS' })

    const pickedIds = new Set(draft.picks.map(p => p.playerId))
    const captainIds = new Set(Object.values(draft.captains || {}))
    const user = await User.findOne({ id: playerId })
    if (!user || user.role === 'admin' || user.status === 'eliminated') {
      return res.status(400).json({ success: false, error: '该选手不可选', code: 'PLAYER_UNAVAILABLE' })
    }
    if (pickedIds.has(playerId) || captainIds.has(playerId)) {
      return res.status(400).json({ success: false, error: '该选手已被选中', code: 'PLAYER_PICKED' })
    }
    if (!isAdmin && !(await assertPerformanceSelectionOpen(round, playerId, res))) return
    const team = await RoundTeam.findOne({ id: current.teamId })
    if (!assertTeamRosterUnlocked(team, res)) return
    const membership = await RoundTeamMember.find({
      roundId: { $in: round ? roundIds(round) : [draft.roundId] }, playerId
    })
    if (!assertTeamRosterUnlocked(await findLockedMemberTeam(membership), res)) return

    const member = new RoundTeamMember({
      id: generateId(), roundId: draft.roundId, roundIndex: round ? round.index : draft.roundIndex,
      teamId: current.teamId, playerId, createdAt: new Date().toISOString()
    })
    await member.save()

    draft.picks.push({ teamId: current.teamId, playerId, at: new Date().toISOString() })
    draft.step += 1
    if (draft.step >= draft.sequence.length) draft.status = 'completed'
    draft.updatedAt = new Date().toISOString()
    await draft.save()

    try {
      await logAction(actorId, req.user.name || actorId, req.user.role, ACTION_TYPES.TEAM_EDIT, 'team', current.teamId,
        `${isAdmin ? '管理员' : '队长'}选中 ${user.name} 加入 ${team ? team.name : current.teamId}`)
    } catch (logErr) { console.warn(logErr) }

    res.json({ success: true, data: await buildDraftState(draft) })
  } catch (e) {
    console.error('Draft pick error:', e)
    res.status(500).json({ success: false, error: '选人失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/teams/draft/reset - 管理员重置选秀
router.post('/draft/reset', auth, requireAdmin, async (req, res) => {
  try {
    const { roundId } = req.body || {}
    const round = await getRound(roundId)
    const rId = round ? round.id : roundId
    if (!rId) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })
    await RoundDraft.deleteMany({ roundId: rId })
    res.json({ success: true })
  } catch (e) {
    console.error('Reset draft error:', e)
    res.status(500).json({ success: false, error: '重置选秀失败', code: 'SERVER_ERROR' })
  }
})

let captainAssignmentQueue = Promise.resolve()

async function updateTeamCaptain(req, res, { teamId = req.params.teamId, body = req.body } = {}) {
  let newMemberId
  let savedTeam = false
  try {
    const { userId, playerId, roundId, expectedCaptainId } = body
    const targetPlayerId = playerId || userId
    const team = await RoundTeam.findOne({ id: teamId })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'NOT_FOUND' })

    const isRemoving = !targetPlayerId
    const oldCaptainId = team.captainId
    const roundIds = [...new Set([team.roundId, team.roundIndex != null ? `round-${team.roundIndex}` : null, team.roundIndex != null ? `round_${team.roundIndex}` : null].filter(Boolean))]
    const rosterAssignment = typeof roundId === 'string'
    let canonicalRoundId = team.roundId
    if (rosterAssignment) {
      const round = await getRound(roundId)
      if (!round || !(roundIds.includes(round.id) || roundIds.includes(roundId))) {
        return res.status(404).json({ success: false, error: '本轮队伍不存在', code: 'NOT_FOUND' })
      }
      canonicalRoundId = round.id
      if (!roundIds.includes(canonicalRoundId)) roundIds.push(canonicalRoundId)
      if ((expectedCaptainId || null) !== (oldCaptainId || null)) {
        return res.status(409).json({ success: false, error: '队长已更新，请按最新名单确认', code: 'CAPTAIN_CHANGED' })
      }
    }

    let user = null
    if (!isRemoving) {
      user = await User.findOne({ id: targetPlayerId })
      if (rosterAssignment) {
        if (!user || user.role === 'admin' || user.status === 'eliminated') {
          return res.status(400).json({ success: false, error: '选手当前不能担任队长', code: 'INVALID_CAPTAIN' })
        }
        const scope = { roundId: { $in: roundIds } }
        const [otherCaptain, memberships] = await Promise.all([
          RoundTeam.findOne({ ...scope, id: { $ne: team.id }, captainId: targetPlayerId }),
          RoundTeamMember.find({ ...scope, playerId: targetPlayerId })
        ])
        if (otherCaptain || memberships.some(member => member.teamId !== team.id)) {
          return res.status(409).json({ success: false, error: '该选手已在其他队伍，请先处理原队归属', code: 'OTHER_TEAM' })
        }
        if (!memberships.length) {
          if (team.locked || await getCollection('RoundTeamMember').countDocuments({ teamId: team.id }) >= team.maxMembers) {
            return res.status(409).json({ success: false, error: '队伍已锁定或没有空位', code: 'TEAM_UNAVAILABLE' })
          }
          const member = new RoundTeamMember({
            id: generateId(), roundId: team.roundId, roundIndex: team.roundIndex,
            teamId: team.id, playerId: targetPlayerId, createdAt: new Date().toISOString()
          })
          await member.save()
          newMemberId = member.id
        }
      }
      if (user && user.role !== 'admin') {
        user.role = 'captain'
        await user.save()
      }
    }

    team.captainId = isRemoving ? null : targetPlayerId
    if (team.presetCaptainId && team.presetCaptainId !== team.captainId) team.presetCaptainId = null
    // 需求3：设置队长后同步把队伍名改为「XX团」
    if (!isRemoving && user && user.name) team.name = `${user.name}团`
    await team.save()
    savedTeam = true

    if (rosterAssignment) {
      const records = getCollection('RoundCaptain')
      if (isRemoving) {
        await records.deleteMany({ roundId: { $in: roundIds }, teamId: team.id })
      } else {
        await getCollection('RoundTeamMember').updateOne({ roundId: { $in: roundIds }, teamId: team.id, playerId: targetPlayerId,
          awaitingCaptainApproval: true }, { $unset: { awaitingCaptainApproval: '' } })
        await records.updateOne({ roundId: canonicalRoundId, teamId: team.id }, {
          $set: { playerId: targetPlayerId, roundIndex: team.roundIndex, assignedBy: req.user.userId },
          $setOnInsert: { id: generateId(), createdAt: new Date().toISOString() }
        }, { upsert: true })
        await records.deleteMany({ roundId: { $in: roundIds.filter(id => id !== canonicalRoundId) }, teamId: team.id })
      }
    }

    // 同步更新进行中的选秀队长映射
    if (!isRemoving || rosterAssignment) {
      const draft = await RoundDraft.findOne({ roundId: { $in: roundIds } })
      if (draft) {
        draft.captains = { ...(draft.captains || {}) }
        if (isRemoving) delete draft.captains[team.id]
        else draft.captains[team.id] = targetPlayerId
        draft.updatedAt = new Date().toISOString()
        await draft.save()
      }
    }

    const logMsg = isRemoving
      ? `移除队长 (原队长: ${oldCaptainId || '无'})`
      : `指定队长: ${user ? user.name : targetPlayerId}`
    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.CAPTAIN_ASSIGN, 'team', team.id, logMsg)

    res.json({ success: true, data: { id: team.id, captainId: team.captainId, captainName: user ? user.name : null } })
  } catch (e) {
    if (newMemberId && !savedTeam) {
      await RoundTeamMember.deleteOne({ id: newMemberId }).catch(error => console.error('Rollback captain membership failed:', error))
    }
    console.error(e)
    res.status(500).json({ success: false, error: '设置队长失败', code: 'SERVER_ERROR' })
  }
}

// ===== POST /api/teams/:teamId/captain - 设置/移除队长 =====
router.post('/:teamId/captain', auth, requireAdmin, (req, res) => {
  const operation = captainAssignmentQueue.then(() => updateTeamCaptain(req, res))
  captainAssignmentQueue = operation.catch(() => {})
  return operation
})

async function getLineupRound(roundId) {
  if (typeof roundId !== 'string' || !roundId) return null
  const [round, season] = await Promise.all([getRound(roundId), getCurrentSeason()])
  if (!round?.seasonId || round.seasonId !== season?.id || round.index <= 1) return null
  const editable = round.index === season.currentRound &&
    ['preparation', 'captain_vote', 'concurrent'].includes(season.currentStage)
  return { round, editable }
}

router.get('/admin/previous-lineup', auth, requireAdmin, async (req, res) => {
  try {
    const context = await getLineupRound(req.query.roundId)
    if (!context) return res.status(404).json({ success: false, error: '请先保存本轮队伍配置。' })
    const data = await loadPreviousTeamRoster(context.round)
    res.json({ success: true, data: { ...data, editable: context.editable } })
  } catch (error) {
    console.error('Load previous lineup failed:', error)
    res.status(500).json({ success: false, error: '读取上一公名单失败。' })
  }
})

router.post('/admin/previous-lineup', auth, requireAdmin, async (req, res) => {
  try {
    const { roundId, teamId, sourceTeamId, playerIds, captainId, expectedCaptainId } = req.body || {}
    const context = await getLineupRound(roundId)
    const reject = error => res.status(409).json({ success: false, error })
    if (!context?.editable) return reject('请在当前公演的预先准备、队长选举或组队阶段操作。')
    const { round } = context
    const { teams, previousTeams, previousCaptains, players } = await loadPreviousTeamRoster(round)
    const target = teams.find(team => team.id === teamId)
    if (!target || target.locked) return reject('请选择本轮未锁定的队伍。')
    const activeDraft = round.groupingMode === 'captain_draft' &&
      await RoundDraft.findOne({ roundId: { $in: roundIds(round) }, status: 'active' })
    if (activeDraft) return reject('互动选秀进行中，请在选秀页面管理队伍。')

    const oldCaptains = new Set(previousCaptains.map(captain => captain.id))
    const previousTeam = previousTeams.find(team => team.id === sourceTeamId)
    const selectedIds = sourceTeamId ? previousTeam?.memberIds : captainId ? [captainId] : playerIds
    if (!Array.isArray(selectedIds) || !selectedIds.length ||
        (!sourceTeamId && selectedIds.some(id => !oldCaptains.has(id)))) {
      return res.status(400).json({ success: false, error: '请选择上一公的队伍或队长。' })
    }
    const selected = new Set(selectedIds)
    const eligible = players.filter(player => selected.has(player.id) && !player.unavailable)
    if (!eligible.length || (!sourceTeamId && eligible.length !== selected.size)) {
      return reject(sourceTeamId ? '这支队伍没有可用选手。' : '所选队长中有不可用选手，请重新选择。')
    }
    const plan = planRosterImport(teams, target, eligible)
    if (plan.error) return reject(plan.error)

    if (captainId && !sourceTeamId) {
      return await updateTeamCaptain(req, res, {
        teamId, body: { roundId: target.roundId, playerId: captainId, expectedCaptainId }
      })
    }

    const entries = plan.addedIds.map(playerId => ({
      id: generateId(), roundId: target.roundId, roundIndex: round.index, teamId, playerId
    }))
    try {
      await RoundTeamMember.insertMany(entries)
    } catch (error) {
      await RoundTeamMember.deleteMany({ id: { $in: entries.map(entry => entry.id) } })
        .catch(rollback => console.error('Rollback previous lineup import failed:', rollback))
      throw error
    }
    if (entries.length) {
      logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TEAM_MANUAL_ASSIGN, 'team', teamId,
        `从上一公名单加入 ${entries.length} 名成员`)
    }
    res.json({ success: true, data: { added: entries.length, skipped: selected.size - eligible.length } })
  } catch (error) {
    console.error('Import previous lineup failed:', error)
    res.status(500).json({ success: false, error: '保存上一公名单失败。' })
  }
})

// ===== POST /api/teams/:teamId/members/add - 添加单个成员 =====
router.post('/:teamId/members/add', auth, requireAdmin, async (req, res) => {
  try {
    const { userId, playerId } = req.body
    const pid = playerId || userId
    const team = await RoundTeam.findOne({ id: req.params.teamId })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'NOT_FOUND' })
    if (team.locked) return res.status(403).json({ success: false, error: '队伍已锁定，无法修改成员', code: 'TEAM_LOCKED' })

    // 已淘汰选手不能加入队伍
    const targetUser = await User.findOne({ id: pid })
    if (!targetUser) return res.status(404).json({ success: false, error: '选手不存在', code: 'USER_NOT_FOUND' })
    if (targetUser.status === 'eliminated') {
      return res.status(400).json({ success: false, error: '该选手已被淘汰，无法加入队伍', code: 'USER_ELIMINATED' })
    }

    // 是否已满
    const currentCount = (await RoundTeamMember.find({ teamId: team.id })).length
    if (currentCount >= team.maxMembers) {
      return res.status(400).json({ success: false, error: '队伍已满', code: 'TEAM_FULL' })
    }

    // 是否已在队伍中
    const existing = await RoundTeamMember.findOne({ teamId: team.id, playerId: pid })
    if (existing) return res.status(400).json({ success: false, error: '用户已在队伍中', code: 'ALREADY_IN_TEAM' })

    // 如果用户在其他队伍，先移除
    await RoundTeamMember.deleteMany({ roundId: team.roundId, playerId: pid })

    const m = new RoundTeamMember({
      id: generateId(), roundId: team.roundId, roundIndex: team.roundIndex,
      teamId: team.id, playerId: pid, createdAt: new Date().toISOString()
    })
    await m.save()

    res.json({ success: true, data: { id: team.id, playerId: pid } })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '添加成员失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/teams/:teamId/members/remove - 移除单个成员 =====
router.post('/:teamId/members/remove', auth, requireAdmin, async (req, res) => {
  try {
    const { userId, playerId } = req.body
    const pid = playerId || userId
    const team = await RoundTeam.findOne({ id: req.params.teamId })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'NOT_FOUND' })
    if (team.locked) return res.status(403).json({ success: false, error: '队伍已锁定，无法修改成员', code: 'TEAM_LOCKED' })

    await RoundTeamMember.deleteOne({ teamId: team.id, playerId: pid })

    // 如果是队长，移除队长
    if (team.captainId === pid) {
      team.captainId = null
      await team.save()
    }

    res.json({ success: true })
  } catch (e) {
    res.status(500).json({ success: false, error: '移除成员失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/teams/:teamId/lock - 锁定队伍 =====
router.post('/:teamId/lock', auth, requireAdmin, async (req, res) => {
  try {
    const team = await RoundTeam.findOne({ id: req.params.teamId })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'NOT_FOUND' })
    team.locked = true
    team.lockedByCaptain = false
    await team.save()
    res.json({ success: true, data: { id: team.id, locked: true } })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '锁定队伍失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/teams/:teamId/unlock - 解锁队伍 =====
router.post('/:teamId/unlock', auth, requireAdmin, async (req, res) => {
  try {
    const team = await RoundTeam.findOne({ id: req.params.teamId })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'NOT_FOUND' })
    team.locked = false
    team.lockedByCaptain = false
    await team.save()
    res.json({ success: true, data: { id: team.id, locked: false } })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '解锁队伍失败', code: 'SERVER_ERROR' })
  }
})

// ===== PUT /api/teams/:teamId - 更新队伍信息 =====
router.put('/:teamId', auth, requireAdmin, async (req, res) => {
  try {
    const { name, maxMembers, captainId, index } = req.body
    const team = await RoundTeam.findOne({ id: req.params.teamId })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'NOT_FOUND' })
    if (team.locked) return res.status(403).json({ success: false, error: '队伍已锁定，无法修改', code: 'TEAM_LOCKED' })

    if (name !== undefined) team.name = name
    if (maxMembers !== undefined) team.maxMembers = maxMembers
    if (captainId !== undefined) team.captainId = captainId
    if (index !== undefined) team.index = index
    team.updatedAt = new Date().toISOString()
    await team.save()
    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TEAM_EDIT, 'team', team.id, `更新队伍 ${team.name}`)
    res.json({ success: true, data: team.toObject() })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '更新队伍失败', code: 'SERVER_ERROR' })
  }
})

// ===== DELETE /api/teams/:id =====
router.delete('/:id', auth, requireAdmin, async (req, res) => {
  try {
    const team = await RoundTeam.findOne({ id: req.params.id })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'NOT_FOUND' })
    await RoundTeamMember.deleteMany({ teamId: team.id })
    await RoundTeam.deleteOne({ id: team.id })
    res.json({ success: true })
  } catch (e) {
    res.status(500).json({ success: false, error: '删除队伍失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/teams/history（roundId 必填）=====
router.get('/history', auth, async (req, res) => {
  try {
    const { roundId } = req.query
    if (!roundId) return res.status(400).json({ success: false, error: 'roundId 必填', code: 'MISSING_ROUND_ID' })
    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const rId = round.id

    const filter = roundId !== rId ? { $or: [{ roundId: rId }, { roundId: roundId }] } : { roundId: rId }

    const teams = await RoundTeam.find(filter)
    const members = await RoundTeamMember.find(filter)
    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u

    const membersByTeam = {}
    for (const m of members) {
      if (!membersByTeam[m.teamId]) membersByTeam[m.teamId] = []
      if (userMap[m.playerId]) membersByTeam[m.teamId].push(userMap[m.playerId])
    }

    const result = teams.map(t => ({
      id: t.id, roundId: t.roundId, roundIndex: t.roundIndex,
      name: t.name, index: t.index, maxMembers: t.maxMembers, captainId: t.captainId,
      memberIds: (membersByTeam[t.id] || []).map(u => u.id),
      members: (membersByTeam[t.id] || []).map(formatMember),
      memberCount: (membersByTeam[t.id] || []).length
    }))

    res.json({ success: true, data: result, total: result.length })
  } catch (e) {
    res.status(500).json({ success: false, error: '获取历史失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/teams/unassigned/:roundId - 获取某轮未被分配的选手（roundId 必填）=====
router.get('/unassigned/:roundId', auth, async (req, res) => {
  try {
    const { roundId } = req.params
    if (!roundId) return res.status(400).json({ success: false, error: 'roundId 必填', code: 'MISSING_ROUND_ID' })
    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const rId = round.id

    const members = await RoundTeamMember.find({ roundId: { $in: [rId, roundId].filter(Boolean) } })
    const assignedIds = new Set(members.map(m => m.playerId))
    const users = await User.find({})
    const unassigned = users.filter(u =>
      u.role !== 'admin' &&
      u.status !== 'eliminated' &&
      !assignedIds.has(u.id)
    ).map(maskPlayer)

    res.json({ success: true, data: unassigned, total: unassigned.length })
  } catch (e) {
    res.status(500).json({ success: false, error: '获取未分配选手失败', code: 'SERVER_ERROR' })
  }
})

// ===== 工具: 将选手加入队伍（复用 addMember 逻辑） =====
async function addMemberToTeam(team, playerId, round, res) {
  if (!assertTeamRosterUnlocked(team, res)) return false
  const membership = { roundId: { $in: [...new Set([team.roundId, ...(round ? roundIds(round) : [])])] }, playerId }
  const previous = await RoundTeamMember.find(membership)
  if (!assertTeamRosterUnlocked(await findLockedMemberTeam(previous), res)) return false
  const currentCount = (await RoundTeamMember.find({ teamId: team.id })).length
  if (currentCount >= team.maxMembers) {
    throw Object.assign(new Error('队伍已满'), { code: 'TEAM_FULL' })
  }
  const existing = await RoundTeamMember.findOne({ teamId: team.id, playerId })
  if (existing) throw Object.assign(new Error('用户已在队伍中'), { code: 'ALREADY_IN_TEAM' })
  // 从其他队伍移除
  await RoundTeamMember.deleteMany(membership)
  const m = new RoundTeamMember({
    id: generateId(), roundId: team.roundId, roundIndex: team.roundIndex,
    teamId: team.id, playerId, createdAt: new Date().toISOString()
  })
  await m.save()
  return true
}

// ===== 工具: 校验当前用户是否为该队伍的队长 =====
async function assertIsCaptain(team, userId) {
  if (team.captainId === userId) return
  // 回退检查 RoundCaptain 记录（admin/assign 可能未更新 team.captainId）
  // 用 team.roundId 直接查询，兼容合成轮次（round-1）和真实 UUID 两种格式
  const captainRecord = await RoundCaptain.findOne({ teamId: team.id, playerId: userId })
  if (!captainRecord) throw Object.assign(new Error('仅队长可操作'), { code: 'FORBIDDEN' })
}

// ========== 邀请/申请 系统 ==========

// ===== 1. POST /api/teams/:teamId/invite - 队长邀请选手入队 =====
router.post('/:teamId/invite', auth, async (req, res) => {
  try {
    if (!(await assertActivePlayer(req, res))) return
    const { playerId, roundId } = req.body
    if (!playerId) return res.status(400).json({ success: false, error: 'playerId 必填', code: 'INVALID_PARAMS' })

    const team = await RoundTeam.findOne({ id: req.params.teamId })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'NOT_FOUND' })

    // 仅队长可操作
    try { await assertIsCaptain(team, req.user.userId) }
    catch (e) { return res.status(403).json({ success: false, error: '仅队长可邀请', code: 'FORBIDDEN' }) }
    if (!assertTeamRosterUnlocked(team, res)) return

    // targetPlayer 校验
    const target = await User.findOne({ id: playerId })
    if (!target) return res.status(400).json({ success: false, error: '选手不存在', code: 'USER_NOT_FOUND' })
    if (target.status === 'eliminated') return res.status(400).json({ success: false, error: '该选手已被淘汰', code: 'USER_ELIMINATED' })
    if (target.role === 'admin') return res.status(400).json({ success: false, error: '不可邀请管理员', code: 'INVALID_TARGET' })

    // 是否已在队伍
    const alreadyInTeam = await RoundTeamMember.findOne({ roundId: team.roundId, playerId })
    if (alreadyInTeam) return res.status(400).json({ success: false, error: '该选手已在队伍中', code: 'ALREADY_IN_TEAM' })

    // 清除该选手此前的邀请记录（防止重复）
    await TeamInvite.deleteMany({ teamId: team.id, targetPlayerId: playerId, roundId: team.roundId })

    // 直接使用前端传递的 roundId 原始值，不做 resolution（兼容 round-1 / UUID 两种格式）
    const rId = roundId || team.roundId

    const invite = new TeamInvite({
      id: generateId(), teamId: team.id, captainId: req.user.userId,
      targetPlayerId: playerId, roundId: rId, status: 'pending',
      createdAt: new Date().toISOString()
    })
    await invite.save()

    res.json({ success: true, data: invite })
  } catch (e) {
    console.error('Invite error:', e)
    res.status(500).json({ success: false, error: '邀请失败', code: 'SERVER_ERROR' })
  }
})

// ===== 2. POST /api/teams/:teamId/apply - 选手申请入队 =====
router.post('/:teamId/apply', auth, async (req, res) => {
  try {
    if (!(await assertActivePlayer(req, res))) return
    const { playerId, roundId } = req.body
    const pid = playerId || req.user.userId
    if (pid !== req.user.userId) return res.status(403).json({ success: false, error: '只能为自己申请', code: 'FORBIDDEN' })

    const team = await RoundTeam.findOne({ id: req.params.teamId })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'NOT_FOUND' })

    const round = await Round.findOne({ $or: [{ id: team.roundId }, { index: typeof team.roundId === 'string' && team.roundId.match(/\d+/) ? parseInt(team.roundId.match(/\d+/)[0]) : null }] })
    if (round && !round.teamReleased) {
      return res.status(403).json({ success: false, error: '组队尚未开放', code: 'TEAM_NOT_RELEASED' })
    }

    if (team.locked) return res.status(403).json({ success: false, error: '队伍已锁定', code: 'TEAM_LOCKED' })

    // 是否已在队伍
    const alreadyInTeam = await RoundTeamMember.findOne({ roundId: team.roundId, playerId: pid })
    if (alreadyInTeam) return res.status(400).json({ success: false, error: '你已在队伍中', code: 'ALREADY_IN_TEAM' })

    // 直接使用原始 roundId，不做 resolution
    const rId = roundId || team.roundId

    const app = new TeamApplication({
      id: generateId(), teamId: team.id, playerId: pid,
      playerName: req.user.name || pid, roundId: rId,
      status: 'pending', createdAt: new Date().toISOString()
    })
    await app.save()

    res.json({ success: true, data: app })
  } catch (e) {
    console.error('Apply error:', e)
    res.status(500).json({ success: false, error: '申请失败', code: 'SERVER_ERROR' })
  }
})

// ===== 3. POST /api/teams/:teamId/applications/:playerId/accept - 队长同意申请 =====
router.post('/:teamId/applications/:playerId/accept', auth, async (req, res) => {
  try {
    const { roundId } = req.body
    const team = await RoundTeam.findOne({ id: req.params.teamId })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'NOT_FOUND' })
    try { await assertIsCaptain(team, req.user.userId) }
    catch (e) { return res.status(403).json({ success: false, error: '仅队长可操作', code: 'FORBIDDEN' }) }

    const round = await getRound(team.roundId || roundId)
    if (round && !round.teamReleased) {
      return res.status(403).json({ success: false, error: '组队尚未开放', code: 'TEAM_NOT_RELEASED' })
    }

    const playerId = req.params.playerId
    const app = await TeamApplication.findOne({ teamId: team.id, playerId, status: 'pending' })
    if (!app) return res.status(404).json({ success: false, error: '未找到待处理的申请', code: 'APPLICATION_NOT_FOUND' })
    if (!(await assertPlayerNotEliminated(playerId, res))) return
    if (!(await assertPerformanceSelectionOpen(round, playerId, res))) return

    // 加入队伍
    if (!(await addMemberToTeam(team, playerId, round, res))) return

    // 删除该选手此轮的所有申请记录
    await TeamApplication.deleteMany({ playerId, roundId: app.roundId })

    // 清理该选手此轮的所有待处理邀请（已入队，其他邀请失效）
    await TeamInvite.deleteMany({ targetPlayerId: playerId, roundId: app.roundId, status: 'pending' })

    logAction(req.user.userId, req.user.name, req.user.role, ACTION_TYPES.TEAM_CHANGE, 'team', team.id,
      `队长同意了选手 ${playerId} 的入队申请`)

    res.json({ success: true, message: '已同意入队申请' })
  } catch (e) {
    if (e.code === 'TEAM_FULL') return res.status(400).json({ success: false, error: '队伍已满', code: 'TEAM_FULL' })
    if (e.code === 'ALREADY_IN_TEAM') return res.status(400).json({ success: false, error: '选手已在队伍中', code: 'ALREADY_IN_TEAM' })
    console.error('Accept application error:', e)
    res.status(500).json({ success: false, error: '处理申请失败', code: 'SERVER_ERROR' })
  }
})

// ===== 4. POST /api/teams/:teamId/applications/:playerId/reject - 队长拒绝申请 =====
router.post('/:teamId/applications/:playerId/reject', auth, async (req, res) => {
  try {
    const team = await RoundTeam.findOne({ id: req.params.teamId })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'NOT_FOUND' })
    try { await assertIsCaptain(team, req.user.userId) }
    catch (e) { return res.status(403).json({ success: false, error: '仅队长可操作', code: 'FORBIDDEN' }) }

    const playerId = req.params.playerId
    await TeamApplication.deleteMany({ teamId: team.id, playerId, status: 'pending' })

    res.json({ success: true, message: '已拒绝入队申请' })
  } catch (e) {
    console.error('Reject application error:', e)
    res.status(500).json({ success: false, error: '拒绝申请失败', code: 'SERVER_ERROR' })
  }
})

// ===== 5. POST /api/teams/invites/:inviteId/accept - 选手接受邀请 =====
router.post('/invites/:inviteId/accept', auth, async (req, res) => {
  try {
    if (!(await assertActivePlayer(req, res))) return
    const invite = await TeamInvite.findOne({ id: req.params.inviteId })
    if (!invite) return res.status(404).json({ success: false, error: '邀请不存在', code: 'INVITE_NOT_FOUND' })
    if (invite.targetPlayerId !== req.user.userId) return res.status(403).json({ success: false, error: '非本人邀请', code: 'FORBIDDEN' })
    if (invite.status !== 'pending') return res.status(400).json({ success: false, error: '邀请已失效', code: 'INVITE_EXPIRED' })

    const team = await RoundTeam.findOne({ id: invite.teamId })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'NOT_FOUND' })

    const round = await getRound(team.roundId || invite.roundId)
    if (round && !round.teamReleased) {
      return res.status(403).json({ success: false, error: '组队尚未开放', code: 'TEAM_NOT_RELEASED' })
    }
    if (!(await assertPerformanceSelectionOpen(round, req.user.userId, res))) return

    if (!(await addMemberToTeam(team, req.user.userId, round, res))) return

    // 删除该邀请记录
    await TeamInvite.deleteMany({ id: invite.id })

    // 清理该选手此轮的其他待处理邀请（已入队，其他邀请失效）
    await TeamInvite.deleteMany({ targetPlayerId: req.user.userId, roundId: invite.roundId, status: 'pending' })

    // 清理该选手此轮的待处理申请
    await TeamApplication.deleteMany({ playerId: req.user.userId, roundId: invite.roundId, status: 'pending' })

    logAction(req.user.userId, req.user.name, req.user.role, ACTION_TYPES.TEAM_CHANGE, 'team', team.id,
      `选手接受了队伍邀请`)

    res.json({ success: true, message: '已接受邀请' })
  } catch (e) {
    if (e.code === 'TEAM_FULL') return res.status(400).json({ success: false, error: '队伍已满', code: 'TEAM_FULL' })
    if (e.code === 'ALREADY_IN_TEAM') return res.status(400).json({ success: false, error: '你已在队伍中', code: 'ALREADY_IN_TEAM' })
    console.error('Accept invite error:', e)
    res.status(500).json({ success: false, error: '接受邀请失败', code: 'SERVER_ERROR' })
  }
})

// ===== 6. POST /api/teams/invites/:inviteId/reject - 选手拒绝邀请 =====
router.post('/invites/:inviteId/reject', auth, async (req, res) => {
  try {
    const invite = await TeamInvite.findOne({ id: req.params.inviteId })
    if (!invite) return res.status(404).json({ success: false, error: '邀请不存在', code: 'INVITE_NOT_FOUND' })
    if (invite.targetPlayerId !== req.user.userId) return res.status(403).json({ success: false, error: '非本人邀请', code: 'FORBIDDEN' })

    // 删除邀请记录
    await TeamInvite.deleteMany({ id: invite.id })

    res.json({ success: true, message: '已拒绝邀请' })
  } catch (e) {
    console.error('Reject invite error:', e)
    res.status(500).json({ success: false, error: '拒绝邀请失败', code: 'SERVER_ERROR' })
  }
})

// ===== 7. GET /api/teams/:teamId/applications?roundId= - 队长查看待处理申请 =====
router.get('/:teamId/applications', auth, async (req, res) => {
  try {
    const team = await RoundTeam.findOne({ id: req.params.teamId })
    if (!team) return res.status(404).json({ success: false, error: '队伍不存在', code: 'NOT_FOUND' })
    try { await assertIsCaptain(team, req.user.userId) }
    catch (e) { return res.status(403).json({ success: false, error: '仅队长可查看', code: 'FORBIDDEN' }) }

    const applications = await TeamApplication.find({ teamId: team.id, status: 'pending' })

    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u

    res.json({
      success: true,
      data: {
        applications: applications.map(a => ({
          id: a.id, playerId: a.playerId,
          playerName: a.playerName || (userMap[a.playerId] ? userMap[a.playerId].name : null),
          avatar: userMap[a.playerId] ? (userMap[a.playerId].avatar || null) : null,
          createdAt: a.createdAt
        }))
      }
    })
  } catch (e) {
    console.error('Get applications error:', e)
    res.status(500).json({ success: false, error: '获取申请列表失败', code: 'SERVER_ERROR' })
  }
})

// ===== 8. GET /api/teams/invites?playerId=&roundId= - 选手查看待处理邀请 =====
router.get('/invites', auth, async (req, res) => {
  try {
    const { playerId, roundId } = req.query
    const pid = playerId || req.user.userId
    if (pid !== req.user.userId) return res.status(403).json({ success: false, error: '仅可查看自己的邀请', code: 'FORBIDDEN' })

    const query = { targetPlayerId: pid, status: 'pending' }
    if (roundId) {
      // 直接使用原始 roundId 值匹配（兼容合成 round-1 和真实 UUID 两种格式）
      query.roundId = roundId
    }
    const invites = await TeamInvite.find(query)

    // 获取队伍信息
    const teams = await RoundTeam.find({})
    const teamMap = {}
    for (const t of teams) teamMap[t.id] = t
    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u

    res.json({
      success: true,
      data: {
        invites: invites.map(i => ({
          id: i.id, teamId: i.teamId,
          teamName: teamMap[i.teamId] ? teamMap[i.teamId].name : null,
          captainId: i.captainId,
          captainName: userMap[i.captainId] ? userMap[i.captainId].name : null,
          createdAt: i.createdAt
        }))
      }
    })
  } catch (e) {
    console.error('Get invites error:', e)
    res.status(500).json({ success: false, error: '获取邀请列表失败', code: 'SERVER_ERROR' })
  }
})

// ================================================================
// 分组模式：按歌分组（groupingMode = 'song'）
// 选手直接选歌，选到同一首歌的选手自动成组（歌 → 队伍一一对应）
// ================================================================

// 获取队伍集合（兼容 roundId 双格式）
async function findTeamsForRound(rId, roundId) {
  return RoundTeam.find({ roundId: { $in: [rId, roundId].filter((v, i, arr) => v && arr.indexOf(v) === i) } })
}

// 自由组队只展示已分配的曲目，按歌分组仍按顺序补齐未预分配的歌曲。
async function buildSongTeamMapping(round) {
  const free = round.groupingMode === 'free'
  const scope = { roundId: { $in: roundIds(round) } }
  const [roundSongs, teams, teamSongs] = await Promise.all([
    RoundSong.find(scope), RoundTeam.find(scope), free ? TeamSong.find(scope) : []
  ])
  teams.sort((a, b) => (a.index || 0) - (b.index || 0))
  const songPoolIds = Array.isArray(round.songPoolIds) ? round.songPoolIds : []
  const orderedSongIds = [...new Set([...songPoolIds, ...roundSongs.map(row => row.songId), ...teamSongs.map(row => row.songId)])]

  const assignedTeamBySong = new Map(teamSongs.map(row => [row.songId, row.teamId]))
  const songTeamMap = {}
  const usedTeamIds = new Set()
  for (const songId of orderedSongIds) {
    const assignedId = assignedTeamBySong.get(songId) || findRoundSong(roundSongs, round.id, songId)?.assignedTeamId
    if (assignedId && !usedTeamIds.has(assignedId)) {
      const team = teams.find(t => t.id === assignedId)
      if (team) {
        songTeamMap[songId] = team
        usedTeamIds.add(team.id)
      }
    }
  }
  if (!free) {
    const unassignedTeams = teams.filter(team => !usedTeamIds.has(team.id))
    for (const songId of orderedSongIds) {
      if (!songTeamMap[songId] && unassignedTeams.length) songTeamMap[songId] = unassignedTeams.shift()
    }
  }

  return { orderedSongIds, songTeamMap, roundSongs }
}

// ===== GET /api/teams/song-options - 获取本轮可选的歌曲（按歌分组模式） =====
router.get('/song-options', auth, async (req, res) => {
  try {
    const { roundId } = req.query
    if (!roundId) return res.status(400).json({ success: false, error: 'roundId 必填', code: 'MISSING_ROUND_ID' })
    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const { orderedSongIds, songTeamMap, roundSongs } = await buildSongTeamMapping(round)
    const allSongs = await Song.find({})
    const songMap = {}
    for (const s of allSongs) songMap[s.id] = s

    const releasedIds = new Set(roundSongs.filter(rs => rs.released).map(rs => rs.songId))

    // 队伍容量统计
    const members = await RoundTeamMember.find({ roundId: { $in: roundIds(round) } })
    const countByTeam = {}
    for (const m of members) countByTeam[m.teamId] = (countByTeam[m.teamId] || 0) + 1

    const options = orderedSongIds.map((songId, i) => {
      const team = songTeamMap[songId] || null
      const song = songMap[songId] || null
      return {
        songId,
        songName: song ? song.name : '未知歌曲',
        songType: resolveSongType(findRoundSong(roundSongs, round.id, songId), song),
        style: song ? song.style : '',
        difficulty: song ? song.difficulty : null,
        risk: song ? song.risk : null,
        baseVocal: song ? song.baseVocal : null,
        baseDance: song ? song.baseDance : null,
        mainAttribute: song ? song.mainAttribute : null,
        index: i,
        teamId: team ? team.id : null,
        teamName: team ? team.name : `第${i + 1}团`,
        memberCount: team ? (countByTeam[team.id] || 0) : 0,
        maxMembers: team ? team.maxMembers : 0,
        locked: Boolean(team?.locked),
        released: releasedIds.has(songId) || round.songReleased || round.teamReleased
      }
    })

    const selectionLocked = await hasRolledPerformanceRating(round, req.user.userId)
    res.json({ success: true, data: { roundId: round.id, roundIndex: round.index, groupingMode: round.groupingMode || 'captain', songReleased: round.songReleased || round.teamReleased, selectionLocked, options } })
  } catch (e) {
    console.error('Get song options error:', e)
    res.status(500).json({ success: false, error: '获取歌曲选项失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/teams/select-song - 选手选歌（按歌分组模式），选同一首歌自动成组 =====
router.post('/select-song', auth, async (req, res) => {
  try {
    if (!(await assertActivePlayer(req, res))) return
    const { roundId, songId } = req.body
    if (!roundId || !songId) return res.status(400).json({ success: false, error: 'roundId 和 songId 必填', code: 'INVALID_PARAMS' })

    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const pid = req.user.userId
    if (!(await assertPerformanceSelectionOpen(round, pid, res))) return
    const rId = round.id
    const frontRoundId = `round-${round.index}`
    const roundFilter = { $in: roundIds(round) }

    // 释放校验（自由组建模式与自由加入一致，不额外受选歌释放限制）
    const isFreeMode = round.groupingMode === 'free'
    if (!isFreeMode && !round.teamReleased && !round.songReleased) {
      return res.status(403).json({ success: false, error: '选歌尚未开放', code: 'TEAM_NOT_RELEASED' })
    }

    const { orderedSongIds, songTeamMap } = await buildSongTeamMapping(round)
    if (!orderedSongIds.includes(songId)) return res.status(404).json({ success: false, error: '该歌曲不在本轮选歌池', code: 'SONG_NOT_IN_POOL' })
    const team = songTeamMap[songId]
    if (!team) return res.status(404).json({ success: false, error: '该歌曲对应的队伍不存在', code: 'TEAM_NOT_FOUND' })
    if (team.locked) return res.status(403).json({ success: false, error: '该队伍已锁定', code: 'TEAM_LOCKED' })

    // 容量校验
    const members = await RoundTeamMember.find({ roundId: roundFilter })
    const countByTeam = {}
    for (const m of members) countByTeam[m.teamId] = (countByTeam[m.teamId] || 0) + 1
    if ((countByTeam[team.id] || 0) >= team.maxMembers) {
      return res.status(409).json({ success: false, error: '该歌曲队伍已满员', code: 'TEAM_FULL' })
    }

    // 移除该选手本轮的旧组队记录（如果有）
    const existing = members.filter(member => member.playerId === pid)
    if (!assertTeamRosterUnlocked(await findLockedMemberTeam(existing), res)) return
    if (isFreeMode && existing.length) {
      return res.status(409).json({ success: false, error: '你已加入队伍，请先在自由组队页面处理队伍归属', code: 'ALREADY_IN_TEAM' })
    }
    for (const e of existing) await RoundTeamMember.deleteOne({ id: e.id })
    // 清理旧申请/邀请
    await TeamApplication.deleteMany({ playerId: pid, roundId: { $in: [rId, frontRoundId] } })
    await TeamInvite.deleteMany({ targetPlayerId: pid, roundId: { $in: [rId, frontRoundId] } })

    // 加入队伍
    if (isFreeMode) {
      await addFreeTeamMember(round, team, { id: pid, name: req.user.name })
    } else {
      await new RoundTeamMember({
        id: generateId(), roundId: rId, roundIndex: round.index,
        teamId: team.id, playerId: pid, createdAt: new Date().toISOString()
      }).save()
      if ((countByTeam[team.id] || 0) === 0 && !team.captainId) {
        team.captainId = pid
        const capUser = await User.findOne({ id: pid })
        if (capUser?.name) team.name = `${capUser.name}团`
        await team.save()
      }
    }

    // 建立歌→队正式分配（与结算/展示逻辑一致），并写入 TeamSong 记录
    const roundSong = await RoundSong.findOne({ roundId: { $in: [rId, frontRoundId] }, songId })
    if (roundSong && !roundSong.assignedTeamId) {
      roundSong.assignedTeamId = team.id
      roundSong.updatedAt = new Date().toISOString()
      await roundSong.save()
    }
    const existingTeamSong = await require('../models/TeamSong').findOne({ roundId: { $in: [rId, frontRoundId] }, teamId: team.id })
    if (!existingTeamSong) {
      const TeamSong = require('../models/TeamSong')
      const ts = new TeamSong({
        id: generateId(), roundId: rId, roundIndex: round.index,
        teamId: team.id, songId, assignedBy: req.user.userId, createdAt: new Date().toISOString()
      })
      await ts.save()
    }

    logAction(pid, req.user.name || pid, req.user.role, ACTION_TYPES.TEAM_EDIT, 'roundTeam', team.id, `按歌分组选择歌曲`)
    res.json({ success: true, data: { teamId: team.id, teamName: team.name, songId, songName: orderedSongIds.includes(songId) ? (await Song.findOne({ id: songId }))?.name || '' : '' } })
  } catch (e) {
    console.error('Select song error:', e)
    res.status(500).json({ success: false, error: '选歌失败', code: 'SERVER_ERROR' })
  }
})

// ================================================================
// 分组模式：意向队长（groupingMode = 'captain_choice'）
// 先选队长，选手选择意向队长，管理员触发按意向匹配分组
// ================================================================

// ===== POST /api/teams/preference - 选手提交意向队长 =====
router.post('/preference', auth, async (req, res) => {
  try {
    if (!(await assertActivePlayer(req, res))) return
    const { roundId, preferredCaptainId } = req.body
    if (!roundId || !preferredCaptainId) return res.status(400).json({ success: false, error: 'roundId 和 preferredCaptainId 必填', code: 'INVALID_PARAMS' })

    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const rId = round.id
    const frontRoundId = `round-${round.index}`
    const roundFilter = { $in: [rId, frontRoundId] }

    const pid = req.user.userId
    if (pid === preferredCaptainId) return res.status(400).json({ success: false, error: '不能选择自己作为意向队长', code: 'SELF_PREFERENCE' })

    // 已提交过意向则不允许修改（每位选手只能提交一次）
    const existingPref = await TeamApplication.findOne({ roundId: roundFilter, playerId: pid, status: 'pending' })
    if (existingPref) {
      const existingUsers = await User.find({})
      const existingUserMap = {}
      for (const u of existingUsers) existingUserMap[u.id] = u
      return res.status(409).json({
        success: false,
        error: '你已提交过意向队长，不可修改',
        code: 'PREFERENCE_ALREADY_SUBMITTED',
        data: {
          preferredCaptainId: existingPref.preferredCaptainId || existingPref.playerName || null,
          preferredCaptainName: existingUserMap[existingPref.preferredCaptainId] ? existingUserMap[existingPref.preferredCaptainId].name : null
        }
      })
    }

    // 校验目标队长存在（RoundCaptain 记录或对应队伍）
    const captains = await RoundCaptain.find({ roundId: roundFilter })
    const captainPlayerIds = new Set(captains.map(c => c.playerId))
    const captainTeams = await RoundTeam.find({ roundId: roundFilter })
    const captainTeamIds = new Set(captainTeams.filter(t => t.captainId).map(t => t.captainId))
    if (!captainPlayerIds.has(preferredCaptainId) && !captainTeamIds.has(preferredCaptainId)) {
      return res.status(404).json({ success: false, error: '目标队长不存在', code: 'CAPTAIN_NOT_FOUND' })
    }

    // 存储意向：使用 RoundTeamMember 之外的自定义表（TeamApplication 复用作"意向队长"，teamId 存队长对应队伍）
    // 简化：直接用 TeamApplication 表，teamId 存队长的队伍 id，preferredCaptainId 存于 playerName 字段标记
    // 更清晰方案：写入 TeamApplication { playerId, teamId: 队长队伍, status:'pending' }
    let captainTeam = null
    for (const t of captainTeams) {
      if (t.captainId === preferredCaptainId) { captainTeam = t; break }
    }
    if (!captainTeam) {
      // 队长没有队伍时，找第一个可用的空队伍（或报错）
      const availableTeams = captainTeams.filter(t => !t.captainId)
      if (availableTeams.length === 0) return res.status(409).json({ success: false, error: '队长尚未分配队伍，请先设置队伍', code: 'NO_TEAM_FOR_CAPTAIN' })
      captainTeam = availableTeams[0]
    }

    // 删除旧意向
    await TeamApplication.deleteMany({ playerId: pid, roundId: { $in: [rId, frontRoundId] } })
    const app = new TeamApplication({
      id: generateId(), teamId: captainTeam.id, playerId: pid, playerName: preferredCaptainId,
      roundId: frontRoundId, status: 'pending', preferredCaptainId,
      createdAt: new Date().toISOString()
    })
    await app.save()

    res.json({ success: true, data: { preferredCaptainId, teamId: captainTeam.id } })
  } catch (e) {
    console.error('Submit preference error:', e)
    res.status(500).json({ success: false, error: '提交意向失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/teams/preferences - 查询本轮所有意向（管理员/选手） =====
router.get('/preferences', auth, async (req, res) => {
  try {
    const { roundId } = req.query
    if (!roundId) return res.status(400).json({ success: false, error: 'roundId 必填', code: 'MISSING_ROUND_ID' })
    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const rId = round.id
    const frontRoundId = `round-${round.index}`
    const roundFilter = { $in: [rId, frontRoundId] }

    const apps = await TeamApplication.find({ roundId: roundFilter, status: 'pending' })
    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u
    const captains = await RoundCaptain.find({ roundId: roundFilter })
    const captainTeamMap = {}
    for (const c of captains) captainTeamMap[c.playerId] = c.teamId

    const list = apps.map(a => {
      // 意向队长 ID：优先 preferredCaptainId 字段；旧数据回退 playerName（且 playerName 不能等于提交者自己）
      let prefCaptainId = a.preferredCaptainId || null
      if (!prefCaptainId && a.playerName && a.playerName !== a.playerId) {
        prefCaptainId = a.playerName
      }
      const prefUser = prefCaptainId ? userMap[prefCaptainId] : null
      return {
        playerId: a.playerId,
        playerName: userMap[a.playerId] ? userMap[a.playerId].name : a.playerId,
        preferredCaptainId: prefCaptainId,
        preferredCaptainName: prefUser ? prefUser.name : (prefCaptainId || null),
        teamId: a.teamId
      }
    })

    res.json({ success: true, data: { roundId: round.id, preferences: list, count: list.length } })
  } catch (e) {
    console.error('Get preferences error:', e)
    res.status(500).json({ success: false, error: '获取意向失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/teams/my-preference - 选手查询自己的意向 =====
router.get('/my-preference', auth, async (req, res) => {
  try {
    const { roundId } = req.query
    if (!roundId) return res.status(400).json({ success: false, error: 'roundId 必填', code: 'MISSING_ROUND_ID' })
    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const rId = round.id
    const frontRoundId = `round-${round.index}`
    const roundFilter = { $in: [rId, frontRoundId] }

    const app = await TeamApplication.findOne({ roundId: roundFilter, playerId: req.user.userId, status: 'pending' })
    if (!app) return res.json({ success: true, data: null })
    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u
    // 意向队长 ID：优先 preferredCaptainId 字段；旧数据回退 playerName（不能等于提交者自己）
    let prefCaptainId = app.preferredCaptainId || null
    if (!prefCaptainId && app.playerName && app.playerName !== app.playerId) {
      prefCaptainId = app.playerName
    }
    const prefUser = prefCaptainId ? userMap[prefCaptainId] : null
    res.json({
      success: true,
      data: {
        preferredCaptainId: prefCaptainId,
        preferredCaptainName: prefUser ? prefUser.name : (prefCaptainId || null),
        teamId: app.teamId
      }
    })
  } catch (e) {
    console.error('Get my preference error:', e)
    res.status(500).json({ success: false, error: '获取意向失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/teams/match-preferences - 管理员触发按意向匹配分组 =====
router.post('/match-preferences', auth, requireAdmin, async (req, res) => {
  try {
    const { roundId } = req.body
    if (!roundId) return res.status(400).json({ success: false, error: 'roundId 必填', code: 'INVALID_PARAMS' })
    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const rId = round.id
    const frontRoundId = `round-${round.index}`
    const roundFilter = { $in: [rId, frontRoundId] }

    // 1. 清理旧组队
    await RoundTeamMember.deleteMany({ roundId: roundFilter })

    // 2. 收集所有意向（按提交顺序）
    const apps = await TeamApplication.find({ roundId: roundFilter, status: 'pending' })
    const allUsers = await User.find({ role: { $ne: 'admin' }, status: 'active' })
    const userMap = {}
    for (const u of allUsers) userMap[u.id] = u

    // 3. 队伍及其容量
    const teams = await findTeamsForRound(rId, roundId)
    const teamById = {}
    const capacity = {}
    for (const t of teams) {
      teamById[t.id] = t
      capacity[t.id] = t.maxMembers
    }
    // 初始占用：队长占自己的队伍
    const captains = await RoundCaptain.find({ roundId: roundFilter })
    const occupied = {}
    const captainUserId = {}
    for (const c of captains) {
      if (c.teamId && teamById[c.teamId]) {
        occupied[c.teamId] = [c.playerId]
        capacity[c.teamId] = Math.max(0, capacity[c.teamId] - 1)
        captainUserId[c.playerId] = c.teamId
      }
    }
    // 兜底：队伍 captainId 字段
    for (const t of teams) {
      if (t.captainId && !occupied[t.id]) {
        occupied[t.id] = [t.captainId]
        capacity[t.id] = Math.max(0, capacity[t.id] - 1)
        captainUserId[t.captainId] = t.id
      }
    }

    const placed = new Set()
    for (const t of teams) for (const p of (occupied[t.id] || [])) placed.add(p)

    // 4. 按意向匹配（贪心：先到先得）
    const addedMembers = []
    for (const app of apps) {
      let prefCaptainId = app.preferredCaptainId || null
      if (!prefCaptainId && app.playerName && app.playerName !== app.playerId) {
        prefCaptainId = app.playerName
      }
      if (!prefCaptainId) continue
      const pid = app.playerId
      if (placed.has(pid)) continue
      const targetTeamId = captainUserId[prefCaptainId]
      if (!targetTeamId || !teamById[targetTeamId]) continue
      if (capacity[targetTeamId] <= 0) continue
      // 加入目标队伍
      const member = new RoundTeamMember({
        id: generateId(), roundId: frontRoundId, roundIndex: round.index,
        teamId: targetTeamId, playerId: pid, createdAt: new Date().toISOString()
      })
      await member.save()
      capacity[targetTeamId]--
      placed.add(pid)
      addedMembers.push({ playerId: pid, playerName: userMap[pid] ? userMap[pid].name : pid, teamId: targetTeamId, teamName: teamById[targetTeamId].name })
    }

    // 5. 未匹配的选手随机补位到有空位的队伍
    const randomFill = []
    for (const u of allUsers) {
      if (placed.has(u.id)) continue
      const available = teams.filter(t => capacity[t.id] > 0)
      if (available.length === 0) break
      const team = available[Math.floor(Math.random() * available.length)]
      const member = new RoundTeamMember({
        id: generateId(), roundId: frontRoundId, roundIndex: round.index,
        teamId: team.id, playerId: u.id, createdAt: new Date().toISOString()
      })
      await member.save()
      capacity[team.id]--
      placed.add(u.id)
      randomFill.push({ playerId: u.id, playerName: u.name, teamId: team.id, teamName: team.name })
    }

    // 6. 清理意向记录
    await TeamApplication.deleteMany({ roundId: roundFilter, status: 'pending' })

    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TEAM_CHANGE, 'round', rId, `按意向队长匹配：${addedMembers.length} 人按意向，${randomFill.length} 人随机补位`)
    res.json({
      success: true,
      data: {
        matchedByPreference: addedMembers.length,
        randomFill: randomFill.length,
        matched: addedMembers,
        randomFilled: randomFill
      }
    })
  } catch (e) {
    console.error('Match preferences error:', e)
    res.status(500).json({ success: false, error: '匹配失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/teams/assign-preferences - 管理员逐条/批量分配意向（带容量校验） =====
router.post('/assign-preferences', auth, requireAdmin, async (req, res) => {
  try {
    const { roundId, playerIds } = req.body
    if (!roundId || !Array.isArray(playerIds) || playerIds.length === 0) {
      return res.status(400).json({ success: false, error: 'roundId 和 playerIds 必填', code: 'INVALID_PARAMS' })
    }
    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const rId = round.id
    const frontRoundId = `round-${round.index}`
    const roundFilter = { $in: [rId, frontRoundId] }

    // 收集这些选手的意向
    const apps = await TeamApplication.find({ roundId: roundFilter, status: 'pending', playerId: { $in: playerIds } })
    const appByPlayer = {}
    for (const a of apps) {
      let prefCaptainId = a.preferredCaptainId || null
      if (!prefCaptainId && a.playerName && a.playerName !== a.playerId) prefCaptainId = a.playerName
      appByPlayer[a.playerId] = prefCaptainId
    }

    // 意向队长 → 队伍映射
    const captains = await RoundCaptain.find({ roundId: roundFilter })
    const captainTeamMap = {}
    for (const c of captains) captainTeamMap[c.playerId] = c.teamId
    const teams = await RoundTeam.find({ roundId: roundFilter })
    const teamByCaptain = {}
    for (const t of teams) if (t.captainId) teamByCaptain[t.captainId] = t
    for (const t of teams) if (!t.captainId && captainTeamMap[t.id]) teamByCaptain[captainTeamMap[t.id]] = t

    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u

    // 逐条分配（校验容量）
    const assigned = []
    const errors = []
    const assignedTeamCap = {}
    for (const pid of playerIds) {
      const prefCaptainId = appByPlayer[pid]
      let team = null
      if (prefCaptainId) {
        team = teamByCaptain[prefCaptainId] || (captainTeamMap[prefCaptainId] ? teams.find(t => t.id === captainTeamMap[prefCaptainId]) : null)
      }
      if (!team) {
        errors.push({ playerId: pid, playerName: userMap[pid] ? userMap[pid].name : pid, error: '该选手未提交有效意向或意向队长未分配队伍' })
        continue
      }
      // 容量检查（含本次已分配）
      const currentCount = (await RoundTeamMember.find({ teamId: team.id })).length
      const alreadyAssigned = assignedTeamCap[team.id] || 0
      if (currentCount + alreadyAssigned >= team.maxMembers) {
        errors.push({ playerId: pid, playerName: userMap[pid] ? userMap[pid].name : pid, error: `队伍「${team.name}」已满员` })
        continue
      }
      try {
        await addMemberToTeam(team, pid)
        assignedTeamCap[team.id] = alreadyAssigned + 1
        assigned.push({ playerId: pid, playerName: userMap[pid] ? userMap[pid].name : pid, teamId: team.id, teamName: team.name })
        // 分配成功后删除该意向
        await TeamApplication.deleteMany({ roundId: roundFilter, playerId: pid, status: 'pending' })
      } catch (e) {
        errors.push({ playerId: pid, playerName: userMap[pid] ? userMap[pid].name : pid, error: e.message })
      }
    }

    logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TEAM_CHANGE, 'round', rId, `分配意向：成功 ${assigned.length} 条，失败 ${errors.length} 条`)
    res.json({ success: true, data: { assignedCount: assigned.length, errorCount: errors.length, assigned, errors } })
  } catch (e) {
    console.error('Assign preferences error:', e)
    res.status(500).json({ success: false, error: '分配失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/teams/grouping-mode - 获取本轮分组模式（选手/管理员均可读） =====
router.get('/grouping-mode', auth, async (req, res) => {
  try {
    const { roundId } = req.query
    if (!roundId) return res.status(400).json({ success: false, error: 'roundId 必填', code: 'MISSING_ROUND_ID' })
    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    res.json({ success: true, data: { roundId: round.id, roundIndex: round.index, groupingMode: round.groupingMode || 'captain' } })
  } catch (e) {
    console.error('Get grouping mode error:', e)
    res.status(500).json({ success: false, error: '获取分组模式失败', code: 'SERVER_ERROR' })
  }
})

// ================================================================
// 统一分组结果：三种分组模式最终都产出统一结构
// 若干队伍（每队配置人数、队长、对应一首歌曲）
// ================================================================

// ===== GET /api/teams/group-result - 获取本轮统一的分组结果 =====
router.get('/group-result', auth, async (req, res) => {
  try {
    const { roundId } = req.query
    if (!roundId) return res.status(400).json({ success: false, error: 'roundId 必填', code: 'MISSING_ROUND_ID' })
    const round = await getRound(roundId)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const rId = round.id
    const frontRoundId = `round-${round.index}`
    const roundFilter = { $in: [rId, frontRoundId] }

    const [teams, members, teamSongs, roundSongs, allSongs, allUsers, captains] = await Promise.all([
      RoundTeam.find({ roundId: roundFilter }),
      RoundTeamMember.find({ roundId: roundFilter }),
      require('../models/TeamSong').find({ roundId: roundFilter }),
      RoundSong.find({ roundId: roundFilter }),
      Song.find({}),
      User.find({}),
      RoundCaptain.find({ roundId: roundFilter })
    ])

    const songMap = {}
    for (const s of allSongs) songMap[s.id] = s
    const userMap = {}
    for (const u of allUsers) userMap[u.id] = u
    const captainTeamMap = {}
    for (const c of captains) captainTeamMap[c.playerId] = c.teamId

    const membersByTeam = {}
    for (const m of members) {
      if (!membersByTeam[m.teamId]) membersByTeam[m.teamId] = []
      membersByTeam[m.teamId].push(m)
    }
    const teamSongByTeam = {}
    for (const ts of teamSongs) teamSongByTeam[ts.teamId] = ts
    const roundSongBySongId = {}
    for (const rs of roundSongs) roundSongBySongId[rs.songId] = rs

    const result = teams.map(team => {
      const ts = teamSongByTeam[team.id]
      const songId = ts ? ts.songId : null
      const roundSong = songId ? roundSongBySongId[songId] : null
      const song = songId ? songMap[songId] : null
      const teamMembers = (membersByTeam[team.id] || []).map(m => ({
        playerId: m.playerId,
        playerName: userMap[m.playerId] ? userMap[m.playerId].name : m.playerId
      }))
      // 队长：优先 team.captainId，回退 RoundCaptain
      const captainId = team.captainId || (teamMembers.find(mm => captainTeamMap[mm.playerId] === team.id)?.playerId || null)
      return {
        teamId: team.id,
        teamName: team.name,
        teamIndex: team.index || null,
        maxMembers: team.maxMembers,
        captainId,
        captainName: captainId && userMap[captainId] ? userMap[captainId].name : null,
        songId,
        songName: song ? song.name : (roundSong && songMap[roundSong.songId] ? songMap[roundSong.songId].name : null),
        songReleased: roundSong ? !!roundSong.released : (round.songReleased || round.teamReleased),
        memberCount: teamMembers.length,
        members: teamMembers,
        locked: team.locked || false
      }
    })

    res.json({
      success: true,
      data: {
        roundId: round.id,
        roundIndex: round.index,
        groupingMode: round.groupingMode || 'captain',
        totalTeams: result.length,
        teams: result
      }
    })
  } catch (e) {
    console.error('Get group result error:', e)
    res.status(500).json({ success: false, error: '获取分组结果失败', code: 'SERVER_ERROR' })
  }
})

module.exports = router
