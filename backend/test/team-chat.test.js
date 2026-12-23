const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')

const binary = process.env.SF_TEST_MONGOD_BINARY

test('team chat checks current membership and lets administrators read each team history', {
  skip: !binary,
  timeout: 45_000
}, async t => {
  const { MongoMemoryServer } = require('mongodb-memory-server')
  const mongo = await MongoMemoryServer.create({
    binary: { systemBinary: binary }, instance: { ip: '127.0.0.1', dbName: 'team_chat_test' }
  })
  const gameId = 'shengfeng2027'
  const adminCode = randomUUID()
  process.env.MONGODB_URI = mongo.getUri('team_chat_test')
  process.env.JWT_SECRET = randomUUID()
  process.env.SF_ADMIN_LOGIN_CODE = adminCode
  process.env.SF_SEED_DEMO_PLAYERS = 'false'

  const { start } = require('../src')
  const { closeStore, getCollection } = require('../src/config/db')
  let server
  t.after(async () => {
    if (server) await server.io.close()
    await closeStore()
    await mongo.stop()
  })
  server = await start(0)
  const base = `http://127.0.0.1:${server.server.address().port}/api/${gameId}`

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
    assert.equal(response.status, status, `${path}: ${payload.code || payload.error || ''}`)
    if (path.startsWith('/teams/chat')) assert.equal(response.headers.get('Cache-Control'), 'no-store')
    return payload
  }

  const players = ['alice', 'bob', 'carol', 'dave']
  await getCollection('User').insertMany(players.map(id => ({
    id, name: id, role: id === 'alice' ? 'captain' : 'player', loginCode: randomUUID(), gameId
  })))
  const logins = await getCollection('User').find({ id: { $in: players } }).toArray()
  const tokens = Object.fromEntries(await Promise.all(logins.map(async player => [
    player.id, (await request('/auth/login', { body: { code: player.loginCode } })).token
  ])))
  const admin = (await request('/auth/login', { body: { code: adminCode } })).token
  const season = await getCollection('Season').findOne({})
  await getCollection('Round').insertMany([
    { id: 'performance-one', index: 1, seasonId: season.id },
    { id: 'performance-two', index: 2, seasonId: season.id }
  ])
  await getCollection('RoundTeam').insertMany([
    { id: 'red', name: '红队', roundId: 'performance-one', index: 1, captainId: 'alice' },
    { id: 'blue', name: '蓝队', roundId: 'round-1', index: 2 },
    { id: 'red', name: '二公红队', roundId: 'performance-two', index: 1 }
  ])
  const members = getCollection('RoundTeamMember')
  await members.insertMany([
    { playerId: 'alice', teamId: 'red', roundId: 'performance-one' },
    { playerId: 'bob', teamId: 'red', roundId: 'round_1' },
    { playerId: 'carol', teamId: 'blue', roundId: 'round-1' },
    { playerId: 'alice', teamId: 'red', roundId: 'performance-two' }
  ])

  const rooms = '/teams/chat/rooms?roundId=round-1'
  const thread = '/teams/chat/messages?roundId=round-1'
  const secondRound = '/teams/chat/messages?roundId=round-2'
  await request(thread, { status: 401 })
  await request(rooms, { token: tokens.alice, status: 403 })
  assert.deepEqual((await request(rooms, { token: admin })).data, [
    { id: 'red', name: '红队' }, { id: 'blue', name: '蓝队' }
  ])
  assert.equal((await request(thread, { token: tokens.dave })).data.room, null)
  await request(thread + '&teamId=red', { token: tokens.carol, status: 403 })
  await request(thread, { token: tokens.dave, body: { teamId: 'red', content: '不能发送' }, status: 403 })
  await request(thread, { token: admin, body: { teamId: 'red', content: '仅查看' }, status: 403 })
  await request(thread, { token: tokens.alice, body: { teamId: 'red', content: ' ' }, status: 400 })
  await request(thread, { token: tokens.alice, body: { teamId: 'red', content: '字'.repeat(1001) }, status: 400 })

  const sent = await request(thread, {
    token: tokens.alice, body: { teamId: 'red', content: ' 第一条 ', senderName: '不能冒用' }, status: 201
  })
  assert.equal(sent.data.senderName, 'alice')
  assert.equal(sent.data.content, '第一条')
  assert.deepEqual((await request(thread, { token: tokens.bob })).data.messages, [sent.data])
  assert.deepEqual((await request(thread, { token: tokens.carol })).data.messages, [])
  assert.deepEqual((await request(secondRound, { token: tokens.alice })).data.messages, [])
  assert.deepEqual((await request('/chat/messages', { token: admin })).data.list, [])

  const teamUnread = '/teams/chat/unread?roundId=round-1'
  const teamRead = '/teams/chat/read?roundId=round-1'
  assert.equal((await request(teamUnread, { token: tokens.alice })).data.count, 0)
  assert.equal((await request(teamUnread, { token: tokens.bob })).data.latestId, sent.data.id)
  assert.equal((await request(teamUnread, { token: tokens.carol })).data.count, 0)
  await request(teamRead, { token: tokens.carol, method: 'PUT', body: { teamId: 'red', messageId: sent.data.id }, status: 403 })
  assert.equal((await request(teamRead, { token: tokens.carol, method: 'PUT', body: { teamId: 'blue', messageId: sent.data.id } })).data, false)
  await request(teamRead, { token: tokens.bob, method: 'PUT', body: { teamId: 'red', messageId: sent.data.id } })
  const bobAgain = (await request('/auth/login', { body: { code: logins.find(player => player.id === 'bob').loginCode } })).token
  assert.equal((await request(teamUnread, { token: bobAgain })).data.count, 0)

  for (let i = 2; i <= 51; i++) {
    await request(thread, { token: tokens.bob, body: { teamId: 'red', content: `消息 ${i}` }, status: 201 })
  }
  const redThread = thread + '&teamId=red'
  const latest = (await request(redThread, { token: admin })).data
  assert.equal(latest.messages.length, 50)
  assert.equal(latest.messages[0].content, '消息 2')
  assert.equal(latest.messages.at(-1).content, '消息 51')
  const olderPath = redThread + '&before=' + latest.before
  assert.deepEqual((await request(olderPath, { token: admin })).data, {
    room: { id: 'red', name: '红队' }, messages: [sent.data], before: null
  })
  assert.deepEqual((await request(thread + '&teamId=blue', { token: admin })).data.messages, [])

  const publicMessage = (await request('/chat/messages', {
    token: tokens.bob, body: { content: '全员消息 [1]' }, status: 201
  })).data
  const publicUnread = '/chat/messages/unread'
  const publicRead = '/chat/messages/read'
  assert.equal((await request(publicUnread, { token: tokens.alice })).data.latestId, publicMessage.id)
  assert.equal((await request(publicUnread, { token: tokens.bob })).data.count, 0)
  assert.deepEqual((await request('/chat/messages?cursor=&keyword=%5B1%5D', { token: tokens.alice })).data.messages, [publicMessage])
  await request(publicRead, { token: tokens.alice, method: 'PUT', body: { messageId: publicMessage.id } })
  assert.equal((await request(publicUnread, { token: tokens.alice })).data.count, 0)
  assert.equal((await request(teamUnread, { token: tokens.alice })).data.count, 50)

  const prior = latest.messages[0]
  const newest = latest.messages.at(-1)
  const readTeam = messageId => request(teamRead, { token: tokens.alice, method: 'PUT', body: { teamId: 'red', messageId } })
  await Promise.all([readTeam(newest.id), readTeam(prior.id)])
  assert.equal((await request(teamUnread, { token: tokens.alice })).data.count, 0)

  await members.deleteOne({ playerId: 'alice', roundId: 'performance-one' })
  await members.insertOne({ playerId: 'alice', teamId: 'blue', roundId: 'round-1' })
  assert.equal((await request(thread, { token: tokens.alice })).data.room.id, 'blue')
  await request(olderPath, { token: tokens.alice, status: 403 })
  await request(teamRead, { token: tokens.alice, method: 'PUT', body: { teamId: 'red', messageId: newest.id }, status: 403 })
  await request(thread, { token: tokens.alice, body: { teamId: 'red', content: '换队后的消息' }, status: 403 })

  await request('/season/reset', { token: admin, body: {} })
  assert.equal(await getCollection('TeamChatMessage').countDocuments({}), 0)
  assert.equal(await getCollection('ChatReadState').countDocuments({}), 0)
})
