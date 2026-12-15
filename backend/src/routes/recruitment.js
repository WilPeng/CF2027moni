const express = require('express')
const { auth } = require('../middleware/auth')
const { getCollection } = require('../config/db')
const { getCurrentSeason, generateId, logAction, ACTION_TYPES } = require('../utils/helpers')
const { roundIds, withRoundMutation, replaceRoundData } = require('../services/performanceMutation')
const {
  RECRUITMENT_MODES, RecruitmentError, requireRule, readRecruitment, isRecruiting, prepareRecruitment, resolveRecruitment, sample
} = require('../services/recruitment')
const Round = require('../models/Round')
const RoundTeam = require('../models/RoundTeam')
const RoundTeamMember = require('../models/RoundTeamMember')
const AudienceVoteFinalRanking = require('../models/AudienceVoteFinalRanking')
const User = require('../models/User')

async function loadRoster(round) {
  const scope = { roundId: { $in: roundIds(round) } }
  const [teams, members, users] = await Promise.all([
    RoundTeam.find(scope), RoundTeamMember.find(scope), User.find({})
  ])
  teams.sort((a, b) => a.index - b.index)
  const players = new Map(users.filter(user => user.role !== 'admin' && user.status !== 'eliminated').map(user => [user.id, user]))
  return { teams, members, players }
}

async function previousRanks(round) {
  if (round.index <= 1) return {}
  const previous = await Round.findOne({ seasonId: round.seasonId, index: round.index - 1 })
  if (!previous) return {}
  const ranking = await AudienceVoteFinalRanking.findOne({ roundId: { $in: roundIds(previous) } })
  return Object.fromEntries((ranking?.rankings || []).filter(entry => Number.isInteger(entry.rank) && entry.rank > 0)
    .map(entry => [entry.playerId, entry.rank]))
}

function recruitmentView(round, roster, state, actor, released, ranks) {
  const admin = actor.role === 'admin'
  const id = actor.userId
  const { teams, members, players } = roster
  const myTeamId = members.find(member => member.playerId === id)?.teamId
  const captainTeamId = teams.find(team => team.captainId === id)?.id
  const phase = state?.phase || 'setup'
  const person = playerId => ({ id: playerId, name: players.get(playerId)?.name || '选手' })
  const assigned = new Set(members.map(member => member.playerId))
  const canAct = released && (admin || players.has(id))
  const offerTeams = phase === 'offers' && !admin
    ? teams.filter(team => state.nominations[team.id] === id).map(team => team.id) : []

  return {
    mode: round.groupingMode, phase, released, canAct, myTeamId, captainTeamId,
    unassignedCount: [...players.keys()].filter(playerId => !assigned.has(playerId)).length,
    rankReady: Boolean(Object.keys(ranks).length),
    myRank: ranks[id],
    myPick: state?.playerPicks[id] || '',
    myCaptainPicks: state?.captainPicks[captainTeamId] || [],
    myNomination: state?.nominations[captainTeamId] || '',
    offerTeams,
    nominationsSent: admin ? Object.keys(state?.nominations || {}).length : undefined,
    captainListsSent: admin ? Object.keys(state?.captainPicks || {}).length : undefined,
    playerChoicesSent: admin ? Object.keys(state?.playerPicks || {}).length : undefined,
    eligiblePlayers: phase === 'collect' && round.groupingMode === 'blind_door' && captainTeamId
      ? [...players.keys()].filter(playerId => !assigned.has(playerId)).map(person) : [],
    canDrawCard: phase === 'collect' && Boolean(captainTeamId && state?.cards[captainTeamId])
      && !state?.cardDraws?.includes(captainTeamId),
    myCard: phase === 'collect' && captainTeamId && state?.cardDraws?.includes(captainTeamId)
      ? (state?.cards[captainTeamId] || []).filter(playerId => players.has(playerId)).map(person) : [],
    teams: teams.map(team => ({
      id: team.id, name: team.name, capacity: team.maxMembers,
      captain: team.captainId ? person(team.captainId) : null,
      members: members.filter(member => member.teamId === team.id).map(member => person(member.playerId)),
      challengeSeat: state?.seats[team.id] ? person(state.seats[team.id]) : null,
      challengeRank: ranks[state?.seats[team.id]],
      seatCandidates: admin && phase === 'setup' && round.groupingMode === 'seat_challenge'
        ? members.filter(member => member.teamId === team.id && member.playerId !== team.captainId && ranks[member.playerId])
          .map(member => ({ ...person(member.playerId), rank: ranks[member.playerId] })) : []
    })),
    results: (state?.results || []).map(result => ({
      teamId: result.teamId, player: person(result.playerId),
      incumbent: result.incumbentId ? person(result.incumbentId) : null
    }))
  }
}

