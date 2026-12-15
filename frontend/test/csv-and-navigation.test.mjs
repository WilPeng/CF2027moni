import assert from 'node:assert/strict'
import test from 'node:test'
import { parseCsv, csvInteger } from '../src/utils/csv.ts'
import { playerStagePath } from '../src/router/playerStage.ts'
import { latestPkRevealStage, orderedPkStages, pkStageName } from '../src/utils/pkShow.ts'
import { compareRevealedTeamVotes, revealReelDuration, revealedVoteSortValue, voteReelCycle, voteReelCycleDuration, voteReelLanding, voteReelPhase } from '../src/utils/voteRevealTiming.ts'

test('PK stages keep lineup order and follow the most recent stage reveal', () => {
  const first = { id: 'z', members: [{ visibility: { startsAt: { 2: 100 } } }] }
  const second = { id: 'a', members: [{ visibility: { startsAt: { 2: 200 } } }] }
  const stages = [second, first]
  const columns = [
    { kind: 'pre_show' },
    { kind: 'pk_show', stageId: first.id },
    { kind: 'pk_show', stageId: second.id }
  ]
  assert.deepEqual(orderedPkStages(stages, columns).map(stage => stage.id), ['z', 'a'])
  assert.equal(latestPkRevealStage({ scoreSource: 'choice', stages }), 'a')
  assert.equal(latestPkRevealStage({
    scoreSource: 'approval', stages: [{ ...first, visibility: { startsAt: { 0: 300 } } }, second]
  }), 'z')
  assert.equal(pkStageName({ name: 'A 团', teamName: 'A 团', songName: '日出' }), '《日出》')
})

test('vote ranking counts only revealed digits after their shared reel animation', () => {
  const start = 10000
  assert.equal(revealedVoteSortValue('·31', 3, undefined, start), 31)
  assert.equal(revealedVoteSortValue('4·1', 3, undefined, start), 401)
  assert.equal(revealedVoteSortValue('·31', 3, { 1: start }, start + revealReelDuration - 1), 1)
  assert.equal(revealedVoteSortValue('·31', 3, { 1: start }, start + revealReelDuration), 31)
  assert.equal(revealedVoteSortValue('···', 3, undefined, start), 0)
})

test('team vote ranking is shared by masked and full scores and waits for each reel', () => {
  const teams = [
    { teamId: 'b', teamName: '第10团', finalVotes: 920, revealTens: true },
    { teamId: 'a', teamName: '第2团', finalVotes: 120, revealTens: true },
    { teamId: 'c', teamName: '第3团', finalVotes: 403, revealHundreds: true, revealUnits: true }
  ]
  const maskedTeams = [{ ...teams[0], finalVotes: 20 }, { ...teams[1], finalVotes: 20 }, teams[2]]
  const order = (results, pending) => [...results].sort((a, b) => compareRevealedTeamVotes(a, b, pending)).map(team => team.teamId)
  const pending = new Set(['c:hundreds'])
  for (const results of [teams, maskedTeams]) {
    assert.deepEqual(order(results, pending), ['a', 'b', 'c'])
    assert.deepEqual(order(results, new Set()), ['c', 'a', 'b'])
  }
})

test('vote reels descend through zero and stop on the selected digit without reversing', () => {
  const step = voteReelCycleDuration / 10
  const displayed = Array.from({ length: 13 }, (_, index) =>
    voteReelCycle[Math.floor(voteReelPhase((index + 0.5) * step, 0))])
  assert.deepEqual(displayed, [9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 9, 8, 7])
  for (const phase of [0, 0.3, 3, 5.2, 9.99]) {
    for (const target of voteReelCycle) {
      const { to } = voteReelLanding(phase, target)
      assert.equal(voteReelCycle[to % 10], target)
      assert.ok(to - phase >= 10 && to - phase < 20)
    }
  }
})

test('song imports preserve multiline, quotes and zero', () => {
  const sheet = '\uFEFF歌名,歌手,基准Vocal\r\n"雨,雪","名字 ""A""\r\n副标题",0\r\n'
  const rows = parseCsv(sheet)
  assert.deepEqual(rows, [
    ['歌名', '歌手', '基准Vocal'],
    ['雨,雪', '名字 "A"\r\n副标题', '0'],
  ])
  assert.equal(csvInteger(rows[1][2], 30), 0)
  assert.equal(csvInteger('', 30), 30)
  assert.throws(() => parseCsv('歌名\n"未关闭'), /引号/)
})

test('player stage links use the viewed round and grouping mode', () => {
  const base = '/games/shengfeng2027'
  assert.equal(playerStagePath(base, 2, 'teaming', 'free'), base + '/player/round/2/free-team')
  assert.equal(playerStagePath(base, 4, 'teaming', 'song'), base + '/player/round/4/song-group')
  for (const mode of ['blind_door', 'seat_challenge', 'card_recruitment']) {
    assert.equal(playerStagePath(base, 3, 'teaming', mode), base + '/player/round/3/recruitment')
  }
  assert.equal(playerStagePath(base, 1, 'captain_vote'), base + '/player/round/1/captain')
})
