const { createHash } = require('node:crypto')
const { calcPlayerScore, rollPlayerRating } = require('./playerPerformanceScoring')
const { calcTeamRating } = require('./teamRating')
const { AUDIENCE_MODES, readGame, contestantInputs, voteForStages, showAbstainRange } = require('./showAudienceScoring')
const { SHOW_GAME_MODES } = require('./showStageGameConfig')
const { normalizeLineupStrategy, usesCaptainLineup, assertPkSingleStage, validateLineup } = require('./showLineupStrategy')

const SHOW_LABELS = {
  team_show: '团秀',
  x_show: 'X 秀',
  pre_show: '赛前秀',
  pk_show: 'PK 秀',
  captain_show: '队长秀'
}

function formatError(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

function readPoints(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 10000) {
    throw formatError(`${label}须为 0 至 10000 的数字`)
  }
  return Math.round(value * 100) / 100
}

function text(value, limit = 80) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

function normalizeShows(input) {
  if (!Array.isArray(input) || !['team_show', 'x_show', 'pre_show', 'pk_show'].every(kind => input.some(show => show?.kind === kind)) ||
      new Set(input.map(show => show?.kind)).size !== input.length ||
      !input.every(show => show && Object.hasOwn(SHOW_LABELS, show.kind))) {
    throw formatError('请提交团秀、X 秀、赛前秀和 PK 秀的配置')
  }
  if (!input.some(show => show.enabled === true)) throw formatError('请至少开启一个竞演环节')
  if (!input.some(show => show.kind === 'captain_show')) input = [...input, {
    kind: 'captain_show', enabled: false, includeScore: false, scoreSource: 'approval', winnerBonus: 0, tieAward: 'all', entries: []
  }]

  return input.map(show => {
    const label = SHOW_LABELS[show.kind]
    if (typeof show.enabled !== 'boolean' || typeof show.includeScore !== 'boolean' ||
        !['simulated', 'manual', ...AUDIENCE_MODES].includes(show.scoreSource) ||
        !['all', 'none'].includes(show.tieAward) || !Array.isArray(show.entries) || show.entries.length > 200) {
      throw formatError(`${label}设置无效`)
    }
    const { min, max } = showAbstainRange(show) ?? {}
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max > 1 || min > max) {
      throw formatError(`${label}的弃权概率区间须在 0% 至 100% 内，且下限不得高于上限`)
    }
    const gameMode = show.gameMode === 'none' ? null : show.gameMode ?? null
    if (gameMode !== null && !SHOW_GAME_MODES.includes(gameMode)) throw formatError(`${label}的小游戏无效`)
    const filmEnabled = show.filmEnabled ?? true
    if (typeof filmEnabled !== 'boolean') throw formatError(`${label}的小片开关无效`)
    const teamRankBy = show.teamRankBy ?? 'best'
    if (!['best', 'total'].includes(teamRankBy)) throw formatError(`${label}的队伍排名方式无效`)
    if (show.rankBonuses != null && (!Array.isArray(show.rankBonuses) || show.rankBonuses.length > 20)) {
      throw formatError(`${label}的名次奖励最多支持 20 个名次`)
    }
    const winnerBonus = readPoints(show.winnerBonus ?? 0, `${label}胜方加分`)
    const scoreMultiplier = show.scoreMultiplier === undefined ? 1 : show.scoreMultiplier
    if (typeof scoreMultiplier !== 'number' || !Number.isFinite(scoreMultiplier) || scoreMultiplier < 0.01 || scoreMultiplier > 100) {
      throw formatError(`${label}的总榜计分倍率须为 0.01 至 100`)
    }
    const rankBonuses = (show.rankBonuses ?? (winnerBonus > 0 ? [winnerBonus] : []))
      .map((points, index) => readPoints(points, `${label}第 ${index + 1} 名加分`))
    const lineupStrategy = normalizeLineupStrategy(show.kind, show.lineupStrategy, formatError)
    if (show.singleStagePerPlayer !== undefined && (show.kind !== 'pk_show' || typeof show.singleStagePerPlayer !== 'boolean')) {
      throw formatError('PK 秀单场参演限制无效')
    }
    const stageCount = lineupStrategy?.type === 'shared' && show.enabled ? 1 :
      show.kind === 'team_show' ? undefined : show.stageCount
    if (stageCount !== undefined && (!Number.isInteger(stageCount) || stageCount < 1 || stageCount > 200)) {
      throw formatError(`${label}的舞台数量须为 1 至 200 的整数`)
    }
    const entries = show.entries.map(entry => {
      const id = text(entry?.id, 100)
      const teamId = text(entry?.teamId, 100)
      if (!id || !Array.isArray(entry.playerIds) ||
          (!teamId && (stageCount === undefined || (entry.playerIds.length && !lineupStrategy))) ||
          entry.playerIds.length > 200 ||
          entry.playerIds.some(id => !text(id, 100) || id !== text(id, 100))) {
        throw formatError(`${label}有无效的舞台或参演名单`)
      }
      if (new Set(entry.playerIds).size !== entry.playerIds.length) throw formatError(`${label}的同一舞台重复选择了选手`)
      const selectedTeamIds = lineupStrategy?.type === 'balanced' ? entry.selectedTeamIds ?? [] : undefined
      if (selectedTeamIds !== undefined && (!Array.isArray(selectedTeamIds) ||
          selectedTeamIds.length > lineupStrategy.playersPerStage ||
          new Set(selectedTeamIds).size !== selectedTeamIds.length ||
          selectedTeamIds.some(id => !text(id, 100) || id !== text(id, 100)))) {
        throw formatError(`${label}的舞台队伍名额无效`)
      }
      return {
        id, teamId, playerIds: show.kind === 'team_show' ? [] : entry.playerIds,
        name: text(entry.name), group: text(entry.group) || '全场', songId: text(entry.songId, 100) || null,
        allowGuests: !lineupStrategy && entry.allowGuests === true,
        ...(selectedTeamIds?.length && { selectedTeamIds }),
        score: entry.score == null ? null : readPoints(entry.score, `${label}舞台分`)
      }
    })
    const key = show.kind === 'team_show' ? 'teamId' : 'id'
    if (new Set(entries.map(entry => entry[key])).size !== entries.length) throw formatError(`${label}有重复的舞台`)
    return {
      kind: show.kind, enabled: show.enabled, scoreSource: show.scoreSource,
      includeScore: show.includeScore, scoreMultiplier: Math.round(scoreMultiplier * 100) / 100,
      winnerBonus: rankBonuses[0] ?? 0,
      tieAward: show.tieAward, entries, abstainRange: { min, max },
      ...(stageCount !== undefined && { stageCount }),
      ...(lineupStrategy && { lineupStrategy }),
      ...(show.singleStagePerPlayer === true && { singleStagePerPlayer: true }),
      gameMode: AUDIENCE_MODES.includes(show.scoreSource) ? gameMode : null,
      filmEnabled, teamRankBy, rankBonuses
    }
  })
}