function remaining(team, members) {
  return team.maxMembers - members.filter(member => member.teamId === team.id).length
}

async function saveRosterChanges(round, state, roster, changes, fillCaptains = false) {
  const save = () => getCollection('RoundRecruitment').replaceOne({ _id: state._id }, state, { upsert: true })
  if (!changes.length) return save()
  const collections = fillCaptains ? ['RoundTeam', 'RoundTeamMember'] : ['RoundTeamMember']
  await replaceRoundData(round, collections, async query => {
    for (const { teamId, playerId, incumbentId } of changes) {
      const team = roster.teams.find(item => item.id === teamId)
      if (incumbentId) await RoundTeamMember.deleteOne({ ...query, teamId, playerId: incumbentId })
      await new RoundTeamMember({
        id: generateId(), teamId, playerId, roundId: team.roundId, roundIndex: round.index
      }).save()
      if (fillCaptains && !team.captainId) {
        team.captainId = playerId
        await team.save()
      }
    }
    await save()
  })
}

function saveChoice(round, roster, state, id, body) {
  const { action, teamId, playerId, playerIds } = body
  const { teams, players, members } = roster
  requireRule(players.has(id), '当前选手无法参与本轮组队。', 403)
  const captainTeam = teams.find(team => team.captainId === id)
  const team = teams.find(item => item.id === teamId)
  const unassigned = player => players.has(player) && !members.some(member => member.playerId === player)
  const mode = round.groupingMode

  if (state.phase === 'collect' && mode === 'blind_door' && action === 'captain-picks') {
    requireRule(captainTeam, '只有本轮队长可以提交开门名单。', 403)
    requireRule(Array.isArray(playerIds) && new Set(playerIds).size === playerIds.length
      && playerIds.length <= remaining(captainTeam, members) && playerIds.every(unassigned),
    '开门名单只能填写未组队选手，且不能超过剩余席位。', 400)
    state.captainPicks[captainTeam.id] = playerIds
  } else if (state.phase === 'collect' && mode === 'blind_door' && action === 'pick') {
    requireRule(unassigned(id), '已有队伍的选手不能提交盲选。', 403)
    requireRule(teamId === '' || (team?.captainId && remaining(team, members) > 0), '请选择有空位的队长。', 400)
    if (teamId) state.playerPicks[id] = teamId
    else delete state.playerPicks[id]
  } else if (state.phase === 'collect' && mode === 'seat_challenge' && action === 'pick') {
    requireRule(unassigned(id), '只有尚未入队的选手可以挑战。', 403)
    requireRule(teamId === '' || (team && state.seats[team.id] && state.ranks[id] < state.ranks[state.seats[team.id]]),
      '请选择一个守席选手排名低于你的挑战席。', 400)
    if (teamId) state.playerPicks[id] = teamId
    else delete state.playerPicks[id]
  } else if (state.phase === 'collect' && mode === 'card_recruitment' && action === 'draw') {
    requireRule(captainTeam && Object.hasOwn(state.cards, captainTeam.id), '只有有空位的队长可以抽取候选卡。', 403)
    state.cardDraws = [...new Set([...(state.cardDraws || []), captainTeam.id])]
  } else if (state.phase === 'collect' && mode === 'card_recruitment' && action === 'nominate') {
    requireRule(captainTeam && Object.hasOwn(state.cards, captainTeam.id), '只有有空位的队长可以发出优先邀约。', 403)
    requireRule(state.cardDraws?.includes(captainTeam.id), '请先抽取本队的候选卡。')
    requireRule(playerId === '' || (state.cards[captainTeam.id].includes(playerId) && unassigned(playerId)),
      '请选择候选卡上的可用选手。', 400)
    if (playerId) state.nominations[captainTeam.id] = playerId
    else delete state.nominations[captainTeam.id]
  } else if (state.phase === 'offers' && mode === 'card_recruitment' && action === 'accept') {
    requireRule(unassigned(id), '你已经在队伍中。', 403)
    requireRule(teamId === '' || (team && state.nominations[team.id] === id), '你没有收到该队的邀约。', 400)
    if (teamId) state.playerPicks[id] = teamId
    else delete state.playerPicks[id]
  } else {
    throw new RecruitmentError('当前阶段无法提交此操作。')
  }
}

