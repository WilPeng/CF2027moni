import type {
  RatingMechanismRound,
  TeamRatingCondition,
  TeamRatingMetric,
  TeamRatingOperator,
  TeamRatingRule,
  TeamRatingRules,
  TeamRatingValue
} from '../types/performance'

export const TEAM_RATING_VALUES: TeamRatingValue[] = ['S', 'A', 'B', 'C', 'D']

// 与后端 DEFAULT_TEAM_RATING_RULES 保持一致，用于规则缺失时的试算兜底
export const SYSTEM_DEFAULT_TEAM_RATING_RULES: TeamRatingRule[] = [
  { combine: 'all', teamRating: 'D', conditions: [{ metric: 'countRating', ratings: ['C'], op: '>=', value: 2 }] },
  { combine: 'all', teamRating: 'C', conditions: [{ metric: 'countRating', ratings: ['C'], op: '>=', value: 1 }] },
  { combine: 'all', teamRating: 'S', conditions: [{ metric: 'countRating', ratings: ['S'], op: '>=', value: 2 }] },
  { combine: 'all', teamRating: 'A', conditions: [{ metric: 'countRating', ratings: ['S', 'A'], op: '>=', value: 2 }] },
  { combine: 'all', teamRating: 'B', conditions: [] }
]

export const TEAM_RATING_TEXT: Record<TeamRatingValue, string> = {
  S: '超级完美',
  A: '完美',
  B: '正常',
  C: '翻车',
  D: '惨不忍睹'
}

// 与公演工作台现有 t-tag 主题保持一致
export const TEAM_RATING_THEME: Record<TeamRatingValue, string> = {
  S: 'success',
  A: 'primary',
  B: 'warning',
  C: 'default',
  D: 'danger'
}

export const TEAM_RATING_METRIC_LABELS: Record<TeamRatingMetric, string> = {
  countRating: '成员评级人数',
  teamScore: '团队平均得分',
  avgCharm: '队伍平均魅力',
  avgPerformance: '平均发挥成绩',
  avgVocal: '队伍平均声乐',
  avgDance: '队伍平均舞蹈'
}

export const TEAM_RATING_METRIC_HINTS: Record<TeamRatingMetric, string> = {
  countRating: '统计本队成员中获得指定评级的数量',
  teamScore: '全队成员个人最终得分的平均值',
  avgCharm: '全队成员 charm 属性的平均值',
  avgPerformance: '全队成员本轮发挥成绩的平均值',
  avgVocal: '全队成员 vocal 属性的平均值',
  avgDance: '全队成员 dance 属性的平均值'
}

export const TEAM_RATING_METRIC_OPTIONS = (Object.keys(TEAM_RATING_METRIC_LABELS) as TeamRatingMetric[])
  .map(value => ({ value, label: TEAM_RATING_METRIC_LABELS[value], hint: TEAM_RATING_METRIC_HINTS[value] }))

export const TEAM_RATING_OPERATORS: { value: TeamRatingOperator; label: string; symbol: string }[] = [
  { value: '>=', label: '大于或等于', symbol: '≥' },
  { value: '<=', label: '小于或等于', symbol: '≤' },
  { value: '>', label: '大于', symbol: '>' },
  { value: '<', label: '小于', symbol: '<' },
  { value: '=', label: '等于', symbol: '=' }
]

export interface TeamRatingContext {
  memberRatings: string[]
  teamScore: number
  avgCharm: number
  avgPerformance: number
  avgVocal: number
  avgDance: number
}

export interface TeamRatingConditionResult {
  condition: TeamRatingCondition
  actual: number
  matched: boolean
  description: string
}

export interface TeamRatingEvaluation {
  rating: TeamRatingValue
  text: string
  scope: string
  ruleIndex: number | null
  rule: TeamRatingRule | null
  conditions: TeamRatingConditionResult[]
  detail: string
}

export function operatorSymbol(op: TeamRatingOperator | string): string {
  return TEAM_RATING_OPERATORS.find(item => item.value === op)?.symbol || '≥'
}

export function describeCondition(condition: TeamRatingCondition): string {
  const metric = condition.metric || 'countRating'
  const symbol = operatorSymbol(condition.op)
  if (metric === 'countRating') {
    const ratings = condition.ratings?.length ? condition.ratings.join(' / ') : '未选择评级'
    return `成员评级为 ${ratings} 的人数 ${symbol} ${condition.value}`
  }
  return `${TEAM_RATING_METRIC_LABELS[metric] || metric} ${symbol} ${condition.value}`
}

export function describeRule(rule: TeamRatingRule, index?: number): string {
  const prefix = index ? `规则 ${index}：` : ''
  if (!rule.conditions?.length) return `${prefix}无条件兜底 → ${rule.teamRating}（${TEAM_RATING_TEXT[rule.teamRating]}）`
  const joiner = rule.combine === 'any' ? ' 或 ' : ' 且 '
  return `${prefix}当 ${rule.conditions.map(describeCondition).join(joiner)} → ${rule.teamRating}（${TEAM_RATING_TEXT[rule.teamRating]}）`
}

