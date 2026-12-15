function normalizeLineupStrategy(kind, strategy, fail) {
  if (strategy == null) return undefined
  const integer = (value, min) => Number.isInteger(value) && value >= min && value <= 200
  if (['pre_show', 'captain_show'].includes(kind) && strategy.type === 'shared') return { type: 'shared' }
  if (kind === 'x_show' && strategy.type === 'team' && integer(strategy.stagesPerTeam, 1) &&
      integer(strategy.playersPerStage, 1) && ['open', 'grouped'].includes(strategy.selection)) {
    const { type, stagesPerTeam, playersPerStage, selection } = strategy
    return { type, stagesPerTeam, playersPerStage, selection }
  }
  if (kind === 'pk_show' && strategy.type === 'balanced' && integer(strategy.playersPerStage, 2)) {
    return { type: 'balanced', playersPerStage: strategy.playersPerStage }
  }
  throw fail('额外秀的选歌与派人策略无效')
}

function usesCaptainLineup(show) {
  return show.kind === 'captain_show' && show.lineupStrategy?.type === 'shared'
}

function planError(show, teamCount) {
  const policy = show.lineupStrategy
  if (!policy) return ''
  if (policy.type === 'shared') return show.stageCount === 1 ? '' : '共演须配置 1 个舞台'
  if (!Number.isInteger(show.stageCount) || show.stageCount < 1) return '请配置舞台数量'
  if (!teamCount) return '请先配置本轮队伍数量'
  if (policy.type === 'team') {
    return show.stageCount < teamCount * policy.stagesPerTeam
      ? 'X 秀的曲目席位须覆盖每个队伍的舞台配额' : ''
  }
  if (policy.playersPerStage > teamCount || show.stageCount * policy.playersPerStage % teamCount !== 0) {
    return 'PK 秀每场人数不可超过队伍数，舞台总席位须能由各队均分'
  }
  return ''
}

function poolNumber(show, index) {
  const policy = show.lineupStrategy
  return policy?.type === 'team' && policy.selection === 'grouped' ? index % policy.stagesPerTeam + 1 : 0
}

function lineupTeamIds(show, entry, context) {
  switch (show.lineupStrategy.type) {
    case 'shared': return context.teams.filter(team => team.players.length).map(team => team.id)
    case 'team': return entry.teamId ? [entry.teamId] : []
    case 'balanced': return entry.selectedTeamIds ?? []
  }
}

function stageQuota(show, teamCount) {
  const policy = show.lineupStrategy
  if (policy.type === 'shared') return 1
  if (policy.type === 'team') return policy.stagesPerTeam
  return teamCount ? show.stageCount * policy.playersPerStage / teamCount : 0
}

function pkRosterError(show, context) {
  if (!show.singleStagePerPlayer || show.lineupStrategy?.type !== 'balanced') return ''
  if (planError(show, context.teamCount)) return ''
  const quota = stageQuota(show, context.teamCount)
  const team = context.teams.find(team => team.players.length > 0 && team.players.length < quota)
  return team ? `「${team.name}」需派出 ${quota} 位不同的选手，当前只有 ${team.players.length} 人` : ''
}

function assertPkSingleStage(show, entries, fail, updatedStage) {
  if (show.kind !== 'pk_show' || !show.singleStagePerPlayer) return
  if (updatedStage) {
    const otherPlayers = new Set(entries.filter(stage => stage.id !== updatedStage.id).flatMap(stage => stage.playerIds))
    const previousPlayers = new Set(entries.find(stage => stage.id === updatedStage.id)?.playerIds)
    if (updatedStage.playerIds.some(id => otherPlayers.has(id) && !previousPlayers.has(id))) {
      throw fail('每位选手只能参加一个 PK 秀舞台，请选择其他选手', 409)
    }
    return
  }
  const assigned = new Set()
  for (const stage of entries) {
    if (stage.playerIds.some(id => assigned.has(id))) throw fail('每位选手只能参加一个 PK 秀舞台，请先调整重复参演名单', 409)
    for (const id of stage.playerIds) assigned.add(id)
  }
}

