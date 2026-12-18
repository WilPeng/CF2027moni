const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')

const binary = process.env.SF_TEST_MONGOD_BINARY
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2cAAAAASUVORK5CYII=', 'base64')

test('a round supports multiple audience stages with editable casts and isolated reveal progress', {
  skip: !binary,
  timeout: 45_000
}, async t => {
  const { MongoMemoryServer } = require('mongodb-memory-server')
  const mongo = await MongoMemoryServer.create({
    binary: { systemBinary: binary }, instance: { ip: '127.0.0.1', dbName: 'audience_stage_test' }
  })
  const adminCode = randomUUID()
  const playerCode = randomUUID()
  const gameId = 'shengfeng2027'
  process.env.MONGODB_URI = mongo.getUri('audience_stage_test')
  process.env.JWT_SECRET = randomUUID()
  process.env.SF_ADMIN_LOGIN_CODE = adminCode
  process.env.SF_SEED_DEMO_PLAYERS = 'false'
  const { start } = require('../src')
  const { getCollection, closeStore } = require('../src/config/db')
  let server
  t.after(async () => {
    if (server) await server.io.close()
    await closeStore()
    await mongo.stop()
  })
  server = await start(0)
  const api = `http://127.0.0.1:${server.server.address().port}/api/${gameId}`

  async function request(path, { method = 'GET', token, body, status = 200 } = {}) {
    const form = body instanceof FormData
    const response = await fetch(api + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body && !form ? { 'Content-Type': 'application/json' } : {})
      },
      body: body && (form ? body : JSON.stringify(body))
    })
    const payload = await response.json()
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(payload)}`)
    return payload.token || payload.data === undefined ? payload : payload.data
  }

  const season = await getCollection('Season').findOne({})
  const roundId = 'fixture-round'
  await getCollection('Round').insertOne({ id: roundId, index: 1, seasonId: season.id })
  await getCollection('User').insertMany(['alice', 'bob', 'carol'].map(id => ({
    id, name: id, role: 'player', loginCode: id === 'alice' ? playerCode : undefined, gameId
  })))
  await getCollection('SafeTeam').insertOne({ round: 1, teamId: 'safe', teamName: 'Safe' })
  await getCollection('RoundTeamMember').insertOne({ roundId, teamId: 'safe', playerId: 'carol' })
  await getCollection('RoundTeam').insertMany([
    { id: 'team', roundId, name: 'Team' }, { id: 'safe', roundId, name: 'Safe' }
  ])
  const rankings = [
    { playerId: 'alice', playerName: 'Alice', teamId: 'team', votes: 20, rank: 1 },
    { playerId: 'carol', playerName: 'Carol', teamId: 'safe', votes: 17, rank: 2 },
    { playerId: 'bob', playerName: 'Bob', teamId: 'team', votes: 11, rank: 3 }
  ]
  await getCollection('AudienceVoteSession').insertOne({ id: 'vote-session', roundId })
  await getCollection('PlayerPerformance').insertMany(rankings.map(({ playerId, playerName, teamId }) => ({
    roundId, playerId, playerName, teamId
  })))
  await getCollection('AudienceVote').insertMany(rankings.flatMap(({ playerId, votes }) =>
    Array.from({ length: votes }, () => ({ roundId, playerId }))
  ))

  const login = async code => request('/auth/login', { method: 'POST', body: { code } })
  const admin = { token: (await login(adminCode)).token }
  const player = { token: (await login(playerCode)).token }
  const base = '/audience-vote'
  const publicView = `${base}/reveal?roundId=round-1`
  const previewPath = `${base}/reveal/stage-preview?roundId=round-1`
  const portraitPath = `${base}/reveal-portrait/alice?roundId=round-1`
  const operation = (auth, body, status = 200) =>
    request(`${base}/reveal/stage`, { ...auth, method: 'POST', status, body: { roundId, ...body } })
  const release = (status = 200) =>
    request(`${base}/release`, { ...admin, method: 'POST', status, body: { roundId } })
  const portrait = new FormData()
  portrait.append('image', new Blob([png], { type: 'image/png' }), 'portrait.png')
  await request(portraitPath, { ...player, method: 'PUT', body: portrait, status: 403 })
  await request(portraitPath, { ...admin, method: 'PUT', body: portrait })
  assert.equal(await request(portraitPath, player), null)
  const beforeOpen = await request(publicView, player)
  assert.equal(beforeOpen.started, false)
  assert.equal(beforeOpen.stage, undefined)
  await request(previewPath, { ...player, status: 403 })
  const preview = await request(previewPath, admin)
  assert.deepEqual(preview.map(row => [row.playerId, row.teamId, row.teamName]), [
    ['alice', 'team', 'Team'], ['carol', 'safe', 'Safe'], ['bob', 'team', 'Team']
  ])
  assert.ok(preview[0].portraitVersion)
  assert.equal(preview[1].portraitVersion, null)

  const open = {
    action: 'open',
    stageId: 'stage-1',
    title: 'Team',
    players: [
      { playerId: 'bob', outcome: 'safe' },
      { playerId: 'alice', outcome: 'farewell' }
    ]
  }
  await operation(player, open, 403)
  await operation(admin, { ...open, players: [] }, 400)
  await operation(admin, { ...open, players: [open.players[0], open.players[0]] }, 400)
  await operation(admin, { ...open, players: [{ playerId: 'outsider', outcome: 'safe' }] }, 400)
  const published = await operation(admin, open)
  assert.equal(published.stage.title, 'Team')
  assert.deepEqual(published.stage.players.map(row => row.playerId), ['bob', 'alice'])
  assert.equal((await operation(admin, open)).stages.length, 1)
  await operation(admin, { ...open, stageId: 'stage-2' }, 409)
  const live = await request(publicView, player)
  assert.equal(live.stage.revealedCount, 0)
  assert.equal(live.stage.players.length, 2)
  assert.ok(live.stage.players.every(row => Object.keys(row).length === 0))
  assert.deepEqual(live.rows, [{ rank: 1 }, { rank: 2 }, { rank: 3 }])
  assert.equal(await request(portraitPath, player), null)
  await release(409)
  await operation(admin, { action: 'next', index: 1 }, 409)

  const configured = await operation(admin, {
    action: 'configure',
    players: [
      { playerId: 'alice', outcome: 'farewell' },
      { playerId: 'bob', outcome: 'safe' }
    ]
  })
  assert.deepEqual(configured.stage.players.map(row => row.playerId), ['alice', 'bob'])

  const click = { action: 'next', index: 0 }
  const replays = await Promise.all([operation(admin, click), operation(admin, click)])
  assert.ok(replays.every(result => result.stage.revealedCount === 1))
  const afterFirst = await request(publicView, player)
  assert.equal(afterFirst.stage.players[0].playerId, 'alice')
  assert.equal(afterFirst.stage.players[0].outcome, 'farewell')
  assert.equal(Object.hasOwn(afterFirst.stage.players[1], 'playerId'), false)
  assert.equal(Object.hasOwn(afterFirst.stage.players[1], 'outcome'), false)
  assert.equal((await request(portraitPath, player)).image, `data:image/png;base64,${png.toString('base64')}`)

  // 已揭晓的选手不能改顺序或改结果。
  await operation(admin, {
    action: 'configure',
    players: [
      { playerId: 'bob', outcome: 'safe' },
      { playerId: 'alice', outcome: 'farewell' }
    ]
  }, 409)

  await operation(admin, {
    action: 'next', stageId: 'stage-1', index: 1,
    players: [{ playerId: 'alice', outcome: 'farewell' }, { playerId: 'carol', outcome: 'safe' }]
  })
  const second = await operation(admin, {
    action: 'open', stageId: 'stage-2', title: '个人揭晓',
    players: [{ playerId: 'bob', outcome: 'danger' }]
  })
  assert.equal(second.stage.id, 'stage-2')
  assert.equal(second.stages[0].players[1].playerId, 'carol')
  await operation(admin, { ...click, stageId: 'stage-1' }, 409)
  await release(409)
  const roundView = await request(publicView, player)
  assert.deepEqual(roundView.stages.map(stage => [stage.title, stage.revealedCount]), [['Team', 2], ['个人揭晓', 0]])
  assert.deepEqual(roundView.stages[1].players, [{}])
  await operation(admin, { ...click, stageId: 'stage-2' })
  await release()
  const complete = await request(publicView, player)
  assert.equal(complete.released, true)
  assert.equal(complete.stage.players[0].playerId, 'bob')
  assert.equal(complete.stage.players[0].outcome, 'danger')
  assert.equal(complete.stages[0].players[1].outcome, 'safe')
  assert.equal(await getCollection('Elimination').countDocuments({}), 0)

  const legacyRoundId = 'legacy-round'
  await getCollection('Round').insertOne({ id: legacyRoundId, index: 2, seasonId: season.id })
  await getCollection('AudienceVoteSession').insertOne({
    id: 'legacy-session', roundId: legacyRoundId,
    reveal: { rankings, cells: {}, groups: [], stage: {
      revealedCount: 1, players: [{ playerId: 'alice', playerName: 'Alice', outcome: 'safe' }]
    } }
  })
  const legacyView = await request(`${base}/reveal?roundId=round-2`, player)
  assert.equal(legacyView.stages[0].title, '第 1 场')
  assert.equal(legacyView.stage.players[0].outcome, 'safe')
  const migrated = await request(`${base}/reveal/stage`, {
    ...admin, method: 'POST', body: {
      roundId: legacyRoundId, action: 'open', stageId: 'stage-2',
      playerIds: ['bob'], farewellIds: ['bob']
    }
  })
  assert.deepEqual(migrated.stages.map(stage => stage.revealedCount), [1, 0])
  assert.equal(migrated.stages[1].players[0].outcome, 'farewell')

  await t.test('stage elimination pauses a partial ranking and settles a tied team vote without PK', async () => {
    const managedId = 'managed-round'
    const bobCode = randomUUID()
    const carolCode = randomUUID()
    await getCollection('User').updateOne({ id: 'bob' }, { $set: { loginCode: bobCode } })
    await getCollection('User').updateOne({ id: 'carol' }, { $set: { loginCode: carolCode } })
    await getCollection('User').insertOne({ id: 'dana', name: 'Dana', role: 'player', gameId })
    const bob = { token: (await login(bobCode)).token }
    const carol = { token: (await login(carolCode)).token }
    await getCollection('Round').insertOne({ id: managedId, index: 3, seasonId: season.id, gameId })
    const standings = [{ teamId: 'bottom', teamName: 'Bottom', points: 15 }, { teamId: 'top', teamName: 'Top', points: 20 }]
    const managedRanking = [
      { playerId: 'dana', playerName: 'Dana', votes: 25, teamId: 'top', teamName: 'Top' },
      ...rankings.map(row => ({ ...row, teamId: 'bottom', teamName: 'Bottom' }))
    ].map((row, index) => ({ ...row, rank: index + 1 }))
    await getCollection('RoundTeamMember').insertMany(managedRanking.map(({ playerId, teamId }) => ({
      roundId: managedId, playerId, teamId
    })))
    await getCollection('RoundShowFormat').insertOne({
      _id: managedId, published: true, shows: [{ kind: 'team_show', teamRankBy: 'best' }],
      result: { scored: true, standings, shows: [{ kind: 'team_show',
        stages: standings.map(team => ({ id: team.teamId, credits: [{ ...team, score: team.points, best: team.points }] }))
      }] }
    })
    await getCollection('AudienceVoteSession').insertOne({
      id: 'managed-session', roundId: managedId,
      reveal: { rankings: managedRanking, cells: { playerName: [1] }, groups: [] }
    })
    const post = (path, body, auth = admin, status = 200) =>
      request(path, { ...auth, method: 'POST', status, body: { roundId: managedId, ...body } })
    const planPath = `${base}/reveal/elimination`
    const stagePath = `${base}/reveal/stage`
    const revealPath = `${base}/reveal?roundId=${managedId}`
    const setProgress = (round, stage, status = 200) =>
      request('/season/set', { ...admin, method: 'POST', body: { round, stage }, status })
    const planAction = (action, data = {}, auth = admin, status = 200) => post(planPath, { action, ...data }, auth, status)
    const bottom = { teamId: 'bottom' }
    const saveRule = (method, teamId = 'bottom', status = 200) =>
      planAction('saveRule', { teamId, metric: 'overall', quota: 1, method }, admin, status)
    const castVote = (voter, targetId, status = 200) => planAction('vote', { ...bottom, targetId }, voter, status)

    await setProgress(3, 'performance')
    assert.equal((await post('/season/next', {})).currentStage, 'elimination')
    const active = await planAction('start')
    assert.equal(active.phase, 'arranging')
    assert.deepEqual(active.bottomTeams, { team_show: ['bottom'], overall: ['bottom'] })
    assert.deepEqual((await request(revealPath, player)).rows.slice(0, 2), [{ rank: 1, playerName: 'Dana' }, { rank: 2 }])
    await post(`${base}/reveal`, { action: 'rank', rank: 2 }, admin, 409)
    await post(`${base}/release`, {}, admin, 409)
    await saveRule('manual', 'top', 409)
    const assigned = await planAction('saveRules', { teamIds: ['top', 'bottom'], metric: 'selected', method: 'manual', quota: 1 })
    assert.deepEqual(assigned.rules.map(rule => rule.teamId), ['top', 'bottom'])
    await planAction('removeRule', { teamId: 'top' })
    assert.equal((await saveRule('manual')).rules[0].resolution.missing, 1)
    assert.deepEqual((await saveRule('popularity')).rules[0].resolution.fixed, ['bob'])
    await saveRule('ballot')
    await planAction('openVote', bottom, player, 403)
    await planAction('openVote', bottom)
    await castVote(player, 'alice')
    await castVote(player, 'dana', 409)
    await castVote(player, 'bob')
    const liveTally = (await request(`${planPath}?roundId=${managedId}`, admin)).rules[0]
    assert.equal(liveTally.submitted, 1)
    assert.deepEqual(liveTally.counts, { alice: 0, bob: 1, carol: 0 })
    await castVote(bob, 'carol')
    await castVote(carol, 'alice')
    const self = await request(`${planPath}?roundId=${managedId}`, bob)
    assert.equal(self.ballots[0].myVote, 'carol')
    assert.equal(self.ballots[0].counts, undefined)
    const counted = await planAction('closeVote', bottom)
    assert.deepEqual(counted.rules[0].counts, { alice: 1, bob: 1, carol: 1 })
    assert.deepEqual(counted.rules[0].resolution.fixed, ['bob'])
    await planAction('setBallotOverride', { ...bottom, playerIds: ['alice'] }, player, 403)
    for (const playerIds of [['dana'], ['alice', 'bob'], undefined]) {
      await planAction('setBallotOverride', { ...bottom, playerIds }, admin, 409)
    }
    const adjusted = await planAction('setBallotOverride', { ...bottom, playerIds: ['carol'] })
    assert.deepEqual(adjusted.rules[0].ballots, counted.rules[0].ballots)
    assert.deepEqual(adjusted.rules[0].resolution.fixed, ['bob'])
    assert.deepEqual((await request(`${planPath}?roundId=${managedId}`, admin)).rules[0].ballotOverride, ['carol'])
    assert.equal((await request(`${planPath}?roundId=${managedId}`, player)).ballots[0].ballotOverride, undefined)
    const restored = await planAction('setBallotOverride', { ...bottom, playerIds: [] })
    assert.deepEqual(restored.rules[0].ballotOverride, [])
    await planAction('setBallotOverride', { ...bottom, playerIds: ['carol'] })
    await planAction('saveOrder', { ...bottom, order: ['carol', 'bob', 'alice'] })
    await post(stagePath, {
      action: 'open', stageId: 'stage-1', players: [{ playerId: 'bob', outcome: 'safe' }]
    }, admin, 409)
    const opening = { action: 'open', stageId: 'stage-1', ruleTeamId: 'bottom' }
    await post(stagePath, { ...opening, expectedBallotResult: ['bob'] }, admin, 409)
    const { stage } = await post(stagePath, { ...opening, expectedBallotResult: ['carol'] })
    assert.deepEqual(stage.players.map(row => row.outcome), ['farewell', 'safe', 'safe'])
    assert.deepEqual((await request(`${planPath}?roundId=${managedId}`, admin)).rules[0].stageResultIds, ['carol'])
    await planAction('setBallotOverride', { ...bottom, playerIds: [] }, admin, 409)
    await planAction('reopenVote', bottom, admin, 409)
    const publicCast = (await request(revealPath, player)).stage
    assert.equal(publicCast.showCast, true)
    assert.deepEqual(publicCast.players.map(row => row.playerId), ['carol', 'bob', 'alice'])
    assert.ok(publicCast.players.every(row => row.outcome === undefined))
    await post(stagePath, { action: 'configure', stageId: 'stage-1', players: [
      { playerId: 'alice', outcome: 'farewell' }, { playerId: 'bob', outcome: 'safe' }, { playerId: 'carol', outcome: 'safe' }
    ] }, admin, 409)
    await planAction('apply', {}, admin, 409)
    for (let index = 0; index < 3; index++) await post(stagePath, { action: 'next', stageId: 'stage-1', index })
    assert.equal((await request('/elimination?round=3', player)).length, 0)
    await post(stagePath, { action: 'open', stageId: 'stage-2', players: [{ playerId: 'dana', outcome: 'danger' }] })
    await post(stagePath, { action: 'next', stageId: 'stage-2', index: 0 })
    assert.equal((await planAction('apply')).phase, 'pk')
    await planAction('apply')
    const eliminated = await request('/elimination?round=3', player)
    assert.deepEqual(eliminated.map(row => [row.userId, row.reason]), [['carol', '团内投票淘汰']])
    assert.equal((await getCollection('User').findOne({ id: 'carol' })).status, 'eliminated')
    const queue = await request('/elimination/pk/queue?round=3', player)
    assert.deepEqual(queue.map(row => row.playerId), ['dana'])
    assert.equal(queue[0].popularityVotes, undefined)
    assert.equal((await planAction('finish')).phase, 'confirmed')
    assert.deepEqual(await request('/elimination/pk/queue?round=3', player), [])
    assert.equal(await getCollection('EliminationPk').countDocuments({ roundId: managedId }), 0)
    await setProgress(4, 'preparation', 409)
    const resumed = await post(`${base}/reveal`, { action: 'rank', rank: 2 })
    assert.deepEqual(resumed.rows.slice(0, 2), [{ rank: 1, playerName: 'Dana' }, { rank: 2, playerName: 'Alice', teamName: 'Bottom' }])
    await post(`${base}/release`, {})
    assert.equal((await request(revealPath, player)).released, true)
    await setProgress(4, 'preparation')
  })

  await t.test('ordered steps carry forward active danger selections and allow them in PK', async () => {
    const roundId = 'ordered-round'
    const roundIndex = 4
    await getCollection('Season').updateOne({ id: season.id }, { $set: { totalRounds: 5 } })
    await getCollection('Round').insertOne({ id: roundId, index: roundIndex, seasonId: season.id, teamCount: 3, gameId })
    const groups = [['a1', 'a2', 'a3'], ['b1', 'b2'], ['c1', 'c2']]
    const teams = groups.map((_, index) => ({ id: 'group-' + index, name: 'Group ' + index, index: index + 1, roundId }))
    const cast = groups.flatMap((ids, index) => ids.map(playerId => ({
      playerId, playerName: playerId, teamId: teams[index].id, teamName: teams[index].name
    })))
    const identities = new Map(cast.map(({ playerId }) => [playerId, randomUUID()]))
    await getCollection('User').insertMany(cast.map(({ playerId }) => ({
      id: playerId, name: playerId, role: 'player', loginCode: identities.get(playerId), gameId
    })))
    await getCollection('RoundTeam').insertMany(teams)
    await getCollection('RoundTeamMember').insertMany(cast.map(({ playerId, teamId }) => ({ roundId, playerId, teamId })))
    const asPlayer = async playerId => ({ token: (await login(identities.get(playerId))).token })
    const a1 = await asPlayer('a1')
    const a2 = await asPlayer('a2')
    const a3 = await asPlayer('a3')
    const b2 = await asPlayer('b2')
    const setupPath = '/admin/round/4/elimination-steps'
    const steps = [
      { kind: 'overall', quota: 1 },
      { kind: 'teams', source: 'slots', positions: [1, 2], quota: 1, method: 'ballot', outcome: 'danger' },
      { kind: 'overall', quota: 1 }
    ]
    assert.deepEqual((await request(setupPath, { ...admin, method: 'PUT', body: { steps } })).steps, steps)
    const standings = teams.map((team, index) => ({ teamId: team.id, teamName: team.name, points: 15 + index }))
    await getCollection('RoundShowFormat').insertOne({
      _id: roundId, published: true, revealed: ['team_show'], shows: [{ kind: 'team_show', teamRankBy: 'best' }],
      ratingReveals: [{ stageId: 'group-0', playerIds: ['a2'] }],
      result: { scored: true, standings, shows: [{ kind: 'team_show', label: '团秀',
        stages: standings.map(team => ({
          id: team.teamId, songName: 'Sample song', credits: [{ ...team, score: team.points, best: team.points }],
          members: cast.filter(member => member.teamId === team.teamId)
            .map(member => ({ ...member, stageRating: 'A', playerScore: 90, votes: 456 }))
        }))
      }] }
    })
    const orderedRanking = cast.map((member, index) => ({ ...member, votes: index + 1, rank: cast.length - index })).reverse()
    await getCollection('AudienceVoteSession').insertOne({
      id: 'ordered-session', roundId, reveal: { rankings: orderedRanking, cells: {}, groups: [] }
    })
    await request('/season/set', { ...admin, method: 'POST', body: { round: roundIndex, stage: 'elimination' } })
    const planPath = `${base}/reveal/elimination`
    const stagePath = `${base}/reveal/stage`
    const post = (path, body, auth = admin, status = 200) =>
      request(path, { ...auth, method: 'POST', status, body: { roundId, ...body } })
    const action = (action, data = {}, auth = admin, status = 200) => post(planPath, { action, ...data }, auth, status)
    const play = async (stageId, data) => {
      const { stage } = await post(stagePath, { action: 'open', stageId, ...data })
      for (let index = 0; index < stage.players.length; index++) await post(stagePath, { action: 'next', stageId, index })
      return stage.players
    }

    const started = await action('start')
    assert.deepEqual(started.manualDanger, [])
    assert.equal(started.manualDangerCandidates.find(row => row.playerId === 'c2').teamName, 'Group 2')
    const manualIds = ['b1', 'b2', 'c2']
    await action('saveManualDanger', { playerIds: manualIds, expectedIds: [] }, a2, 403)
    await action('saveManualDanger', { playerIds: ['unknown'], expectedIds: [] }, admin, 409)
    await action('saveManualDanger', { playerIds: ['c2', 'c2'], expectedIds: [] }, admin, 409)
    assert.deepEqual((await action('saveManualDanger', { playerIds: manualIds, expectedIds: [] }))
      .manualDanger.map(row => row.playerId), manualIds)
    await action('saveManualDanger', { playerIds: [], expectedIds: [] }, admin, 409)
    assert.deepEqual((await request(`${planPath}?roundId=${roundId}`, admin)).manualDanger.map(row => row.playerId), manualIds)
    assert.equal(Object.hasOwn(await request(`${planPath}?roundId=${roundId}`, a2), 'manualDanger'), false)
    await action('beginStep', { stepIndex: 1 }, admin, 409)
    await action('apply', {}, admin, 409)
    assert.deepEqual((await action('beginStep', { stepIndex: 0 })).schedule.active.resolution.fixed, ['a1'])
    await request(setupPath, { ...admin, method: 'PUT', body: { steps }, status: 409 })
    assert.deepEqual((await play('stage-1', { stepIndex: 0, overallStep: true })).map(row => row.playerId), ['a1'])
    await action('completeStep', { stepIndex: 0 })
    await action('completeStep', { stepIndex: 0 }, admin, 409)
    await post(stagePath, { action: 'reset', stageId: 'stage-1' }, admin, 409)
    const teamStep = await action('beginStep', { stepIndex: 1 })
    assert.deepEqual(teamStep.rules.map(rule => rule.teamId), ['group-0', 'group-1'])
    assert.deepEqual(teamStep.rules[0].voters, ['a2', 'a3'])
    const groupA = { teamId: 'group-0', stepIndex: 1 }
    const groupB = { teamId: 'group-1', stepIndex: 1 }
    await action('openVote', groupA)
    await action('openVote', groupB)
    assert.deepEqual((await request(`${planPath}?roundId=${roundId}`, a1)).ballots, [])
    const ballot = (await request(`${planPath}?roundId=${roundId}`, a2)).ballots[0]
    assert.equal(ballot.outcome, 'danger')
    assert.deepEqual(ballot.candidates.map(member => member.playerId), ['a2', 'a3'])
    assert.equal(ballot.candidates[0].performances[0].score, 90)
    assert.equal(ballot.candidates[1].performances[0].score, null)
    assert.equal(ballot.candidates[0].performances[0].votes, undefined)
    assert.equal(ballot.ballots, undefined)
    await action('vote', { ...groupA, targetId: 'a1' }, a2, 409)
    await action('vote', { ...groupA, targetId: 'a2' }, a1, 409)
    await action('vote', { ...groupA, targetId: 'a2' }, a2)
    await action('vote', { ...groupA, targetId: 'a3' }, a2)
    const closedA = await action('closeVote', groupA)
    assert.deepEqual(closedA.rules[0].ballots, [
      { voterId: 'a2', targetId: 'a3' }, { voterId: 'a3', targetId: 'a3', defaulted: true }
    ])
    assert.deepEqual(closedA.rules[0].counts, { a2: 0, a3: 2 })
    assert.equal((await request(`${planPath}?roundId=${roundId}`, a3)).ballots[0].myVoteDefaulted, true)
    await action('setBallotOverride', { ...groupA, playerIds: ['a2'] })
    const reopened = (await action('reopenVote', groupA)).rules[0]
    assert.equal(reopened.voteStatus, 'open')
    assert.deepEqual(reopened.ballots, [{ voterId: 'a2', targetId: 'a3' }])
    assert.deepEqual(reopened.ballotOverride, [])
    await action('vote', { ...groupA, targetId: 'a2' }, a2)
    await action('vote', { ...groupA, targetId: 'a2' }, a3)
    const recounted = (await action('closeVote', groupA)).rules[0]
    assert.deepEqual(recounted.counts, { a2: 2, a3: 0 })
    assert.deepEqual(recounted.resolution.fixed, ['a2'])
    await action('setBallotOverride', { ...groupA, playerIds: ['a3'] })
    await action('closeVote', groupB)
    assert.equal((await request(`${planPath}?roundId=${roundId}`, b2)).ballots[0].myVote, 'b2')
    assert.deepEqual((await play('stage-2', { ruleTeamId: 'group-0', stepIndex: 1 }))
      .map(row => [row.playerId, row.outcome]), [['a2', 'safe'], ['a3', 'danger']])
    await action('completeStep', { stepIndex: 1 }, admin, 409)
    await play('stage-3', { ruleTeamId: 'group-1', stepIndex: 1 })
    const completed = await action('completeStep', { stepIndex: 1 })
    assert.deepEqual(completed.schedule.completed[1].eliminated, [])
    assert.deepEqual(completed.schedule.completed[1].danger.map(row => row.playerId), ['a3', 'b1'])
    assert.deepEqual((await request('/elimination?round=4', admin)).map(record => record.userId), ['a1'])
    assert.deepEqual(await request('/elimination/pk/queue?round=4', admin), [])
    assert.deepEqual((await action('beginStep', { stepIndex: 2 })).schedule.active.resolution.fixed, ['a3'])
    await play('stage-4', { stepIndex: 2, overallStep: true })
    await action('completeStep', { stepIndex: 2 })
    await play('stage-5', { players: [{ playerId: 'c1', outcome: 'danger' }] })
    await action('saveManualDanger', { playerIds: ['a3'], expectedIds: manualIds }, admin, 409)
    await action('apply')
    await action('saveManualDanger', { playerIds: [], expectedIds: manualIds }, admin, 409)
    const records = await request('/elimination?round=4', admin)
    assert.deepEqual(records.map(record => record.userId).sort(), ['a1', 'a3'])
    const queue = await request('/elimination/pk/queue?round=4', admin)
    assert.deepEqual(queue.map(row => [row.playerId, row.teamId]), [
      ['b1', 'group-1'], ['b2', 'group-1'], ['c1', 'group-2'], ['c2', 'group-2']
    ])
    const playerQueue = await request('/elimination/pk/queue?round=4', a2)
    assert.deepEqual(playerQueue.map(row => row.playerId), ['b1', 'b2', 'c1', 'c2'])
    assert.ok(playerQueue.every(row => !Object.hasOwn(row, 'popularityVotes')))
    await post('/elimination/danger/pk-size', { round: 4, pkSize: 2 })
    const pk = await post('/elimination/pk/start', { round: 4, challengerId: 'b1', opponentIds: ['b2'], attribute: 'vocal' })
    assert.equal(pk.status, 'voting')
    await post(`/elimination/pk/${pk.id}/revoke`, {})
    await action('finish')
    const privateRanking = await request(`${base}/reveal?roundId=${roundId}`, a2)
    assert.ok(privateRanking.rows.every(row => !Object.hasOwn(row, 'votes')))
  })

  await t.test('a team can reveal its stage outcomes during the show while personal popularity stays private', async () => {
    const roundId = 'live-show-round'
    const round = 5
    const teamIds = ['late-team', 'lead-team']
    const cast = [['live-alice', 'live-bob'], ['live-carol']]
    await getCollection('Season').updateOne({ id: season.id }, { $set: { currentRound: round, currentStage: 'preparation' } })
    await getCollection('Round').insertOne({ id: roundId, index: round, seasonId: season.id, teamCount: 2, gameId })
    await getCollection('User').insertMany(cast.flat().map(id => ({
      id, name: id, role: 'player', loginCode: id, gameId
    })))
    await getCollection('RoundTeam').insertMany(teamIds.map((id, index) => ({ id, name: id, roundId, index: index + 1 })))
    await getCollection('RoundTeamMember').insertMany(cast.flatMap((ids, index) => ids.map(playerId => ({
      roundId, playerId, teamId: teamIds[index]
    }))))
    const viewer = { token: (await login(cast[0][0])).token }
    const formatPath = '/performance/show-format'
    const revealPath = base + '/reveal'
    const planPath = revealPath + '/elimination'
    const stagePath = revealPath + '/stage'
    const write = (path, body = {}, status = 200, method = 'POST') =>
      request(path, { ...admin, method, status, body: { roundId, ...body } })
    const read = (path, actor = viewer) => request(path + '?roundId=' + roundId, actor)
    const move = (stage, status = 200) =>
      request('/season/set', { ...admin, method: 'POST', status, body: { round, stage } })
    const shows = ['team_show', 'x_show', 'pre_show', 'pk_show'].map(kind => ({
      kind, enabled: ['team_show', 'x_show'].includes(kind), scoreSource: 'manual',
      includeScore: true, tieAward: 'all', winnerBonus: 0,
      entries: ['team_show', 'x_show'].includes(kind) ? teamIds.map((teamId, index) => ({
        id: kind + '-' + index, name: teamId, teamId, score: 50 + index * 10,
        playerIds: kind === 'x_show' ? [cast[index][0]] : []
      })) : []
    }))
    const { revision } = await write(formatPath, {
      revision: 0, shows, safetyRules: [{ source: 'team_show', top: 1 }]
    }, 200, 'PUT')
    await move('performance')
    await write(formatPath + '/settle', { revision })
    assert.equal((await read(base + '/ranking', admin)).rankings.length, 3)
    assert.deepEqual((await read(base + '/ranking')).rankings, [])
    assert.deepEqual((await read(revealPath)).rows, [])
    await write(formatPath + '/publish', { revision, kind: 'team_show' })
    await move('elimination', 409)

    const plan = await write(planPath, { action: 'start' })
    assert.deepEqual(plan.bottomTeams.team_show, [teamIds[0]])
    assert.equal(plan.schedule, null)
    assert.deepEqual((await read(revealPath)).rows, [])
    const stageId = 'stage-1'
    const teamId = teamIds[0]
    await write(planPath, { action: 'saveRules', teamIds: [teamId], metric: 'selected', method: 'ballot', quota: 1, outcome: 'danger' })
    await write(planPath, { action: 'openVote', teamId })
    for (const id of cast[0]) {
      const voter = { token: (await login(id)).token }
      await request(planPath, { ...voter, method: 'POST', body: { roundId, action: 'vote', teamId, targetId: cast[0][0] } })
    }
    await write(planPath, { action: 'closeVote', teamId })
    await write(planPath, { action: 'saveOrder', teamId, order: cast[0] })
    await write(stagePath, { action: 'open', stageId, ruleTeamId: teamId })
    await write(stagePath, { action: 'next', stageId, index: 0 })
    const live = await read(revealPath)
    assert.equal(live.started, false)
    assert.deepEqual(live.rows, [])
    assert.equal(live.stage.players[0].outcome, 'danger')
    assert.equal(live.stage.players[1].outcome, undefined)
    await write(revealPath, { action: 'open' }, 409)
    await write(stagePath, { action: 'next', stageId, index: 1 })
    assert.equal((await read(revealPath)).stage.players[1].outcome, 'safe')
    const candidates = (await read(planPath, admin)).manualDangerCandidates.map(player => player.playerId)
    assert.ok(candidates.includes(cast[0][1]))
    assert.ok(!candidates.includes(cast[1][0]))
    await write(planPath, { action: 'saveManualDanger', playerIds: cast[1], expectedIds: [] }, 409)
    await write(planPath, { action: 'saveManualDanger', playerIds: [cast[0][1]], expectedIds: [] })
    assert.deepEqual(await request('/elimination/pk/queue?round=5', admin), [])
    await write(planPath, { action: 'apply' }, 409)
    assert.deepEqual((await read(formatPath)).shows.map(show => show.kind), ['team_show'])
    assert.equal((await read(formatPath)).standings, null)

    await write(formatPath + '/publish', { revision, kind: 'x_show' })
    await write(formatPath + '/publish', { revision, kind: 'all' })
    await move('danger_confirm')
    await move('elimination')
    await write(planPath, { action: 'apply' })
    assert.deepEqual((await request('/elimination/pk/queue?round=5', admin)).map(row => row.playerId).sort(), cast[0])
    assert.equal((await read(revealPath)).stage.players[1].outcome, 'safe')
    assert.deepEqual(await request('/elimination?round=5', admin), [])
    await write(planPath, { action: 'finish' })
    await write(base + '/release', {}, 409)
    assert.deepEqual((await read(revealPath)).rows, [])
    await write(revealPath, { action: 'open' })
    const opened = await read(revealPath)
    assert.equal(opened.stage.revealedCount, 2)
    assert.deepEqual(opened.rows, [{ rank: 1 }, { rank: 2 }, { rank: 3 }])
    await write(base + '/release')
    assert.ok((await read(revealPath)).rows.every(row => Number.isInteger(row.votes)))
  })
})
