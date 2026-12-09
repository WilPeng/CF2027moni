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
      const { compareBy, teamIds } = rule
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
      return { source, compareBy, teamIds }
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
  let matchNumber = 0
  return rules.flatMap(rule => {
    if (rule.source !== 'matchup') return []
    matchNumber++
    if (rule.compareBy !== source) return []
    const { teamIds } = rule
    if (teamIds.includes('')) {
      throw formatError(`PK 第 ${matchNumber} 场（${label}）尚未选齐队伍，请先完成对阵安排`, 409)
    }
    const entrants = teamIds.map(id => scoresByTeam.get(id))
    if (entrants.some(row => !Number.isFinite(row?.score) || !teamsById.get(row.teamId)?.players.length)) {
      throw formatError(`PK 第 ${matchNumber} 场的各队均须有${label}成绩，请检查对阵和参演名单`, 409)
    }
    const [winner, runnerUp, ...others] = entrants.sort((a, b) => b.score - a.score)
    if (winner.score === runnerUp.score) return []
    const opponents = [runnerUp, ...others].map(({ teamId, teamName }) => ({ teamId, teamName }))
    return [{
      teamId: winner.teamId, teamName: winner.teamName,
      playerIds: teamsById.get(winner.teamId).players.map(player => player.id),
      reasons: [{ source, opponents }]
    }]
  })
}

function snapshotShowSafety(show, config, rankings, rules, teamsById) {
  const safeTeams = snapshotSafety(show.kind, rankings, rules, teamsById)
  if (rules.some(rule => rule.source === 'matchup' && rule.compareBy === show.kind)) {
    const scores = show.kind === 'team_show' ? show.stages : rankShowTeamsForSafety(show, config)
    safeTeams.push(...snapshotMatchupSafety(show.kind, scores, rules, teamsById))
  }
  return safeTeams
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

module.exports = { readSafetyRules, normalizeSafetyRules, snapshotSafety, snapshotMatchupSafety, snapshotShowSafety, showSafety }