function chosenStages(show, teamId, context) {
  return show.entries.filter(entry => lineupTeamIds(show, entry, context).includes(teamId))
}

function teamSongsReady(show, teamId, context) {
  const chosen = chosenStages(show, teamId, context)
  return !planError(show, context.teamCount) && chosen.length === stageQuota(show, context.teamCount) &&
    chosen.every(entry => entry.songId && context.songsById.has(entry.songId))
}

// Keep existing picks fixed. Find a complete matching for the remaining seats, moving
// tentative picks along alternating paths when the next team has no direct opening.
function canFillPkSeats(show, teamIds, context) {
  const quota = stageQuota(show, context.teamCount)
  const stageSize = show.lineupStrategy.playersPerStage
  const fixed = show.entries.map(entry => new Set(lineupTeamIds(show, entry, context)))
  const candidates = teamIds.map(id => fixed.flatMap((owners, stage) => owners.has(id) ? [] : [stage]))
  const remaining = fixed.map(owners => stageSize - owners.size)
  const tentative = fixed.map(() => new Set())

  function addSeat(team) {
    const viaStage = new Map()
    const fromTeam = new Map([[team, -1]])
    const queue = [team]
    for (const candidate of queue) {
      for (const stage of candidates[candidate]) {
        if (viaStage.has(stage) || tentative[stage].has(candidate)) continue
        viaStage.set(stage, candidate)
        if (tentative[stage].size < remaining[stage]) {
          let empty = stage
          while (empty !== -1) {
            const moved = viaStage.get(empty)
            tentative[empty].add(moved)
            empty = fromTeam.get(moved)
            if (empty !== -1) tentative[empty].delete(moved)
          }
          return true
        }
        for (const moved of tentative[stage]) {
          if (fromTeam.has(moved)) continue
          fromTeam.set(moved, stage)
          queue.push(moved)
        }
      }
    }
    return false
  }

  return candidates.every((stages, team) => {
    const missing = quota - (show.entries.length - stages.length)
    for (let seat = 0; seat < missing; seat++) if (!addSeat(team)) return false
    return missing >= 0
  })
}

function selectStage(show, entry, team, context, remove, fail) {
  const { teamCount } = context
  const { lineupStrategy: policy } = show
  const owners = lineupTeamIds(show, entry, context)
  const chosen = chosenStages(show, team.id, context)
  if (remove) {
    if (!owners.includes(team.id)) throw fail('本队尚未选择这个舞台', 409)
    const ownPlayers = new Set(team.players.map(player => player.id))
    if (chosen.some(stage => stage.playerIds.some(id => ownPlayers.has(id)))) {
      throw fail('请先清空本队在本秀的参演名单，再撤回选歌', 409)
    }
    if (policy.type === 'team') return { ...entry, teamId: '', playerIds: [] }
    const selectedTeamIds = owners.filter(id => id !== team.id)
    const remaining = new Set(selectedTeamIds.flatMap(id => context.teamsById.get(id)?.players.map(player => player.id) ?? []))
    return { ...entry, selectedTeamIds, playerIds: entry.playerIds.filter(id => remaining.has(id)) }
  }
  const problem = planError(show, teamCount)
  if (problem) throw fail(problem, 409)
  if (!entry.songId || !context.songsById.has(entry.songId)) throw fail('请等待管理员配置舞台曲目', 409)
  if (owners.includes(team.id)) return entry
  if (chosen.length >= stageQuota(show, teamCount)) throw fail('本队的选歌配额已用完', 409)
  if (show.singleStagePerPlayer && chosen.length >= team.players.length) throw fail('本队没有足够的不同选手参加更多 PK 秀舞台', 409)

  if (policy.type === 'team') {
    if (owners.length) throw fail('这个 X 秀舞台已被其他队伍选走', 409)
    const pool = poolNumber(show, show.entries.indexOf(entry))
    if (pool && chosen.some(stage => poolNumber(show, show.entries.indexOf(stage)) === pool)) {
      throw fail('本队在此选歌分区已有曲目', 409)
    }
    return { ...entry, teamId: team.id }
  }

  if (owners.length >= policy.playersPerStage) throw fail('这个 PK 秀舞台的队伍名额已满', 409)
  const updated = { ...entry, selectedTeamIds: [...owners, team.id] }
  const next = { ...show, entries: show.entries.map(stage => stage === entry ? updated : stage) }
  const teamIds = [...new Set(next.entries.flatMap(stage => lineupTeamIds(next, stage, context)))]
  if (teamIds.length > teamCount) throw fail('参演队伍已超过本轮配置数量', 409)
  while (teamIds.length < teamCount) teamIds.push(null)
  if (!canFillPkSeats(next, teamIds, context)) {
    throw fail('选择这场舞台后，剩余席位将无法由各队均分，请选择其他舞台', 409)
  }
  return updated
}

