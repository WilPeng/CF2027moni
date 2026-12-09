function planTeamSetup(existingTeams, members, protectedTeamIds, teamSizes) {
  const teamByIndex = new Map(existingTeams.map(team => [team.index, team]))
  const membersByTeam = new Map()
  for (const member of members) {
    membersByTeam.set(member.teamId, (membersByTeam.get(member.teamId) || 0) + 1)
  }

  const removed = existingTeams.filter(team => team.index > teamSizes.length)
  for (const team of removed) {
    if (team.captainId || team.locked || membersByTeam.has(team.id) || protectedTeamIds.has(team.id)) {
      return { error: `${team.name} 已有成员或组队数据，无法直接移除。请调整队伍配置，或确认重建。` }
    }
  }

  const retained = teamSizes.map((maxMembers, index) => ({
    team: teamByIndex.get(index + 1), index: index + 1, maxMembers
  }))
  for (const { team, maxMembers } of retained) {
    if (team && (membersByTeam.get(team.id) || 0) > maxMembers) {
      return { error: `${team.name} 当前成员超过新容量，请先调整成员。` }
    }
  }

  return { retained, removed }
}

module.exports = { planTeamSetup }
