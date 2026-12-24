const express = require('express')
const router = express.Router()
const { auth, requireAdmin } = require('../middleware/auth')
const { generateId, logAction, getCurrentSeason, ACTION_TYPES, randomInt } = require('../utils/helpers')
const Season = require('../models/Season')
const Round = require('../models/Round')
const RoundTeam = require('../models/RoundTeam')
const RoundTeamMember = require('../models/RoundTeamMember')
const TeamSong = require('../models/TeamSong')
const Song = require('../models/Song')
const User = require('../models/User')
const TeamPerformance = require('../models/TeamPerformance')
const PlayerPerformance = require('../models/PlayerPerformance')
const { getCollection } = require('../config/db')
const { roundIds, findShowFormat, canEditShowTeamRatingRules, showTeamRatingRules, lockShowRulesForStage, withRoundMutation, replaceRoundData, teamShowSettled, clearPerformanceRating } = require('../services/performanceMutation')
const { settledShows, hiddenTeamRatingPlayers, visibleFormatResults } = require('../services/performanceFormatReveal')
const { loadRehearsalFilms } = require('../services/rehearsalFilm')
const { listRehearsalFilmLibrary } = require('../services/rehearsalFilmLibrary')
const { readStagePhotoCast } = require('../services/stagePhotoRoster')
const { getStageImage } = require('../services/teamStagePhotos')
const { calcTeamRating, DEFAULT_TEAM_RATING_RULES, normalizeTeamRatingRules } = require('../services/teamRating')
const { RATING_TEXTS, computeRatingFaces, rollPlayerRating, calcPlayerScore } = require('../services/playerPerformanceScoring')
const { needsFreeTeamApproval, freeTeamApprovalRequired } = require('../services/freeTeamMembership')
const { approvalProbability, DEFAULT_VOTE_TUNING, SHOW_JUDGE_COUNT, seededRandom } = require('../services/showAudienceScoring')
const { SHOW_GAME_MODES, BALLOON_GAME_RULES } = require('../services/showStageGameConfig')
const { createPerformanceFormatRouter, restartShowFormat, previewTeamShowVotes } = require('./performanceFormat')
const { generateAudienceVoteForRound, clearAudienceVote, randomChineseName, randomGender, randomAge, randomOccupation, teamMatrixVisible } = require('../services/audienceVoteService')
const PerformanceValue = require('../models/PerformanceValue')
const TrainingStatus = require('../models/TrainingStatus')
const PerformanceRoundState = require('../models/PerformanceRoundState')
const AudienceVoteFinalRanking = require('../models/AudienceVoteFinalRanking')
const AudienceMember = require('../models/AudienceMember')
const AudienceTeamVote = require('../models/AudienceTeamVote')
const DangerConfirm = require('../models/DangerConfirm')
const Elimination = require('../models/Elimination')
const RatingMechanism = require('../models/RatingMechanism')

const timeModes = ['reflex', 'memory', 'bomb', 'spot_diff', 'math']
const settlementCollections = [
  'TeamPerformance', 'PlayerPerformance', 'AudienceMember', 'AudienceTeamVote',
  'AudienceVoteSession', 'AudienceVote', 'AudienceVoteFinalRanking', 'PerformanceRoundState'
]

function hasPerformanceValue(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function isBalloonScore(value, rules) {
  return Number.isInteger(value) && value >= 0 && value <= rules.maxValue
}

function fallbackPerformanceRange(scores, mode) {
  if (!scores.length) return { min: 0, max: BALLOON_GAME_RULES.get(mode)?.fullScore ?? 100 }
  if (timeModes.includes(mode)) {
    const slowest = Math.ceil(Math.max(...scores))
    return { min: slowest + 1, max: slowest + 30 }
  }
  return { min: 0, max: Math.max(0, Math.ceil(Math.min(...scores)) - 1) }
}

// ====================== 工具函数 ======================

async function resolveRound(req) {
  const parameters = { ...req.query, ...req.body }
  return findRound(req.gameId, parameters)
}

async function resolveRoundFromQuery(req) {
  return findRound(req.gameId, req.query, true)
}

router.use('/show-format', createPerformanceFormatRouter(resolveRound))

async function findRound(gameId, { roundId, roundIndex, round }, defaultToCurrent = false) {
  const season = await getCurrentSeason(gameId) || await getCurrentSeason()
  if (!season) return null
  if (typeof roundId === 'string') {
    const exact = await Round.findOne({ id: roundId, seasonId: season.id })
    if (exact) return exact
  }
  const alias = typeof roundId === 'string' && roundId.match(/^round[_-](\d+)$/)
  const index = Number(alias ? alias[1] : roundIndex ?? round ?? roundId ?? (defaultToCurrent ? season.currentRound : null))
  if (!Number.isInteger(index) || index < 1) return null
  const found = await Round.findOne({ seasonId: season.id, index })
  if (found) return found
  const legacy = await Round.findOne({ seasonId: season.id, roundIndex: index })
  if (legacy) legacy.index = index
  return legacy
}

function getPerformanceText(value) {
  if (value === null || value === undefined) return ''
  return `成绩 ${value}`
}

// ===== 共用工具：生成并保存发挥值 =====
async function createPerformanceValue({ roundId, roundIndex, playerId, teamId, value }) {
  const pv = new PerformanceValue({
    id: generateId(),
    roundId,
    roundIndex,
    playerId,
    teamId,
    performanceValue: value,
    generatedAt: new Date().toISOString()
  })
  await pv.save()
  return pv
}

function buildRoundFilter(round) {
  return { roundId: { $in: round ? roundIds(round) : [] } }
}

async function resultsReleased(round) {
  if (!round) return false
  return Boolean(await AudienceVoteFinalRanking.findOne(buildRoundFilter(round)))
}

async function legacyPerformanceVisible(round) {
  return await resultsReleased(round) && !hiddenTeamRatingPlayers(await findShowFormat(round)).size
}

function publicTeamResult(team) {
  if (team.isShowTotal) return { teamId: team.teamId, teamName: team.teamName, isShowTotal: true }
  const votes = team.finalVotes ?? team.finalScore ?? 0
  const flags = [team.revealHundreds, team.revealTens, team.revealUnits]
  const maskedVotes = flags.every(Boolean) ? votes
    : (flags[0] ? Math.floor(votes / 100) * 100 : 0)
    + (flags[1] ? Math.floor(votes / 10) % 10 * 10 : 0)
    + (flags[2] ? votes % 10 : 0)
  return {
    teamId: team.teamId, teamName: team.teamName, songName: team.songName,
    revealHundreds: Boolean(flags[0]), revealTens: Boolean(flags[1]), revealUnits: Boolean(flags[2]),
    finalVotes: maskedVotes
  }
}

function publicPlayerResult(player) {
  const data = player.toObject()
  delete data.rank
  delete data.rankInTeam
  delete data.teamScoreShare
  delete data.popularityWeight
  delete data.teamRankBonus
  delete data.mvpBonus
  return data
}

function showFormatActive(res) {
  return res.status(409).json({ success: false, error: '请在赛制编排中管理本轮多秀公演', code: 'SHOW_FORMAT_ACTIVE' })
}

// ====================== GET /api/performance - 按轮次获取公演结果 ======================

router.get('/', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    const filter = buildRoundFilter(round)
    const [teamPerf, playerPerf] = await Promise.all([
      TeamPerformance.find(filter),
      PlayerPerformance.find(filter)
    ])
    const teams = await RoundTeam.find(filter)
    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u
    const teamMap = {}
    for (const t of teams) teamMap[t.id] = t

    const teamsData = teamPerf.map(tp => {
      const o = tp.toObject()
      delete o._id
      return { ...o, teamName: o.teamName || (teamMap[tp.teamId]?.name) || null, songName: o.songName || null, teamIndex: teamMap[tp.teamId]?.index ?? null }
    }).sort((a, b) => (a.rank || 999) - (b.rank || 999))

    const playersData = playerPerf.map(pp => {
      const o = pp.toObject()
      delete o._id
      return { ...o, playerName: o.playerName || (userMap[pp.playerId]?.name) || null, teamName: o.teamName || (teamMap[pp.teamId]?.name) || null }
    }).sort((a, b) => (a.rank || 999) - (b.rank || 999))

    // 查询本轮公演是否已开启过
    const state = round ? await PerformanceRoundState.findOne({ roundId: round.id }) : null
    const started = state ? state.started : false

    const hideResults = req.user.role !== 'admin' && !await legacyPerformanceVisible(round)
    const visibleTeams = hideResults
      ? [...teamsData].sort((a, b) => (a.teamIndex ?? 999) - (b.teamIndex ?? 999) || a.teamId.localeCompare(b.teamId)).map(publicTeamResult)
      : teamsData
    const visiblePlayers = !hideResults ? playersData : teamsData.some(team => team.isShowTotal)
      ? [] : playerPerf.filter(player => player.playerId === req.user.userId).map(publicPlayerResult)
    res.json({ success: true, data: {
      roundId: round?.id || null, roundIndex: round?.index ?? null, started, teams: visibleTeams, players: visiblePlayers,
      summary: { teamCount: teamsData.length, playerCount: playersData.length, topTeam: hideResults ? null : teamsData[0] || null, topPlayer: hideResults ? null : playersData[0] || null }
    } })
  } catch (e) {
    console.error('Get performance error:', e)
    res.status(500).json({ success: false, error: '获取公演结果失败', code: 'SERVER_ERROR' })
  }
})

// ====================== GET /api/performance/summary ======================

router.get('/summary', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (req.user.role !== 'admin' && !await legacyPerformanceVisible(round)) return res.json({ success: true, data: { teamCount: 0, playerCount: 0, topTeam: null, topPlayer: null, avgTeamScore: 0 } })
    const filter = buildRoundFilter(round)
    const [teamPerf, playerPerf] = await Promise.all([TeamPerformance.find(filter), PlayerPerformance.find(filter)])
    teamPerf.sort((a, b) => (a.rank || 999) - (b.rank || 999))
    playerPerf.sort((a, b) => (a.rank || 999) - (b.rank || 999))
    const avgTeamScore = teamPerf.length ? teamPerf.reduce((s, t) => s + (t.finalVotes || t.finalScore || 0), 0) / teamPerf.length : 0
    res.json({ success: true, data: { teamCount: teamPerf.length, playerCount: playerPerf.length, topTeam: teamPerf[0] || null, topPlayer: playerPerf[0] || null, avgTeamScore, roundId: round?.id || null, roundIndex: round?.index ?? null } })
  } catch (e) {
    res.status(500).json({ success: false, error: '获取统计失败', code: 'SERVER_ERROR' })
  }
})

// ====================== GET /api/performance/config ======================

router.get('/config', auth, async (req, res) => {
  try {
    const season = await getCurrentSeason()
    res.json({ success: true, data: { baseScore: season?.baseScore || 100, scoreMultiplier: season?.scoreMultiplier || 1, randomMin: season?.randomMin || 0, randomMax: season?.randomMax || 10, teamRankBonusBase: season?.teamRankBonusBase || 0, teamRankBonusMultiplier: season?.teamRankBonusMultiplier || 1, teamRandomMin: season?.teamRandomMin || -5, teamRandomMax: season?.teamRandomMax || 15 } })
  } catch (e) {
    res.status(500).json({ success: false, error: '获取配置失败', code: 'SERVER_ERROR' })
  }
})

// ====================== PUT /api/performance/config ======================

router.put('/config', auth, requireAdmin, async (req, res) => {
  try {
    let season = await getCurrentSeason()
    if (!season) { season = new Season({ id: generateId(), name: '乘风2027', currentStage: 'preparation', currentRound: 1, totalRounds: 3 }) }
    const fields = ['baseScore', 'scoreMultiplier', 'randomMin', 'randomMax', 'teamRankBonusBase', 'teamRankBonusMultiplier', 'teamRandomMin', 'teamRandomMax']
    for (const f of fields) { if (req.body[f] !== undefined) season[f] = req.body[f] }
    await season.save()
    res.json({ success: true, data: { ...season.toObject(), _id: undefined } })
  } catch (e) {
    res.status(500).json({ success: false, error: '更新配置失败', code: 'SERVER_ERROR' })
  }
})

// ====================== 评级工具函数 ======================

/** 根据分数返回评级和描述 */
function getStageRating(score) {
  if (score >= 85) return { stageRating: 'S', stageRatingText: '超级完美' }
  if (score >= 65) return { stageRating: 'A', stageRatingText: '完美' }
  if (score >= 45) return { stageRating: 'B', stageRatingText: '正常' }
  if (score >= 25) return { stageRating: 'C', stageRatingText: '翻车' }
  return { stageRating: 'D', stageRatingText: '超级翻车' }
}

// 3.5/3.6 评级加权（S/A/B/C/D，默认 S=1 A=0.9 B=0.8 C=0.7 D=0.6，管理员可改）
function ratingWeight(rating, seasonCfg, kind) {
  const w = seasonCfg && seasonCfg.ratingWeights
    ? (kind === 'personal' ? seasonCfg.ratingWeights.personal : seasonCfg.ratingWeights.team)
    : null
  const map = w || { S: 1, A: 0.9, B: 0.8, C: 0.7, D: 0.6 }
  return map[rating] ?? 1
}

/** 计算团队分和团队评级（带控制台日志） */
function calcTeamScore(memberScores, teamName) {
  if (memberScores.length === 0) return { teamScore: 0, teamRating: 'D', teamRatingText: '失误较多' }
  const teamScore = Math.round(memberScores.reduce((s, v) => s + v, 0) / memberScores.length)
  const { stageRating: teamRating, stageRatingText: teamRatingText } = getStageRating(teamScore)

  console.log('')
  console.log('╔══════════════════════════════════════════════╗')
  console.log(`║  团队得分计算 · ${teamName || '未知队伍'}`)
  console.log(`║  成员个人分: [${memberScores.join(', ')}]`)
  console.log(`║  团队平均分 = (${memberScores.join(' + ')}) / ${memberScores.length} = ${teamScore}`)
  console.log(`║  团队总分 = ${teamScore}`)
  console.log(`║  最终票数 = 1000 位大众评审 yes/no 模拟产生`)
  console.log(`║  评级: ${teamRating}(${teamRatingText})`)
  console.log('╚══════════════════════════════════════════════╝')

  return { teamScore, teamRating, teamRatingText }
}

/** 基于真实大众评审成员，模拟 1000 人对所有舞台的 yes/no 投票 */
async function simulateAudienceVotesForTeams(roundId, teamsData, globalMaxCharmPerf, tuning) {
  const totalAudience = SHOW_JUDGE_COUNT
  // 2. 生成 1000 位大众评审成员
  const members = []
  for (let i = 1; i <= totalAudience; i++) {
    const age = randomAge()
    const gender = randomGender()
    members.push({
      id: generateId(),
      roundId,
      seatNumber: i,
      name: randomChineseName(gender),
      gender,
      age,
      occupation: randomOccupation(age)
    })
  }
  const savedMembers = await AudienceMember.insertMany(members)

  // 3. 逐队逐人模拟 yes/no
  const results = []
  for (const team of teamsData) {
    const yesRate = approvalProbability(team, globalMaxCharmPerf, totalAudience, tuning)

    const teamVotes = []
    let finalVotes = 0
    for (const m of savedMembers) {
      const votedYes = Math.random() < yesRate
      if (votedYes) finalVotes++
      teamVotes.push({
        id: generateId(),
        roundId,
        audienceId: m.id,
        seatNumber: m.seatNumber,
        teamId: team.teamId,
        teamName: team.teamName,
        votedYes,
        createdAt: new Date().toISOString()
      })
    }
    await AudienceTeamVote.insertMany(teamVotes)
    results.push({ teamId: team.teamId, finalVotes, yesRate })
  }

  return results
}

function scoringError(code, message, status = 409) {
  return Object.assign(new Error(message), { status, code })
}

