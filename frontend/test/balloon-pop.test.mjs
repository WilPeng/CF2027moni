import assert from 'node:assert/strict'
import test from 'node:test'
import { BALLOON_MAX_SCORE, BALLOON_SWEEP_LIMIT, getBalloonHits } from '../src/utils/balloonPop.ts'

test('a single shot can pop several balloons and registers them in flight order', () => {
  const hits = getBalloonHits(0)
  assert.equal(hits.length, BALLOON_MAX_SCORE)
  assert.deepEqual(hits.map(hit => hit.index), [1, 4, 7, 10, 13])
  assert.ok(hits.every((hit, index) => !index || hit.distance > hits[index - 1].distance))
  assert.deepEqual(getBalloonHits(BALLOON_SWEEP_LIMIT), [])
})

test('the aiming range offers every score without a path exceeding the score limit', () => {
  const scores = new Set()
  for (let angle = -BALLOON_SWEEP_LIMIT; angle <= BALLOON_SWEEP_LIMIT; angle += 0.1) {
    scores.add(getBalloonHits(angle).length)
  }
  assert.deepEqual([...scores].sort(), Array.from({ length: BALLOON_MAX_SCORE + 1 }, (_, count) => count))
})