function showEntries(show, context) {
  if (show.lineupStrategy?.type === 'team') return show.entries.filter(entry => entry.teamId)
  if (usesCaptainLineup(show)) {
    const playerIds = context.teams.filter(team => team.players.some(player => player.id === team.captainId))
      .map(team => team.captainId)
    return show.entries.map(entry => ({ ...entry, playerIds }))
  }
  if (show.kind !== 'team_show') return show.entries
  const saved = new Map(show.entries.map(entry => [entry.teamId, entry]))
  return context.teams.filter(team => team.players.length).map(team => {
    const entry = saved.get(team.id)
    return {
      id: team.id, teamId: team.id, name: entry?.name || team.name,
      group: '全场', songId: team.songId, score: entry?.score ?? null,
      playerIds: team.players.map(player => player.id)
    }
  })
}

function byTeamName(a, b) {
  return String(a.teamName ?? '').localeCompare(String(b.teamName ?? ''), 'zh-CN', { numeric: true })
}

function rankBy(items, getScore, compareTies) {
  const sorted = [...items].sort((a, b) => getScore(b) - getScore(a) || (compareTies?.(a, b) ?? 0))
  let rank = 0
  return sorted.map((item, index) => {
    if (!index || getScore(item) !== getScore(sorted[index - 1])) rank = index + 1
    return { ...item, rank }
  })
}