export function cloneRules(rules: TeamRatingRules | null | undefined): TeamRatingRules {
  return JSON.parse(JSON.stringify(rules || {}))
}

export function ruleListForScope(rules: TeamRatingRules | null | undefined, scope: string): TeamRatingRule[] {
  if (!rules) return []
  if (scope === 'default') return rules.default || []
  const list = rules[scope]
  return Array.isArray(list) && list.length ? list : rules.default || []
}

export function countRuleScopes(rules: TeamRatingRules | null | undefined): { total: number; scopes: string[] } {
  if (!rules) return { total: 0, scopes: [] }
  const scopes = Object.keys(rules).filter(scope => Array.isArray(rules[scope]) && rules[scope].length > 0)
  return {
    total: scopes.reduce((sum, scope) => sum + rules[scope].length, 0),
    scopes
  }
}

function normalizeRuleForPreview(raw: TeamRatingRule | Record<string, unknown>): TeamRatingRule {
  const input = raw as Record<string, any>
  if (Array.isArray(input?.conditions)) {
    return {
      combine: input.combine === 'any' ? 'any' : 'all',
      teamRating: TEAM_RATING_VALUES.includes(input.teamRating) ? input.teamRating : 'B',
      conditions: input.conditions.map((condition: any) => ({
        metric: condition?.metric || 'countRating',
        ratings: Array.isArray(condition?.ratings)
          ? condition.ratings.filter((rating: unknown) => TEAM_RATING_VALUES.includes(rating as TeamRatingValue))
          : [],
        op: condition?.op || '>=',
        value: Number(condition?.value) || 0
      }))
    }
  }
  const count = Number(input?.count) || 0
  return {
    combine: 'all',
    teamRating: TEAM_RATING_VALUES.includes(input?.teamRating) ? input.teamRating : 'B',
    conditions: count > 0
      ? [{
          metric: 'countRating',
          ratings: Array.isArray(input?.ratings)
            ? input.ratings.filter((rating: unknown) => TEAM_RATING_VALUES.includes(rating as TeamRatingValue))
            : [],
          op: '>=',
          value: count
        }]
      : []
  }
}

function actualValue(condition: TeamRatingCondition, ctx: TeamRatingContext): number {
  if (condition.metric === 'countRating') {
    const ratings = condition.ratings || []
    return ctx.memberRatings.filter(rating => ratings.includes(rating as TeamRatingValue)).length
  }
  const value = (ctx as unknown as Record<string, number>)[condition.metric]
  return Number.isFinite(value) ? value : 0
}

function compare(actual: number, op: TeamRatingOperator, value: number): boolean {
  switch (op) {
    case '<=': return actual <= value
    case '>': return actual > value
    case '<': return actual < value
    case '=': return actual === value
    default: return actual >= value
  }
}

/**
 * 与后端 services/teamRating.js 保持一致的前端试算逻辑。
 * 规则按顺序匹配，第一条满足的规则生效；无匹配时回落 B。
 */
export function evaluateTeamRating(
  rules: TeamRatingRules | null | undefined,
  ctx: TeamRatingContext,
  teamSize = ctx.memberRatings.length || 1
): TeamRatingEvaluation {
  const sizeRules = rules?.[String(teamSize)]
  const scope = Array.isArray(sizeRules) && sizeRules.length ? String(teamSize) : 'default'
  const commonRules = Array.isArray(rules?.default) && rules.default.length
    ? rules.default
    : SYSTEM_DEFAULT_TEAM_RATING_RULES
  const list = (scope === 'default' ? commonRules : sizeRules!).map(rule => normalizeRuleForPreview(rule))

  for (const [index, rule] of list.entries()) {
    const conditionResults = (rule.conditions || []).map(condition => {
      const actual = actualValue(condition, ctx)
      return {
        condition,
        actual,
        matched: compare(actual, condition.op || '>=', Number(condition.value) || 0),
        description: describeCondition(condition)
      }
    })
    const matched = conditionResults.length === 0
      || (rule.combine === 'any'
        ? conditionResults.some(item => item.matched)
        : conditionResults.every(item => item.matched))
    if (!matched) continue
    const detail = !conditionResults.length
      ? `命中第 ${index + 1} 条兜底规则（无条件）。`
      : `命中第 ${index + 1} 条规则：${conditionResults
          .map(item => `${item.description}（实际 ${item.actual}${item.matched ? '，满足' : '，不满足'}）`)
          .join('；')}`
    return {
      rating: rule.teamRating,
      text: TEAM_RATING_TEXT[rule.teamRating],
      scope,
      ruleIndex: index + 1,
      rule,
      conditions: conditionResults,
      detail
    }
  }

  return {
    rating: 'B',
    text: TEAM_RATING_TEXT.B,
    scope,
    ruleIndex: null,
    rule: null,
    conditions: [],
    detail: '没有规则命中，结算时默认 B（正常）。'
  }
}

export function roundStatusLabel(round: Pick<RatingMechanismRound, 'index' | 'status' | 'settled'>): string {
  if (round.settled) return '已结算'
  if (round.status === 'active') return '进行中'
  if (round.status === 'completed') return '已完成'
  return '未开始'
}
