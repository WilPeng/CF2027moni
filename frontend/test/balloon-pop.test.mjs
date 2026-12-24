import assert from 'node:assert/strict'
import test from 'node:test'
import { BALLOON_COUNT, BALLOON_FIELD, BALLOON_SPACING, BALLOON_SWEEP_LIMIT, createBalloons, getBalloonHits, getBalloonScore } from '../src/utils/balloonPop.ts'

test('a single shot can pop several balloons and registers them in flight order', () => {
  const board = [
    { x: 208, y: 80, points: 2 }, { x: 194, y: 250, points: 1 },
    { x: 215, y: 140, points: 4 }, { x: 203, y: 160, points: 5 },
  ]
  const hits = getBalloonHits(0, board).map(hit => hit.index)
  assert.deepEqual(hits, [1, 3, 0])
  assert.equal(getBalloonScore(board, hits), 8)
  const miss = getBalloonHits(BALLOON_SWEEP_LIMIT, board)
  assert.deepEqual(miss, [])
  assert.equal(getBalloonScore(board, miss.map(hit => hit.index)), 0)
})

test('random boards vary and keep 32 separate balloons within the aiming range', () => {
  function seededRandom(state) {
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 2 ** 32
    }
  }
  const boards = [createBalloons(seededRandom(17)), createBalloons(seededRandom(23))]
  assert.notDeepEqual(boards[0], boards[1])
  for (const board of boards) {
    assert.equal(board.length, BALLOON_COUNT)
    assert.equal(getBalloonScore(board, board.map((_, index) => index)), 93)
    assert.deepEqual([...new Set(board.map(balloon => balloon.points))], [1, 2, 3, 4, 5])
    for (const [index, balloon] of board.entries()) {
      const { x, y } = balloon
      const angle = Math.atan2(x - BALLOON_FIELD.x, BALLOON_FIELD.y - y) * 180 / Math.PI
      assert.ok(Math.abs(angle) < BALLOON_SWEEP_LIMIT)
      assert.ok(getBalloonHits(angle, board).some(hit => hit.index === index))
      assert.ok(board.slice(0, index).every(target => Math.hypot(target.x - x, target.y - y) >= BALLOON_SPACING))
    }
  }
})
