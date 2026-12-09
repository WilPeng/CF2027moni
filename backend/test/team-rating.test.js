const assert = require('node:assert/strict')
const { test } = require('node:test')
const { calcTeamRating, normalizeTeamRatingRules } = require('../src/services/teamRating')

const ctx = { memberRatings: ['B', 'B', 'B', 'A', 'A'] }
const count = (ratings, value) => ({ metric: 'countRating', ratings, op: '>=', value })
const allPlayed = count(['S', 'A', 'B'], 5)
const rules = [
  { teamRating: 'D', combine: 'all', conditions: [count(['C', 'D'], 4)] },
  { teamRating: 'S', combine: 'any', conditions: [count(['S'], 3), count(['S', 'A'], 5)] },
  { teamRating: 'A', combine: 'any', conditions: [allPlayed, count(['S', 'A'], 3)] },
  { teamRating: 'B', combine: 'any', conditions: [allPlayed, count(['S', 'A'], 2)] },
  { teamRating: 'C', combine: 'all', conditions: [count(['C', 'S', 'A', 'B', 'D'], 1)] }
]

test('three B and two A ratings hit the first matching OR rule', () => {
  const result = calcTeamRating(ctx, rules)
  assert.equal(result.teamRating, 'A')
  assert.equal(result.teamRatingRuleIndex, 3)
  assert.deepEqual(result.teamRatingRule, {
    scope: 'default',
    combine: 'any',
    conditions: [
      { ...allPlayed, actual: 5, matched: true },
      { ...count(['S', 'A'], 3), actual: 2, matched: false }
    ]
  })
})

test('a nonempty size override is applied before the common rules', () => {
  const overrides = [{ count: 2, ratings: ['A'], teamRating: 'S' }]
  const result = calcTeamRating(ctx, { default: rules, 5: overrides })
  assert.equal(result.teamRating, 'S')
  assert.equal(result.teamRatingRuleIndex, 1)
  assert.equal(result.teamRatingRule.scope, '5')

  const inherited = calcTeamRating(ctx, { default: rules, 5: [] })
  assert.equal(inherited.teamRating, 'A')
  assert.equal(inherited.teamRatingRule.scope, 'default')
})

test('mechanism rules are normalized consistently for storage and editing', () => {
  const normalized = normalizeTeamRatingRules({
    default: [
      { count: 2, ratings: ['C'], teamRating: 'D' },
      { combine: 'any', teamRating: 'A', conditions: [
        { metric: 'countRating', ratings: ['S', 'A', 'X'], op: '>=', value: '2' },
        { metric: 'avgCharm', ratings: ['S'], op: '?', value: '60' }
      ] }
    ],
    2: [{ count: 1, ratings: ['C'], teamRating: 'C' }],
    invalid: [{ count: 1, ratings: ['C'], teamRating: 'C' }]
  })

  assert.deepEqual(normalized, {
    default: [
      { combine: 'all', teamRating: 'D', conditions: [{ metric: 'countRating', ratings: ['C'], op: '>=', value: 2 }] },
      { combine: 'any', teamRating: 'A', conditions: [
        { metric: 'countRating', ratings: ['S', 'A'], op: '>=', value: 2 },
        { metric: 'avgCharm', ratings: [], op: '>=', value: 60 }
      ] }
    ],
    2: [{ combine: 'all', teamRating: 'C', conditions: [{ metric: 'countRating', ratings: ['C'], op: '>=', value: 1 }] }]
  })
  assert.equal(normalizeTeamRatingRules({ default: [] }), null)
  assert.equal(normalizeTeamRatingRules(null), null)
})
