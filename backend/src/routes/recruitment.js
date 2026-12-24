const express = require('express')
const { auth } = require('../middleware/auth')
const { getCollection } = require('../config/db')
const { getCurrentSeason, generateId, logAction, ACTION_TYPES } = require('../utils/helpers')
const { roundIds, withRoundMutation, replaceRoundData } = require('../services/performanceMutation')
const {
  RECRUITMENT_MODES, FLIP_RECRUITMENT, RecruitmentError, requireRule, readRecruitment, isRecruiting,
  prepareRecruitment, resolveRecruitment, sample
} = require('../services/recruitment')
const Round = require('../models/Round')
const RoundTeam = require('../models/RoundTeam')
const RoundTeamMember = require('../models/RoundTeamMember')
const AudienceVoteFinalRanking = require('../models/AudienceVoteFinalRanking')
const User = require('../models/User')
const { remaining, openDoors, canChallenge, drawnCards, submissionProgress } = require('../services/recruitmentProgress')
const { recruitmentChat } = require('../services/recruitmentChat')
const { createFlipRecruitment, seedFlipIntentions, updateFlipRecruitment, flipRecruitmentView } = require('../services/flipRecruitment')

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

function recruitmentView(round, roster, state, actor, released, ranks, intentionsOpen) {
  const admin = actor.role === 'admin'
  const id = actor.userId
  const { teams, members, players } = roster
  const myTeamId = members.find(member => member.playerId === id)?.teamId
  const captainTeamId = teams.find(team => team.captainId === id)?.id
  const phase = state?.phase || 'setup'
  const person = playerId => ({ id: playerId, name: players.get(playerId)?.name || '选手', avatar: players.get(playerId)?.avatar || undefined })
  const assigned = new Set(members.map(member => member.playerId))
  const canAct = released && (admin || players.has(id))
  const flip = round.groupingMode === FLIP_RECRUITMENT
  const captains = flip ? new Set(teams.map(team => team.captainId)) : new Set()
  const unassigned = [...players.keys()].filter(playerId => !assigned.has(playerId) && !captains.has(playerId))
  const myTeam = teams.find(team => team.id === captainTeamId)
  const draws = state && !flip ? drawnCards(state, captainTeamId) : 0
  const card = state?.cards?.[captainTeamId] || []
  const offerTeams = phase === 'offers' && !admin
    ? teams.filter(team => state.nominations[team.id] === id).map(team => team.id) : []
  const presentResults = results => results.map(result => ({
    teamId: result.teamId, player: person(result.playerId),
    incumbent: result.incumbentId ? person(result.incumbentId) : null
  }))
  const history = state?.history || []
  const rounds = !history.length && ['free', 'completed'].includes(phase) && state
    ? [{ cycle: state.cycle, results: state.results }] : history

  return {
    mode: round.groupingMode, phase, released, canAct, myTeamId, captainTeamId,
    chatAvailable: Boolean(state?.freeOpenedAt || phase === 'free'),
    cycle: state?.cycle || 0, doorLimit: state?.doorLimit, cardLimit: state?.cardLimit || 1,
    myDoorLimit: myTeam ? openDoors(state, myTeam, members, unassigned.length) : 0,
    myDraws: draws,
    mySubmitted: Boolean(state?.playerPicks?.[id] || state?.responses?.[id]),
    captainSubmitted: Boolean(state && !flip && captainTeamId && (Object.hasOwn(state.captainPicks, captainTeamId)
      || Object.hasOwn(state.nominations, captainTeamId))),
    unassignedCount: unassigned.length,
    progress: admin && !flip && (phase === 'collect' || phase === 'offers') ? submissionProgress(state, roster) : undefined,
    rankReady: Boolean(Object.keys(ranks).length),
    myRank: ranks[id],
    myPick: state?.playerPicks?.[id] || '',
    myCaptainPicks: state?.captainPicks?.[captainTeamId] || [],
    myNomination: state?.nominations?.[captainTeamId] || '',
    offerTeams,
    eligiblePlayers: phase === 'collect' && round.groupingMode === 'blind_door' && captainTeamId
      ? [...players.keys()].filter(playerId => !assigned.has(playerId)).map(person) : [],
    canDrawCard: phase === 'collect' && draws < (state?.cardLimit || 1) && card.length > draws * 3,
    myCard: phase === 'collect' ? card.slice(0, draws * 3).filter(playerId => players.has(playerId)).map(person) : [],
    teams: teams.map(team => ({
      id: team.id, name: team.name, capacity: team.maxMembers, locked: Boolean(team.locked),
      captain: team.captainId ? person(team.captainId) : null,
      members: members.filter(member => member.teamId === team.id).map(member => person(member.playerId)),
      challengeSeat: state?.seats?.[team.id] ? person(state.seats[team.id]) : null,
      challengeRank: ranks[state?.seats?.[team.id]],
      seatCandidates: admin && ['setup', 'review', 'free'].includes(phase) && round.groupingMode === 'seat_challenge'
        ? members.filter(member => member.teamId === team.id && member.playerId !== team.captainId && ranks[member.playerId])
          .map(member => ({ ...person(member.playerId), rank: ranks[member.playerId] })) : []
    })),
    history: rounds.map(entry => ({ cycle: entry.cycle, results: presentResults(entry.results), progress: admin ? entry.progress : undefined })),
    results: presentResults(state?.results || []),
    flip: flip ? flipRecruitmentView(state, roster, actor, person, intentionsOpen) : undefined
  }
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
  requireRule(!team?.locked, '队伍已锁定，无法加入。', 403)
  const unassigned = player => players.has(player) && !members.some(member => member.playerId === player)
  const reply = () => {
    state.responses[id] = true
    if (teamId) state.playerPicks[id] = teamId
    else delete state.playerPicks[id]
  }
  const mode = round.groupingMode

  if (state.phase === 'collect' && mode === 'blind_door' && action === 'captain-picks') {
    requireRule(captainTeam, '只有本轮队长可以提交开门名单。', 403)
    requireRule(Array.isArray(playerIds) && new Set(playerIds).size === playerIds.length
      && playerIds.length <= openDoors(state, captainTeam, members, players.size) && playerIds.every(unassigned),
    '开门名单只能填写尚未组队的选手，且不能超过本回合的开门次数。', 400)
    state.captainPicks[captainTeam.id] = playerIds
  } else if (state.phase === 'collect' && mode === 'blind_door' && action === 'pick') {
    requireRule(unassigned(id), '已有队伍的选手不能提交盲选。', 403)
    requireRule(teamId === '' || (team?.captainId && remaining(team, members) > 0), '请选择有空位的队长。', 400)
    reply()
  } else if (state.phase === 'collect' && mode === 'seat_challenge' && action === 'pick') {
    requireRule(unassigned(id), '只有尚未入队的选手可以挑战。', 403)
    requireRule(teamId === '' || (team && canChallenge(state, id, team.id)),
      '请选择一个守席选手排名低于你的挑战席。', 400)
    reply()
  } else if (state.phase === 'collect' && mode === 'card_recruitment' && action === 'draw') {
    requireRule(captainTeam && Object.hasOwn(state.cards, captainTeam.id), '只有有空位的队长可以抽取候选卡。', 403)
    const count = drawnCards(state, captainTeam.id)
    if (body.expectedDraws != null) {
      requireRule(Number.isSafeInteger(body.expectedDraws) && body.expectedDraws >= 0 && body.expectedDraws <= count, '抽卡进度已变化，请刷新后再试。')
      if (body.expectedDraws < count) return
    }
    requireRule(count < state.cardLimit && state.cards[captainTeam.id].length > count * 3, '本回合的候选卡已抽完。')
    state.drawCounts[captainTeam.id] = count + 1
  } else if (state.phase === 'collect' && mode === 'card_recruitment' && action === 'nominate') {
    requireRule(captainTeam && Object.hasOwn(state.cards, captainTeam.id), '只有有空位的队长可以发出优先邀约。', 403)
    const draws = drawnCards(state, captainTeam.id)
    requireRule(draws || playerId === '', '请先抽取本队的候选卡。')
    requireRule(playerId === '' || (state.cards[captainTeam.id].slice(0, draws * 3).includes(playerId) && unassigned(playerId)),
      '请选择候选卡上的可用选手。', 400)
    state.nominations[captainTeam.id] = playerId
  } else if (state.phase === 'offers' && mode === 'card_recruitment' && action === 'accept') {
    requireRule(unassigned(id), '你已经在队伍中。', 403)
    requireRule(teamId === '' || (team && state.nominations[team.id] === id), '你没有收到该队的邀约。', 400)
    requireRule(Object.values(state.nominations).includes(id), '你没有需要回复的邀约。', 400)
    reply()
  } else {
    throw new RecruitmentError('当前阶段无法提交此操作。')
  }
}