function castStage(show, entry, team, context, playerIds, fail) {
  const owners = lineupTeamIds(show, entry, context)
  if (!owners.includes(team.id)) throw fail('请先为本队确认该舞台', 403)
  const ownPlayers = new Set(team.players.map(player => player.id))
  const count = show.lineupStrategy.type === 'team' ? show.lineupStrategy.playersPerStage : 1
  if (!Array.isArray(playerIds) || new Set(playerIds).size !== playerIds.length ||
      (playerIds.length !== 0 && playerIds.length !== count)) {
    throw fail(`本队在该舞台须派出 ${count} 人，或清空本队名单`)
  }
  if (playerIds.some(id => !ownPlayers.has(id))) throw fail('请安排本队的本轮选手', 403)
  if (playerIds.length && !teamSongsReady(show, team.id, context)) {
    throw fail('请先确认本队在本秀的全部曲目，再安排参演选手', 409)
  }
  if (show.kind === 'x_show' && show.scoreSource === 'choice' && show.entries.some(stage =>
    stage !== entry && stage.group === entry.group && playerIds.some(id => stage.playerIds.includes(id)))) {
    throw fail('个人单选票的同一对阵组内，选手只能参加一个 X 秀舞台', 409)
  }
  const otherPlayers = new Set(owners.filter(id => id !== team.id)
    .flatMap(id => context.teamsById.get(id)?.players.map(player => player.id) ?? []))
  return { ...entry, playerIds: [...entry.playerIds.filter(id => otherPlayers.has(id)), ...playerIds] }
}

function validateLineup(show, entries, context, fail) {
  const teams = context.teams.filter(team => team.players.length)
  const problem = planError(show, context.teamCount)
  if (problem) throw fail(problem, 409)
  if (teams.length !== context.teamCount) throw fail('当前参演队伍数量与本轮组队配置不一致，请核对分组名单', 409)
  if (teams.some(team => !teamSongsReady(show, team.id, context))) throw fail('请先完成各队在本秀的曲目安排', 409)
  if (usesCaptainLineup(show) && teams.some(team => !team.players.some(player => player.id === team.captainId))) {
    throw fail('请先确认各参演队伍的本轮队长', 409)
  }

  const { type, playersPerStage } = show.lineupStrategy
  for (const entry of entries) {
    const owners = lineupTeamIds(show, entry, context)
    const expectedTeams = type === 'shared' ? teams.length : type === 'balanced' ? playersPerStage : 1
    const perTeam = type === 'team' ? playersPerStage : 1
    if (owners.length !== expectedTeams || entry.playerIds.length !== expectedTeams * perTeam ||
        owners.some(id => context.teamsById.get(id)?.players.filter(player => entry.playerIds.includes(player.id)).length !== perTeam)) {
      throw fail(`「${context.songsById.get(entry.songId)?.name ?? entry.name ?? '舞台'}」尚未按各队配额派齐选手`, 409)
    }
  }
}

module.exports = {
  normalizeLineupStrategy, usesCaptainLineup, planError, poolNumber, lineupTeamIds, stageQuota, pkRosterError, assertPkSingleStage,
  teamSongsReady, selectStage, castStage, validateLineup
}
