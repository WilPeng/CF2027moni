const Round = require('../models/Round')
const RoundTeam = require('../models/RoundTeam')
const RoundTeamMember = require('../models/RoundTeamMember')
const RoundCaptain = require('../models/RoundCaptain')
const User = require('../models/User')
const { roundIds } = require('./performanceMutation')

async function loadRoster(round) {
  const scope = { roundId: { $in: roundIds(round) } }
  const [teams, members, captains] = await Promise.all([
    RoundTeam.find(scope), RoundTeamMember.find(scope), RoundCaptain.find(scope)
  ])
  const membersByTeam = new Map()
  for (const { teamId, playerId } of members) {
    if (!playerId) continue
    if (!membersByTeam.has(teamId)) membersByTeam.set(teamId, new Set())
    membersByTeam.get(teamId).add(playerId)
  }
  const captainByTeam = new Map(captains.map(captain => [captain.teamId, captain.playerId]))
  const roster = teams.sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map(team => {
    const captainId = team.captainId || captainByTeam.get(team.id) || null
    const memberIds = [...(membersByTeam.get(team.id) || [])]
    return {
      id: team.id, name: team.name, roundId: team.roundId, maxMembers: team.maxMembers,
      locked: team.locked, captainId, memberIds, storedCaptainId: team.captainId || null
    }
  })
  return { teams: roster, unlinkedCaptainIds: captains.filter(captain => !captain.teamId).map(captain => captain.playerId) }
}

async function loadPreviousTeamRoster(round) {
  const previousIndex = round.index - 1
  const previous = previousIndex > 0 && (
    await Round.findOne({ seasonId: round.seasonId, index: previousIndex }) ||
    await Round.findOne({ seasonId: round.seasonId, roundIndex: previousIndex })
  )
  const [current, historical] = await Promise.all([
    loadRoster(round),
    previous ? loadRoster({ id: previous.id, index: previousIndex }) : { teams: [], unlinkedCaptainIds: [] }
  ])
  const rosterIds = team => [...new Set([team.captainId, ...team.memberIds].filter(Boolean))]
  const previousCaptains = new Map()
  for (const team of historical.teams) {
    if (team.captainId) previousCaptains.set(team.captainId, team.name)
  }
  for (const id of historical.unlinkedCaptainIds) {
    if (id && !previousCaptains.has(id)) previousCaptains.set(id, null)
  }
  const playerIds = [...new Set([...historical.teams.flatMap(rosterIds), ...previousCaptains.keys()])]
  const users = playerIds.length ? await User.find({ id: { $in: playerIds } }) : []
  const userById = new Map(users.map(user => [user.id, user]))
  const players = playerIds.map(id => {
    const user = userById.get(id)
    return {
      id, name: user?.name || '未知选手',
      unavailable: !user || user.role === 'admin' ? '已不可用' : user.status === 'eliminated' ? '已淘汰' : null
    }
  })
  return {
    teams: current.teams,
    previousCaptains: Array.from(previousCaptains, ([id, teamName]) => ({ id, teamName })),
    previousTeams: historical.teams.map(team => ({
      id: team.id, name: team.name, captainId: team.captainId, memberIds: rosterIds(team)
    })).filter(team => team.memberIds.length),
    players
  }
}

function planRosterImport(teams, target, players) {
  const occupied = new Set([...target.memberIds, target.captainId].filter(Boolean))
  const elsewhere = new Set(teams.filter(team => team.id !== target.id)
    .flatMap(team => [...team.memberIds, team.captainId]))
  const conflicts = players.filter(player => elsewhere.has(player.id))
  if (conflicts.length) {
    return { error: `${conflicts.map(player => player.name).join('、')}已在其他队伍，请先处理归属。` }
  }
  if (new Set([...occupied, ...players.map(player => player.id)]).size > target.maxMembers) {
    return { error: '目标队伍空位不足，请调整容量或另选队伍。' }
  }
  const members = new Set(target.memberIds)
  return { addedIds: players.filter(player => !members.has(player.id)).map(player => player.id) }
}

module.exports = { loadPreviousTeamRoster, planRosterImport }
