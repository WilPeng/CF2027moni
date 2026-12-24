const { randomInt } = require('node:crypto')
const { getCollection } = require('../config/db')

const FLIP_RECRUITMENT = 'flip_recruitment'
const RECRUITMENT_MODES = ['blind_door', 'seat_challenge', 'card_recruitment', FLIP_RECRUITMENT]
const GROUPING_MODES = [
  'captain', 'song', 'captain_choice', 'random', 'balanced', 'captain_draft', 'free', ...RECRUITMENT_MODES
]

class RecruitmentError extends Error {
  constructor(message, status = 409) {
    super(message)
    this.status = status
  }
}

function requireRule(condition, message, status) {
  if (!condition) throw new RecruitmentError(message, status)
}

function readRecruitment(round) {
  return getCollection('RoundRecruitment').findOne({ _id: round.id }).then(state => {
    if (!state) return null
    // Existing rounds may already have choices or be in the former free-fill phase.
    return {
      cycle: 1, history: [], doorLimit: null, cardLimit: 1, drawCounts: {}, responses: {}, ...state,
      phase: state.phase === 'fill' ? 'free' : state.phase
    }
  })
}

function isRecruiting(state) {
  return Boolean(state && !['setup', 'completed'].includes(state.phase))
}

async function recruitmentProgressError(season, roundIndex, stage) {
  const progresses = roundIndex > season.currentRound ||
    (roundIndex === season.currentRound && ['performance', 'danger_confirm', 'elimination'].includes(stage))
  if (!progresses) return null
  const Round = require('../models/Round')
  const round = await Round.findOne({ seasonId: season.id, index: season.currentRound })
  if (!RECRUITMENT_MODES.includes(round?.groupingMode)) return null
  const state = await readRecruitment(round)
  return state?.mode === round.groupingMode && state.phase === 'completed'
    ? null : '请先在队伍管理中完成本轮组队玩法。'
}

function sample(values, count, choose = randomInt) {
  const pool = [...values]
  const drawn = []
  while (pool.length && drawn.length < count) {
    drawn.push(pool.splice(choose(pool.length), 1)[0])
  }
  return drawn
}

function prepareRecruitment({ mode, teams, members, players, ranks, requestedSeats, cardLimit = 1 }) {
  requireRule(teams.length, '请先配置本轮队伍。')
  const roster = new Map()
  const sizes = new Map(teams.map(team => [team.id, 0]))
  const captains = new Set()
  const additions = []
  for (const { playerId, teamId } of members) {
    requireRule(sizes.has(teamId) && players.has(playerId) && !roster.has(playerId), '请先在队伍管理中修正重复、无效或已淘汰的成员。')
    roster.set(playerId, teamId)
    sizes.set(teamId, sizes.get(teamId) + 1)
  }
  for (const team of teams) {
    if (mode !== 'seat_challenge') {
      requireRule(team.captainId, `请先为${team.name}指定队长。`)
    }
    if (team.captainId) {
      const currentTeam = roster.get(team.captainId)
      requireRule(players.has(team.captainId) && !captains.has(team.captainId) && (!currentTeam || currentTeam === team.id),
        `请检查${team.name}的队长是否在其他队伍或已淘汰。`)
      captains.add(team.captainId)
      if (!currentTeam) {
        requireRule(!team.locked, `请先解锁${team.name}并将队长加入队伍。`)
        additions.push({ teamId: team.id, playerId: team.captainId })
        roster.set(team.captainId, team.id)
        sizes.set(team.id, sizes.get(team.id) + 1)
      }
    }
    requireRule(sizes.get(team.id) <= team.maxMembers, `${team.name}已超过队伍容量。`)
  }
  const unassigned = [...players.keys()].filter(id => !roster.has(id))
  requireRule(unassigned.length || mode === FLIP_RECRUITMENT, '所有选手都已有队伍。请先留出参与招募的选手。')
  requireRule(teams.reduce((sum, team) => sum + team.maxMembers, 0) >= players.size, '总席位不足，请先调整队伍容量。')

  const seats = {}
  const cards = {}
  if (mode === 'seat_challenge') {
    requireRule(Object.keys(ranks).length, '满员席位挑战需要上一公已发布的个人喜爱度排名。')
    requireRule(Array.isArray(requestedSeats) && requestedSeats.length > 0, '请至少指定一个满员队伍的挑战席。', 400)
    for (const seat of requestedSeats) {
      const { teamId, playerId } = seat || {}
      const team = teams.find(item => item.id === teamId)
      requireRule(team && !team.locked && !Object.hasOwn(seats, teamId) && sizes.get(teamId) === team.maxMembers
        && roster.get(playerId) === teamId && !captains.has(playerId) && ranks[playerId],
      '每支未锁定的满员队伍只能指定一名有排名的非队长成员作为守席选手。', 400)
      seats[teamId] = playerId
    }
  }
  if (mode === 'card_recruitment') {
    for (const team of teams.filter(team => !team.locked && sizes.get(team.id) < team.maxMembers)) {
      cards[team.id] = sample(unassigned, 3 * cardLimit)
    }
  }
  return { additions, seats, cards }
}

function resolveRecruitment(state, teams, members, activeIds) {
  const assigned = new Set(members.map(member => member.playerId))
  const available = id => activeIds.has(id) && !assigned.has(id)
  const counts = new Map(teams.map(team => [team.id, members.filter(member => member.teamId === team.id).length]))
  const results = []
  for (const team of teams) {
    if (team.locked) continue
    const vacancies = team.maxMembers - counts.get(team.id)
    if (state.mode === 'blind_door') {
      if (!activeIds.has(team.captainId)) continue
      const matched = (state.captainPicks[team.id] || [])
        .filter(playerId => available(playerId) && state.playerPicks[playerId] === team.id)
        .slice(0, Math.max(0, vacancies))
      results.push(...matched.map(playerId => ({ teamId: team.id, playerId })))
    } else if (state.mode === 'seat_challenge') {
      const incumbentId = state.seats[team.id]
      if (vacancies !== 0 || !members.some(member => member.teamId === team.id && member.playerId === incumbentId)) continue
      const candidates = Object.keys(state.playerPicks)
        .filter(playerId => available(playerId) && state.playerPicks[playerId] === team.id
          && state.ranks[playerId] < state.ranks[incumbentId])
        .sort((a, b) => state.ranks[a] - state.ranks[b] || a.localeCompare(b))
      if (candidates.length) results.push({ teamId: team.id, playerId: candidates[0], incumbentId })
    } else {
      const playerId = state.nominations[team.id]
      if (vacancies > 0 && activeIds.has(team.captainId) && available(playerId) && state.playerPicks[playerId] === team.id) {
        results.push({ teamId: team.id, playerId })
      }
    }
  }
  return results
}

module.exports = {
  GROUPING_MODES, RECRUITMENT_MODES, FLIP_RECRUITMENT, RecruitmentError, requireRule, readRecruitment, isRecruiting,
  prepareRecruitment, resolveRecruitment, sample, recruitmentProgressError
}
