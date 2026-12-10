const assert = require('node:assert/strict')
const test = require('node:test')
const { computeAttrDelta, swapTensOnes } = require('../src/services/trainingDrawService')

test('swapTensOnes swaps the tens and ones digits only', () => {
  assert.equal(swapTensOnes(37), 73)
  assert.equal(swapTensOnes(73), 37)
  assert.equal(swapTensOnes(134), 143)
  assert.equal(swapTensOnes(100), 100)
  assert.equal(swapTensOnes(7), 70)
  assert.equal(swapTensOnes(0), 0)
})

test('swapDigitsAll swaps all three attributes at once', () => {
  const delta = computeAttrDelta(
    { effect: { swapDigitsAll: 1 } },
    { attributes: { vocal: 37, dance: 94, charm: 105 } }
  )
  assert.deepEqual(delta, { vocal: 36, dance: -45, charm: 45 })
})

test('swapDigits swaps exactly one random attribute', () => {
  const originalRandom = Math.random
  Math.random = () => 0.5
  try {
    const delta = computeAttrDelta(
      { effect: { swapDigits: 1 } },
      { attributes: { vocal: 37, dance: 94, charm: 105 } }
    )
    assert.deepEqual(delta, { vocal: 0, dance: -45, charm: 0 })
  } finally {
    Math.random = originalRandom
  }
})
