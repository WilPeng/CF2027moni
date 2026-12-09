const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')

const binary = process.env.SF_TEST_MONGOD_BINARY
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2cAAAAASUVORK5CYII=', 'base64')

test('administrators can prepare and replace a single team stage image before the film reveal', {
  skip: !binary,
  timeout: 45_000
}, async t => {
  const { MongoMemoryServer } = require('mongodb-memory-server')
  const mongo = await MongoMemoryServer.create({
    binary: { systemBinary: binary }, instance: { ip: '127.0.0.1', dbName: 'stage_photo_test' }
  })
  const adminCode = randomUUID()
  process.env.MONGODB_URI = mongo.getUri('stage_photo_test')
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
  const api = `http://127.0.0.1:${server.server.address().port}/api/shengfeng2027`
  const stagePath = '/teams/team/stage-photo'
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
    return payload.token ? payload : payload.data === undefined ? payload : payload.data
  }

  const admin = await request('/auth/login', { method: 'POST', body: { code: adminCode } })
  const season = await getCollection('Season').findOne({})
  await getCollection('User').insertMany([
    { id: 'alice', name: 'Alice', role: 'player', loginCode: 'test-player-alice', gameId: 'shengfeng2027' },
    { id: 'bob', name: 'Bob', role: 'player', gameId: 'shengfeng2027' },
    { id: 'carol', name: 'Carol', role: 'player', gameId: 'shengfeng2027' }
  ])
  const player = await request('/auth/login', { method: 'POST', body: { code: 'test-player-alice' } })
  await getCollection('Round').insertOne({ id: 'round-fixture', index: 1, seasonId: season.id, groupingMode: 'captain' })
  await getCollection('RoundTeam').insertOne({ id: 'team', name: '舞台组', roundId: 'round-fixture', locked: false, maxMembers: 3 })
  await getCollection('RoundTeamMember').insertMany([
    { id: 'member-1', roundId: 'round-fixture', teamId: 'team', playerId: 'alice' },
    { id: 'member-2', roundId: 'round-1', teamId: 'team', playerId: 'bob' },
    { id: 'member-3', roundId: 'round-fixture', teamId: 'team', playerId: 'carol' }
  ])
  const current = `${stagePath}?roundId=round-1`
  const asAdmin = { token: admin.token }
  const publicPhoto = '/performance/rehearsal-films/stage-photo/team?roundId=round-1&published=true'
  const adminPhoto = '/performance/rehearsal-films/stage-photo/team?roundId=round-1'
  const imageUrl = (image) => `data:image/png;base64,${image.toString('base64')}`
  const replacement = Buffer.concat([png, Buffer.from([0])])

  function form(image, songId = 'song') {
    const body = new FormData()
    body.append('image', new Blob([image], { type: 'image/png' }), 'stage.png')
    body.append('songId', songId)
    return body
  }

  assert.equal((await request(current, { token: player.token, method: 'PUT', body: form(png), status: 403 })).code, 'FORBIDDEN')
  assert.equal((await request(current, asAdmin)).songId, null)
  assert.equal((await request(current, { ...asAdmin, method: 'PUT', body: form(png), status: 409 })).code, 'STAGE_NOT_READY')

  await getCollection('Song').insertOne({ id: 'song', name: '星光' })
  await getCollection('TeamSong').insertOne({ roundId: 'round-1', teamId: 'team', songId: 'song' })
  await getCollection('RoundSong').insertOne({ id: 'round-song', roundId: 'round-fixture', songId: 'song', songType: 'pk_show' })
  assert.equal((await request(current, { ...asAdmin, method: 'PUT', body: form(png), status: 409 })).code, 'STAGE_NOT_READY')

  await getCollection('RoundSong').updateOne({ id: 'round-song' }, { $set: { songType: 'group' } })
  const ready = await request(current, asAdmin)
  assert.equal(ready.songId, 'song')
  assert.equal(ready.reason, null)
  assert.equal(ready.photo, null)
  assert.equal((await request(current, { ...asAdmin, method: 'PUT', body: form(png, 'old-song'), status: 409 })).code, 'STAGE_CHANGED')
  assert.equal((await request(current, { ...asAdmin, method: 'PUT', body: form(Buffer.from('invalid')), status: 400 })).code, 'INVALID_STAGE_IMAGE')

  const saved = await request(current, { ...asAdmin, method: 'PUT', body: form(png) })
  assert.equal(saved.image, imageUrl(png))
  assert.equal(await request(publicPhoto, { token: player.token }), null)
  assert.equal((await request(adminPhoto, asAdmin)).image, imageUrl(png))

  await request(current, { ...asAdmin, method: 'PUT', body: form(replacement) })
  assert.equal(await getCollection('TeamStagePhoto').countDocuments({ roundId: 'round-fixture', teamId: 'team' }), 1)
  await getCollection('RoundTeamMember').deleteOne({ id: 'member-2' })
  assert.equal((await request(current, asAdmin)).photo.image, imageUrl(replacement))

  await getCollection('PerformanceRoundState').insertOne({ roundId: 'round-fixture', revealedTeamIds: ['team'] })
  assert.equal((await request(publicPhoto, { token: player.token })).image, imageUrl(replacement))
  assert.equal(await request(publicPhoto.replace('/team?', '/other-team?'), { token: player.token }), null)
})