async function scoreLegacyPerformance(round, seasonCfg, { silent = false } = {}) {
  const teamRatingRules = round.teamRatingRules ?? seasonCfg?.teamRatingRules
  const roundIdFilter = buildRoundFilter(round)
  // 1. 队伍
  const teams = await RoundTeam.find(roundIdFilter)
  if (teams.length === 0) throw scoringError('NO_TEAMS', '该轮没有队伍，请先设置队伍', 400)

  // 2. 歌曲分配
  const teamSongs = await TeamSong.find(roundIdFilter)
  const allSongs = await Song.find({})
  const songMap = {}
  for (const s of allSongs) songMap[s.id] = s
  const teamSongMap = {}
  for (const ts of teamSongs) teamSongMap[ts.teamId] = ts

  // 3. 成员
  const members = await RoundTeamMember.find(roundIdFilter)
  const membersByTeam = {}
  for (const m of members) {
    if (!membersByTeam[m.teamId]) membersByTeam[m.teamId] = []
    membersByTeam[m.teamId].push(m)
  }

  // 4. 选手信息
  const users = await User.find({})
  const userMap = {}
  for (const u of users) userMap[u.id] = u

  // 5. 已生成的发挥值
  const performanceValues = await PerformanceValue.find(roundIdFilter)
  const perfValueMap = {}
  const ratingMap = {}
  for (const pv of performanceValues) {
    perfValueMap[pv.playerId] = pv.performanceValue
    if (pv.rating) ratingMap[pv.playerId] = { rating: pv.rating, roll: pv.ratingRoll, snapshot: pv.ratingSnapshot }
  }

  const perfState = await PerformanceRoundState.findOne(roundIdFilter)
  const mode = perfState?.generationMode || 'random'
  const missingSongs = teams.filter(team => !songMap[teamSongMap[team.id]?.songId])
  if (missingSongs.length) {
    throw scoringError('MISSING_TEAM_SONGS', `请为以下队伍分配歌曲：${missingSongs.map(team => team.name).join('、')}`)
  }
  const activeMembers = members.filter(member => userMap[member.playerId] && userMap[member.playerId].status !== 'eliminated')
  const activeTeams = new Set(activeMembers.map(member => member.teamId))
  const emptyTeams = teams.filter(team => !activeTeams.has(team.id))
  if (emptyTeams.length) {
    throw scoringError('MISSING_TEAM_PLAYERS', `以下队伍没有可结算的选手：${emptyTeams.map(team => team.name).join('、')}`)
  }
  const missingRatings = [...new Set(activeMembers.map(member => member.playerId))].filter(id => !ratingMap[id]?.rating)
  if (missingRatings.length) {
    const names = missingRatings.slice(0, 8).map(id => userMap[id].name).join('、')
    throw scoringError('MISSING_PLAYER_RATINGS',
      `还有 ${missingRatings.length} 位参演选手未完成个人评级：${names}${missingRatings.length > 8 ? '等' : ''}`)
  }
  const submittedScores = activeMembers.map(member => perfValueMap[member.playerId]).filter(hasPerformanceValue)
  const fallback = fallbackPerformanceRange(submittedScores, mode)

  const teamResults = []
  const allPlayerResults = []

  for (const team of teams) {
    const ts = teamSongMap[team.id]
    const song = ts ? songMap[ts.songId] : null

    const teamMembers = (membersByTeam[team.id] || []).filter(m => {
      const u = userMap[m.playerId]
      return u && u.status !== 'eliminated'
    })

    // 计算每位成员的个人分
    const memberResults = []
    const memberScores = []
    for (const m of teamMembers) {
      const u = userMap[m.playerId]
      const savedValue = perfValueMap[m.playerId]
      // Keep the fallback reproducible between a preview and the formal settlement.
      const perfValue = hasPerformanceValue(savedValue) ? savedValue : fallback.min +
        Math.floor(seededRandom([round.id, m.playerId, 'legacy-performance-fallback'])() * (fallback.max - fallback.min + 1))
      const { playerScore, stageRating, stageRatingText, attributeScore, difficultyFactor, performanceBonus, ratingFaces, ratingRoll, ratingMainAttr, ratingBaseMet, ratingSteps, ratingExcess, ratingDeficit, ratingDeficitSteps, ratingMainBase, ratingDifficulty, ratingRisk } =
        calcPlayerScore(u, song, perfValue, ratingMap[m.playerId], { silent })

      memberResults.push({
        playerId: u.id,
        playerName: u.name,
        teamId: team.id,
        teamName: team.name,
        performanceValue: perfValue,
        playerScore,
        stageRating,
        stageRatingText,
        attributeScore,
        difficultyFactor,
        performanceBonus,
        ratingFaces,
        ratingRoll,
        ratingMainAttr,
        ratingBaseMet,
        ratingSteps,
        ratingExcess,
        ratingDeficit,
        ratingDeficitSteps,
        ratingMainBase,
        ratingDifficulty,
        ratingRisk
      })
      memberScores.push(playerScore)
    }

    // 计算团队分（平均分，用于展示）+ 团队评级（3.4 规则判定）
    const teamScore = memberResults.length ? Math.round(memberScores.reduce((s, v) => s + v, 0) / memberScores.length) : 0
    const memberRatings = memberResults.map(m => m.stageRating)
    const ratingCtx = {
      memberRatings,
      teamScore,
      avgCharm: Math.round(memberResults.reduce((s, m) => s + (userMap[m.playerId]?.attributes?.charm || 0), 0) / Math.max(1, memberResults.length)),
      avgVocal: Math.round(memberResults.reduce((s, m) => s + (userMap[m.playerId]?.attributes?.vocal || 0), 0) / Math.max(1, memberResults.length)),
      avgDance: Math.round(memberResults.reduce((s, m) => s + (userMap[m.playerId]?.attributes?.dance || 0), 0) / Math.max(1, memberResults.length)),
      avgPerformance: Math.round(memberResults.reduce((s, m) => s + (m.performanceValue || 0), 0) / Math.max(1, memberResults.length))
    }
    const teamRatingResult = calcTeamRating(ratingCtx, teamRatingRules)

    // 团队平均魅力（用于最终票数加成）
    const teamCharm = Math.round(memberResults.reduce((s, m) => s + (userMap[m.playerId]?.attributes?.charm || 0), 0) / memberResults.length)

    // 舞台事件：3.7 取消不可见随机抽取，默认无事件（如需请在管理端显式配置）
    let eventVotes = 0
    let eventId = null
    let eventName = ''
    let eventDescription = ''

    // 歌曲权重
    const vw = song.vocalWeight || 3
    const dw = song.danceWeight || 3
    const cw = song.charmWeight || 3

    // 团队平均属性（teamCharm 已在上面算出，此处复用）
    const teamVocal = Math.round(memberResults.reduce((s, m) => s + (userMap[m.playerId]?.attributes?.vocal || 0), 0) / memberResults.length)
    const teamDance = Math.round(memberResults.reduce((s, m) => s + (userMap[m.playerId]?.attributes?.dance || 0), 0) / memberResults.length)

    // 归一化歌曲权重
    const totalW = vw + dw + cw
    const normVW = totalW > 0 ? +(vw / totalW).toFixed(2) : 0.34
    const normDW = totalW > 0 ? +(dw / totalW).toFixed(2) : 0.33
    const normCW = totalW > 0 ? +(cw / totalW).toFixed(2) : 0.33

    teamResults.push({
      teamId: team.id,
      teamName: team.name,
      songId: song.id,
      songName: song.name,
      memberCount: teamMembers.length,
      baseVotes: 0,
      attributeVotes: 0,
      performanceVotes: 0,
      compatibilityVotes: 0,
      eventVotes,
      finalVotes: 0,
      finalScore: 0, // 兼容旧字段
      audienceYesRate: 0,
      rank: 0,
      status: 'calculated',
      teamScore,
      ...teamRatingResult,
      songWeights: { vocal: normVW, dance: normDW, charm: normCW },
      teamAttributes: { vocal: teamVocal, dance: teamDance, charm: teamCharm },
      songVocalWeight: vw,
      songDanceWeight: dw,
      songCharmWeight: cw,
      memberPerformances: memberResults.map(mr => ({
        playerId: mr.playerId,
        playerName: mr.playerName,
        performanceValue: mr.performanceValue,
        playerScore: mr.playerScore,
        stageRating: mr.stageRating,
        stageRatingText: mr.stageRatingText,
        attributeScore: mr.attributeScore,
        difficultyFactor: mr.difficultyFactor,
        performanceBonus: mr.performanceBonus,
        ratingFaces: mr.ratingFaces || null,
        ratingRoll: mr.ratingRoll ?? null,
        ratingMainAttr: mr.ratingMainAttr || null,
        ratingBaseMet: mr.ratingBaseMet ?? null,
        ratingSteps: mr.ratingSteps ?? 0,
        ratingExcess: mr.ratingExcess ?? 0,
        ratingDeficit: mr.ratingDeficit ?? 0,
        ratingDeficitSteps: mr.ratingDeficitSteps ?? 0,
        ratingMainBase: mr.ratingMainBase ?? 0,
        ratingDifficulty: mr.ratingDifficulty ?? 0,
        ratingRisk: mr.ratingRisk ?? 0
      })),
      memberCount: teamMembers.length,
      eventId,
      eventName,
      eventDescription
    })

    // 队内排名
    memberResults.sort((a, b) => b.playerScore - a.playerScore)
    for (let i = 0; i < memberResults.length; i++) memberResults[i].rankInTeam = i + 1

    allPlayerResults.push(...memberResults)
  }

  // 用每种玩法的成绩方向计算排名。
  const lowerBetter = timeModes.includes(mode)
  const bonusCfg = (seasonCfg && seasonCfg.performanceBonus) || { p1: 0.2, p2: 0.1, p3: 0, p4: -0.1, p5: -0.2 }
  const ranked = allPlayerResults
    .map(r => ({ playerId: r.playerId, pv: r.performanceValue ?? 0 }))
    .sort((a, b) => lowerBetter ? a.pv - b.pv : b.pv - a.pv)
  const rankedTotal = ranked.length || 1
  const charmAfterPerf = {}
  ranked.forEach((r, i) => {
    const pct = i / rankedTotal
    let bonus = bonusCfg.p3 ?? 0
    if (pct < 0.2) bonus = bonusCfg.p1 ?? 0.2
    else if (pct < 0.4) bonus = bonusCfg.p2 ?? 0.1
    else if (pct < 0.6) bonus = bonusCfg.p3 ?? 0
    else if (pct < 0.8) bonus = bonusCfg.p4 ?? -0.1
    else bonus = bonusCfg.p5 ?? -0.2
    const charm = userMap[r.playerId]?.attributes?.charm || 0
    charmAfterPerf[r.playerId] = Math.max(0, charm * (1 + bonus))
  })
  const globalMaxCharmPerf = Math.max(1, ...Object.values(charmAfterPerf).map(v => Number(v) || 0))

  // 生成 1000 位大众评审成员，并逐队逐人模拟 yes/no 投票
  const teamsData = teamResults.map(tr => {
    const memberIds = (tr.memberPerformances || []).map(mp => mp.playerId)
    const vals = memberIds.map(id => charmAfterPerf[id] || 0)
    const avg = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0
    const max = vals.length ? Math.max(...vals) : 0
    return {
      teamId: tr.teamId,
      teamName: tr.teamName,
      teamRating: tr.teamRating,
      avgCharmPerf: avg,
      maxCharmPerf: max,
      teamWeight: ratingWeight(tr.teamRating, seasonCfg, 'team'),
      eventVotes: tr.eventVotes || 0
    }
  })
  return { teamResults, allPlayerResults, teamsData, globalMaxCharmPerf, perfState }
}

async function getVoteTuningPreview(round, season, format) {
  const settled = format
    ? settledShows(format).some(show => show.kind === 'team_show')
    : Boolean(await TeamPerformance.findOne(buildRoundFilter(round)))
  if (settled) return { reason: 'TEAM_SHOW_SETTLED', message: '本轮团秀已结算，试算已关闭。' }
  if (season?.currentRound !== round.index || season.currentStage !== 'performance') {
    return { reason: 'NOT_CURRENT_PERFORMANCE', message: '本轮进入公演阶段后，参演选手全部完成个人评级掷骰即可试算。' }
  }
  if (format) return previewTeamShowVotes(round, format)
  try {
    const { teamsData, globalMaxCharmPerf } = await scoreLegacyPerformance(round, season, { silent: true })
    return { teams: teamsData.map(team => ({ ...team, globalMaxCharmPerf })) }
  } catch (error) {
    if (error.status) return { reason: error.code, message: error.message }
    throw error
  }
}

async function voteTuningEndpoint(req, res) {
  try {
    const round = await resolveRound(req)
    if (!round) throw scoringError('NO_ROUND', '轮次不存在', 404)
    const saving = req.method === 'PUT'
    const { maxCharmShare, charmDivisor, boostPercent } = req.body ?? {}
    if (saving && (!Number.isInteger(maxCharmShare) || maxCharmShare < 0 || maxCharmShare > 100 ||
      !Number.isInteger(boostPercent) || boostPercent < 0 || boostPercent > 50)) {
      throw scoringError('INVALID_VOTE_TUNING', '最高魅力占比须为 0–100%，放大幅度须为 0–50%', 400)
    }
    if (saving && charmDivisor != null && (!Number.isFinite(charmDivisor) || charmDivisor < 1)) {
      throw scoringError('INVALID_VOTE_TUNING', '魅力除数须为大于或等于 1 的数值', 400)
    }

    return await withRoundMutation(round, async () => {
      const [season, format, savedState] = await Promise.all([
        Season.findOne({ id: round.seasonId }), findShowFormat(round), PerformanceRoundState.findOne(buildRoundFilter(round))
      ])
      const preview = await getVoteTuningPreview(round, season, format)
      if (preview.reason) {
        if (saving) throw scoringError('VOTE_TUNING_UNAVAILABLE', preview.message)
        return res.set('Cache-Control', 'no-store').json({ success: true, data: preview })
      }

      const savedTuning = { ...DEFAULT_VOTE_TUNING, ...savedState?.teamVoteTuning }
      const tuning = saving
        ? { maxCharmShare, charmDivisor: charmDivisor === undefined ? savedTuning.charmDivisor : charmDivisor, boostPercent }
        : savedTuning
      if (saving) {
        const state = savedState ?? new PerformanceRoundState({ id: generateId(), roundId: round.id, roundIndex: round.index })
        state.teamVoteTuning = tuning
        await state.save()
      }
      return res.set('Cache-Control', 'no-store').json({
        success: true, data: { tuning, teams: preview.teams, totalAudience: SHOW_JUDGE_COUNT }
      })
    })
  } catch (error) {
    if (!error.status) console.error('Vote tuning error:', error)
    return res.status(error.status ?? 500).json({
      success: false, error: error.status ? error.message : '读取或保存得票率试算失败', code: error.code
    })
  }
}

router.get('/vote-tuning', auth, requireAdmin, voteTuningEndpoint)
router.put('/vote-tuning', auth, requireAdmin, voteTuningEndpoint)

// ====================== POST /api/performance/calculate - 公演结算（新评级体系） ======================