function stageRandom(roundId, kind, entryId, playerId, purpose) {
  const key = JSON.stringify([roundId, kind, entryId, playerId, purpose])
  return createHash('sha256').update(key).digest().readUInt32BE() / 2 ** 32
}

function average(items, getValue) {
  return items.reduce((sum, item) => sum + getValue(item), 0) / items.length
}

function scoreStage(show, entry, context) {
  const label = SHOW_LABELS[show.kind]
  const team = context.teamsById.get(entry.teamId)
  const song = context.songsById.get(entry.songId)
  const shared = show.lineupStrategy && show.lineupStrategy.type !== 'team'
  const name = entry.name || (show.lineupStrategy ? song?.name : team?.name) || '第 ' + (show.entries.indexOf(entry) + 1) + ' 个舞台'
  const description = `${label}「${name}」`
  if (!team && !shared) throw formatError(`${description}尚未安排有效的参演队伍，请在组队页面安排`, 409)
  const castTeams = show.kind === 'team_show' ? [team] : context.teams
  const playerMap = new Map(castTeams.flatMap(owner => owner.players.map(player =>
    [player.id, { ...player, teamId: owner.id, teamName: owner.name }])))
  if (!entry.playerIds.length || entry.playerIds.some(id => !playerMap.has(id))) {
    throw formatError(`${description}缺少有效的参演名单，请核对本轮分组`, 409)
  }
  if ((entry.songId && !song) || (show.scoreSource === 'simulated' && !song)) {
    throw formatError(`请为${description}选择有效歌曲`, 409)
  }
  if (show.scoreSource === 'manual' && entry.score === null) {
    throw formatError(`请录入${description}的舞台分`, 409)
  }

  const audienceVoting = AUDIENCE_MODES.includes(show.scoreSource)
  const scoringSong = song ?? (audienceVoting ? { difficulty: 3 } : null)
  const members = entry.playerIds.map(id => {
    const player = playerMap.get(id)
    const identity = { playerId: id, playerName: player.name, teamId: player.teamId, teamName: player.teamName }
    if (!scoringSong) return { ...identity, playerScore: null, stageRating: null, performanceValue: null }
    const random = purpose => stageRandom(context.seed, show.kind, entry.id, id, purpose)
    const performanceValue = Math.floor(random('performance') * 21) - 5
    let rating = show.kind === 'team_show' ? context.teamShowRatings?.get(id) : undefined
    if (!rating) {
      const rolled = rollPlayerRating(player, scoringSong, () => random('rating'))
      rating = { rating: rolled.rating, roll: rolled.roll, snapshot: rolled }
    }
    const score = calcPlayerScore(player, scoringSong, performanceValue, rating, { silent: true })
    const result = { ...identity, performanceValue, ...score }
    if (audienceVoting) {
      result.targetId = JSON.stringify([entry.id, id])
      result.audienceInputs = contestantInputs(player, song, performanceValue, readGame(show, context, entry.id, id))
    }
    return result
  })
  const teamScore = scoringSong ? Math.round(average(members, member => member.playerScore)) : null
  const rating = scoringSong && calcTeamRating({
    teamScore, memberRatings: members.map(member => member.stageRating),
    avgCharm: Math.round(average(entry.playerIds, id => playerMap.get(id).attributes?.charm || 0)),
    avgVocal: Math.round(average(entry.playerIds, id => playerMap.get(id).attributes?.vocal || 0)),
    avgDance: Math.round(average(entry.playerIds, id => playerMap.get(id).attributes?.dance || 0)),
    avgPerformance: Math.round(average(members, member => member.performanceValue))
  }, context.teamRatingRules)

  return {
    id: entry.id, name, group: entry.group, teamId: shared ? '' : team.id, teamName: shared ? undefined : team.name,
    songId: song?.id ?? null, songName: song?.name ?? null, members,
    score: show.scoreSource === 'manual' ? entry.score : teamScore,
    teamRating: rating?.teamRating ?? null
  }
}

function bonusSchedule(show) {
  return show.rankBonuses ?? [show.winnerBonus ?? 0]
}

