const assert = require('node:assert/strict')
const { randomUUID, randomBytes, createECDH } = require('node:crypto')
const { test } = require('node:test')
const { setTimeout: delay } = require('node:timers/promises')

const binary = process.env.SF_TEST_MONGOD_BINARY

test('notification publishing, device opt-outs and session expiry', { skip: !binary, timeout: 45000 }, async t => {
  const { MongoMemoryServer } = require('mongodb-memory-server')
  const mongo = await MongoMemoryServer.create({ binary: { systemBinary: binary }, instance: { ip: '127.0.0.1' } })
  const gameId = 'shengfeng2027'
  const adminCode = randomUUID()
  process.env.MONGODB_URI = mongo.getUri('notifications_test')
  process.env.JWT_SECRET = randomUUID()
  process.env.SF_ADMIN_LOGIN_CODE = adminCode
  process.env.SF_SEED_DEMO_PLAYERS = 'false'
  const { start } = require('../src')
  const { closeStore, getCollection } = require('../src/config/db')
  const webPush = require('web-push')
  const sent = []
  t.mock.method(webPush, 'sendNotification', async (subscription, payload) => {
    sent.push({ endpoint: subscription.endpoint, ...JSON.parse(payload) })
  })

  let running
  t.after(async () => {
    if (running) await running.io.close()
    await closeStore()
    await mongo.stop()
  })
  running = await start(0)
  const base = `http://127.0.0.1:${running.server.address().port}/api/${gameId}`
  async function request(path, { token, method = 'GET', body, status = 200 } = {}) {
    const response = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const result = await response.json()
    assert.equal(response.status, status, `${path}: ${result.error || ''}`)
    return result
  }
  async function login(code) {
    return (await request('/auth/login', { method: 'POST', body: { code } })).token
  }
  async function waitForNotice(id) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const notice = sent.find(item => item.id === id)
      if (notice) return notice
      await delay(25)
    }
    assert.fail(`Missing notice ${id}`)
  }

  const playerCode = randomUUID()
  await getCollection('User').insertOne({ id: 'alice', name: 'Alice', role: 'player', loginCode: playerCode, gameId })
  const player = await login(playerCode)
  const admin = await login(adminCode)
  await request('/notifications', { status: 401 })
  const config = await request('/notifications/config', { token: player })
  assert.deepEqual(Object.keys(config.data), ['publicKey'])
  assert.deepEqual((await request('/notifications/config', { token: admin })).data, config.data)

  const key = createECDH('prime256v1')
  const endpoint = 'https://fcm.googleapis.com/fcm/send/test-only'
  const browser = {
    endpoint,
    keys: { p256dh: key.generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') }
  }
  const register = (preferences, subscription = browser, status = 200) => request('/notifications/device', {
    token: player, method: 'PUT', body: { subscription, preferences }, status
  })
  await register({}, { ...browser, endpoint: 'https://fcm.googleapis.com.invalid/fcm/send/test-only' }, 400)
  await register({ stage: false, sound: false })
  await request('/notifications/test', { token: admin, method: 'POST', body: { endpoint }, status: 404 })
  await request('/notifications/test', { token: player, method: 'POST', body: { endpoint } })
  assert.equal(sent.at(-1).category, 'test')
  assert.equal(sent.at(-1).silent, true)
  await register({ stage: false, sound: true })
  const testStartedAt = performance.now()
  await request('/notifications/test', { token: player, method: 'POST', body: { endpoint, background: true } })
  assert.ok(performance.now() - testStartedAt >= 10000)
  assert.equal(sent.at(-1).category, 'test')
  assert.equal(sent.at(-1).silent, false)

  const publish = (token, status = 200) => request('/notifications', {
    token, method: 'POST', status, body: { title: '请完成训练', body: '请在今晚确认训练结束。', destination: 'home' }
  })
  await publish(player, 403)
  const reminder = (await publish(admin)).data
  assert.equal((await waitForNotice(reminder.id)).path, `/games/${gameId}/player/home`)
  const setStage = stage => request('/season/set', { token: admin, method: 'POST', body: { round: 1, stage } })
  await setStage('preparation')
  await setStage('preparation')

  let inbox
  for (let attempt = 0; attempt < 40; attempt++) {
    inbox = (await request('/notifications', { token: player })).data
    if (inbox.some(item => item.category === 'stage')) break
    await delay(25)
  }
  assert.equal(inbox.filter(item => item.category === 'stage').length, 1)
  assert.equal(sent.filter(item => item.category === 'stage').length, 0)
  await register({ stage: true })
  await setStage('captain_vote')
  let updated
  for (let attempt = 0; attempt < 40; attempt++) {
    updated = (await request('/notifications', { token: player })).data.find(
      item => item.category === 'stage' && !inbox.some(previous => previous.id === item.id)
    )
    if (updated) break
    await delay(25)
  }
  assert.equal((await waitForNotice(updated.id)).category, 'stage')

  await request('/auth/logout', { token: player, method: 'POST', body: {} })
  const afterLogout = (await publish(admin)).data
  for (let attempt = 0; attempt < 40; attempt++) {
    if (await getCollection('NotificationDevice').countDocuments({}) === 0) break
    await delay(25)
  }
  assert.equal(await getCollection('NotificationDevice').countDocuments({}), 0)
  assert.equal(sent.some(item => item.id === afterLogout.id), false)
})
