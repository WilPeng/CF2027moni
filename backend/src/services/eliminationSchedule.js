function isValidBallotOutcome(method, outcome) {
  return outcome === undefined || (method === 'ballot' && ['farewell', 'danger'].includes(outcome))
}

function normalizeEliminationSteps(input, teamCount) {
  if (!Array.isArray(input)) return null
  const validQuota = quota => Number.isSafeInteger(quota) && quota >= 1
  const steps = []
  for (const step of input) {
    if (!step || !validQuota(step.quota) || !isValidBallotOutcome(step.method, step.outcome)) return null
    if (step.kind === 'overall') {
      if (step.outcome !== undefined) return null
      steps.push({ kind: 'overall', quota: step.quota })
      continue
    }
    if (step.kind !== 'teams' || !['slots', 'team_show', 'overall'].includes(step.source) ||
        !['ballot', 'popularity', 'manual'].includes(step.method) || !Array.isArray(step.positions) ||
        !step.positions.length || step.positions.some(position =>
          !Number.isInteger(position) || position < 1 || position > teamCount)) return null
    steps.push({ kind: 'teams', source: step.source, positions: [...new Set(step.positions)].sort((a, b) => a - b),
      method: step.method, quota: step.quota, ...(step.outcome === 'danger' && { outcome: step.outcome }) })
  }
  return steps
}

function rankedTeamGroups(rows, score) {
  const groups = new Map()
  for (const row of rows) {
    const points = score(row)
    if (!row.teamId || !Number.isFinite(points)) continue
    if (!groups.has(points)) groups.set(points, new Set())
    groups.get(points).add(row.teamId)
  }
  return [...groups].sort(([left], [right]) => left - right).map(([, teams]) => [...teams])
}

function stageForRule(stages, rule) {
  return stages.find(stage => stage.ruleTeamId === rule.teamId && stage.stepIndex === rule.stepIndex)
}

function currentRules(plan) {
  return plan?.rules.filter(rule => rule.stepIndex === plan.schedule?.cursor) ?? []
}

function protectStageSurvivors(context, stages, cursor) {
  if (cursor === undefined) return context
  const decided = stages.filter(stage => stage.stepIndex !== undefined && stage.stepIndex < cursor).flatMap(stage => stage.players)
  const protectedIds = new Set(decided.filter(player => player.outcome === 'safe').map(player => player.playerId))
  const eliminatedIds = new Set(decided.filter(player => player.outcome === 'farewell').map(player => player.playerId))
  return { ...context, players: context.players.filter(player => !eliminatedIds.has(player.playerId)).map(player =>
    protectedIds.has(player.playerId) ? { ...player, eligible: false } : player) }
}

module.exports = { isValidBallotOutcome, normalizeEliminationSteps, rankedTeamGroups, stageForRule, currentRules, protectStageSurvivors }
