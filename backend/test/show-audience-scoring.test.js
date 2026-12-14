const assert = require('node:assert/strict')
const { test } = require('node:test')
const { SHOW_LABELS, normalizeShows, calculateShow, calculateFormat, rankShowTeamsByGroup } = require('../src/services/performanceFormat')
const { approvalProbability } = require('../src/services/showAudienceScoring')
const { selectMatrixBallot, liveFormatStandings } = require('../src/services/performanceFormatReveal')

function player(id, attribute) {
  return { id, name: id, attributes: { vocal: attribute, dance: attribute, charm: attribute } }
}

function setup(options = {}) {
  const teams = [
    { id: 'a', name: 'A 团', players: [player('A1', 90), player('A2', 75)] },
    { id: 'b', name: 'B 团', players: [player('B1', 30)] },
    { id: 'c', name: 'C 团', players: [player('C1', 40)] }
  ]
  const entries = [
    { id: 'one', teamId: 'a', playerIds: ['A1', 'A2'] },
    { id: 'two', teamId: 'b', playerIds: ['B1'] },
    { id: 'three', teamId: 'c', playerIds: ['C1'] }
  ]
  const show = {
    kind: 'x_show', enabled: true, scoreSource: 'choice', includeScore: true, winnerBonus: 0,
    tieAward: 'all', rankBonuses: [20, 10], entries, ...options
  }
  const shows = normalizeShows(Object.keys(SHOW_LABELS).map(kind => ({
    ...show, kind, entries: kind === show.kind ? show.entries : [], enabled: kind === show.kind
  })))
  const context = {
    teams, teamsById: new Map(teams.map(team => [team.id, team])),
    songsById: new Map(), seed: 'test-show-seed', gameContributions: new Map()
  }
  return { show: shows.find(item => item.enabled), shows, context }
}

test('overall standings order tied and unrevealed teams by team name', () => {
  const { shows, context } = setup({ includeScore: false, winnerBonus: 0, rankBonuses: [] })
  const teams = [context.teams[2], context.teams[1], context.teams[0]]
  const reordered = { ...context, teams }
  const final = calculateFormat(shows, reordered)
  assert.deepEqual(final.standings.map(team => [team.teamId, team.rank, team.points]), [
    ['a', null, 0], ['b', null, 0], ['c', null, 0]
  ])
  const live = liveFormatStandings({ shows, revealed: [], scoreReveals: [], published: false }, teams)
  assert.deepEqual(live.standings.map(team => [team.teamId, team.rank]), [
    ['a', null], ['b', null], ['c', null]
  ])
})

test('show approval keeps the legacy probability formula and casts one independent ballot for each stage', () => {
  assert.equal(approvalProbability({ avgCharmPerf: 50, maxCharmPerf: 100, teamWeight: 0.8, eventVotes: 87 }, 100), 0.687)
  assert.equal(approvalProbability({ avgCharmPerf: 0, maxCharmPerf: 0, eventVotes: -100 }, 100), 0.05)

  const { show, context } = setup({ scoreSource: 'approval' })
  const result = calculateShow(show, context)
  assert.deepEqual(calculateShow(show, context), result)
  const ballot = result.ballots[0]
  assert.equal(ballot.seatCount, 1000)
  const approvalsPerSeat = Array(1000).fill(0)
  for (const [index, column] of ballot.columns.entries()) {
    const bytes = Buffer.from(ballot.votes[index], 'base64')
    assert.equal(bytes.length, 125)
    let yes = 0
    for (let seat = 0; seat < ballot.seatCount; seat++) {
      if (!(bytes[seat >> 3] & (1 << (seat & 7)))) continue
      approvalsPerSeat[seat]++
      yes++
    }
    assert.equal(yes, column.votes)
    assert.equal(yes, result.stages.find(stage => stage.id === column.id).score)
    assert.ok(column.probability >= 0.05 && column.probability <= 0.95)
  }
  assert.ok(approvalsPerSeat.some(yes => yes > 1))
})

