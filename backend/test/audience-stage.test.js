const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')

const binary = process.env.SF_TEST_MONGOD_BINARY
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2cAAAAASUVORK5CYII=', 'base64')

test('audience stage reveals one non-safe-team member at a time without leaking later outcomes', {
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
  assert.deepEqual(preview.map(row => row.playerId), ['alice', 'bob'])
  assert.ok(preview[0].portraitVersion)
  assert.equal(preview[1].portraitVersion, null)

  const open = {
    action: 'open',
    players: [
      { playerId: 'bob', outcome: 'safe' },
      { playerId: 'alice', outcome: 'farewell' }
    ]
  }
  await operation(player, open, 403)
  await operation(admin, {
    action: 'open',
    players: [
      { playerId: 'alice', outcome: 'farewell' },
      { playerId: 'bob', outcome: 'safe' },
      { playerId: 'carol', outcome: 'safe' }
    ]
  }, 409)
  const published = await operation(admin, open)
  assert.deepEqual(published.stage.players.map(row => row.playerId), ['bob', 'alice'])
  const live = await request(publicView, player)
  assert.equal(live.stage.revealedCount, 0)
  assert.equal(live.stage.players.length, 2)
  assert.ok(live.stage.players.every(row => Object.keys(row).length === 0))
  assert.deepEqual(live.rows, [{ rank: 1 }, { rank: 2 }, { rank: 3 }])
  assert.equal((await request(portraitPath, player)).image, `data:image/png;base64,${png.toString('base64')}`)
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

  // 已揭晓的选手不能改顺序或改结果。
  await operation(admin, {
    action: 'configure',
    players: [
      { playerId: 'bob', outcome: 'safe' },
      { playerId: 'alice', outcome: 'farewell' }
    ]
  }, 409)

  await operation(admin, { action: 'next', index: 1 })
  await release()
  const complete = await request(publicView, player)
  assert.equal(complete.released, true)
  assert.equal(complete.stage.players[1].playerId, 'bob')
  assert.equal(complete.stage.players[1].outcome, 'safe')
  assert.equal(await getCollection('Elimination').countDocuments({}), 0)
})