async function updateRecruitment(round, roster, state, actor, body) {
  const { action, teamId } = body
  const admin = actor.role === 'admin'
  const { teams, members, players } = roster

  if (action === 'start') {
    requireRule(admin, '只有管理员可以开始本轮组队。', 403)
    if (state) return
    const ranks = round.groupingMode === 'seat_challenge' ? await previousRanks(round) : {}
    const { additions, seats, cards } = prepareRecruitment({
      mode: round.groupingMode, teams, members, players, ranks, requestedSeats: body.seats
    })
    const initial = {
      _id: round.id, roundId: round.id, roundIndex: round.index, mode: round.groupingMode,
      phase: 'collect', seats, cards, ranks, cardDraws: [], captainPicks: {}, playerPicks: {}, nominations: {}, results: []
    }
    await saveRosterChanges(round, initial, roster, additions)
    return
  }

  requireRule(state?.mode === round.groupingMode, '请先开始本轮组队。')
  if (action === 'advance') {
    requireRule(admin, '只有管理员可以推进组队阶段。', 403)
    requireRule(['collect', 'offers'].includes(state.phase) && body.phase === state.phase, '组队阶段已变化，请刷新后再试。')
    if (state.mode === 'card_recruitment' && state.phase === 'collect') {
      state.phase = 'offers'
      await getCollection('RoundRecruitment').replaceOne({ _id: state._id }, state)
      return
    }
    state.results = resolveRecruitment(state, teams, members, new Set(players.keys()))
    state.phase = 'fill'
    await saveRosterChanges(round, state, roster, state.results)
    return
  }

  if (action === 'join') {
    const id = actor.userId
    requireRule(state.phase === 'fill' && players.has(id), '当前无法参与自由补位。', 403)
    const membership = members.find(member => member.playerId === id)
    if (membership && membership.teamId === teamId) return
    requireRule(!membership, '你已经在队伍中。')
    const team = teams.find(item => item.id === teamId)
    requireRule(team && remaining(team, members) > 0, '该队暂时没有空位。')
    await saveRosterChanges(round, state, roster, [{ teamId, playerId: id }], true)
    return
  }

  if (action === 'finish') {
    requireRule(admin, '只有管理员可以结束补位。', 403)
    if (state.phase === 'completed') return
    requireRule(state.phase === 'fill', '请先完成揭晓。')
    const assigned = new Set(members.map(member => member.playerId))
    const unassigned = [...players.keys()].filter(id => !assigned.has(id))
    const vacancies = teams.flatMap(team => Array(Math.max(0, remaining(team, members))).fill(team.id))
    requireRule(vacancies.length >= unassigned.length, '剩余席位不足，无法完成组队。')
    requireRule(!unassigned.length || body.autoFill === true, '仍有选手未入队，请先等待自由补位或确认随机补齐。')
    const drawn = sample(vacancies, unassigned.length)
    const changes = unassigned.map((playerId, index) => ({ playerId, teamId: drawn[index] }))
    state.phase = 'completed'
    await saveRosterChanges(round, state, roster, changes, true)
    return
  }

  saveChoice(round, roster, state, actor.userId, body)
  await getCollection('RoundRecruitment').replaceOne({ _id: state._id }, state)
}

