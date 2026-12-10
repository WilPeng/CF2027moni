const assert = require('node:assert/strict')
const { test } = require('node:test')
const { canEditShowTeamRatingRules } = require('../src/services/performanceMutation')

test('team rating rules stay editable during concurrent even after a pre-show settles', () => {
  const season = { currentRound: 2, currentStage: 'concurrent' }
  const format = { stageResults: [{ kind: 'pre_show' }], ruleInputs: { teamRatingRules: { default: [] } } }
  assert.equal(canEditShowTeamRatingRules(format, season, 2), true)
  assert.equal(canEditShowTeamRatingRules({ ...format, result: {} }, season, 2), false)
  assert.equal(canEditShowTeamRatingRules(format, { ...season, currentStage: 'performance' }, 2), false)
  assert.equal(canEditShowTeamRatingRules(
    { ballotSeed: 'restart-seed', stageResults: [] },
    { currentRound: 2, currentStage: 'performance' },
    2
  ), true)
})
