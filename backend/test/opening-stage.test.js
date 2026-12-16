const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { drawVotes } = require('../src/services/openingStage')

test('opening ballots reconcile to 1000 reviewers and keep both results three digits', () => {
  for (const [left, right] of [[100, 696], [696, 100], [100, 100]]) {
    for (const range of [{ min: 0, max: 0 }, { min: 5, max: 15 }, { min: 80, max: 80 }]) {
      for (let i = 0; i < 10; i++) {
        const [a, b] = drawVotes(left, right, range)
        assert.ok(a >= 100 && a <= 999 && b >= 100 && b <= 999)
        const abstained = 1000 - a - b
        assert.ok(abstained >= 10 * range.min && abstained <= 10 * range.max)
      }
    }
  }
})

const binary = process.env.SF_TEST_MONGOD_BINARY

test('opening stage protects cards and votes, persists the draw and ranks only completed pairs', {
  skip: !binary,
  timeout: 30_000
}, async t => {
  const { MongoMemoryServer } = require('mongodb-memory-server')
  const mongo = await MongoMemoryServer.create({ binary: { systemBinary: binary }, instance: { ip: '127.0.0.1' } })
  const adminCode = randomUUID()
  process.env.MONGODB_URI = mongo.getUri()
  process.env.JWT_SECRET = randomUUID()
  process.env.SF_ADMIN_LOGIN_CODE = adminCode
  process.env.SF_SEED_DEMO_PLAYERS = 'false'
  const { start } = require('../src')
  const { getCollection, closeStore } = require('../src/config/db')
  let io
  t.after(async () => {
    if (io) await io.close()
    await closeStore()
    await mongo.stop()
  })
  const started = await start(0)
  io = started.io
  const base = `http://127.0.0.1:${started.server.address().port}/api/shengfeng2027`
  const path = '/opening-stage'
  const initialPath = '/season/initial-attributes'

  async function request(url, { token, method, body, status = 200 } = {}) {
    const form = body instanceof FormData
    const response = await fetch(base + url, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(!form ? { 'Content-Type': 'application/json' } : {}) },
      body: form || body === undefined ? body : JSON.stringify(body)
    })
    const data = await response.json()
    assert.equal(response.status, status, `${url}: ${data.error ?? ''}`)
    return data
  }

  const login = async code => (await request('/auth/login', { body: { code } })).token
  const admin = await login(adminCode)
  let player
  const keywords = []
  for (const name of ['一号', '二号', '三号', '四号']) {
    const loginCode = randomUUID()
    const { data } = await request('/users', { token: admin, body: { name, loginCode }, status: 201 })
    keywords.push({ playerId: data.id, keyword: '线索' + name[0] })
    player ??= await login(loginCode)
  }
  const read = async (token = player) => (await request(path, { token })).data
  assert.deepEqual(await read(), { status: 'draft' })
  let stage = await read(admin)
  async function action(input, status = 200, token = admin) {
    const { data } = await request(path, { token, body: { version: stage.management.version, ...input }, status })
    if (data && token === admin) stage = data
    return data
  }
  await action({ action: 'configure', keywords, abstention: { min: 10, max: 10 } }, 403, player)
  await action({ action: 'configure', keywords, abstention: { min: 10, max: 10 } })
  await action({ action: 'launch' }, 409)

  // The actual photo lookup uses a separate collection and anonymous card IDs.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNoUAAAAASUVORK5CYII=', 'base64')
  const firstPlayerId = keywords[0].playerId
  const single = new FormData()
  single.append('image', new Blob([png], { type: 'image/png' }), 'old.png')
  stage = (await request(`${path}/photo/${firstPlayerId}?version=${stage.management.version}`,
    { token: admin, method: 'PUT', body: single })).data
  const draftPhotos = getCollection('OpeningStagePhoto')
  const original = await draftPhotos.findOne({})
  const ids = keywords.map(row => row.playerId)
  async function uploadBatch(playerIds, { token = admin, status = 200, version = stage.management.version, invalidImage = false } = {}) {
    const form = new FormData()
    form.append('playerIds', JSON.stringify(playerIds))
    for (const [index] of playerIds.entries()) {
      const image = invalidImage && index === 1 ? 'invalid' : png
      form.append('images', new Blob([image], { type: 'image/png' }), `look-${index}.png`)
    }
    return (await request(`${path}/photos?version=${version}`, { token, body: form, status })).data
  }
  await uploadBatch(ids, { token: player, status: 403 })
  await uploadBatch([ids[0], ids[0]], { status: 400 })
  await uploadBatch(ids, { invalidImage: true, status: 400 })
  await uploadBatch(ids, { version: randomUUID(), status: 409 })
  assert.equal(await draftPhotos.countDocuments(), 1)
  stage = await uploadBatch(ids)
  assert.ok(stage.management.players.every(row => row.hasPhoto))
  assert.equal(await draftPhotos.countDocuments(), 4)
  assert.equal(await draftPhotos.findOne({ _id: original._id }), null)
  assert.equal((await request(`${path}/photo/${firstPlayerId}`, { token: player })).data, null)
  const { data: settings } = await request(initialPath, { token: admin })
  const { data: rule } = await request(initialPath, {
    token: admin, method: 'PUT', body: { ...settings.config, enabled: true, rerolls: 0 }
  })
  const { data: claim } = await request(initialPath + '/claim', { token: player, body: { version: rule.config.version } })
  assert.ok(claim.openingStageScore >= 100 && claim.openingStageScore <= 300)
  await action({ action: 'launch' }, 409)
  await request(initialPath + '/close', { token: admin, body: {} })
  await action({ action: 'launch' })
  await request('/season/next', { token: admin, body: {}, status: 409 })

  const opening = await read()
  assert.deepEqual(opening.cards.map(card => card.keyword), keywords.map(row => row.keyword))
  assert.ok(opening.cards.every(card => !card.name && !keywords.some(row => row.playerId === card.id)))
  assert.equal(opening.management, undefined)
  assert.equal((await request(`${path}/photo/${opening.cards[0].id}`, { token: player })).data, null)
  assert.equal((await request('/audience-vote/reveal-portrait/' + keywords[0].playerId, { token: admin })).data, null)
  assert.equal((await request(initialPath, { token: player })).data.openingStageScore, claim.openingStageScore)

  // Advance stored timestamps to the end of real animation windows without waiting between HTTP requests.
  const finishAnimation = field => getCollection('OpeningStage').updateOne({}, { $set: { [field]: Date.now() - 10_000 } })
  async function completePair(left) {
    await action({ action: 'select', cardId: left })
    await action({ action: 'flip-left' })
    assert.ok((await request(`${path}/photo/${left}`, { token: player })).data.image.startsWith('data:image/png;'))
    await action({ action: 'stop' }, 409)
    await finishAnimation('match.leftAt')
    await action({ action: 'stop' })
    const { right } = stage.active
    assert.notEqual(right, left)
    const hidden = await read()
    assert.equal(hidden.cards.find(card => card.id === right).name, undefined)
    assert.equal((await request(`${path}/photo/${right}`, { token: player })).data, null)
    await action({ action: 'flip-right' }, 409)
    await finishAnimation('match.stopAt')
    assert.equal((await read()).phase, 'right')
    await action({ action: 'flip-right' })
    assert.deepEqual((await read()).active.displays, ['???', '???'])
    await finishAnimation('match.rightAt')
    await action({ action: 'reveal-digit', digit: 'units' }, 409)
    for (const [index, digit] of ['hundreds', 'tens', 'units'].entries()) {
      await action({ action: 'reveal-digit', digit })
      const current = await read()
      assert.equal(current.ranking.length, stage.matchNumber * 2 - 2)
      assert.ok(current.active.displays.every(value => value.match(/\d/g)?.length === index + 1))
      await finishAnimation('match.starts.' + digit)
    }
    const finished = await read()
    assert.equal(finished.active.displays.reduce((sum, votes) => sum + Number(votes), 0), 900)
    assert.equal(finished.active.abstained, 100)
    return finished
  }

  const first = await completePair(opening.cards[0].id)
  assert.equal(first.phase, 'between')
  assert.equal(first.ranking.length, 2)
  await action({ action: 'next' })
  await action({ action: 'select', cardId: opening.cards[0].id }, 409)
  const final = await completePair(first.cards.find(card => !card.used).id)
  assert.equal(final.status, 'complete')
  assert.equal(new Set(final.ranking.map(row => row.id)).size, 4)
  assert.deepEqual(final.ranking.map(row => row.votes), final.ranking.map(row => row.votes).sort((a, b) => b - a))
  await request('/season/next', { token: admin, body: {} })
  await request('/season/restart', { token: admin, body: {} })
  assert.deepEqual(await read(), { status: 'draft' })
  assert.equal(await getCollection('OpeningStagePhoto').countDocuments(), 0)
})
