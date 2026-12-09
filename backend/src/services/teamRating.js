const TEAM_RATING_TEXTS = { S: '超级完美', A: '完美', B: '正常', C: '翻车', D: '惨不忍睹' }
const TEAM_RATING_VALUES = ['S', 'A', 'B', 'C', 'D']
const TEAM_RATING_METRICS = ['countRating', 'teamScore', 'avgCharm', 'avgPerformance', 'avgVocal', 'avgDance']
const TEAM_RATING_OPS = ['>=', '<=', '>', '<', '=']

const DEFAULT_TEAM_RATING_RULES = [
  { count: 2, ratings: ['C'], teamRating: 'D' },
  { count: 1, ratings: ['C'], teamRating: 'C' },
  { count: 2, ratings: ['S'], teamRating: 'S' },
  { count: 2, ratings: ['S', 'A'], teamRating: 'A' },
  { count: 0, ratings: [], teamRating: 'B' }
]

function getTeamRatingRules(config, teamSize) {
  const bySize = Array.isArray(config) ? null : config?.[String(teamSize)]
  if (Array.isArray(bySize) && bySize.length) return { scope: String(teamSize), rules: bySize }
  const common = Array.isArray(config) ? config : config?.default
  return { scope: 'default', rules: Array.isArray(common) && common.length ? common : DEFAULT_TEAM_RATING_RULES }
}

function normalizeCondition(condition) {
  const metric = TEAM_RATING_METRICS.includes(condition?.metric) ? condition.metric : 'countRating'
  const ratings = metric === 'countRating'
    ? [...new Set((Array.isArray(condition?.ratings) ? condition.ratings : []).filter(rating => TEAM_RATING_VALUES.includes(rating)))]
    : []
  return {
    metric,
    ratings,
    op: TEAM_RATING_OPS.includes(condition?.op) ? condition.op : '>=',
    value: Number.isFinite(Number(condition?.value)) ? Number(condition.value) : 0
  }
}

function normalizeRule(rule) {
  if (Array.isArray(rule?.conditions)) {
    return {
      combine: rule.combine === 'any' ? 'any' : 'all',
      teamRating: TEAM_RATING_VALUES.includes(rule?.teamRating) ? rule.teamRating : 'B',
      conditions: rule.conditions.map(normalizeCondition)
    }
  }
  // 兼容旧格式：{ count, ratings, teamRating }
  const count = Number(rule?.count) || 0
  return {
    combine: 'all',
    teamRating: TEAM_RATING_VALUES.includes(rule?.teamRating) ? rule.teamRating : 'B',
    conditions: count > 0
      ? [{
          metric: 'countRating',
          ratings: [...new Set((Array.isArray(rule?.ratings) ? rule.ratings : []).filter(rating => TEAM_RATING_VALUES.includes(rating)))],
          op: '>=',
          value: count
        }]
      : []
  }
}

/**
 * 把任意历史格式（数组 / { count, ratings } / 新格式）整理成统一的规则对象。
 * 返回 null 表示没有任何可用规则。
 */
function normalizeTeamRatingRules(config) {
  if (config == null) return null
  const source = Array.isArray(config) ? { default: config } : config
  if (typeof source !== 'object') return null
  const normalized = {}
  for (const [scope, list] of Object.entries(source)) {
    if (!Array.isArray(list) || !list.length) continue
    if (scope !== 'default' && !/^[1-9]\d*$/.test(scope)) continue
    normalized[scope] = list.map(normalizeRule)
  }
  return Object.keys(normalized).length ? normalized : null
}

const compare = {
  '>=': (actual, value) => actual >= value,
  '<=': (actual, value) => actual <= value,
  '>': (actual, value) => actual > value,
  '<': (actual, value) => actual < value,
  '=': (actual, value) => actual === value
}

function evalCondition(condition, ctx) {
  const { metric } = condition
  const ratings = condition.ratings || []
  const op = condition.op || '>='
  const value = Number(condition.value) || 0
  const metrics = {
    teamScore: ctx.teamScore,
    avgCharm: ctx.avgCharm,
    avgPerformance: ctx.avgPerformance,
    avgVocal: ctx.avgVocal,
    avgDance: ctx.avgDance
  }
  const actual = metric === 'countRating'
    ? ctx.memberRatings.filter(rating => ratings.includes(rating)).length
    : (Object.hasOwn(metrics, metric) ? metrics[metric] ?? 0 : 0)
  const matched = Object.hasOwn(compare, op) && compare[op](actual, value)
  return { metric, ratings, op, value, actual, matched }
}

function calcTeamRating(ctx, config) {
  const { scope, rules } = getTeamRatingRules(config, ctx.memberRatings.length)
  for (const [index, raw] of rules.entries()) {
    const rule = normalizeRule(raw)
    const combine = rule.combine === 'any' ? 'any' : 'all'
    const conditions = rule.conditions.map(condition => evalCondition(condition, ctx))
    const matched = !conditions.length || (combine === 'any' ? conditions.some(c => c.matched) : conditions.every(c => c.matched))
    if (matched) {
      const teamRating = rule.teamRating || 'B'
      return {
        teamRating,
        teamRatingText: TEAM_RATING_TEXTS[teamRating],
        teamRatingRuleIndex: index + 1,
        teamRatingRule: { scope, combine, conditions }
      }
    }
  }
  return { teamRating: 'B', teamRatingText: TEAM_RATING_TEXTS.B, teamRatingRule: { scope } }
}

module.exports = {
  calcTeamRating,
  DEFAULT_TEAM_RATING_RULES,
  TEAM_RATING_TEXTS,
  TEAM_RATING_VALUES,
  TEAM_RATING_METRICS,
  TEAM_RATING_OPS,
  normalizeCondition,
  normalizeRule,
  normalizeTeamRatingRules
}
