const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { Duplex } = require('node:stream')
const { test } = require('node:test')
const config = require('../src/config/db')

const data = Object.fromEntries(config.collectionNames.map(name => [name, []]))

function matches(row, query) {
  return Object.entries(query).every(([key, value]) => {
    if (key === '$or') return value.some(condition => matches(row, condition))
    if (key === '$nor') return !value.some(condition => matches(row, condition))
    const path = key.split('.')
    const parent = path.slice(0, -1).reduce((item, part) => item?.[part], row)
    const field = path.at(-1)
    const actual = parent?.[field]
    if (value === null) return actual == null
    if (typeof value !== 'object') return Array.isArray(actual) ? actual.includes(value) : actual === value
    if ('$gt' in value) return actual > value.$gt
    if ('$gte' in value) return actual >= value.$gte
    if ('$lt' in value) return actual < value.$lt
    if ('$lte' in value) return actual <= value.$lte
    if ('$in' in value) return Array.isArray(actual)
      ? actual.some(item => value.$in.includes(item)) : value.$in.includes(actual)
    if ('$ne' in value) return actual !== value.$ne
    if ('$exists' in value) return Boolean(parent && Object.hasOwn(parent, field)) === value.$exists
    if ('$type' in value) return typeof actual === value.$type
    if ('$regex' in value) return new RegExp(value.$regex, value.$options).test(actual || '')
    throw new Error(`Unexpected query: ${key}`)
  })
}

config.getCollection = name => ({
  async findOne(query) { return data[name].find(row => matches(row, query)) || null },
  find(query) {
    let selected = data[name].filter(row => matches(row, query))
    return {
      sort(fields) {
        selected.sort((left, right) => {
          for (const [field, direction] of Object.entries(fields)) {
            if (left[field] > right[field]) return direction
            if (left[field] < right[field]) return -direction
          }
          return 0
        })
        return this
      },
      skip(n) {
        selected = selected.slice(n)
        return this
      },
      limit(n) {
        if (n) selected = selected.slice(0, n)
        return this
      },
      async toArray() { return selected }
    }
  },
  async countDocuments(query) { return data[name].filter(row => matches(row, query)).length },
  async insertOne(row) { data[name].push(row) },
  async insertMany(rows) { data[name].push(...rows) },
  async replaceOne(query, row, options = {}) {
    const matchedCount = data[name].filter(existing => matches(existing, query)).length
    data[name] = data[name].filter(existing => !matches(existing, query))
    if (matchedCount || options.upsert) data[name].push(row)
    return { matchedCount }
  },
  async deleteOne(query) {
    const index = data[name].findIndex(row => matches(row, query))
    if (index >= 0) data[name].splice(index, 1)
    return { deletedCount: Number(index >= 0) }
  },
  async deleteMany(query) {
    const initial = data[name].length
    data[name] = data[name].filter(row => !matches(row, query))
    return { deletedCount: initial - data[name].length }
  },
  async updateOne(query, update, options = {}) {
    const row = data[name].find(existing => matches(existing, query))
    if (row) {
      for (const [key, value] of Object.entries(update.$set || {})) {
        const path = key.split('.')
        const parent = path.slice(0, -1).reduce((item, part) => item[part] ??= {}, row)
        parent[path.at(-1)] = value
      }
      for (const key of Object.keys(update.$unset || {})) delete row[key]
      for (const [key, value] of Object.entries(update.$push || {})) row[key] = [...(row[key] ?? []), value]
      for (const [key, value] of Object.entries(update.$inc || {})) row[key] = (row[key] ?? 0) + value
    } else if (options.upsert) data[name].push({ ...query, ...update.$setOnInsert, ...update.$set })
    return { matchedCount: Number(Boolean(row)), modifiedCount: Number(Boolean(row)) }
  },
  async findOneAndUpdate(query, update) {
    const row = await this.findOne(query)
    if (row) await this.updateOne(query, update)
    return row
  },
  async updateMany(query, update) {
    const rows = data[name].filter(row => matches(row, query))
    for (const row of rows) {
      Object.assign(row, update.$set)
      for (const key of Object.keys(update.$unset || {})) delete row[key]
    }
    return { matchedCount: rows.length }
  },
  async bulkWrite(operations) {
    for (const operation of operations) {
      if (operation.updateOne) {
        const { filter, update, upsert } = operation.updateOne
        await this.updateOne(filter, update, { upsert })
      } else {
        await this.deleteMany(operation.deleteMany.filter)
      }
    }
  }
})
config.runBatch = callback => callback({})

const { app } = require('../src')
const { migrateLegacyRounds } = require('../src/services/roundMigration')
const { initLoginAccounts } = require('../src/services/loginAccountService')
const { stagePhotoKey } = require('../src/services/teamStagePhotos')
const stagePhotoPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2cAAAAASUVORK5CYII=', 'base64')
const stagePhotoDataUrl = `data:image/png;base64,${stagePhotoPng.toString('base64')}`

function resetFixtures() {
  for (const name of Object.keys(data)) data[name] = []
  data.User.push(
    { id: 'player', name: '选手', role: 'player', loginCode: 'fixture-player' },
    { id: 'admin', name: '管理员', role: 'admin', loginCode: 'fixture-admin' }
  )
}

function launch(t) {
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-only-session-secret'
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })
  return async (path, { token, method = 'GET', body, remoteAddress = '127.0.0.1', forwardedFor, realIp } = {}) => {
    const head = [`${method} /api/shengfeng2027${path} HTTP/1.1`, 'Host: localhost', 'Connection: close']
    if (token) head.push(`Authorization: Bearer ${token}`)
    if (forwardedFor) head.push(`X-Forwarded-For: ${forwardedFor}`)
    if (realIp) head.push(`X-Real-IP: ${realIp}`)
    const payload = body === undefined ? '' : JSON.stringify(body)
    if (body !== undefined) {
      head.push('Content-Type: application/json', `Content-Length: ${Buffer.byteLength(payload)}`)
    }
    const chunks = []
    return new Promise((resolve, reject) => {
      const socket = new Duplex({
        read() {},
        write(chunk, encoding, done) {
          chunks.push(Buffer.from(chunk))
          done()
        }
      })
      socket.remoteAddress = remoteAddress
      const server = createServer((req, res) => {
        res.once('error', reject)
        res.once('finish', () => {
          const response = Buffer.concat(chunks).toString('utf8')
          const json = response.slice(response.indexOf('\r\n\r\n') + 4)
          try {
            resolve({ status: res.statusCode, json: JSON.parse(json) })
          } catch (error) {
            reject(error)
          } finally {
            socket.destroy()
          }
        })
        app(req, res)
      })
      socket.once('error', reject)
      server.emit('connection', socket)
      socket.push(`${head.join('\r\n')}\r\n\r\n${payload}`)
    })
  }
}

async function login(request, code) {
  const result = await request('/auth/login', { method: 'POST', body: { code } })
  assert.equal(result.status, 200)
  assert.equal(result.json.data.loginCode, undefined)
  return result.json.token
}

test('an admin team lock prevents leaving, joining and moving through earlier offers', async t => {
  resetFixtures()
  const roundId = 'team-lock-round'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, groupingMode: 'free', songPoolIds: ['first', 'second'], teamReleased: true })
  data.User.push(
    { id: 'captain', name: '队长', role: 'captain', loginCode: 'fixture-captain' },
    { id: 'outsider', name: '待入队选手', role: 'player', loginCode: 'fixture-outsider' }
  )
  data.RoundTeam.push(
    { id: 'a', roundId, index: 1, name: '甲队', captainId: 'player', maxMembers: 3 },
    { id: 'b', roundId, index: 2, name: '乙队', captainId: 'captain', maxMembers: 3 }
  )
  data.Song.push({ id: 'first', name: '第一首' }, { id: 'second', name: '第二首' })
  data.RoundSong.push(
    { id: 'round-first', roundId, songId: 'first', assignedTeamId: 'a' },
    { id: 'round-second', roundId, songId: 'second', assignedTeamId: 'b' }
  )
  data.RoundTeamMember.push({ id: 'member-a', roundId: 'round_1', teamId: 'a', playerId: 'player' })
  data.TeamInvite.push(
    { id: 'invite-in', roundId, teamId: 'a', targetPlayerId: 'outsider', status: 'pending' },
    { id: 'invite-out', roundId, teamId: 'b', targetPlayerId: 'player', status: 'pending' }
  )
  data.TeamApplication.push(
    { id: 'apply-in', roundId, teamId: 'a', playerId: 'outsider', status: 'pending' },
    { id: 'apply-out', roundId, teamId: 'b', playerId: 'player', status: 'pending' }
  )

  const request = launch(t)
  const [admin, player, captain, outsider] = await Promise.all(
    ['fixture-admin', 'fixture-player', 'fixture-captain', 'fixture-outsider'].map(code => login(request, code))
  )
  const post = (path, token, body = {}) => request(`/teams/${path}`, { method: 'POST', token, body })
  assert.equal((await post('a/lock', admin)).status, 200)
  const teams = await request('/teams/free/list?roundId=round-1', { token: player })
  assert.equal(teams.json.data.teams.find(team => team.id === 'a').locked, true)
  const roster = await request('/teams?roundId=round-1', { token: player })
  assert.equal(roster.json.data.find(team => team.id === 'a').members[0].playerId, 'player')
  const songs = await request('/teams/song-options?roundId=round-1', { token: player })
  assert.equal(songs.json.data.options.find(option => option.teamId === 'a').locked, true)

  for (const [path, token, body] of [
    ['free/leave', player, { roundId: 'round-1' }],
    ['free/join', outsider, { roundId, teamId: 'a' }],
    ['select-song', outsider, { roundId, songId: 'first' }],
    ['select-song', player, { roundId, songId: 'second' }],
    ['invites/invite-in/accept', outsider],
    ['invites/invite-out/accept', player],
    ['a/applications/outsider/accept', player],
    ['b/applications/player/accept', captain],
    ['a/invite', player, { playerId: 'outsider' }]
  ]) {
    const result = await post(path, token, body)
    assert.equal(result.status, 403, path)
    assert.equal(result.json.code, 'TEAM_LOCKED', path)
  }
  assert.deepEqual(data.RoundTeamMember.map(member => member.id), ['member-a'])
  assert.equal(data.RoundTeam.find(team => team.id === 'a').captainId, 'player')
  assert.equal(data.TeamInvite.length, 2)
  assert.equal(data.TeamApplication.length, 2)

  assert.equal((await post('a/unlock', admin)).status, 200)
  assert.equal((await post('free/leave', player, { roundId })).status, 200)
  assert.equal((await post('invites/invite-in/accept', outsider)).status, 200)
  assert.deepEqual(data.RoundTeamMember.map(member => [member.playerId, member.teamId]), [['outsider', 'a']])
})

test('only the current free-team captain can remove members and manage their roster lock', async t => {
  resetFixtures()
  const roundId = 'free-team-round'
  const round = { id: roundId, seasonId: 'season', index: 1, groupingMode: 'free', teamReleased: true }
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push(round)
  data.User.push(
    { id: 'member', name: '队员', role: 'player', loginCode: 'fixture-member' },
    { id: 'outsider', name: '其他选手', role: 'captain', loginCode: 'fixture-outsider' }
  )
  data.RoundTeam.push(
    { id: 'a', name: '甲队', roundId: 'round_1', maxMembers: 3 },
    { id: 'b', name: '乙队', roundId, captainId: 'outsider', maxMembers: 3 }
  )
  data.RoundTeamMember.push({ id: 'other-round', roundId: 'round-2', teamId: 'a', playerId: 'member' })

  const request = launch(t)
  const [admin, captain, member, outsider] = await Promise.all(
    ['fixture-admin', 'fixture-player', 'fixture-member', 'fixture-outsider'].map(code => login(request, code))
  )
  const post = (path, token, body) => request(`/teams/${path}`, { method: 'POST', token, body })
  const manage = (action, token = captain, fields = {}) => post('free/manage', token, { roundId: 'round-1', teamId: 'a', action, ...fields })
  const currentTeam = async () => (await request('/teams/free/list?roundId=round-1', { token: captain })).json.data.teams.find(team => team.id === 'a')

  assert.equal((await post('free/join', captain, { roundId, teamId: 'a' })).status, 200)
  assert.equal((await post('free/join', member, { roundId, teamId: 'a' })).status, 200)
  assert.equal((await currentTeam()).captainId, 'player')
  assert.equal((await currentTeam()).members.find(entry => entry.playerId === 'member').awaitingCaptainApproval, true)
  assert.equal((await manage('lock', member)).json.code, 'NOT_CAPTAIN')
  assert.equal((await manage('kick', outsider, { playerId: 'member' })).json.code, 'NOT_CAPTAIN')
  assert.equal((await manage('kick', captain, { playerId: 'player' })).json.code, 'CANNOT_KICK_CAPTAIN')
  assert.equal((await manage('kick', captain, { playerId: 'outsider' })).json.code, 'MEMBER_NOT_FOUND')
  assert.equal((await manage('approve', captain, { playerId: 'member' })).status, 200)

  assert.equal((await manage('lock')).status, 200)
  assert.equal((await currentTeam()).lockedByCaptain, true)
  assert.equal((await post('free/join', outsider, { roundId, teamId: 'a' })).json.code, 'TEAM_LOCKED')
  assert.equal((await post('free/leave', member, { roundId })).json.code, 'TEAM_LOCKED')
  assert.equal((await manage('kick', captain, { playerId: 'member' })).json.code, 'TEAM_LOCKED')
  assert.equal((await manage('unlock')).status, 200)

  data.PerformanceValue.push(
    { roundId, playerId: 'member', rating: 'A' },
    { roundId, playerId: 'player', rating: 'B' },
    { roundId: 'round-2', playerId: 'member', rating: 'S' }
  )
  const removed = await manage('kick', captain, { playerId: 'member' })
  assert.equal(removed.status, 200)
  assert.equal(removed.json.data.ratingReset, true)
  assert.deepEqual(data.PerformanceValue.map(value => value.rating), [undefined, 'B', 'S'])
  assert.deepEqual((await currentTeam()).members.map(entry => entry.playerId), ['player'])
  assert.deepEqual(data.RoundTeamMember.filter(entry => entry.playerId === 'member').map(entry => entry.id), ['other-round'])
  assert.equal((await post('free/join', member, { roundId, teamId: 'a' })).status, 200)

  assert.equal((await manage('lock')).status, 200)
  assert.equal((await manage('kick', captain, { playerId: 'member' })).status, 200)
  assert.equal((await post('a/lock', admin, {})).status, 200)
  assert.equal((await currentTeam()).lockedByCaptain, false)
  assert.equal((await manage('unlock')).json.code, 'TEAM_LOCKED')
  assert.equal((await post('a/unlock', admin, {})).status, 200)
  assert.equal((await manage('lock')).status, 200)
  const releaseTeaming = released => request('/concurrent/release', {
    method: 'POST', token: admin, body: { roundId, action: 'team', released }
  })
  assert.equal((await releaseTeaming(false)).status, 200)
  assert.equal((await manage('lock')).json.code, 'TEAM_NOT_RELEASED')
  assert.equal((await currentTeam()).lockedByCaptain, true)
  assert.equal((await releaseTeaming(true)).status, 200)
  assert.equal((await currentTeam()).locked, false)
  assert.equal((await currentTeam()).lockedByCaptain, false)
  round.groupingMode = 'captain'
  assert.equal((await manage('lock')).json.code, 'TEAM_NOT_RELEASED')
})

test('free teams support mixed songs, captain approval, and a fresh roll after removal', async t => {
  resetFixtures()
  const roundId = 'free-mixed-preset'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, groupingMode: 'free', teamReleased: true, songReleased: true })
  data.User.push(
    { id: 'member', name: '待确认队员', role: 'player', loginCode: 'fixture-member' },
    { id: 'second', name: '自行组队的队长', role: 'player', loginCode: 'fixture-second' }
  )
  for (const [songId, difficulty] of [['fixed', 4], ['later', 8]]) {
    data.Song.push({ id: songId, name: songId, difficulty })
    data.RoundSong.push({ id: 'round-' + songId, roundId, songId, songType: 'team_show', assignedTeamId: null })
  }
  data.TrainingStatus.push({ id: 'trained-member', roundId, playerId: 'member', finished: true })
  const request = launch(t)
  const [admin, captain, member, second] = await Promise.all(['fixture-admin', 'fixture-player', 'fixture-member', 'fixture-second']
    .map(code => login(request, code)))
  const write = (path, token, body, method = 'POST') => request(path, { method, token, body: { roundId, ...body } })
  const setup = freeTeamOptions => write('/teams/setup', admin, {
    groupingMode: 'free', teamCount: 2, teamSizes: [2, 2], freeTeamOptions
  }, 'PUT')
  const options = [{ captainId: 'player', songId: 'fixed' }, { captainId: null, songId: null }]
  const configured = await setup(options)
  assert.equal(configured.status, 200, configured.json.error)
  assert.equal((await setup(options)).status, 200)
  assert.equal(data.RoundTeamMember.length, 1)
  const [firstTeam, secondTeam] = configured.json.data
  assert.equal(firstTeam.presetCaptainId, 'player')
  assert.equal((await write('/teams/free/leave', captain, {})).json.code, 'PRESET_CAPTAIN')
  assert.equal((await setup([options[0], { captainId: 'player', songId: null }])).status, 409)

  const manage = (action, playerId) => write('/teams/free/manage', captain, { teamId: firstTeam.id, action, playerId })
  const join = () => write('/teams/free/join', member, { teamId: firstTeam.id })
  const roll = () => write('/performance/roll-rating', member, {})
  const readRating = async () => (await request(`/performance/my-rating-info?roundId=${roundId}`, { token: member })).json.data
  assert.equal((await join()).json.data.awaitingCaptainApproval, true)
  assert.equal((await roll()).json.code, 'TEAM_APPROVAL_REQUIRED')
  assert.equal((await readRating()).awaitingCaptainApproval, true)
  assert.equal((await write('/performance/roll-rating-admin', admin, { playerId: 'member' })).json.code, 'TEAM_APPROVAL_REQUIRED')
  assert.equal((await write('/performance/roll-rating-admin/batch', admin, {})).json.data.generatedCount, 1)
  assert.equal(data.PerformanceValue.some(value => value.playerId === 'member'), false)
  assert.equal((await manage('kick', 'member')).status, 200)
  assert.equal((await join()).status, 200)
  assert.equal((await manage('approve', 'member')).status, 200)
  const firstRoll = await roll()
  assert.equal(firstRoll.status, 200)
  assert.equal(firstRoll.json.data.songName, 'fixed')
  const draw = data.PerformanceValue.find(value => value.playerId === 'member')
  draw.performanceValue = 83
  assert.equal((await manage('kick', 'member')).json.data.ratingReset, true)
  assert.equal((await roll()).json.code, 'NO_TEAM')
  const removedRating = await readRating()
  assert.equal(removedRating.hasTeam, false)
  assert.equal(removedRating.finished, true)
  assert.equal(removedRating.rating, null)
  assert.equal(removedRating.roll, null)
  assert.equal(draw.teamId, null)
  assert.equal(draw.performanceValue, 83)
  for (const field of ['ratingFaces', 'ratingDifficulty', 'ratingSnapshot', 'ratingMainAttr', 'rolledAt']) {
    assert.equal(Object.hasOwn(draw, field), false, field)
  }

  assert.equal((await write('/teams/free/join', second, { teamId: secondTeam.id })).json.data.awaitingCaptainApproval, false)
  const ballot = '/performance/show-format/song-ballot'
  const opened = await write(ballot + '/open', admin, { kinds: ['team_show'], deadline: new Date(Date.now() + 60_000).toISOString() })
  assert.equal(opened.status, 200, opened.json.error)
  assert.deepEqual(opened.json.data.ballot.pools[0].stages.map(stage => stage.songId), ['later'])
  const closed = await write(ballot + '/close', admin, {})
  assert.equal(closed.json.data.ballot.status, 'settled', closed.json.data.ballot.error)
  assert.equal(data.TeamSong.find(row => row.teamId === firstTeam.id).songId, 'fixed')
  assert.equal(data.TeamSong.find(row => row.teamId === secondTeam.id).songId, 'later')
  assert.equal((await write('/teams/free/join', member, { teamId: secondTeam.id })).json.data.awaitingCaptainApproval, true)
  assert.equal((await roll()).json.code, 'TEAM_APPROVAL_REQUIRED')
  const manageSecond = action => write('/teams/free/manage', second, { teamId: secondTeam.id, action, playerId: 'member' })
  assert.equal((await manageSecond('approve')).status, 200)
  const nextRoll = await roll()
  assert.equal(nextRoll.status, 200, nextRoll.json.error)
  assert.equal(nextRoll.json.data.alreadyRolled, undefined)
  assert.equal(nextRoll.json.data.songName, 'later')
  assert.equal(nextRoll.json.data.difficulty, 8)
  assert.equal(data.PerformanceValue.find(value => value.playerId === 'member').teamId, secondTeam.id)
  assert.equal(data.PerformanceValue.find(value => value.playerId === 'member').performanceValue, 83)

  data.TeamPerformance.push({ roundId, teamId: secondTeam.id })
  assert.equal((await manageSecond('kick')).json.code, 'ALREADY_SETTLED')
  assert.equal((await readRating()).rating, nextRoll.json.data.rating)
})

test('free teams can form and lock before songs are imported, then choose a song by ballot', async t => {
  resetFixtures()
  const roundId = 'free-team-deferred-songs'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, groupingMode: 'free', teamCount: 2, teamReleased: true })
  data.User.push({ id: 'second', name: '第二位选手', role: 'player', loginCode: 'fixture-second' })
  data.RoundTeam.push(
    { id: 'a', name: '甲队', roundId, index: 1, maxMembers: 3 },
    { id: 'b', name: '乙队', roundId, index: 2, maxMembers: 3 }
  )

  const request = launch(t)
  const [admin, first, second] = await Promise.all(['fixture-admin', 'fixture-player', 'fixture-second'].map(code => login(request, code)))
  const post = (path, token, body) => request(path, { method: 'POST', token, body: { roundId, ...body } })
  const options = async () => (await request(`/teams/song-options?roundId=${roundId}`, { token: first })).json.data.options

  assert.deepEqual(await options(), [])
  assert.equal((await post('/teams/free/join', first, { teamId: 'a' })).status, 200)
  assert.equal((await post('/teams/free/join', second, { teamId: 'b' })).status, 200)
  assert.equal((await post('/teams/free/manage', first, { teamId: 'a', action: 'lock' })).status, 200)
  assert.deepEqual(data.TeamSong, [])

  for (const songId of ['first', 'second']) {
    data.Song.push({ id: songId, name: songId })
    data.RoundSong.push({ id: 'round-' + songId, roundId, songId, songType: 'team_show', assignedTeamId: null })
  }
  assert.deepEqual((await options()).map(option => option.teamId), [null, null])
  assert.equal((await post('/teams/select-song', first, { songId: 'first' })).json.code, 'TEAM_NOT_FOUND')
  assert.equal((await post('/concurrent/release', admin, { action: 'song', released: true })).status, 200)

  const ballotPath = '/performance/show-format/song-ballot'
  const opened = await post(ballotPath + '/open', admin, { kinds: ['team_show'], deadline: new Date(Date.now() + 60_000).toISOString() })
  assert.equal(opened.status, 200, opened.json.error)
  assert.equal((await post(ballotPath + '/submit', first, { choices: [{ poolId: 'team_show-0', stageIds: ['round-second'] }] })).status, 200)
  const closed = await post(ballotPath + '/close', admin, {})
  assert.equal(closed.status, 200, closed.json.error)
  assert.equal(closed.json.data.ballot.status, 'settled', closed.json.data.ballot.error)
  assert.equal(data.TeamSong.find(row => row.teamId === 'a')?.songId, 'second')
  assert.deepEqual((await options()).map(option => option.teamId), ['b', 'a'])
  assert.equal(data.RoundTeam.find(team => team.id === 'a').locked, true)
})

test('a saved performance roll locks team and song until an administrator resets it', async t => {
  resetFixtures()
  const roundId = 'performance-one'
  const nextRoundId = 'performance-two'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push(
    { id: roundId, seasonId: 'season', index: 1, groupingMode: 'free', songPoolIds: ['first', 'second'], teamReleased: true },
    { id: nextRoundId, seasonId: 'season', index: 2, groupingMode: 'free' }
  )
  data.User.push({ id: 'captain', name: '队长', role: 'captain', loginCode: 'fixture-captain' })
  data.RoundTeam.push(
    { id: 'a', roundId, index: 1, name: '甲队', maxMembers: 3 },
    { id: 'b', roundId, index: 2, name: '乙队', captainId: 'captain', maxMembers: 3 },
    { id: 'c', roundId: nextRoundId, index: 1, name: '丙队', maxMembers: 3 }
  )
  data.Song.push({ id: 'first', name: '第一首' }, { id: 'second', name: '第二首' })
  data.RoundSong.push({ id: 'round-first', roundId, songId: 'first', assignedTeamId: 'a' })
  data.RoundTeamMember.push({ id: 'captain-b', roundId, teamId: 'b', playerId: 'captain' })
  data.TrainingStatus.push({ id: 'training', roundId, playerId: 'player', finished: true })
  data.PerformanceValue.push({ id: 'draw', roundId: 'round_1', playerId: 'player', performanceValue: 5 })

  const request = launch(t)
  const player = await login(request, 'fixture-player')
  const captain = await login(request, 'fixture-captain')
  const post = (path, body, token = player) => request(path, { method: 'POST', token, body })
  const readLock = async (path, token = player) => {
    const response = await request(path, { token })
    assert.equal(response.status, 200, response.json.error)
    return response.json.data.selectionLocked
  }
  const teams = '/teams/free/list?roundId=round_1'
  const songs = '/teams/song-options?roundId=round-1'
  assert.equal((await post('/performance/roll-rating', { roundId })).json.code, 'NO_TEAM')
  assert.equal(await readLock(teams), false)
  assert.equal(await readLock(songs), false)
  assert.equal((await post('/teams/select-song', { roundId, songId: 'first' })).status, 200)
  const roll = await post('/performance/roll-rating', { roundId })
  assert.equal(roll.status, 200, roll.json.error)
  assert.equal(await readLock(teams), true)
  assert.equal(await readLock(songs), true)
  assert.equal(await readLock(songs, captain), false)

  data.TeamInvite.push({ id: 'invite', roundId, teamId: 'b', targetPlayerId: 'player', status: 'pending' })
  data.TeamApplication.push({ id: 'application', roundId, teamId: 'b', playerId: 'player', status: 'pending' })
  for (const [path, body, token] of [
    ['/teams/free/leave', { roundId: 1 }],
    ['/teams/free/join', { roundId: nextRoundId, teamId: 'b' }],
    ['/teams/select-song', { roundId: 'round_1', songId: 'second' }],
    ['/teams/invites/invite/accept', {}],
    ['/teams/b/applications/player/accept', { roundId }, captain]
  ]) {
    const rejected = await post(path, body, token)
    assert.equal(rejected.status, 409, path)
    assert.equal(rejected.json.code, 'PERFORMANCE_SELECTION_LOCKED', path)
  }
  assert.deepEqual(data.RoundTeamMember.filter(member => member.playerId === 'player').map(member => member.teamId), ['a'])
  assert.deepEqual(data.TeamSong.map(song => song.songId), ['first'])
  assert.equal((await post('/performance/roll-rating', { roundId })).json.data.roll, roll.json.data.roll)
  assert.equal((await post('/teams/free/join', { roundId: nextRoundId, teamId: 'c' })).status, 200)
  assert.equal((await post('/teams/free/leave', { roundId: nextRoundId })).status, 200)

  const admin = await login(request, 'fixture-admin')
  const resetPath = '/performance/reset-rating'
  const playerReset = { roundId, playerId: 'player' }
  data.PerformanceValue.push(
    { id: 'captain-roll', roundId, playerId: 'captain', rating: 'A', ratingRoll: 1 },
    { id: 'next-roll', roundId: nextRoundId, playerId: 'captain', rating: 'B', ratingRoll: 2 }
  )
  const readRating = async () => (await request('/performance/my-rating-info?roundId=' + roundId, { token: player })).json.data
  assert.equal((await post(resetPath, playerReset)).status, 403)
  assert.equal((await post(resetPath, { roundId, playerId: '' }, admin)).status, 400)
  assert.equal((await post(resetPath, playerReset, admin)).status, 200)
  const cleared = await readRating()
  assert.equal(cleared.rating, null)
  assert.equal(cleared.roll, null)
  assert.equal(cleared.finished, true)
  const draw = data.PerformanceValue.find(row => row.id === 'draw')
  assert.equal(draw.performanceValue, 5)
  for (const field of ['rating', 'ratingRoll', 'ratingFaces', 'ratingDifficulty', 'ratingMainAttr', 'ratingSnapshot', 'rolledAt']) {
    assert.equal(Object.hasOwn(draw, field), false, field)
  }
  assert.equal(data.PerformanceValue.find(row => row.id === 'captain-roll').rating, 'A')
  assert.equal(await readLock(teams), false)
  assert.equal(await readLock(songs), false)
  const reroll = await post('/performance/roll-rating', { roundId })
  assert.equal(reroll.status, 200, reroll.json.error)
  assert.equal(reroll.json.data.alreadyRolled, undefined)
  assert.equal((await post(resetPath, { roundId }, admin)).status, 200)
  assert.equal((await readRating()).rating, null)
  assert.equal(data.PerformanceValue.find(row => row.id === 'captain-roll').rating, undefined)
  assert.equal(data.PerformanceValue.find(row => row.id === 'next-roll').rating, 'B')

  assert.equal((await post('/teams/free/join', { roundId: nextRoundId, teamId: 'c' })).status, 200)
  data.TrainingStatus.push({ id: 'next-training', roundId: nextRoundId, playerId: 'player', finished: true })
  data.TeamSong.push({ id: 'next-song', roundId: nextRoundId, teamId: 'c', songId: 'second' })
  const [nextRoll, leave] = await Promise.all([
    post('/performance/roll-rating', { roundId: nextRoundId }),
    post('/teams/free/leave', { roundId: 'round_2' })
  ])
  if (nextRoll.status === 200) {
    assert.equal(leave.json.code, 'PERFORMANCE_SELECTION_LOCKED')
  } else {
    assert.equal(nextRoll.json.code, 'NO_TEAM')
    assert.equal(leave.status, 200)
  }
})

test('batch performance ratings fill missing rolls only for eligible players in the requested round', async t => {
  resetFixtures()
  const roundId = 'performance-current'
  const nextRoundId = 'performance-next'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push(
    { id: roundId, seasonId: 'season', index: 1 },
    { id: nextRoundId, seasonId: 'season', index: 2 }
  )
  for (const id of ['new-player', 'rated', 'no-team', 'no-song', 'missing-song', 'other-round', 'eliminated']) {
    data.User.push({ id, name: id, role: 'player', status: id === 'eliminated' ? 'eliminated' : 'active' })
  }
  data.RoundTeamMember.push(
    ...['new-player', 'rated', 'eliminated', 'admin'].map(playerId => ({ roundId, teamId: 'a', playerId })),
    { roundId: 'round_1', teamId: 'a', playerId: 'player' },
    { roundId, teamId: 'b', playerId: 'no-song' },
    { roundId, teamId: 'c', playerId: 'missing-song' },
    { roundId: nextRoundId, teamId: 'd', playerId: 'other-round' }
  )
  data.Song.push({ id: 'first', name: '第一首', difficulty: 4 })
  data.TeamSong.push(
    { roundId: 'round-1', teamId: 'a', songId: 'first' },
    { roundId, teamId: 'c', songId: 'deleted-song' },
    { roundId: nextRoundId, teamId: 'd', songId: 'first' }
  )
  const priorRoll = { id: 'rated-roll', roundId: 'round-1', playerId: 'rated', rating: 'A', ratingRoll: 1, rolledAt: 'original' }
  const nextRoll = { id: 'next-roll', roundId: nextRoundId, playerId: 'player', rating: 'B', ratingRoll: 2 }
  data.PerformanceValue.push(
    { ...priorRoll }, { ...nextRoll },
    { id: 'existing-draw', roundId: 'round_1', playerId: 'player', teamId: 'a', performanceValue: 5 }
  )

  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const player = await login(request, 'fixture-player')
  const generate = (token, target = roundId) => request('/performance/roll-rating-admin/batch', {
    method: 'POST', token, body: { roundId: target }
  })
  assert.equal((await generate(player)).status, 403)
  assert.equal((await generate(admin, 'missing-round')).status, 404)

  const results = await Promise.all([generate(admin), generate(admin, 'round-1')])
  for (const result of results) assert.equal(result.status, 200, result.json.error)
  assert.deepEqual(results.map(result => result.json.data.generatedCount).sort(), [0, 2])
  assert.equal(data.PerformanceValue.length, 4)
  assert.deepEqual(data.PerformanceValue.find(value => value.id === priorRoll.id), priorRoll)
  assert.deepEqual(data.PerformanceValue.find(value => value.id === nextRoll.id), nextRoll)
  const existingDraw = data.PerformanceValue.find(value => value.id === 'existing-draw')
  const newDraw = data.PerformanceValue.find(value => value.playerId === 'new-player')
  assert.equal(existingDraw.performanceValue, 5)
  assert.equal(existingDraw.roundId, 'round_1')
  assert.equal(newDraw.roundId, roundId)
  for (const draw of [existingDraw, newDraw]) {
    assert.ok(draw.rating && draw.rolledAt)
    assert.ok(draw.ratingRoll >= 1 && draw.ratingRoll <= draw.ratingFaces.total)
    assert.equal(draw.ratingSnapshot.roll, draw.ratingRoll)
  }
  const info = await request('/performance/my-rating-info?roundId=' + roundId, { token: player })
  assert.equal(info.json.data.roll, existingDraw.ratingRoll)
  assert.equal(info.json.data.finished, false)

  data.RoundShowFormat.push({ _id: roundId, stageResults: [{ kind: 'team_show' }] })
  const settled = await generate(admin)
  assert.equal(settled.status, 409)
  assert.equal(settled.json.code, 'ALREADY_SETTLED')
})