function createRecruitmentRouter(getRound) {
  const router = express.Router()
  async function handle(req, res) {
    try {
      const roundId = req.method === 'GET' ? req.query.roundId : req.body?.roundId
      requireRule(typeof roundId === 'string' && roundId, '请指定轮次。', 400)
      const round = await getRound(roundId)
      requireRule(round?.seasonId && RECRUITMENT_MODES.includes(round.groupingMode), '本轮没有启用该组队玩法。', 404)
      const data = await withRoundMutation(round, async () => {
        const [current, season, roster, saved] = await Promise.all([
          Round.findOne({ id: round.id }), getCurrentSeason(), loadRoster(round), readRecruitment(round)
        ])
        requireRule(current && RECRUITMENT_MODES.includes(current.groupingMode), '本轮没有启用该组队玩法。', 404)
        const released = Boolean(current.teamReleased && season?.id === current.seasonId
          && season?.currentRound === current.index && season?.currentStage === 'concurrent')
        let state = saved?.mode === current.groupingMode ? saved : null
        if (req.method === 'POST') {
          requireRule(released, '请先在当前公演的并发行动中开放组队。')
          await updateRecruitment(current, roster, state, req.user, req.body)
          if (['start', 'advance', 'finish'].includes(req.body.action)) {
            logAction(req.user.userId, req.user.name || 'admin', req.user.role, ACTION_TYPES.TEAM_CHANGE, 'round',
              current.id, `组队玩法 ${current.groupingMode} · ${req.body.action}`)
          }
          state = await readRecruitment(current)
          Object.assign(roster, await loadRoster(current))
        }
        const ranks = state?.ranks || (current.groupingMode === 'seat_challenge' && req.user.role === 'admin' ? await previousRanks(current) : {})
        return recruitmentView(current, roster, state, req.user, released, ranks)
      })
      res.json({ success: true, data })
    } catch (error) {
      if (error instanceof RecruitmentError) {
        return res.status(error.status).json({ success: false, error: error.message, code: 'RECRUITMENT_RULE' })
      }
      console.error('Recruitment request failed:', error)
      res.status(500).json({ success: false, error: '读取或更新组队玩法失败', code: 'SERVER_ERROR' })
    }
  }
  router.get('/', auth, handle)
  router.post('/', auth, handle)
  return router
}

function guardRecruitmentRosterWrite(resolveRound) {
  return async (req, res, next) => {
    try {
      const round = await resolveRound(req)
      if (!round?.seasonId || (!RECRUITMENT_MODES.includes(round.groupingMode)
        && !RECRUITMENT_MODES.includes(req.body?.groupingMode))) return next()

      await withRoundMutation(round, async () => {
        const state = await readRecruitment(round)
        if (req.user.role !== 'admin' || isRecruiting(state)) {
          res.status(409).json({ success: false, error: '请在本轮组队玩法中操作名单。', code: 'RECRUITMENT_ACTIVE' })
          return
        }
        await new Promise(resolve => {
          const done = () => {
            res.off('finish', done)
            res.off('close', done)
            resolve()
          }
          res.once('finish', done)
          res.once('close', done)
          next()
        })
      })
    } catch (error) {
      console.error('Recruitment roster guard failed:', error)
      if (!res.headersSent) res.status(500).json({ success: false, error: '无法检查本轮组队状态' })
    }
  }
}

module.exports = { createRecruitmentRouter, guardRecruitmentRosterWrite }
