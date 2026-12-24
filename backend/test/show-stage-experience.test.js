const assert = require('node:assert/strict')
const { test } = require('node:test')
const { SHOW_GAME_MODES, calculateShowGame, showGameKey } = require('../src/services/showStageGame')
const { addShowFilms } = require('../src/services/showStageFilm')
const { draftGames, draftOrder } = require('../src/services/songDraft')

test('stage games normalize opposite score directions and draw random outcomes on the server', () => {
  const maximum = (_min, max) => max - 1
  assert.deepEqual(calculateShowGame('random', { value: 30 }, maximum), { value: 100, score: 100 })
  assert.deepEqual(calculateShowGame('strategy', { tier: 'safe', value: 99 }, maximum), { value: 50, score: 50 })
  assert.equal(calculateShowGame('reflex', { value: 9999 }).score, 0)
  assert.equal(calculateShowGame('reflex', { value: 150 }).score, 100)
  assert.equal(calculateShowGame('memory', { value: 65 }).score, 50)
  assert.equal(calculateShowGame('spot_diff', { value: 90 }).score, 0)
  assert.equal(calculateShowGame('bomb', { value: 4 }).score, 50)
  assert.equal(calculateShowGame('math', { value: 10 }).score, 50)
  assert.equal(calculateShowGame('speed', { value: 200 }).score, 100)
  assert.throws(() => calculateShowGame('pointer', { value: 101 }), /超出可提交/)
  assert.throws(() => calculateShowGame('strategy', { tier: 'another' }), /策略档位/)
  assert.notEqual(showGameKey('x_show', 'a', 'p'), showGameKey('x_show', 'b', 'p'))
  assert.notEqual(showGameKey('x_show', 'a', 'p'), showGameKey('pre_show', 'a', 'p'))
})

test('balloon games retain the raw count for rankings and scale it for stage scoring', () => {
  assert.ok(SHOW_GAME_MODES.includes('balloon_pop'))
  for (const [value, score] of [[0, 0], [4, 50], [6, 75], [8, 100], [32, 100]]) {
    assert.deepEqual(calculateShowGame('balloon_pop', { value }), { value, score })
  }
  for (const value of [-1, 1.5, 33, '4']) {
    assert.throws(() => calculateShowGame('balloon_pop', { value }), /超出可提交/)
  }
  const attempts = [{ teamId: 'miss', value: 0 }, { teamId: 'hit', value: 3 }]
  const ballot = { seed: 'balloons', teamIds: ['absent', 'miss', 'hit'], draft: { game: 'balloon_pop', attempts } }
  assert.deepEqual(draftOrder(ballot), [attempts[1], attempts[0], { teamId: 'absent', value: null }])
})

test('color-scored balloon games rank by the total points and use their own stage scale', () => {
  const game = 'balloon_pop_weighted'
  assert.ok(SHOW_GAME_MODES.includes(game))
  assert.equal(draftGames[game].direction, 'desc')
  for (const [value, score] of [[0, 0], [12, 50], [24, 100], [93, 100]]) {
    assert.deepEqual(calculateShowGame(game, { value }), { value, score })
  }
  for (const value of [-1, 2.5, 94, '12']) {
    assert.throws(() => calculateShowGame(game, { value }), /超出可提交/)
  }
  const attempts = [{ teamId: 'pink', value: 3 }, { teamId: 'gold', value: 5 }]
  const ballot = { seed: 'colors', teamIds: ['pink', 'gold'], draft: { game, attempts } }
  assert.deepEqual(draftOrder(ballot), [attempts[1], attempts[0]])
})

test('extra stage films use actual cast and applied training and keep snapshots stable', () => {
  const solo = { id: 'a', name: '独唱', members: [{ playerId: 'p1', playerName: '甲' }] }
  const duet = { id: 'b', name: '双人搭档', members: [...solo.members, { playerId: 'p2', playerName: '乙' }] }
  const context = {
    roundId: 'round-a', records: [
      { playerId: 'p1', attrDelta: { vocal: 5 }, cardType: 'vocal' },
      { playerId: 'not-in-cast', attrDelta: { dance: 100 }, cardType: 'dance' }
    ]
  }
  const shows = [{ kind: 'pre_show' }, { kind: 'pk_show', filmEnabled: false }, { kind: 'x_show' }]
  const result = { shows: [
    { kind: 'pre_show', stages: [solo] }, { kind: 'pk_show', stages: [solo] }, { kind: 'x_show', stages: [duet] }
  ] }
  const first = addShowFilms(result, shows, context)
  const soloFilm = first.shows[0].stages[0].film
  const duetFilm = first.shows[2].stages[0].film
  assert.match(soloFilm.heading, /^赛前秀/)
  assert.match(duetFilm.heading, /^X 秀/)
  assert.match(duetFilm.scenes[0].text, /甲和乙/)
  assert.equal(soloFilm.scenes.length, 3)
  assert.equal(first.shows[1].stages[0].film, undefined)
  assert.ok(!JSON.stringify(first).includes('attrDelta'))
  assert.deepEqual(addShowFilms(result, shows, context), first)
  assert.deepEqual(addShowFilms(first, shows, { ...context, records: [] }), first)
})