test('preseason draws require every reroll and settle unfinished players at kickoff', async t => {
  resetFixtures()
  const base = { vocal: 3, dance: 55, charm: 98 }
  const original = { vocal: 30, dance: 30, charm: 30 }
  const legacyClaim = { attributes: { ...base, vocal: 105 }, claimedAt: '2026-07-15T00:00:00.000Z' }
  Object.assign(data.User[0], { attributes: original })
  for (const id of ['partial', 'absent', 'legacy', 'eliminated']) {
    data.User.push({
      id, name: id, loginCode: id, role: id === 'partial' ? 'captain' : 'player',
      status: id === 'eliminated' ? 'eliminated' : 'active', attributes: original
    })
  }
  Object.assign(data.User.find(player => player.id === 'legacy'), {
    attributes: legacyClaim.attributes, initialAttributesClaim: legacyClaim
  })

  const request = launch(t)
  const [admin, player, partial, absent, legacy] = await Promise.all(
    ['fixture-admin', 'fixture-player', 'partial', 'absent', 'legacy'].map(code => login(request, code))
  )
  const root = '/season/initial-attributes'
  const read = async token => (await request(root, { token })).json.data
  const progress = async id => (await read(admin)).playerProgress.find(entry => entry.id === id)
  const configure = body => request(root, { token: admin, method: 'PUT', body })
  const claim = (token, version) => request(root + '/claim', { token, method: 'POST', body: { version } })
  const reroll = (token, draw, digit) => request(root + '/reroll', {
    token, method: 'POST', body: { digit, drawId: draw.id, used: draw.used }
  })
  const { config } = await read(admin)
  const rule = {
    ...config, enabled: true, mode: 'fixed',
    ranges: Object.fromEntries(Object.entries(base).map(([key, value]) => [key, { min: value, max: value }]))
  }
  assert.equal(config.rerolls, 3)
  assert.deepEqual(await progress('absent'), { id: 'absent', name: 'absent', status: 'unstarted' })
  assert.equal(await progress('eliminated'), undefined)
  assert.equal((await configure({ ...rule, rerolls: -1 })).status, 400)
  assert.equal((await configure({ ...rule, ranges: { ...rule.ranges, vocal: { min: 100, max: 100 } } })).status, 400)
  const { config: opened } = (await configure(rule)).json.data

  const begins = await Promise.all([claim(player, opened.version), claim(player, opened.version)])
  assert.deepEqual(begins[0].json.data, begins[1].json.data)
  let draw = begins[0].json.data.draw
  assert.deepEqual(draw.attributes, base)
  assert.equal(draw.required, 3)
  assert.deepEqual(await progress('player'), { id: 'player', name: '选手', status: 'drawing', used: 0, required: 3 })
  assert.equal((await reroll(player, draw, 6)).status, 400)
  assert.equal((await reroll(partial, draw, 1)).status, 409)

  const concurrent = await Promise.all([reroll(player, draw, 1), reroll(player, draw, 1)])
  assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 409])
  const first = await read(player)
  assert.equal(first.draw.used, 1)
  assert.equal(first.playerProgress, undefined)
  assert.deepEqual(await progress('player'), { id: 'player', name: '选手', status: 'drawing', used: 1, required: 3 })
  assert.equal(first.claim, null)
  assert.deepEqual(first.attributes, original)
  assert.notEqual(first.draw.attributes.vocal, draw.attributes.vocal)
  assert.equal(first.draw.attributes.dance, base.dance)
  assert.equal(first.draw.attributes.charm, base.charm)
  draw = first.draw

  const { config: updated } = (await configure({ ...opened, rerolls: 4 })).json.data
  const second = (await reroll(player, draw, 1)).json.data
  assert.equal(second.draw.required, 3)
  assert.equal((await progress('player')).required, 3)
  assert.equal(second.claim, null)
  assert.notEqual(second.draw.attributes.vocal, draw.attributes.vocal)
  const completed = (await reroll(player, second.draw, 1)).json.data
  assert.equal(completed.draw, null)
  assert.equal(completed.claim.automatic, false)
  assert.deepEqual(await progress('player'), { id: 'player', name: '选手', status: 'locked', source: 'player' })
  assert.notEqual(completed.attributes.vocal, second.draw.attributes.vocal)
  assert.equal(Math.floor(completed.attributes.vocal / 10), 0)
  assert.equal((await reroll(player, second.draw, 1)).status, 409)

  const partialStart = (await claim(partial, updated.version)).json.data.draw
  assert.equal(partialStart.required, 4)
  const partialDraw = (await reroll(partial, partialStart, 0)).json.data.draw
  assert.notEqual(partialDraw.attributes.vocal, base.vocal)
  assert.equal(partialDraw.attributes.vocal % 10, base.vocal)
  assert.equal((await read(admin)).drawing, 1)
  const closed = await configure({ ...updated, enabled: false })
  assert.equal(closed.status, 200)
  assert.equal((await read(partial)).open, true)
  assert.equal((await read(absent)).open, false)

  const advance = () => request('/admin/progress/next', { token: admin, method: 'POST', body: {} })
  assert.equal((await advance()).status, 200)
  for (const [token, before] of [[partial, partialDraw.attributes], [absent, base]]) {
    const settled = await read(token)
    assert.equal(settled.open, false)
    assert.equal(settled.draw, null)
    assert.equal(settled.claim.automatic, true)
    assert.deepEqual(settled.claim.attributes, settled.attributes)
    for (const key of Object.keys(before)) {
      assert.equal(Math.floor(settled.attributes[key] / 10), Math.floor(before[key] / 10))
      assert.notEqual(settled.attributes[key] % 10, before[key] % 10)
    }
  }
  assert.deepEqual((await read(player)).claim, completed.claim)
  assert.deepEqual((await read(legacy)).claim, legacyClaim)
  assert.deepEqual(data.User.find(user => user.id === 'eliminated').attributes, original)
  assert.equal((await reroll(partial, partialDraw, 0)).status, 409)
  const settled = await read(absent)
  assert.equal((await progress('absent')).source, 'system')

  const reopenResponse = await request(root + '/reopen', {
    token: admin, method: 'POST', body: { playerIds: ['partial'] }
  })
  assert.equal(reopenResponse.status, 200, JSON.stringify(reopenResponse.json))
  const reopened = reopenResponse.json.data
  assert.equal(reopened.reopened, true)
  assert.equal(reopened.redraw, 1)
  assert.equal(reopened.redrawCandidates.length, 2)
  assert.equal(reopened.redrawCandidates.find(candidate => candidate.id === 'partial').selected, true)
  assert.equal(reopened.redrawCandidates.find(candidate => candidate.id === 'absent').selected, false)
  assert.equal(reopened.playerProgress.find(entry => entry.id === 'partial').status, 'pending-redraw')
  const forbidden = await request(root + '/reopen', {
    token: player, method: 'POST', body: { playerIds: ['partial'] }
  })
  assert.equal(forbidden.status, 403)
  assert.equal((await request(root + '/reopen', {
    token: admin, method: 'POST', body: { playerIds: [] }
  })).status, 400)
  assert.equal((await request(root + '/reopen', {
    token: admin, method: 'POST', body: { playerIds: ['player'] }
  })).status, 400)
  const redrawable = await read(partial)
  assert.equal(redrawable.open, true)
  assert.equal(redrawable.claim, null)
  assert.equal(redrawable.redraw, true)
  const adjusted = (await request(root + '/reopen', {
    token: admin, method: 'POST', body: { playerIds: ['partial', 'absent'] }
  })).json.data
  assert.equal(adjusted.redraw, 2)
  const adjustedBack = (await request(root + '/reopen', {
    token: admin, method: 'POST', body: { playerIds: ['partial'] }
  })).json.data
  assert.equal(adjustedBack.redraw, 1)
  const untouched = await read(absent)
  assert.equal(untouched.redraw, false)
  assert.equal(untouched.claim.automatic, true)
  let redraw = (await claim(partial, redrawable.version)).json.data
  assert.ok(redraw.draw)
  assert.deepEqual(await progress('partial'), { id: 'partial', name: 'partial', status: 'redrawing', used: 0, required: 4 })
  while (redraw.draw) {
    redraw = (await reroll(partial, redraw.draw, 0)).json.data
  }
  assert.equal(redraw.claim.automatic, false)
  assert.deepEqual(redraw.attributes, redraw.claim.attributes)
  const afterRedraw = await read(admin)
  assert.equal(afterRedraw.redraw, 0)
  assert.equal(afterRedraw.redrawCandidates.length, 1)
  assert.equal(afterRedraw.playerProgress.find(entry => entry.id === 'partial').status, 'locked')
  const closedAgain = (await request(root + '/close', { token: admin, method: 'POST' })).json.data
  assert.equal(closedAgain.reopened, false)
  assert.equal(closedAgain.locked, true)
  assert.equal((await read(partial)).open, false)
  assert.deepEqual((await read(partial)).claim, redraw.claim)
  assert.equal((await read(admin)).redraw, 0)

  assert.equal((await request('/season/set', {
    token: admin, method: 'POST', body: { round: 1, stage: 'preparation' }
  })).status, 200)
  assert.equal((await advance()).status, 200)
  const afterReset = await read(absent)
  assert.deepEqual(afterReset.claim, settled.claim)
  assert.deepEqual(afterReset.attributes, settled.attributes)
  assert.equal(afterReset.open, settled.open)
})

test('user directory hides credentials from players and logout only revokes the current session', async t => {
  resetFixtures()
  const request = launch(t)
  const token = await login(request, 'fixture-player')
  const otherSession = await login(request, 'fixture-player')
  const adminToken = await login(request, 'fixture-admin')

  const visible = await request('/users', { token })
  assert.equal(visible.status, 200)
  assert.equal(visible.json.data.list.length, 2)
  assert.ok(visible.json.data.list.every(user => !Object.hasOwn(user, 'loginCode')))
  assert.equal((await request('/users/admin', { token })).json.data.loginCode, undefined)
  assert.deepEqual((await request('/users?keyword=fixture-admin', { token })).json.data.list, [])
  assert.equal((await request('/users/admin', { token: adminToken })).json.data.loginCode, 'fixture-admin')

  assert.equal((await request('/auth/logout', { token, method: 'POST' })).status, 200)
  assert.equal((await request('/auth/me', { token })).status, 401)
  assert.equal((await request('/auth/me', { token: otherSession })).status, 200)
  assert.equal((await request('/users/player', {
    token: adminToken, method: 'PUT', body: { loginCode: 'fixture-new-player' }
  })).status, 200)
  assert.equal((await request('/auth/me', { token: otherSession })).status, 401)
  assert.equal((await request('/users/admin', {
    token: adminToken, method: 'PUT', body: { role: 'player' }
  })).status, 200)
  assert.equal((await request('/users/stats', { token: adminToken })).status, 401)
})

test('remembered accounts create fresh sessions and can be forgotten independently', async t => {
  resetFixtures()
  const request = launch(t)
  const issue = (code, remember, expectedUserId) =>
    request('/auth/login', { method: 'POST', body: { code, remember, expectedUserId } })
  const savedLogin = (userId, rememberToken) =>
    request('/auth/remembered-login', { method: 'POST', body: { userId, rememberToken } })

  const ordinary = await issue('fixture-player', false)
  assert.equal(ordinary.status, 200)
  assert.equal(ordinary.json.rememberToken, undefined)
  assert.equal((await issue('fixture-admin', true, 'player')).status, 400)
  assert.equal(data.RememberedLogin.length, 0)

  const player = (await issue('fixture-player', true, 'player')).json
  const admin = (await issue('fixture-admin', true)).json
  assert.ok(player.rememberToken && admin.rememberToken)
  assert.equal(player.data.loginCode, undefined)
  assert.ok(data.RememberedLogin.every(row => row._id !== player.rememberToken && row._id !== admin.rememberToken))
  assert.equal((await request('/auth/me', { token: player.rememberToken })).status, 401)
  assert.equal((await savedLogin('admin', player.rememberToken)).status, 401)

  for (const token of [ordinary.json.token, player.token]) {
    assert.equal((await request('/auth/logout', { token, method: 'POST' })).status, 200)
  }
  assert.equal(data.User.find(user => user.id === 'player').hasLogin, false)
  const quick = await savedLogin('player', player.rememberToken)
  assert.equal(quick.status, 200)
  assert.equal(quick.json.data.id, 'player')
  assert.notEqual(quick.json.token, player.token)
  assert.equal((await request('/auth/me', { token: quick.json.token })).status, 200)

  assert.equal((await request('/auth/remembered-login', {
    method: 'DELETE', body: { rememberToken: player.rememberToken }
  })).status, 200)
  assert.equal((await savedLogin('player', player.rememberToken)).json.code, 'REMEMBERED_LOGIN_INVALID')
  assert.equal((await savedLogin('admin', admin.rememberToken)).status, 200)

  const replacement = (await issue('fixture-player', true)).json
  assert.equal((await request('/users/player', {
    token: admin.token, method: 'PUT', body: { loginCode: 'fixture-rotated-player' }
  })).status, 200)
  assert.equal((await savedLogin('player', replacement.rememberToken)).status, 401)

  data.RememberedLogin.find(row => row.userId === 'admin').expiresAt = new Date(0)
  assert.equal((await savedLogin('admin', admin.rememberToken)).status, 401)
})

test('one login account switches independent contestant identities and remembers the account', async t => {
  resetFixtures()
  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const former = await request('/auth/login', {
    method: 'POST', body: { code: 'fixture-player', remember: true }
  })
  const createdPlayer = await request('/users', { token: admin, method: 'POST', body: { name: '选手乙' } })
  assert.equal(createdPlayer.status, 201)
  const playerIds = ['player', createdPlayer.json.data.id]
  const accountForm = { name: '实际玩家', loginCode: 'fixture-account', playerIds }
  const created = await request('/login-accounts', { token: admin, method: 'POST', body: accountForm })
  assert.equal(created.status, 201)
  const { id: accountId } = created.json.data
  assert.equal((await request('/login-accounts', {
    token: admin, method: 'POST', body: { ...accountForm, loginCode: 'fixture-conflict' }
  })).status, 409)
  assert.equal((await request('/login-accounts', {
    token: admin, method: 'POST', body: { ...accountForm, playerIds: ['admin'] }
  })).status, 400)
  assert.equal((await request('/auth/me', { token: former.json.token })).status, 401)

  const access = await request('/auth/login', {
    method: 'POST', body: { code: 'fixture-account', expectedAccountId: accountId, remember: true }
  })
  assert.equal(access.status, 200)
  const { token, rememberToken, account, data: first } = access.json
  assert.equal(account.id, accountId)
  assert.equal(account.name, accountForm.name)
  assert.equal(account.loginCode, undefined)
  assert.equal(first.id, playerIds[0])

  const directory = await request('/users', { token })
  assert.deepEqual(directory.json.data.list.map(user => user.id).sort(), ['admin', ...playerIds].sort())
  assert.equal((await request('/login-accounts', { token })).status, 403)
  const list = await request('/auth/players', { token })
  assert.deepEqual(list.json.data.map(player => player.id), playerIds)
  assert.ok(list.json.data.every(player => !Object.hasOwn(player, 'loginCode')))
  assert.equal((await request('/auth/switch-player', { token, method: 'POST', body: { playerId: 'admin' } })).status, 403)

  const send = (token, content) => request('/chat/messages', { token, method: 'POST', body: { content } })
  const messageA = await send(token, '来自甲')
  assert.equal(messageA.status, 201)
  assert.equal(messageA.json.data.senderId, playerIds[0])
  const switched = await request('/auth/switch-player', { token, method: 'POST', body: { playerId: playerIds[1] } })
  assert.equal(switched.status, 200)
  const secondToken = switched.json.data.token
  assert.equal((await request('/auth/me', { token: secondToken })).json.data.id, playerIds[1])
  const messageB = await send(secondToken, '来自乙')
  assert.equal(messageB.status, 201)
  assert.equal(messageB.json.data.senderId, playerIds[1])
  assert.equal((await request(`/chat/messages/${messageA.json.data.id}`, { token: secondToken, method: 'DELETE' })).status, 403)

  const back = await request('/auth/switch-player', {
    token: secondToken, method: 'POST', body: { playerId: playerIds[0] }
  })
  assert.equal(back.status, 200)
  assert.equal(back.json.data.user.id, playerIds[0])
  assert.equal((await request('/auth/logout', { token: back.json.data.token, method: 'POST' })).status, 200)
  for (const expired of [token, secondToken, back.json.data.token]) {
    assert.equal((await request('/auth/me', { token: expired })).status, 401)
  }
  const quick = await request('/auth/remembered-login', { method: 'POST', body: { accountId, rememberToken } })
  assert.equal(quick.status, 200)
  assert.equal(quick.json.account.id, accountId)
  assert.equal(quick.json.data.id, playerIds[0])

  const edited = await request(`/login-accounts/${accountId}`, {
    token: admin, method: 'PUT', body: { ...accountForm, playerIds: [playerIds[1]] }
  })
  assert.equal(edited.status, 200)
  assert.equal((await request('/auth/me', { token: quick.json.token })).status, 401)
  assert.equal((await request('/auth/remembered-login', {
    method: 'POST', body: { userId: 'player', rememberToken: former.json.rememberToken }
  })).status, 401)
  await login(request, 'fixture-player')
  const last = await login(request, 'fixture-account')
  assert.equal((await request(`/login-accounts/${accountId}`, { token: admin, method: 'DELETE' })).status, 200)
  assert.equal((await request('/auth/me', { token: last })).status, 401)
  assert.equal(data.ChatMessage.length, 2)
})

test('access audit filters visits and operations without mixing accounts on a shared IP', async t => {
  resetFixtures()
  const previousHeader = process.env.SF_AUDIT_PROXY_IP_HEADER
  process.env.SF_AUDIT_PROXY_IP_HEADER = 'x-forwarded-for'
  t.after(() => {
    if (previousHeader === undefined) delete process.env.SF_AUDIT_PROXY_IP_HEADER
    else process.env.SF_AUDIT_PROXY_IP_HEADER = previousHeader
  })

  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const created = await request('/login-accounts', {
    token: admin, method: 'POST', body: { name: '实际玩家', loginCode: 'audit-fixture-code', playerIds: ['player'] }
  })
  assert.equal(created.status, 201)
  const accountId = created.json.data.id
  const ip = '203.0.113.21'
  const forwardedFor = `198.51.100.40, ${ip}`
  const visit = (path, options = {}) => request('/logs/page-visit', { method: 'POST', body: { path }, ...options })

  assert.equal((await visit('/games/shengfeng2027/login', { forwardedFor })).status, 200)
  assert.equal((await visit('/games/shengfeng2027/admin/logs', { token: admin, forwardedFor })).status, 200)
  const loggedIn = await request('/auth/login?secret=query-value', {
    method: 'POST', forwardedFor, body: { code: 'audit-fixture-code' }
  })
  assert.equal(loggedIn.status, 200)
  const token = loggedIn.json.token
  assert.equal((await visit('/games/shengfeng2027/player/home', { token, forwardedFor })).status, 200)
  assert.equal((await visit('/games/shengfeng2027/player/home?token=secret', { token, forwardedFor })).status, 400)
  assert.equal((await visit('/games/shengfeng2027/player/home', { forwardedFor })).status, 401)
  assert.equal((await visit('/games/shengfeng2027/admin/logs', { token, forwardedFor })).status, 403)
  assert.equal((await request('/admin/progress/set', { token, method: 'POST', forwardedFor, body: {} })).status, 403)
  assert.equal((await request('/auth/logout', {
    token, method: 'POST', remoteAddress: '203.0.113.210', forwardedFor
  })).status, 200)

  assert.equal((await request('/logs/access')).status, 401)
  const playerToken = (await request('/auth/login', { method: 'POST', body: { code: 'audit-fixture-code' } })).json.token
  assert.equal((await request('/logs/access', { token: playerToken })).status, 403)
  const { json } = await request(`/logs/access?keyword=${ip}`, { token: admin })
  assert.equal(json.data.total, 5)
  assert.ok(json.data.list.every(row => row.ip === ip))
  assert.deepEqual(new Set(json.data.list.map(row => row.accountId)), new Set([null, 'admin', accountId]))
  const loginEntry = json.data.list.find(row => row.operation === '登录')
  assert.equal(loginEntry.path, '/auth/login')
  assert.equal(loginEntry.accountName, '实际玩家')
  assert.equal(loginEntry.playerName, '选手')
  assert.ok(!JSON.stringify(json.data).includes('audit-fixture-code'))
  assert.ok(!JSON.stringify(json.data).includes('query-value'))

  const pages = await request(`/logs/access?category=visit&keyword=${ip}&pageSize=1&page=2`, { token: admin })
  assert.equal(pages.json.data.total, 3)
  assert.equal(pages.json.data.list.length, 1)
  const failed = await request(`/logs/access?category=season&result=failure&keyword=${accountId}`, { token: admin })
  assert.equal(failed.json.data.total, 1)
  assert.equal(failed.json.data.list[0].status, 403)
  assert.equal(data.AccessAudit.find(row => row.operation === '退出登录').ip, '203.0.113.210')
})

test('access audit reports the visitor address and omits the local proxy address', async t => {
  resetFixtures()
  const previousHeader = process.env.SF_AUDIT_PROXY_IP_HEADER
  delete process.env.SF_AUDIT_PROXY_IP_HEADER
  t.after(() => {
    if (previousHeader === undefined) delete process.env.SF_AUDIT_PROXY_IP_HEADER
    else process.env.SF_AUDIT_PROXY_IP_HEADER = previousHeader
  })

  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const visit = async options => {
    const result = await request('/logs/page-visit', {
      method: 'POST', body: { path: '/games/shengfeng2027/login' }, ...options
    })
    assert.equal(result.status, 200)
    return data.AccessAudit.at(-1).ip
  }

  assert.equal(await visit({ realIp: '198.51.100.5' }), null)
  process.env.SF_AUDIT_PROXY_IP_HEADER = 'x-real-ip'
  assert.equal(await visit({ realIp: '2001:db8::5', remoteAddress: '::ffff:7f00:1' }), '2001:db8::5')
  assert.equal(await visit({ realIp: '198.51.100.5', remoteAddress: '203.0.113.5' }), '203.0.113.5')
  assert.equal(await visit({ realIp: '198.51.100.5, 203.0.113.5' }), null)
  assert.equal(await visit({ realIp: '::ffff:127.0.0.1' }), null)
  assert.equal(await visit({}), null)

  data.AccessAudit.at(-1).ip = '127.0.0.1'
  const legacy = await request('/logs/access?keyword=127.0.0.1', { token: admin })
  assert.equal(legacy.json.data.list[0].ip, null)
})

test('admins can move contestants from either table and retain empty login accounts', async t => {
  resetFixtures()
  data.User[0].attributes = { vocal: 0, dance: 45, charm: 65 }
  data.User.push({ id: 'legacy-contestant', name: '旧选手', role: 'captain', loginCode: 'legacy-contestant-code' })
  data.LoginAccount.push({
    _id: 'legacy-account', gameId: 'shengfeng2027', name: '旧账户',
    loginCode: 'legacy-account-code', revision: 'v1', playerIds: ['player']
  })
  await initLoginAccounts()

  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const oldLogin = await login(request, 'legacy-account-code')
  const listAccounts = async () => (await request('/login-accounts', { token: admin })).json.data
  const list = await listAccounts()
  assert.deepEqual(list.map(({ id, playerIds, standalone }) => [id, playerIds, standalone]), [
    ['legacy-account', ['player'], undefined],
    ['legacy-contestant', ['legacy-contestant'], true]
  ])
  const newAccount = await request('/login-accounts', {
    token: admin, method: 'POST', body: { name: '新账户', loginCode: 'new-account-code', playerIds: [] }
  })
  assert.equal(newAccount.status, 201)
  const destination = newAccount.json.data.id

  const move = (accountId, expectedAccountId) => request('/login-accounts/players/player/owner', {
    token: admin, method: 'PUT', body: { accountId, expectedAccountId }
  })
  assert.equal((await move(destination, 'legacy-account')).status, 200)
  assert.equal((await move(null, 'legacy-account')).status, 409)
  assert.equal((await request('/auth/me', { token: oldLogin })).status, 401)
  const newLogin = await login(request, 'new-account-code')
  assert.equal((await request('/auth/me', { token: newLogin })).json.data.id, 'player')
  assert.equal((await listAccounts()).find(entry => entry.id === 'legacy-account').playerIds.length, 0)

  const bulk = await request('/login-accounts/legacy-account', {
    token: admin, method: 'PUT',
    body: { name: '旧账户', loginCode: 'legacy-account-code', playerIds: ['player', 'legacy-contestant'], transfer: true }
  })
  assert.equal(bulk.status, 200)
  const finalAccounts = await listAccounts()
  assert.deepEqual(finalAccounts.find(entry => entry.id === 'legacy-account').playerIds, ['player', 'legacy-contestant'])
  assert.deepEqual(finalAccounts.find(entry => entry.id === destination).playerIds, [])
  assert.deepEqual(finalAccounts.find(entry => entry.id === 'legacy-contestant').playerIds, [])
  assert.equal((await request('/auth/me', { token: newLogin })).status, 401)
  const roster = (await request('/users', { token: admin })).json.data.list
  assert.deepEqual(roster.find(player => player.id === 'player').attributes, { vocal: 0, dance: 45, charm: 65 })
  assert.equal(roster.find(player => player.id === 'legacy-contestant').role, 'captain')
  assert.equal((await initLoginAccounts()).entries.find(entry => entry.id === destination).playerIds.length, 0)
})

test('restart keeps history available, and full reset clears round data and archived history', async t => {
  resetFixtures()
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'performance' })
  data.Round.push({ id: 'live-round', seasonId: 'season', index: 1 })
  data.RoundTeam.push({ id: 'team', roundId: 'round-1' })
  data.PlayerPerformance.push({ id: 'score', roundId: 'live-round' })
  for (const name of ['TrainingCardPool', 'TrainingStatus', 'AudienceTeamVote', 'RoundDraft']) {
    data[name].push({ id: name, roundId: 'live-round' })
  }
  const request = launch(t)
  const token = await login(request, 'fixture-admin')

  const restart = await request('/season/restart', { token, method: 'POST' })
  assert.equal(restart.status, 200)
  assert.equal(restart.json.data.newState.currentStage, 'preparation')
  assert.deepEqual(data.Round, [])
  const history = await request('/season/history?roundId=round-1', { token })
  assert.deepEqual(history.json.data.playerPerformances.map(result => result.id), ['score'])
  assert.deepEqual(history.json.data.teams.map(team => team.id), ['team'])

  for (const name of ['TrainingCardPool', 'TrainingStatus', 'AudienceTeamVote', 'RoundDraft']) {
    assert.equal(data[name].length, 0)
    data[name].push({ id: name, roundId: 'orphaned-round' })
  }
  assert.equal((await request('/season/reset', { token, method: 'POST' })).status, 200)
  assert.deepEqual((await request('/season/history?roundId=round-1', { token })).json.data.playerPerformances, [])
  for (const name of ['TrainingCardPool', 'TrainingStatus', 'AudienceTeamVote', 'RoundDraft', 'RoundArchive']) {
    assert.equal(data[name].length, 0)
  }
})

test('public performance films show only revealed teams and keep the admin preview scenes', async t => {
  resetFixtures()
  const roundId = 'round-film-fixture'
  data.Season.push({ id: 'season', currentRound: 1, totalRounds: 1, currentStage: 'performance' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1 })
  data.RoundTeam.push({ id: 'a', name: '一团', index: 1, roundId }, { id: 'b', name: '二团', index: 2, roundId })
  data.RoundTeamMember.push({ roundId, teamId: 'a', playerId: 'player' }, { roundId, teamId: 'b', playerId: 'other' })
  data.User.push({ id: 'other', name: '另一选手', role: 'player' })
  data.Song.push({ id: 'film-song', name: '舞台曲目' })
  data.TeamSong.push({ roundId, teamId: 'b', songId: 'film-song' })
  data.TeamStagePhoto.push({ _id: stagePhotoKey('shengfeng2027', roundId, 'b', 'film-song', ['other']), image: stagePhotoPng })
  const state = { id: 'film-state', roundId, started: true, revealedTeamIds: [] }
  data.PerformanceRoundState.push(state)

  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const player = await login(request, 'fixture-player')
  const path = '/performance/rehearsal-films'
  const preview = await request(path + '/admin-preview?roundId=' + roundId, { token: admin })
  const published = () => request(path + '?roundId=' + roundId + '&published=true', { token: player })
  const photo = (teamId, token, publishedOnly = false) => request(
    `${path}/stage-photo/${teamId}?roundId=${roundId}${publishedOnly ? '&published=true' : ''}`, { token })
  assert.equal(preview.json.data.films.length, 2)
  assert.deepEqual((await published()).json.data.films, [])
  assert.equal((await photo('b', admin)).json.data.image, stagePhotoDataUrl)
  assert.equal((await photo('b', player, true)).json.data, null)
  state.started = false
  data.Season[0].currentStage = 'concurrent'
  assert.equal((await photo('b', player)).json.data, null)
  state.started = true
  data.Season[0].currentStage = 'performance'
  assert.equal((await photo('b', player)).json.data.image, stagePhotoDataUrl)

  state.revealedTeamIds.push('b')
  const publicFilms = (await published()).json.data.films
  assert.deepEqual(publicFilms.map(film => film.teamId), ['b'])
  assert.deepEqual(publicFilms[0].scenes, preview.json.data.films[1].scenes.map(({ label, text }) => ({ label, text })))
  assert.equal((await photo('b', player, true)).json.data.image, stagePhotoDataUrl)
  assert.equal((await photo('a', player, true)).json.data, null)
  state.revealedTeamIds.push('a')
  assert.deepEqual((await published()).json.data.films.map(film => film.teamId), ['a', 'b'])
})

test('player history respects team reveals and never returns other players’ scores', async t => {
  resetFixtures()
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'performance' })
  data.Round.push({ id: 'live-round', seasonId: 'season', index: 1 })
  data.TeamPerformance.push(
    { roundId: 'live-round', teamId: 'team-a', rank: 2, finalVotes: 245, revealHundreds: true },
    { roundId: 'live-round', teamId: 'team-b', rank: 1, finalVotes: 500 }
  )
  data.PlayerPerformance.push(
    { roundId: 'live-round', playerId: 'player', playerScore: 85, popularityWeight: 6 },
    { roundId: 'live-round', playerId: 'other', playerScore: 97 }
  )
  data.Elimination.push({ roundId: 'live-round', playerId: 'other', userName: 'Other', finalScore: 97, rank: 1 })
  data.PerformanceRoundState.push({ roundId: 'round-1', revealedTeamIds: ['team-a'] })

  const request = launch(t)
  const token = await login(request, 'fixture-player')
  const adminToken = await login(request, 'fixture-admin')
  const url = '/season/history?roundId=round-1'
  const history = (await request(url, { token })).json.data
  assert.deepEqual(history.teamPerformances.map(team => team.teamId), ['team-a'])
  assert.equal(history.teamPerformances[0].rank, undefined)
  assert.equal(history.teamPerformances[0].finalVotes, undefined)
  assert.deepEqual(history.playerPerformances.map(player => player.playerId), ['player'])
  assert.equal(history.playerPerformances[0].playerScore, 85)
  assert.equal(history.playerPerformances[0].popularityWeight, undefined)
  assert.deepEqual(history.eliminations, [{ playerId: 'other', userName: 'Other' }])
  const adminHistory = (await request(url, { token: adminToken })).json.data
  assert.equal(adminHistory.teamPerformances.length, 2)
  assert.equal(adminHistory.playerPerformances.length, 2)

  data.AudienceVoteFinalRanking.push({ roundId: 'live-round' })
  const released = (await request(url, { token })).json.data
  assert.deepEqual(released.teamPerformances.map(team => team.finalVotes), [245, 500])
  assert.deepEqual(released.teamPerformances.map(team => team.rank), [2, 1])
  assert.equal(released.playerPerformances.length, 1)

  assert.equal((await request('/season/restart', { token: adminToken, method: 'POST' })).status, 200)
  const archived = (await request('/season/history?roundId=live-round', { token })).json.data
  assert.deepEqual(archived.teamPerformances, released.teamPerformances)
  assert.deepEqual(archived.playerPerformances, released.playerPerformances)
})

test('legacy team matrices can be shared and hidden independently of vote digits', async t => {
  resetFixtures()
  const roundId = 'live-round'
  const teamId = 'team-a'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'performance' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1 })
  data.TeamPerformance.push({ roundId, teamId, teamName: 'A 团', finalVotes: 123 })
  data.AudienceTeamVote.push({ roundId, teamId, audienceId: 'judge', seatNumber: 1, votedYes: true })
  data.AudienceMember.push({ id: 'judge', roundId, seatNumber: 1, name: '评审甲' })
  const request = launch(t)
  const player = await login(request, 'fixture-player')
  const admin = await login(request, 'fixture-admin')
  const getMatrix = () => request(`/audience-vote/player-team-matrix?roundId=${roundId}&teamId=${teamId}`, { token: player })
  const getMatrices = async () => (await request(`/performance/revealed-teams?roundId=${roundId}`, { token: player })).json.data.matrixTeams
  const setVisibility = (visible, token = admin) => request('/performance/team-matrix-visibility', {
    token, method: 'POST', body: { roundId, teamId, visible }
  })

  assert.equal((await getMatrix()).status, 403)
  assert.deepEqual(await getMatrices(), [])
  assert.equal((await setVisibility(true, player)).status, 403)
  assert.equal((await setVisibility(true)).status, 200)
  assert.deepEqual(await getMatrices(), [{ teamId, teamName: 'A 团' }])
  const matrix = await getMatrix()
  assert.equal(matrix.status, 200)
  assert.equal(matrix.json.seats[0].votedYes, true)
  assert.equal(Object.hasOwn(matrix.json, 'yesCount'), false)
  assert.equal(data.TeamPerformance[0].revealHundreds, undefined)

  assert.equal((await setVisibility(false)).status, 200)
  Object.assign(data.TeamPerformance[0], { revealHundreds: true, revealTens: true, revealUnits: true })
  data.AudienceVoteFinalRanking.push({ roundId })
  assert.deepEqual(await getMatrices(), [])
  assert.equal((await getMatrix()).status, 403)
  const seat = await request(`/audience-vote/player-seat/1?roundId=${roundId}`, { token: player })
  assert.deepEqual(seat.json.detail.teamVotes, [])
})