function weightedScore(score, show) {
  const multiplier = Math.round((show.scoreMultiplier ?? 1) * 100)
  return Math.round(Math.round(score * 100) * multiplier / 100) / 100
}

function stageCredits(stage, show) {
  const teams = new Map()
  for (const member of stage.members) {
    const teamId = member.teamId
    const credit = teams.get(teamId) ?? { teamId, teamName: member.teamName, score: 0, best: 0 }
    if (show.scoreSource === 'choice') {
      credit.score += member.votes
      credit.best = Math.max(credit.best, member.votes)
    }
    teams.set(teamId, credit)
  }
  const credits = [...teams.values()].sort((a, b) => a.teamId.localeCompare(b.teamId))
  if (show.scoreSource !== 'choice') {
    const cents = Math.round(stage.score * 100)
    const share = Math.floor(cents / credits.length)
    credits.forEach((credit, index) => {
      credit.score = (share + Number(index < cents % credits.length)) / 100
      credit.best = credit.score
    })
  }
  return credits
}

function rankTeamAwards(group, stages, show) {
  const grouped = new Map()
  for (const stage of stages) {
    for (const { teamId, teamName, score, best } of stage.credits) {
      const previous = grouped.get(teamId)
      const total = (previous?.total ?? 0) + Math.round(score * 100)
      if (!previous || best > previous.best) grouped.set(teamId, { teamId, teamName, stageId: stage.id, best, total })
      else previous.total = total
    }
  }
  const ranked = rankBy([...grouped.values()].map(({ best, total, ...team }) => ({
    ...team, score: show.teamRankBy === 'total' ? total / 100 : best
  })), team => team.score)
  const sameRankCount = new Map()
  for (const team of ranked) sameRankCount.set(team.rank, (sameRankCount.get(team.rank) ?? 0) + 1)
  const schedule = bonusSchedule(show)
  return ranked.map(team => ({
    ...team, group,
    bonusPoints: show.tieAward === 'all' || sameRankCount.get(team.rank) === 1 ? schedule[team.rank - 1] ?? 0 : 0
  }))
}

function stagesByGroup(stages) {
  const groups = new Map()
  for (const stage of stages) {
    if (!groups.has(stage.group)) groups.set(stage.group, [])
    groups.get(stage.group).push(stage)
  }
  return groups
}

function rankShowTeamsByGroup(show, config) {
  return [...stagesByGroup(show.stages)].flatMap(([group, stages]) => rankTeamAwards(group, stages, config))
}

function rankShowTeamsForSafety(show, config) {
  return rankTeamAwards('全场', show.stages, config)
}

function validateAudienceGroup(show, group, stages, label) {
  if (show.scoreSource !== 'choice') return
  const players = stages.flatMap(stage => stage.members.map(member => member.playerId))
  if (new Set(players).size !== players.length) {
    throw formatError(`${label}「${group}」的同一选手只能参加一个舞台，否则会在单选票上重复出现`, 409)
  }
}

function scoreCompetitionGroup(show, context, group, stages) {
  if (!AUDIENCE_MODES.includes(show.scoreSource)) {
    return { stages: rankBy(stages, stage => stage.score), ballots: [] }
  }
  if (show.kind === 'pk_show' && show.scoreSource !== 'approval') {
    const votes = stages.map(stage => voteForStages(show, context, group, [stage], rankBy, stage.id))
    return {
      stages: rankBy(votes.flatMap(vote => vote.stages), stage => stage.score),
      ballots: votes.map(vote => vote.ballot)
    }
  }
  validateAudienceGroup(show, group, stages, SHOW_LABELS[show.kind])
  const vote = voteForStages(show, context, group, stages, rankBy)
  return { stages: vote.stages, ballots: [vote.ballot] }
}