router.post('/calculate', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRound(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次（请传 roundId 或 roundIndex）', code: 'NO_ROUND' })

    // dbRoundId 用于存储到 TeamPerformance/PlayerPerformance（Round 的真实 id）
    const dbRoundId = round.id
    return await withRoundMutation(round, async () => {
      if (await findShowFormat(round)) return showFormatActive(res)
      const seasonCfg = await getCurrentSeason(req.gameId) || await getCurrentSeason()
      const roundIdFilter = { roundId: { $in: roundIds(round) } }
      if (await resultsReleased(round) || await AudienceVoteSession.findOne({ ...roundIdFilter, reveal: { $exists: true } })) {
        return res.status(409).json({ success: false, error: '喜爱度已开始揭晓，请先重置本轮公演', code: 'AUDIENCE_LOCKED' })
      }
      const { teamResults, allPlayerResults, teamsData, globalMaxCharmPerf, perfState } =
        await scoreLegacyPerformance(round, seasonCfg)
      const tuning = perfState?.teamVoteTuning ?? DEFAULT_VOTE_TUNING
      const { savedTeams, savedPlayers, audienceVoteResult } =
        await replaceRoundData(round, settlementCollections, async filter => {
          await TeamPerformance.deleteMany(filter)
          await PlayerPerformance.deleteMany(filter)
          await clearAudienceVote(roundIds(round), true)
          const audienceVoteResults = await simulateAudienceVotesForTeams(dbRoundId, teamsData, globalMaxCharmPerf, tuning)
          const resultMap = {}
          for (const r of audienceVoteResults) resultMap[r.teamId] = r
          for (const tr of teamResults) {
            const r = resultMap[tr.teamId]
            const td = teamsData.find(t => t.teamId === tr.teamId)
            if (r) {
              tr.finalVotes = r.finalVotes
              tr.finalScore = r.finalVotes
              tr.attributeVotes = r.finalVotes
              tr.audienceYesRate = r.yesRate
            }
            if (td) {
              tr.avgCharmPerf = td.avgCharmPerf
              tr.maxCharmPerf = td.maxCharmPerf
              tr.teamRatingWeight = td.teamWeight
              tr.globalMaxCharmPerf = globalMaxCharmPerf
            }
          }

          // 名次（rank）按公演票数计算，用于最终排名；但数组顺序按队伍序号（teamId 尾号 team-1/team-2/...）排列，
          // 保证队伍总览不提前暴露按分数高低的排名，保留悬念。
          const rankedByVotes = [...teamResults].sort((a, b) => b.finalVotes - a.finalVotes)
          for (let i = 0; i < rankedByVotes.length; i++) rankedByVotes[i].rank = i + 1
          for (const tr of teamResults) {
            const found = rankedByVotes.find(x => x.teamId === tr.teamId)
            if (found) tr.rank = found.rank
          }
          const teamSeqNum = (teamId) => {
            const m = String(teamId || '').match(/-team-(\d+)$/)
            return m ? parseInt(m[1]) : 99999
          }
          teamResults.sort((a, b) => teamSeqNum(a.teamId) - teamSeqNum(b.teamId))

          // 全场选手排名（按 playerScore）
          allPlayerResults.sort((a, b) => b.playerScore - a.playerScore)
          for (let i = 0; i < allPlayerResults.length; i++) allPlayerResults[i].rank = i + 1

          // ===== 9. 保存 =====
          const savedTeams = []
          for (const tr of teamResults) {
            const tp = new TeamPerformance({
              id: generateId(),
              roundId: dbRoundId,
              roundIndex: round.index,
              teamId: tr.teamId,
              songId: tr.songId,
              teamName: tr.teamName,
              songName: tr.songName,
              baseVotes: tr.baseVotes,
              attributeVotes: tr.attributeVotes || 0,
              performanceVotes: tr.performanceVotes || 0,
              compatibilityVotes: tr.compatibilityVotes || 0,
              teamScore: tr.teamScore,
              teamRating: tr.teamRating,
              teamRatingText: tr.teamRatingText,
              teamRatingRuleIndex: tr.teamRatingRuleIndex,
              teamRatingRule: tr.teamRatingRule,
              finalVotes: tr.finalVotes,
              finalScore: tr.finalVotes,
              audienceYesRate: tr.audienceYesRate,
              avgCharmPerf: tr.avgCharmPerf,
              maxCharmPerf: tr.maxCharmPerf,
              teamRatingWeight: tr.teamRatingWeight,
              globalMaxCharmPerf: tr.globalMaxCharmPerf,
              ...tuning,
              eventVotes: tr.eventVotes,
              songVocalWeight: tr.songVocalWeight,
              songDanceWeight: tr.songDanceWeight,
              songCharmWeight: tr.songCharmWeight,
              avgVocal: tr.teamAttributes?.vocal || 0,
              avgDance: tr.teamAttributes?.dance || 0,
              avgCharm: tr.teamAttributes?.charm || 0,
              memberPerformances: tr.memberPerformances,
              rank: tr.rank,
              createdAt: new Date().toISOString()
        })
        await tp.save()
        savedTeams.push(tp)
      }

      const savedPlayers = []
      for (const pr of allPlayerResults) {
        const pp = new PlayerPerformance({
          id: generateId(),
          roundId: dbRoundId,
          roundIndex: round.index,
          playerId: pr.playerId,
          teamId: pr.teamId,
          playerName: pr.playerName,
          teamName: pr.teamName,
          performanceValue: pr.performanceValue,
          playerScore: pr.playerScore,
          stageRating: pr.stageRating,
          stageRatingText: pr.stageRatingText,
          rankInTeam: pr.rankInTeam,
          rank: pr.rank,
          createdAt: new Date().toISOString()
        })
        await pp.save()
        savedPlayers.push(pp)
      }

      const audienceVoteResult = await generateAudienceVoteForRound(round, { lockHeld: true })
      const state = perfState || new PerformanceRoundState({ id: generateId(), roundId: dbRoundId, roundIndex: round.index })
      state.started = true
      state.revealedTeamIds = []
      state.matrixVisibility = []
      await state.save()
      return { savedTeams, savedPlayers, audienceVoteResult }
        })

      try {
        await logAction(req.user.userId, req.user.name, req.user.role, ACTION_TYPES.PERFORMANCE_CALC || 'PERFORMANCE_CALC',
          'performance', round.id, `第 ${round.index} 轮公演结算完成：${savedTeams.length} 团 / ${savedPlayers.length} 位选手`)
      } catch (error) { console.warn('Unable to log performance settlement:', error) }

      // 构造返回数据（对齐文档格式）
      const teamResultsData = savedTeams.map(t => {
        const o = t.toObject()
        delete o._id
        // 关联该队伍的选手数据
        const teamPlayerResults = savedPlayers
          .filter(p => p.teamId === o.teamId)
          .sort((a, b) => (a.rankInTeam || 999) - (b.rankInTeam || 999))

        // contribution = 选手个人分占全队总分比例
        const totalTeamScore = teamPlayerResults.reduce((s, p) => s + (p.playerScore || 0), 0) || 1

        return {
          roundId: o.roundId,
          teamId: o.teamId,
          teamName: o.teamName,
          songId: o.songId,
          songName: o.songName,
          memberCount: teamPlayerResults.length,
          baseVotes: o.baseVotes || 500,
          attributeVotes: o.attributeVotes || (o.teamScore || 0) * 3,
          performanceVotes: o.performanceVotes || 0,
          compatibilityVotes: o.compatibilityVotes || 0,
          eventVotes: o.teamBonus || 0,
          finalVotes: o.finalVotes || 0,
          rank: o.rank || 0,
          status: 'calculated',
          teamScore: o.teamScore || 0,
          teamRating: o.teamRating || '',
          teamRatingText: o.teamRatingText || '',
          teamRatingRuleIndex: o.teamRatingRuleIndex,
          teamRatingRule: o.teamRatingRule,
          avgCharmPerf: o.avgCharmPerf ?? 0,
          maxCharmPerf: o.maxCharmPerf ?? 0,
          teamRatingWeight: o.teamRatingWeight ?? 1,
          globalMaxCharmPerf: o.globalMaxCharmPerf ?? 0,
          maxCharmShare: o.maxCharmShare,
          charmDivisor: o.charmDivisor,
          boostPercent: o.boostPercent,
          audienceYesRate: o.audienceYesRate ?? 0,
          songWeights: o.songWeights || { vocal: 0.34, dance: 0.33, charm: 0.33 },
          teamAttributes: o.teamAttributes || { vocal: 0, dance: 0, charm: 0 },
          playerPerformances: ((o.memberPerformances && o.memberPerformances.length)
            ? [...o.memberPerformances].sort((a, b) => (b.playerScore || 0) - (a.playerScore || 0))
            : teamPlayerResults
          ).map((p, idx) => ({
            roundId: o.roundId,
            playerId: p.playerId,
            playerName: p.playerName,
            teamId: o.teamId,
            teamName: o.teamName,
            performanceValue: p.performanceValue || 0,
            playerScore: p.playerScore || 0,
            stageRating: p.stageRating || '',
            stageRatingText: p.stageRatingText || '',
            contribution: p.playerScore ? Math.round((p.playerScore / totalTeamScore) * 100) : 0,
            rankInTeam: p.rankInTeam || (idx + 1),
            attributeScore: p.attributeScore || 0,
            difficultyFactor: p.difficultyFactor || 0,
            performanceBonus: p.performanceBonus ?? 0,
            ratingFaces: p.ratingFaces || null,
            ratingRoll: p.ratingRoll ?? null,
            ratingMainAttr: p.ratingMainAttr || null,
            ratingBaseMet: p.ratingBaseMet ?? null,
            ratingSteps: p.ratingSteps ?? 0,
            ratingExcess: p.ratingExcess ?? 0,
            ratingDeficit: p.ratingDeficit ?? 0,
            ratingDeficitSteps: p.ratingDeficitSteps ?? 0,
            ratingMainBase: p.ratingMainBase ?? 0,
            ratingDifficulty: p.ratingDifficulty ?? 0,
            ratingRisk: p.ratingRisk ?? 0
          }))
        }
      })

      res.json({
        success: true,
        message: '公演结算完成（新评级体系）',
        data: {
          roundId: round.id,
          roundIndex: round.index,
          teams: savedTeams.map(t => { const o = t.toObject(); delete o._id; return o }),
          players: savedPlayers.map(p => { const o = p.toObject(); delete o._id; return o }),
          teamResults: teamResultsData,
          teamCount: savedTeams.length,
          playerCount: savedPlayers.length,
          audienceVote: audienceVoteResult ? {
            totalAudience: audienceVoteResult.totalAudience,
            totalVotes: audienceVoteResult.totalVotes,
            rankings: audienceVoteResult.rankings
          } : null
        }
      })
    })
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, error: e.message, code: e.code })
    console.error('Calculate performance error:', e)
    res.status(500).json({ success: false, error: '公演结算失败', code: 'SERVER_ERROR' })
  }
})

// ====================== GET /api/performance/result - 管理员端详细结果 ======================

router.get('/result', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    const filter = buildRoundFilter(round)
    const [teamPerf, playerPerf] = await Promise.all([
      TeamPerformance.find(filter),
      PlayerPerformance.find(filter)
    ])

    if (teamPerf.length === 0) {
      return res.json({ success: true, teamResults: [], playerResults: [] })
    }

    if (req.user.role !== 'admin' && !await legacyPerformanceVisible(round)) {
      const labels = [...teamPerf].sort((a, b) => a.teamId.localeCompare(b.teamId, 'en', { numeric: true }))
      const myPerformance = teamPerf.some(team => team.isShowTotal)
        ? [] : playerPerf.filter(player => player.playerId === req.user.userId)
      return res.json({
        success: true,
        teamResults: labels.map(publicTeamResult),
        playerResults: myPerformance.map(publicPlayerResult)
      })
    }

    teamPerf.sort((a, b) => (a.rank || 999) - (b.rank || 999))
    playerPerf.sort((a, b) => (a.rank || 999) - (b.rank || 999))

    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u

    const season = await getCurrentSeason()

    // 兼容旧结算数据：若团队战绩缺少得票率分量，则即时补算
    const needBackfill = teamPerf.some(tp => tp.avgCharmPerf == null || tp.teamRatingWeight == null)
    let backfillGlobalMaxCharmPerf = 0
    const charmPerfMap = {}
    if (needBackfill) {
      const [pvs, perfState] = await Promise.all([
        PerformanceValue.find({ roundId: teamPerf[0].roundId }),
        PerformanceRoundState.findOne({ roundId: teamPerf[0].roundId })
      ])
      const lower = ['reflex', 'memory', 'bomb', 'spot_diff', 'math'].includes(perfState && perfState.generationMode)
      const list = pvs.filter(v => hasPerformanceValue(v.performanceValue)).map(v => ({ playerId: v.playerId, pv: Number(v.performanceValue) }))
      list.sort((a, b) => lower ? a.pv - b.pv : b.pv - a.pv)
      const total = list.length || 1
      const cfg = (season && season.performanceBonus) || { p1: 0.2, p2: 0.1, p3: 0, p4: -0.1, p5: -0.2 }
      list.forEach((x, i) => {
        const pct = i / total
        let b = cfg.p3 ?? 0
        if (pct < 0.2) b = cfg.p1 ?? 0.2
        else if (pct < 0.4) b = cfg.p2 ?? 0.1
        else if (pct < 0.6) b = cfg.p3 ?? 0
        else if (pct < 0.8) b = cfg.p4 ?? -0.1
        else b = cfg.p5 ?? -0.2
        const charm = userMap[x.playerId]?.attributes?.charm || 0
        charmPerfMap[x.playerId] = Math.max(0, charm * (1 + b))
      })
      backfillGlobalMaxCharmPerf = Math.max(1, ...Object.values(charmPerfMap).map(Number))
    }

    // 读时补算评级明细（兼容旧数据）：从歌曲 + 选手属性重算骰面构成
    const songIds = [...new Set(teamPerf.map(t => t.songId).filter(Boolean))]
    const songs = songIds.length ? await Song.find({ id: { $in: songIds } }) : []
    const songMap = {}
    for (const s of songs) songMap[s.id] = s

    // 队伍详细数据
    const teamsData = teamPerf.map(tp => {
      const o = tp.toObject()
      delete o._id
      const teamPlayers = playerPerf.filter(p => p.teamId === tp.teamId).sort((a, b) => (a.rankInTeam || 999) - (b.rankInTeam || 999))
      const memberVals = (o.memberPerformances || []).map(m => charmPerfMap[m.playerId] || 0)
      const song = songMap[o.songId] || null
      const memberPerformances = (o.memberPerformances || []).map(m => {
        const u = userMap[m.playerId]
        if (m.ratingFaces || !u || !song) return m
        const f = computeRatingFaces(u, song)
        return {
          ...m,
          ratingMainAttr: f.mainAttr,
          ratingDifficulty: f.difficulty,
          ratingRisk: f.risk,
          ratingMainBase: f.mainBase,
          ratingBaseMet: f.baseMet,
          ratingSteps: f.steps,
          ratingExcess: f.excess,
          ratingDeficit: f.deficit,
          ratingDeficitSteps: f.deficitSteps,
          ratingFaces: f.faces
        }
      })
      return {
        ...o,
        memberPerformances,
        avgCharmPerf: o.avgCharmPerf != null ? o.avgCharmPerf : (memberVals.length ? memberVals.reduce((s, v) => s + v, 0) / memberVals.length : 0),
        maxCharmPerf: o.maxCharmPerf != null ? o.maxCharmPerf : (memberVals.length ? Math.max(...memberVals) : 0),
        globalMaxCharmPerf: o.globalMaxCharmPerf != null ? o.globalMaxCharmPerf : backfillGlobalMaxCharmPerf,
        teamRatingWeight: o.teamRatingWeight != null ? o.teamRatingWeight : ratingWeight(o.teamRating, season, 'team'),
        players: teamPlayers.map(p => {
          const po = p.toObject()
          delete po._id
          po.avatar = userMap[p.playerId]?.avatar || null
          return po
        })
      }
    })

    // 留悬念：结果展示顺序按队伍序号（teamId 尾号 team-1/team-2/...，即队伍设立/队长选举顺序）排列，
    // 而不是按得票/名次高低，避免提前暴露排名。名次字段（rank）保持不变供最终排名使用。
    const teamSeq = (teamId) => {
      const m = String(teamId || '').match(/-team-(\d+)$/)
      return m ? parseInt(m[1]) : 99999
    }
    teamsData.sort((a, b) => teamSeq(a.teamId) - teamSeq(b.teamId))

    // 安全/危险队伍（直接用 resolveRoundFromQuery 返回的 round，避免重新查询）
    const dangerRatio = round?.dangerLineRatio ?? 0.2
    const dangerCount = Math.max(0, Math.ceil(teamsData.length * dangerRatio))
    const safeTeams = teamsData.slice(0, teamsData.length - dangerCount).map(t => ({ teamId: t.teamId, teamName: t.teamName, rank: t.rank }))
    const dangerTeams = teamsData.slice(teamsData.length - dangerCount).map(t => ({ teamId: t.teamId, teamName: t.teamName, rank: t.rank }))

    res.json({
      success: true,
      teamResults: teamsData,
      playerResults: playerPerf.map(p => {
        const po = p.toObject()
        delete po._id
        return po
      })
    })
  } catch (e) {
    console.error('Get result error:', e)
    res.status(500).json({ success: false, error: '获取结果失败', code: 'SERVER_ERROR' })
  }
})

// ====================== GET /api/performance/my-result - 选手端我的结果 ======================