test('optional shows support multiple team representatives, separate reveals, and configurable total points', async t => {
  resetFixtures()
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'preparation' })
  data.Round.push({ id: 'show-round', seasonId: 'season', index: 1 })
  data.User.push(
    { id: 'partner', name: '搭档', role: 'player' },
    { id: 'opponent', name: '对手', role: 'player' }
  )
  data.RoundTeam.push(
    { id: 'a', name: 'A 团', roundId: 'show-round', index: 1 },
    { id: 'b', name: 'B 团', roundId: 'show-round', index: 2 }
  )
  data.RoundTeamMember.push(
    { roundId: 'show-round', teamId: 'a', playerId: 'player' },
    { roundId: 'show-round', teamId: 'a', playerId: 'partner' },
    { roundId: 'show-round', teamId: 'b', playerId: 'opponent' }
  )
  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const player = await login(request, 'fixture-player')
  const path = '/performance/show-format'
  const url = path + '?roundId=round-1'
  const entry = (id, teamId, playerIds, score) => ({ id, teamId, playerIds, score, name: id })
  const show = (kind, entries, includeScore = false, winnerBonus = 0) => ({
    kind, entries, enabled: kind !== 'team_show', includeScore, winnerBonus, scoreSource: 'manual', tieAward: 'all'
  })
  const shows = [
    show('pre_show', [entry('预演 A', 'a', ['player'], 16), entry('预演 B', 'b', ['opponent'], 4)], true),
    show('team_show', []),
    show('x_show', [entry('双人 X 秀', 'a', ['player', 'partner'], 80), entry('单人 X 秀', 'b', ['opponent'], 90)], true),
    show('pk_show', [entry('PK A', 'a', ['partner'], 10), entry('PK B', 'b', ['opponent'], 9)], false, 5)
  ]
  const write = (subpath, body, token = admin, method = 'POST') =>
    request(path + subpath, { token, method, body: { roundId: 'round-1', ...body } })
  assert.equal((await request(url, { token: player })).json.data, null)
  assert.equal((await write('', { revision: 0, shows }, player, 'PUT')).status, 403)
  assert.equal((await write('', {
    revision: 0, shows: shows.map(show => ({ ...show, enabled: false }))
  }, admin, 'PUT')).status, 400)
  assert.equal((await write('', { revision: 0, shows, safetyRules: [{ source: 'pk_show', top: 1 }] }, admin, 'PUT')).status, 200)
  assert.equal((await write('', { revision: 0, shows }, admin, 'PUT')).status, 409)
  assert.equal((await request('/season/set', { token: admin, method: 'POST', body: { round: 1, stage: 'performance' } })).status, 200)

  const scheduled = (await request(url, { token: player })).json.data
  assert.deepEqual(scheduled.schedule.map(show => [show.kind, show.stages.length]), [
    ['pre_show', 1], ['x_show', 1], ['pk_show', 0]
  ])
  assert.deepEqual(scheduled.shows, [])
  assert.equal(scheduled.standings, null)
  assert.deepEqual(scheduled.liveStandings.standings.map(({ teamId, rank, breakdown }) => [teamId, rank, breakdown]), [
    ['a', null, []], ['b', null, []]
  ])
  assert.equal((await request('/performance/calculate', {
    token: admin, method: 'POST', body: { roundId: 'round-1' }
  })).status, 409)
  assert.equal((await request('/season/next', { token: admin, method: 'POST' })).status, 409)

  const phase = stage => request('/season/set', { token: admin, method: 'POST', body: { round: 1, stage } })
  assert.equal((await phase('concurrent')).status, 200)
  const preShow = await write('/settle-show', { revision: 1, kind: 'pre_show' })
  assert.equal(preShow.status, 200)
  assert.equal(preShow.json.data.stageResults.length, 1)
  assert.equal(preShow.json.data.rulesLocked, false)
  const revised = structuredClone(shows)
  revised[0].entries[0].score = 999
  assert.equal((await write('', { revision: 2, shows: revised }, admin, 'PUT')).status, 409)
  const rankSafety = [{ source: 'pk_show', top: 2 }]
  const updateScoring = (shows, safetyRules = rankSafety) =>
    write('', { revision: 2, shows, safetyRules }, admin, 'PUT')
  const withPkWeight = shows.map(show => show.kind === 'pk_show' ? { ...show, includeScore: true, scoreMultiplier: 1.5 } : show)
  assert.equal((await updateScoring(withPkWeight, [...rankSafety, { source: 'pre_show', top: 1 }])).status, 409)
  assert.equal((await updateScoring(withPkWeight.map(show => show.kind === 'pre_show' ? { ...show, scoreMultiplier: 2 } : show))).status, 409)
  const weighted = await updateScoring(withPkWeight)
  assert.equal(weighted.status, 200, weighted.json.error)
  assert.deepEqual(weighted.json.data.safetyRules, rankSafety)
  assert.equal(weighted.json.data.concurrentScoringEditable, true)
  const { revision } = weighted.json.data
  assert.equal((await phase('performance')).status, 200)
  assert.equal((await write('/open-reveal', { revision, kind: 'pre_show' })).status, 200)
  for (const digit of [2, 1, 0]) {
    assert.equal((await write('/reveal-score', { revision, kind: 'pre_show', targetId: '预演 A', digit })).status, 200)
  }
  const preProgress = data.RoundShowFormat.find(format => format._id === 'show-round').scoreReveals[0]
  for (const digit of preProgress.digits) preProgress.startsAt[digit] = Date.now() - 4000
  const withOneStage = (await request(url, { token: player })).json.data
  assert.deepEqual(withOneStage.liveStandings.standings.map(({ teamId, points, rank }) => [teamId, points, rank]), [
    ['a', 16, 1], ['b', 0, 2]
  ])
  assert.ok(withOneStage.shows[0].stages.every(stage => stage.rank === null))
  assert.equal((await write('/publish', { revision, kind: 'pre_show' })).status, 200)
  const livePreShow = (await request(url, { token: player })).json.data
  assert.equal(livePreShow.shows.length, 1)
  assert.deepEqual(livePreShow.liveStandings.standings.map(({ teamId, points, rank }) => [teamId, points, rank]), [
    ['a', 16, 1], ['b', 4, 2]
  ])
  assert.equal((await write('/reopen', { revision })).status, 409)

  const preview = (await request(path + '/preview?roundId=round-1', { token: admin })).json.data
  assert.deepEqual(preview.result.standings.map(({ teamId, points, rank }) => [teamId, points, rank]), [
    ['a', 116, 1], ['b', 112.5, 2]
  ])
  const manualPk = preview.result.shows.find(show => show.kind === 'pk_show')
  assert.deepEqual(manualPk.stages.map(({ score, scorePoints }) => [score, scorePoints]), [[10, 15], [9, 13.5]])
  assert.deepEqual(manualPk.teamAwards.map(({ stageId, rank, bonusPoints }) => [stageId, rank, bonusPoints]), [
    ['PK A', 1, 5], ['PK B', 1, 5]
  ])
  assert.deepEqual(manualPk.safeTeams.map(team => team.teamId), ['a', 'b'])
  const settled = await write('/settle', { revision })
  assert.equal(settled.status, 200, settled.json.error)
  assert.deepEqual(settled.json.data.result, preview.result)
  assert.deepEqual((await write('/settle', { revision })).json.data.result, preview.result)
  assert.equal(data.TeamPerformance.length, 2)
  assert.equal(data.PlayerPerformance.length, 3)
  assert.equal(data.AudienceVoteSession.length, 1)
  assert.deepEqual((await request(url, { token: player })).json.data.shows.map(show => show.kind), ['pre_show'])
  assert.equal((await request('/audience-vote/release', {
    token: admin, method: 'POST', body: { roundId: 'round-1' }
  })).status, 409)

  assert.equal((await write('/publish', { revision, kind: 'pk_show' })).status, 200)
  const livePk = (await request(url, { token: player })).json.data
  assert.deepEqual(livePk.liveStandings.standings.map(({ teamId, points }) => [teamId, points]), [['a', 36], ['b', 22.5]])
  assert.equal((await write('/publish', { revision, kind: 'all' })).status, 200)
  const published = (await request(url, { token: player })).json.data
  assert.deepEqual(published.standings, preview.result.standings)
  assert.equal(published.shows.find(show => show.kind === 'x_show').stages.find(stage => stage.teamId === 'a').members.length, 2)
  const history = (await request('/season/history?roundId=round-1', { token: player })).json.data
  assert.deepEqual(history.showFormat.standings, published.standings)
  assert.equal((await request('/audience-vote/release', {
    token: admin, method: 'POST', body: { roundId: 'round-1' }
  })).json.code, 'AUDIENCE_UNPUBLISHED')
  assert.equal((await request('/audience-vote/reveal', {
    token: admin, method: 'POST', body: { roundId: 'round-1', action: 'open' }
  })).status, 200)
  assert.equal((await request('/audience-vote/release', {
    token: admin, method: 'POST', body: { roundId: 'round-1' }
  })).status, 200)
  assert.equal((await request('/season/next', { token: admin, method: 'POST' })).status, 200)
})

test('audience reveals require publication and support selective identities, cells and shortlists', async t => {
  resetFixtures()
  const roundId = 'audience-round'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'performance' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1 }, { id: 'other-round', seasonId: 'season', index: 2 })
  data.RoundShowFormat.push({ _id: roundId, published: false })
  data.AudienceVoteSession.push({ id: 'session', roundId })
  data.AudienceMember.push({ id: 'reviewer', roundId, seatNumber: 1 })
  data.RoundTeam.push(
    { id: 'a', name: 'A 团', roundId },
    { id: 'b', name: 'B 团', roundId }
  )
  const candidates = [
    { playerId: 'player', playerName: 'C', teamId: 'b' },
    { playerId: 'second', playerName: 'A', teamId: 'a' },
    { playerId: 'third', playerName: 'B', teamId: 'b' },
    { playerId: 'fourth', playerName: 'D', teamId: 'a' }
  ]
  candidates.forEach((candidate, index) => {
    data.PlayerPerformance.push({ roundId, ...candidate })
    for (let vote = 0; vote < 3 - index; vote++) {
      data.AudienceVote.push({ roundId, playerId: candidate.playerId })
    }
  })

  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const player = await login(request, 'fixture-player')
  const revealPath = '/audience-vote/reveal'
  const read = async (round = 'round-1') => {
    const response = await request(revealPath + '?roundId=' + round, { token: player })
    assert.equal(response.status, 200)
    return response.json.data
  }
  const reveal = (action, token = admin) => request('/admin' + revealPath, {
    token, method: 'POST', body: { roundId, ...action }
  })
  const groupAction = { action: 'group', ranks: [3, 1, 2, 1] }
  assert.deepEqual((await read()).rows, [])
  assert.equal((await reveal(groupAction)).status, 409)
  assert.equal((await reveal({ action: 'open' })).json.code, 'SHOW_FORMAT_UNPUBLISHED')
  const previewPath = '/audience-vote/ranking?roundId=' + roundId
  assert.deepEqual((await request(previewPath, { token: admin })).json.rankings.map(row => row.playerName), ['C', 'A', 'B', 'D'])
  assert.deepEqual((await request(previewPath, { token: player })).json.rankings, [])

  data.RoundShowFormat[0].published = true
  const hiddenRows = [1, 2, 3, 4].map(rank => ({ rank }))
  assert.deepEqual((await read()).rows, [])
  assert.equal((await reveal({ action: 'rank', rank: 1 })).json.code, 'AUDIENCE_UNPUBLISHED')
  assert.equal((await reveal({ action: 'votes', rank: 1, votes: 3 })).json.code, 'AUDIENCE_UNPUBLISHED')
  assert.equal((await reveal({ action: 'open' }, player)).status, 403)
  assert.equal((await reveal({ action: 'open' })).status, 200)
  assert.deepEqual((await read()).rows, hiddenRows)
  assert.equal((await reveal(groupAction, player)).status, 403)
  assert.equal((await reveal({ action: 'cells', ranks: [5], fields: ['votes'] })).status, 400)
  assert.equal((await read()).started, true)

  const group = await reveal(groupAction)
  assert.equal(group.status, 200, group.json.error)
  assert.deepEqual(group.json.data.groups, [{ ranks: [1, 2, 3], names: ['A', 'B', 'C'] }])
  assert.deepEqual(group.json.data.rows, hiddenRows)
  assert.deepEqual(await read(), group.json.data)
  assert.deepEqual((await reveal(groupAction)).json.data.groups, group.json.data.groups)
  const separateRanks = await reveal({ action: 'group', ranks: [4, 2] })
  assert.deepEqual(separateRanks.json.data.groups[1], { ranks: [2, 4], names: ['A', 'D'] })
  assert.deepEqual(separateRanks.json.data.rows, hiddenRows)

  const results = await Promise.all([
    reveal({ action: 'team', teamId: 'a' }),
    reveal({ action: 'cells', ranks: [1, 4], fields: ['votes'] }),
    reveal({ action: 'cells', ranks: [3], fields: ['playerName'] })
  ])
  assert.ok(results.every(response => response.status === 200))
  assert.deepEqual((await read()).rows, [
    { rank: 1, votes: 3 },
    { rank: 2, teamName: 'A 团' },
    { rank: 3, playerName: 'B' },
    { rank: 4, teamName: 'A 团', votes: 0 }
  ])
  assert.deepEqual((await read('round-2')).rows, [])
  const allVotes = await reveal({ action: 'cells', ranks: 'all', fields: ['votes'] })
  assert.deepEqual(allVotes.json.data.rows.map(row => row.votes), [3, 2, 1, 0])
  assert.equal(allVotes.json.data.rows[0].playerName, undefined)
  assert.equal(allVotes.json.data.rows[0].teamName, undefined)
  assert.equal((await reveal({ action: 'votes', rank: 4, votes: 1 })).status, 400)
  assert.equal((await reveal({ action: 'votes', rank: 4, votes: 0 })).status, 200)
  assert.deepEqual((await read()).rows[3], { rank: 4, playerName: 'D', teamName: 'A 团', votes: 0 })

  const pending = await request('/audience-vote/final-ranking?roundId=' + roundId, { token: player })
  assert.equal(pending.json.released, false)
  const legacy = await request('/performance/audience-ranking?roundId=' + roundId, { token: player })
  assert.deepEqual(legacy.json.data, { rankings: [], weightRanking: [] })
  assert.equal((await request('/performance/audience-vote-detail?roundId=' + roundId, { token: player })).json.data.length, 0)
  assert.equal((await request('/audience-vote/generate', { token: admin, method: 'POST', body: { roundId } })).status, 409)
  assert.equal((await request('/audience-vote', { token: admin, method: 'DELETE', body: { roundId } })).status, 409)
  const edit = await request('/audience-vote/seat/1', {
    token: admin, method: 'PUT', body: { roundId, playerIds: ['player', 'second', 'third'] }
  })
  assert.equal(edit.json.code, 'AUDIENCE_LOCKED')
  const released = await request('/audience-vote/release', { token: admin, method: 'POST', body: { roundId } })
  assert.equal(released.status, 200)
  const final = await read()
  assert.equal(final.released, true)
  assert.equal(final.myRank, 1)
  assert.deepEqual(final.rows, released.json.data.rankings.map(({ rank, playerName, teamName, votes }) => ({
    rank, playerName, teamName, votes
  })))
})

test('multi-show judge ballots stay private until reveal and reconcile with stage and individual votes', async t => {
  resetFixtures()
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'preparation' })
  const roundId = 'voting-round'
  data.Round.push({ id: roundId, seasonId: 'season', index: 1 })
  data.User.push(
    { id: 'partner', name: '搭档', role: 'player', attributes: { vocal: 91, dance: 83, charm: 73 } },
    { id: 'opponent', name: '对手', role: 'player', attributes: { vocal: 34, dance: 32, charm: 24 } }
  )
  data.User.find(user => user.id === 'player').attributes = { vocal: 65, dance: 55, charm: 45 }
  data.RoundTeam.push(
    { id: 'a', name: 'A 团', roundId, index: 1 },
    { id: 'b', name: 'B 团', roundId, index: 2 }
  )
  data.RoundTeamMember.push(
    { roundId, teamId: 'a', playerId: 'player' },
    { roundId, teamId: 'a', playerId: 'partner' },
    { roundId, teamId: 'b', playerId: 'opponent' }
  )
  data.Song.push(
    { id: 'track', name: '竞演曲目', difficulty: 3 },
    { id: 'pk-track', name: '另一首 PK 曲目', difficulty: 3 }
  )
  data.TeamSong.push(...['a', 'b'].map(teamId => ({ roundId, teamId, songId: 'track' })))
  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const player = await login(request, 'fixture-player')
  const path = '/performance/show-format'
  const group = '决赛组'
  const entries = [
    { id: 'z-stage-a', teamId: 'a', name: '双人舞台', group, songId: 'track', playerIds: ['player', 'partner'] },
    { id: 'a-stage-b', teamId: 'b', name: '单人舞台', group, songId: 'track', playerIds: ['opponent'] }
  ]
  const options = { pre_show: 'approval', x_show: 'stage_choice', pk_show: 'choice', team_show: 'approval' }
  const shows = Object.entries(options).map(([kind, scoreSource]) => ({
    kind, enabled: true, entries: kind === 'team_show' ? [] : entries.map(entry =>
      kind === 'pk_show' && entry.id === 'a-stage-b' ? { ...entry, songId: 'pk-track' } : entry),
    gameMode: kind === 'pre_show' ? 'random' : undefined,
    scoreSource, includeScore: kind !== 'x_show', winnerBonus: 0, tieAward: 'all',
    rankBonuses: kind === 'pk_show' ? [20, 6] : [], teamRankBy: 'total',
    ...(kind === 'pk_show' ? { abstainRange: { min: 0.1, max: 0.2 } } : { abstainRate: 0.1 })
  }))
  const write = (subpath, body, token = admin, method = 'POST') =>
    request(path + subpath, { token, method, body: { roundId, ...body } })
  const read = (suffix = '', token = player) => request(path + suffix + '?roundId=' + roundId, { token })
  const matrix = (kind, page, token = player) => request(
    path + '/matrix?roundId=' + roundId + '&kind=' + kind + '&group=' + encodeURIComponent(group) + '&page=' + page, { token })

  const saved = await write('', { revision: 0, shows }, admin, 'PUT')
  assert.equal(saved.status, 200, saved.json.error)
  assert.deepEqual(saved.json.data.shows.find(show => show.kind === 'x_show').abstainRange, { min: 0.1, max: 0.1 })
  const pkColumns = [
    { kind: 'pk_show', stageId: 'z-stage-a', label: 'PK秀', songName: '竞演曲目' },
    { kind: 'pk_show', stageId: 'a-stage-b', label: 'PK秀', songName: '另一首 PK 曲目' }
  ]
  const pkColumnsOf = state => state.standingsColumns.filter(column => column.kind === 'pk_show')
  assert.deepEqual(pkColumnsOf(saved.json.data), pkColumns)
  const scheduled = (await read()).json.data
  assert.deepEqual(scheduled.schedule.find(show => show.kind === 'pk_show').stages.map(stage => stage.id), ['z-stage-a'])
  assert.deepEqual(pkColumnsOf(scheduled), pkColumns)
  assert.equal((await request('/season/set', { token: admin, method: 'POST', body: { round: 1, stage: 'performance' } })).status, 200)
  const gameBody = { roundId, kind: 'pre_show', stageId: 'z-stage-a', mode: 'random' }
  const game = await request(path + '/game', { token: player, method: 'POST', body: gameBody })
  assert.equal(game.status, 200, game.json.error)
  const preview = (await read('/preview', admin)).json.data.result
  const settled = await write('/settle', { revision: 1 })
  assert.equal(settled.status, 200, settled.json.error)
  assert.deepEqual(settled.json.data.result, preview)
  assert.ok(preview.shows.every(show => !Object.hasOwn(show, 'ballots')))
  assert.equal((await matrix('pk_show', 1)).status, 403)
  const stageMatrix = (kind, stageId, groupName = group, token = player, page) => request(path + '/matrix?' +
    new URLSearchParams({ roundId, kind, group: groupName, stageId, ...(page ? { page } : { view: 'seats' }) }), { token })
  assert.equal((await stageMatrix('team_show', 'a', '全场')).status, 403)
  assert.equal((await read()).json.data.standings, null)

  const sharePreShow = (visible, token = admin) => write('/matrix-visibility', {
    revision: 1, kind: 'pre_show', group, stageId: 'z-stage-a', visible
  }, token)
  assert.equal((await sharePreShow(true, player)).status, 403)
  assert.equal((await sharePreShow(true)).status, 200)
  const matrixOnly = (await read()).json.data.shows[0]
  assert.equal(matrixOnly.matrixOnly, true)
  assert.deepEqual(matrixOnly.matrixGroups, [{ group, mode: 'approval', stageId: 'z-stage-a' }])
  assert.ok(matrixOnly.stages.every(stage => stage.score === null && !stage.members.length))
  assert.equal((await stageMatrix('pre_show', 'a-stage-b')).status, 403)
  assert.equal((await matrix('pre_show', 1)).status, 403)
  const earlyMatrix = await stageMatrix('pre_show', 'z-stage-a')
  assert.equal(earlyMatrix.status, 200)
  assert.equal(earlyMatrix.json.data.rows.length, 1000)
  assert.ok(earlyMatrix.json.data.columns.every(column => !Object.hasOwn(column, 'votes')))
  assert.equal(Object.hasOwn(earlyMatrix.json.data, 'abstentions'), false)
  assert.equal((await sharePreShow(false)).status, 200)
  assert.equal((await stageMatrix('pre_show', 'z-stage-a')).status, 403)
  assert.deepEqual((await read()).json.data.shows, [])

  const pk = settled.json.data.result.shows.find(show => show.kind === 'pk_show')
  const candidate = pk.stages.find(stage => stage.teamId === 'a').members.find(member => member.playerId === 'partner')
  assert.ok(candidate.targetId)
  assert.equal((await write('/open-reveal', { revision: 1, kind: 'pk_show' }, player)).status, 403)
  assert.equal((await write('/open-reveal', { revision: 1, kind: 'pk_show' })).status, 200)
  let visible = (await read()).json.data.shows[0]
  assert.equal(visible.fullyRevealed, false)
  assert.deepEqual(visible.stages.map(stage => stage.id), ['a-stage-b', 'z-stage-a'])
  assert.ok(visible.stages.every(stage => stage.score === null && stage.rank === null && stage.bonusPoints === null))
  assert.equal((await write('/reveal-score', { revision: 1, kind: 'pk_show', targetId: 'z-stage-a', digit: 'all' })).status, 400)
  assert.equal((await write('/reveal-score', { revision: 1, kind: 'pk_show', targetId: candidate.targetId, digit: 0 })).status, 200)
  visible = (await read()).json.data.shows[0]
  const partiallyRevealed = visible.stages.flatMap(stage => stage.members).find(member => member.targetId === candidate.targetId)
  assert.equal(partiallyRevealed.visibility.display, '··' + candidate.votes % 10)
  assert.deepEqual(partiallyRevealed.visibility.digits, [0])
  assert.equal(partiallyRevealed.visibility.complete, false)
  assert.ok(Number.isFinite(partiallyRevealed.visibility.startsAt[0]))
  assert.equal(partiallyRevealed.votes, null)
  assert.equal(partiallyRevealed.voteRank, null)
  assert.equal(partiallyRevealed.voteProbability, undefined)
  assert.ok((await read()).json.data.liveStandings.standings.every(team => !team.breakdown.length))
  const sharePkMatrix = visible => write('/matrix-visibility', { revision: 1, kind: 'pk_show', group, stageId: 'z-stage-a', visible })
  assert.equal((await sharePkMatrix(true)).status, 200)
  const whileRevealing = (await read()).json.data.shows[0]
  assert.deepEqual(whileRevealing.matrixGroups, [{ group, mode: 'choice', stageId: 'z-stage-a' }])
  assert.deepEqual(whileRevealing.stages, visible.stages)
  assert.equal((await stageMatrix('pk_show', 'z-stage-a')).status, 200)
  assert.equal((await stageMatrix('pk_show', 'a-stage-b')).status, 403)
  assert.equal((await sharePkMatrix(false)).status, 200)
  for (const digit of [1, 2]) {
    assert.equal((await write('/reveal-score', { revision: 1, kind: 'pk_show', targetId: candidate.targetId, digit })).status, 200)
  }
  const beforeLanding = (await read()).json.data.liveStandings
  assert.ok(beforeLanding.nextRevealAt > Date.now())
  assert.ok(beforeLanding.nextRevealInMs > 0 && beforeLanding.nextRevealInMs <= 2790)
  assert.ok(beforeLanding.standings.every(team => !team.breakdown.length))

  function landDigits() {
    for (const row of data.RoundShowFormat.find(format => format._id === roundId).scoreReveals) {
      for (const digit of row.digits) row.startsAt[digit] = Date.now() - 4000
    }
  }
  landDigits()
  const firstScore = (await read()).json.data.liveStandings
  assert.equal(firstScore.nextRevealAt, null)
  assert.equal(firstScore.nextRevealInMs, null)
  assert.deepEqual(firstScore.rankedShows, [])
  assert.deepEqual(firstScore.standings.map(({ teamId, points, rank }) => [teamId, points, rank]), [
    ['a', 0, null], ['b', 0, null]
  ])
  assert.ok(firstScore.standings.every(team => !team.breakdown.length))
  const firstPkStage = pk.stages.find(stage => stage.id === pkColumns[0].stageId)
  for (const member of firstPkStage.members.filter(member => member !== candidate)) {
    assert.equal((await write('/reveal-score', { revision: 1, kind: 'pk_show', targetId: member.targetId, digit: 'all' })).status, 200)
  }
  const firstStageRolling = (await read()).json.data.liveStandings
  assert.ok(firstStageRolling.standings.every(team => !team.breakdown.length))
  landDigits()
  const firstStageLanded = (await read()).json.data.liveStandings
  assert.deepEqual(firstStageLanded.rankedShows, [])
  assert.ok(firstStageLanded.standings.every(team => !team.breakdown.length))

  for (const member of pk.stages.filter(stage => stage !== firstPkStage).flatMap(stage => stage.members)) {
    assert.equal((await write('/reveal-score', { revision: 1, kind: 'pk_show', targetId: member.targetId, digit: 'all' })).status, 200)
  }
  assert.deepEqual((await read()).json.data.liveStandings.rankedShows, [])
  landDigits()
  const allRanks = (await read()).json.data
  assert.deepEqual(allRanks.liveStandings.rankedShows, ['pk_show'])
  assert.deepEqual((await read('', admin)).json.data.liveStandings, allRanks.liveStandings)
  assert.deepEqual(allRanks.shows[0].teamAwards, pk.teamAwards)
  assert.deepEqual(allRanks.liveStandings.standings.find(team => team.teamId === 'b').breakdown.map(row =>
    [row.stageId, row.bonusPoints]), [[pkColumns[1].stageId, 20]])
  assert.deepEqual(pkColumnsOf(allRanks), pkColumns)
  for (const team of allRanks.liveStandings.standings) {
    const earned = pk.stages.flatMap(stage => stage.credits).filter(credit => credit.teamId === team.teamId)
      .reduce((sum, credit) => sum + credit.scorePoints + credit.bonusPoints, 0)
    assert.equal(team.points, earned)
  }
  assert.equal((await stageMatrix('pk_show', 'z-stage-a')).status, 403)
  assert.equal((await write('/reopen', { revision: 1 })).status, 409)

  assert.equal((await matrix('pk_show', 1, admin)).status, 404)
  const adminMatrices = new Map()
  for (const stage of pk.stages) {
    const response = await stageMatrix('pk_show', stage.id, group, admin)
    assert.equal(response.status, 200, response.json.error)
    const ballot = response.json.data
    adminMatrices.set(stage.id, ballot)
    assert.equal(ballot.stageId, stage.id)
    assert.equal(ballot.total, 1000)
    assert.ok(ballot.abstainRate >= 0.1 && ballot.abstainRate <= 0.2)
    const candidates = new Map(stage.members.map(member => [member.targetId, member.votes]))
    assert.equal(ballot.columns.length, candidates.size)
    assert.ok(ballot.columns.every(column => column.stageId === stage.id &&
      column.votes === candidates.get(column.id) && column.probability > 0))
    assert.ok(ballot.rows.every(row => row.choices.length <= 1 && row.choices.every(choice => candidates.has(choice))))
    assert.equal(stage.score, [...candidates.values()].reduce((sum, votes) => sum + votes, 0))
    assert.equal(stage.score + ballot.abstentions, 1000)
  }
  assert.ok(pk.teamAwards.every(team => team.bonusPoints === [20, 6][team.rank - 1]))

  assert.equal((await write('/publish', { revision: 1, kind: 'pk_show' })).status, 200)
  assert.equal((await stageMatrix('pk_show', 'z-stage-a')).status, 403)
  assert.equal((await sharePkMatrix(true)).status, 200)
  const publicMatrix = (await stageMatrix('pk_show', 'z-stage-a', group, player, 20)).json.data
  assert.equal(Object.hasOwn(publicMatrix, 'abstainRate'), false)
  assert.equal(Object.hasOwn(publicMatrix, 'abstentions'), false)
  assert.equal(publicMatrix.rows[49].seatNumber, 1000)
  assert.ok(publicMatrix.rows.every(row => row.audienceId && row.name && row.occupation))
  assert.equal(publicMatrix.rows[49].audienceId, data.AudienceMember.find(member => member.seatNumber === 1000).id)
  const allSeats = (await stageMatrix('pk_show', 'z-stage-a')).json.data
  assert.equal(allSeats.rows.length, 1000)
  assert.equal(new Set(allSeats.rows.map(row => row.audienceId)).size, 1000)
  assert.ok(allSeats.rows.every(row => Number.isInteger(row.age)))
  assert.deepEqual(allSeats.rows.slice(-50), publicMatrix.rows)
  assert.ok(publicMatrix.columns.every(column => !Object.hasOwn(column, 'probability')))
  assert.deepEqual((await stageMatrix('pk_show', 'a-stage-b')).json.data.columns.map(column => column.playerId), ['opponent'])

  const preStage = preview.shows.find(show => show.kind === 'pre_show').stages.find(stage => stage.id === 'z-stage-a')
  const revealPreStage = digit => write('/reveal-score', { revision: 1, kind: 'pre_show', targetId: preStage.id, digit })
  for (const digit of [2, 1]) assert.equal((await revealPreStage(digit)).status, 200)
  assert.deepEqual((await read()).json.data.liveStandings, allRanks.liveStandings)
  const lastDigit = await revealPreStage(0)
  assert.equal(lastDigit.status, 200)
  assert.ok(lastDigit.json.data.liveStandings.nextRevealInMs > 0)
  assert.deepEqual(lastDigit.json.data.liveStandings.standings, allRanks.liveStandings.standings)
  landDigits()
  const withPreStage = (await read()).json.data.liveStandings
  assert.equal(withPreStage.nextRevealInMs, null)
  assert.deepEqual((await read('', admin)).json.data.liveStandings, withPreStage)
  assert.deepEqual(withPreStage.standings.find(team => team.teamId === 'a').breakdown.filter(row => row.kind === 'pre_show'), [
    { kind: 'pre_show', stageId: preStage.id, stageName: preStage.name, scorePoints: preStage.score, bonusPoints: 0 }
  ])
  assert.ok(withPreStage.standings.find(team => team.teamId === 'b').breakdown.every(row => row.kind !== 'pre_show'))
  for (const visible of [true, false]) {
    const changed = await sharePreShow(visible)
    assert.equal(changed.status, 200)
    assert.deepEqual(changed.json.data.liveStandings, withPreStage)
    assert.deepEqual((await read()).json.data.liveStandings, withPreStage)
  }

  assert.equal((await read()).json.data.standings, null)
  assert.equal((await write('/publish', { revision: 1, kind: 'all' })).status, 200)
  assert.equal((await stageMatrix('pre_show', 'z-stage-a')).status, 403)
  assert.equal((await matrix('pre_show', 1)).status, 403)
  assert.equal((await sharePreShow(true)).status, 200)
  const approval = (await matrix('pre_show', 1)).json.data
  assert.equal(approval.mode, 'approval')
  assert.equal(approval.columns.length, 2)
  for (const stageId of ['a', 'b']) {
    const response = await stageMatrix('team_show', stageId, '全场')
    assert.equal(response.status, 200, response.json.error)
    const stage = response.json.data
    assert.deepEqual(stage.columns.map(column => column.stageId), [stageId])
    assert.equal(stage.stageId, stageId)
    assert.equal(stage.rows.length, 1000)
    assert.ok(stage.rows.every(row => !row.choices.length || row.choices[0] === stageId))
    assert.equal(Object.hasOwn(stage.columns[0], 'votes'), false)
  }
  assert.equal((await stageMatrix('team_show', 'missing', '全场')).status, 404)
  assert.equal((await stageMatrix('pk_show', 'missing')).status, 404)
  const stageChoice = (await matrix('x_show', 1)).json.data
  assert.equal(stageChoice.mode, 'stage_choice')
  assert.ok(stageChoice.rows.every(row => row.choices.length <= 1))
  const published = (await read()).json.data
  assert.deepEqual(published.standings, preview.standings)
  assert.deepEqual(pkColumnsOf(published), pkColumns)
  const history = (await request('/season/history?roundId=round-1', { token: player })).json.data
  assert.deepEqual(pkColumnsOf(history.showFormat), pkColumns)
  assert.ok(published.shows.every(show => !Object.hasOwn(show, 'ballots')))
  const teamShow = published.shows.find(show => show.kind === 'team_show')
  assert.deepEqual(teamShow.matrixGroups.map(matrix => matrix.stageId).sort(), ['a', 'b'])
  assert.deepEqual(published.shows.find(show => show.kind === 'pk_show').matrixGroups,
    entries.map(({ id: stageId }) => ({ group, mode: 'choice', stageId })))

  const gamePath = path + '/game?' + new URLSearchParams(gameBody)
  assert.equal((await write('/reveal-rating', { revision: 1, stageId: 'a', playerId: 'player' })).status, 200)
  const audienceWrite = (suffix, body = {}) => request('/audience-vote/' + suffix, {
    token: admin, method: 'POST', body: { roundId, ...body }
  })
  assert.equal((await audienceWrite('reveal', { action: 'open' })).status, 200)
  assert.equal((await audienceWrite('release')).status, 200)
  const before = structuredClone(data.RoundShowFormat[0])
  const restart = (revision, resetPlayerResults = false, token = admin) => request('/performance/restart', {
    token, method: 'POST', body: { roundId, revision, resetPlayerResults }
  })
  assert.equal((await restart(1, false, player)).status, 403)
  assert.equal((await restart(0)).json.code, 'STALE_FORMAT')
  assert.equal((await restart(1)).status, 200)
  const cleared = (await read('', admin)).json.data
  assert.equal(cleared.revision, 2)
  assert.deepEqual(cleared.shows, before.shows)
  assert.equal(cleared.rulesLocked, true)
  assert.equal(cleared.result, null)
  for (const field of ['stageResults', 'openedShows', 'revealed', 'scoreReveals', 'ratingReveals', 'matrixVisibility', 'safeTeams']) {
    assert.deepEqual(cleared[field], [])
  }
  assert.deepEqual((await read()).json.data.shows, [])
  assert.equal((await matrix('pk_show', 1, admin)).status, 404)
  assert.equal(data.RoundShowFormat[0].seed, before.seed)
  assert.notEqual(data.RoundShowFormat[0].ballotSeed, before.ballotSeed)
  assert.equal(data.ShowGamePlay.length, 1)
  assert.equal((await request(gamePath, { token: player })).json.data.score, game.json.data.score)
  assert.equal(data.AudienceVoteSession.length, 0)
  assert.equal(data.AudienceVoteFinalRanking.length, 0)
  assert.equal(data.AudienceVote.length, 0)
  assert.equal(data.TeamPerformance.length, 0)
  assert.equal(data.PlayerPerformance.length, 0)
  assert.equal((await request('/audience-vote/reveal?roundId=' + roundId, { token: player })).json.data.started, false)

  const recalculated = await write('/settle', { revision: 2 })
  assert.equal(recalculated.status, 200)
  const ratings = show => Object.fromEntries(show.stages.flatMap(stage => stage.members
    .map(member => [member.playerId, [member.stageRating, member.performanceValue]])))
  const privateTeamShow = settled.json.data.result.shows.find(show => show.kind === 'team_show')
  assert.deepEqual(ratings(recalculated.json.data.result.shows.find(show => show.kind === 'team_show')), ratings(privateTeamShow))
  assert.notDeepEqual(data.RoundShowFormat[0].result.shows.find(show => show.kind === 'pk_show').ballots,
    before.result.shows.find(show => show.kind === 'pk_show').ballots)
  assert.equal((await restart(2, true)).status, 200)
  assert.equal(data.ShowGamePlay.length, 0)
  assert.notEqual(data.RoundShowFormat[0].seed, before.seed)
  const resetGame = (await request(gamePath, { token: player })).json.data
  assert.equal(resetGame.open, true)
  assert.equal(resetGame.score, null)
})