test('personal choice has one vote or abstention per seat and ranks teams without duplicating awards', () => {
  const { show, shows, context } = setup({ gameMode: 'speed' })
  const key = JSON.stringify([show.kind, 'one', 'A1'])
  context.gameContributions.set(key, { mode: 'speed', score: 100 })
  const result = calculateFormat(shows, context)
  const pk = result.shows[0]
  const matrix = pk.ballots[0]
  assert.equal(matrix.votes.length, 1000)
  assert.equal(matrix.votes.filter(vote => vote === -1).length, matrix.abstentions)
  assert.ok(matrix.abstentions > 0)
  assert.equal(matrix.columns.reduce((sum, target) => sum + target.votes, matrix.abstentions), 1000)
  for (const [index, column] of matrix.columns.entries()) {
    assert.equal(matrix.votes.filter(vote => vote === index).length, column.votes)
    const stage = pk.stages.find(stage => stage.id === column.stageId)
    const member = stage.members.find(member => member.playerId === column.playerId)
    assert.equal(member.targetId, column.id)
    assert.equal(member.votes, column.votes)
    assert.equal(member.voteRank, column.rank)
    assert.equal(stage.score, stage.members.reduce((sum, member) => sum + member.votes, 0))
  }
  const a = pk.stages.find(stage => stage.teamId === 'a')
  assert.equal(a.members[0].weightBreakdown.gameSource, 'speed')
  assert.equal(a.members[1].weightBreakdown.gameSource, 'neutral')
  assert.equal(a.bonusPoints, 20)
  assert.equal(pk.teamAwards.filter(team => team.teamId === 'a').length, 1)
  assert.equal(result.standings[0].points, a.votes + 20)

  const withoutGame = calculateShow(show, { ...context, gameContributions: new Map() })
  const first = withoutGame.stages.find(stage => stage.id === 'one').members[0]
  assert.ok(Math.abs((a.members[0].voteWeight - first.voteWeight) - 0.02) < 1e-10)
  assert.ok(first.voteWeight > pk.stages.find(stage => stage.teamId === 'b').members[0].voteWeight)

  const aggregate = calculateShow({ ...show, teamRankBy: 'total' }, context)
  assert.equal(aggregate.teamAwards.find(team => team.teamId === 'a').score, a.votes)
  assert.equal(aggregate.teamAwards.filter(team => team.teamId === 'a').length, 1)
  assert.equal(aggregate.teamAwards.reduce((sum, team) => sum + team.bonusPoints, 0), 30)

  const reversed = calculateShow({ ...show, entries: [...show.entries].reverse() }, context)
  assert.deepEqual(
    Object.fromEntries(reversed.ballots[0].columns.map(column => [column.id, column.votes])),
    Object.fromEntries(matrix.columns.map(column => [column.id, column.votes]))
  )
})

test('X show can use a single vote between stages rather than individuals', () => {
  const { show, context } = setup({ kind: 'x_show', scoreSource: 'stage_choice', abstainRate: 0 })
  const result = calculateShow(show, context)
  const ballot = result.ballots[0]
  assert.equal(ballot.columns.length, 3)
  assert.equal(ballot.abstentions, 0)
  assert.equal(result.stages.reduce((sum, stage) => sum + stage.votes, 0), 1000)
  assert.ok(ballot.columns.every(column => !column.playerId && column.weight > 0))
  assert.ok(result.stages.every(stage => stage.members.every(member => member.votes === undefined)))
})