router.get('/my-result', auth, async (req, res) => {
  try {
    const playerId = req.user.userId
    const round = await resolveRoundFromQuery(req)
    if (req.user.role !== 'admin' && !await legacyPerformanceVisible(round)) return res.json({ success: true, data: { settled: false } })
    const filter = buildRoundFilter(round)
    const [teamPerf, playerPerf] = await Promise.all([
      TeamPerformance.find(filter),
      PlayerPerformance.find(filter)
    ])

    if (teamPerf.length === 0) {
      return res.json({ success: true, data: { settled: false } })
    }

    teamPerf.sort((a, b) => (a.rank || 999) - (b.rank || 999))
    playerPerf.sort((a, b) => (a.rank || 999) - (b.rank || 999))

    const myPerf = playerPerf.find(p => p.playerId === playerId)
    if (!myPerf) {
      return res.json({ success: true, data: { settled: true, participated: false, message: '您未参与本轮公演' } })
    }

    const myTeam = teamPerf.find(t => t.teamId === myPerf.teamId)
    const teamPlayers = playerPerf.filter(p => p.teamId === myPerf.teamId).sort((a, b) => (a.rankInTeam || 999) - (b.rankInTeam || 999))

    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u

    // 安全/危险（直接用 resolveRoundFromQuery 返回的 round）
    const season = await getCurrentSeason()
    const dangerRatio = round?.dangerLineRatio ?? 0.2
    const dangerCount = Math.max(0, Math.ceil(teamPerf.length * dangerRatio))
    const safeTeamIds = new Set(teamPerf.slice(0, teamPerf.length - dangerCount).map(t => t.teamId))
    const isSafe = safeTeamIds.has(myPerf.teamId)

    // 舞台评价文案
    const perfValue = myPerf.performanceValue || 0
    let perfLabel = '稳定发挥'
    if (perfValue >= 15) perfLabel = '超常发挥'
    else if (perfValue >= 8) perfLabel = '优秀发挥'
    else if (perfValue < -5) perfLabel = '发挥失常'
    else if (perfValue < 0) perfLabel = '略有失误'

    res.json({
      success: true,
      data: {
        settled: true,
        participated: true,
        myTeam: myTeam ? {
          teamId: myTeam.teamId, teamName: myTeam.teamName,
          songName: myTeam.songName, finalVotes: myTeam.finalVotes,
          rank: myTeam.rank,
          songVocalWeight: myTeam.songVocalWeight, songDanceWeight: myTeam.songDanceWeight, songCharmWeight: myTeam.songCharmWeight,
          baseVotes: myTeam.baseVotes, attributeVotes: myTeam.attributeVotes,
          performanceVotes: myTeam.performanceVotes, compatibilityVotes: myTeam.compatibilityVotes,
          eventVotes: myTeam.eventVotes,
          eventName: myTeam.eventName, eventDescription: myTeam.eventDescription
        } : null,
        myPerformance: {
          performanceValue: perfValue,
          performanceLabel: perfLabel,
          contribution: myPerf.contribution,
          rankInTeam: myPerf.rankInTeam,
          rank: myPerf.rank
        },
        teamContributions: teamPlayers.map(p => ({
          playerId: p.playerId, playerName: p.playerName,
          avatar: userMap[p.playerId]?.avatar || null,
          performanceValue: p.performanceValue,
          contribution: p.contribution,
          rankInTeam: p.rankInTeam,
          isMe: p.playerId === playerId
        })),
        fullRanking: teamPerf.map(t => ({
          teamId: t.teamId, teamName: t.teamName,
          finalVotes: t.finalVotes, rank: t.rank
        })),
        safetyStatus: isSafe ? 'safe' : 'danger',
        safetyMessage: isSafe ? '安全' : '危险'
      }
    })
  } catch (e) {
    console.error('Get my-result error:', e)
    res.status(500).json({ success: false, error: '获取我的结果失败', code: 'SERVER_ERROR' })
  }
})

// ====================== GET /api/performance/teams ======================

router.get('/teams', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (req.user.role !== 'admin' && !await legacyPerformanceVisible(round)) return res.json({ success: true, data: [] })
    const filter = buildRoundFilter(round)
    const results = await TeamPerformance.find(filter)
    results.sort((a, b) => (a.rank || 999) - (b.rank || 999))
    res.json({ success: true, data: results.map(r => { const o = r.toObject(); delete o._id; return o }) })
  } catch (e) {
    res.status(500).json({ success: false, error: '获取团队公演结果失败', code: 'SERVER_ERROR' })
  }
})

// ====================== GET /api/performance/players ======================

router.get('/players', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (req.user.role !== 'admin' && !await legacyPerformanceVisible(round)) return res.json({ success: true, data: [] })
    const filter = buildRoundFilter(round)
    const results = await PlayerPerformance.find(filter)
    results.sort((a, b) => (a.rank || 999) - (b.rank || 999))
    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u
    const data = results.map(r => { const o = r.toObject(); delete o._id; o.playerName = o.playerName || userMap[r.playerId]?.name || null; return o })
    res.json({ success: true, data })
  } catch (e) {
    res.status(500).json({ success: false, error: '获取选手公演结果失败', code: 'SERVER_ERROR' })
  }
})

// ====================== 大众评审喜爱度投票接口 ======================

const AudienceVoteSession = require('../models/AudienceVoteSession')
const AudienceVote = require('../models/AudienceVote')

// POST /api/performance/generate-audience-vote
router.post('/generate-audience-vote', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRound(req)
    if (!round) return res.status(400).json({ success: false, message: '未找到轮次（请传 roundId）' })

    const result = await generateAudienceVoteForRound(round)
    res.json({ success: true, data: result })
  } catch (e) {
    console.error('Generate audience vote error:', e)
    res.status(500).json({ success: false, message: e.message || '生成大众评审投票失败' })
  }
})

// GET /api/performance/audience-ranking
router.get('/audience-ranking', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (req.user.role !== 'admin' && !await resultsReleased(round)) return res.json({ success: true, data: { rankings: [], weightRanking: [] } })
    if (!round) return res.status(400).json({ success: false, message: '请传 roundId 参数' })

    const [votes, playerPerfs, users] = await Promise.all([
      AudienceVote.find({ roundId: round.id }),
      PlayerPerformance.find({ roundId: round.id }),
      User.find({})
    ])
    const userMap = {}
    for (const u of users) userMap[u.id] = u

    const voteCounts = {}
    for (const v of votes) {
      voteCounts[v.playerId] = (voteCounts[v.playerId] || 0) + 1
    }

    const rankings = playerPerfs
      .map(p => ({
        playerId: p.playerId,
        playerName: p.playerName || (userMap[p.playerId]?.name) || p.playerId,
        votes: voteCounts[p.playerId] || 0,
        popularityWeight: p.popularityWeight || 0,
        audienceAffinity: p.audienceAffinity || 0
      }))
      .sort((a, b) => b.votes - a.votes)
    rankings.forEach((r, i) => { r.rank = i + 1 })

    // 权重排名
    const weightRanking = [...rankings].sort((a, b) => b.popularityWeight - a.popularityWeight)

    res.json({
      success: true,
      data: { rankings, weightRanking }
    })
  } catch (e) {
    console.error('Get audience ranking error:', e)
    res.status(500).json({ success: false, message: '获取喜爱度排名失败' })
  }
})

// GET /api/performance/audience-seats
router.get('/audience-seats', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (req.user.role !== 'admin' && !await resultsReleased(round)) return res.json({ success: true, data: [] })
    if (!round) return res.status(400).json({ success: false, message: '请传 roundId 参数' })

    const members = await AudienceMember.find({ roundId: round.id })
    members.sort((a, b) => (a.seatNumber || 0) - (b.seatNumber || 0))
    res.json({ success: true, data: members })
  } catch (e) {
    console.error('Get audience seats error:', e)
    res.status(500).json({ success: false, message: '获取评审席位失败' })
  }
})

// GET /api/performance/audience-vote-detail
router.get('/audience-vote-detail', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (req.user.role !== 'admin' && !await resultsReleased(round)) return res.json({ success: true, data: [] })
    if (!round) return res.status(400).json({ success: false, message: '请传 roundId 参数' })

    const { seatNumber } = req.query
    const filter = { roundId: round.id }
    if (seatNumber) filter.seatNumber = parseInt(seatNumber)

    const votes = await AudienceVote.find(filter)
    votes.sort((a, b) => (a.voteOrder || 0) - (b.voteOrder || 0))

    const users = await User.find({})
    const userMap = {}
    for (const u of users) userMap[u.id] = u

    const detail = votes.map(v => ({
      voteOrder: v.voteOrder,
      playerId: v.playerId,
      playerName: userMap[v.playerId]?.name || v.playerId,
      seatNumber: v.seatNumber
    }))

    res.json({ success: true, data: detail })
  } catch (e) {
    console.error('Get audience vote detail error:', e)
    res.status(500).json({ success: false, message: '获取投票详情失败' })
  }
})

// ====================== 接口 8: POST /api/performance/safe-teams - 标记安全团 ======================

const eliminationService = require('../services/eliminationService')

router.post('/safe-teams', auth, requireAdmin, async (req, res) => {
  try {
    const { round, teamIds } = req.body
    if (!Array.isArray(teamIds) || teamIds.length === 0) {
      return res.status(400).json({ success: false, error: '请选择要标记的队伍', code: 'MISSING_PARAM' })
    }
    if (typeof round !== 'number' || round < 1) {
      return res.status(400).json({ success: false, error: '无效的轮次参数', code: 'INVALID_PARAM' })
    }

    const result = await eliminationService.markSafeTeams(round, teamIds)

    try {
      await logAction(req.user.userId, req.user.name, req.user.role,
        ACTION_TYPES.ELIMINATION || 'ELIMINATION',
        'safeTeam', `round-${round}`,
        `第 ${round} 轮标记 ${teamIds.length} 个安全团`)
    } catch (logErr) { console.warn(logErr) }

    res.json({ success: true, data: result })
  } catch (e) {
    console.error('Mark safe teams error:', e)
    res.status(500).json({ success: false, error: e.message || '标记安全团失败', code: 'SERVER_ERROR' })
  }
})

// ====================== 接口 9: GET /api/performance/safe-teams - 获取安全团列表 ======================

router.get('/safe-teams', auth, async (req, res) => {
  try {
    const roundIndex = req.query.round !== undefined ? parseInt(req.query.round) : undefined
    const result = await eliminationService.getSafeTeams(roundIndex)
    res.json({ success: true, data: result })
  } catch (e) {
    console.error('Get safe teams error:', e)
    res.status(500).json({ success: false, error: '获取安全团列表失败', code: 'SERVER_ERROR' })
  }
})

// ====================== 公演结算流程接口 ======================