test('guided extra shows confirm songs before casting and preserve balanced PK choices', async t => {
  resetFixtures()
  const roundId = 'guided-shows'
  const teamIds = ['a', 'b', 'c', 'd']
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'preparation' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 4, teamReleased: true, songReleased: true })
  for (const id of teamIds) {
    data.User.push(
      { id, name: id, role: 'player', loginCode: id },
      { id: id + '2', name: id + '2', role: 'player' }
    )
    data.RoundTeam.push({ id, name: id, captainId: id, roundId })
    data.RoundTeamMember.push({ roundId, teamId: id, playerId: id }, { roundId, teamId: id, playerId: id + '2' })
  }
  for (let index = 0; index < 9; index++) data.Song.push({ id: 'song-' + index, name: '曲目 ' + index, difficulty: 3 })
  Object.assign(data.Song[0], { artist: '演唱者', style: '摇滚', mainAttribute: 'dance', baseVocal: 38, baseDance: 52, risk: 9, description: '编舞要求' })
  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const captains = Object.fromEntries(await Promise.all(teamIds.map(async id => [id, await login(request, id)])))
  const path = '/performance/show-format'
  const write = (subpath, body, token = admin, method = 'POST') =>
    request(path + subpath, { token, method, body: { roundId, ...body } })
  const shows = [
    { kind: 'team_show', enabled: false },
    ...['pre_show', 'captain_show'].map(kind => ({
      kind, lineupStrategy: { type: 'shared' }, scoreSource: 'choice', includeScore: false, rankBonuses: [50, 40]
    })),
    { kind: 'x_show', scoreSource: 'stage_choice', stageCount: 9, lineupStrategy: { type: 'team', selection: 'open', stagesPerTeam: 2, playersPerStage: 2 } },
    { kind: 'pk_show', stageCount: 4, lineupStrategy: { type: 'balanced', playersPerStage: 2 } }
  ].map(show => ({ enabled: true, entries: [], scoreSource: 'simulated', includeScore: true, winnerBonus: 0, tieAward: 'all', ...show }))
  const invalid = shows.map(show => show.kind === 'pk_show' ? { ...show, stageCount: 3 } : show)
  assert.equal((await write('', { revision: 0, shows: invalid }, admin, 'PUT')).status, 400)
  const saved = await write('', { revision: 0, shows }, admin, 'PUT')
  assert.equal(saved.status, 200, saved.json.error)
  const stages = Object.fromEntries(saved.json.data.shows.map(show => [show.kind, show.entries]))
  assert.equal(stages.pre_show.length, 1)
  assert.equal(stages.captain_show.length, 1)
  let revision = saved.json.data.revision
  const update = async (kind, index, mode, token, fields = {}, expected = 200, remove = false, previous = revision) => {
    const result = await write('/lineup', { revision: previous, kind, mode, entry: { id: stages[kind][index].id, ...fields }, remove }, token, 'PUT')
    assert.equal(result.status, expected, result.json.error)
    if (expected === 200) revision = result.json.data.revision
    return result.json
  }
  for (const index of [0, 2]) {
    await update('x_show', index, 'songs', admin, { songId: 'song-' + index })
    await update('x_show', index, 'selection', admin, { teamId: 'a' })
  }
  await update('x_show', 0, 'selection', admin, { teamId: 'a' }, 200, true)
  await update('x_show', 2, 'selection', admin, { teamId: 'a' }, 200, true)
  const latest = await request(path + '?roundId=' + roundId, { token: admin })
  const grouped = latest.json.data.shows.map(show => show.kind === 'x_show' ?
    { ...show, lineupStrategy: { ...show.lineupStrategy, selection: 'grouped' } } : show)
  const groupedPlan = await write('', { revision, shows: grouped }, admin, 'PUT')
  assert.equal(groupedPlan.status, 200, groupedPlan.json.error)
  revision = groupedPlan.json.data.revision
  data.Season[0].currentStage = 'concurrent'
  await update('pre_show', 0, 'cast', captains.a, { playerIds: ['a'] }, 409)
  await update('pre_show', 0, 'songs', admin, { songId: 'song-0' })
  await update('pre_show', 0, 'selection', captains.a, {}, 400)
  await update('pre_show', 0, 'cast', captains.a, { playerIds: ['a', 'a2'] }, 400)
  assert.equal((await write('/settle-show', { revision, kind: 'pre_show' })).status, 409)
  for (const teamId of teamIds) await update('pre_show', 0, 'cast', captains[teamId], { playerIds: [teamId] })
  const preShow = await write('/settle-show', { revision, kind: 'pre_show' })
  assert.equal(preShow.status, 200, preShow.json.error)
  revision = preShow.json.data.revision
  const sharedStage = preShow.json.data.stageResults[0].stages[0]
  assert.equal(sharedStage.teamId, '')
  assert.deepEqual(sharedStage.credits.map(credit => credit.teamId), teamIds)
  assert.ok(sharedStage.credits.every(credit => credit.scorePoints === 0))
  assert.deepEqual(preShow.json.data.stageResults[0].teamAwards.map(award => award.bonusPoints),
    preShow.json.data.stageResults[0].teamAwards.map(award => [50, 40][award.rank - 1] ?? 0))

  const captainLineup = board => board.data.shows.find(show => show.kind === 'captain_show')
  const captainSong = await update('captain_show', 0, 'songs', admin, { songId: 'song-0' })
  assert.deepEqual(captainLineup(captainSong).entries[0].playerIds, teamIds)
  assert.equal(captainLineup(captainSong).castEditable, false)
  await update('captain_show', 0, 'cast', admin, { teamId: 'a', playerIds: ['a2'] }, 409)
  await update('captain_show', 0, 'songs', admin, { songId: 'song-1' })
  const captainSchedule = await request(path + '?roundId=' + roundId, { token: captains.a })
  assert.equal(captainSchedule.json.data.schedule.find(show => show.kind === 'captain_show').stages[0].songName, '曲目 1')

  for (const kind of ['x_show', 'pk_show']) {
    for (const index of stages[kind].keys()) await update(kind, index, 'songs', admin, { songId: 'song-' + index })
  }
  await update('x_show', 0, 'selection', captains.a, {}, 409)
  const chooseX = (index, id, expected, previous) => update('x_show', index, 'selection', admin, { teamId: id }, expected, false, previous)
  const competingRevision = revision
  await chooseX(0, 'a')
  await chooseX(0, 'b', 409, competingRevision)
  await chooseX(0, 'b', 409)
  await chooseX(2, 'a', 409)
  await update('x_show', 0, 'cast', captains.a, { playerIds: ['a', 'a2'] }, 409)
  await chooseX(1, 'a')
  await update('x_show', 0, 'cast', captains.a, { playerIds: ['a'] }, 400)
  await update('x_show', 0, 'cast', captains.a, { playerIds: ['a', 'b'] }, 403)
  await update('x_show', 0, 'cast', captains.a, { playerIds: ['a', 'a2'] })
  await update('x_show', 1, 'selection', admin, { teamId: 'a' }, 409, true)
  for (const [index, id] of teamIds.entries()) {
    for (const stage of [index * 2, index * 2 + 1]) {
      if (id !== 'a') await chooseX(stage, id)
      if (stage % 2 === 1) {
        await update('x_show', stage, 'cast', captains[id], { playerIds: [id, id + '2'] })
        if (id !== 'a') await update('x_show', stage - 1, 'cast', captains[id], { playerIds: [id, id + '2'] })
      }
    }
  }

  await update('pk_show', 0, 'selection', captains.a, {}, 409)
  const choosePk = (index, id, expected) => update('pk_show', index, 'selection', admin, { teamId: id }, expected)
  for (const [index, id] of [[0, 'a'], [1, 'a'], [0, 'b'], [2, 'b'], [1, 'c']]) await choosePk(index, id)
  const blocked = await choosePk(2, 'c', 409)
  assert.match(blocked.error, /均分/)
  // Casting stays available when the separate song-selection phase follows grouping.
  data.Season[0].currentStage = 'song_select'
  await choosePk(3, 'c')
  await choosePk(2, 'd')
  await choosePk(3, 'd')
  for (const [index, id] of [[0, 'a'], [1, 'a'], [0, 'b'], [2, 'b'], [1, 'c'], [3, 'c'], [2, 'd'], [3, 'd']]) {
    await update('pk_show', index, 'cast', captains[id], { playerIds: [id] })
  }
  const enablePkLimit = async () => {
    const current = await request(path + '?roundId=' + roundId, { token: admin })
    assert.equal(current.json.data.pkParticipationEditable, true)
    return write('', { revision, shows: current.json.data.shows.map(show => show.kind === 'pk_show'
      ? { ...show, singleStagePerPlayer: true } : show) }, admin, 'PUT')
  }
  const duplicateLineup = await enablePkLimit()
  assert.equal(duplicateLineup.status, 409)
  assert.match(duplicateLineup.json.error, /重复参演名单/)
  for (const [index, id] of [[1, 'a'], [2, 'b'], [3, 'c'], [3, 'd']]) {
    await update('pk_show', index, 'cast', captains[id], { playerIds: [id + '2'] })
  }
  const enabled = await enablePkLimit()
  assert.equal(enabled.status, 200, enabled.json.error)
  revision = enabled.json.data.revision
  const playerLineup = await request(path + '/lineup?roundId=' + roundId + '&workspace=team', { token: captains.a })
  const playerPk = playerLineup.json.data.shows.find(show => show.kind === 'pk_show')
  assert.equal(playerPk.singleStagePerPlayer, true)
  assert.deepEqual(playerPk.entries.map(stage => stage.id), [stages.pk_show[0].id, stages.pk_show[1].id])
  assert.deepEqual(playerPk.entries[0].song, { id: 'song-0', type: 'pk_show', name: '曲目 0', artist: '演唱者', style: '摇滚',
    difficulty: 3, mainAttribute: 'dance', baseVocal: 38, baseDance: 52, risk: 9, description: '编舞要求' })
  assert.match((await update('pk_show', 1, 'cast', captains.a, { playerIds: ['a'] }, 409)).error, /只能参加一个/)
  assert.match((await update('pk_show', 0, 'cast', admin, { teamId: 'a', playerIds: ['a2'] }, 409)).error, /只能参加一个/)
  data.Season[0].currentStage = 'performance'
  data.RoundTeam.find(team => team.id === 'a').captainId = 'a2'
  const result = await write('/settle', { revision })
  assert.equal(result.status, 200, result.json.error)
  const x = result.json.data.result.shows.find(show => show.kind === 'x_show')
  const pk = result.json.data.result.shows.find(show => show.kind === 'pk_show')
  const captain = result.json.data.result.shows.find(show => show.kind === 'captain_show')
  assert.equal(captain.stages.length, 1)
  assert.deepEqual(captain.stages[0].members.map(member => member.playerId), ['a2', 'b', 'c', 'd'])
  assert.ok(captain.stages[0].credits.every(credit => credit.scorePoints === 0))
  assert.deepEqual(captain.teamAwards.map(award => award.bonusPoints), captain.teamAwards.map(award => [50, 40][award.rank - 1] ?? 0))
  assert.equal(x.stages.length, 8)
  assert.ok(x.stages.every(stage => stage.members.length === 2 && stage.members.every(member => member.teamId === stage.teamId)))
  assert.ok(x.stages.every(stage => stage.credits[0].scorePoints === stage.votes))
  assert.ok(pk.stages.every(stage => stage.teamId === '' && stage.members.length === 2 && stage.credits.length === 2))
  assert.equal(new Set(pk.stages.flatMap(stage => stage.members.map(member => member.playerId))).size, 8)
})

test('opening the performance workspace leaves the format editable until the round starts', async t => {
  resetFixtures()
  const roundId = 'performance-start-round'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 2 })
  const request = launch(t)
  const token = await login(request, 'fixture-admin')
  const path = '/performance/show-format'
  const read = async () => (await request(path + '?roundId=' + roundId, { token })).json.data
  const write = (target, method, body = {}) => request(target, { token, method, body: { roundId, ...body } })
  const save = body => write(path, 'PUT', body)
  const shows = ['team_show', 'pre_show', 'x_show', 'pk_show'].map(kind => ({
    kind, enabled: kind === 'x_show', entries: [], scoreSource: 'simulated', includeScore: true,
    winnerBonus: 0, tieAward: 'all', ...(kind === 'x_show' && { stageCount: 1 })
  }))

  const saved = await save({ revision: 0, shows })
  assert.equal(saved.status, 200, saved.json.error)
  const opened = await write('/performance/open', 'POST')
  assert.equal(opened.status, 200, opened.json.error)
  assert.equal(opened.json.data.started, false)
  const state = await read()
  assert.equal(state.rulesLocked, false)
  assert.equal(state.lineupPlansEditable, true)

  const revisedShows = state.shows.map(show => show.kind === 'x_show'
    ? { ...show, stageCount: 2, scoreSource: 'manual', scoreMultiplier: 1.5 } : show)
  const revised = await save({
    revision: state.revision, shows: revisedShows, safetyRules: [{ source: 'x_show', top: 1 }],
    matchupPlans: [{ compareBy: 'x_show', teamCount: 2, safeCount: 1, dangerCount: 1 }]
  })
  assert.equal(revised.status, 200, revised.json.error)
  assert.equal(revised.json.data.shows.find(show => show.kind === 'x_show').entries.length, 2)
  assert.equal(revised.json.data.safetyRules.length, 2)
  assert.equal((await write(path, 'DELETE', { revision: revised.json.data.revision })).status, 200)
  assert.equal((await save({ revision: 0, shows })).status, 200)

  const started = await write('/performance/start', 'POST')
  assert.equal(started.status, 200, started.json.error)
  assert.equal((await read()).rulesLocked, true)
  assert.equal((await save({ revision: 1, shows: revisedShows })).status, 409)
  assert.equal((await write(path, 'DELETE', { revision: 1 })).status, 409)
  assert.equal((await write('/season/set', 'POST', { round: 1, stage: 'concurrent' })).status, 200)
  assert.equal((await read()).rulesLocked, true)
  assert.equal((await write(path + '/pk-plans', 'PUT', { revision: 1, matchupPlans: [] })).status, 409)
})

test('pre-performance scoring and lineup settings stay editable and protect allocated songs', async t => {
  resetFixtures()
  const roundId = 'editable-lineup-round'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'preparation' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 2, teamReleased: true })
  data.User.push({ id: 'opponent', role: 'player', name: '对手' })
  data.RoundTeam.push({ id: 'a', name: 'A 团', captainId: 'player', roundId }, { id: 'b', name: 'B 团', roundId })
  data.RoundTeamMember.push({ roundId, teamId: 'a', playerId: 'player' }, { roundId, teamId: 'b', playerId: 'opponent' })
  for (let index = 0; index < 4; index++) data.Song.push({ id: 'song-' + index, name: '曲目 ' + index })
  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const player = await login(request, 'fixture-player')
  const path = '/performance/show-format'
  const read = () => request(path + '?roundId=' + roundId, { token: admin })
  const write = (subpath, body, method = 'PUT', token = admin) =>
    request(path + subpath, { token, method, body: { roundId, ...body } })
  const chooseX = (shows, changes) => shows.map(show => show.kind === 'x_show' ? { ...show, ...changes } : show)
  const lineupStrategy = { type: 'team', stagesPerTeam: 2, playersPerStage: 1, selection: 'open' }
  const shows = ['team_show', 'pre_show', 'x_show', 'pk_show'].map(kind => ({ kind, enabled: kind === 'x_show',
    entries: [], scoreSource: 'simulated', includeScore: true, winnerBonus: 0, tieAward: 'all', abstainRate: 0,
    ...(kind === 'x_show' && { stageCount: 4, lineupStrategy }) }))
  const saved = await write('', { revision: 0, shows })
  assert.equal(saved.status, 200, saved.json.error)
  assert.equal((await request('/season/set', { token: admin, method: 'POST', body: { round: 1, stage: 'concurrent' } })).status, 200)
  let state = (await read()).json.data
  assert.equal(state.rulesLocked, false)
  assert.equal(state.lineupPlansEditable, true)
  assert.equal(state.lineupPlanLocks.x_show, '')
  const grouped = { ...lineupStrategy, selection: 'grouped' }
  const changed = await write('', { revision: state.revision, shows: chooseX(state.shows, { lineupStrategy: grouped }) })
  assert.equal(changed.status, 200, changed.json.error)
  assert.deepEqual(changed.json.data.shows.find(show => show.kind === 'x_show').lineupStrategy, grouped)
  const updatedRules = await write('', {
    revision: changed.json.data.revision, shows: chooseX(changed.json.data.shows, { scoreSource: 'manual' })
  })
  assert.equal(updatedRules.status, 200, updatedRules.json.error)
  state = updatedRules.json.data

  const stageIds = state.shows.find(show => show.kind === 'x_show').entries.map(entry => entry.id)
  let revision = state.revision
  for (const [index, id] of stageIds.entries()) {
    const assigned = await write('/lineup', { revision, kind: 'x_show', mode: 'songs', entry: { id, songId: 'song-' + index } })
    assert.equal(assigned.status, 200, assigned.json.error)
    revision = assigned.json.data.revision
  }
  const assignTeam = (revision, id, teamId, remove = false, token = admin) =>
    write('/lineup', { revision, kind: 'x_show', mode: 'selection', entry: { id, teamId }, remove }, 'PUT', token)
  const manual = await assignTeam(revision, stageIds[0], 'a')
  assert.equal(manual.status, 200, manual.json.error)
  assert.deepEqual(manual.json.data.shows.find(show => show.kind === 'x_show').entries[0].selectedTeamIds, ['a'])
  const cleared = await assignTeam(manual.json.data.revision, stageIds[0], 'a', true)
  assert.equal(cleared.status, 200, cleared.json.error)
  revision = cleared.json.data.revision
  const ballot = await write('/song-ballot/open', { mode: 'bidding', kinds: ['x_show'], deadline: new Date(Date.now() + 60_000).toISOString() }, 'POST')
  assert.equal(ballot.status, 200, ballot.json.error)
  state = (await read()).json.data
  assert.match(state.lineupPlanLocks.x_show, /取消/)
  assert.equal((await write('', { revision, shows: chooseX(state.shows, { lineupStrategy }) })).status, 409)
  assert.equal((await assignTeam(revision, stageIds[0], 'a', false, player)).status, 409)
  const reserved = await assignTeam(revision, stageIds[0], 'a')
  assert.equal(reserved.status, 200, reserved.json.error)
  assert.deepEqual(reserved.json.data.shows.find(show => show.kind === 'x_show').entries[0].removableTeamIds, ['a'])
  assert.equal((await assignTeam(revision, stageIds[0], 'b')).status, 409)
  const ended = await write('/song-ballot/close', {}, 'POST')
  assert.equal(ended.json.data.ballot.status, 'settled')
  assert.ok(ended.json.data.ballot.results.some(result => result.stageId === stageIds[0] && result.teamId === 'a' && result.assigned))
  const afterClose = await read()
  const revoked = await assignTeam(afterClose.json.data.revision, stageIds[0], 'a', true)
  assert.equal(revoked.status, 200, revoked.json.error)
  let published = await request(path + '/song-ballot?roundId=' + roundId, { token: player })
  assert.ok(!published.json.data.ballot.results.some(result => result.stageId === stageIds[0] && result.teamId === 'a'))
  const restored = await assignTeam(revoked.json.data.revision, stageIds[0], 'a')
  assert.equal(restored.status, 200, restored.json.error)
  published = await request(path + '/song-ballot?roundId=' + roundId, { token: player })
  assert.ok(published.json.data.ballot.results.some(result => result.stageId === stageIds[0] && result.teamId === 'a' && result.assigned))
  state = (await read()).json.data
  const castSize = await write('', { revision: state.revision, shows: chooseX(state.shows, { lineupStrategy: { ...grouped, playersPerStage: 2 } }) })
  assert.equal(castSize.status, 200, castSize.json.error)
  assert.deepEqual(castSize.json.data.shows.find(show => show.kind === 'x_show').entries,
    state.shows.find(show => show.kind === 'x_show').entries)
  assert.match(castSize.json.data.lineupPlanLocks.x_show, /统一分配/)

  const reverted = await write('', { revision: castSize.json.data.revision, shows: chooseX(castSize.json.data.shows, { lineupStrategy: grouped }) })
  assert.equal(reverted.status, 200, reverted.json.error)
  const ownStage = reverted.json.data.shows.find(show => show.kind === 'x_show').entries.find(entry => entry.teamId === 'a')
  const cast = await write('/lineup', { revision: reverted.json.data.revision, kind: 'x_show', mode: 'cast', entry: { id: ownStage.id, playerIds: ['player'] } }, 'PUT', player)
  assert.equal(cast.status, 200, cast.json.error)
  assert.equal((await assignTeam(cast.json.data.revision, ownStage.id, 'a', true)).status, 409)
  state = (await read()).json.data
  assert.match(state.xShowCastSizeLock, /清空本秀参演名单/)
  assert.equal((await write('', { revision: state.revision, shows: chooseX(state.shows, { lineupStrategy: { ...grouped, playersPerStage: 2 } }) })).status, 409)
})

test('prepare extra-show stage counts and confirm a legacy PK before cross-team casting', async t => {
  resetFixtures()
  const roundId = 'cross-team-round'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'preparation' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamReleased: true, songReleased: false })
  data.User.push({ id: 'opponent', name: '另一队长', role: 'player', loginCode: 'other-captain' })
  data.RoundTeam.push(
    { id: 'a', name: 'A 团', captainId: 'player', roundId },
    { id: 'b', name: 'B 团', captainId: 'opponent', roundId }
  )
  data.RoundTeamMember.push({ roundId, teamId: 'a', playerId: 'player' }, { roundId, teamId: 'b', playerId: 'opponent' })
  data.Song.push({ id: 'track', name: '对决曲目', difficulty: 3 })
  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const host = await login(request, 'fixture-player')
  const guest = await login(request, 'other-captain')
  const path = '/performance/show-format'
  const shows = ['pre_show', 'team_show', 'x_show', 'pk_show'].map(kind => ({
    kind, enabled: kind === 'pk_show', entries: [], scoreSource: 'choice',
    ...(kind === 'pk_show' && { stageCount: 2 }),
    includeScore: true, winnerBonus: 0, tieAward: 'all', abstainRate: 0
  }))
  const write = (subpath, body, token = admin, method = 'POST') =>
    request(path + subpath, { token, method, body: { roundId, ...body } })
  const phase = stage => request('/season/set', { token: admin, method: 'POST', body: { round: 1, stage } })
  const saved = await write('', { revision: 0, shows }, admin, 'PUT')
  assert.equal(saved.status, 200, saved.json.error)
  const slots = saved.json.data.shows.find(show => show.kind === 'pk_show').entries
  assert.equal(slots.length, 2)
  assert.ok(slots.every(slot => slot.teamId === '' && !slot.playerIds.length))
  assert.deepEqual(saved.json.data.standingsColumns, [
    { kind: 'pk_show', stageId: slots[0].id, label: 'PK秀', songName: null },
    { kind: 'pk_show', stageId: slots[1].id, label: 'PK秀', songName: null }
  ])
  const lineup = (revision, mode, entry, token, remove = false) =>
    write('/lineup', { revision, kind: 'pk_show', mode, entry, remove }, token, 'PUT')
  const reserved = await lineup(1, 'songs', { id: slots[1].id, songId: 'track' }, admin)
  assert.equal(reserved.status, 200, reserved.json.error)
  const reservedEntries = reserved.json.data.shows[0].entries
  const readAdmin = () => request(path + '?roundId=' + roundId, { token: admin })
  const firstSlotSong = await lineup(2, 'songs', { id: slots[0].id, songId: 'track' }, admin)
  assert.equal(firstSlotSong.status, 200)
  const resize = (revision, current, stageCount) => write('', {
    revision, shows: current.map(show => show.kind === 'pk_show' ? { ...show, stageCount } : show)
  }, admin, 'PUT')
  assert.deepEqual(reservedEntries.map(slot => slot.songId), [null, 'track'])
  assert.equal((await resize(3, (await readAdmin()).json.data.shows, 1)).status, 409)
  assert.equal((await lineup(3, 'songs', { id: slots[1].id, songId: null }, admin)).status, 200)
  const resized = await resize(4, (await readAdmin()).json.data.shows, 1)
  assert.equal(resized.status, 200, resized.json.error)
  assert.deepEqual(resized.json.data.shows.find(show => show.kind === 'pk_show').entries.map(slot => slot.id), [slots[0].id])
  assert.deepEqual(resized.json.data.standingsColumns, [{ kind: 'pk_show', label: 'PK 秀' }])
  assert.equal((await lineup(5, 'songs', { id: slots[0].id, songId: null }, admin)).status, 200)

  const plan = { id: slots[0].id, name: '跨团对决', songId: 'track', group: '对决组', allowGuests: true, playerIds: ['player'] }
  assert.equal((await lineup(6, 'cast', plan, host)).status, 409)
  assert.equal((await phase('concurrent')).status, 200)
  assert.equal((await readAdmin()).json.data.rulesLocked, false)
  assert.equal((await lineup(6, 'cast', { ...plan, id: undefined }, host)).status, 409)
  assert.equal((await lineup(6, 'cast', { ...plan, playerIds: ['opponent'] }, host)).status, 409)
  assert.equal((await lineup(6, 'songs', { id: plan.id, songId: 'track' }, host)).status, 409)
  assert.equal((await lineup(6, 'cast', plan, host)).status, 409)
  const created = await lineup(6, 'cast', { ...plan, teamId: 'a' }, admin)
  assert.equal(created.status, 200, created.json.error)
  const entry = created.json.data.shows[0].entries[0]
  assert.equal(entry.songId, null)
  assert.equal((await lineup(7, 'cast', { ...entry, playerIds: ['opponent'] }, guest)).status, 409)
  const withSong = await lineup(7, 'songs', { id: entry.id, songId: 'track' }, admin)
  assert.equal(withSong.status, 200, withSong.json.error)
  const joined = await lineup(8, 'cast', { ...entry, name: '不可替换舞台名', playerIds: ['opponent'] }, guest)
  assert.equal(joined.status, 200, joined.json.error)
  assert.equal(joined.json.data.shows[0].entries[0].name, plan.name)
  assert.deepEqual(joined.json.data.shows[0].entries[0].playerIds, ['player', 'opponent'])
  data.Round[0].teamReleased = false
  data.Round[0].songReleased = true
  assert.equal((await lineup(9, 'cast', entry, host)).status, 409)
  assert.equal((await lineup(9, 'songs', { id: entry.id, songId: 'track' }, guest)).status, 403)
  assert.equal((await lineup(9, 'songs', { id: entry.id, songId: 'track' }, host)).status, 403)
  assert.equal(joined.json.data.shows[0].entries[0].songId, 'track')
  assert.equal((await phase('performance')).status, 200)
  assert.equal((await lineup(9, 'cast', entry, host)).status, 409)
  assert.equal((await lineup(9, 'songs', { id: entry.id, songId: null }, host)).status, 409)
  const result = await write('/settle', { revision: 9 })
  assert.equal(result.status, 200, result.json.error)
  const stage = result.json.data.result.shows[0].stages[0]
  assert.equal(stage.score, 999)
  assert.deepEqual(
    stage.credits.map(credit => [credit.teamId, credit.scorePoints]),
    stage.members.map(member => [member.teamId, member.votes])
  )
  assert.equal(result.json.data.result.standings.reduce((sum, team) => sum + team.points, 0), 999)
})

