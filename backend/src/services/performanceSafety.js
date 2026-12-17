const { SHOW_LABELS, formatError, rankShowTeamsForSafety } = require('./performanceFormat')

function readSafetyRules(rules = []) {
  return rules.map(rule => rule?.source === 'team_show_pk'
    ? { source: 'matchup', compareBy: 'team_show', teamIds: rule.teamIds }
    : rule)
}

function safetySourceLabel(source) {
  return source === 'overall' ? '公演总分' : SHOW_LABELS[source]
}

function requireSafetySource(source, shows) {
  if (source === 'overall') {
    if (!shows.some(show => show.enabled && (show.includeScore || show.rankBonuses.some(points => points > 0)))) {
      throw formatError('使用公演总分判定安全团前，请设置至少一个计入总榜的环节')
    }
  } else if (!shows.some(show => show.enabled && show.kind === source)) {
    throw formatError('安全规则引用的竞演环节须开启')
  }
}

function applyMatchupPlans(plans, previous) {
  if (!Array.isArray(plans) || plans.length > 200) throw formatError('最多可设置 200 场 PK')
  const reused = new Set()
  return plans.map(plan => {
    const { compareBy, teamCount, safeCount, dangerCount, previousIndex } = plan ?? {}
    if (plan?.teamIds !== undefined) throw formatError('请在 PK 对阵中选择参赛团')
    if (!Number.isInteger(teamCount) || teamCount < 2 || teamCount > 200) {
      throw formatError('每场 PK 须设置 2 至 200 个参赛团')
    }
    const existing = previous[previousIndex]
    if (previousIndex !== undefined && (!Number.isInteger(previousIndex) || !existing || reused.has(previousIndex))) {
      throw formatError('PK 场次有误，请重新载入赛制')
    }
    if (existing) reused.add(previousIndex)
    if (safeCount === 1 && dangerCount === 0 &&
        existing?.safeCount === undefined && existing?.teamIds.length === teamCount && existing.compareBy === compareBy) {
      return existing
    }
    return {
      source: 'matchup', compareBy, safeCount, dangerCount,
      teamIds: Array.from({ length: teamCount }, (_, seat) => existing?.teamIds[seat] ?? '')
    }
  })
}

function matchupQuotaError(teamCount, safeCount, dangerCount) {
  if (!Number.isInteger(safeCount) || !Number.isInteger(dangerCount) || safeCount < 0 || dangerCount < 0 ||
      safeCount + dangerCount < 1 || safeCount + dangerCount > teamCount) {
    return '每场 PK 须设置至少 1 个安全或危险名额，名额合计不能超过参赛团数'
  }
}

function normalizeSafetyRules(rules, shows) {
  if (!Array.isArray(rules) || rules.length > Object.keys(SHOW_LABELS).length + 1 + 200) {
    throw formatError('安全规则设置无效')
  }
  const seen = new Set()
  const groups = new Set()
  let matchCount = 0
  return readSafetyRules(rules).map(rule => {
    const source = rule?.source
    if (source === 'matchup') {
      const { compareBy, teamIds, safeCount, dangerCount } = rule
      requireSafetySource(compareBy, shows)
      if (!Array.isArray(teamIds) || teamIds.length < 2 || teamIds.length > 200 ||
          teamIds.some(id => typeof id !== 'string' || id !== id.trim())) {
        throw formatError('每场 PK 须设置 2 至 200 个队伍席位')
      }
      const selected = teamIds.filter(Boolean)
      if (new Set(selected).size !== selected.length) throw formatError('同一场 PK 不可重复选择队伍')
      if (++matchCount > 200) throw formatError('最多可设置 200 场 PK')
      if (selected.length === teamIds.length) {
        const group = JSON.stringify([compareBy, ...selected.sort()])
        if (groups.has(group)) throw formatError('同一成绩来源下，参赛队伍完全相同的 PK 只能设置一场')
        groups.add(group)
      }
      const hasQuotas = Object.hasOwn(rule, 'safeCount') || Object.hasOwn(rule, 'dangerCount')
      if (hasQuotas) {
        const error = matchupQuotaError(teamIds.length, safeCount, dangerCount)
        if (error) throw formatError(error)
      }
      return { source, compareBy, ...(hasQuotas && { safeCount, dangerCount }), teamIds }
    }
    if (seen.has(source) || !Number.isInteger(rule?.top) || rule.top < 1 || rule.top > 200) {
      throw formatError('每个排名来源只能设置一次，安全名次数须为 1 至 200 的整数')
    }
    requireSafetySource(source, shows)
    seen.add(source)
    return { source, top: rule.top }
  })
}

