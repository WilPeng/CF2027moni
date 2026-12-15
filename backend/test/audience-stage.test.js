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
    assert.equal((await saveRule('manual')).rules[0].resolution.missing, 1)
    assert.deepEqual((await saveRule('popularity')).rules[0].resolution.fixed, ['bob'])
    await saveRule('ballot')
    await planAction('openVote', bottom, player, 403)
    await planAction('openVote', bottom)
    await planAction('closeVote', bottom, admin, 409)
    await castVote(player, 'alice', 409)
    await castVote(player, 'dana', 409)
    await castVote(player, 'bob')
    await castVote(bob, 'carol')
    await castVote(carol, 'alice')
    const self = await request(`${planPath}?roundId=${managedId}`, bob)
    assert.equal(self.ballots[0].myVote, 'carol')
    assert.equal(self.ballots[0].counts, undefined)
    const counted = await planAction('closeVote', bottom)
    assert.deepEqual(counted.rules[0].counts, { alice: 1, bob: 1, carol: 1 })
    assert.deepEqual(counted.rules[0].resolution.fixed, ['bob'])
    await planAction('saveOrder', { ...bottom, order: ['carol', 'bob', 'alice'] })
    await post(stagePath, {
      action: 'open', stageId: 'stage-1', players: [{ playerId: 'bob', outcome: 'safe' }]
    }, admin, 409)
    await post(stagePath, { action: 'open', stageId: 'stage-1', ruleTeamId: 'bottom' })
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
    assert.deepEqual(eliminated.map(row => [row.userId, row.reason]), [['bob', '团内投票淘汰']])
    assert.equal((await getCollection('User').findOne({ id: 'bob' })).status, 'eliminated')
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
})