test('multi-team PKs settle and reveal with their selected score sources', async t => {
  resetFixtures()
  const roundId = 'safety-round'
  data.Season.push({ id: 'season', currentRound: 1, totalRounds: 2, currentStage: 'preparation' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 6, trainingReleased: true })
  const teamIds = ['a', 'b', 'c', 'd', 'e', 'f']
  for (const [index, teamId] of teamIds.entries()) {
    const playerId = teamId === 'a' ? 'player' : 'player-' + teamId
    if (teamId !== 'a') data.User.push({ id: playerId, role: 'player', name: playerId })
    data.RoundTeam.push({ id: teamId, name: teamId.toUpperCase() + ' 团', index, roundId })
    data.RoundTeamMember.push({ roundId, teamId, playerId })
  }
  data.User.push({ id: 'teammate', role: 'player', name: '队友' })
  data.RoundTeamMember.push({ roundId, teamId: 'a', playerId: 'teammate' })
  data.Song.push({ id: 'rating-song', name: '评级曲目', difficulty: 4, mainAttribute: 'vocal', risk: 10 })
  data.TeamSong.push({ roundId, teamId: 'a', songId: 'rating-song' })
  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const player = await login(request, 'fixture-player')
  const formatPath = '/performance/show-format'
  const authWrite = (path, body, method = 'POST') => request(path, { token: admin, method, body })
  const write = (subpath, body, method = 'POST') => authWrite(formatPath + subpath, { roundId, ...body }, method)
  const read = async () => (await request(formatPath + '?roundId=' + roundId, { token: player })).json.data
  const phase = stage => authWrite('/season/set', { round: 1, stage })
  const shows = ['team_show', 'x_show', 'pk_show', 'pre_show', 'captain_show'].map(kind => ({
    kind, enabled: kind === 'team_show' || kind === 'x_show', includeScore: true,
    winnerBonus: 0, tieAward: 'all', scoreSource: 'manual', entries: []
  }))
  const rankSafety = [{ source: 'team_show', top: 1 }, { source: 'overall', top: 2 }]
  const pk = (compareBy, ...teamIds) => ({ source: 'matchup', compareBy, teamIds })
  const match = (...teamIds) => pk('team_show', ...teamIds)
  const plan = (compareBy, teamCount = 2, safeCount = 1, dangerCount = 1) => ({ compareBy, teamCount, safeCount, dangerCount })
  const matchupPlans = [plan('team_show'), plan('team_show'), plan('team_show', 3, 1, 2), plan('x_show'), plan('overall')]
  const assign = (revision, assignments) => write('/pk-matchups', { revision, assignments }, 'PUT')
  for (const invalid of [plan('team_show', 1), plan('team_show', 2, 2, 1), plan('team_show', 2, -1, 2),
    plan('team_show', 2, 0, 0), plan('pk_show'), { ...plan('team_show'), teamIds: ['a', 'b'] }]) {
    assert.equal((await write('', { revision: 0, shows, matchupPlans: [...matchupPlans, invalid] }, 'PUT')).status, 400)
  }
  assert.equal((await write('', { revision: 0, shows, safetyRules: [match('a', 'b')] }, 'PUT')).status, 400)
  const rankingShows = shows.map(show => show.kind === 'team_show' ? { ...show, enabled: false } : show)
  assert.equal((await write('', { revision: 0, shows: rankingShows, safetyRules: [match('a', 'b')] }, 'PUT')).status, 400)
  const noSafety = await write('', { revision: 0, shows: rankingShows }, 'PUT')
  assert.equal(noSafety.status, 200, noSafety.json.error)
  assert.deepEqual(noSafety.json.data.safetyRules, [])
  const rankOnly = await write('', {
    revision: noSafety.json.data.revision, shows: rankingShows, safetyRules: [{ source: 'overall', top: 2 }, { source: 'x_show', top: 1 }]
  }, 'PUT')
  assert.equal(rankOnly.status, 200, rankOnly.json.error)
  assert.equal(rankOnly.json.data.safetyRules.length, 2)
  const planned = await write('', { revision: rankOnly.json.data.revision, shows, safetyRules: rankSafety, matchupPlans }, 'PUT')
  assert.equal(planned.status, 200, planned.json.error)
  const blankSeats = matchupPlans.map(({ teamCount }) => Array(teamCount).fill(''))
  assert.deepEqual(planned.json.data.safetyRules, [...rankSafety, ...matchupPlans.map(({ compareBy, teamCount, safeCount, dangerCount }) =>
    ({ source: 'matchup', compareBy, safeCount, dangerCount, teamIds: Array(teamCount).fill('') }))])
  assert.equal(planned.json.data.matchupsEditable, false)
  assert.equal((await assign(planned.json.data.revision, blankSeats)).status, 409)
  // A saved two-team rule from before the source picker still compares the team show.
  data.RoundShowFormat[0].safetyRules[2] = { source: 'team_show_pk', teamIds: ['b', 'a'] }
  const reloaded = await request(formatPath + '?roundId=' + roundId, { token: admin })
  assert.deepEqual(reloaded.json.data.safetyRules[2], match('b', 'a'))
  const plannedRevision = planned.json.data.revision
  const mechanismRules = { default: [{ combine: 'all', teamRating: 'A', conditions: [] }] }
  const mechanism = await authWrite('/performance/rating-mechanisms', { name: '本轮团秀机制', rules: mechanismRules })
  assert.equal(mechanism.status, 201)
  const applyMechanism = mechanismId => authWrite('/performance/rating-mechanisms/apply', { roundIds: [roundId], mechanismId })
  assert.equal((await applyMechanism(mechanism.json.data.id)).status, 200)
  const getRules = async () => (await request('/performance/team-rating-rules?roundId=' + roundId, { token: admin })).json.data
  assert.equal((await getRules()).mechanism.name, '本轮团秀机制')
  assert.equal((await getRules()).locked, false)

  // The rating mechanism can still be corrected during the concurrent stage.
  const concurrentRules = { default: [
    { combine: 'all', teamRating: 'D', conditions: [{ metric: 'countRating', ratings: ['S'], op: '>=', value: 1 }] },
    { combine: 'all', teamRating: 'A', conditions: [] }
  ] }
  assert.equal((await phase('concurrent')).status, 200)
  const playerWrite = (path, body = {}) => request(path, { token: player, method: 'POST', body: { roundId, ...body } })
  assert.equal((await playerWrite('/training/finish')).status, 200)
  const rolled = await playerWrite('/performance/roll-rating', { roundId: 'round-1' })
  assert.equal(rolled.status, 200, rolled.json.error)
  const trainingRoll = rolled.json.data
  // Later attribute edits must not change the dice used for the saved result.
  data.User.find(user => user.id === 'player').attributes = { vocal: 0, dance: 0, charm: 30 }
  assert.equal((await getRules()).locked, false)
  const concurrentMechanism = await authWrite('/performance/rating-mechanisms', {
    name: '并发调整机制', rules: concurrentRules
  })
  assert.equal((await applyMechanism(concurrentMechanism.json.data.id)).status, 200)
  assert.equal((await getRules()).mechanism.name, '并发调整机制')
  assert.deepEqual((await getRules()).rules, concurrentRules)

  assert.equal((await phase('performance')).status, 200)
  assert.equal((await getRules()).locked, true)
  assert.deepEqual((await getRules()).rules, concurrentRules)
  assert.equal((await applyMechanism(null)).json.data.skipped[0].reason, 'RULES_LOCKED')
  assert.equal((await authWrite('/performance/team-rating-rules', { roundId, rules: mechanismRules }, 'PUT')).json.code, 'RULES_LOCKED')

  // Extra-show rosters are arranged separately once the round enters performance.
  const ready = structuredClone(shows)
  for (const [index, teamId] of teamIds.entries()) {
    ready[0].entries.push({ id: teamId, teamId, playerIds: [], score: [100, 90, 80, 70, 60, 60][index] })
    ready[1].entries.push({
      id: 'x-' + teamId, teamId, playerIds: [teamId === 'a' ? 'player' : 'player-' + teamId],
      score: [0, 50, 50, 10, 10, 10][index]
    })
  }
  assert.equal((await write('', { revision: plannedRevision, shows: ready }, 'PUT')).status, 409)
  assert.equal((await phase('concurrent')).status, 200)
  const scored = await write('', { revision: plannedRevision, shows: ready }, 'PUT')
  assert.equal(scored.status, 200, scored.json.error)
  const savePlans = (revision, plans) => write('/pk-plans', { revision, matchupPlans: plans }, 'PUT')
  const existingPlans = matchupPlans.map((rule, previousIndex) => ({ ...rule, previousIndex }))
  existingPlans[0] = { ...existingPlans[0], dangerCount: 0 }
  const editedPlans = existingPlans.map((rule, index) => index === 1 ? { ...rule, dangerCount: 0 } : rule)
  const added = await savePlans(scored.json.data.revision, [...editedPlans, plan('overall', 3)])
  assert.equal(added.status, 200, added.json.error)
  assert.equal(added.json.data.concurrentPkPlansEditable, true)
  assert.deepEqual(added.json.data.safetyRules.slice(0, -1),
    scored.json.data.safetyRules.map((rule, index) => index === 3 ? { ...rule, dangerCount: 0 } : rule))
  assert.deepEqual(added.json.data.shows, scored.json.data.shows)
  assert.equal((await savePlans(scored.json.data.revision, existingPlans)).status, 409)
  const setupSteps = steps => authWrite('/admin/round/1/elimination-steps', { steps }, 'PUT')
  const pkStep = { kind: 'teams', source: 'matchup', matchNumber: 6, positions: [2, 3], method: 'ballot', quota: 1 }
  assert.equal((await setupSteps([{ ...pkStep, positions: [4] }])).status, 400)
  assert.deepEqual((await setupSteps([pkStep])).json.data.steps, [pkStep])
  assert.equal((await savePlans(added.json.data.revision, existingPlans)).status, 409)
  assert.equal((await setupSteps([])).status, 200)
  const afterRemoval = await savePlans(added.json.data.revision, existingPlans)
  assert.equal(afterRemoval.status, 200, afterRemoval.json.error)
  const scoredRevision = afterRemoval.json.data.revision
  const partialAssignments = [['b', 'a'], ['e', ''], ['d', 'e', 'f'], ['c', 'a'], ['', '']]
  for (const invalid of [['e'], ['e', 'e'], ['unknown', 'e'], ['a', 'b']]) {
    assert.equal((await assign(scoredRevision, partialAssignments.map((ids, index) => index === 1 ? invalid : ids))).status, 400)
  }
  assert.equal((await assign(scoredRevision, partialAssignments.slice(1))).status, 400)
  const assigned = await assign(scoredRevision, partialAssignments)
  assert.equal(assigned.status, 200, assigned.json.error)
  assert.equal(assigned.json.data.matchupsEditable, true)
  assert.equal((await assign(scoredRevision, partialAssignments)).status, 409)
  assert.equal((await phase('performance')).status, 200)
  const incomplete = await write('/settle-show', { revision: assigned.json.data.revision, kind: 'team_show' })
  assert.equal(incomplete.status, 409)
  assert.match(incomplete.json.error, /第 2 场（团秀）尚未选齐队伍/)
  const confirmedAssignments = [['b', 'a'], ['e', 'f'], ['d', 'e', 'f'], ['c', 'a'], ['', '']]
  const savedMatches = await assign(assigned.json.data.revision, confirmedAssignments)
  assert.equal(savedMatches.status, 200, savedMatches.json.error)
  const settleTeamShow = () => write('/settle-show', { revision: savedMatches.json.data.revision, kind: 'team_show' })
  const missingRoster = data.RoundTeamMember.find(member => member.teamId === 'f')
  data.RoundTeamMember = data.RoundTeamMember.filter(member => member !== missingRoster)
  const unfinished = await settleTeamShow()
  assert.equal(unfinished.status, 409)
  assert.match(unfinished.json.error, /PK 第 2 场的各队均须有团秀成绩/)
  data.RoundTeamMember.push(missingRoster)
  const settled = await settleTeamShow()
  assert.equal(settled.status, 200, settled.json.error)
  let revision = settled.json.data.revision
  assert.equal(settled.json.data.rulesLocked, true)
  assert.equal((await write('', {
    revision, shows: settled.json.data.shows, safetyRules: [{ source: 'overall', top: 5 }]
  }, 'PUT')).status, 409)
  assert.equal((await write('', { revision, shows: settled.json.data.shows, matchupPlans: [] }, 'PUT')).status, 409)
  assert.equal(settled.json.data.matchupsEditable, true)
  assert.deepEqual(settled.json.data.safeTeams[0].playerIds.sort(), ['player', 'teammate'])
  assert.deepEqual(settled.json.data.safeTeams.map(team => team.teamId), ['a', 'd'])
  assert.deepEqual(settled.json.data.safeTeams[0].reasons, [
    { source: 'team_show', rank: 1, group: '全场' },
    { source: 'team_show', opponents: [{ teamId: 'b', teamName: 'B 团' }] }
  ])
  assert.deepEqual(settled.json.data.safeTeams[1].reasons, [{ source: 'team_show', matchNumber: 3 }])
  assert.deepEqual(settled.json.data.stageResults[0].matchupResults.map(result =>
    result.teams.map(team => [team.teamId, team.outcome])), [
    [['a', 'safe'], ['b', 'unassigned']],
    [['e', 'tied'], ['f', 'tied']],
    [['d', 'safe'], ['e', 'danger'], ['f', 'danger']]
  ])
  assert.equal((await assign(revision, partialAssignments)).status, 409)
  assert.deepEqual((await read()).safeTeams, [])
  assert.deepEqual((await read()).matchupResults, [])
  const overallPending = await write('/settle', { revision })
  assert.equal(overallPending.status, 409)
  assert.match(overallPending.json.error, /公演总分.*尚未选齐队伍/)
  const withOverall = await assign(revision, [...confirmedAssignments.slice(0, -1), ['b', 'a']])
  assert.equal(withOverall.status, 200, withOverall.json.error)
  revision = withOverall.json.data.revision
  const ratingPath = '/reveal-rating'
  const ratingBody = { revision, stageId: 'a' }
  const privateStage = settled.json.data.stageResults[0].stages.find(stage => stage.id === 'a')
  assert.equal(privateStage.teamRating, 'A')
  const ratedPlayer = privateStage.members.find(member => member.playerId === 'player')
  assert.equal(ratedPlayer.stageRating, trainingRoll.rating)
  assert.equal(ratedPlayer.ratingRoll, trainingRoll.roll)
  assert.deepEqual(ratedPlayer.ratingFaces, trainingRoll.faces)
  const repeatedRoll = (await playerWrite('/performance/roll-rating')).json.data
  assert.equal(repeatedRoll.alreadyRolled, true)
  assert.equal(repeatedRoll.rating, trainingRoll.rating)
  assert.equal(repeatedRoll.roll, trainingRoll.roll)
  const lateProxy = await authWrite('/performance/roll-rating-admin', { roundId, playerId: 'player' })
  assert.equal(lateProxy.status, 409)
  assert.equal(lateProxy.json.code, 'ALREADY_SETTLED')
  const lateReset = await authWrite('/performance/reset-rating', { roundId })
  assert.equal(lateReset.status, 409)
  assert.equal(lateReset.json.code, 'ALREADY_SETTLED')
  const ratingOverview = await request('/performance/ratings?roundId=' + roundId, { token: admin })
  assert.equal(ratingOverview.json.data.settled, true)
  data.TeamStagePhoto.push({
    _id: stagePhotoKey('shengfeng2027', roundId, 'a', privateStage.songId, privateStage.members.map(member => member.playerId)),
    image: stagePhotoPng
  })
  const readFilms = () => request('/performance/rehearsal-films?roundId=' + roundId + '&published=true', { token: player })
  const readFilmPhoto = () => request('/performance/rehearsal-films/stage-photo/a?roundId=' + roundId + '&published=true', { token: player })
  assert.deepEqual((await readFilms()).json.data.films, [])
  assert.equal((await readFilmPhoto()).json.data, null)
  const readStage = async () => (await read()).shows.find(show => show.kind === 'team_show').stages.find(stage => stage.id === 'a')
  assert.ok(privateStage.members.every(member => member.stageRating && member.ratingRoll != null))
  assert.equal((await write(ratingPath, ratingBody)).status, 409)
  assert.equal((await write('/open-reveal', { revision, kind: 'team_show' })).status, 200)
  const publicFilm = (await readFilms()).json.data.films.find(film => film.teamId === 'a')
  assert.ok(publicFilm?.scenes.length)
  assert.deepEqual(publicFilm.scenes, privateStage.film.scenes)
  assert.equal((await readFilmPhoto()).json.data.image, stagePhotoDataUrl)
  assert.ok((await readStage()).members.every(member => member.stageRating === null && member.ratingRoll === undefined))
  assert.equal((await request(formatPath + ratingPath, {
    token: player, method: 'POST', body: { roundId, ...ratingBody }
  })).status, 403)
  assert.equal((await write(ratingPath, { ...ratingBody, playerId: 'player-b' })).status, 400)
  assert.equal((await write(ratingPath, { ...ratingBody, playerId: 'teammate' })).status, 200)
  const partial = await readStage()
  assert.equal(partial.score, null)
  assert.equal(partial.teamRating, null)
  assert.equal(partial.members.find(member => member.playerId === 'teammate').ratingRoll,
    privateStage.members.find(member => member.playerId === 'teammate').ratingRoll)
  assert.equal(partial.members.find(member => member.playerId === 'player').stageRating, null)
  assert.equal((await write('/reopen', { revision })).status, 409)
  assert.equal((await write('/publish', { revision, kind: 'team_show' })).status, 200)
  assert.deepEqual((await read()).safeTeams.map(team => team.teamId), ['a', 'd'])
  assert.deepEqual((await read()).matchupResults.map(match => match.matchNumber), [1, 2, 3])
  assert.equal((await readStage()).members.find(member => member.playerId === 'player').stageRating, null)
  const settledX = await write('/settle-show', { revision, kind: 'x_show' })
  assert.equal(settledX.status, 200, settledX.json.error)
  revision = settledX.json.data.revision
  ratingBody.revision = revision
  assert.deepEqual((await read()).safeTeams.map(team => team.teamId), ['a', 'd'])
  assert.equal((await write('/publish', { revision, kind: 'x_show' })).status, 200)
  assert.deepEqual((await read()).safeTeams.map(team => team.teamId), ['a', 'd', 'c'])
  assert.equal((await read()).matchupResults.some(match => match.source === 'overall'), false)
  const settledAll = await write('/settle', { revision })
  assert.equal(settledAll.status, 200, settledAll.json.error)
  assert.equal(settledAll.json.data.matchupsEditable, false)
  assert.deepEqual((await read()).safeTeams.map(team => team.teamId), ['a', 'd', 'c'])
  assert.equal((await authWrite('/elimination/danger/confirm', { round: 1, playerIds: ['player-e'] })).status, 400)
  assert.equal((await write('/publish', { revision, kind: 'all' })).status, 200)
  const final = await read()
  assert.deepEqual(final.standings.map(team => team.teamId), ['b', 'c', 'a', 'd', 'e', 'f'])
  assert.deepEqual(final.safeTeams.map(team => team.teamId), ['a', 'd', 'c', 'b'])
  assert.deepEqual(final.safeTeams.map(team => team.reasons[0].source), ['team_show', 'team_show', 'x_show', 'overall'])
  assert.ok(final.safeTeams.find(team => team.teamId === 'b').reasons.some(reason =>
    reason.source === 'overall' && reason.matchNumber === 5))
  assert.deepEqual(final.matchupResults.find(match => match.source === 'overall').teams.map(team => [team.teamId, team.outcome]),
    [['b', 'safe'], ['a', 'danger']])
  assert.equal((await authWrite('/audience-vote/reveal', { roundId, action: 'open' })).status, 200)
  assert.equal((await authWrite('/audience-vote/release', { roundId })).status, 200)
  const getHistory = async () => (await request('/season/history?roundId=' + roundId, { token: player })).json.data
  assert.deepEqual((await getHistory()).playerPerformances, [])
  assert.deepEqual((await request('/performance/players?roundId=' + roundId, { token: player })).json.data, [])
  assert.equal((await write(ratingPath, ratingBody)).status, 200)
  const publicStage = await readStage()
  assert.equal(publicStage.teamRating, privateStage.teamRating)
  assert.equal((await getHistory()).playerPerformances[0].stageRating,
    privateStage.members.find(member => member.playerId === 'player').stageRating)
  assert.equal((await phase('danger_confirm')).status, 200)
  assert.equal((await authWrite('/performance/restart', { roundId, revision })).json.code, 'RESTART_UNAVAILABLE')
  assert.equal((await authWrite('/elimination/danger/confirm', { round: 1, playerIds: ['teammate', 'player-d'] })).status, 400)
  assert.equal((await authWrite('/elimination/danger/confirm', { round: 1, playerIds: ['player-d'] })).status, 400)
  assert.equal((await authWrite('/admin/elimination/confirm', { roundId, playerIds: ['teammate'] })).status, 409)
  assert.equal((await authWrite('/admin/elimination/confirm', { roundId, playerIds: ['player-d'] })).status, 409)
  assert.equal((await authWrite('/elimination/danger/confirm', { round: 1, playerIds: ['player-e', 'player-f'] })).status, 200)
  const status = (await request('/elimination/danger?round=1', { token: admin })).json.data
  assert.ok(status.safeTeams.some(team => team.playerIds.includes('teammate')))
  assert.equal(status.queue.length, 2)
  assert.equal((await authWrite('/elimination/danger/pk-size', { round: 1, pkSize: 2 })).status, 200)
  assert.notEqual((await authWrite('/elimination/pk/start', {
    round: 1, challengerId: status.queue[0].playerId, opponentIds: ['teammate'], attribute: 'vocal'
  })).status, 200)
  assert.equal(data.EliminationPk.length, 0)
})

test('PK elimination steps lock a ballot for each selected rank and resolve tied ranks', async t => {
  for (const positions of [[2, 3], [3]]) {
    await t.test(`select ranks ${positions.join(' and ')}`, async t => {
      resetFixtures()
      const roundId = 'pk-elimination-round'
      const teams = [
        { teamId: 'a', teamName: '甲团', score: 100, outcome: 'safe' },
        { teamId: 'b', teamName: '乙团', score: 90, outcome: 'danger' },
        { teamId: 'c', teamName: '丙团', score: 90, outcome: 'danger' }
      ]
      const rankings = teams.map(({ teamId, teamName }, index) => {
        const playerId = index === 2 ? 'player' : 'player-' + teamId
        if (index !== 2) data.User.push({ id: playerId, name: playerId, role: 'player' })
        data.RoundTeam.push({ roundId, id: teamId, name: teamName, index: index + 1 })
        data.RoundTeamMember.push({ roundId, teamId, playerId })
        return { teamId, teamName, playerId, playerName: playerId, votes: 10 }
      })
      data.Season.push({ id: 'season', currentRound: 1, totalRounds: 1, currentStage: 'elimination' })
      data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 3 })
      data.RoundShowFormat.push({ _id: roundId, roundId, published: true,
        safetyRules: [{ source: 'matchup', compareBy: 'team_show', teamIds: ['a', 'b', 'c'], safeCount: 1, dangerCount: 2 }],
        result: { shows: [{ kind: 'team_show', matchupResults: [{ matchNumber: 1, source: 'team_show', teams }] }] }
      })
      data.AudienceVoteSession.push({ id: 'audience-session', roundId, reveal: { rankings, cells: {}, groups: [] } })
      const request = launch(t)
      const admin = await login(request, 'fixture-admin')
      const player = await login(request, 'fixture-player')
      const planPath = '/audience-vote/reveal/elimination'
      const action = (action, fields = {}) => request(planPath, { token: admin, method: 'POST', body: { roundId, action, ...fields } })
      const step = { kind: 'teams', source: 'matchup', matchNumber: 1, positions, method: 'ballot', quota: 1 }
      const configured = await request('/admin/round/1/elimination-steps', { token: admin, method: 'PUT', body: { steps: [step] } })
      assert.equal(configured.status, 200, configured.json.error)
      const started = await action('start')
      assert.equal(started.status, 200, started.json.error)
      const bothTeams = positions.length === 2
      assert.deepEqual(started.json.data.schedule.matchupSelection, bothTeams ? { fixed: ['b', 'c'], ties: [] }
        : { fixed: [], ties: [{ first: 2, last: 3, teamIds: ['b', 'c'], quota: 1 }] })
      if (!bothTeams) {
        assert.equal((await action('beginStep', { stepIndex: 0 })).status, 409)
        assert.equal((await action('beginStep', { stepIndex: 0, selectedTeamIds: ['a'] })).status, 409)
      }
      const stepStart = await action('beginStep', { stepIndex: 0, selectedTeamIds: bothTeams ? [] : ['c'] })
      assert.equal(stepStart.status, 200, stepStart.json.error)
      assert.deepEqual(stepStart.json.data.rules.map(({ teamId, quota }) => [teamId, quota]), bothTeams ? [['b', 1], ['c', 1]] : [['c', 1]])
      const group = { stepIndex: 0, teamId: 'c' }
      assert.equal((await action('setBallotOutcome', { ...group, outcome: 'danger' })).status, 409)
      const opened = await action('openVote', group)
      assert.equal(opened.status, 200, opened.json.error)
      const playerAction = (action, fields) => request(planPath, { token: player, method: 'POST', body: { roundId, action, ...group, ...fields } })
      const playerBallot = async () => (await request(planPath + '?roundId=' + roundId, { token: player })).json.data.ballots[0]
      assert.equal((await playerBallot()).outcome, 'farewell')
      assert.equal((await playerAction('vote', { targetId: 'player' })).status, 200)
      assert.equal((await playerAction('setBallotOutcome', { outcome: 'danger' })).status, 403)
      const updateOutcome = outcome => action('setBallotOutcome', { ...group, outcome })
      assert.equal((await updateOutcome('safe')).status, 409)
      assert.equal((await updateOutcome('danger')).status, 200)
      assert.equal((await playerBallot()).outcome, 'danger')
      assert.equal((await playerBallot()).myVote, 'player')
      assert.equal((await action('closeVote', group)).status, 200)
      assert.equal((await action('setBallotOverride', { ...group, playerIds: ['player'] })).status, 200)
      assert.equal((await updateOutcome('farewell')).status, 200)
      const updated = await updateOutcome('danger')
      assert.equal(updated.status, 200, updated.json.error)
      const rule = updated.json.data.rules.find(item => item.teamId === group.teamId)
      assert.equal(rule.voteStatus, 'closed')
      assert.equal(rule.outcome, 'danger')
      assert.deepEqual(rule.ballots, [{ voterId: 'player', targetId: 'player' }])
      assert.deepEqual(rule.ballotOverride, ['player'])

      const openStage = expectedBallotOutcome => request('/audience-vote/reveal/stage', {
        token: admin, method: 'POST', body: { roundId, action: 'open', stageId: 'stage-1', ruleTeamId: group.teamId,
          stepIndex: group.stepIndex, expectedBallotResult: ['player'], expectedBallotOutcome }
      })
      assert.equal((await openStage('farewell')).status, 409)
      const stage = await openStage('danger')
      assert.equal(stage.status, 200, stage.json.error)
      assert.deepEqual(stage.json.data.stage.players.map(({ playerId, outcome }) => [playerId, outcome]), [['player', 'danger']])
      assert.equal((await updateOutcome('farewell')).status, 409)
    })
  }
})

test('vote tuning opens after the last rating and is used in each team settlement path', async t => {
  const { approvalProbability } = require('../src/services/showAudienceScoring')
  for (const path of ['legacy', 'settle-show', 'settle']) {
    await t.test(path, async t => {
      resetFixtures()
      const roundId = 'vote-tuning-round'
      const season = { id: 'season', currentRound: 1, totalRounds: 2, currentStage: 'preparation' }
      data.Season.push(season)
      data.Round.push({ id: roundId, seasonId: season.id, index: 1, teamCount: 1,
        teamRatingRules: { default: [{ combine: 'all', teamRating: 'C', conditions: [] }] } })
      data.User.find(user => user.id === 'player').attributes = { charm: 120, vocal: 100, dance: 100 }
      data.User.push({ id: 'member', name: '队员', role: 'player', attributes: { charm: 60, vocal: 70, dance: 70 } })
      data.RoundTeam.push({ id: 'a', name: '一团', index: 1, roundId })
      data.RoundTeamMember.push({ roundId, teamId: 'a', playerId: 'player' }, { roundId, teamId: 'a', playerId: 'member' })
      data.Song.push({ id: 'song', name: '团秀曲目', difficulty: 4, mainAttribute: 'vocal', risk: 10 })
      data.TeamSong.push({ roundId, teamId: 'a', songId: 'song' })

      const request = launch(t)
      const admin = await login(request, 'fixture-admin')
      const player = await login(request, 'fixture-player')
      const tuningPath = '/performance/vote-tuning'
      const formatPath = '/performance/show-format'
      const readTuning = (token = admin) => request(tuningPath + '?roundId=' + roundId, { token })
      const write = (route, body, method = 'POST') => request(route, { token: admin, method, body: { roundId, ...body } })
      const weights = { maxCharmShare: 80, boostPercent: 20 }
      const draft = { ...weights, charmDivisor: 160.5 }
      if (path !== 'legacy') {
        const shows = ['team_show', 'x_show', 'pk_show', 'pre_show', 'captain_show'].map(kind => ({
          kind, enabled: kind === 'team_show', includeScore: true, scoreSource: 'approval', winnerBonus: 0,
          tieAward: 'all', entries: []
        }))
        assert.equal((await write(formatPath, { revision: 0, shows }, 'PUT')).status, 200)
      }

      assert.equal((await readTuning()).json.data.reason, 'NOT_CURRENT_PERFORMANCE')
      assert.equal((await write('/season/set', { round: 1, stage: 'performance' })).status, 200)
      assert.equal((await readTuning(player)).status, 403)
      assert.equal((await write('/performance/roll-rating-admin', { playerId: 'player' })).status, 200)
      const waiting = (await readTuning()).json.data
      assert.equal(waiting.reason, 'MISSING_PLAYER_RATINGS')
      assert.match(waiting.message, /还有 1 位参演选手/)
      assert.equal(waiting.teams, undefined)
      assert.equal((await write(tuningPath, draft, 'PUT')).status, 409)
      assert.equal((await write('/performance/roll-rating-admin', { playerId: 'member' })).status, 200)
      const initial = (await readTuning()).json.data
      assert.deepEqual(initial.tuning, { maxCharmShare: 50, boostPercent: 0, charmDivisor: null })
      assert.equal((await write(tuningPath, { ...draft, boostPercent: 51 }, 'PUT')).status, 400)
      assert.equal((await write(tuningPath, { ...draft, charmDivisor: 0 }, 'PUT')).status, 400)
      assert.equal((await write(tuningPath, { ...draft, charmDivisor: '160.5' }, 'PUT')).status, 400)
      assert.equal((await write(tuningPath, draft, 'PUT')).status, 200)
      assert.equal((await write(tuningPath, weights, 'PUT')).json.data.tuning.charmDivisor, draft.charmDivisor)
      assert.equal((await write(tuningPath, { ...draft, charmDivisor: null }, 'PUT')).json.data.tuning.charmDivisor, null)
      assert.equal((await write(tuningPath, draft, 'PUT')).status, 200)
      const preview = (await readTuning()).json.data
      assert.deepEqual(preview.tuning, draft)
      const [team] = preview.teams
      const expected = approvalProbability(team, team.globalMaxCharmPerf, preview.totalAudience, draft)
      assert.ok(expected < approvalProbability(team, team.globalMaxCharmPerf, preview.totalAudience, weights))

      const result = path === 'legacy'
        ? await write('/performance/calculate', {})
        : await write(formatPath + '/' + path, { revision: 1, kind: 'team_show' })
      assert.equal(result.status, 200, result.json.error)
      if (path === 'legacy') {
        const [settled] = result.json.data.teamResults
        assert.equal(settled.audienceYesRate, expected)
        assert.equal(settled.charmDivisor, draft.charmDivisor)
      } else {
        const [settled] = (result.json.data.result?.shows ?? result.json.data.stageResults)[0].stages
        assert.equal(settled.voteProbability, expected)
        assert.equal(settled.approvalBreakdown.charmDivisor, draft.charmDivisor)
      }
      assert.equal((await readTuning()).json.data.reason, 'TEAM_SHOW_SETTLED')
      assert.equal((await write(tuningPath, draft, 'PUT')).status, 409)
    })
  }
})

test('a restarted multi-show round can save new team rating rules and uses them on its next settlement', async t => {
  resetFixtures()
  const roundId = 'round-19-fixture'
  data.Season.push({ id: 'season', currentRound: 19, totalRounds: 20, currentStage: 'preparation' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 19, teamCount: 1 })
  data.RoundTeam.push({ id: 'a', name: '一团', index: 1, roundId })
  data.RoundTeamMember.push({ roundId, teamId: 'a', playerId: 'player' })
  data.Song.push({ id: 'song', name: '团秀曲目', difficulty: 4, mainAttribute: 'vocal', risk: 10 })
  data.TeamSong.push({ roundId, teamId: 'a', songId: 'song' })

  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const player = await login(request, 'fixture-player')
  const formatPath = '/performance/show-format'
  const rulesPath = '/performance/team-rating-rules'
  const playerRulesPath = '/performance/player-team-rating-rules'
  const readPlayerRules = (id = roundId) => request(playerRulesPath + '?roundId=' + id, { token: player })
  const read = path => request(path + '?roundId=' + roundId, { token: admin })
  const write = (path, body, method = 'POST') => request(path, { token: admin, method, body: { roundId, ...body } })
  const rules = teamRating => ({ default: [{ combine: 'all', teamRating, conditions: [] }] })
  const shows = ['team_show', 'x_show', 'pk_show', 'pre_show', 'captain_show'].map(kind => ({
    kind, enabled: kind === 'team_show', includeScore: true, winnerBonus: 0,
    tieAward: 'all', scoreSource: 'manual',
    entries: kind === 'team_show' ? [{ id: 'a', teamId: 'a', playerIds: [], score: 100 }] : []
  }))

  assert.equal((await readPlayerRules()).json.data, null)
  data.Round.push({ id: 'future-round', seasonId: 'season', index: 20, teamRatingRules: rules('S') })
  assert.equal((await readPlayerRules('future-round')).json.data, null)
  assert.equal((await write('/performance/rating-mechanisms/apply', { roundIds: [roundId], mechanismId: null })).status, 200)
  const defaultRules = (await readPlayerRules()).json.data
  assert.equal(defaultRules.name, '系统默认')
  assert.ok(defaultRules.rules.default.length > 0)
  assert.equal(defaultRules.locked, false)
  assert.equal((await write(rulesPath, { rules: rules('A') }, 'PUT')).status, 200)
  assert.deepEqual((await readPlayerRules()).json.data, { name: '自定义规则', rules: rules('A'), locked: false })
  assert.equal((await write(formatPath, { revision: 0, shows }, 'PUT')).status, 200)
  assert.equal((await write('/season/set', { round: 19, stage: 'performance' })).status, 200)
  const original = await write(formatPath + '/settle-show', { revision: 1, kind: 'team_show' })
  assert.equal(original.status, 200, original.json.error)
  assert.equal(original.json.data.stageResults[0].stages[0].teamRating, 'A')
  assert.deepEqual((await readPlayerRules()).json.data, { name: '自定义规则', rules: rules('A'), locked: true })

  assert.equal((await write('/performance/restart', { revision: 2 })).status, 200)
  const reopened = await read(rulesPath)
  assert.equal(reopened.json.data.locked, false)
  assert.deepEqual(reopened.json.data.rules, rules('A'))
  assert.equal((await read(formatPath)).json.data.rulesLocked, true)
  delete data.RoundShowFormat[0].performanceStarted
  assert.equal((await read(formatPath)).json.data.rulesLocked, true)

  const mechanism = await write('/performance/rating-mechanisms', { name: '重开后的机制', rules: rules('D') })
  const applied = await write('/performance/rating-mechanisms/apply', {
    roundIds: [roundId], mechanismId: mechanism.json.data.id
  })
  assert.equal(applied.status, 200, applied.json.error)
  assert.equal((await read(rulesPath)).json.data.mechanism.name, '重开后的机制')
  assert.deepEqual((await readPlayerRules()).json.data, { name: '重开后的机制', rules: rules('D'), locked: false })
  assert.equal((await read(formatPath + '/preview')).json.data.result.shows[0].stages[0].teamRating, 'D')

  assert.equal((await write(rulesPath, { rules: rules('C') }, 'PUT')).status, 200)
  const recalculated = await write(formatPath + '/settle-show', { revision: 3, kind: 'team_show' })
  assert.equal(recalculated.status, 200, recalculated.json.error)
  assert.equal(recalculated.json.data.stageResults[0].stages[0].teamRating, 'C')
  assert.deepEqual(recalculated.json.data.stageResults[0].stages[0].members,
    original.json.data.stageResults[0].stages[0].members)
  const locked = await read(rulesPath)
  assert.equal(locked.json.data.locked, true)
  assert.deepEqual(locked.json.data.rules, rules('C'))
  assert.equal((await write(rulesPath, { rules: rules('B') }, 'PUT')).json.code, 'RULES_LOCKED')
})