function calculateShow(show, context) {
  const label = SHOW_LABELS[show.kind]
  const entries = showEntries(show, context)
  assertPkSingleStage(show, entries, formatError)
  if (show.lineupStrategy) validateLineup(show, entries, context, formatError)
  if (!entries.length) throw formatError(`请为${label}安排舞台`, 409)

  const groups = stagesByGroup(entries.map(entry => scoreStage(show, entry, context)))
  const awardsByStage = show.kind === 'pk_show'
  const audienceVoting = AUDIENCE_MODES.includes(show.scoreSource)
  if (audienceVoting && (groups.size > 24 || entries.reduce((sum, stage) => sum + stage.playerIds.length, 0) > 250)) {
    throw formatError(`${label}的大众评审投票最多支持 24 组、250 个参演席位`, 409)
  }
  const stages = []
  const ballots = []
  const teamAwards = []
  for (const [group, groupStages] of groups) {
    if ((show.kind === 'pk_show' || bonusSchedule(show).some(points => points > 0)) &&
        new Set(groupStages.flatMap(stage => stage.members.map(member => member.teamId))).size < 2) {
      throw formatError(`${label}「${group}」至少需要两个队伍参演`, 409)
    }
    const scored = scoreCompetitionGroup(show, context, group, groupStages)
    ballots.push(...scored.ballots)
    const ranked = scored.stages
      .map(stage => ({ ...stage, credits: stageCredits(stage, show) }))
    const awards = awardsByStage ? ranked.flatMap(stage => rankTeamAwards(group, [stage], show))
      : rankTeamAwards(group, ranked, show)
    const bonusByStageAndTeam = new Map(awards.map(award => [JSON.stringify([award.stageId, award.teamId]), award.bonusPoints]))
    teamAwards.push(...awards)
    for (const stage of ranked) {
      const credits = stage.credits.map(credit => {
        return { ...credit, scorePoints: show.includeScore ? weightedScore(credit.score, show) : 0,
          bonusPoints: bonusByStageAndTeam.get(JSON.stringify([stage.id, credit.teamId])) ?? 0 }
      })
      stages.push({
        ...stage, credits, scorePoints: Math.round(credits.reduce((sum, credit) => sum + credit.scorePoints * 100, 0)) / 100,
        bonusPoints: Math.round(credits.reduce((sum, credit) => sum + credit.bonusPoints * 100, 0)) / 100
      })
    }
  }
  return {
    kind: show.kind, label, stages, scoreSource: show.scoreSource,
    ...(audienceVoting ? { ballots } : {}),
    ...(awardsByStage && { awardScope: 'stage' }),
    teamAwards
  }
}

function calculateFormat(shows, context, settledShows = []) {
  const enabled = shows.filter(show => show.enabled)
  const settled = new Map(settledShows.map(show => [show.kind, show]))
  const results = enabled.map(show => settled.get(show.kind) ?? calculateShow(show, context))
  const scored = enabled.some(show => show.includeScore || bonusSchedule(show).some(points => points > 0))
  const stageTeams = new Set(results.flatMap(show => show.stages.flatMap(stage =>
    (stage.credits ?? [stage]).map(credit => credit.teamId))))
  const totals = new Map(context.teams.filter(team => team.players.length || stageTeams.has(team.id)).map(team =>
    [team.id, { teamId: team.id, teamName: team.name, points: 0, breakdown: [] }]))
  for (const show of results) {
    for (const stage of show.stages) {
      for (const credit of stage.credits ?? [stage]) {
        const total = totals.get(credit.teamId)
        if (!total) throw formatError(`已结算的舞台「${stage.name}」参演队伍已变更，请恢复该队伍后再结算`, 409)
        const score = Math.round(credit.scorePoints * 100)
        const bonus = Math.round(credit.bonusPoints * 100)
        total.points += score + bonus
        total.breakdown.push({
          kind: show.kind, stageId: stage.id, stageName: stage.name, scorePoints: score / 100, bonusPoints: bonus / 100
        })
      }
    }
  }
  const standings = rankBy([...totals.values()], entry => entry.points, byTeamName).map(entry => ({
    ...entry, rank: scored ? entry.rank : null, points: entry.points / 100
  }))
  return { shows: results, standings, scored }
}

module.exports = {
  SHOW_LABELS, formatError, normalizeShows, showEntries, calculateShow, calculateFormat, weightedScore,
  byTeamName, rankBy, rankShowTeamsByGroup, rankShowTeamsForSafety
}