function snapshotMatchupSafety(source, scores, rules, teamsById) {
  const scoresByTeam = new Map(scores.map(row => [row.teamId, row]))
  const label = safetySourceLabel(source)
  const safeTeams = []
  const matchupResults = []
  let matchNumber = 0
  for (const rule of rules) {
    if (rule.source !== 'matchup') continue
    matchNumber++
    if (rule.compareBy !== source) continue
    const { teamIds, safeCount = 1, dangerCount = 0 } = rule
    if (teamIds.includes('')) {
      throw formatError(`PK 第 ${matchNumber} 场（${label}）尚未选齐队伍，请先完成对阵安排`, 409)
    }
    const entrants = teamIds.map(id => scoresByTeam.get(id))
    if (entrants.some(row => !Number.isFinite(row?.score) || !teamsById.get(row.teamId)?.players.length)) {
      throw formatError(`PK 第 ${matchNumber} 场的各队均须有${label}成绩，请检查对阵和参演名单`, 409)
    }
    entrants.sort((a, b) => b.score - a.score)
    const teams = []
    const dangerStart = entrants.length - dangerCount
    for (let first = 0; first < entrants.length;) {
      let end = first + 1
      while (end < entrants.length && entrants[end].score === entrants[first].score) end++
      const outcome = end <= safeCount ? 'safe' : first >= dangerStart ? 'danger' :
        first < safeCount || end > dangerStart ? 'tied' : 'unassigned'
      for (const { teamId, teamName, score } of entrants.slice(first, end)) {
        teams.push({ teamId, teamName, score, outcome })
        if (outcome !== 'safe') continue
        const reason = rule.safeCount === undefined
          ? { source, opponents: entrants.filter(team => team.teamId !== teamId).map(({ teamId, teamName }) => ({ teamId, teamName })) }
          : { source, matchNumber }
        safeTeams.push({
          teamId, teamName, playerIds: teamsById.get(teamId).players.map(player => player.id), reasons: [reason]
        })
      }
      first = end
    }
    matchupResults.push({ matchNumber, source, teams })
  }
  return { safeTeams, matchupResults }
}

function snapshotShowSafety(show, config, rankings, rules, teamsById) {
  const safeTeams = snapshotSafety(show.kind, rankings, rules, teamsById)
  if (rules.some(rule => rule.source === 'matchup' && rule.compareBy === show.kind)) {
    const scores = show.kind === 'team_show' ? show.stages : rankShowTeamsForSafety(show, config)
    const matchups = snapshotMatchupSafety(show.kind, scores, rules, teamsById)
    return { safeTeams: [...safeTeams, ...matchups.safeTeams], matchupResults: matchups.matchupResults }
  }
  return { safeTeams }
}

function snapshotSafety(source, rankings, rules, teamsById) {
  const rule = rules?.find(rule => rule.source === source)
  if (!rule) return []
  return rankings.filter(row => Number.isInteger(row.rank) && row.rank <= rule.top).map(row => ({
    teamId: row.teamId, teamName: row.teamName,
    playerIds: teamsById.get(row.teamId)?.players.map(player => player.id) ?? [],
    reasons: [{ source, rank: row.rank, ...(row.group ? { group: row.group } : {}) }]
  }))
}

function showSafety(format, admin = false) {
  const shows = format?.result?.shows ?? format?.stageResults ?? []
  const revealed = new Set(format?.revealed)
  const rows = shows.filter(show => admin || revealed.has(show.kind)).flatMap(show => show.safeTeams ?? [])
  if (admin || format?.published) rows.push(...(format?.result?.safeTeams ?? []))
  const teams = new Map()
  for (const row of rows) {
    const previous = teams.get(row.teamId)
    teams.set(row.teamId, previous ? {
      ...previous, playerIds: [...new Set([...previous.playerIds, ...row.playerIds])],
      reasons: [...previous.reasons, ...row.reasons]
    } : row)
  }
  return [...teams.values()]
}

module.exports = { readSafetyRules, applyMatchupPlans, normalizeSafetyRules, snapshotSafety, snapshotMatchupSafety, snapshotShowSafety, showSafety }