test('one player ballot allocates team songs, grouped X shows and balanced PK seats with silent teams', async t => {
  resetFixtures()
  const roundId = 'ballot-round'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent', gameId: 'shengfeng2027' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 3, teamReleased: true, songReleased: true })
  data.User.push(
    { id: 'partner', name: '队员', role: 'player', loginCode: 'ballot-partner' },
    { id: 'bravo', name: 'B 队长', role: 'player', loginCode: 'ballot-bravo' },
    { id: 'charlie', name: 'C 队长', role: 'player' }
  )
  for (const [teamId, captainId] of [['a', 'player'], ['b', 'bravo'], ['c', 'charlie']]) {
    data.RoundTeam.push({ id: teamId, name: teamId.toUpperCase(), captainId, roundId })
    data.RoundTeamMember.push({ roundId, teamId, playerId: captainId })
  }
  data.RoundTeamMember.push({ roundId, teamId: 'a', playerId: 'partner' })
  for (const id of ['t1', 't2', 't3', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'p1', 'p2', 'p3', 'pre']) {
    data.Song.push({ id, name: id, difficulty: 4, mainAttribute: 'vocal' })
  }
  for (const songId of ['t1', 't2', 't3']) {
    data.RoundSong.push({ id: `round-${songId}`, roundId, songId, songType: 'team_show', assignedTeamId: null })
  }
  const slots = ids => ids.map(id => ({ id, songId: id, teamId: '', playerIds: [], group: '全场', allowGuests: false }))
  const points = { scoreSource: 'simulated', includeScore: true, tieAward: 'all', abstainRate: 0 }
  data.RoundShowFormat.push({ _id: roundId, roundId, revision: 1, shows: [
    { kind: 'pre_show', enabled: true, stageCount: 1, lineupStrategy: { type: 'shared' }, entries: slots(['pre']) },
    { kind: 'team_show', enabled: true, entries: [] },
    { kind: 'x_show', enabled: true, stageCount: 6, entries: slots(['x1', 'x2', 'x3', 'x4', 'x5', 'x6']),
      lineupStrategy: { type: 'team', stagesPerTeam: 2, playersPerStage: 1, selection: 'grouped' } },
    { kind: 'pk_show', enabled: true, stageCount: 3, entries: slots(['p1', 'p2', 'p3']),
      lineupStrategy: { type: 'balanced', playersPerStage: 2 } }
  ].map(show => ({ ...points, ...show })), stageResults: [] })
  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const member = await login(request, 'ballot-partner')
  const captain = await login(request, 'fixture-player')
  const bravo = await login(request, 'ballot-bravo')
  const path = '/performance/show-format/song-ballot'
  const get = token => request(path + '?roundId=' + roundId, { token })
  const post = (action, token, body) => request(path + '/' + action, { token, method: 'POST', body: { roundId, ...body } })
  const deadline = new Date(Date.now() + 60_000).toISOString()
  assert.equal((await post('open', admin, { kinds: ['pre_show'], deadline })).status, 400)
  const opened = await post('open', admin, { kinds: ['team_show', 'x_show', 'pk_show'], deadline })
  assert.equal(opened.status, 200, opened.json.error)
  const pools = opened.json.data.ballot.pools
  assert.deepEqual(pools.map(({ id, quota }) => [id, quota]), [['team_show-0', 1], ['x_show-1', 1], ['x_show-2', 1], ['pk_show-0', 2]])
  const choose = (poolId, ...stageIds) => ({ poolId, stageIds })
  const choices = [choose('team_show-0', 'round-t1'), choose('x_show-1', 'x1'), choose('x_show-2', 'x2'), choose('pk_show-0', 'p1', 'p2')]
  assert.equal((await post('submit', member, { choices: [choose('x_show-1', 'x2')] })).status, 400)
  const submitted = await post('submit', member, { choices })
  assert.equal(submitted.status, 200, submitted.json.error)
  assert.deepEqual(submitted.json.data.ballot.ownBallot, choices)
  const review = (await get(admin)).json.data.ballot
  assert.deepEqual(review.votes.map(vote => [vote.playerId, vote.teamId, vote.choices]), [['partner', 'a', choices]])
  assert.equal((await get(captain)).json.data.ballot.votes, undefined)
  assert.deepEqual((await get(captain)).json.data.ballot.progress, [{ teamId: 'a', name: 'A', total: 2, submitted: 1 }])
  assert.deepEqual((await get(captain)).json.data.ballot.ownBallot, [])
  assert.equal((await post('submit', member, { choices: [choose('pk_show-0', 'p3')] })).status, 409)
  assert.equal((await post('submit', bravo, { choices: [choose('pk_show-0', 'p1', 'p2')] })).status, 200)
  const revokeVote = { sessionId: review.sessionId, playerId: 'partner', submissionId: review.votes[0].submissionId }
  assert.equal((await post('revoke', captain, revokeVote)).status, 403)
  const revoked = await post('revoke', admin, revokeVote)
  assert.equal(revoked.status, 200, revoked.json.error)
  assert.deepEqual(revoked.json.data.ballot.votes.map(vote => vote.playerId), ['bravo'])
  const reopened = (await get(member)).json.data.ballot
  assert.deepEqual(reopened.ownBallot, [])
  assert.ok(reopened.voteRevokedAt)
  assert.equal(reopened.progress[0].submitted, 0)
  assert.equal((await post('submit', member, { choices })).status, 409)
  assert.equal((await post('submit', member, { choices, reopenToken: reopened.reopenToken })).status, 200)
  assert.equal((await post('revoke', admin, revokeVote)).status, 409)
  assert.equal((await request('/songs/claim', { method: 'POST', token: captain,
    body: { roundId, roundSongId: 'round-t2', teamId: 'a' } })).status, 409)
  assert.equal((await request('/admin/concurrent/publish', { method: 'POST', token: admin, body: { roundId } })).json.code,
    'SONG_BALLOT_ACTIVE')

  data.RoundSongBallot[0].deadline = new Date(Date.now() - 1)
  assert.equal((await post('submit', captain, { choices })).status, 409)
  const activeVote = data.RoundSongBallot[0].ballots.find(vote => vote.playerId === 'partner')
  assert.equal((await post('revoke', admin, { ...revokeVote, submissionId: activeVote.submissionId })).status, 409)
  const revealed = await get(admin)
  assert.equal(revealed.status, 200, revealed.json.error)
  assert.equal(revealed.json.data.ballot.status, 'settled', revealed.json.data.ballot.error)
  assert.equal(data.TeamSong.length, 3)
  assert.equal(data.TeamSong.find(row => row.teamId === 'a').songId, 't1')
  assert.equal(new Set(data.TeamSong.map(row => row.songId)).size, 3)
  assert.deepEqual(data.RoundShowFormat[0].shows[0].entries, slots(['pre']))
  const x = data.RoundShowFormat[0].shows.find(show => show.kind === 'x_show').entries
  const pk = data.RoundShowFormat[0].shows.find(show => show.kind === 'pk_show').entries
  assert.equal(x[0].teamId, 'a')
  assert.equal(x[1].teamId, 'a')
  for (const teamId of ['a', 'b', 'c']) {
    assert.equal(x.filter((entry, index) => entry.teamId === teamId && index % 2 === 0).length, 1)
    assert.equal(x.filter((entry, index) => entry.teamId === teamId && index % 2 === 1).length, 1)
    assert.equal(pk.filter(entry => entry.selectedTeamIds.includes(teamId)).length, 2)
  }
  assert.ok(pk.every(entry => entry.selectedTeamIds.length === 2 && new Set(entry.selectedTeamIds).size === 2 && !entry.teamId))
  assert.ok(revealed.json.data.ballot.results.filter(row => row.teamId === 'c').every(row => row.rank === null))
  assert.deepEqual((await get(admin)).json.data.ballot.results, revealed.json.data.ballot.results)
  assert.equal(data.TeamSong.length, 3)
  const cast = await request('/performance/show-format/lineup', { method: 'PUT', token: captain,
    body: { roundId, revision: 2, kind: 'x_show', mode: 'cast', entry: { id: 'x1', playerIds: ['partner'] } } })
  assert.equal(cast.status, 200, cast.json.error)

  assert.equal((await post('withdraw-assignments', captain, {})).status, 403)
  assert.equal((await post('withdraw-assignments', admin, {})).status, 409)
  assert.equal(data.TeamSong.length, 3)
  assert.equal(data.RoundSongBallot[0].status, 'settled')

  const cleared = await request('/performance/show-format/lineup', { method: 'PUT', token: captain,
    body: { roundId, revision: cast.json.data.revision, kind: 'x_show', mode: 'cast', entry: { id: 'x1', playerIds: [] } } })
  assert.equal(cleared.status, 200, cleared.json.error)

  const format = data.RoundShowFormat[0]
  const showsBeforeWithdrawal = structuredClone(format.shows)
  format.stageResults = [{ kind: 'pk_show' }]
  assert.equal((await post('withdraw-assignments', admin, {})).status, 409)
  assert.equal(data.TeamSong.length, 3)
  format.stageResults = []

  const withdrawn = await post('withdraw-assignments', admin, {})
  assert.equal(withdrawn.status, 200, withdrawn.json.error)
  assert.equal(withdrawn.json.data.withdrawn, true)
  assert.equal(data.TeamSong.length, 0)
  assert.equal(data.RoundSong.length, 3)
  assert.ok(data.RoundSong.every(song => song.assignedTeamId === null))
  assert.equal(data.RoundTeamMember.length, 4)
  assert.equal(format.revision, cleared.json.data.revision + 1)
  assert.deepEqual(format.shows.find(show => show.kind === 'x_show').entries,
    showsBeforeWithdrawal.find(show => show.kind === 'x_show').entries.map(entry => ({ ...entry, teamId: '' })))
  assert.ok(format.shows.find(show => show.kind === 'pk_show').entries.every(entry => !entry.selectedTeamIds.length))
  assert.deepEqual(format.shows[0], showsBeforeWithdrawal[0])
  assert.equal((await get(captain)).json.data.ballot, null)
  assert.equal((await post('withdraw-assignments', admin, {})).json.data.withdrawn, false)
  assert.equal((await post('open', admin, { kinds: ['team_show', 'x_show', 'pk_show'], deadline })).status, 200)
})

test('withdrawing direct song assignments clears legacy round aliases and keeps other rounds intact', async t => {
  resetFixtures()
  const roundId = 'manual-song-round'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'song_select' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, groupingMode: 'free' },
    { id: 'next-round', seasonId: 'season', index: 2 })
  data.RoundSong.push(
    { id: 'first', roundId, songId: 'song-one', assignedTeamId: 'a', released: true },
    { id: 'second', roundId: 'round_1', songId: 'song-two', assignedTeamId: 'b', released: false },
    { id: 'untouched', roundId: 'round-2', songId: 'song-one', assignedTeamId: 'c', released: true }
  )
  data.TeamSong.push(
    { id: 'legacy', roundId: 'round-1', songId: 'song-one', teamId: 'a' },
    { id: 'manual', roundId, songId: 'song-three', teamId: 'd' },
    { id: 'other-round', roundId: 'round-2', songId: 'song-one', teamId: 'c' }
  )
  const request = launch(t)
  const token = await login(request, 'fixture-admin')
  const withdraw = () => request('/performance/show-format/song-ballot/withdraw-assignments', {
    token, method: 'POST', body: { roundId: 'round_1' }
  })
  data.PerformanceValue.push({ roundId: 'round-1', playerId: 'player', rating: 'B' })
  assert.equal((await withdraw()).status, 409)
  assert.equal(data.TeamSong.length, 3)
  data.PerformanceValue.length = 0
  const response = await withdraw()
  assert.equal(response.status, 200, response.json.error)
  assert.equal(response.json.data.withdrawn, true)
  assert.deepEqual(data.TeamSong.map(row => row.id), ['other-round'])
  assert.deepEqual(data.RoundSong.map(row => [row.id, row.assignedTeamId, row.released]),
    [['first', null, true], ['second', null, false], ['untouched', 'c', true]])
})

test('ungrouped X shows allocate two distinct stages per team even when nobody submits', async t => {
  resetFixtures()
  const roundId = 'single-pool-round'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'song_select' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 2 })
  data.User.push({ id: 'other', name: '另一选手', role: 'player' })
  data.RoundTeam.push({ id: 'a', name: 'A', roundId }, { id: 'b', name: 'B', roundId })
  data.RoundTeamMember.push({ roundId, teamId: 'a', playerId: 'player' }, { roundId, teamId: 'b', playerId: 'other' })
  const entries = Array.from({ length: 5 }, (_, index) => {
    const id = 'x' + (index + 1)
    data.Song.push({ id, name: id })
    return { id, songId: id, playerIds: [] }
  })
  data.RoundShowFormat.push({ _id: roundId, roundId, revision: 1, shows: [{ kind: 'x_show', enabled: true,
    stageCount: 5, lineupStrategy: { type: 'team', stagesPerTeam: 2, playersPerStage: 1, selection: 'open' }, entries }] })
  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const path = '/performance/show-format/song-ballot'
  const open = () => request(path + '/open', { token: admin, method: 'POST',
    body: { roundId, kinds: ['x_show'], deadline: new Date(Date.now() + 60_000).toISOString() } })
  const opened = await open()
  assert.equal(opened.status, 200, opened.json.error)
  assert.deepEqual(opened.json.data.ballot.pools.map(pool => [pool.id, pool.quota]), [['x_show-0', 2]])
  assert.equal((await open()).status, 409)
  assert.equal((await request(path + '/cancel', { token: admin, method: 'POST', body: { roundId } })).status, 200)
  assert.equal((await open()).status, 200)
  data.RoundSongBallot[0].deadline = new Date(Date.now() - 1)
  const { scheduleSongBallots } = require('../src/services/songBallot')
  const { loadContext } = require('../src/routes/performanceFormat')
  const server = new (require('node:events').EventEmitter)()
  t.after(() => server.emit('close'))
  scheduleSongBallots(server, loadContext)
  await new Promise(resolve => setImmediate(resolve))
  const ballot = data.RoundSongBallot[0]
  assert.equal(ballot.status, 'settled', ballot.error)
  assert.equal(ballot.results.length, 4)
  assert.equal(new Set(ballot.results.map(row => row.stageId)).size, 4)
  assert.ok(ballot.results.every(row => row.rank === null))
  for (const teamId of ['a', 'b']) assert.equal(ballot.results.filter(row => row.teamId === teamId).length, 2)
  assert.equal(data.RoundShowFormat[0].shows[0].entries.filter(entry => !entry.teamId).length, 1)
})

test('team dice set a private shared budget and tied bids keep their first submission priority', async t => {
  resetFixtures()
  const roundId = 'team-strategy'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 2, songReleased: false })
  data.User.push(
    { id: 'member', name: '同队队员', role: 'player', loginCode: 'strategy-member' },
    { id: 'opponent', name: '另队队员', role: 'player', loginCode: 'strategy-opponent' },
    { id: 'outsider', name: '未入队', role: 'player', loginCode: 'strategy-outsider' }
  )
  data.RoundTeam.push({ id: 'a', name: 'A 团', captainId: 'player', roundId }, { id: 'b', name: 'B 团', captainId: 'opponent', roundId })
  data.RoundTeamMember.push({ roundId, teamId: 'a', playerId: 'player' }, { roundId, teamId: 'a', playerId: 'member' },
    { roundId, teamId: 'b', playerId: 'opponent' })
  for (const id of ['a-song', 'b-song', 'x1', 'x2']) data.Song.push({ id, name: id, artist: '演唱者', style: '摇滚',
    difficulty: 5, mainAttribute: 'dance', baseVocal: 38, baseDance: 52, risk: 9, description: '编舞要求' })
  for (const songId of ['a-song', 'b-song']) data.RoundSong.push({ id: songId, roundId, songId, assignedTeamId: null })
  const preset = { enabled: true, scoreSource: 'simulated', includeScore: true, tieAward: 'all', abstainRate: 0 }
  data.RoundShowFormat.push({ _id: roundId, roundId, revision: 1, stageResults: [], shows: [
    { ...preset, kind: 'pre_show', enabled: false, entries: [] }, { ...preset, kind: 'team_show', entries: [] },
    { ...preset, kind: 'pk_show', enabled: false, entries: [] },
    { ...preset, kind: 'x_show', stageCount: 2, lineupStrategy: { type: 'team', stagesPerTeam: 1, playersPerStage: 1, selection: 'open' },
      entries: ['x1', 'x2'].map(id => ({ id, songId: id, playerIds: [] })) }
  ] })
  const request = launch(t)
  const [admin, captain, member, opponent, outsider] = await Promise.all(['fixture-admin', 'fixture-player', 'strategy-member',
    'strategy-opponent', 'strategy-outsider'].map(code => login(request, code)))
  const calendar = '/performance/show-format/song-ballot'
  const post = (action, token, body) => request(calendar + '/' + action, { token, method: 'POST', body: { roundId, ...body } })
  const read = token => request(calendar + '?roundId=' + roundId, { token })
  const lineup = '/performance/show-format/lineup'
  const preview = async () => (await request(calendar + '?roundId=' + roundId + '&preview=1', { token: member })).json.data.previewPools
  assert.deepEqual(await preview(), [])
  data.RoundSong[0].released = true
  assert.deepEqual((await preview()).flatMap(pool => pool.stages.map(stage => stage.songId)), ['a-song'])
  data.Round[0].songReleased = true
  const extraPool = (await preview()).find(pool => pool.kind === 'x_show')
  assert.deepEqual(extraPool.stages.map(stage => [stage.songId, stage.difficulty, stage.baseVocal, stage.baseDance, stage.risk]),
    [['x1', 5, 38, 52, 9], ['x2', 5, 38, 52, 9]])
  data.Round[0].songReleased = false
  const changeLineup = (token, revision, mode, stage, playerIds, workspace) => request(lineup, { token, method: 'PUT',
    body: { roundId, revision, workspace, kind: 'x_show', mode, entry: { id: stage, playerIds } } })
  assert.equal((await changeLineup(captain, 1, 'selection', 'x1', [])).status, 409)
  assert.equal((await request('/songs/claim', { token: captain, method: 'POST', body: { roundId, roundSongId: 'a-song', teamId: 'a' } })).status, 409)
  const deadline = new Date(Date.now() + 60_000).toISOString()
  assert.equal((await post('open', admin, { mode: 'bidding', diceCount: 0, kinds: ['team_show', 'x_show'], deadline })).status, 400)
  const opened = await post('open', admin, { mode: 'bidding', diceCount: 14, kinds: ['team_show', 'x_show'], deadline })
  assert.equal(opened.status, 200, opened.json.error)
  const { sessionId } = opened.json.data.ballot
  assert.equal(opened.json.data.ballot.diceCount, 14)
  assert.ok(opened.json.data.ballot.diceRolls.every(roll => !roll.faces))
  const storedStage = data.RoundSongBallot[0].pools.find(pool => pool.kind === 'x_show').stages[0]
  delete storedStage.baseVocal
  delete storedStage.description
  const beforeRolling = (await read(member)).json.data.ballot
  assert.equal(beforeRolling.dice.faces, undefined)
  const candidate = beforeRolling.pools.find(pool => pool.kind === 'x_show').stages[0]
  assert.equal(candidate.baseVocal, 38)
  assert.equal(candidate.description, '编舞要求')
  const bid = (poolId, stageId, points) => ({ poolId, stageId, points })
  const plainBids = bids => bids.map(({ poolId, stageId, points }) => ({ poolId, stageId, points }))
  const plan = (token, revision, bids) => post('team-plan', token, { sessionId, revision, bids })
  assert.equal((await plan(outsider, 0, [])).status, 403)
  assert.equal((await plan(member, 0, [])).status, 409)
  const roll = token => post('roll', token, { sessionId })
  assert.equal((await roll(outsider)).status, 403)
  const rolled = await roll(member)
  assert.equal(rolled.status, 200, rolled.json.error)
  const { dice, budget } = rolled.json.data.ballot
  assert.equal(dice.faces.length, 14)
  assert.ok(dice.faces.every(face => Number.isInteger(face) && face >= 1 && face <= 6))
  assert.equal(budget, dice.faces.reduce((sum, face) => sum + face, 0))
  assert.deepEqual((await roll(captain)).json.data.ballot.dice, dice)
  assert.equal((await read(opponent)).json.data.ballot.budget, undefined)
  assert.equal((await plan(member, 0, [bid('team_show-0', 'a-song', budget), bid('x_show-0', 'x1', 1)])).status, 400)
  const opponentRoll = await roll(opponent)
  assert.equal(opponentRoll.status, 200, opponentRoll.json.error)
  const finalB = [bid('team_show-0', 'a-song', 5), bid('x_show-0', 'x1', 8)]
  assert.equal((await plan(opponent, 0, finalB)).status, 200)
  const original = [bid('team_show-0', 'a-song', 5), bid('x_show-0', 'x1', 6)]
  const saved = await plan(captain, 0, original)
  assert.equal(saved.status, 200, saved.json.error)
  const firstBids = (await read(member)).json.data.ballot.ownPlan.bids
  assert.deepEqual(plainBids(firstBids), original)
  assert.equal((await read(opponent)).json.data.ballot.ownPlan.teamId, 'b')
  assert.equal((await read(opponent)).json.data.ballot.teamPlans, undefined)
  assert.equal((await post('close', member)).status, 403)
  assert.equal((await plan(member, 0, [])).status, 409)
  const revokePlan = { sessionId, teamId: 'b', revision: 1 }
  assert.equal((await post('revoke', member, revokePlan)).status, 403)
  assert.equal((await post('revoke', admin, revokePlan)).status, 200)
  const reopened = (await read(opponent)).json.data.ballot
  assert.deepEqual(reopened.dice, opponentRoll.json.data.ballot.dice)
  assert.deepEqual(reopened.ownPlan.bids, [])
  assert.ok(reopened.ownPlan.revokedAt)
  assert.equal(reopened.ownPlan.revision, 2)
  assert.equal((await plan(opponent, 1, finalB)).status, 409)
  assert.equal((await plan(opponent, 2, finalB)).status, 200)
  assert.equal((await post('revoke', admin, revokePlan)).status, 409)
  const finalA = [bid('team_show-0', 'a-song', 5), bid('x_show-0', 'x1', 7)]
  assert.equal((await plan(member, 1, finalA)).status, 200)
  const savedA = (await read(admin)).json.data.ballot.teamPlans.find(item => item.teamId === 'a').bids
  assert.deepEqual(plainBids(savedA), finalA)
  assert.equal(savedA[0].submittedOrder, firstBids[0].submittedOrder)
  assert.ok(savedA[1].submittedOrder > firstBids[1].submittedOrder)
  const closed = await post('close', admin)
  assert.equal(closed.status, 200, closed.json.error)
  assert.equal(closed.json.data.ballot.status, 'settled', closed.json.data.ballot.error)
  assert.ok(Date.parse(closed.json.data.ballot.closedEarlyAt) < Date.parse(deadline))
  const winners = closed.json.data.ballot.results
  assert.equal(winners.find(item => item.stageId === 'x1').teamId, 'b')
  assert.equal(winners.find(item => item.stageId === 'a-song').teamId, 'a')
  assert.equal(winners.find(item => item.stageId === 'x1').points, 8)
  assert.equal((await plan(member, 2, [])).status, 409)
  assert.equal((await post('revoke', admin, { sessionId, teamId: 'b', revision: 3 })).status, 409)
  assert.equal((await post('close', admin)).json.data.ballot.results.length, 4)

  const room = await request(lineup + '?roundId=' + roundId + '&workspace=team', { token: member })
  assert.equal(room.status, 200, room.json.error)
  assert.deepEqual(room.json.data.shows[0].entries.map(stage => stage.id), ['x2'])
  assert.equal((await changeLineup(member, 2, 'cast', 'x1', ['member'], 'team')).status, 403)
  assert.equal((await changeLineup(member, 2, 'cast', 'x2', ['opponent'], 'team')).status, 403)
  const cast = await changeLineup(member, 2, 'cast', 'x2', ['player'], 'team')
  assert.equal(cast.status, 200, cast.json.error)
  assert.equal((await changeLineup(captain, 2, 'cast', 'x2', ['member'], 'team')).status, 409)
  assert.equal((await changeLineup(captain, 3, 'cast', 'x2', ['member'], 'team')).status, 200)
})

test('captains can race for released claim-mode seats without breaking X groups or PK quotas', async t => {
  resetFixtures()
  const roundId = 'captain-claim-round'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 3 })
  data.User.push({ id: 'b', role: 'player', name: '乙', loginCode: 'claim-b' }, { id: 'c', role: 'player', name: '丙' },
    { id: 'member', role: 'player', name: '队员', loginCode: 'claim-member' })
  for (const [teamId, captainId] of [['a', 'player'], ['b', 'b'], ['c', 'c']]) {
    data.RoundTeam.push({ id: teamId, name: teamId, captainId, roundId })
    data.RoundTeamMember.push({ roundId, teamId, playerId: captainId })
  }
  data.RoundTeamMember.push({ roundId, teamId: 'a', playerId: 'member' })
  const slots = ids => ids.map(id => {
    data.Song.push({ id, name: id })
    return { id, songId: id, teamId: '', playerIds: [] }
  })
  data.RoundSong.push(...slots(['t1', 't2', 't3']).map(stage => ({ ...stage, roundId, assignedTeamId: null })))
  data.RoundShowFormat.push({ _id: roundId, roundId, revision: 1, stageResults: [], shows: [
    { kind: 'team_show', enabled: true, entries: [] },
    { kind: 'x_show', enabled: true, stageCount: 6, entries: slots(['x1', 'x2', 'x3', 'x4', 'x5', 'x6']),
      lineupStrategy: { type: 'team', stagesPerTeam: 2, playersPerStage: 1, selection: 'grouped' } },
    { kind: 'pk_show', enabled: true, stageCount: 3, entries: slots(['p1', 'p2', 'p3']),
      lineupStrategy: { type: 'balanced', playersPerStage: 2 } }
  ] })
  const request = launch(t)
  const [admin, captainA, captainB, member] = await Promise.all(['fixture-admin', 'fixture-player', 'claim-b', 'claim-member'].map(code => login(request, code)))
  const path = '/performance/show-format/song-ballot'
  const post = (action, token, body) => request(path + '/' + action, { token, method: 'POST', body: { roundId, ...body } })
  const get = token => request(path + '?roundId=' + roundId, { token })
  const opened = await post('open', admin, { mode: 'claim', kinds: ['team_show', 'x_show', 'pk_show'], deadline: new Date(Date.now() + 60_000).toISOString() })
  assert.equal(opened.status, 200, opened.json.error)
  const { sessionId } = opened.json.data.ballot
  const pick = (token, poolId, stageId) => post('claim', token, { sessionId, poolId, stageId })
  assert.equal((await get(captainA)).json.data.ballot.canClaim, true)
  assert.equal((await get(member)).json.data.ballot.canClaim, false)
  assert.equal((await pick(member, 'team_show-0', 't1')).status, 403)
  const picks = await Promise.all([pick(captainA, 'team_show-0', 't1'), pick(captainB, 'team_show-0', 't1')])
  assert.deepEqual(picks.map(pick => pick.status).sort(), [200, 409])
  const winner = picks.findIndex(pick => pick.status === 200)
  assert.equal((await pick([captainA, captainB][winner], 'team_show-0', 't2')).status, 409)
  assert.equal((await pick(captainA, 'x_show-1', 'x1')).status, 200)
  assert.equal((await pick(captainA, 'x_show-1', 'x3')).status, 409)
  const release = await pick(captainA, 'x_show-2', 'x2')
  assert.equal(release.status, 200, release.json.error)
  const claimId = release.json.data.ballot.claims.find(claim => claim.stageId === 'x2').id
  assert.equal((await post('revoke', admin, { sessionId, claimId })).status, 200)
  assert.equal((await pick(captainB, 'x_show-2', 'x2')).status, 200)
  const assignedPK = await request('/performance/show-format/lineup', { token: admin, method: 'PUT',
    body: { roundId, revision: 1, kind: 'pk_show', mode: 'selection', entry: { id: 'p3', teamId: 'c' } } })
  assert.equal(assignedPK.status, 200, assignedPK.json.error)
  assert.ok((await get(captainB)).json.data.ballot.claims.some(claim => claim.stageId === 'p3' && claim.teamId === 'c' && claim.assigned))
  for (const [captain, stage] of [[captainA, 'p1'], [captainA, 'p2'], [captainB, 'p1']]) {
    assert.equal((await pick(captain, 'pk_show-0', stage)).status, 200)
  }
  assert.match((await pick(captainB, 'pk_show-0', 'p2')).json.error, /均分/)
  assert.equal((await pick(captainB, 'pk_show-0', 'p3')).status, 200)
  const closed = await post('close', admin)
  assert.equal(closed.status, 200, closed.json.error)
  const ballot = closed.json.data.ballot
  assert.equal(ballot.status, 'settled', ballot.error)
  assert.equal(ballot.results.find(result => result.stageId === 't1').teamId, ['a', 'b'][winner])
  assert.equal(ballot.results.find(result => result.stageId === 'x2').teamId, 'b')
  assert.ok(ballot.results.some(result => result.poolId === 'pk_show-0' && result.stageId === 'p3' && result.teamId === 'c' && result.assigned))
  assert.equal(ballot.results.filter(result => result.claimed).length, 7)
  assert.equal(ballot.results.filter(result => result.poolId === 'pk_show-0' && result.teamId === 'c').length, 2)
  assert.equal(data.TeamSong.length, 3)
  assert.equal((await pick(captainA, 'x_show-2', 'x4')).status, 409)
})

