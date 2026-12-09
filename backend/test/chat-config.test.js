const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')

const binary = process.env.SF_TEST_MONGOD_BINARY

test('administrators can mute the chat room without hiding history', {
  skip: !binary,
  timeout: 45_000
}, async t => {
  const { MongoMemoryServer } = require('mongodb-memory-server')
  const mongo = await MongoMemoryServer.create({
    binary: { systemBinary: binary },
    instance: { ip: '127.0.0.1', dbName: 'chat_config_test' }
  })
  const adminCode = randomUUID()
  process.env.MONGODB_URI = mongo.getUri('chat_config_test')
  process.env.JWT_SECRET = randomUUID()
  process.env.SF_ADMIN_LOGIN_CODE = adminCode
  process.env.SF_SEED_DEMO_PLAYERS = 'false'

  const { start } = require('../src')
  const { closeStore } = require('../src/config/db')
  let server
  t.after(async () => {
    if (server) await server.io.close()
    await closeStore()
    await mongo.stop()
  })
  server = await start(0)
  const base = `http://127.0.0.1:${server.server.address().port}/api/shengfeng2027`

  async function request(path, { token, body, method = body === undefined ? 'GET' : 'POST', status = 200 } = {}) {
    const response = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const payload = await response.json()
    assert.equal(response.status, status, `${method} ${path}: ${payload.code || payload.error || ''}`)
    return payload
  }

  const adminToken = (await request('/auth/login', { body: { code: adminCode } })).token
  const loginCode = randomUUID()
  await request('/users', { token: adminToken, body: { name: '聊天选手', loginCode }, status: 201 })
  const playerToken = (await request('/auth/login', { body: { code: loginCode } })).token

  assert.deepEqual((await request('/chat/config', { token: playerToken })).data, { enabled: true })

  const sent = await request('/chat/messages', {
    token: playerToken,
    body: { content: '禁言前的消息' },
    status: 201
  })
  assert.equal(sent.data.content, '禁言前的消息')

  await request('/chat/config', {
    token: playerToken,
    method: 'PUT',
    body: { enabled: false },
    status: 403
  })

  assert.deepEqual((await request('/chat/config', {
    token: adminToken,
    method: 'PUT',
    body: { enabled: false }
  })).data, { enabled: false })
  assert.deepEqual((await request('/chat/config', { token: playerToken })).data, { enabled: false })

  const blocked = await request('/chat/messages', {
    token: playerToken,
    body: { content: '禁言后的消息' },
    status: 403
  })
  assert.equal(blocked.code, 'CHAT_DISABLED')

  const history = (await request('/chat/messages', { token: playerToken })).data
  assert.equal(history.disabled, true)
  assert.deepEqual(history.list.map(message => message.content), ['禁言前的消息'])

  await request('/chat/config', {
    token: adminToken,
    method: 'PUT',
    body: { enabled: true }
  })
  assert.equal((await request('/chat/config', { token: playerToken })).data.enabled, true)
  const resent = await request('/chat/messages', {
    token: playerToken,
    body: { content: '重新开启后的消息' },
    status: 201
  })
  assert.equal(resent.data.content, '重新开启后的消息')
})