async function updateRecruitment(round, roster, state, actor, body) {
  const { action, teamId } = body
  const admin = actor.role === 'admin'
  const { teams, members, players } = roster

  if (action === 'start' || action === 'repeat') {
    requireRule(admin, '只有管理员可以开始本轮组队。', 403)
    if (action === 'start' && state) return
    if (action === 'repeat') requireRule(state && state.cycle === body.cycle && ['review', 'free'].includes(state.phase), '请在本回合揭晓后开启下一回合。')
    const ranks = state?.ranks || (round.groupingMode === 'seat_challenge' ? await previousRanks(round) : {})
    const doorLimit = body.doorLimit ?? state?.doorLimit ?? null
    const cardLimit = body.cardLimit ?? state?.cardLimit ?? 1
    if (round.groupingMode === 'blind_door' && doorLimit !== null) {
      requireRule(Number.isSafeInteger(doorLimit) && doorLimit > 0, '开门次数须为正整数。', 400)
    }
    if (round.groupingMode === 'card_recruitment') {
      requireRule(Number.isSafeInteger(cardLimit) && cardLimit > 0, '抽卡次数须为正整数。', 400)
    }
    const { additions, seats, cards } = prepareRecruitment({
      mode: round.groupingMode, teams, members, players, ranks, requestedSeats: body.seats, cardLimit
    })
    const history = state?.history || []
    if (state && !history.length) history.push({ cycle: state.cycle, results: state.results })
    const initial = {
      _id: round.id, roundId: round.id, roundIndex: round.index, mode: round.groupingMode,
      phase: 'collect', cycle: (state?.cycle || 0) + 1, history, doorLimit, cardLimit,
      seats, cards, ranks, drawCounts: {}, responses: {}, captainPicks: {}, playerPicks: {}, nominations: {}, results: [],
      freeOpenedAt: state?.freeOpenedAt || (state?.phase === 'free' ? new Date().toISOString() : null)
    }
    await saveRosterChanges(round, initial, roster, additions)
    return
  }

  requireRule(state?.mode === round.groupingMode, '请先开始本轮组队。')
  requireRule(body.cycle === state.cycle || (body.cycle == null && state.cycle === 1), '组队回合已变化，请刷新后再试。')
  if (action === 'set-door-limit') {
    requireRule(admin && state.mode === 'blind_door' && state.phase === 'collect', '只有管理员可在盲选中修改开门次数。', 403)
    const limit = body.doorLimit
    requireRule(Number.isSafeInteger(limit) && limit > 0, '开门次数须为正整数。', 400)
    const submittedMax = Math.max(0, ...Object.values(state.captainPicks).map(picks => picks.length))
    requireRule(limit >= submittedMax, `本回合已有队长提交了 ${submittedMax} 人，调低前请先请队长更新名单。`)
    state.doorLimit = limit
    await saveRosterChanges(round, state, roster, [])
    return
  }
  if (action === 'advance') {
    requireRule(admin, '只有管理员可以推进组队阶段。', 403)
    requireRule(['collect', 'offers'].includes(state.phase) && body.phase === state.phase, '组队阶段已变化，请刷新后再试。')
    if (state.mode === 'card_recruitment' && state.phase === 'collect') {
      state.phase = 'offers'
      await getCollection('RoundRecruitment').replaceOne({ _id: state._id }, state)
      return
    }
    state.results = resolveRecruitment(state, teams, members, new Set(players.keys()))
    state.history.push({ cycle: state.cycle, results: state.results, progress: submissionProgress(state, roster) })
    state.phase = 'review'
    await saveRosterChanges(round, state, roster, state.results)
    return
  }

  if (action === 'open-free') {
    requireRule(admin, '只有管理员可以开放自由招募。', 403)
    requireRule(['review', 'free'].includes(state.phase), '请先完成揭晓。')
    state.phase = 'free'
    state.freeOpenedAt ||= new Date().toISOString()
    await saveRosterChanges(round, state, roster, [])
    return
  }

  if (action === 'join') {
    const id = actor.userId
    requireRule(state.phase === 'free' && players.has(id), '当前自由招募尚未开放。', 403)
    const membership = members.find(member => member.playerId === id)
    if (membership && membership.teamId === teamId) return
    requireRule(!membership, '你已经在队伍中。')
    const team = teams.find(item => item.id === teamId)
    requireRule(!team?.locked, '队伍已锁定，无法加入。', 403)
    requireRule(team && remaining(team, members) > 0, '该队暂时没有空位。')
    await saveRosterChanges(round, state, roster, [{ teamId, playerId: id }], true)
    return
  }

  if (action === 'finish') {
    requireRule(admin, '只有管理员可以结束补位。', 403)
    if (state.phase === 'completed') return
    requireRule(['review', 'free'].includes(state.phase), '请先完成揭晓。')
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
  async function handle(req, res, chat = false) {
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
        if (chat) return recruitmentChat(current, roster, state, req.user, released, req.method === 'POST' ? req.body : null)
        if (current.groupingMode === FLIP_RECRUITMENT) {
          state = state ? structuredClone(state) : createFlipRecruitment(current)
          const intentionsOpen = released || (state.phase === 'setup' && season?.id === current.seasonId
            && season.currentRound === current.index && ['preparation', 'captain_vote', 'concurrent'].includes(season.currentStage))
          const participant = req.user.role === 'admin' || roster.players.has(req.user.userId)
          const seeded = participant && intentionsOpen && state.phase !== 'completed' && seedFlipIntentions(state, roster)
          if (req.method === 'POST') {
            const changes = updateFlipRecruitment(state, roster, req.user, req.body, { released, intentionsOpen })
            await saveRosterChanges(current, state, roster, changes)
            if (changes.length) Object.assign(roster, await loadRoster(current))
            if (req.user.role === 'admin') {
              const { action, teamId, targetPlayerId } = req.body
              const detail = [action, teamId, targetPlayerId].filter(Boolean).join(' · ')
              logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TEAM_CHANGE, 'round',
                current.id, `翻牌选人 · ${detail}`)
            }
          } else if (seeded) {
            await saveRosterChanges(current, state, roster, [])
          }
          return recruitmentView(current, roster, state, req.user, released, {}, intentionsOpen)
        }
        if (req.method === 'POST') {
          requireRule(released, '请先在当前公演的并发行动中开放组队。')
          await updateRecruitment(current, roster, state, req.user, req.body)
          if (['start', 'repeat', 'advance', 'open-free', 'set-door-limit', 'finish'].includes(req.body.action)) {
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
  router.get('/', auth, (req, res) => handle(req, res))
  router.post('/', auth, (req, res) => handle(req, res))
  router.get('/chat', auth, (req, res) => handle(req, res, true))
  router.post('/chat', auth, (req, res) => handle(req, res, true))
  return router
}

function guardRecruitmentRosterWrite(resolveRound) {
  return async (req, res, next) => {
    try {
      const round = await resolveRound(req)
      if (!round?.seasonId) return next()

      await withRoundMutation(round, async () => {
        if (RECRUITMENT_MODES.includes(round.groupingMode) || RECRUITMENT_MODES.includes(req.body?.groupingMode)) {
          const state = await readRecruitment(round)
          if (req.user.role !== 'admin' || isRecruiting(state)) {
            res.status(409).json({ success: false, error: '请在本轮组队玩法中操作名单。', code: 'RECRUITMENT_ACTIVE' })
            return
          }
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