test('challenge song drafts rank representatives and enforce per-turn captain and delegate access', async t => {
  resetFixtures()
  const { randomUUID } = require('node:crypto')
  const roundId = 'song-draft-round'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 3 })
  for (const id of ['b', 'c', 'delegate', 'teammate', 'c-member']) data.User.push({ id, name: id, role: 'player', loginCode: id })
  for (const [teamId, captainId] of [['a', 'player'], ['b', 'b'], ['c', 'c']]) {
    data.RoundTeam.push({ id: teamId, name: teamId, captainId, roundId })
    data.RoundTeamMember.push({ roundId, teamId, playerId: captainId })
  }
  data.RoundTeamMember.push(
    { roundId, teamId: 'a', playerId: 'delegate' },
    { roundId, teamId: 'a', playerId: 'teammate' },
    { roundId, teamId: 'c', playerId: 'c-member' },
  )
  const slots = ['t1', 't2', 't3', 'x1', 'x2', 'x3'].map(id => {
    data.Song.push({ id, name: id })
    return { id, songId: id, teamId: '', playerIds: [] }
  })
  data.RoundSong.push(...slots.slice(0, 3).map(stage => ({ ...stage, roundId, assignedTeamId: null })))
  data.RoundShowFormat.push({ _id: roundId, roundId, revision: 1, shows: [
    { kind: 'team_show', enabled: true, entries: [] },
    { kind: 'x_show', enabled: true, stageCount: 3, entries: slots.slice(3),
      lineupStrategy: { type: 'team', stagesPerTeam: 1, playersPerStage: 1, selection: 'open' } }
  ] })
  const request = launch(t)
  const [admin, captain, delegate, b, teammate, cMember] = await Promise.all(
    ['fixture-admin', 'fixture-player', 'delegate', 'b', 'teammate', 'c-member'].map(code => login(request, code))
  )
  const path = '/performance/show-format/song-ballot'
  const post = (action, token, body) => request(path + '/' + action, { token, method: 'POST', body: { roundId, ...body } })
  const get = async token => (await request(path + '?roundId=' + roundId, { token })).json.data.ballot
  const setup = { kinds: ['team_show', 'x_show'], deadline: new Date(Date.now() + 120_000).toISOString() }

  const draw = await post('open', admin, { ...setup, mode: 'draw', turnMinutes: 1 })
  assert.equal(draw.status, 200, draw.json.error)
  assert.equal((await get(delegate)).draft.order, undefined)
  const revealed = await post('close', admin)
  assert.equal(revealed.status, 200, revealed.json.error)
  assert.deepEqual(revealed.json.data.ballot.draft.order.map(team => team.teamId).sort(), ['a', 'b', 'c'])
  assert.ok(revealed.json.data.ballot.draft.order.every(team => team.value === null))
  const drawDraft = revealed.json.data.ballot
  assert.equal((await post('draft-advance', admin, { sessionId: drawDraft.sessionId, turnIndex: 0, expectedPickId: null })).status, 409)
  data.RoundSongBallot[0].deadline = new Date(Date.now() - 10)
  const timedDraw = (await get(delegate)).draft
  assert.equal(timedDraw.turn.index, 1)
  assert.equal(timedDraw.picks[0].automatic, true)
  assert.equal(timedDraw.turnMinutes, 1)
  assert.equal((await post('cancel', admin)).status, 200)

  const scheduled = await post('open', admin, { ...setup, mode: 'challenge', game: 'reflex' })
  assert.equal(scheduled.status, 200, scheduled.json.error)
  data.RoundSongBallot[0].deadline = new Date(Date.now() - 60 * 60_000)
  const { scheduleSongBallots } = require('../src/services/songBallot')
  const { loadContext } = require('../src/routes/performanceFormat')
  const server = new (require('node:events').EventEmitter)()
  t.after(() => server.emit('close'))
  scheduleSongBallots(server, loadContext)
  await new Promise(resolve => setImmediate(resolve))
  server.emit('close')
  assert.equal(data.RoundSongBallot[0].draft.order.length, 3)
  const afterDeadline = (await get(admin)).draft
  assert.equal(afterDeadline.turn.index, 0)
  assert.equal(afterDeadline.canAdvance, true)
  assert.deepEqual(afterDeadline.picks, [])
  assert.equal(afterDeadline.turnMinutes, undefined)
  assert.equal((await post('cancel', admin)).status, 200)

  const opened = await post('open', admin, { ...setup, mode: 'challenge', game: 'reflex' })
  assert.equal(opened.status, 200, opened.json.error)
  const { sessionId } = opened.json.data.ballot
  const setPicker = (turnIndex, playerId, allowed, token = admin) =>
    post('draft-pick-access', token, { sessionId, turnIndex, playerId, allowed })
  assert.equal((await setPicker(0, 'delegate', true)).status, 409)
  const attempt = { sessionId, attemptId: randomUUID() }
  const attemptB = { sessionId, attemptId: randomUUID() }
  const assign = (playerId, expectedAttemptId = null, actor = admin) =>
    post('draft-representative', actor, { sessionId, teamId: 'a', playerId, expectedAttemptId })
  assert.equal((await assign('delegate', null, delegate)).status, 403)
  assert.equal((await assign('b')).status, 400)
  const selected = await assign('delegate')
  assert.equal(selected.status, 200, selected.json.error)
  const adminTeam = selected.json.data.ballot.draft.teams.find(team => team.teamId === 'a')
  assert.deepEqual(adminTeam.members.map(player => player.playerId).sort(), ['delegate', 'player', 'teammate'])
  assert.equal(adminTeam.representative.playerId, 'delegate')
  const restricted = (await get(captain)).draft
  assert.equal(restricted.canStart, false)
  assert.equal(restricted.ownRepresentative.playerId, 'delegate')
  assert.equal(restricted.teams.find(team => team.teamId === 'a').members, undefined)
  assert.equal((await get(b)).draft.ownRepresentative, undefined)
  assert.equal((await assign(null)).status, 200)
  assert.equal((await get(captain)).draft.canStart, true)
  assert.equal((await assign('delegate')).status, 200)
  assert.equal((await post('draft-start', captain, { sessionId, attemptId: randomUUID() })).status, 403)
  assert.equal((await post('draft-score', delegate, { ...attempt, value: 245 })).status, 409)
  const started = await post('draft-start', delegate, attempt)
  assert.equal(started.status, 200, started.json.error)
  assert.equal(started.json.data.ballot.draft.canStart, false)
  assert.equal(started.json.data.ballot.draft.resumeAttemptId, attempt.attemptId)
  const reloaded = (await get(delegate)).draft
  assert.equal(reloaded.resumeAttemptId, attempt.attemptId)
  const teammateView = (await get(captain)).draft
  assert.equal(teammateView.ownAttempt.playerName, 'delegate')
  assert.equal(teammateView.resumeAttemptId, undefined)
  assert.equal(teammateView.ownAttempt.id, undefined)
  assert.equal((await get(admin)).draft.resumeAttemptId, undefined)
  assert.equal((await post('draft-start', delegate, { sessionId, attemptId: reloaded.resumeAttemptId })).status, 200)
  assert.equal((await assign('player')).status, 409)
  assert.equal((await assign('player', attempt.attemptId)).status, 200)
  assert.equal((await get(delegate)).draft.resumeAttemptId, undefined)
  assert.equal((await post('draft-score', delegate, { ...attempt, value: 245 })).status, 403)
  const replacement = { sessionId, attemptId: randomUUID() }
  assert.equal((await post('draft-start', captain, replacement)).status, 200)
  assert.equal((await post('draft-start', b, attemptB)).status, 200)
  const record = data.RoundSongBallot[0]
  record.draft.attempts.forEach(item => { item.startedAt -= 3000 })
  assert.equal((await post('draft-score', captain, { ...attempt, value: 130 })).status, 409)
  for (const [token, details, value] of [[captain, replacement, 245], [b, attemptB, 382]]) {
    assert.equal((await post('draft-score', token, { ...details, value })).status, 200)
  }
  assert.equal((await post('draft-score', captain, { ...replacement, value: 180 })).json.data.ballot.draft.ownAttempt.value, 245)
  assert.equal((await get(captain)).draft.resumeAttemptId, undefined)
  assert.equal((await assign('delegate', replacement.attemptId)).status, 409)
  assert.equal((await get(b)).draft.attempts, undefined)
  const early = await post('close', admin)
  assert.equal(early.status, 200, early.json.error)
  assert.ok(early.json.data.ballot.closedEarlyAt)
  assert.equal(early.json.data.ballot.deadline, setup.deadline)
  assert.equal((await post('close', admin)).status, 409)

  const first = await get(delegate)
  assert.deepEqual(first.draft.order.map(team => [team.teamId, team.value]), [['a', 245], ['b', 382], ['c', null]])
  assert.equal((await assign('delegate', replacement.attemptId)).status, 409)
  assert.deepEqual([first.draft.turn, ...first.draft.nextTurns].map(turn => turn.teamId), ['a', 'b', 'c', 'c', 'b', 'a'])
  assert.equal(first.draft.canPick, false)
  assert.deepEqual(first.draft.available, [])
  assert.equal(first.draft.pickAccess, undefined)
  assert.equal((await get(captain)).draft.canPick, true)
  const access = (await get(admin)).draft.pickAccess
  assert.equal(access.captain.playerId, 'player')
  assert.deepEqual(access.members.map(member => [member.playerId, member.allowed]).sort(), [['delegate', false], ['teammate', false]])
  const pick = (token, turnIndex, poolId, stageId) => post('draft-pick', token, { sessionId, turnIndex, poolId, stageId })
  const advance = (turnIndex, expectedPickId = null, token = admin) =>
    post('draft-advance', token, { sessionId, turnIndex, expectedPickId })
  assert.equal((await pick(b, 0, 'team_show-0', 't1')).status, 409)
  assert.equal((await pick(delegate, 0, 'team_show-0', 't1')).status, 403)
  assert.equal((await setPicker(0, 'delegate', true, captain)).status, 403)
  assert.equal((await setPicker(0, 'b', true)).status, 400)
  assert.equal((await setPicker(0, 'player', false)).status, 400)
  assert.equal((await setPicker(0, 'delegate', true)).status, 200)
  assert.equal((await setPicker(0, 'teammate', true)).status, 200)
  assert.equal((await get(delegate)).draft.canPick, true)
  assert.equal((await get(teammate)).draft.canPick, true)
  assert.equal((await get(captain)).draft.canPick, true)
  assert.equal((await setPicker(0, 'teammate', false)).status, 200)
  assert.equal((await get(teammate)).draft.canPick, false)
  assert.equal((await pick(teammate, 0, 'team_show-0', 't1')).status, 403)
  assert.equal((await advance(0, null, delegate)).status, 403)
  const memberPick = await pick(delegate, 0, 'team_show-0', 't1')
  assert.equal(memberPick.status, 200, memberPick.json.error)
  const pending = memberPick.json.data.ballot.draft.pendingPick
  assert.equal(pending.teamId, 'a')
  assert.equal(memberPick.json.data.ballot.draft.turn.index, 0)
  assert.equal((await setPicker(0, 'delegate', false)).status, 409)
  assert.equal((await advance(0)).status, 409)
  assert.equal((await pick(admin, 0, 'team_show-0', 't2')).status, 409)

  // An old in-progress challenge may still have per-turn timer fields in storage.
  delete record.closedEarlyAt
  record.draft.turnMinutes = 5
  record.deadline = new Date(Date.now() - 60 * 60_000)
  const afterTimeout = (await get(admin)).draft
  assert.equal(afterTimeout.turn.index, 0)
  assert.equal(afterTimeout.pendingPick.id, pending.id)
  assert.equal(afterTimeout.picks.length, 0)
  assert.equal(afterTimeout.turnMinutes, undefined)
  assert.equal((await advance(0, pending.id)).status, 200)
  assert.equal((await advance(0, pending.id)).status, 409)
  assert.equal((await setPicker(0, 'delegate', true)).status, 409)
  assert.equal((await get(b)).draft.canPick, true)
  assert.equal((await pick(admin, 1, 'team_show-0', 't1')).status, 409)

  const adminPick = await pick(admin, 1, 'team_show-0', 't2')
  assert.equal(adminPick.status, 200, adminPick.json.error)
  const proxyChoice = adminPick.json.data.ballot.draft.pendingPick
  assert.equal(proxyChoice.teamId, 'b')
  assert.equal(proxyChoice.selectedByAdmin, true)
  assert.equal((await advance(1, proxyChoice.id)).status, 200)
  assert.equal((await setPicker(2, 'c-member', true)).status, 200)
  assert.equal((await get(cMember)).draft.canPick, true)
  assert.equal((await advance(2)).status, 200)
  const nextSeat = (await get(cMember)).draft
  assert.equal(nextSeat.turn.teamId, 'c')
  assert.equal(nextSeat.canPick, false)
  assert.equal((await advance(3)).status, 200)
  const afterOffline = (await get(b)).draft
  assert.equal(afterOffline.turn.teamId, 'b')
  assert.ok(afterOffline.picks.filter(pick => pick.teamId === 'c').every(pick => pick.automatic && pick.selectedByAdmin))
  assert.equal(afterOffline.picks.filter(pick => pick.teamId === 'c').length, 2)
  const x = afterOffline.available.find(seat => seat.poolId === 'x_show-0')
  assert.equal((await pick(b, 4, x.poolId, x.stageId)).status, 200)
  assert.equal((await advance(4, (await get(admin)).draft.pendingPick.id)).status, 200)
  const remaining = (await get(captain)).draft.available[0]
  assert.equal((await pick(delegate, 5, remaining.poolId, remaining.stageId)).status, 403)
  const lastPick = await pick(captain, 5, remaining.poolId, remaining.stageId)
  assert.equal(lastPick.status, 200, lastPick.json.error)
  assert.equal(lastPick.json.data.ballot.status, 'open')
  assert.equal(data.TeamSong.length, 0)
  const final = await advance(5, lastPick.json.data.ballot.draft.pendingPick.id)
  assert.equal(final.status, 200, final.json.error)
  assert.equal(final.json.data.ballot.status, 'settled', final.json.data.ballot.error)
  assert.equal(final.json.data.ballot.results.length, 6)
  assert.equal(data.TeamSong.length, 3)
})

test('independent show challenges use their own rankings and cycle PK picks one song per team', async t => {
  resetFixtures()
  const { randomUUID } = require('node:crypto')
  const roundId = 'multiple-song-rankings'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 3 })
  for (const id of ['b', 'c']) data.User.push({ id, name: id, role: 'player', loginCode: id })
  for (const [teamId, captainId] of [['a', 'player'], ['b', 'b'], ['c', 'c']]) {
    data.RoundTeam.push({ id: teamId, name: teamId, captainId, roundId })
    data.RoundTeamMember.push({ roundId, teamId, playerId: captainId })
  }
  const teamSongs = ['t1', 't2', 't3']
  const pkSongs = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']
  for (const id of [...teamSongs, ...pkSongs]) data.Song.push({ id, name: id })
  data.RoundSong.push(...teamSongs.map(id => ({ id, songId: id, roundId, assignedTeamId: null })))
  data.RoundShowFormat.push({ _id: roundId, roundId, revision: 1, shows: [
    { kind: 'team_show', enabled: true, entries: [] },
    { kind: 'pk_show', enabled: true, stageCount: pkSongs.length, lineupStrategy: { type: 'balanced', playersPerStage: 2 },
      entries: pkSongs.map(id => ({ id, songId: id, playerIds: [], selectedTeamIds: [] })) }
  ] })
  const request = launch(t)
  const [admin, a, b, c] = await Promise.all(['fixture-admin', 'fixture-player', 'b', 'c'].map(code => login(request, code)))
  const path = '/performance/show-format/song-ballot'
  const post = (action, token, body) => request(path + '/' + action, { token, method: 'POST', body: { roundId, ...body } })
  const get = async token => (await request(path + '?roundId=' + roundId, { token })).json.data.ballot
  const setup = { mode: 'challenge', kinds: ['team_show', 'pk_show'], deadline: new Date(Date.now() + 120_000).toISOString() }
  const draw = await post('open', admin, { ...setup, mode: 'draw', kinds: ['pk_show'], turnMinutes: 1 })
  assert.equal(draw.status, 200, draw.json.error)
  const revealedDraw = await post('close', admin)
  assert.equal(revealedDraw.status, 200, revealedDraw.json.error)
  const drawDraft = revealedDraw.json.data.ballot.draft
  const drawTurnIds = [drawDraft.turn, ...drawDraft.nextTurns].map(turn => turn.teamId)
  assert.deepEqual(drawTurnIds.slice(0, 3), drawTurnIds.slice(3, 6))
  data.RoundSongBallot[0].deadline = new Date(Date.now() - 10)
  const timedOutDraw = (await get(admin)).draft
  assert.equal(timedOutDraw.turn.index, 1)
  assert.equal(timedOutDraw.picks[0].automatic, true)
  assert.equal((await post('cancel', admin)).status, 200)

  assert.equal((await post('open', admin, { ...setup, gamesByKind: { team_show: 'math' } })).status, 400)
  const opened = await post('open', admin, { ...setup, gamesByKind: { team_show: 'math', pk_show: 'reflex' } })
  assert.equal(opened.status, 200, opened.json.error)
  const { sessionId } = opened.json.data.ballot
  assert.equal(opened.json.data.ballot.draft.revealed, false)
  assert.equal(opened.json.data.ballot.pools.find(pool => pool.kind === 'pk_show').quota, 4)
  const challenges = async token => (await get(token)).draft.challenges
  assert.ok((await challenges(a)).every(challenge => challenge.canStart && !challenge.order && !challenge.attempts))

  const setRepresentative = (kind, playerId) => post('draft-representative', admin, {
    sessionId, kind, teamId: 'a', playerId, expectedAttemptId: null
  })
  assert.equal((await setRepresentative('team_show', 'player')).status, 200)
  const playerChallenges = await challenges(a)
  assert.equal(playerChallenges[0].ownRepresentative.playerId, 'player')
  assert.equal(playerChallenges[1].ownRepresentative, undefined)
  assert.equal((await post('draft-start', a, { sessionId, attemptId: randomUUID() })).status, 409)

  const attempts = []
  for (const [token, teamValue, pkValue] of [[a, 18, 380], [b, 11, 560], [c, 5, 210]]) {
    for (const [kind, value] of [['team_show', teamValue], ['pk_show', pkValue]]) {
      const body = { kind, sessionId, attemptId: randomUUID() }
      const started = await post('draft-start', token, body)
      assert.equal(started.status, 200, started.json.error)
      attempts.push({ token, body, value })
    }
  }
  const record = data.RoundSongBallot[0]
  record.draft.challenges.find(challenge => challenge.kind === 'pk_show').attempts.forEach(attempt => { attempt.startedAt -= 3000 })
  for (const { token, body, value } of attempts) {
    const scored = await post('draft-score', token, { ...body, value })
    assert.equal(scored.status, 200, scored.json.error)
    assert.equal(scored.json.data.ballot.draft.challenges.find(challenge => challenge.kind === body.kind).ownAttempt.value, value)
  }
  const closed = await post('close', admin)
  assert.equal(closed.status, 200, closed.json.error)
  const { draft } = closed.json.data.ballot
  assert.equal(draft.revealed, true)
  assert.deepEqual(draft.challenges.map(challenge => challenge.order.map(team => team.teamId)), [['a', 'b', 'c'], ['c', 'a', 'b']])
  assert.deepEqual(draft.available.map(seat => seat.poolId), ['team_show-0', 'team_show-0', 'team_show-0'])
  const rejected = await post('draft-pick', a, { sessionId, turnIndex: 0, poolId: 'pk_show-0', stageId: 'p1' })
  assert.equal(rejected.status, 409)

  const turnOrder = ['a', 'b', 'c', ...Array.from({ length: 4 }, () => ['c', 'a', 'b']).flat()]
  for (const [turnIndex, teamId] of turnOrder.entries()) {
    const view = (await get(admin)).draft
    const kind = turnIndex < 3 ? 'team_show' : 'pk_show'
    assert.equal(view.turn.teamId, teamId)
    assert.equal(view.turn.kind, kind)
    assert.equal(view.turn.lap, kind === 'pk_show' ? Math.floor((turnIndex - 3) / 3) + 1 : 1)
    assert.ok(view.available.length && view.available.every(seat => seat.poolId === kind + '-0'))
    const picked = await post('draft-pick', { a, b, c }[teamId], { sessionId, turnIndex, ...view.available[0] })
    assert.equal(picked.status, 200, picked.json.error)
    const advanced = await post('draft-advance', admin, { sessionId, turnIndex, expectedPickId: picked.json.data.ballot.draft.pendingPick.id })
    assert.equal(advanced.status, 200, advanced.json.error)
  }
  const final = await get(admin)
  assert.equal(final.status, 'settled', final.error)
  assert.equal(final.results.length, 15)
  for (const teamId of ['a', 'b', 'c']) {
    const picks = final.results.filter(pick => pick.teamId === teamId && pick.poolId === 'pk_show-0')
    assert.equal(new Set(picks.map(pick => pick.stageId)).size, 4)
  }
})

test('challenge preferences are editable by the team, lockable by its captain, and allocated at stop or timeout', async t => {
  resetFixtures()
  const roundId = 'challenge-preferences'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 3 })
  for (const id of ['b', 'c', 'member', 'outsider']) data.User.push({ id, name: id, role: 'player', loginCode: id })
  for (const [teamId, captainId] of [['a', 'player'], ['b', 'b'], ['c', 'c']]) {
    data.RoundTeam.push({ id: teamId, name: teamId, captainId, roundId })
    data.RoundTeamMember.push({ roundId, teamId, playerId: captainId })
  }
  data.RoundTeamMember.push({ roundId, teamId: 'a', playerId: 'member' })
  const slots = ['s1', 's2', 's3', 'p1', 'p2', 'p3'].map(id => {
    data.Song.push({ id, name: id })
    return { id, songId: id, playerIds: [] }
  })
  data.RoundSong.push(...slots.slice(0, 3).map(stage => ({ ...stage, roundId, assignedTeamId: null })))
  data.RoundShowFormat.push({ _id: roundId, roundId, revision: 1, shows: [
    { kind: 'team_show', enabled: true, entries: [] },
    { kind: 'pk_show', enabled: true, stageCount: 3, entries: slots.slice(3),
      lineupStrategy: { type: 'balanced', playersPerStage: 2 } }
  ] })
  const request = launch(t)
  const [admin, captain, b, c, member, outsider] = await Promise.all(
    ['fixture-admin', 'fixture-player', 'b', 'c', 'member', 'outsider'].map(code => login(request, code))
  )
  const path = '/performance/show-format/song-ballot'
  const post = (action, token, body) => request(path + '/' + action, { token, method: 'POST', body: { roundId, ...body } })
  const get = async token => (await request(path + '?roundId=' + roundId, { token })).json.data.ballot
  const open = async () => {
    const response = await post('open', admin, { mode: 'challenge', preferenceMinutes: 5, kinds: ['team_show', 'pk_show'],
      deadline: new Date(Date.now() + 120_000).toISOString(), gamesByKind: { team_show: 'reflex', pk_show: 'reflex' } })
    assert.equal(response.status, 200, response.json.error)
    const ballot = data.RoundSongBallot[0]
    for (const [challenge, order] of ballot.draft.challenges.map(challenge =>
      [challenge, challenge.kind === 'team_show' ? ['a', 'b', 'c'] : ['c', 'b', 'a']])) {
      challenge.attempts = order.map((teamId, index) => ({ teamId, playerId: teamId, value: 150 + index }))
    }
    return ballot.sessionId
  }
  let sessionId = await open()
  const preference = (token, revision, change) => post('draft-preference', token, { sessionId, revision, ...change })
  const choice = (poolId, ...stageIds) => ({ poolId, stageIds })
  const aChoices = [choice('team_show-0', 's1'), choice('pk_show-0', 'p1', 'p2')]
  const bChoices = [choice('team_show-0', 's1', 's2'), choice('pk_show-0', 'p1', 'p3')]
  assert.equal((await get(member)).draft.revealed, false)
  assert.equal((await get(member)).draft.canEditPreference, true)
  assert.equal((await preference(member, 0, { choices: aChoices })).status, 200)
  assert.deepEqual((await get(admin)).draft.preferenceProgress.find(team => team.teamId === 'a').choices, aChoices)
  const revealed = await post('close', admin)
  assert.equal(revealed.status, 200, revealed.json.error)
  assert.equal(revealed.json.data.ballot.draft.turn, null)
  assert.equal(revealed.json.data.ballot.closedEarlyAt, undefined)
  assert.ok(Date.parse(revealed.json.data.ballot.deadline) - Date.now() >= 299_000)
  assert.equal((await preference(outsider, 0, { choices: aChoices })).status, 403)
  assert.deepEqual((await get(member)).draft.ownPreference.choices, aChoices)
  assert.equal((await preference(member, 1, { choices: [choice('team_show-0', 's1', 's1')] })).status, 400)
  assert.equal((await preference(member, 1, { locked: true })).status, 403)
  assert.equal((await preference(captain, 1, { locked: true })).status, 200)
  assert.equal((await get(member)).draft.canEditPreference, false)
  assert.equal((await preference(member, 2, { choices: aChoices })).status, 403)
  assert.equal((await preference(captain, 1, { locked: false })).status, 409)
  assert.equal((await preference(captain, 2, { locked: false })).status, 200)
  assert.equal((await preference(member, 3, { choices: aChoices })).status, 200)
  assert.equal((await preference(captain, 4, { locked: true })).status, 200)
  const locked = (await get(admin)).draft.preferenceProgress.find(team => team.teamId === 'a')
  assert.equal(locked.locked, true)
  assert.deepEqual(locked.choices, aChoices)
  assert.equal((await preference(b, 0, { choices: bChoices })).status, 200)
  assert.equal((await preference(c, 0, { choices: [choice('pk_show-0', 'p1', 'p2')] })).status, 200)
  assert.deepEqual((await get(b)).draft.ownPreference.choices, bChoices)
  assert.equal((await get(b)).draft.preferenceProgress, undefined)
  assert.equal((await post('draft-stop', member, { sessionId })).status, 403)
  const stopped = await post('draft-stop', admin, { sessionId })
  assert.equal(stopped.status, 200, stopped.json.error)
  const final = stopped.json.data.ballot
  assert.equal(final.status, 'settled', final.error)
  assert.deepEqual(final.results.filter(item => item.poolId === 'team_show-0').map(item => [item.teamId, item.stageId, item.rank]),
    [['a', 's1', 1], ['b', 's2', 2], ['c', 's3', undefined]])
  assert.deepEqual(final.results.filter(item => item.poolId === 'pk_show-0').slice(0, 2).map(item => [item.teamId, item.stageId]),
    [['c', 'p1'], ['b', 'p1']])
  assert.equal(data.TeamSong.length, 3)
  assert.ok(data.RoundShowFormat[0].shows[1].entries.every(entry => entry.selectedTeamIds.length === 2))
  assert.equal((await preference(captain, 5, { choices: aChoices })).status, 409)

  assert.equal((await post('withdraw-assignments', admin)).status, 200)
  sessionId = await open()
  data.RoundSongBallot[0].deadline = new Date(Date.now() - 10)
  assert.equal((await get(captain)).draft.canEditPreference, true)
  assert.equal((await preference(captain, 0, { choices: aChoices })).status, 200)
  data.RoundSongBallot[0].deadline = new Date(Date.now() - 10)
  assert.equal((await preference(captain, 1, { choices: bChoices })).status, 409)
  const { scheduleSongBallots } = require('../src/services/songBallot')
  const { loadContext } = require('../src/routes/performanceFormat')
  const server = new (require('node:events').EventEmitter)()
  t.after(() => server.emit('close'))
  scheduleSongBallots(server, loadContext)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(data.RoundSongBallot[0].status, 'settled', data.RoundSongBallot[0].error)
  assert.equal(data.TeamSong.length, 3)
  const timed = await get(admin)
  assert.equal(timed.results.find(item => item.poolId === 'team_show-0' && item.teamId === 'a').stageId, 's1')
})

test('all-player song challenges show team progress, open preferences after a score, and rank by the team score', async t => {
  resetFixtures()
  const { randomUUID } = require('node:crypto')
  const roundId = 'all-player-song-draft'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 3 })
  for (const id of ['second', 'third', 'b', 'c']) data.User.push({ id, name: id, role: 'player', loginCode: id })
  for (const [teamId, captainId] of [['a', 'player'], ['b', 'b'], ['c', 'c']]) {
    data.RoundTeam.push({ id: teamId, name: teamId, captainId, roundId })
    data.RoundTeamMember.push({ roundId, teamId, playerId: captainId })
    const songId = 'song-' + teamId
    data.Song.push({ id: songId, name: songId })
    data.RoundSong.push({ id: songId, roundId, songId, assignedTeamId: null })
  }
  for (const playerId of ['second', 'third']) data.RoundTeamMember.push({ roundId, teamId: 'a', playerId })
  const request = launch(t)
  const [admin, captain, second, third, b, c] = await Promise.all(
    ['fixture-admin', 'fixture-player', 'second', 'third', 'b', 'c'].map(code => login(request, code))
  )
  const path = '/performance/show-format/song-ballot'
  const post = (action, token, body) => request(path + '/' + action, { token, method: 'POST', body: { roundId, ...body } })
  const get = async token => (await request(path + '?roundId=' + roundId, { token })).json.data.ballot.draft
  const opened = await post('open', admin, { mode: 'challenge', participation: 'all', game: 'math',
    preferenceMinutes: 5, kinds: ['team_show'], deadline: new Date(Date.now() + 120_000).toISOString() })
  assert.equal(opened.status, 200, opened.json.error)
  const { sessionId } = opened.json.data.ballot
  const first = randomUUID()
  const next = randomUUID()
  const unfinished = randomUUID()
  const rival = randomUUID()
  const start = (token, attemptId) => post('draft-start', token, { sessionId, attemptId })
  const score = (token, attemptId, value) => post('draft-score', token, { sessionId, attemptId, value })
  const preferences = (token, revision, ...stageIds) =>
    post('draft-preference', token, { sessionId, revision, choices: [{ poolId: 'team_show-0', stageIds }] })
  assert.equal((await post('draft-representative', admin, {
    sessionId, teamId: 'a', playerId: 'player', expectedAttemptId: null
  })).status, 409)
  assert.equal((await start(captain, first)).status, 200)
  assert.equal((await preferences(second, 0, 'song-a')).status, 409)
  assert.equal((await get(second)).ownProgress.members.find(player => player.playerId === 'player').started, true)
  assert.equal((await score(second, first, 20)).status, 409)
  assert.equal((await score(captain, first, 10)).status, 200)
  const ready = await get(second)
  assert.equal(ready.canStart, true)
  assert.equal(ready.canEditPreference, true)
  assert.equal(ready.ownAttempt, undefined)
  assert.equal(ready.ownProgress.value, 10)
  assert.equal(ready.ownProgress.members.find(player => player.playerId === 'player').value, 10)
  assert.equal((await get(b)).ownProgress.members.some(player => player.playerId === 'player'), false)
  assert.equal((await get(b)).attempts, undefined)
  assert.equal((await preferences(second, 0, 'song-b')).status, 200)
  assert.equal((await preferences(second, 1, 'song-a')).status, 200)
  for (const [token, attemptId] of [[second, next], [third, unfinished], [b, rival]]) {
    const response = await start(token, attemptId)
    assert.equal(response.status, 200, response.json.error)
  }
  assert.equal((await start(second, randomUUID())).status, 409)
  assert.equal((await get(second)).resumeAttemptId, next)
  assert.equal((await score(second, next, 20)).status, 200)
  assert.equal((await score(b, rival, 17)).status, 200)
  assert.equal((await preferences(b, 0, 'song-a', 'song-b')).status, 200)
  assert.equal((await get(third)).ownProgress.value, 17.5)
  const overview = await get(admin)
  const teamA = overview.teams.find(team => team.teamId === 'a')
  assert.equal(teamA.value, 17.5)
  assert.equal(teamA.completed, 2)
  assert.equal(teamA.total, 3)
  assert.deepEqual(teamA.members.map(({ playerId, started, value }) => [playerId, started, value]).sort(),
    [['player', true, 10], ['second', true, 20], ['third', true, null]])
  assert.deepEqual(overview.preferenceProgress.find(team => team.teamId === 'b').choices,
    [{ poolId: 'team_show-0', stageIds: ['song-a', 'song-b'] }])
  assert.deepEqual(overview.preferenceProgress.find(team => team.teamId === 'c').choices, [])
  assert.equal((await get(b)).teams.find(team => team.teamId === 'a').members, undefined)
  assert.equal((await get(b)).preferenceProgress, undefined)
  const revealed = await post('close', admin)
  assert.equal(revealed.status, 200, revealed.json.error)
  assert.deepEqual(revealed.json.data.ballot.draft.order.map(({ teamId, value }) => [teamId, value]),
    [['a', 17.5], ['b', 17], ['c', null]])
  assert.equal((await score(third, unfinished, 30)).status, 409)
  assert.equal((await preferences(c, 0, 'song-c')).status, 409)
  const stopped = await post('draft-stop', admin, { sessionId })
  assert.equal(stopped.status, 200, stopped.json.error)
  assert.equal(stopped.json.data.ballot.status, 'settled', stopped.json.data.ballot.error)
  assert.deepEqual(stopped.json.data.ballot.draft.preferenceProgress, overview.preferenceProgress)
  assert.deepEqual(stopped.json.data.ballot.results.map(({ teamId, stageId }) => [teamId, stageId]),
    [['a', 'song-a'], ['b', 'song-b'], ['c', 'song-c']])
})

test('all-player reflex and memory challenges combine the fastest time with the team average', () => {
  const { draftOrder } = require('../src/services/songDraft')
  for (const [game, fast, slow, rival] of [['reflex', 200, 400, 275], ['memory', 10, 30, 18]]) {
    const attempts = [
      { teamId: 'a', value: fast }, { teamId: 'a', value: slow },
      { teamId: 'b', value: rival }, { teamId: 'c', value: null }
    ]
    const ballot = { teamIds: ['b', 'c', 'a'], seed: 'test', draft: { game, attempts, participation: 'all' } }
    const bestAndAverage = (fast + (fast + slow) / 2) / 2
    assert.deepEqual(draftOrder(ballot), [
      { teamId: 'a', value: bestAndAverage }, { teamId: 'b', value: rival }, { teamId: 'c', value: null }
    ], game)
  }
})

test('timed song games accept valid boards, rank faster teams first, and record abandoned attempts at the limit', async t => {
  resetFixtures()
  const { randomUUID } = require('node:crypto')
  const roundId = 'timed-song-draft'
  data.Season.push({ id: 'season', currentRound: 1, currentStage: 'concurrent' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 1, teamCount: 3 })
  for (const [teamId, captainId] of [['a', 'player'], ['b', 'b'], ['c', 'c']]) {
    if (captainId !== 'player') data.User.push({ id: captainId, name: captainId, loginCode: captainId, role: 'player' })
    data.RoundTeam.push({ id: teamId, name: teamId, captainId, roundId })
    data.RoundTeamMember.push({ roundId, teamId, playerId: captainId })
    const songId = 'song-' + teamId
    data.Song.push({ id: songId, name: songId })
    data.RoundSong.push({ id: songId, roundId, songId, assignedTeamId: null })
  }
  data.User.push({ id: 'second', name: 'second', loginCode: 'second', role: 'player' })
  data.RoundTeamMember.push({ roundId, teamId: 'a', playerId: 'second' })
  data.RoundShowFormat.push({ _id: roundId, roundId, revision: 1, shows: [
    { kind: 'team_show', enabled: true, entries: [] },
    { kind: 'x_show', enabled: true, stageCount: 3,
      entries: data.RoundSong.map(({ id, songId }) => ({ id, songId, playerIds: [] })),
      lineupStrategy: { type: 'team', selection: 'open', stagesPerTeam: 1, playersPerStage: 1 } }
  ] })
  const request = launch(t)
  const [admin, captain, second, b, c] = await Promise.all(
    ['fixture-admin', 'fixture-player', 'second', 'b', 'c'].map(code => login(request, code))
  )
  const path = '/performance/show-format/song-ballot'
  const post = (action, token, body) => request(path + '/' + action, { token, method: 'POST', body: { roundId, ...body } })
  const get = async token => (await request(path + '?roundId=' + roundId, { token })).json.data.ballot.draft
  const setup = { mode: 'challenge', participation: 'all', preferenceMinutes: 5,
    deadline: new Date(Date.now() + 180_000).toISOString() }
  const open = async (game, kind) => {
    const response = await post('open', admin, { ...setup, game, kinds: [kind] })
    assert.equal(response.status, 200, response.json.error)
    return response.json.data.ballot.sessionId
  }
  const start = async (token, sessionId, attemptId = randomUUID()) => {
    const response = await post('draft-start', token, { sessionId, attemptId })
    assert.equal(response.status, 200, response.json.error)
    return response.json.data.ballot.draft.timedAttempt
  }
  const score = (token, sessionId, attemptId, moves) => post('draft-score', token, { sessionId, attemptId, moves })
  const recordFor = sessionId => data.RoundSongBallot.find(ballot => ballot.sessionId === sessionId)
  function setElapsed(sessionId, attemptId, elapsed) {
    recordFor(sessionId).draft.attempts.find(attempt => attempt.id === attemptId).startedAt = Date.now() - elapsed
  }

  for (const [game, solution] of [
    ['odd_tile', boards => {
      assert.equal(boards.length, 12)
      assert.ok(boards.every(board => board.length === 16 && new Set(board).size === 2))
      return boards.map(board => board.findIndex(symbol => symbol % 2 === 1))
    }],
    ['pattern_echo', boards => {
      assert.deepEqual(boards.map(board => new Set(board).size), [3, 4, 5, 6, 7])
      assert.ok(boards.flat().every(cell => cell >= 0 && cell < 9))
      return boards.flat()
    }]
  ]) {
    const sessionId = await open(game, 'x_show')
    const { id, boards } = await start(captain, sessionId)
    setElapsed(sessionId, id, 11_000)
    assert.equal((await score(captain, sessionId, id, solution(boards))).status, 200)
    assert.equal((await post('cancel', admin, { sessionId })).status, 200)
  }

  const sessionId = await open('number_grid', 'team_show')
  const first = await start(captain, sessionId)
  const abandoned = await start(second, sessionId)
  const rival = await start(b, sessionId)
  const late = await start(c, sessionId)
  const orderedMoves = ([board]) => board.map((_, index) => board.indexOf(index + 1))
  assert.deepEqual([...first.boards[0]].sort((a, b) => a - b), Array.from({ length: 25 }, (_, index) => index + 1))
  assert.deepEqual((await start(captain, sessionId, first.id)).boards, first.boards)
  assert.equal((await get(admin)).timedAttempt, undefined)
  assert.equal((await score(captain, sessionId, first.id, orderedMoves(first.boards).reverse())).status, 400)
  assert.equal((await get(captain)).ownAttempt.value, null)
  setElapsed(sessionId, first.id, 6000)
  setElapsed(sessionId, rival.id, 50_000)
  const firstScore = await score(captain, sessionId, first.id, orderedMoves(first.boards))
  const rivalScore = await score(b, sessionId, rival.id, orderedMoves(rival.boards))
  assert.equal(firstScore.status, 200, firstScore.json.error)
  assert.equal(rivalScore.status, 200, rivalScore.json.error)
  const fast = firstScore.json.data.ballot.draft.ownAttempt.value
  const slow = rivalScore.json.data.ballot.draft.ownAttempt.value
  assert.ok(fast >= 6000 && fast < slow && slow < 120_000)

  setElapsed(sessionId, abandoned.id, 121_000)
  const closedTab = await get(second)
  assert.equal(closedTab.ownAttempt.value, 120_000)
  assert.equal(closedTab.timedAttempt, undefined)
  assert.equal(closedTab.canEditPreference, true)
  assert.equal(closedTab.ownProgress.value, ((fast + 120_000) / 2 + fast) / 2)
  setElapsed(sessionId, late.id, 121_000)
  assert.equal((await score(c, sessionId, late.id, orderedMoves(late.boards))).json.data.ballot.draft.ownAttempt.value, 120_000)
  const revealed = await post('close', admin, { sessionId })
  assert.equal(revealed.status, 200, revealed.json.error)
  assert.deepEqual(revealed.json.data.ballot.draft.order.map(({ teamId, value }) => [teamId, value]),
    [['a', closedTab.ownProgress.value], ['b', slow], ['c', 120_000]])
})

