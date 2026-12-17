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
  const playerTokens = []
  const keywords = []
  const names = ['一号', '二号', '三号', '四号', '五号', '六号', '七号', '八号']
  const submittedKeywords = ['Zebra', '蓝海', 'Beta', '安静', 'apple', '＃花火', '星光', '风起']
  for (const [index, name] of names.entries()) {
    const loginCode = randomUUID()
    const { data } = await request('/users', { token: admin, body: { name, loginCode }, status: 201 })
    keywords.push({ playerId: data.id, keyword: submittedKeywords[index] })
    playerTokens.push(await login(loginCode))
  }
  const [player, drawingPlayer, unstartedPlayer] = playerTokens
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
  await uploadBatch(ids.slice(0, 6), { invalidImage: true, status: 400 })
  await uploadBatch(ids.slice(0, 6), { version: randomUUID(), status: 409 })
  assert.equal(await draftPhotos.countDocuments(), 1)
  stage = await uploadBatch(ids.slice(0, 6))
  stage = await uploadBatch(ids.slice(6))
  assert.ok(stage.management.players.every(row => row.hasPhoto))
  assert.equal(await draftPhotos.countDocuments(), ids.length)
  assert.equal(await draftPhotos.findOne({ _id: original._id }), null)
  assert.equal((await request(`${path}/photo/${firstPlayerId}`, { token: player })).data, null)
  assert.equal((await request(`${path}/photo/${firstPlayerId}?raw=1`, { token: player })).data, null)
  const readPhoto = (id, token) => fetch(`${base}${path}/photo/${id}?raw=1`, {
    headers: token ? { Authorization: 'Bearer ' + token } : {}
  })
  assert.equal((await readPhoto(firstPlayerId)).status, 401)
  async function checkPhoto(id, token) {
    const response = await readPhoto(id, token)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/png')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), png)
  }
  await checkPhoto(firstPlayerId, admin)
  const { data: settings } = await request(initialPath, { token: admin })
  const { data: rule } = await request(initialPath, {
    token: admin, method: 'PUT', body: { ...settings.config, enabled: true, rerolls: 0 }
  })
  const { data: claim } = await request(initialPath + '/claim', { token: player, body: { version: rule.config.version } })
  assert.ok(claim.openingStageScore >= 100 && claim.openingStageScore <= 300)
  const { data: assignmentRule } = await request(initialPath, {
    token: admin, method: 'PUT', body: {
      ...rule.config, mode: 'fixed', rerolls: 3,
      ranges: { vocal: { min: 40, max: 40 }, dance: { min: 50, max: 50 }, charm: { min: 60, max: 60 } }
    }
  })
  const version = assignmentRule.config.version
  const { data: inProgress } = await request(initialPath + '/claim', { token: drawingPlayer, body: { version } })
  assert.ok(inProgress.draw)
  assert.ok(inProgress.openingStageScore >= 100 && inProgress.openingStageScore <= 300)
  const { data: rerolled } = await request(initialPath + '/reroll', {
    token: drawingPlayer, body: { drawId: inProgress.draw.id, digit: 1, used: 0 }
  })
  assert.equal(rerolled.openingStageScore, inProgress.openingStageScore)
  const assignPath = initialPath + '/assign'
  const assignment = { playerIds: [ids[1], ids[2]], version }
  await request(assignPath, { token: player, body: assignment, status: 403 })
  await request(assignPath, { token: admin, body: { ...assignment, version: null }, status: 409 })
  await request(assignPath, { token: admin, body: { ...assignment, playerIds: [ids[0], ids[2]] }, status: 409 })
  assert.equal((await request(initialPath, { token: unstartedPlayer })).data.claim, null)

  const { data: assigned } = await request(assignPath, { token: admin, body: assignment })
  assert.equal(assigned.assigned, 2)
  assert.equal(assigned.settings.claimed, 3)
  assert.deepEqual(assigned.settings.playerProgress.find(entry => entry.id === ids[1]), {
    id: ids[1], name: '二号', status: 'locked', source: 'admin'
  })
  assert.deepEqual(new Set(assigned.settings.assignmentCandidates.map(candidate => candidate.id)), new Set(ids.slice(3)))
  await request(assignPath, { token: admin, body: assignment, status: 409 })
  for (const token of [drawingPlayer, unstartedPlayer]) {
    const { data: result } = await request(initialPath, { token })
    assert.equal(result.draw, null)
    assert.equal(result.claim.assignedByAdmin, true)
    assert.deepEqual(result.attributes, result.claim.attributes)
    assert.ok(result.attributes.vocal >= (token === drawingPlayer ? 40 : 41) && result.attributes.vocal <= 49)
    assert.ok(result.attributes.dance >= 51 && result.attributes.dance <= 59)
    assert.ok(result.attributes.charm >= 61 && result.attributes.charm <= 69)
    assert.ok(result.openingStageScore >= 100 && result.openingStageScore <= 300)
    if (token === drawingPlayer) assert.equal(result.openingStageScore, inProgress.openingStageScore)
  }
  const users = getCollection('User')
  await users.updateOne({ id: ids[2] }, { $unset: { openingStageScore: '' } })
  const restored = await Promise.all([unstartedPlayer, unstartedPlayer].map(token => request(initialPath, { token })))
  const recoveredScore = restored[0].data.openingStageScore
  assert.ok(recoveredScore >= 100 && recoveredScore <= 300)
  assert.equal(restored[1].data.openingStageScore, recoveredScore)
  assert.equal((await users.findOne({ id: ids[2] })).openingStageScore, recoveredScore)
  assert.equal((await request(initialPath, { token: admin })).data.openingScoresDrawn, 3)
  await action({ action: 'launch' }, 409)
  await request(initialPath + '/close', { token: admin, body: {} })
  await request(assignPath, { token: admin, body: { playerIds: [ids[3]], version }, status: 409 })
  await action({ action: 'launch' })
  const savedStage = await getCollection('OpeningStage').findOne({})
  for (const [index, id] of ids.entries()) {
    const contestant = await users.findOne({ id })
    const { vocal, dance, charm } = contestant.initialAttributesClaim.attributes
    assert.equal(savedStage.players[index].weight, charm * 2 + vocal + dance + contestant.openingStageScore)
  }
  await request('/season/next', { token: admin, body: {}, status: 409 })

  const opening = await read()
  assert.deepEqual(opening.sessionRankings, [{ title: '全场', ranking: [] }])
  assert.equal(opening.highlightCount, 1)
  await action({ action: 'configure-highlight', count: 3 }, 403, player)
  await action({ action: 'configure-highlight', count: ids.length + 1 }, 400)
  await action({ action: 'configure-highlight', count: 1.5 }, 400)
  await action({ action: 'configure-highlight', count: 3 })
  assert.equal((await read()).highlightCount, 3)
  assert.deepEqual(opening.cards.map(card => card.keyword), ['安静', 'apple', 'Beta', '风起', '＃花火', '蓝海', '星光', 'Zebra'])
  assert.deepEqual((await read(admin)).cards.map(card => card.id), opening.cards.map(card => card.id))
  assert.ok(opening.cards.every(card => !card.name && !keywords.some(row => row.playerId === card.id)))
  assert.equal(opening.management, undefined)
  assert.equal((await request(`${path}/photo/${opening.cards[0].id}`, { token: player })).data, null)
  assert.equal((await request('/audience-vote/reveal-portrait/' + keywords[0].playerId, { token: admin })).data, null)
  assert.equal((await request(initialPath, { token: player })).data.openingStageScore, claim.openingStageScore)

  // Advance stored timestamps to the end of real animation windows without waiting between HTTP requests.
  const finishAnimation = field => getCollection('OpeningStage').updateOne({}, { $set: { [field]: Date.now() - 10_000 } })
  async function completePair(left, order, votes) {
    await action({ action: 'select', cardId: left })
    await action({ action: 'open-session', currentTitle: '上半场', nextTitle: '下半场' }, 409)
    await action({ action: 'flip-left' })
    assert.ok((await request(`${path}/photo/${left}`, { token: player })).data.image.startsWith('data:image/png;'))
    await checkPhoto(left, player)
    await action({ action: 'stop' }, 409)
    await finishAnimation('match.leftAt')
    await action({ action: 'stop' })
    const { right } = stage.active
    assert.notEqual(right, left)
    const hidden = await read()
    assert.equal(hidden.cards.find(card => card.id === right).name, undefined)
    assert.equal((await request(`${path}/photo/${right}`, { token: player })).data, null)
    assert.equal((await request(`${path}/photo/${right}?raw=1`, { token: player })).data, null)
    await action({ action: 'flip-right' }, 409)
    await finishAnimation('match.stopAt')
    assert.equal((await read()).phase, 'right')
    await action({ action: 'flip-right' })
    assert.deepEqual((await read()).active.displays, ['???', '???'])
    if (votes) await getCollection('OpeningStage').updateOne({}, { $set: { 'match.votes': votes } })
    await action({ action: 'reveal-digit', digit: order[0] }, 409)
    await finishAnimation('match.rightAt')
    await action({ action: 'reveal-digit', digit: 'thousands' }, 400)
    const revealed = new Set()
    for (const [index, digit] of order.entries()) {
      await action({ action: 'reveal-digit', digit })
      revealed.add(digit)
      const current = await read()
      assert.equal(current.ranking.length, stage.matchNumber * 2 - 2)
      assert.equal(current.active.result, null)
      const positions = ['hundreds', 'tens', 'units'].map(place => revealed.has(place))
      for (const display of current.active.displays) {
        assert.deepEqual([...display].map(character => character !== '?'), positions)
      }
      if (index === 0) {
        await action({ action: 'reveal-digit', digit }, 409)
        await finishAnimation('match.starts.' + digit)
        assert.equal((await read()).phase, 'votes')
      }
    }
    await finishAnimation('match.starts.' + order[2])
    assert.equal((await read()).phase, 'votes')
    assert.equal((await read()).active.result, null)
    await finishAnimation('match.starts.' + order[1])
    const finished = await read()
    assert.equal(finished.active.displays.reduce((sum, votes) => sum + Number(votes), 0), 900)
    assert.equal(finished.active.abstained, 100)
    const [leftVotes, rightVotes] = finished.active.displays.map(Number)
    assert.deepEqual(finished.active.result, leftVotes === rightVotes ? ['tie', 'tie']
      : leftVotes > rightVotes ? ['win', 'loss'] : ['loss', 'win'])
    return finished
  }

  const first = await completePair(opening.cards[0].id, ['units', 'hundreds', 'tens'], [580, 320])
  assert.equal(first.phase, 'between')
  assert.equal(first.ranking.length, 2)
  await action({ action: 'next' })
  await getCollection('OpeningStage').updateOne({}, { $unset: { 'history.0.sessionIndex': '' } })
  await action({ action: 'select', cardId: opening.cards[0].id }, 409)
  const nextCard = data => data.cards.find(card => !card.used).id
  const second = await completePair(nextCard(first), ['tens', 'units', 'hundreds'], [475, 425])
  assert.deepEqual(second.sessionRankings[0].ranking.map(row => row.votes), [580, 475, 425, 320])
  assert.deepEqual((await read(admin)).management.nextSession, { currentTitle: '上半场', nextTitle: '下半场' })
  const lowerHalf = { action: 'open-session', currentTitle: '上半场', nextTitle: '下半场' }
  await action(lowerHalf, 403, player)
  await action({ ...lowerHalf, nextTitle: '上半场' }, 400)
  await action(lowerHalf)
  await action({ action: 'open-session', currentTitle: '下半场', nextTitle: '第三场' }, 409)
  assert.deepEqual((await read()).sessionRankings.map(session => [session.title, session.ranking.length]), [
    ['上半场', 4], ['下半场', 0]
  ])
  const third = await completePair(nextCard(second), ['hundreds', 'units', 'tens'], [450, 450])
  assert.deepEqual(third.active.result, ['tie', 'tie'])
  await action({ action: 'next' })
  await action({ action: 'open-session', currentTitle: '下半场', nextTitle: '返场组' })
  const final = await completePair(nextCard(third), ['units', 'tens', 'hundreds'], [200, 700])
  assert.equal(final.status, 'complete')
  assert.deepEqual(final.active.result, ['loss', 'win'])
  assert.equal(new Set(final.ranking.map(row => row.id)).size, ids.length)
  assert.deepEqual(final.ranking.map(row => [row.rank, row.votes, row.result]), [
    [1, 700, 'win'], [2, 580, 'win'], [3, 475, 'win'], [4, 450, 'tie'],
    [5, 450, 'tie'], [6, 425, 'loss'], [7, 320, 'loss'], [8, 200, 'loss']
  ])
  for (const { ranking } of final.sessionRankings) {
    for (const row of ranking) assert.equal(row.result, final.ranking.find(entry => entry.id === row.id).result)
  }
  assert.deepEqual(final.sessionRankings.map(session => [session.title, session.ranking.map(row => [row.rank, row.votes])]), [
    ['上半场', [[1, 580], [2, 475], [3, 425], [4, 320]]],
    ['下半场', [[1, 450], [2, 450]]],
    ['返场组', [[1, 700], [2, 200]]]
  ])
  await request('/season/next', { token: admin, body: {} })
  await action({ action: 'configure-highlight', count: 0 })
  assert.equal((await read()).highlightCount, 0)
  await request('/season/restart', { token: admin, body: {} })
  assert.deepEqual(await read(), { status: 'draft' })
  assert.equal(await getCollection('OpeningStagePhoto').countDocuments(), 0)
})
