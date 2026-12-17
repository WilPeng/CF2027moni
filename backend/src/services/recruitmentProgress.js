function remaining(team, members) {
  if (team.locked) return 0
  return team.maxMembers - members.filter(member => member.teamId === team.id).length
}

function openDoors(state, team, members, unassignedCount) {
  if (remaining(team, members) <= 0) return 0
  return Math.min(unassignedCount, state?.doorLimit ?? remaining(team, members))
}

function canChallenge(state, playerId, teamId) {
  return state.ranks[playerId] < state.ranks[state.seats[teamId]]
}

function drawnCards(state, teamId) {
  return state.drawCounts?.[teamId] ?? (state.cardDraws?.includes(teamId) ? 1 : 0)
}

function submissionProgress(state, { players, teams, members }) {
  const assigned = new Set(members.map(member => member.playerId))
  const available = [...players.values()].filter(player => !assigned.has(player.id))
  const teamName = id => teams.find(team => team.id === id)?.name || '队伍'
  const name = id => players.get(id)?.name || '选手'
  const rows = []
  for (const team of teams.filter(team => players.has(team.captainId) && remaining(team, members) > 0)) {
    const playerId = team.captainId
    const base = { playerId, name: name(playerId), team: team.name }
    if (state.mode === 'blind_door') {
      const picks = state.captainPicks[team.id]
      rows.push({ ...base, task: '开门名单', status: picks ? (picks.length ? 'submitted' : 'passed') : 'pending',
        detail: picks?.map(name).join(' → ') || '' })
    }
    if (state.mode === 'card_recruitment') {
      const nominated = state.nominations[team.id]
      const submitted = Object.hasOwn(state.nominations, team.id)
      const draws = drawnCards(state, team.id)
      rows.push({ ...base, task: '抽卡邀约', status: submitted ? (nominated ? 'submitted' : 'passed') : draws ? 'progress' : 'pending',
        detail: [draws ? `已抽 ${draws} 张` : '', nominated ? `邀约 ${name(nominated)}` : ''].filter(Boolean).join(' · ') })
    }
  }
  for (const player of available) {
    const playerId = player.id
    const pick = state.playerPicks[playerId]
    const responded = Boolean(pick || state.responses?.[playerId])
    const base = { playerId, name: player.name }
    if (state.mode === 'card_recruitment') {
      if (state.phase !== 'offers') continue
      const nominations = teams.filter(team => state.nominations[team.id] === playerId)
      if (!nominations.length) continue
      rows.push({ ...base, task: '邀约回复', status: responded ? (pick ? 'submitted' : 'passed') : 'pending',
        detail: pick ? `接受 ${teamName(pick)}` : `来自 ${nominations.map(team => team.name).join('、')}` })
      continue
    }
    if (state.mode === 'seat_challenge' && !Object.keys(state.seats).some(id => canChallenge(state, playerId, id))) continue
    rows.push({ ...base, task: state.mode === 'blind_door' ? '敲门意向' : '挑战报名',
      status: responded ? (pick ? 'submitted' : 'passed') : 'pending', detail: pick ? teamName(pick) : '' })
  }
  return rows
}

module.exports = { remaining, openDoors, canChallenge, drawnCards, submissionProgress }