test('PK stages in the same group get independent 1000-seat ballots', () => {
  const entries = [
    { id: 'one', teamId: 'a', group: '决赛', playerIds: ['A1', 'B1'] },
    { id: 'two', teamId: 'a', group: '决赛', playerIds: ['A1', 'C1'] }
  ]
  const { show, context } = setup({ kind: 'pk_show', entries, abstainRange: { min: 0.1, max: 0.2 } })
  assert.throws(() => calculateShow({ ...show, singleStagePerPlayer: true,
    entries: show.entries.map((entry, index) => ({ ...entry, group: `第 ${index + 1} 组` })) }, context), /只能参加一个 PK 秀舞台/)
  context.teamsById.get('c').players = [player('C1', 175)]
  for (const scoreSource of ['choice', 'stage_choice']) {
    const config = { ...show, scoreSource }
    const result = calculateShow(config, context)
    assert.deepEqual(result.ballots.map(ballot => ballot.stageId), ['one', 'two'])
    assert.equal(result.ballots.reduce((sum, ballot) => sum + ballot.seatCount, 0), 2000)
    assert.notEqual(result.ballots[0].abstainRate, result.ballots[1].abstainRate)
    for (const [index, ballot] of result.ballots.entries()) {
      assert.equal(ballot.seatCount, 1000)
      assert.equal(ballot.votes.length, 1000)
      assert.equal(ballot.columns.reduce((sum, column) => sum + column.votes, ballot.abstentions), 1000)
      assert.ok(ballot.columns.every(column => column.stageId === ballot.stageId))
      const stage = result.stages.find(stage => stage.id === ballot.stageId)
      assert.equal(stage.score + ballot.abstentions, 1000)
      if (scoreSource === 'choice') {
        assert.deepEqual(ballot.columns.map(column => column.playerId), entries[index].playerIds)
        assert.ok(stage.members.some(member => member.voteRank === 1))
      } else {
        assert.equal(ballot.columns.length, 1)
        assert.equal(ballot.columns[0].id, stage.id)
      }
    }
    const firstOnly = calculateShow({ ...config, entries: [show.entries[0]] }, context)
    assert.deepEqual(result.ballots[0], firstOnly.ballots[0])
    const expectedBonuses = scoreSource === 'choice' ? [20, 10] : [20, 20]
    assert.equal(result.awardScope, 'stage')
    const awards = result.teamAwards.filter(award => award.teamId === 'a')
      .sort((a, b) => a.stageId.localeCompare(b.stageId))
    assert.deepEqual(awards.map(award => award.stageId), ['one', 'two'])
    assert.deepEqual(awards.map(award => award.bonusPoints), expectedBonuses)
    const bonusOnly = calculateFormat([{ ...config, includeScore: false }], context)
    const standing = bonusOnly.standings.find(team => team.teamId === 'a')
    assert.deepEqual(standing.breakdown.map(row => [row.stageId, row.scorePoints, row.bonusPoints])
      .sort(([a], [b]) => a.localeCompare(b)), [
      ['one', 0, expectedBonuses[0]], ['two', 0, expectedBonuses[1]]
    ])
    assert.equal(standing.points, expectedBonuses[0] + expectedBonuses[1])
    assert.equal(selectMatrixBallot(result, '决赛'), null)
    assert.equal(selectMatrixBallot(result, '决赛', 'two'), result.ballots[1])
  }
})

test('saved shared PK ballots remain readable by group', () => {
  const historicalBallot = { group: '全场', mode: 'choice', columns: [{ stageId: 'a' }, { stageId: 'b' }] }
  const saved = { kind: 'pk_show', ballots: [historicalBallot] }
  assert.equal(selectMatrixBallot(saved, '全场'), historicalBallot)
  assert.equal(selectMatrixBallot(saved, '全场', 'a'), null)
})

test('a PK show stage and its group safety ranking can include three teams', () => {
  const entries = [{ id: 'one', teamId: 'a', group: '三队对决', playerIds: ['A1', 'B1', 'C1'] }]
  const { show, context } = setup({ kind: 'pk_show', entries })
  const result = calculateShow(show, context)
  assert.equal(result.ballots[0].columns.length, 3)
  assert.deepEqual(result.teamAwards.map(team => team.teamId).sort(), ['a', 'b', 'c'])
  assert.deepEqual(rankShowTeamsByGroup(result, show).map(team => team.teamId).sort(), ['a', 'b', 'c'])
})