// ===== POST /api/performance/start - 管理员开启本轮公演（放权给选手端）=====
router.post('/start', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRound(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次（请传 roundId 或 roundIndex）', code: 'NO_ROUND' })

    const { generationMode } = req.body
    const mode = SHOW_GAME_MODES.includes(generationMode) ? generationMode : 'random'

    const season = await getCurrentSeason()
    if (season) {
      await lockShowRulesForStage(season.id, round.index, 'performance')
      season.currentStage = 'performance'
      season.updatedAt = new Date().toISOString()
      await season.save()
    }

    await withRoundMutation(round, async () => {
      const state = await PerformanceRoundState.findOne(buildRoundFilter(round))
        || new PerformanceRoundState({ id: generateId(), roundId: round.id, roundIndex: round.index })
      const hasScores = await PerformanceValue.findOne({ ...buildRoundFilter(round), performanceValue: { $ne: null } })
      if (!hasScores) state.generationMode = mode
      state.started = true
      await state.save()
    })

    await logAction(req.user.userId, req.user.name || 'admin', 'admin', 'PERFORMANCE_START', 'round', round.id, `开启第 ${round.index} 轮公演`)

    // 发挥值已在并发阶段抽取，公演开启时不再清空（保留选手已抽取的值）

    res.json({ success: true, message: '公演已开启，选手端可开始生成发挥值', roundId: round.id, roundIndex: round.index, generationMode: mode })
  } catch (e) {
    console.error('Start performance error:', e)
    res.status(500).json({ success: false, error: '开启公演失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/performance/generation-mode - 设置本轮发挥值生成方式 =====
router.post('/generation-mode', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRound(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    const { generationMode } = req.body
    if (!SHOW_GAME_MODES.includes(generationMode)) {
      return res.status(400).json({ success: false, error: '生成方式只能是 random/pointer/speed/strategy/reflex', code: 'INVALID_MODE' })
    }

    return await withRoundMutation(round, async () => {
      const filter = buildRoundFilter(round)
      const state = await PerformanceRoundState.findOne(filter)
        || new PerformanceRoundState({ id: generateId(), roundId: round.id, roundIndex: round.index })
      if (state.generationMode !== generationMode && await PerformanceValue.findOne({ ...filter, performanceValue: { $ne: null } })) {
        return res.status(409).json({ success: false, error: '本轮已有发挥值，请先撤回成绩再切换玩法', code: 'SCORES_ALREADY_SUBMITTED' })
      }
      state.generationMode = generationMode
      await state.save()
      return res.json({ success: true, data: { roundId: round.id, roundIndex: round.index, generationMode } })
    })
  } catch (error) {
    console.error('Set generation mode error:', error)
    res.status(500).json({ success: false, error: '设置生成方式失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/performance/player-generate - 选手端生成随机发挥值 =====
router.post('/player-generate', auth, async (req, res) => {
  try {
    const round = await resolveRound(req)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const playerId = req.user.userId
    return await withRoundMutation(round, async () => {
      const filter = buildRoundFilter(round)
      const [player, state, member, existing, settled, season] = await Promise.all([
        User.findOne({ id: playerId }), PerformanceRoundState.findOne(filter),
        RoundTeamMember.findOne({ ...filter, playerId }), PerformanceValue.findOne({ ...filter, playerId }),
        TeamPerformance.findOne(filter), getCurrentSeason(req.gameId)
      ])
      if (!player || player.role === 'admin' || player.status === 'eliminated' || (round.gameId && player.gameId && player.gameId !== round.gameId)) {
        return res.status(403).json({ success: false, error: '只有本场活跃选手可以抽取发挥值', code: 'NOT_ACTIVE' })
      }
      if (!(round.performanceReleased || state?.started) || (season && season.currentRound !== round.index) || settled) {
        return res.status(409).json({ success: false, error: '本轮未开放抽取或已结算', code: 'NOT_AVAILABLE' })
      }
      if (hasPerformanceValue(existing?.performanceValue)) {
        return res.status(409).json({ success: false, error: '您已生成过发挥值，不可重复', code: 'ALREADY_GENERATED', data: { performanceValue: existing.performanceValue } })
      }
      if (BALLOON_GAME_RULES.has(state?.generationMode)) {
        return res.status(409).json({ success: false, error: '请完成扎气球挑战后提交成绩', code: 'PLAY_REQUIRED' })
      }
      const value = randomInt(0, 100)
      if (existing) {
        existing.performanceValue = value
        existing.generatedAt = new Date().toISOString()
        await existing.save()
      } else {
        await createPerformanceValue({ roundId: round.id, roundIndex: round.index, playerId, teamId: member?.teamId ?? null, value })
      }
      return res.json({ success: true, data: { playerId, teamId: member?.teamId ?? null, performanceValue: value, performanceText: getPerformanceText(value) } })
    })
  } catch (error) {
    console.error('Player generate error:', error)
    res.status(500).json({ success: false, error: '生成发挥值失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/performance/admin-generate - 管理员代选手生成发挥值 =====
router.post('/admin-generate', auth, requireAdmin, async (req, res) => {
  try {
    const { roundId, playerId, performanceValue: manualValue } = req.body
    if (!roundId || !playerId) return res.status(400).json({ success: false, error: 'roundId 和 playerId 必填', code: 'INVALID_PARAMS' })

    const round = await resolveRound(req)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    return await withRoundMutation(round, async () => {
      const filter = buildRoundFilter(round)
      if (await TeamPerformance.findOne(filter)) {
        return res.status(409).json({ success: false, error: '本轮已结算，不能修改发挥值', code: 'ALREADY_SETTLED' })
      }
      const user = await User.findOne({ id: playerId })
      if (!user || user.role === 'admin' || user.status === 'eliminated' || (round.gameId && user.gameId && user.gameId !== round.gameId)) {
        return res.status(403).json({ success: false, error: '只有本场活跃选手可以保存发挥值', code: 'NOT_ACTIVE' })
      }
    const rId = round.id

    const state = await PerformanceRoundState.findOne(filter)
    const balloonRules = BALLOON_GAME_RULES.get(state?.generationMode)
    const value = hasPerformanceValue(manualValue) ? manualValue : randomInt(0, balloonRules?.fullScore ?? 100)
    if (balloonRules && !isBalloonScore(value, balloonRules)) {
      return res.status(400).json({ success: false, error: '扎气球成绩超出可提交的范围', code: 'INVALID_PARAMS' })
    }

    // 查找选手所在队伍（兼容两种 roundId 格式）
    const frontRoundId = roundId
    const roundIdFilter = rId !== frontRoundId
      ? { $or: [{ roundId: rId }, { roundId: frontRoundId }] }
      : { roundId: rId }
    const member = await RoundTeamMember.findOne({ ...roundIdFilter, playerId })

    // 覆盖式保存（保留已有 rating，避免抽成绩清掉评级）
    let pv = await PerformanceValue.findOne({ ...filter, playerId })
    if (!pv) {
      pv = new PerformanceValue({
        id: generateId(), roundId: rId, roundIndex: round.index,
        playerId, teamId: member ? member.teamId : null, performanceValue: value,
        generatedAt: new Date().toISOString()
      })
    } else {
      pv.performanceValue = value
      if (member) pv.teamId = member.teamId
      pv.generatedAt = new Date().toISOString()
    }
    await pv.save()

    res.json({
      success: true,
      data: {
        playerId,
        playerName: user ? user.name : null,
        performanceValue: value,
        performanceText: getPerformanceText(value)
      }
    })
    })
  } catch (e) {
    console.error('Admin generate error:', e)
    res.status(500).json({ success: false, error: '生成发挥值失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/performance/admin-generate-all - 管理员一键为所有选手生成 =====
router.post('/admin-generate-all', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRound(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    // 获取该轮所有选手
    return await withRoundMutation(round, async () => {
      if (await TeamPerformance.findOne(buildRoundFilter(round))) {
        return res.status(409).json({ success: false, error: '本轮已结算，不能修改发挥值', code: 'ALREADY_SETTLED' })
      }
      const members = await RoundTeamMember.find({ roundId: round.id })
      if (members.length === 0) return res.status(400).json({ success: false, error: '该轮没有选手', code: 'NO_PLAYERS' })

      // 获取已有发挥值（不覆盖已生成的）
      const existingValues = await PerformanceValue.find({ roundId: { $in: roundIds(round) } })
      const byPlayer = new Map(existingValues.map(value => [value.playerId, value]))
      const state = await PerformanceRoundState.findOne({ roundId: round.id })
      const genMode = state?.generationMode || 'random'
      const existingNums = existingValues.map(value => value.performanceValue).filter(hasPerformanceValue)
      const range = fallbackPerformanceRange(existingNums, genMode)

      const created = []
      const skipped = []
      for (const m of members) {
        const existing = byPlayer.get(m.playerId)
        if (hasPerformanceValue(existing?.performanceValue)) {
          skipped.push({ playerId: m.playerId, performanceValue: existing.performanceValue })
          continue
        }
        const value = range.max > range.min ? randomInt(range.min, range.max) : range.min
        if (existing) {
          existing.performanceValue = value
          existing.generatedAt = new Date().toISOString()
          await existing.save()
        } else {
          await createPerformanceValue({ roundId: round.id, roundIndex: round.index, playerId: m.playerId, teamId: m.teamId, value })
        }
        created.push({ playerId: m.playerId, performanceValue: value, performanceText: getPerformanceText(value) })
      }

      res.json({ success: true, data: { generatedCount: created.length, skippedCount: skipped.length, mode: genMode, range, players: [...created, ...skipped] } })
    })
  } catch (e) {
    console.error('Admin generate all error:', e)
    res.status(500).json({ success: false, error: '批量生成失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/performance/player-status - 获取各选手是否已生成 =====
router.get('/player-status', auth, async (req, res) => {
  try {
    const { roundId: queryRoundId } = req.query
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次（请传 roundId 或 round）', code: 'NO_ROUND' })

    // 检查公演是否已开启
    const state = await PerformanceRoundState.findOne({ roundId: round.id })
    const started = state ? state.started : false
    const generationMode = state ? state.generationMode : 'random'

    // 兼容 roundId 查询：使用 DB UUID 和前端 roundId 两种格式
    const frontRoundId = queryRoundId || `round-${round.index}`
    const roundIdFilter = round.id !== frontRoundId
      ? { $or: [{ roundId: round.id }, { roundId: frontRoundId }] }
      : { roundId: round.id }

    // 所有选手（含未入队：未入队选手也能抽取发挥值）
    const members = await RoundTeamMember.find(roundIdFilter)
    // 建立 playerId → teamId 映射（未入队的没有）
    const teamIdByPlayer = {}
    for (const m of members) {
      if (!teamIdByPlayer[m.playerId]) teamIdByPlayer[m.playerId] = m.teamId
    }
    const allActiveUsers = await User.find({ role: { $ne: 'admin' }, status: { $ne: 'eliminated' } })
    const userIds = [...new Set(allActiveUsers.map(u => u.id))]
    const users = await User.find({ id: { $in: userIds } })
    const userMap = {}
    for (const u of users) userMap[u.id] = u

    // 队伍信息
    const teams = await RoundTeam.find(roundIdFilter)
    const teamMap = {}
    for (const t of teams) teamMap[t.id] = t

    // 已生成发挥值
    const values = await PerformanceValue.find(roundIdFilter)
    const generatedSet = new Set(values.filter(value => hasPerformanceValue(value.performanceValue)).map(value => value.playerId))
    const valueMap = {}
    const ratingMap = {}
    for (const v of values) {
      valueMap[v.playerId] = v.performanceValue
      ratingMap[v.playerId] = { rating: v.rating || null, roll: v.ratingRoll ?? null, faces: v.ratingFaces || null, mainAttr: v.ratingMainAttr || null }
    }

    // 发挥值分位区间与本次公演 charm 加成（与结算口径一致，供选手端展示）
    const season = await getCurrentSeason()
    const bonusCfg = (season && season.performanceBonus) || { p1: 0.2, p2: 0.1, p3: 0, p4: -0.1, p5: -0.2 }
    const lowerBetter = ['reflex', 'memory', 'bomb', 'spot_diff', 'math'].includes(generationMode)
    const rankedVals = values
      .filter(v => hasPerformanceValue(v.performanceValue))
      .map(v => ({ playerId: v.playerId, pv: Number(v.performanceValue) }))
      .sort((a, b) => lowerBetter ? a.pv - b.pv : b.pv - a.pv)
    const rankedTotal = rankedVals.length || 1
    const bonusMap = {}
    const bucketMap = {}
    rankedVals.forEach((r, i) => {
      const pct = i / rankedTotal
      let bonus = bonusCfg.p3 ?? 0
      let bucket = 3
      if (pct < 0.2) { bonus = bonusCfg.p1 ?? 0.2; bucket = 1 }
      else if (pct < 0.4) { bonus = bonusCfg.p2 ?? 0.1; bucket = 2 }
      else if (pct < 0.6) { bonus = bonusCfg.p3 ?? 0; bucket = 3 }
      else if (pct < 0.8) { bonus = bonusCfg.p4 ?? -0.1; bucket = 4 }
      else { bonus = bonusCfg.p5 ?? -0.2; bucket = 5 }
      bonusMap[r.playerId] = bonus
      bucketMap[r.playerId] = bucket
    })

    const visiblePlayers = req.user.role === 'admin' ? allActiveUsers : allActiveUsers.filter(user => user.id === req.user.userId)
    const players = visiblePlayers.map(u => {
      const teamId = teamIdByPlayer[u.id] || null
      return {
        playerId: u.id,
        playerName: userMap[u.id] ? userMap[u.id].name : u.name,
        teamId,
        teamName: teamId && teamMap[teamId] ? teamMap[teamId].name : null,
        generated: generatedSet.has(u.id),
        performanceValue: valueMap[u.id] != null ? valueMap[u.id] : null,
        perfBonus: bonusMap[u.id] != null ? bonusMap[u.id] : null,
        perfBucket: bucketMap[u.id] != null ? bucketMap[u.id] : null,
        rating: ratingMap[u.id] ? ratingMap[u.id].rating : null,
        ratingRoll: ratingMap[u.id] ? ratingMap[u.id].roll : null,
        ratingFaces: ratingMap[u.id] ? ratingMap[u.id].faces : null,
        ratingMainAttr: ratingMap[u.id] ? ratingMap[u.id].mainAttr : null
      }
    })

    res.json({
      success: true,
      started,
      generationMode,
      players
    })
  } catch (e) {
    console.error('Get player status error:', e)
    res.status(500).json({ success: false, error: '获取选手状态失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/performance/player-status/save - 批量保存/覆盖选手发挥值 =====
router.post('/player-status/save', auth, async (req, res) => {
  try {
    const { players, onlyMissing } = req.body || {}
    const isAdmin = req.user.role === 'admin'
    if (!Array.isArray(players) || !players.length || players.some(player =>
      typeof player?.playerId !== 'string' || !player.playerId ||
      (!hasPerformanceValue(player.performanceValue) && !(isAdmin && player.performanceValue === null))
    ) || new Set(players.map(player => player.playerId)).size !== players.length) {
      return res.status(400).json({ success: false, error: '选手成绩必须为有限数值，且不能重复提交同一选手', code: 'INVALID_PARAMS' })
    }
    if (!isAdmin && (players.length !== 1 || players[0].playerId !== req.user.userId)) {
      return res.status(403).json({ success: false, error: '选手只能提交本人的公演发挥值', code: 'FORBIDDEN' })
    }

    const round = await resolveRound(req)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'NO_ROUND' })
    return await withRoundMutation(round, async () => {
      const filter = { roundId: { $in: roundIds(round) } }
      const ids = players.map(player => player.playerId)
      const [settled, members, values, users] = await Promise.all([
        TeamPerformance.findOne(filter),
        RoundTeamMember.find({ ...filter, playerId: { $in: ids } }),
        PerformanceValue.find({ ...filter, playerId: { $in: ids } }),
        User.find({ id: { $in: ids } })
      ])
      const activeUsers = new Set(users.filter(user =>
        user.role !== 'admin' && user.status !== 'eliminated' &&
        (!round.gameId || !user.gameId || user.gameId === round.gameId)).map(user => user.id))
      if (ids.some(id => !activeUsers.has(id))) {
        return res.status(403).json({ success: false, error: '只有本场活跃选手可以保存发挥值', code: 'NOT_ACTIVE' })
      }
      const byPlayer = new Map(values.map(value => [value.playerId, value]))
      if (!isAdmin) {
        const saved = byPlayer.get(req.user.userId)?.performanceValue
        if (hasPerformanceValue(saved)) {
          if (saved === players[0].performanceValue) return res.json({ success: true })
          return res.status(409).json({ success: false, error: '您已提交发挥值', code: 'ALREADY_GENERATED' })
        }
        const season = await getCurrentSeason(req.gameId) || await getCurrentSeason()
        if (!round.performanceReleased || season?.currentRound !== round.index) {
          return res.status(403).json({ success: false, error: '本轮尚未开放发挥值提交', code: 'NOT_RELEASED' })
        }
      }
      if (settled) return res.status(409).json({ success: false, error: '本轮已结算，不能修改发挥值', code: 'ALREADY_SETTLED' })

      const memberTeams = new Map(members.map(member => [member.playerId, member.teamId]))
      const pending = players.filter(player => player.performanceValue !== null)
      const updates = pending.filter(player => !onlyMissing || !hasPerformanceValue(byPlayer.get(player.playerId)?.performanceValue))
      if (updates.length) {
        const state = await PerformanceRoundState.findOne(filter)
        const balloonRules = BALLOON_GAME_RULES.get(state?.generationMode)
        if (balloonRules && updates.some(player => !isBalloonScore(player.performanceValue, balloonRules))) {
          return res.status(400).json({ success: false, error: '扎气球成绩超出可提交的范围', code: 'INVALID_PARAMS' })
        }
        const now = new Date().toISOString()
        await getCollection('PerformanceValue').bulkWrite(updates.map(({ playerId, performanceValue }) => {
          const previous = byPlayer.get(playerId)
          const id = previous?.id ?? `performance-value-${round.id}-${playerId}`
          return { updateOne: {
            filter: previous ? { id } : { _id: id },
            update: {
              $set: { roundId: round.id, roundIndex: round.index, playerId, teamId: memberTeams.get(playerId) ?? null, performanceValue, generatedAt: now, updatedAt: now },
              $setOnInsert: { id, createdAt: now }
            },
            upsert: true
          } }
        }))
      }
      const savedPlayerIds = updates.map(player => player.playerId)
      const skippedPlayerIds = pending.filter(player => !savedPlayerIds.includes(player.playerId)).map(player => player.playerId)
      return res.json({ success: true, data: { savedPlayerIds, skippedPlayerIds } })
    })
  } catch (error) {
    console.error('Save player status error:', error)
    res.status(500).json({ success: false, error: '保存选手发挥值失败', code: 'SERVER_ERROR' })
  }
})

// ===== DELETE /api/performance/player-status - 撤回发挥值（支持单个/批量/全部） =====
// body: { roundId, playerIds?: string[] }  不传 playerIds 表示撤回全部
router.delete('/player-status', auth, requireAdmin, async (req, res) => {
  try {
    const body = req.body || {}
    const roundId = body.roundId || req.query.roundId
    const playerIds = Array.isArray(body.playerIds) ? body.playerIds : null
    if (!roundId) return res.status(400).json({ success: false, error: 'roundId 必填', code: 'MISSING_ROUND_ID' })

    const round = await resolveRound(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次（请传 roundId 或 roundIndex）', code: 'NO_ROUND' })

    const filter = { roundId: { $in: roundIds(round) }, performanceValue: { $ne: null } }
    if (playerIds && playerIds.length === 0) return res.json({ success: true, data: { deletedCount: 0, roundId: round.id, playerIds } })
    if (playerIds) {
      filter.playerId = { $in: playerIds }
    }

    const result = await withRoundMutation(round, async () => {
      if (await TeamPerformance.findOne({ roundId: filter.roundId })) return null
      return getCollection('PerformanceValue').updateMany(filter, { $set: { performanceValue: null, generatedAt: null } })
    })
    if (!result) return res.status(409).json({ success: false, error: '本轮已结算，不能撤回发挥值', code: 'ALREADY_SETTLED' })

    res.json({
      success: true,
      data: {
        deletedCount: result.modifiedCount || 0,
        roundId: round.id,
        playerIds: playerIds || []
      }
    })
  } catch (e) {
    console.error('Delete player status error:', e)
    res.status(500).json({ success: false, error: '撤回发挥值失败', code: 'SERVER_ERROR' })
  }
})

async function isFilmTeamShowEnabled(round) {
  const format = await findShowFormat(round, { projection: { 'shows.kind': 1, 'shows.enabled': 1 } })
  return !format || format.shows.some(show => show.kind === 'team_show' && show.enabled)
}

async function publishedRehearsalScope(round) {
  const format = await findShowFormat(round)
  if (format) {
    const show = visibleFormatResults(format).shows.find(show => show.kind === 'team_show')
    return { stages: (show?.stages ?? []).filter(stage => stage.film) }
  }
  const state = await PerformanceRoundState.findOne(buildRoundFilter(round))
  return { teamIds: new Set(state?.revealedTeamIds ?? []) }
}

async function canReadRehearsalBeforeReveal(round) {
  if (!(await isFilmTeamShowEnabled(round))) return false
  if (round.performanceReleased) return true
  const filter = buildRoundFilter(round)
  const [state, season] = await Promise.all([
    PerformanceRoundState.findOne(filter), Season.findOne({ id: round.seasonId })
  ])
  const inPerformance = season?.currentRound === round.index && season.currentStage === 'performance'
  return inPerformance || !!state?.started || Boolean(await TeamPerformance.findOne(filter))
}

router.get('/rehearsal-films/admin-preview', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(404).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    const teamShowEnabled = await isFilmTeamShowEnabled(round)
    const { films } = teamShowEnabled
      ? await loadRehearsalFilms(round, req.user.userId, { includeSource: true })
      : { films: [] }
    return res.json({ success: true, data: { teamShowEnabled, films } })
  } catch (error) {
    console.error('Get admin rehearsal preview error:', error)
    return res.status(500).json({ success: false, error: '读取赛前小片预览失败', code: 'SERVER_ERROR' })
  }
})

router.get('/rehearsal-films/library', auth, requireAdmin, (req, res) => {
  res.json({ success: true, data: listRehearsalFilmLibrary(req.query) })
})

router.get('/rehearsal-films/stage-photo/:teamId', auth, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store')
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(404).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })
    const { teamId } = req.params
    const empty = { success: true, data: null }
    let songId
    let memberIds
    if (req.query.published === 'true') {
      const { stages, teamIds } = await publishedRehearsalScope(round)
      if (stages) {
        const stage = stages.find(item => item.teamId === teamId)
        if (!stage) return res.json(empty)
        songId = stage.songId
        memberIds = stage.members.map(member => member.playerId)
      } else if (!teamIds.has(teamId)) {
        return res.json(empty)
      }
    } else if (req.user.role !== 'admin' && !(await canReadRehearsalBeforeReveal(round))) {
      return res.json(empty)
    }

    // Settled multi-show films keep their original song and cast even if the live roster changes.
    if (!memberIds) {
      const cast = await readStagePhotoCast(round, teamId)
      if (cast?.songType !== 'team_show') return res.json(empty)
      songId = cast.song.id
      memberIds = cast.memberIds
    }
    if (!songId || !memberIds.length) return res.json(empty)
    const photo = await getStageImage(req.gameId, round.id, teamId, songId, memberIds)
    return res.json({ success: true, data: photo })
  } catch (error) {
    console.error('Get rehearsal stage photo error:', error.name)
    return res.status(500).json({ success: false, error: '读取赛前小片的舞台合照失败', code: 'STAGE_PHOTO_ERROR' })
  }
})

// ===== GET /api/performance/rehearsal-films - 获取团秀前的排练小片 =====
router.get('/rehearsal-films', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(404).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    const empty = { success: true, data: { myTeamId: null, films: [] } }
    if (req.query.published === 'true') {
      res.set('Cache-Control', 'no-store')
      const { stages, teamIds } = await publishedRehearsalScope(round)
      if (stages) {
        const films = stages.map(stage => ({
          teamId: stage.teamId, teamName: stage.teamName || stage.name, songName: stage.songName,
          scenes: stage.film.scenes
        }))
        return res.json({ success: true, data: { myTeamId: null, films } })
      }
      if (!teamIds.size) return res.json(empty)
      const { myTeamId, films } = await loadRehearsalFilms(round, req.user.userId)
      return res.json({ success: true, data: { myTeamId, films: films.filter(film => teamIds.has(film.teamId)) } })
    }
    if (!(await canReadRehearsalBeforeReveal(round))) return res.json(empty)

    const data = await loadRehearsalFilms(round, req.user.userId)
    return res.json({ success: true, data })
  } catch (error) {
    console.error('Get rehearsal films error:', error)
    return res.status(500).json({ success: false, error: '读取公演小片失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/performance/round-status - 获取轮次公演状态（选手端用）=====
router.get('/round-status', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    // 检查 season 当前阶段
    const season = await getCurrentSeason(req.gameId) || await getCurrentSeason()
    const seasonStage = season ? season.currentStage : null

    // 检查 PerformanceRoundState
    const state = await PerformanceRoundState.findOne(buildRoundFilter(round))
    const started = state ? state.started : false
    const generationMode = state ? state.generationMode : 'random'

    // 检查是否已结算（TeamPerformance 有记录）
    const settled = Boolean(await TeamPerformance.findOne(buildRoundFilter(round)))

    // 检查是否已释放（AudienceVoteFinalRanking 有记录）
    const released = await resultsReleased(round)

    res.json({
      success: true,
      data: {
        started,
        settled,
        released,
        generationMode,
        seasonStage,
        // 判断这个轮次是否已进入公演阶段（PerformanceRoundState 存在）
        opened: !!state
      }
    })
  } catch (e) {
    console.error('Get round status error:', e)
    res.status(500).json({ success: false, error: '获取轮次状态失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/performance/open - 管理员进入公演管理页面时调用 =====
router.post('/open', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRound(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })

    // 更新赛季阶段为 performance（使其可访问）
    const season = await getCurrentSeason()
    if (season && season.currentStage !== 'performance') {
      await lockShowRulesForStage(season.id, round.index, 'performance')
      season.currentStage = 'performance'
      season.updatedAt = new Date().toISOString()
      await season.save()
    }

    // 创建 PerformanceRoundState（如果不存在）
    let state = await PerformanceRoundState.findOne({ roundId: round.id })
    if (!state) {
      state = new PerformanceRoundState({
        id: generateId(),
        roundId: round.id,
        roundIndex: round.index,
        started: false,
        generationMode: 'random',
        revealedTeamIds: [],
        updatedAt: new Date().toISOString()
      })
      await state.save()

      await logAction(
        req.user.userId, req.user.name || 'admin', 'admin',
        'PERFORMANCE_OPEN', 'round', round.id,
        `打开第 ${round.index} 轮公演管理`
      )
    }

    res.json({ success: true, data: { opened: true, started: state.started, generationMode: state.generationMode || 'random' } })
  } catch (e) {
    console.error('Open performance error:', e)
    res.status(500).json({ success: false, error: '开启公演管理失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/performance/revealed-teams/save - 保存已揭晓队伍 =====
router.post('/revealed-teams/save', auth, requireAdmin, async (req, res) => {
  try {
    const { roundId, revealedTeamIds } = req.body
    if (!roundId) return res.status(400).json({ success: false, error: 'roundId 必填', code: 'MISSING_ROUND_ID' })
    if (!Array.isArray(revealedTeamIds)) return res.status(400).json({ success: false, error: 'revealedTeamIds 必须是数组', code: 'INVALID_PARAMS' })

    const round = await resolveRound(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次（请传 roundId 或 roundIndex）', code: 'NO_ROUND' })
    if (await findShowFormat(round)) return showFormatActive(res)

    // 覆盖式保存
    let state = await PerformanceRoundState.findOne({ roundId: round.id })
    if (!state) {
      state = new PerformanceRoundState({
        id: generateId(),
        roundId: round.id,
        roundIndex: round.index,
        started: false,
        revealedTeamIds: [],
        updatedAt: new Date().toISOString()
      })
    }
    state.revealedTeamIds = revealedTeamIds
    state.updatedAt = new Date().toISOString()
    await state.save()

    res.json({ success: true, message: `已保存 ${revealedTeamIds.length} 个已揭晓队伍` })
  } catch (e) {
    console.error('Save revealed teams error:', e)
    res.status(500).json({ success: false, error: '保存已揭晓队伍失败', code: 'SERVER_ERROR' })
  }
})

async function savePlayerRating(round, user, teamId, song, existingValue) {
  const result = rollPlayerRating(user, song)
  const pv = existingValue ?? new PerformanceValue({
    id: generateId(), roundId: round.id, roundIndex: round.index,
    playerId: user.id, teamId, performanceValue: null, generatedAt: new Date().toISOString()
  })
  pv.teamId = teamId
  pv.rating = result.rating
  pv.ratingRoll = result.roll
  pv.ratingFaces = result.faces
  pv.ratingDifficulty = result.difficulty
  pv.ratingMainAttr = result.mainAttr
  const { attrs, ...snapshot } = result
  pv.ratingSnapshot = snapshot
  pv.rolledAt = new Date().toISOString()
  await pv.save()
  return result
}

// ===== 3.3 选手点击掷骰，得到个人评级（并持久化，结算时复用）=====
router.post('/roll-rating', auth, async (req, res) => {
  try {
    const round = await findRound(req.gameId, req.body || {}, true)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    return await withRoundMutation(round, async () => {
      const roundFilter = { $in: roundIds(round) }
      const uid = req.user.userId
      const user = await User.findOne({ id: uid })
      if (!user) return res.status(404).json({ success: false, error: '用户不存在', code: 'NOT_FOUND' })
      if (user.status === 'eliminated') {
        return res.status(403).json({ success: false, error: '你已被淘汰，无法投掷公演评级', code: 'ELIMINATED' })
      }

      // 需要先在训练页确认训练结束，才能投掷公演骰子
      const trStatus = await TrainingStatus.findOne({ roundId: roundFilter, playerId: uid })
      if (!trStatus || !trStatus.finished) {
        return res.status(400).json({ success: false, error: '请先在训练页点击「确定训练结束」，之后才能投掷公演骰子', code: 'TRAINING_NOT_FINISHED' })
      }

      const tm = await RoundTeamMember.findOne({ playerId: uid, roundId: roundFilter })
      if (!tm) return res.status(400).json({ success: false, error: '你本轮尚未分组，无法进行公演评级', code: 'NO_TEAM' })
      if (needsFreeTeamApproval(round, tm)) return res.status(409).json(freeTeamApprovalRequired)
      const ts = await TeamSong.findOne({ teamId: tm.teamId, roundId: roundFilter })
      if (!ts) return res.status(400).json({ success: false, error: '你的队伍尚未选择歌曲', code: 'NO_SONG' })
      const song = await Song.findOne({ id: ts.songId })
      if (!song) return res.status(400).json({ success: false, error: '歌曲不存在', code: 'SONG_NOT_FOUND' })

      const pv = await PerformanceValue.findOne({ roundId: roundFilter, playerId: uid })
      if (pv && pv.rating) {
        // 已经投掷过，直接返回结果（选手只能点一次）
        return res.json({
          success: true,
          data: {
            alreadyRolled: true,
            rating: pv.rating,
            ratingText: RATING_TEXTS[pv.rating] || pv.rating,
            roll: pv.ratingRoll ?? null,
            difficulty: pv.ratingDifficulty || pv.ratingFaces?.total || song.difficulty || 3,
            faces: pv.ratingFaces || null,
            mainAttr: pv.ratingMainAttr || null,
            songName: song.name
          }
        })
      }

      if (await teamShowSettled(round)) {
        return res.status(409).json({ success: false, error: '本轮已结算，不能重新投掷评级', code: 'ALREADY_SETTLED' })
      }
      const result = await savePlayerRating(round, user, tm.teamId, song, pv)

      res.json({
        success: true,
        data: {
          rating: result.rating,
          ratingText: result.ratingText,
          roll: result.roll,
          difficulty: result.difficulty,
          faces: result.faces,
          mainAttr: result.mainAttr,
          baseMet: result.baseMet,
          steps: result.steps,
          songName: song.name
        }
      })
    })
  } catch (e) {
    console.error('roll-rating error:', e)
    res.status(500).json({ success: false, error: '掷骰失败', code: 'SERVER_ERROR' })
  }
})

// ===== 3.3 选手端：获取本人公演骰子信息（训练结束后可投）=====
router.get('/my-rating-info', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    const roundFilter = { $in: round ? roundIds(round) : [] }
    const uid = req.user.userId

    const st = await TrainingStatus.findOne({ roundId: roundFilter, playerId: uid })
    const user = await User.findOne({ id: uid })
    const tm = await RoundTeamMember.findOne({ playerId: uid, roundId: roundFilter })
    const ts = tm ? await TeamSong.findOne({ teamId: tm.teamId, roundId: roundFilter }) : null
    const song = ts ? await Song.findOne({ id: ts.songId }) : null
    const pv = await PerformanceValue.findOne({ roundId: roundFilter, playerId: uid })

    let faces = null
    if (user && song) {
      const f = computeRatingFaces(user, song)
      faces = {
        mainAttr: f.mainAttr, difficulty: f.difficulty, risk: f.risk,
        baseVocal: f.baseVocal, baseDance: f.baseDance, mainBase: f.mainBase,
        baseMet: f.baseMet, excess: f.excess, steps: f.steps, faces: f.faces
      }
    }

    res.json({
      success: true,
      data: {
        finished: !!(st && st.finished),
        finishedAt: st ? st.finishedAt : null,
        hasTeam: !!tm,
        hasSong: !!ts,
        awaitingCaptainApproval: needsFreeTeamApproval(round, tm),
        song: song ? {
          id: song.id, name: song.name, difficulty: song.difficulty || 3, risk: song.risk ?? 10,
          mainAttribute: song.mainAttribute || 'vocal', baseVocal: song.baseVocal ?? 30, baseDance: song.baseDance ?? 30
        } : null,
        faces,
        rating: pv ? (pv.rating || null) : null,
        roll: pv ? (pv.ratingRoll ?? null) : null
      }
    })
  } catch (e) {
    console.error('my-rating-info error:', e)
    res.status(500).json({ success: false, error: '获取公演骰子信息失败', code: 'SERVER_ERROR' })
  }
})

// ===== 3.3 管理员查看所有选手掷骰情况 =====
router.get('/ratings', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const dbRoundId = round.id
    const roundFilter = { $in: roundIds(round) }
    const [users, members, savedRatings, settledPlayers, settled] = await Promise.all([
      User.find({ role: { $ne: 'admin' } }),
      RoundTeamMember.find({ roundId: roundFilter }),
      PerformanceValue.find({ roundId: roundFilter }),
      PlayerPerformance.find({ roundId: roundFilter }),
      teamShowSettled(round)
    ])
    const performanceByPlayer = new Map(settledPlayers.map(player => [player.playerId, player]))
    const players = users.filter(user => user.status !== 'eliminated' || performanceByPlayer.has(user.id))
    const memberMap = {}
    for (const m of members) memberMap[m.playerId] = m
    const teamIds = [...new Set(members.map(m => m.teamId))]
    const teams = teamIds.length ? await RoundTeam.find({ id: { $in: teamIds } }) : []
    const teamMap = {}
    for (const t of teams) teamMap[t.id] = t
    const teamSongs = await TeamSong.find({ roundId: roundFilter })
    const teamSongMap = {}
    for (const ts of teamSongs) teamSongMap[ts.teamId] = ts
    const songIds = [...new Set(teamSongs.map(ts => ts.songId))]
    const songs = songIds.length ? await Song.find({ id: { $in: songIds } }) : []
    const songMap = {}
    for (const s of songs) songMap[s.id] = s
    const pvMap = new Map(savedRatings.filter(pv => pv.rating).map(pv => [pv.playerId, pv]))

    const list = players.map(u => {
      const tm = memberMap[u.id]
      const ts = tm ? teamSongMap[tm.teamId] : null
      const song = ts ? songMap[ts.songId] : null
      const pv = pvMap.get(u.id)
      const settled = performanceByPlayer.get(u.id)
      let faces = null
      if (song) {
        const f = computeRatingFaces(u, song)
        faces = {
          mainAttr: f.mainAttr,
          difficulty: f.difficulty,
          risk: f.risk,
          baseVocal: f.baseVocal,
          baseDance: f.baseDance,
          mainBase: f.mainBase,
          baseMet: f.baseMet,
          excess: f.excess,
          steps: f.steps,
          faces: f.faces
        }
      }
      return {
        playerId: u.id,
        playerName: u.name,
        teamId: tm ? tm.teamId : null,
        teamName: (tm && teamMap[tm.teamId]) ? teamMap[tm.teamId].name : '',
        songId: song ? song.id : null,
        songName: song ? song.name : '',
        difficulty: song ? (song.difficulty || 3) : null,
        risk: song ? (song.risk ?? null) : null,
        faces,
        hasTeam: !!tm,
        hasSong: !!song,
        required: !!tm || !!settled,
        rating: settled?.stageRating || pv?.rating || null,
        ratingRoll: settled?.ratingRoll ?? pv?.ratingRoll ?? null,
        rolledAt: pv?.rolledAt || null
      }
    })
    res.json({ success: true, data: { roundId: dbRoundId, list, settled } })
  } catch (e) {
    console.error('ratings list error:', e)
    res.status(500).json({ success: false, error: '获取掷骰情况失败', code: 'SERVER_ERROR' })
  }
})

router.post('/reset-rating', auth, requireAdmin, async (req, res) => {
  try {
    const { roundId, playerId } = req.body || {}
    if (typeof roundId !== 'string' || !roundId.trim() ||
      (playerId !== undefined && (typeof playerId !== 'string' || !playerId.trim()))) {
      return res.status(400).json({ success: false, error: '无效的轮次或选手', code: 'INVALID_PARAMS' })
    }

    const round = await findRound(req.gameId, { roundId })
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    return await withRoundMutation(round, async () => {
      if (await teamShowSettled(round)) {
        return res.status(409).json({ success: false, error: '本轮已结算，不能重置公演骰子', code: 'ALREADY_SETTLED' })
      }

      const filter = buildRoundFilter(round)
      if (playerId !== undefined) filter.playerId = playerId
      await clearPerformanceRating(filter)
      return res.json({ success: true })
    })
  } catch (error) {
    console.error('Reset performance rating error:', error)
    res.status(500).json({ success: false, error: '重置公演骰子失败', code: 'SERVER_ERROR' })
  }
})

// ===== 3.3 管理员代理掷骰 =====
router.post('/roll-rating-admin/batch', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRound(req)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    return await withRoundMutation(round, async () => {
      if (await teamShowSettled(round)) {
        return res.status(409).json({ success: false, error: '本轮已结算，不能补投公演骰子', code: 'ALREADY_SETTLED' })
      }

      const filter = buildRoundFilter(round)
      const [members, teamSongs, values] = await Promise.all([
        RoundTeamMember.find(filter), TeamSong.find(filter), PerformanceValue.find(filter)
      ])
      const memberByPlayer = new Map(members.filter(member => !needsFreeTeamApproval(round, member))
        .map(member => [member.playerId, member]))
      const songIdByTeam = new Map(teamSongs.map(assignment => [assignment.teamId, assignment.songId]))
      const valueByPlayer = new Map()
      for (const value of values) {
        if (value.rating || !valueByPlayer.has(value.playerId)) valueByPlayer.set(value.playerId, value)
      }
      const [players, songs] = await Promise.all([
        User.find({ id: { $in: [...memberByPlayer.keys()] }, role: { $ne: 'admin' }, status: { $ne: 'eliminated' } }),
        Song.find({ id: { $in: [...new Set(songIdByTeam.values())] } })
      ])
      const songById = new Map(songs.map(song => [song.id, song]))
      let generatedCount = 0
      for (const player of players) {
        const existingValue = valueByPlayer.get(player.id)
        if (existingValue?.rating) continue
        const { teamId } = memberByPlayer.get(player.id)
        const song = songById.get(songIdByTeam.get(teamId))
        if (!song) continue
        await savePlayerRating(round, player, teamId, song, existingValue)
        generatedCount++
      }
      return res.json({ success: true, data: { generatedCount } })
    })
  } catch (error) {
    console.error('Batch roll-rating error:', error)
    res.status(500).json({ success: false, error: '批量补投未完成，请重试', code: 'SERVER_ERROR' })
  }
})

router.post('/roll-rating-admin', auth, requireAdmin, async (req, res) => {
  try {
    const { playerId, onlyPending } = req.body || {}
    if (!playerId) return res.status(400).json({ success: false, error: '缺少 playerId', code: 'INVALID_PARAMS' })
    const round = await findRound(req.gameId, req.body || {}, true)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    return await withRoundMutation(round, async () => {
      const roundFilter = { $in: roundIds(round) }
      const user = await User.findOne({ id: playerId })
      if (!user) return res.status(404).json({ success: false, error: '用户不存在', code: 'NOT_FOUND' })
      const tm = await RoundTeamMember.findOne({ playerId, roundId: roundFilter })
      if (!tm) return res.status(400).json({ success: false, error: '该选手本轮尚未分组', code: 'NO_TEAM' })
      if (needsFreeTeamApproval(round, tm)) return res.status(409).json(freeTeamApprovalRequired)
      const ts = await TeamSong.findOne({ teamId: tm.teamId, roundId: roundFilter })
      if (!ts) return res.status(400).json({ success: false, error: '该队伍尚未选择歌曲', code: 'NO_SONG' })
      const song = await Song.findOne({ id: ts.songId })
      if (!song) return res.status(400).json({ success: false, error: '歌曲不存在', code: 'SONG_NOT_FOUND' })

      if (await teamShowSettled(round)) {
        return res.status(409).json({ success: false, error: '本轮已结算，不能重新投掷评级', code: 'ALREADY_SETTLED' })
      }
      const pv = await PerformanceValue.findOne({ roundId: roundFilter, playerId })
      if (onlyPending && pv?.rating) {
        return res.json({ success: true, data: { playerId, rating: pv.rating, roll: pv.ratingRoll, alreadyRated: true } })
      }
      const result = await savePlayerRating(round, user, tm.teamId, song, pv)
      res.json({
        success: true,
        data: {
          playerId, playerName: user.name,
          rating: result.rating, ratingText: result.ratingText,
          roll: result.roll, songName: song.name
        }
      })
    })
  } catch (e) {
    console.error('admin roll-rating error:', e)
    res.status(500).json({ success: false, error: '代理掷骰失败', code: 'SERVER_ERROR' })
  }
})

// ===== 3.4 评分机制（团队评级规则预设）=====

const USE_DEFAULT_MECHANISM = '__default__'

function serializeMechanism(mechanism) {
  const obj = mechanism?.toObject ? mechanism.toObject() : { ...mechanism }
  delete obj._id
  delete obj.collectionName
  return obj
}

async function roundSettled(round) {
  if (!round) return false
  return Boolean(await TeamPerformance.findOne({ roundId: { $in: roundIds(round) } }))
}

function formatRatingRulesLocked(format, round, season) {
  return Boolean(format && !canEditShowTeamRatingRules(format, season, round.index))
}

function effectiveTeamRatingRules(round, season, format) {
  return showTeamRatingRules(round, season, format) ?? DEFAULT_TEAM_RATING_RULES
}

async function saveRoundTeamRatingRules(round, format, season, update) {
  // Keep the new per-round selection and its resolved scoring rules in the same write.
  const resolvedRules = update.teamRatingRules ?? season?.teamRatingRules ?? DEFAULT_TEAM_RATING_RULES
  const teamRatingRulesAfterRestart = format?.ballotSeed ? resolvedRules : null
  const result = await getCollection('Round').updateOne({ id: round.id }, {
    $set: { ...update, teamRatingRulesAfterRestart }
  })
  // The stage transition freezes a rule snapshot. A concurrent-stage change must refresh that
  // snapshot as well, otherwise settlement would keep using the rules from the end of preparation.
  if (format?.ruleInputs && update.teamRatingRules !== undefined) {
    await getCollection('RoundShowFormat').updateOne(
      { _id: round.id },
      { $set: { ruleInputs: { ...format.ruleInputs, teamRatingRules: resolvedRules } } }
    )
  }
  return result
}

async function ensureRoundForMechanism(season, token) {
  if (!season) return null
  const value = String(token ?? '').trim()
  if (!value) return null

  const exact = await Round.findOne({ id: value })
  if (exact) return (!exact.seasonId || exact.seasonId === season.id) ? exact : null

  const match = value.match(/^round[_-](\d+)$/)
  const index = Number(match ? match[1] : value)
  if (!Number.isInteger(index) || index < 1 || index > Math.max(1, Number(season.totalRounds) || 1)) return null

  const existing = await Round.findOne({ seasonId: season.id, index })
  if (existing) return existing
  const legacy = await Round.findOne({ seasonId: season.id, roundIndex: index })
  if (legacy) {
    legacy.index = index
    await legacy.save()
    return legacy
  }
  const created = new Round({
    id: generateId(),
    seasonId: season.id,
    index,
    stage: 'preparation',
    gameId: season.gameId || null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  })
  await created.save()
  return created
}

async function buildMechanismRoundView(season) {
  if (!season) return { rounds: [], sizes: [] }
  const total = Math.max(1, Number(season.totalRounds) || 1)
  // 兼容早期没有 seasonId 的轮次数据，但只取当前赛季的文档
  const allRoundDocs = await Round.find({})
  const roundDocs = allRoundDocs.filter(round => !round.seasonId || round.seasonId === season.id)
  const byIndex = new Map(roundDocs.map(round => [Number(round.index), round]))
  const sizes = new Set()
  const rounds = []

  for (let index = 1; index <= total; index++) {
    const round = byIndex.get(index) || roundDocs.find(item => Number(item.roundIndex) === index)
    const [format, settled] = await Promise.all([round ? findShowFormat(round) : null, roundSettled(round)])
    const rawRules = effectiveTeamRatingRules(round, season, format)
    const normalizedRules = normalizeTeamRatingRules(rawRules) || normalizeTeamRatingRules(DEFAULT_TEAM_RATING_RULES)

    for (const size of (round?.teamSizes || [])) {
      const value = Number(size)
      if (Number.isInteger(value) && value > 0) sizes.add(value)
    }
    for (const scope of Object.keys(normalizedRules || {})) {
      if (scope !== 'default') sizes.add(Number(scope))
    }

    const mechanismId = round?.ratingMechanismId || null
    const mechanismName = round?.ratingMechanismName || (round?.teamRatingRules ? '自定义规则' : '系统默认')
    rounds.push({
      roundId: round?.id || `round-${index}`,
      index,
      status: index < Number(season.currentRound) ? 'completed' : index === Number(season.currentRound) ? 'active' : 'pending',
      settled,
      locked: settled || formatRatingRulesLocked(format, round, season),
      mechanismId,
      mechanismName,
      custom: Boolean(round?.teamRatingRules && !round?.ratingMechanismId),
      appliedAt: round?.ratingMechanismAppliedAt || null,
      rules: normalizedRules,
      ruleCount: Object.values(normalizedRules || {}).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0),
      scopeCount: Object.keys(normalizedRules || {}).length
    })
  }

  return { rounds, sizes: [...sizes].filter(Number.isInteger).sort((a, b) => a - b) }
}

function validateMechanismPayload(body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  if (!name) return { error: '机制名称必填', code: 'INVALID_PARAMS' }
  if (name.length > 40) return { error: '机制名称不能超过 40 个字符', code: 'INVALID_PARAMS' }
  const rules = normalizeTeamRatingRules(body?.rules)
  if (!rules) return { error: '请至少配置一条有效的评级规则', code: 'INVALID_RULES' }
  if (!Array.isArray(rules.default) || !rules.default.length) {
    return { error: '请至少配置一条通用规则，否则其他人数队伍会回落到系统默认', code: 'INVALID_RULES' }
  }
  const description = typeof body?.description === 'string' ? body.description.trim().slice(0, 200) : ''
  return { name, description, rules }
}

// GET /api/performance/rating-mechanisms - 机制库 + 各轮次当前采用的机制
router.get('/rating-mechanisms', auth, requireAdmin, async (req, res) => {
  try {
    const season = await getCurrentSeason(req.gameId) || await getCurrentSeason()
    const [mechanisms, roundView] = await Promise.all([
      RatingMechanism.find({}),
      buildMechanismRoundView(season)
    ])
    const usage = new Map()
    for (const round of roundView.rounds) {
      if (!round.mechanismId) continue
      usage.set(round.mechanismId, (usage.get(round.mechanismId) || 0) + 1)
    }
    const sorted = mechanisms
      .map(mechanism => ({ ...serializeMechanism(mechanism), usageCount: usage.get(mechanism.id) || 0 }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-CN'))
    res.json({
      success: true,
      data: {
        mechanisms: sorted,
        rounds: roundView.rounds,
        sizes: roundView.sizes,
        defaults: normalizeTeamRatingRules(DEFAULT_TEAM_RATING_RULES),
        currentRound: season?.currentRound ?? 1
      }
    })
  } catch (e) {
    console.error('Get rating mechanisms error:', e)
    res.status(500).json({ success: false, error: '获取评分机制失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/performance/rating-mechanisms - 新建机制
router.post('/rating-mechanisms', auth, requireAdmin, async (req, res) => {
  try {
    const payload = validateMechanismPayload(req.body)
    if (payload.error) return res.status(400).json({ success: false, error: payload.error, code: payload.code })

    const all = await RatingMechanism.find({})
    const duplicated = all.find(item => String(item.name || '').trim().toLowerCase() === payload.name.toLowerCase())
    if (duplicated) return res.status(409).json({ success: false, error: '已存在同名评分机制', code: 'NAME_EXISTS' })

    const mechanism = new RatingMechanism({
      id: generateId(),
      name: payload.name,
      description: payload.description,
      rules: payload.rules,
      gameId: req.gameId || null
    })
    await mechanism.save()
    res.status(201).json({ success: true, data: serializeMechanism(mechanism) })
  } catch (e) {
    console.error('Create rating mechanism error:', e)
    res.status(500).json({ success: false, error: '新建评分机制失败', code: 'SERVER_ERROR' })
  }
})

// PUT /api/performance/rating-mechanisms/:id - 编辑机制（可选同步到未结算的已应用轮次）
router.put('/rating-mechanisms/:id', auth, requireAdmin, async (req, res) => {
  try {
    const mechanism = await RatingMechanism.findOne({ id: req.params.id })
    if (!mechanism) return res.status(404).json({ success: false, error: '评分机制不存在', code: 'MECHANISM_NOT_FOUND' })

    const payload = validateMechanismPayload(req.body)
    if (payload.error) return res.status(400).json({ success: false, error: payload.error, code: payload.code })

    const all = await RatingMechanism.find({})
    const duplicated = all.find(item => item.id !== mechanism.id && String(item.name || '').trim().toLowerCase() === payload.name.toLowerCase())
    if (duplicated) return res.status(409).json({ success: false, error: '已存在同名评分机制', code: 'NAME_EXISTS' })

    mechanism.name = payload.name
    mechanism.description = payload.description
    mechanism.rules = payload.rules
    mechanism.updatedAt = new Date().toISOString()
    await mechanism.save()

    let syncedRounds = 0
    if (req.body?.syncRounds) {
      const season = await getCurrentSeason(req.gameId) || await getCurrentSeason()
      if (season) {
        const boundRounds = (await Round.find({ ratingMechanismId: mechanism.id }))
          .filter(round => !round.seasonId || round.seasonId === season.id)
        for (const round of boundRounds) {
          const synced = await withRoundMutation(round, async () => {
            const [settled, format, currentSeason] = await Promise.all([
              roundSettled(round), findShowFormat(round), Season.findOne({ id: season.id })
            ])
            if (settled || formatRatingRulesLocked(format, round, currentSeason)) return false
            const now = new Date().toISOString()
            await saveRoundTeamRatingRules(round, format, currentSeason, {
              teamRatingRules: mechanism.rules, ratingMechanismName: mechanism.name,
              ratingMechanismAppliedAt: now, updatedAt: now
            })
            return true
          })
          if (synced) syncedRounds++
        }
      }
    }

    res.json({ success: true, data: { ...serializeMechanism(mechanism), syncedRounds } })
  } catch (e) {
    console.error('Update rating mechanism error:', e)
    res.status(500).json({ success: false, error: '保存评分机制失败', code: 'SERVER_ERROR' })
  }
})

// DELETE /api/performance/rating-mechanisms/:id - 删除机制（历史轮次保留规则快照）
router.delete('/rating-mechanisms/:id', auth, requireAdmin, async (req, res) => {
  try {
    const mechanism = await RatingMechanism.findOne({ id: req.params.id })
    if (!mechanism) return res.status(404).json({ success: false, error: '评分机制不存在', code: 'MECHANISM_NOT_FOUND' })
    await RatingMechanism.deleteOne({ id: mechanism.id })
    res.json({ success: true, data: { id: mechanism.id, deleted: true } })
  } catch (e) {
    console.error('Delete rating mechanism error:', e)
    res.status(500).json({ success: false, error: '删除评分机制失败', code: 'SERVER_ERROR' })
  }
})

// POST /api/performance/rating-mechanisms/apply - 批量应用到公演轮次
router.post('/rating-mechanisms/apply', auth, requireAdmin, async (req, res) => {
  try {
    const season = await getCurrentSeason(req.gameId) || await getCurrentSeason()
    if (!season) return res.status(500).json({ success: false, error: '赛季不存在', code: 'NO_SEASON' })

    const requestedIds = Array.isArray(req.body?.roundIds)
      ? req.body.roundIds
      : (req.body?.roundId != null ? [req.body.roundId] : [])
    if (!requestedIds.length) return res.status(400).json({ success: false, error: '请选择要应用的公演轮次', code: 'INVALID_PARAMS' })

    const rawMechanismId = req.body?.mechanismId
    const useDefault = rawMechanismId == null || rawMechanismId === '' || rawMechanismId === USE_DEFAULT_MECHANISM
    let mechanism = null
    if (!useDefault) {
      mechanism = await RatingMechanism.findOne({ id: rawMechanismId })
      if (!mechanism) return res.status(404).json({ success: false, error: '评分机制不存在', code: 'MECHANISM_NOT_FOUND' })
    }

    const applied = []
    const skipped = []
    for (const token of requestedIds) {
      const round = await ensureRoundForMechanism(season, token)
      if (!round) {
        skipped.push({ roundId: String(token), reason: 'ROUND_NOT_FOUND' })
        continue
      }
      const blocked = await withRoundMutation(round, async () => {
        const [settled, format, currentSeason] = await Promise.all([
          roundSettled(round), findShowFormat(round), Season.findOne({ id: season.id })
        ])
        if (settled) return 'ALREADY_SETTLED'
        if (formatRatingRulesLocked(format, round, currentSeason)) return 'RULES_LOCKED'
        const now = new Date().toISOString()
        const update = useDefault
          ? {
              teamRatingRules: null,
              ratingMechanismId: null,
              ratingMechanismName: '',
              ratingMechanismAppliedAt: now,
              updatedAt: now
            }
          : {
              teamRatingRules: mechanism.rules,
              ratingMechanismId: mechanism.id,
              ratingMechanismName: mechanism.name,
              ratingMechanismAppliedAt: now,
              updatedAt: now
            }
        await saveRoundTeamRatingRules(round, format, currentSeason, update)
        return null
      })
      if (blocked) {
        skipped.push({ roundId: round.id, index: round.index, reason: blocked })
        continue
      }
      applied.push({
        roundId: round.id,
        index: round.index,
        mechanismId: useDefault ? null : mechanism.id,
        mechanismName: useDefault ? '系统默认' : mechanism.name
      })
    }

    if (!applied.length) {
      return res.status(409).json({
        success: false,
        error: '所选公演的评分机制已锁定',
        code: 'ROUNDS_LOCKED',
        data: { applied, skipped }
      })
    }

    const label = useDefault ? '系统默认' : mechanism.name
    await logAction(
      req.user.userId, req.user.name, req.user.role, 'RATING_MECHANISM_APPLY', 'round',
      applied.map(item => item.roundId).join(','),
      `应用评分机制「${label}」到 ${applied.map(item => `第${item.index}公`).join('、')}`
    )

    res.json({ success: true, data: { applied, skipped } })
  } catch (e) {
    console.error('Apply rating mechanism error:', e)
    res.status(500).json({ success: false, error: '应用评分机制失败', code: 'SERVER_ERROR' })
  }
})

router.get('/player-team-rating-rules', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.json({ success: true, data: null })
    round.index ??= round.roundIndex
    const season = await Season.findOne({ id: round.seasonId })
    if (!season || !Number.isInteger(round.index) || round.index > Number(season.currentRound)) {
      return res.json({ success: true, data: null })
    }
    const [format, settled] = await Promise.all([findShowFormat(round), roundSettled(round)])
    const locked = settled || formatRatingRulesLocked(format, round, season)
    const preparationComplete = Number(round.index) < Number(season.currentRound)
      || (season.currentStage && !['setup', 'preparation'].includes(season.currentStage))
    if (!locked && !preparationComplete && !round.teamRatingRules && !round.ratingMechanismAppliedAt) {
      return res.json({ success: true, data: null })
    }
    const defaults = normalizeTeamRatingRules(DEFAULT_TEAM_RATING_RULES)
    const configuredRules = normalizeTeamRatingRules(showTeamRatingRules(round, season, format))
    const rules = { ...defaults, ...configuredRules }
    const name = round.ratingMechanismName || (round.teamRatingRules ? '自定义规则' : configuredRules ? '赛季规则' : '系统默认')
    res.json({ success: true, data: { name, rules, locked } })
  } catch (error) {
    console.error('读取选手端评分机制失败', error)
    res.status(500).json({ success: false, error: '读取本轮评分机制失败', code: 'SERVER_ERROR' })
  }
})

// ===== 3.4 团队评级规则配置（管理员）=====
router.get('/team-rating-rules', auth, requireAdmin, async (req, res) => {
  try {
    const season = await getCurrentSeason(req.gameId) || await getCurrentSeason()
    const round = req.query.roundId ? await resolveRoundFromQuery(req) : null
    if (req.query.roundId && !round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    const [format, settled] = await Promise.all([round ? findShowFormat(round) : null, roundSettled(round)])
    const mechanism = round
      ? {
          id: round.ratingMechanismId || null,
          name: round.ratingMechanismName || (round.teamRatingRules ? '自定义规则' : '系统默认'),
          custom: Boolean(round.teamRatingRules && !round.ratingMechanismId),
          appliedAt: round.ratingMechanismAppliedAt || null
        }
      : null
    const mechanisms = (await RatingMechanism.find({}))
      .map(serializeMechanism)
      .sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-CN'))
    res.json({
      success: true,
      data: {
        rules: effectiveTeamRatingRules(round, season, format),
        locked: settled || formatRatingRulesLocked(format, round, season),
        defaults: DEFAULT_TEAM_RATING_RULES,
        mechanism,
        mechanisms
      }
    })
  } catch (e) {
    res.status(500).json({ success: false, error: '获取失败', code: 'SERVER_ERROR' })
  }
})

router.put('/team-rating-rules', auth, requireAdmin, async (req, res) => {
  try {
    const { rules, roundId } = req.body || {}
    const normalizedRules = normalizeTeamRatingRules(rules)
    if (!normalizedRules) return res.status(400).json({ success: false, error: 'rules 必填且至少包含一条规则', code: 'INVALID_PARAMS' })
    if (!Array.isArray(normalizedRules.default) || !normalizedRules.default.length) {
      return res.status(400).json({ success: false, error: '请至少保留一条通用规则', code: 'INVALID_PARAMS' })
    }
    if (roundId != null) {
      const round = await resolveRound(req)
      if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
      return await withRoundMutation(round, async () => {
        if (await roundSettled(round)) {
          return res.status(409).json({ success: false, error: '本轮已结算，评级规则已锁定', code: 'ALREADY_SETTLED' })
        }
        const [format, season] = await Promise.all([findShowFormat(round), Season.findOne({ id: round.seasonId })])
        if (formatRatingRulesLocked(format, round, season)) {
          return res.status(409).json({ success: false, error: '本轮团秀记分策略已锁定。可在预先准备或并发行动阶段，或重新开始本轮公演后、再次结算前修改', code: 'RULES_LOCKED' })
        }
        await saveRoundTeamRatingRules(round, format, season, {
          teamRatingRules: normalizedRules,
          ratingMechanismId: null,
          ratingMechanismName: '自定义规则',
          ratingMechanismAppliedAt: null,
          updatedAt: new Date().toISOString()
        })
        return res.json({ success: true, data: { rules: normalizedRules } })
      })
    }
    const season = await getCurrentSeason(req.gameId) || await getCurrentSeason()
    if (!season) return res.status(500).json({ success: false, error: '赛季不存在', code: 'NO_SEASON' })
    season.teamRatingRules = normalizedRules
    season.updatedAt = new Date().toISOString()
    await season.save()
    res.json({ success: true, data: { rules: normalizedRules } })
  } catch (e) {
    console.error(e)
    res.status(500).json({ success: false, error: '保存失败', code: 'SERVER_ERROR' })
  }
})

router.post('/reveal-team', auth, requireAdmin, async (req, res) => {
  try {
    const { teamId } = req.body || {}
    if (typeof teamId !== 'string' || !teamId) {
      return res.status(400).json({ success: false, error: 'teamId 必填', code: 'INVALID_PARAMS' })
    }
    const round = await resolveRound(req)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    return await withRoundMutation(round, async () => {
      if (await findShowFormat(round)) return showFormatActive(res)
      const team = await TeamPerformance.findOne({ ...buildRoundFilter(round), teamId })
      if (!team) return res.status(404).json({ success: false, error: '本轮队伍尚未结算', code: 'TEAM_NOT_SETTLED' })
      const state = await PerformanceRoundState.findOne(buildRoundFilter(round))
      const id = state?.id || `performance-state-${round.id}`
      const now = new Date().toISOString()
      await getCollection('PerformanceRoundState').updateOne(state ? { id } : { _id: id }, {
        $setOnInsert: { id, roundId: round.id, roundIndex: round.index, started: true, generationMode: 'random' },
        $set: { updatedAt: now },
        $addToSet: { revealedTeamIds: teamId }
      }, { upsert: true })
      return res.json({ success: true, data: team.toObject() })
    })
  } catch (error) {
    console.error('Reveal team error:', error)
    res.status(500).json({ success: false, error: '揭晓队伍失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/performance/reveal-vote-digit - 逐位揭晓队伍票数（百/十/个）=====
router.post('/reveal-vote-digit', auth, requireAdmin, async (req, res) => {
  try {
    const { teamId, digit, revealed } = req.body || {}
    const round = await resolveRound(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次', code: 'NO_ROUND' })
    const map = { hundreds: 'revealHundreds', tens: 'revealTens', units: 'revealUnits' }
    const field = map[digit]
    if (!field) return res.status(400).json({ success: false, error: 'digit 必须是 hundreds/tens/units', code: 'INVALID_DIGIT' })
    return await withRoundMutation(round, async () => {
      if (await findShowFormat(round)) return showFormatActive(res)
      const visible = revealed !== false
      const result = await getCollection('TeamPerformance').updateOne(
        { ...buildRoundFilter(round), teamId }, { $set: { [field]: visible, updatedAt: new Date().toISOString() } }
      )
      if (!result.matchedCount) return res.status(404).json({ success: false, error: '本轮队伍尚未结算', code: 'TEAM_NOT_SETTLED' })
      return res.json({ success: true, data: { teamId, digit, revealed: visible } })
    })
  } catch (e) {
    console.error('Reveal vote digit error:', e)
    res.status(500).json({ success: false, error: '揭晓票数失败', code: 'SERVER_ERROR' })
  }
})

// ===== GET /api/performance/revealed-teams - 获取已揭晓的队伍列表 =====
router.post('/reveal-order', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRound(req)
    if (!round) return res.status(404).json({ success: false, error: '本轮不存在', code: 'NO_ROUND' })
    const { teamIds } = req.body || {}
    if (!Array.isArray(teamIds) || !teamIds.length || teamIds.some(id => typeof id !== 'string') ||
        new Set(teamIds).size !== teamIds.length) {
      return res.status(400).json({ success: false, error: '揭晓顺序须包含不重复的队伍', code: 'INVALID_REVEAL_ORDER' })
    }
    return await withRoundMutation(round, async () => {
      if (await findShowFormat(round)) return showFormatActive(res)
      const filter = buildRoundFilter(round)
      const [teams, state] = await Promise.all([TeamPerformance.find(filter), PerformanceRoundState.findOne(filter)])
      const settledIds = new Set(teams.map(team => team.teamId))
      if (teamIds.length !== settledIds.size || teamIds.some(id => !settledIds.has(id))) {
        return res.status(409).json({ success: false, error: '本轮结算队伍已变化，请刷新后再编辑', code: 'REVEAL_TEAMS_CHANGED' })
      }
      const id = state?.id || `performance-state-${round.id}`
      await getCollection('PerformanceRoundState').updateOne(state ? { id } : { _id: id }, {
        $setOnInsert: { id, roundId: round.id, roundIndex: round.index, started: false, generationMode: 'random' },
        $set: { revealOrder: teamIds, updatedAt: new Date().toISOString() }
      }, { upsert: true })
      return res.json({ success: true, data: { teamIds } })
    })
  } catch (error) {
    console.error('Save reveal order error:', error)
    res.status(500).json({ success: false, error: '保存揭晓顺序失败', code: 'SERVER_ERROR' })
  }
})

router.post('/team-matrix-visibility', auth, requireAdmin, async (req, res) => {
  try {
    const { teamId, visible } = req.body || {}
    if (typeof teamId !== 'string' || !teamId || typeof visible !== 'boolean') {
      return res.status(400).json({ success: false, error: '请选择队伍和有效的矩阵可见状态' })
    }
    const round = await resolveRound(req)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在' })
    return await withRoundMutation(round, async () => {
      if (await findShowFormat(round)) return showFormatActive(res)
      const filter = buildRoundFilter(round)
      const [team, state] = await Promise.all([TeamPerformance.findOne({ ...filter, teamId }), PerformanceRoundState.findOne(filter)])
      if (!team) return res.status(404).json({ success: false, error: '本轮队伍尚未结算' })
      const id = state?.id || `performance-state-${round.id}`
      const stateFilter = state?.id ? { id } : state ? filter : { _id: id }
      const matrixVisibility = [...(state?.matrixVisibility ?? []).filter(row => row.teamId !== teamId), { teamId, visible }]
      await getCollection('PerformanceRoundState').updateOne(stateFilter, {
        $setOnInsert: { id, roundId: round.id, roundIndex: round.index, started: true },
        $set: { matrixVisibility, updatedAt: new Date().toISOString() }
      }, { upsert: true })
      return res.json({ success: true })
    })
  } catch (error) {
    console.error('Save team matrix visibility error:', error)
    return res.status(500).json({ success: false, error: '保存矩阵可见性失败' })
  }
})

router.get('/revealed-teams', auth, async (req, res) => {
  try {
    const round = await resolveRoundFromQuery(req)
    if (!round) return res.status(400).json({ success: false, error: '未找到轮次（请传 roundId 或 round）', code: 'NO_ROUND' })

    // 已结算的队伍（TeamPerformance 有记录）
    const filter = buildRoundFilter(round)
    const [teamPerfs, state, released] = await Promise.all([
      TeamPerformance.find(filter), PerformanceRoundState.findOne(filter), resultsReleased(round)
    ])
    const settledTeamIds = new Set(teamPerfs.map(tp => tp.teamId))

    // 从持久化状态获取已揭晓队伍（管理员逐个点击揭晓，逐步展示）
    const savedRevealedIds = state && Array.isArray(state.revealedTeamIds) ? state.revealedTeamIds : []

    // 仅返回管理员已揭晓的队伍（不把所有已结算团队视为已揭晓）
    const revealedTeamIds = [...new Set(savedRevealedIds)].filter(teamId => settledTeamIds.has(teamId))
    const frontRoundId = `round-${round.index || 1}`
    const teams = await RoundTeam.find({ roundId: { $in: [round.id, frontRoundId] } })

    res.set('Cache-Control', 'no-store').json({
      success: true,
      data: {
        roundId: round.id,
        revealedTeamIds,
        matrixTeams: teamPerfs.filter(team => team.teamId && !team.isShowTotal && teamMatrixVisible(team, state, released))
          .sort((a, b) => (a.teamName ?? '').localeCompare(b.teamName ?? '', 'zh-CN') || a.teamId.localeCompare(b.teamId))
          .map(({ teamId, teamName }) => ({ teamId, teamName })),
        allRevealed: revealedTeamIds.length >= teams.length && teams.length > 0,
        revealedCount: revealedTeamIds.length,
        totalTeams: teams.length,
        ...(req.user.role === 'admin' && {
          revealOrder: (Array.isArray(state?.revealOrder) ? state.revealOrder : []).filter(id => settledTeamIds.has(id))
        })
      }
    })
  } catch (e) {
    console.error('Get revealed teams error:', e)
    res.status(500).json({ success: false, error: '获取揭晓状态失败', code: 'SERVER_ERROR' })
  }
})

async function clearRoundPerformance(round, { resetPlayerResults, state } = {}) {
  const collections = resetPlayerResults ? [...settlementCollections, 'PerformanceValue'] : settlementCollections
  await replaceRoundData(round, collections, async filter => {
    for (const name of collections) await getCollection(name).deleteMany(filter)
    if (state) await state.save()
  })
}

router.post('/restart', auth, requireAdmin, async (req, res) => {
  try {
    const { resetPlayerResults = false, revision } = req.body || {}
    if (typeof resetPlayerResults !== 'boolean') {
      return res.status(400).json({ success: false, error: '无效的重做方式', code: 'INVALID_PARAMS' })
    }
    const round = await resolveRound(req)
    if (!round) return res.status(404).json({ success: false, error: '轮次不存在', code: 'NO_ROUND' })

    return await withRoundMutation(round, async () => {
      const filter = buildRoundFilter(round)
      const [format, season, settled, previousState, danger, elimination] = await Promise.all([
        findShowFormat(round), Season.findOne({ id: round.seasonId }), TeamPerformance.findOne(filter), PerformanceRoundState.findOne(filter),
        DangerConfirm.findOne({ ...filter, confirmed: true }), Elimination.findOne(filter)
      ])
      if (season?.currentRound !== round.index || season.currentStage !== 'performance' || danger || elimination) {
        return res.status(409).json({ success: false, error: '只能在当前轮公演阶段、确认危险名单前重新进行公演', code: 'RESTART_UNAVAILABLE' })
      }
      if (format && revision !== format.revision) {
        return res.status(409).json({ success: false, error: '本轮赛制已更新，请重新载入后再操作', code: 'STALE_FORMAT' })
      }
      if (format ? !format.result && !format.stageResults?.length : !settled) {
        return res.status(409).json({ success: false, error: '本轮暂无可重做的公演结算', code: 'NOT_SETTLED' })
      }

      if (format) {
        await restartShowFormat(round, format, resetPlayerResults)
      } else {
        const state = new PerformanceRoundState({
          id: previousState?.id || generateId(), roundId: round.id, roundIndex: round.index, started: true,
          generationMode: previousState?.generationMode || 'random',
          yesRateDenominator: previousState?.yesRateDenominator ?? 150
        })
        await clearRoundPerformance(round, { resetPlayerResults, state })
      }
      try {
        await logAction(req.user.userId, req.user.name, req.user.role, 'PERFORMANCE_RESTART', 'round', round.id,
          `重新进行第 ${round.index} 轮公演（${resetPlayerResults ? '清除个人评级与发挥值' : '保留个人评级与发挥值'}）`)
      } catch (error) { console.warn('Unable to log performance restart:', error) }
      return res.json({ success: true })
    })
  } catch (error) {
    console.error('Restart performance error:', error)
    res.status(500).json({ success: false, error: '重新进行公演失败', code: 'SERVER_ERROR' })
  }
})

// ====================== DELETE /api/performance - 清除公演结果 ======================

router.delete('/', auth, requireAdmin, async (req, res) => {
  try {
    const round = await resolveRound(req)
    if (!round) return res.status(400).json({ success: false, error: '轮次不存在', code: 'ROUND_NOT_FOUND' })
    return await withRoundMutation(round, async () => {
      if (await findShowFormat(round)) return showFormatActive(res)
      await clearRoundPerformance(round, { resetPlayerResults: true })
      return res.json({ success: true, message: `已清空第 ${round.index} 轮公演结果及揭晓状态` })
    })
  } catch (error) {
    console.error('Reset performance error:', error)
    res.status(500).json({ success: false, error: '清空公演失败', code: 'SERVER_ERROR' })
  }
})

module.exports = router
