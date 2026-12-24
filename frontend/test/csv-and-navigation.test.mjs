import assert from 'node:assert/strict'
import test from 'node:test'
import { parseCsv, csvInteger } from '../src/utils/csv.ts'
import { readPlayerRosterCsv, writePlayerRosterCsv } from '../src/utils/playerRosterCsv.ts'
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

test('player roster CSV round-trips attributes and all three kinds of login ownership', () => {
  const accounts = [
    { id: 'group', name: '共享账户, A', loginCode: 'shared-secret', playerIds: ['p1', 'p2'] },
    { id: 'p3', name: '独立选手', loginCode: '0012', playerIds: ['p3'], standalone: true }
  ]
  const players = [
    { id: 'p1', name: '王, "一"\n副标题', loginCode: 'old-code', attributes: { vocal: 0, dance: 27.5, charm: 999 } },
    { id: 'p2', name: '同账户选手' },
    { id: 'p3', name: '独立选手' },
    { id: 'p4', name: '未绑定选手' }
  ]
  const source = writePlayerRosterCsv(players, accounts)
  assert.ok(source.startsWith('\uFEFF'))
  assert.deepEqual(parseCsv(source)[0], parseCsv(writePlayerRosterCsv())[0])
  assert.doesNotMatch(source, /shared-secret|old-code/)
  const { entries, errors } = readPlayerRosterCsv(source, accounts)
  assert.deepEqual(errors, [])
  assert.deepEqual(entries.map(entry => entry.player.name), players.map(player => player.name))
  assert.deepEqual(entries.map(entry => entry.account?.id), ['group', 'group', undefined, undefined])
  assert.deepEqual(entries.map(entry => entry.player.loginCode), ['', '', '0012', ''])
  assert.deepEqual(entries[0].player.attributes, players[0].attributes)
})

test('player roster import keeps legacy columns and rejects invalid or ambiguous assignments', () => {
  const legacy = 'name,loginCode,role,status,vocal,dance,charm\n旧选手,0001,captain,eliminated,0,,50'
  assert.deepEqual(readPlayerRosterCsv(legacy, []).entries[0].player, {
    name: '旧选手', loginCode: '0001', role: 'captain', status: 'eliminated', attributes: { vocal: 0, dance: 30, charm: 50 }
  })

  const accounts = [
    { id: 'a', name: '同名账户' },
    { id: 'b', name: '同名账户' }
  ]
  const source = [
    '姓名,登录账户,登录账户 ID,独立登录码,Vocal',
    '选手甲,同名账户,b,,0',
    '选手乙,同名账户,,,0',
    '选手丙,,missing,,0',
    '选手丁,,a,123,0',
    '选手戊,,,,5abc'
  ].join('\n')
  const { entries, errors } = readPlayerRosterCsv(source, accounts)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].account.id, 'b')
  assert.deepEqual(errors, [
    '第 2 条选手记录：登录账户重名，请填写登录账户 ID',
    '第 3 条选手记录：登录账户不存在',
    '第 4 条选手记录：登录账户与独立登录码只能填写一项',
    '第 5 条选手记录：Vocal、Dance、Charm 必须填写有效数字'
  ])
})

test('player stage links use the viewed round and grouping mode', () => {
  const base = '/games/shengfeng2027'
  assert.equal(playerStagePath(base, 2, 'teaming', 'free'), base + '/player/round/2/free-team')
  assert.equal(playerStagePath(base, 4, 'teaming', 'song'), base + '/player/round/4/song-group')
  for (const mode of ['blind_door', 'seat_challenge', 'card_recruitment', 'flip_recruitment']) {
    assert.equal(playerStagePath(base, 3, 'teaming', mode), base + '/player/round/3/recruitment')
  }
  assert.equal(playerStagePath(base, 1, 'captain_vote'), base + '/player/round/1/captain')
})
