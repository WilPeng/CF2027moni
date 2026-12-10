import assert from 'node:assert/strict'
import test from 'node:test'
import { describeTrainingEffect } from '../src/utils/trainingEffects.ts'

test('digit swap effects are described as tens/ones exchange', () => {
  assert.deepEqual(describeTrainingEffect({ swapDigits: 1 }), ['随机一项十位与个位互换'])
  assert.deepEqual(describeTrainingEffect({ swapDigitsAll: 1 }), ['三项十位与个位互换'])
})

test('digit swap effects can combine with other bonuses', () => {
  assert.deepEqual(
    describeTrainingEffect({ vocal: 3, swapDigits: 1 }),
    ['声乐 +3', '随机一项十位与个位互换']
  )
})