test('single-choice voting draws an abstention probability per group and reuses it with the same seed', () => {
  const abstainRange = { min: 0.1, max: 0.25 }
  const { show, context } = setup({ abstainRange })
  show.entries.push(...show.entries.map(entry => ({ ...entry, id: entry.id + '-second', group: '下一组' })))
  const result = calculateShow(show, context)
  assert.deepEqual(calculateShow(show, context), result)
  assert.equal(result.ballots.length, 2)
  assert.notEqual(result.ballots[0].abstainRate, result.ballots[1].abstainRate)
  for (const ballot of result.ballots) {
    assert.ok(ballot.abstainRate > abstainRange.min && ballot.abstainRate < abstainRange.max)
    assert.equal(ballot.votes.filter(vote => vote === -1).length, ballot.abstentions)
    assert.ok(Math.abs(ballot.columns.reduce((sum, column) => sum + column.probability, ballot.abstainRate) - 1) < 1e-10)
  }
  const rerun = calculateShow(show, { ...context, ballotSeed: 'different-ballot-seed' })
  assert.notEqual(rerun.ballots[0].abstainRate, result.ballots[0].abstainRate)
})

test('higher contestant attributes lower the group abstention probability in both single-choice modes', () => {
  const { show, context } = setup({ abstainRange: { min: 0.05, max: 0.25 } })
  const withAttributes = value => {
    const teams = context.teams.map(team => ({
      ...team, players: team.players.map(member => player(member.id, value))
    }))
    return { ...context, teams, teamsById: new Map(teams.map(team => [team.id, team])) }
  }
  for (const scoreSource of ['choice', 'stage_choice']) {
    const format = { ...show, scoreSource }
    const getRate = attribute => calculateShow(format, withAttributes(attribute)).ballots[0].abstainRate
    const lower = getRate(30)
    const higher = getRate(90)
    const advanced = getRate(140)
    assert.ok(lower > higher && higher > advanced)
    assert.ok(Math.abs((lower - higher) - 0.2 * 0.4 * (50 / 80 - 50 / 140)) < 1e-10)
    assert.ok(advanced >= 0.05 && lower <= 0.25)
  }
})

test('abstention ranges reject invalid bounds and preserve older fixed-rate ballots', () => {
  for (const abstainRange of [{ min: 0.3, max: 0.2 }, { min: -0.1, max: 0.2 }, { min: 0, max: 1.01 }, { min: 0.1 }, null]) {
    assert.throws(() => setup({ abstainRange }), /弃权概率区间/)
  }
  const abstainRate = 0.08
  const { show, context } = setup({ scoreSource: 'stage_choice', abstainRate })
  assert.deepEqual(show.abstainRange, { min: abstainRate, max: abstainRate })
  const legacy = { ...show, abstainRange: undefined, abstainRate }
  assert.deepEqual(calculateShow(legacy, context), calculateShow(show, context))
  const allAbstained = calculateShow({ ...show, abstainRange: { min: 1, max: 1 } }, context).ballots[0]
  assert.equal(allAbstained.abstentions, allAbstained.seatCount)
})

test('one choice group rejects duplicate appearances, while different groups may share contestants', () => {
  const { show, context } = setup()
  show.entries.push({ ...show.entries[0], id: 'second-appearance' })
  assert.throws(() => calculateShow(show, context), /单选票上重复出现/)
  show.entries.at(-1).group = '下一组'
  show.entries.push({ ...show.entries[1], id: 'another-opponent', group: '下一组' })
  const result = calculateShow(show, context)
  assert.equal(result.ballots.length, 2)
  assert.ok(result.ballots.every(ballot => ballot.seatCount === 1000))
})