test('separate show ballots isolate concurrent attempts, deadlines, settlement and withdrawal', async t => {
  resetFixtures()
  const { randomUUID } = require('node:crypto')
  const roundId = 'parallel-song-ballots'
  data.Season.push({ id: 'season', currentRound: 4, currentStage: 'concurrent' })
  data.Round.push({ id: roundId, seasonId: 'season', index: 4, teamCount: 3, songReleased: true })
  for (const [teamId, captainId] of [['a', 'player'], ['b', 'b'], ['c', 'c']]) {
    if (captainId !== 'player') data.User.push({ id: captainId, name: captainId, role: 'player' })
    data.RoundTeam.push({ id: teamId, name: teamId, captainId, roundId })
    data.RoundTeamMember.push({ roundId, teamId, playerId: captainId })
  }
  const stages = prefix => [1, 2, 3].map(number => {
    const id = prefix + number
    data.Song.push({ id, name: id })
    return { id, songId: id, playerIds: [] }
  })
  data.RoundSong.push(...stages('t').map(row => ({ ...row, roundId, assignedTeamId: null })))
  data.RoundShowFormat.push({ _id: roundId, roundId, revision: 1, shows: [
    { kind: 'team_show', enabled: true, entries: [] },
    { kind: 'x_show', enabled: true, stageCount: 3, entries: stages('x'),
      lineupStrategy: { type: 'team', selection: 'open', stagesPerTeam: 1, playersPerStage: 1 } },
    { kind: 'pk_show', enabled: true, stageCount: 3, entries: stages('p'),
      lineupStrategy: { type: 'balanced', playersPerStage: 2 } }
  ] })
  const request = launch(t)
  const [admin, captain] = await Promise.all(['fixture-admin', 'fixture-player'].map(code => login(request, code)))
  const path = '/performance/show-format/song-ballot'
  const post = (action, token, body) => request(path + '/' + action, { token, method: 'POST', body: { roundId, ...body } })
  const get = async (token, kind) => {
    const response = await request(path + '?roundId=' + roundId + (kind ? '&kind=' + kind : ''), { token })
    assert.equal(response.status, 200, response.json.error)
    return response.json.data
  }
  const setup = (kind, game, minutes) => ({ mode: 'challenge', kinds: [kind], game, preferenceMinutes: 5,
    deadline: new Date(Date.now() + minutes * 60_000).toISOString() })
  const open = async config => {
    const response = await post('open', admin, config)
    assert.equal(response.status, 200, response.json.error)
    return response.json.data.ballot
  }
  const teamSetup = setup('team_show', 'math', 2)
  const pkSetup = setup('pk_show', 'reflex', 7)
  const [team, pk] = await Promise.all([open(teamSetup), open(pkSetup)])
  assert.notEqual(team.sessionId, pk.sessionId)
  assert.equal((await post('open', admin, teamSetup)).status, 409)
  assert.equal((await post('cancel', admin)).status, 409)
  assert.equal((await get(admin, 'x_show')).ballot, null)
  assert.deepEqual((await get(admin, 'x_show')).options.map(option => option.kind), ['x_show'])
  const x = await open(setup('x_show', 'speed', 10))
  assert.equal((await get(captain)).ballots.length, 3)

  const teamAttempt = randomUUID()
  const pkAttempt = randomUUID()
  const start = (sessionId, attemptId) => post('draft-start', captain, { sessionId, attemptId })
  assert.ok((await Promise.all([start(team.sessionId, teamAttempt), start(pk.sessionId, pkAttempt)]))
    .every(response => response.status === 200))
  const score = (sessionId, attemptId, value) => post('draft-score', captain, { sessionId, attemptId, value })
  assert.equal((await score(team.sessionId, pkAttempt, 20)).status, 409)
  assert.equal((await score(team.sessionId, teamAttempt, 20)).status, 200)
  const choices = [{ poolId: 'team_show-0', stageIds: ['t1'] }]
  assert.equal((await post('draft-preference', captain, { sessionId: team.sessionId, revision: 0, choices })).status, 200)
  const { ballot: pkStillPlaying } = await get(captain, 'pk_show')
  assert.equal(pkStillPlaying.draft.resumeAttemptId, pkAttempt)
  assert.equal(pkStillPlaying.draft.canEditPreference, false)
  assert.equal(pkStillPlaying.deadline, pk.deadline)

  data.RoundSongBallot.find(ballot => ballot.sessionId === team.sessionId).deadline = new Date(Date.now() - 1)
  const { ballot: revealed } = await get(admin, 'team_show')
  assert.equal(revealed.draft.revealed, true)
  assert.equal(revealed.draft.order[0].value, 20)
  const settled = await post('draft-stop', admin, { sessionId: team.sessionId })
  assert.equal(settled.json.data.ballot.status, 'settled', settled.json.data.ballot.error)
  assert.equal(data.TeamSong.find(row => row.teamId === 'a').songId, 't1')
  assert.equal((await get(admin, 'pk_show')).ballot.draft.revealed, false)
  assert.equal((await get(captain, 'x_show')).ballot.draft.canStart, true)

  const pkRecord = data.RoundSongBallot.find(ballot => ballot.sessionId === pk.sessionId)
  pkRecord.draft.attempts[0].startedAt -= 1000
  assert.equal((await score(pk.sessionId, pkAttempt, 200)).status, 200)
  const closed = await post('close', admin, { ballotKind: 'pk_show', sessionId: pk.sessionId })
  assert.equal(closed.json.data.ballot.draft.order[0].value, 200)
  pkRecord.deadline = new Date(Date.now() - 1)
  const { scheduleSongBallots } = require('../src/services/songBallot')
  const { loadContext } = require('../src/routes/performanceFormat')
  const server = new (require('node:events').EventEmitter)()
  t.after(() => server.emit('close'))
  scheduleSongBallots(server, loadContext)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(pkRecord.status, 'settled', pkRecord.error)
  const pkOwners = data.RoundShowFormat[0].shows.find(show => show.kind === 'pk_show').entries.map(entry => entry.selectedTeamIds)
  assert.ok(pkOwners.every(owners => owners.length === 2))
  assert.equal((await post('withdraw-assignments', admin, { ballotKind: 'team_show' })).json.data.withdrawn, true)
  assert.equal(data.TeamSong.length, 0)
  assert.equal((await get(admin, 'team_show')).ballot, null)
  assert.deepEqual(data.RoundShowFormat[0].shows.find(show => show.kind === 'pk_show').entries.map(entry => entry.selectedTeamIds), pkOwners)
  assert.equal((await get(admin, 'pk_show')).ballot.status, 'settled')
  assert.equal((await post('cancel', admin, { ballotKind: 'x_show', sessionId: x.sessionId })).status, 200)
  const lineup = await request('/performance/show-format/lineup?roundId=' + roundId, { token: admin })
  assert.equal(lineup.json.data.shows.find(show => show.kind === 'x_show').ballotManaged, false)
  assert.equal(lineup.json.data.shows.find(show => show.kind === 'pk_show').ballotManaged, true)
  const nextX = await open(setup('x_show', 'speed', 10))
  assert.equal((await post('cancel', admin, { ballotKind: 'x_show', sessionId: x.sessionId })).status, 409)
  assert.equal((await get(admin, 'x_show')).ballot.sessionId, nextX.sessionId)
})

async function recruitmentFixture(t, groupingMode, capacities) {
  resetFixtures()
  const roundId = 'recruitment-round'
  data.Season.push({ id: 'season', currentRound: 2, currentStage: 'concurrent' })
  data.Round.push(
    { id: 'first-round', seasonId: 'season', index: 1 },
    { id: roundId, seasonId: 'season', index: 2, groupingMode, teamReleased: true }
  )
  for (const id of ['second', 'third', 'fourth', 'fifth']) {
    data.User.push({ id, name: id, loginCode: id, role: 'player', status: 'active' })
  }
  for (const [index, teamId, captainId] of [[0, 'a', 'player'], [1, 'b', 'second']]) {
    data.RoundTeam.push({ id: teamId, name: teamId, roundId, index: index + 1, captainId, maxMembers: capacities[index] })
  }
  const request = launch(t)
  const [admin, captainA, captainB, third, fourth, fifth] = await Promise.all(
    ['fixture-admin', 'fixture-player', 'second', 'third', 'fourth', 'fifth'].map(code => login(request, code))
  )
  const post = (token, body) => request('/teams/recruitment', { method: 'POST', token, body: { roundId, ...body } })
  const view = async token => (await request('/teams/recruitment?roundId=round-2', { token })).json.data
  return { request, post, view, admin, captainA, captainB, third, fourth, fifth, roundId }
}

test('admins can restore a previous roster, team up former captains, and appoint one again', async t => {
  resetFixtures()
  data.Season.push({ id: 'season', currentRound: 2, currentStage: 'preparation' })
  data.Round.push(
    { id: 'old-round', seasonId: 'season', roundIndex: 1 },
    { id: 'current-round', seasonId: 'season', index: 2 }
  )
  for (const [id, name, status] of [
    ['old-captain', '上一公队长甲', 'active'], ['other-captain', '上一公队长乙', 'active'],
    ['third-captain', '上一公队长丙', 'active'], ['unlinked-captain', '上一公队长丁', 'active'],
    ['eliminated', '已淘汰选手', 'eliminated']
  ]) {
    data.User.push({ id, name, status, role: 'player' })
  }
  data.RoundTeam.push(
    { id: 'old-team', name: '上一公甲队', roundId: 'round_1', index: 1 },
    { id: 'old-team-b', name: '上一公乙队', roundId: 'old-round', index: 2, captainId: 'other-captain' },
    { id: 'old-team-c', name: '上一公丙队', roundId: 'old-round', index: 3, captainId: 'third-captain' },
    { id: 'team-a', name: '本轮甲队', roundId: 'current-round', roundIndex: 2, index: 1, maxMembers: 2 },
    { id: 'team-b', name: '本轮乙队', roundId: 'current-round', roundIndex: 2, index: 2, maxMembers: 2 },
    { id: 'team-c', name: '本轮丙队', roundId: 'current-round', roundIndex: 2, index: 3, maxMembers: 1 }
  )
  data.RoundCaptain.push(
    { id: 'old-role', roundId: 'old-round', teamId: 'old-team', playerId: 'old-captain' },
    { id: 'unlinked-role', roundId: 'old-round', teamId: null, playerId: 'unlinked-captain' }
  )
  data.RoundTeamMember.push(
    { roundId: 'old-round', teamId: 'old-team', playerId: 'player' },
    { roundId: 'round_1', teamId: 'old-team', playerId: 'eliminated' }
  )
  const request = launch(t)
  const admin = await login(request, 'fixture-admin')
  const player = await login(request, 'fixture-player')
  const endpoint = '/teams/admin/previous-lineup'
  const preview = `${endpoint}?roundId=round-2`
  const submit = (body, token = admin) => request(endpoint, { token, method: 'POST', body: { roundId: 'round-2', ...body } })
  assert.equal((await request(preview, { token: player })).status, 403)
  assert.equal((await submit({ teamId: 'team-a', sourceTeamId: 'old-team' }, player)).status, 403)
  const lineup = (await request(preview, { token: admin })).json.data
  assert.equal(lineup.editable, true)
  assert.deepEqual(lineup.previousTeams[0].memberIds, ['old-captain', 'player', 'eliminated'])
  assert.deepEqual(lineup.previousCaptains.at(-1), { id: 'unlinked-captain', teamName: null })
  assert.equal(lineup.players.find(item => item.id === 'eliminated').unavailable, '已淘汰')

  assert.equal((await submit({ teamId: 'team-c', sourceTeamId: 'old-team' })).status, 409)
  const restore = await submit({ teamId: 'team-a', sourceTeamId: 'old-team' })
  assert.deepEqual(restore.json.data, { added: 2, skipped: 1 })
  assert.deepEqual((await submit({ teamId: 'team-a', sourceTeamId: 'old-team' })).json.data, { added: 0, skipped: 1 })
  const conflict = await submit({ teamId: 'team-b', playerIds: ['old-captain', 'other-captain'] })
  assert.equal(conflict.status, 409)
  assert.match(conflict.json.error, /已在其他队伍/)
  assert.equal(data.RoundTeamMember.filter(member => member.teamId === 'team-b').length, 0)
  assert.equal((await submit({ teamId: 'team-b', playerIds: ['player'] })).status, 400)
  const grouped = { teamId: 'team-b', playerIds: ['other-captain', 'unlinked-captain'] }
  const groupResults = await Promise.all([submit(grouped), submit(grouped)])
  assert.deepEqual(groupResults.map(result => result.json.data.added).sort(), [0, 2])
  assert.equal(data.RoundTeamMember.filter(member => member.teamId === 'team-b').length, 2)

  const appointed = await submit({ teamId: 'team-a', captainId: 'old-captain', expectedCaptainId: null })
  assert.equal(appointed.json.data.captainId, 'old-captain')
  assert.equal(data.RoundCaptain.find(record => record.teamId === 'team-a').playerId, 'old-captain')
  assert.equal(data.RoundTeamMember.filter(member => member.teamId === 'team-a').length, 2)
  assert.equal(data.RoundTeamMember.filter(member => member.teamId === 'old-team').length, 2)
  data.Season[0].currentStage = 'performance'
  assert.equal((await submit({ teamId: 'team-c', sourceTeamId: 'old-team' })).status, 409)
})

test('recruitment keeps locked teams out of joining and automatic fill', async t => {
  const { request, post, view, admin, third, roundId } = await recruitmentFixture(t, 'blind_door', [3, 5])
  data.RoundTeamMember.push({ id: 'captain-a', roundId, teamId: 'a', playerId: 'player' })
  assert.equal((await request('/teams/a/lock', { method: 'POST', token: admin, body: {} })).status, 200)
  assert.equal((await post(admin, { action: 'start' })).status, 200)
  assert.equal((await view(third)).teams.find(team => team.id === 'a').locked, true)
  assert.equal((await post(third, { action: 'pick', teamId: 'a' })).status, 403)
  assert.equal((await post(admin, { action: 'advance', phase: 'collect' })).status, 200)
  assert.equal((await post(admin, { action: 'open-free' })).status, 200)
  assert.equal((await post(third, { action: 'join', teamId: 'a' })).status, 403)
  assert.equal((await post(third, { action: 'join', teamId: 'b' })).status, 200)
  assert.equal((await post(admin, { action: 'finish', autoFill: true })).status, 200)
  assert.deepEqual(data.RoundTeamMember.filter(member => member.teamId === 'a').map(member => member.playerId), ['player'])
})

test('blind recruitment tracks choices for admins and supports additional rounds and private recruitment', async t => {
  const { request, post, view, admin, captainA, captainB, third, fourth, fifth, roundId } = await recruitmentFixture(t, 'blind_door', [2, 3])
  assert.equal((await post(third, { action: 'start' })).status, 403)
  assert.equal((await post(admin, { action: 'start', doorLimit: 1 })).status, 200)
  const releaseStatus = () => request('/concurrent/release-status?roundId=round-2', { token: captainA })
  assert.equal((await releaseStatus()).json.data.recruitmentComplete, false)
  assert.equal((await post(captainA, { action: 'captain-picks', playerIds: ['third', 'fourth'] })).status, 400)
  assert.equal((await post(admin, { action: 'set-door-limit', doorLimit: 2 })).status, 200)
  assert.equal((await view(captainA)).myDoorLimit, 2)
  assert.equal((await post(third, { action: 'pick', teamId: 'a' })).status, 200)
  await post(fourth, { action: 'pick', teamId: 'a' })
  await post(captainA, { action: 'captain-picks', playerIds: ['third', 'fourth'] })
  await post(captainB, { action: 'captain-picks', playerIds: ['fourth'] })
  assert.equal((await post(admin, { action: 'set-door-limit', doorLimit: 1 })).status, 409)
  assert.deepEqual((await view(third)).myCaptainPicks, [])
  assert.equal((await view(third)).progress, undefined)
  assert.equal((await view(captainA)).myPick, '')
  assert.deepEqual((await view(admin)).myCaptainPicks, [])
  assert.equal((await view(admin)).progress.find(row => row.playerId === 'third').detail, 'a')
  assert.equal((await view(admin)).progress.find(row => row.playerId === 'fifth').status, 'pending')
  await post(fifth, { action: 'pick', teamId: '' })
  assert.equal((await view(admin)).progress.find(row => row.playerId === 'fifth').status, 'passed')
  assert.deepEqual((await view(fourth)).results, [])
  assert.equal((await request('/teams/free/join', { method: 'POST', token: fifth, body: { roundId, teamId: 'b' } })).status, 409)
  assert.equal((await request('/captain/admin/assign', {
    method: 'POST', token: admin, body: { roundId, teamId: 'b', playerId: 'fifth' }
  })).status, 409)
  assert.equal((await request('/season/next', { method: 'POST', token: admin })).status, 409)
  assert.equal((await post(admin, { action: 'advance', phase: 'collect' })).status, 200)
  assert.equal((await view(admin)).phase, 'review')
  assert.deepEqual((await view(third)).results.map(result => result.player.id), ['third'])
  assert.equal((await view(fourth)).myTeamId, undefined)
  assert.equal((await post(fourth, { action: 'join', teamId: 'b' })).status, 403)
  assert.equal((await post(admin, { action: 'repeat', cycle: 1, doorLimit: 1 })).status, 200)
  assert.equal((await view(fourth)).myPick, '')
  assert.equal((await post(fourth, { action: 'pick', cycle: 1, teamId: 'b' })).status, 409)
  await post(fourth, { action: 'pick', cycle: 2, teamId: 'b' })
  await post(captainB, { action: 'captain-picks', cycle: 2, playerIds: ['fourth'] })
  await post(admin, { action: 'advance', cycle: 2, phase: 'collect' })
  assert.equal((await view(fourth)).myTeamId, 'b')
  assert.deepEqual((await view(fourth)).history.map(entry => entry.cycle), [1, 2])
  assert.equal((await view(fourth)).history[0].progress, undefined)
  assert.equal((await view(admin)).history[0].progress.find(row => row.playerId === 'fifth').status, 'passed')
  const inbox = token => request('/teams/recruitment/chat?roundId=round-2', { token })
  assert.equal((await inbox(fifth)).status, 409)
  await post(admin, { action: 'open-free', cycle: 2 })
  const message = await request('/teams/recruitment/chat', {
    method: 'POST', token: fifth, body: { roundId, recipientId: 'second', text: '想和你一队' }
  })
  assert.equal(message.status, 200)
  assert.equal((await inbox(captainB)).json.data.messages[0].text, '想和你一队')
  assert.deepEqual((await inbox(third)).json.data.messages, [])
  assert.equal((await inbox(admin)).status, 403)
  assert.equal((await post(fifth, { action: 'join', cycle: 2, teamId: 'a' })).status, 409)
  assert.equal((await post(fifth, { action: 'join', cycle: 2, teamId: 'b' })).status, 200)
  assert.equal((await post(admin, { action: 'finish', cycle: 2 })).status, 200)
  assert.equal((await view(fifth)).myTeamId, 'b')
  assert.equal((await view(fifth)).phase, 'completed')
  assert.equal((await releaseStatus()).json.data.recruitmentComplete, true)
  assert.equal(data.RoundTeamMember.length, 5)
})

test('a ranked challenge replaces only the nominated seat and allows the incumbent to fill elsewhere', async t => {
  const { post, view, admin, third, fourth, fifth, roundId } = await recruitmentFixture(t, 'seat_challenge', [2, 3])
  data.RoundTeamMember.push({ id: 'incumbent', roundId: 'round-2', teamId: 'a', playerId: 'third' })
  const seats = [{ teamId: 'a', playerId: 'third' }]
  assert.equal((await post(admin, { action: 'start', seats })).status, 409)
  data.AudienceVoteFinalRanking.push({ roundId: 'first-round', releasedAt: new Date().toISOString(), rankings: [
    { playerId: 'fifth', rank: 1 }, { playerId: 'fourth', rank: 2 }, { playerId: 'third', rank: 4 }
  ] })
  assert.equal((await post(admin, { action: 'start', seats: [{ teamId: 'a', playerId: 'player' }] })).status, 400)
  assert.equal((await post(admin, { action: 'start', seats })).status, 200)
  assert.equal((await post(fourth, { action: 'pick', teamId: 'a' })).status, 200)
  assert.equal((await post(fifth, { action: 'pick', teamId: 'a' })).status, 200)
  assert.equal((await post(third, { action: 'pick', teamId: 'a' })).status, 403)
  assert.equal((await post(admin, { action: 'advance', phase: 'collect' })).status, 200)
  const result = await view(fifth)
  assert.deepEqual(result.results.map(item => [item.player.id, item.incumbent.id]), [['fifth', 'third']])
  assert.deepEqual(result.teams[0].members.map(person => person.id).sort(), ['fifth', 'player'])
  assert.equal((await view(fourth)).myTeamId, undefined)
  assert.equal((await post(admin, { action: 'repeat', cycle: 1, seats })).status, 400)
  assert.equal((await post(admin, { action: 'repeat', cycle: 1, seats: [{ teamId: 'a', playerId: 'fifth' }] })).status, 200)
  assert.equal((await post(third, { action: 'pick', cycle: 2, teamId: 'a' })).status, 400)
  await post(admin, { action: 'advance', cycle: 2, phase: 'collect' })
  await post(admin, { action: 'open-free', cycle: 2 })
  assert.equal((await post(third, { action: 'join', cycle: 2, teamId: 'b' })).status, 200)
  assert.equal((await view(third)).myTeamId, 'b')
  assert.ok(data.RoundTeamMember.filter(member => member.playerId === 'third').every(member => member.teamId === 'b'))
  assert.equal(data.RoundTeamMember.filter(member => member.roundId === roundId && member.teamId === 'a').length, 2)
})

test('random recruitment cards remain private and the nominee chooses one of multiple offers', async t => {
  const { post, view, admin, captainA, captainB, third, fourth, fifth } = await recruitmentFixture(t, 'card_recruitment', [2, 3])
  await post(admin, { action: 'start' })
  assert.deepEqual((await view(captainA)).myCard, [])
  assert.equal((await post(captainA, { action: 'nominate', playerId: 'third' })).status, 409)
  assert.equal((await post(third, { action: 'draw' })).status, 403)
  await post(captainA, { action: 'draw' })
  assert.equal((await view(admin)).progress.find(row => row.playerId === 'player').status, 'progress')
  await post(captainB, { action: 'draw' })
  assert.deepEqual((await view(captainA)).myCard.map(person => person.id).sort(), ['fifth', 'fourth', 'third'])
  assert.deepEqual((await view(third)).myCard, [])
  assert.deepEqual((await view(admin)).myCard, [])
  assert.equal((await post(captainA, { action: 'nominate', playerId: 'second' })).status, 400)
  await post(captainA, { action: 'nominate', playerId: 'third' })
  await post(captainB, { action: 'nominate', playerId: 'third' })
  assert.deepEqual((await view(third)).offerTeams, [])
  assert.equal((await post(admin, { action: 'advance', phase: 'collect' })).status, 200)
  assert.equal((await post(admin, { action: 'advance', phase: 'collect' })).status, 409)
  assert.deepEqual((await view(third)).offerTeams, ['a', 'b'])
  assert.deepEqual((await view(fourth)).offerTeams, [])
  assert.equal((await post(fourth, { action: 'accept', teamId: 'a' })).status, 400)
  assert.equal((await post(third, { action: 'accept', teamId: 'a' })).status, 200)
  assert.equal((await post(third, { action: 'accept', teamId: '' })).status, 200)
  assert.equal((await view(admin)).progress.find(row => row.playerId === 'third').status, 'passed')
  assert.equal((await post(third, { action: 'accept', teamId: 'b' })).status, 200)
  assert.equal((await post(admin, { action: 'advance', phase: 'offers' })).status, 200)
  assert.equal((await view(third)).myTeamId, 'b')
  assert.deepEqual((await view(captainA)).results.map(result => result.teamId), ['b'])
  assert.equal((await post(admin, { action: 'repeat', cycle: 1, cardLimit: 2 })).status, 200)
  const secondRound = await post(captainA, { action: 'draw', cycle: 2, expectedDraws: 0 })
  assert.deepEqual(secondRound.json.data.myCard.map(person => person.id).sort(), ['fifth', 'fourth'])
  assert.equal((await post(captainA, { action: 'draw', cycle: 2, expectedDraws: 0 })).status, 200)
  assert.equal((await view(captainA)).myDraws, 1)
  await post(admin, { action: 'advance', cycle: 2, phase: 'collect' })
  await post(admin, { action: 'advance', cycle: 2, phase: 'offers' })
  await post(admin, { action: 'open-free', cycle: 2 })
  const competing = await Promise.all([fourth, fifth].map(token => post(token, { action: 'join', cycle: 2, teamId: 'a' })))
  assert.deepEqual(competing.map(result => result.status).sort(), [200, 409])
  assert.equal((await view(captainA)).teams[0].members.length, 2)
})

test('configurable card counts reveal new candidates without replaying a draw', async t => {
  const { post, view, admin, captainA } = await recruitmentFixture(t, 'card_recruitment', [4, 5])
  for (const id of ['sixth', 'seventh', 'eighth', 'ninth']) data.User.push({ id, name: id, role: 'player', status: 'active' })
  await post(admin, { action: 'start', cardLimit: 2 })
  const first = await post(captainA, { action: 'draw', cycle: 1, expectedDraws: 0 })
  assert.equal(first.json.data.myCard.length, 3)
  const retry = await post(captainA, { action: 'draw', cycle: 1, expectedDraws: 0 })
  assert.deepEqual(retry.json.data.myCard, first.json.data.myCard)
  const second = await post(captainA, { action: 'draw', cycle: 1, expectedDraws: 1 })
  assert.equal(new Set(second.json.data.myCard.map(person => person.id)).size, 6)
  assert.equal((await view(captainA)).canDrawCard, false)
  assert.equal((await post(captainA, { action: 'draw', cycle: 1, expectedDraws: 2 })).status, 409)
})

test('flip recruitment uses live intentions, keeps drawn players reserved and admits selections immediately', async t => {
  const { request, post, view, admin, captainA, captainB, third, fourth, roundId } = await recruitmentFixture(t, 'flip_recruitment', [2, 3])
  data.Season[0].currentStage = 'preparation'
  data.Round.find(round => round.id === roundId).teamReleased = false
  const initial = await view(third)
  assert.equal(initial.phase, 'setup')
  assert.equal(initial.flip.cardsPerDraw, 3)
  assert.equal(initial.flip.canEditIntentions, true)
  assert.deepEqual(Object.keys(initial.flip.myIntentions), ['a', 'b'])
  assert.ok(Object.values(initial.flip.myIntentions).every(value => typeof value === 'boolean'))
  assert.deepEqual((await view(third)).flip.myIntentions, initial.flip.myIntentions)
  assert.equal(initial.flip.intentions, undefined)
  assert.deepEqual(initial.flip.hands, [])
  assert.equal((await view(captainA)).flip.myIntentions, undefined)
  assert.equal((await view(admin)).flip.intentions.length, 3)
  assert.equal((await post(third, { action: 'randomize-intentions', targetPlayerId: 'fourth' })).status, 403)
  assert.equal((await post(third, { action: 'randomize-intentions' })).status, 200)

  const set = (teamId, targetPlayerId, willing) => post(admin, { action: 'set-intention', teamId, targetPlayerId, willing })
  for (const id of ['third', 'fourth', 'fifth']) {
    assert.equal((await set('a', id, id !== 'fifth')).status, 200)
    assert.equal((await set('b', id, true)).status, 200)
  }
  assert.equal((await post(admin, { action: 'set-cards-per-draw', cardsPerDraw: 0 })).status, 400)
  assert.equal((await post(admin, { action: 'set-cards-per-draw', cardsPerDraw: 2 })).status, 200)
  assert.equal((await post(admin, { action: 'start', cycle: 0 })).status, 409)

  data.Season[0].currentStage = 'concurrent'
  data.Round.find(round => round.id === roundId).teamReleased = true
  assert.equal((await post(admin, { action: 'start', cycle: 0 })).status, 200)
  const draw = (token, teamId, cycle = 1) => post(token, { action: 'draw-cards', teamId, cycle })
  const decide = (token, teamId, playerId, cycle = 1) => post(token, { action: 'decide-card', teamId, playerId, cycle })
  assert.equal((await draw(third, 'a')).status, 403)
  assert.equal((await draw(captainA, 'b')).status, 403)
  const first = (await draw(captainA, 'a')).json.data.flip.hands[0]
  assert.equal(first.order, 1)
  assert.deepEqual(first.cards.map(person => person.id).sort(), ['fourth', 'third'])
  assert.deepEqual((await draw(captainA, 'a')).json.data.flip.hands[0], first)
  assert.equal((await view(captainB)).flip.hands.length, 1)
  assert.equal((await view(captainB)).flip.hands[0].available, undefined)
  assert.equal((await decide(captainA, 'a', 'fifth')).status, 400)
  assert.equal((await post(third, { action: 'set-intention', teamId: 'a', willing: false })).status, 200)
  assert.equal((await decide(admin, 'a', 'third')).status, 200)
  assert.equal((await view(third)).myTeamId, 'a')
  assert.equal((await decide(captainA, 'a', 'fourth')).status, 409)
  assert.equal((await post(admin, { action: 'set-cards-per-draw', cycle: 1, cardsPerDraw: 1 })).status, 200)

  const second = (await draw(admin, 'b')).json.data.flip.hands[1]
  assert.equal(second.order, 2)
  assert.deepEqual(second.cards.map(person => person.id), ['fifth'])
  const review = (await decide(captainB, 'b', '')).json.data
  assert.equal(review.phase, 'review')
  assert.equal(review.flip.hands[0].cards[0].id, 'fifth')
  assert.deepEqual(review.history[0].results.map(result => result.player.id), ['third'])
  assert.equal((await post(admin, { action: 'finish', cycle: 1, autoFill: true })).status, 409)

  assert.equal((await post(admin, { action: 'repeat', cycle: 1, cardsPerDraw: 2 })).status, 200)
  assert.equal((await draw(captainB, 'b')).status, 409)
  const next = (await draw(captainB, 'b', 2)).json.data.flip.hands[0]
  assert.deepEqual(next.cards.map(person => person.id).sort(), ['fifth', 'fourth'])
  assert.equal((await decide(captainB, 'b', 'fourth', 2)).json.data.phase, 'review')
  assert.equal((await view(fourth)).myTeamId, 'b')
  assert.equal((await post(admin, { action: 'repeat', cycle: 2 })).status, 200)
  assert.equal((await draw(captainB, 'b', 3)).status, 200)
  assert.equal((await decide(captainB, 'b', 'fifth', 3)).json.data.phase, 'review')
  assert.equal((await post(admin, { action: 'finish', cycle: 3 })).json.data.phase, 'completed')
  assert.equal((await request('/concurrent/release-status?roundId=round-2', { token: captainA })).json.data.recruitmentComplete, true)
  assert.equal(data.RoundTeamMember.length, 5)
})

test('concurrent flip draws consume one shared pool and support an empty hand', async t => {
  const { post, view, admin, captainA, captainB } = await recruitmentFixture(t, 'flip_recruitment', [2, 3])
  for (const teamId of ['a', 'b']) {
    for (const targetPlayerId of ['third', 'fourth', 'fifth']) {
      await post(admin, { action: 'set-intention', teamId, targetPlayerId, willing: true })
    }
  }
  assert.equal((await post(admin, { action: 'start', cycle: 0 })).status, 200)
  const deals = await Promise.all([[captainA, 'a'], [captainB, 'b']].map(([token, teamId]) =>
    post(token, { action: 'draw-cards', teamId, cycle: 1 })))
  assert.deepEqual(deals.map(result => result.status), [200, 200])
  const hands = (await view(admin)).flip.hands.sort((a, b) => a.order - b.order)
  assert.deepEqual(hands.map(hand => [hand.order, hand.cards.length]), [[1, 3], [2, 0]])
  assert.equal(new Set(hands.flatMap(hand => hand.cards.map(person => person.id))).size, 3)
  const pass = teamId => post(admin, { action: 'decide-card', teamId, cycle: 1, playerId: '' })
  assert.equal((await pass(hands[1].teamId)).json.data.phase, 'collect')
  assert.equal((await pass(hands[0].teamId)).json.data.phase, 'review')
  assert.equal((await view(admin)).results.length, 0)
})

test('legacy rounds move references before removal and preserve ambiguous duplicates', async () => {
  resetFixtures()
  data.Round.push(
    { _id: 1, id: 'canonical', seasonId: 'season', index: 1 },
    { _id: 2, id: 'legacy', seasonId: 'season', roundIndex: 1 },
    { _id: 3, id: 'other', seasonId: 'season', index: 2 },
    { _id: 4, id: 'conflict', seasonId: 'season', roundIndex: 2 }
  )
  data.TrainingStatus.push({ id: 'move', roundId: 'legacy' })
  data.RoundDraft.push({ id: 'a', roundId: 'other' }, { id: 'b', roundId: 'conflict' })

  assert.deepEqual(await migrateLegacyRounds(), { migrated: 1, conflicts: 1 })
  assert.equal(data.TrainingStatus[0].roundId, 'canonical')
  assert.ok(!data.Round.some(row => row.id === 'legacy'))
  assert.ok(data.Round.some(row => row.id === 'conflict'))
  assert.equal(data.RoundDraft[1].roundId, 'conflict')
  assert.deepEqual(await migrateLegacyRounds(), { migrated: 0, conflicts: 1 })
})
