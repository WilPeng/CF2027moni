const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')

const binary = process.env.SF_TEST_MONGOD_BINARY

test('two players claim initial attributes and complete training, performance and audience release', {
  skip: !binary,
  timeout: 60_000,
}, async t => {
  const { MongoMemoryServer } = require('mongodb-memory-server')
  const mongo = await MongoMemoryServer.create({
    binary: { systemBinary: binary },
    instance: { ip: '127.0.0.1', dbName: 'shengfeng_tests' },
  })
  const adminCode = randomUUID()
  process.env.MONGODB_URI = mongo.getUri('shengfeng_tests')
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
  const base = 'http://127.0.0.1:' + started.server.address().port + '/api/shengfeng2027'

  async function request(path, { token, body, method = body === undefined ? 'GET' : 'POST', status = 200 } = {}) {
    const response = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const payload = await response.json()
    assert.equal(response.status, status, method + ' ' + path + ': ' + (payload.code || payload.error || ''))
    return payload
  }

  const admin = (await request('/auth/login', { body: { code: adminCode } })).token
  const players = []
  for (const name of ['甲', '乙']) {
    const loginCode = randomUUID()
    const { data } = await request('/users', { token: admin, body: { name, loginCode }, status: 201 })
    const login = await request('/auth/login', { body: { code: loginCode } })
    assert.equal(login.data.loginCode, undefined)
    players.push({ id: data.id, token: login.token })
  }
  const [first, second] = players
  const sharedCode = randomUUID()
  await request('/login-accounts', {
    token: admin,
    body: { name: '双身份测试账户', loginCode: sharedCode, playerIds: [first.id, second.id] },
    status: 201
  })
  const firstAccess = await request('/auth/login', { body: { code: sharedCode } })
  assert.equal(firstAccess.data.id, first.id)
  first.token = firstAccess.token
  const anotherSession = await request('/auth/login', { body: { code: sharedCode } })
  const { data: switched } = await request('/auth/switch-player', {
    token: anotherSession.token, body: { playerId: second.id }
  })
  assert.equal(switched.user.id, second.id)
  second.token = switched.token
  const { data: directory } = await request('/users?page=1&pageSize=50', { token: first.token })
  assert.ok(directory.list.every(person => !Object.hasOwn(person, 'loginCode')))

  const initialPath = '/season/initial-attributes'
  const claimPath = initialPath + '/claim'
  const initialSettings = (await request(initialPath, { token: admin })).data
  assert.equal(initialSettings.total, 2)
  assert.equal(initialSettings.config.enabled, false)
  await request(claimPath, { token: first.token, body: {}, status: 409 })

  const randomRule = {
    ...initialSettings.config,
    enabled: true,
    ranges: { vocal: { min: 40, max: 42 }, dance: { min: 60, max: 60 }, charm: { min: 80, max: 82 } }
  }
  const saveRule = { token: admin, method: 'PUT', body: randomRule }
  await request(initialPath, { ...saveRule, token: first.token, status: 403 })
  await request(initialPath, {
    ...saveRule, body: { ...randomRule, ranges: { ...randomRule.ranges, vocal: { min: 42, max: 40 } } }, status: 400
  })
  const { data: randomSettings } = await request(initialPath, saveRule)
  const { data: pending } = await request(initialPath, { token: first.token })
  assert.equal(pending.open, true)
  assert.equal(pending.claim, null)
  assert.equal(pending.rerolls, 3)
  assert.equal(pending.version, randomSettings.config.version)
  await request(claimPath, { token: admin, body: { version: pending.version }, status: 403 })

  const claimRequest = { token: first.token, body: { version: pending.version, userId: second.id } }
  const [firstResult, retryResult] = await Promise.all([
    request(claimPath, claimRequest), request(claimPath, claimRequest)
  ])
  assert.deepEqual(firstResult.data, retryResult.data)
  const { vocal, dance, charm } = firstResult.data.draw.attributes
  assert.ok(vocal >= 40 && vocal <= 42)
  assert.equal(dance, 60)
  assert.ok(charm >= 80 && charm <= 82)
  let firstDraw = firstResult.data
  for (let used = 0; used < 3; used++) {
    firstDraw = (await request(initialPath + '/reroll', {
      token: first.token, body: { drawId: firstResult.data.draw.id, digit: 3, used }
    })).data
  }
  assert.equal(firstDraw.draw, null)
  assert.equal(firstDraw.claim.attributes.vocal, vocal)
  assert.equal(firstDraw.claim.attributes.charm, charm)
  assert.equal(Math.floor(firstDraw.claim.attributes.dance / 10), 6)
  assert.equal((await request(initialPath, { token: second.token })).data.claim, null)

  const fixedRule = {
    ...randomSettings.config, mode: 'fixed', rerolls: 0,
    ranges: { vocal: { min: 0, max: 0 }, dance: { min: 55, max: 55 }, charm: { min: 70, max: 70 } }
  }
  const { data: fixedSettings } = await request(initialPath, { ...saveRule, body: fixedRule })
  await request(claimPath, { token: second.token, body: { version: pending.version }, status: 409 })
  const { data: secondResult } = await request(claimPath, { token: second.token, body: { version: fixedSettings.config.version } })
  assert.deepEqual(secondResult.attributes, { vocal: 0, dance: 55, charm: 70 })
  assert.equal((await request(initialPath, { token: admin })).data.claimed, 2)

  const roundId = 'round-1'
  const configuration = { roundId, teamCount: 1, teamSizes: [2], groupingMode: 'captain' }
  const { data: teams } = await request('/teams/setup', { token: admin, method: 'PUT', body: configuration })
  const teamId = teams[0].id
  for (const player of players) {
    await request('/teams/' + teamId + '/members/add', { token: admin, body: { playerId: player.id } })
  }
  await request('/teams/setup', { token: admin, method: 'PUT', body: { ...configuration, teamNames: ['回归测试队'] } })
  const { data: savedTeams } = await request('/teams?roundId=' + roundId, { token: admin })
  assert.equal(savedTeams[0].id, teamId)
  assert.deepEqual(savedTeams[0].members.map(member => member.playerId).sort(), players.map(player => player.id).sort())
  const captainPath = '/teams/' + teamId + '/captain'
  await request(captainPath, { token: admin, body: { roundId, playerId: first.id, expectedCaptainId: null } })
  await request(captainPath, { token: admin, body: { roundId, playerId: second.id, expectedCaptainId: null }, status: 409 })
  const { data: captainRecords } = await request('/captain/current?roundId=' + roundId, { token: admin })
  assert.equal(captainRecords[0].playerId, first.id)
  await request(captainPath, { token: admin, body: { roundId, playerId: '', expectedCaptainId: first.id } })
  const { data: clearedTeams } = await request('/teams?roundId=' + roundId, { token: admin })
  assert.equal(clearedTeams[0].captainId, null)
  assert.equal(clearedTeams[0].members.length, 2)

  const { data: song } = await request('/songs', {
    token: admin, body: { name: '曲目 [测试]', artist: '测试歌手', baseVocal: 0, baseDance: 0 },
  })
  const { data: songPage } = await request('/songs?page=1&pageSize=1&keyword=' + encodeURIComponent('[测试]'), { token: admin })
  assert.equal(songPage.total, 1)
  assert.equal(songPage.list[0].baseVocal, 0)
  await request('/songs/round/batch', { token: admin, body: { roundId, songs: [{ songId: song.id }] } })
  await request('/songs/team-songs', { token: admin, body: { roundId, assignments: [{ teamId, songId: song.id }] } })
  await request('/season/set', { token: admin, body: { round: 1, stage: 'concurrent' } })
  const { data: card } = await request('/training/cards', {
    token: admin, body: { name: '固定自主特训', type: 'normal', effect: { selfSelect: 5 } },
  })
  const pool = { roundId, perPersonDrawCount: 2, counts: [{ cardId: card.id, count: 4 }] }
  await request('/training/pool/setup', { token: admin, body: pool })
  await request('/concurrent/release', { token: admin, body: { roundId, action: 'training', released: true } })
  const initial = (await request('/auth/me', { token: first.token })).data.attributes.vocal
  assert.equal(initial, vocal)
  const draw = { token: first.token, body: { roundId, slotIndex: 1 } }
  const { data: record } = await request('/training/pool/draw', draw)
  assert.equal(record.remainingDraws, 1)
  const { data: retried } = await request('/training/pool/draw', draw)
  assert.equal(retried.recordId, record.recordId)
  const choice = { token: first.token, body: { recordId: record.recordId, selectedAttr: 'vocal' } }
  await request('/training/apply-self-select', choice)
  await request('/training/apply-self-select', choice)
  assert.equal((await request('/auth/me', { token: first.token })).data.attributes.vocal, initial + 5)
  const { data: afterTraining } = await request(claimPath, claimRequest)
  assert.deepEqual(afterTraining.claim, firstDraw.claim)
  assert.equal(afterTraining.attributes.vocal, initial + 5)
  assert.equal((await request(initialPath, { token: second.token })).data.open, false)
  await request('/training/pool/setup', { token: admin, body: pool, status: 409 })
  await request('/training/finish-status/set', { token: admin, body: { roundId, playerId: second.id, finished: true } })
  const { data: batchTraining } = await request('/training/auto-complete-all', { token: admin, body: { round: 1, batchMode: 'fill' } })
  assert.equal(batchTraining.totalDraws, 1)
  assert.equal(batchTraining.skippedCount, 1)
  assert.equal(batchTraining.results[0].playerId, first.id)
  const { data: repeatedBatch } = await request('/training/auto-complete-all', { token: admin, body: { round: 1, batchMode: 'fill' } })
  assert.equal(repeatedBatch.totalDraws, 0)

  const filmPath = '/performance/rehearsal-films?roundId=' + roundId
  const filmPreviewPath = '/performance/rehearsal-films/admin-preview?roundId=' + roundId
  const filmLibraryPath = '/performance/rehearsal-films/library?scope=2&keyword=' + encodeURIComponent('奶茶')
  await request(filmPath, { status: 401 })
  assert.deepEqual((await request(filmPath, { token: first.token })).data.films, [])
  await request(filmPreviewPath, { token: first.token, status: 403 })
  await request(filmLibraryPath, { token: first.token, status: 403 })
  const { data: localPreview } = await request(filmPreviewPath, { token: admin })
  assert.equal(localPreview.teamShowEnabled, true)
  assert.equal(localPreview.films[0].teamId, teamId)
  assert.ok(localPreview.films[0].scenes.every(scene => scene.source.id && scene.source.conditions.length))
  const { data: library } = await request(filmLibraryPath, { token: admin })
  assert.ok(library.libraryTotal >= 5000 && library.total > library.pageSize)
  assert.ok(library.items.every(item => item.castLabel === '双人' && item.conditions.length && item.text.includes('【队员甲】')))
  const { data: secondLibraryPage } = await request(filmLibraryPath + '&page=2', { token: admin })
  assert.equal(secondLibraryPage.page, 2)
  assert.ok(secondLibraryPage.items.every(item => !library.items.some(firstPageItem => firstPageItem.id === item.id)))

  const formatPath = '/performance/show-format?roundId=' + roundId
  const showKinds = ['team_show', 'x_show', 'pre_show', 'pk_show']
  const configureShow = (revision, enabledKind) => request(formatPath, {
    token: admin, method: 'PUT', body: {
      revision,
      shows: showKinds.map(kind => ({
        kind, enabled: kind === enabledKind, scoreSource: 'simulated',
        includeScore: true, winnerBonus: 0, tieAward: 'all', entries: []
      }))
    }
  })
  await request('/season/set', { token: admin, body: { round: 1, stage: 'preparation' } })
  const { data: teamFormat } = await configureShow(0, 'team_show')
  assert.equal((await request(filmPreviewPath, { token: admin })).data.films.length, 1)
  const { data: otherFormat } = await configureShow(teamFormat.revision, 'x_show')
  assert.deepEqual((await request(filmPath, { token: first.token })).data.films, [])
  assert.deepEqual((await request(filmPreviewPath, { token: admin })).data, { teamShowEnabled: false, films: [] })
  await request(formatPath, { token: admin, method: 'DELETE', body: { revision: otherFormat.revision } })
  await request('/season/set', { token: admin, body: { round: 1, stage: 'concurrent' } })

  await request('/concurrent/release', { token: admin, body: { roundId, action: 'performance', released: true } })
  const { data: beforeStage } = await request(filmPath, { token: first.token })
  assert.equal(beforeStage.myTeamId, teamId)
  assert.equal(beforeStage.films[0].songName, song.name)
  assert.deepEqual(beforeStage.films[0].scenes, localPreview.films[0].scenes.map(({ label, text }) => ({ label, text })))
  const [opening, middle, closing] = beforeStage.films[0].scenes.map(scene => scene.label)
  assert.equal(opening, '练习室')
  assert.ok(['排练回放', '团综花絮'].includes(middle))
  assert.equal(closing, '候场')
  const score = { token: first.token, body: { roundId, players: [{ playerId: first.id, performanceValue: 0 }] } }
  await request('/performance/player-status/save', score)
  await request('/performance/player-status/save', score)
  const { players: statuses } = await request('/performance/player-status?roundId=' + roundId, { token: admin })
  assert.equal(statuses.find(player => player.playerId === first.id).performanceValue, 0)
  await request('/season/set', { token: admin, body: { round: 1, stage: 'performance' } })
  const missingRatings = await request('/performance/calculate', { token: admin, body: { roundId }, status: 409 })
  assert.equal(missingRatings.code, 'MISSING_PLAYER_RATINGS')
  const rules = { default: [{ combine: 'all', teamRating: 'D', conditions: [] }], 2: [{ combine: 'all', teamRating: 'A', conditions: [] }] }
  await request('/performance/team-rating-rules', { token: admin, method: 'PUT', body: { roundId, rules } })
  const { data: savedRules } = await request('/performance/team-rating-rules?roundId=' + roundId, { token: admin })
  assert.deepEqual(savedRules.rules, rules)
  for (const player of players) {
    const body = { roundId, playerId: player.id, onlyPending: true }
    const { data: rolled } = await request('/performance/roll-rating-admin', { token: admin, body })
    const { data: repeated } = await request('/performance/roll-rating-admin', { token: admin, body })
    assert.equal(repeated.alreadyRated, true)
    assert.equal(repeated.roll, rolled.roll)
  }
  const calculation = await request('/performance/calculate', { token: admin, body: { roundId } })
  assert.deepEqual((await request(filmPath, { token: first.token })).data, beforeStage)
  assert.equal(calculation.data.teams.length, 1)
  assert.equal(calculation.data.teams[0].teamRating, 'A')
  assert.equal(calculation.data.teams[0].teamRatingRuleIndex, 1)
  const ratingRule = { scope: '2', combine: 'all', conditions: [] }
  assert.deepEqual(calculation.data.teamResults[0].teamRatingRule, ratingRule)
  const reloaded = await request('/performance/result?roundId=' + roundId, { token: admin })
  assert.deepEqual(reloaded.teamResults[0].teamRatingRule, ratingRule)
  await request('/performance/team-rating-rules', { token: admin, method: 'PUT', body: { roundId, rules }, status: 409 })
  assert.equal(calculation.data.players.length, 2)
  await request('/performance/reveal-order', { token: admin, body: { roundId, teamIds: ['other-round-team'] }, status: 409 })
  await request('/performance/reveal-order', { token: admin, body: { roundId, teamIds: [teamId] } })
  const { data: revealState } = await request('/performance/revealed-teams?roundId=' + roundId, { token: admin })
  assert.deepEqual(revealState.revealOrder, [teamId])
  assert.deepEqual(revealState.revealedTeamIds, [])
  assert.equal(calculation.data.audienceVote.totalVotes, 2000)
  const votes = await getCollection('AudienceVote').find({}).toArray()
  assert.equal(votes.length, 2000)
  const teamSongs = getCollection('TeamSong')
  const assigned = await teamSongs.findOne({ teamId })
  await teamSongs.deleteOne({ _id: assigned._id })
  await request('/performance/calculate', { token: admin, body: { roundId }, status: 409 })
  assert.equal(await getCollection('AudienceVote').countDocuments({}), 2000)
  assert.equal(await getCollection('TeamPerformance').countDocuments({}), 1)
  await teamSongs.insertOne(assigned)
  const result = await request('/audience-vote/final-ranking?roundId=' + roundId, { token: first.token })
  assert.equal(result.data?.released || false, false)
  await request('/elimination/ranking?round=1', { token: first.token, status: 403 })
  await request('/audience-vote/reveal', { token: admin, body: { roundId, action: 'open' } })
  const released = await request('/admin/audience-vote/release', { token: admin, body: { roundId } })
  assert.equal(released.data.rankings.length, 2)
  assert.equal(released.data.rankings.reduce((sum, row) => sum + row.votes, 0), 2000)

  await request('/performance/reveal-team', { token: admin, body: { roundId, teamId } })
  await request('/performance/reveal-vote-digit', { token: admin, body: { roundId, teamId, digit: 'hundreds', revealed: true } })
  await request('/performance/restart', { token: first.token, body: { roundId }, status: 403 })
  await request('/performance/restart', { token: admin, body: { roundId } })
  const { data: restartStatus } = await request('/performance/round-status?roundId=' + roundId, { token: admin })
  assert.equal(restartStatus.started, true)
  assert.equal(restartStatus.settled, false)
  assert.equal(restartStatus.released, false)
  const { data: afterRestart } = await request('/performance/revealed-teams?roundId=' + roundId, { token: admin })
  assert.deepEqual(afterRestart.revealedTeamIds, [])
  assert.deepEqual(afterRestart.revealOrder, [])
  assert.equal(await getCollection('AudienceTeamVote').countDocuments({}), 0)
  assert.equal(await getCollection('AudienceVote').countDocuments({}), 0)
  const { players: preserved } = await request('/performance/player-status?roundId=' + roundId, { token: admin })
  assert.equal(preserved.find(player => player.playerId === first.id).performanceValue, 0)
  const { data: preservedRatings } = await request('/performance/ratings?roundId=' + roundId, { token: admin })
  assert.ok(preservedRatings.list.every(player => player.rating))
  const { data: preservedRules } = await request('/performance/team-rating-rules?roundId=' + roundId, { token: admin })
  assert.deepEqual(preservedRules.rules, rules)

  const corrected = { ...rules, 2: [{ combine: 'all', teamRating: 'B', conditions: [] }] }
  await request('/performance/team-rating-rules', { token: admin, method: 'PUT', body: { roundId, rules: corrected } })
  const recalculated = await request('/performance/calculate', { token: admin, body: { roundId } })
  assert.equal(recalculated.data.teams[0].teamRating, 'B')
  assert.ok(!recalculated.data.teams[0].revealHundreds)
  const revealPath = '/audience-vote/reveal'
  const readReveal = async () => (await request(revealPath + '?roundId=' + roundId, { token: first.token })).data
  assert.deepEqual((await readReveal()).rows, [])
  await request(revealPath, { token: admin, body: { roundId, action: 'open' } })
  assert.deepEqual((await readReveal()).rows, [{ rank: 1 }, { rank: 2 }])
  const before = (await request('/audience-vote/ranking?roundId=' + roundId, { token: admin })).rankings
  assert.equal(before[0].votes, before[1].votes)
  await request(revealPath, { token: admin, body: { roundId, action: 'rank', rank: 1 } })
  assert.equal((await readReveal()).rows[0].playerName, before[0].playerName)
  assert.equal((await readReveal()).rows[0].votes, undefined)
  await request(revealPath, { token: admin, body: { roundId, action: 'votes', rank: 2, votes: 1000 } })
  assert.deepEqual((await readReveal()).rows[1], { rank: 2, playerName: before[1].playerName, teamName: before[1].teamName, votes: 1000 })
  assert.equal((await readReveal()).rows[0].votes, undefined)

  await request('/performance/restart', { token: admin, body: { roundId, resetPlayerResults: true } })
  assert.deepEqual((await readReveal()).rows, [])
  assert.equal(await getCollection('PerformanceValue').countDocuments({}), 0)
  const rerollRequired = await request('/performance/calculate', { token: admin, body: { roundId }, status: 409 })
  assert.equal(rerollRequired.code, 'MISSING_PLAYER_RATINGS')
  for (const player of players) {
    await request('/performance/roll-rating-admin', { token: admin, body: { roundId, playerId: player.id, onlyPending: true } })
  }
  await request('/performance/calculate', { token: admin, body: { roundId } })
  await request(revealPath, { token: admin, body: { roundId, action: 'open' } })
  await request('/admin/audience-vote/release', { token: admin, body: { roundId } })

  const { data: logs } = await request('/logs?page=1&pageSize=2', { token: admin })
  assert.equal(logs.list.length, 2)
  assert.ok(logs.total > logs.list.length)
  await request('/season/set', { token: admin, body: { round: 1, stage: 'elimination' } })
  const tooLate = await request('/performance/restart', { token: admin, body: { roundId }, status: 409 })
  assert.equal(tooLate.code, 'RESTART_UNAVAILABLE')
  assert.equal(await getCollection('TeamPerformance').countDocuments({}), 1)
  const { data: elimination } = await request('/elimination/manual', {
    token: admin, body: { round: 1, playerIds: [second.id] },
  })
  assert.equal(elimination.eliminatedCount, 1)
  assert.equal((await request('/auth/me', { token: second.token })).data.status, 'eliminated')
  await request('/season/set', { token: admin, body: { round: 2, stage: 'preparation' } })
  const secondRound = 'round-2'
  const { data: nextTeams } = await request('/teams/setup', { token: admin, method: 'PUT', body: { roundId: secondRound, teamCount: 1, teamSizes: [1], groupingMode: 'captain' } })
  const { data: nextRoundRules } = await request('/performance/team-rating-rules?roundId=round-2', { token: admin })
  assert.notDeepEqual(nextRoundRules.rules, rules)
  const nextTeamId = nextTeams[0].id
  await request('/teams/' + nextTeamId + '/members/add', { token: admin, body: { roundId: secondRound, playerId: first.id } })
  const showPath = '/performance/show-format'
  const shows = ['team_show', 'x_show', 'pre_show', 'pk_show'].map(kind => ({
    kind, enabled: ['x_show', 'pre_show'].includes(kind), includeScore: kind === 'x_show',
    scoreSource: kind === 'pre_show' ? 'choice' : 'simulated', gameMode: kind === 'pre_show' ? 'random' : null,
    ...(kind === 'pre_show' && { lineupStrategy: { type: 'shared' } }),
    winnerBonus: 0, tieAward: 'all', entries: ['x_show', 'pre_show'].includes(kind) ? [
      { id: 'solo', teamId: kind === 'pre_show' ? '' : nextTeamId, name: '独唱舞台', group: '全场', songId: 's001',
        playerIds: kind === 'pre_show' ? [] : [first.id], score: null }
    ] : []
  }))
  const { data: showDraft } = await request(showPath, {
    token: admin, method: 'PUT', body: {
      roundId: secondRound, revision: 0, shows, safetyRules: [{ source: 'pre_show', top: 1 }]
    }
  })
  await request('/season/set', { token: admin, body: { round: 2, stage: 'concurrent' } })
  const lineupPath = showPath + '/lineup'
  const preShowEntry = { id: 'solo', teamId: nextTeamId, playerIds: [first.id], songId: 's001' }
  const editLineup = (revision, mode, entry = preShowEntry, { token = admin, kind = 'pre_show', status = 200, workspace } = {}) =>
    request(lineupPath, { token, status, method: 'PUT', body: { roundId: secondRound, kind, revision, mode, entry, workspace } })
  const { data: initialCast } = await editLineup(showDraft.revision, 'cast')
  const { data: lineup } = await request(showPath + '?roundId=' + secondRound, { token: first.token })
  assert.equal(lineup.schedule.find(show => show.kind === 'pre_show').stages[0].gameOpen, true)
  const gameBody = { roundId: secondRound, kind: 'pre_show', stageId: 'solo', mode: 'random' }
  const { data: game } = await request(showPath + '/game', { token: first.token, body: gameBody })
  const { data: retryGame } = await request(showPath + '/game', { token: first.token, body: gameBody })
  assert.deepEqual(retryGame, game)
  await request(showPath + '/game', { token: second.token, body: gameBody, status: 403 })

  const { data: emptyCast } = await editLineup(initialCast.revision, 'cast', { ...preShowEntry, playerIds: [] })
  const { data: emptyStage } = await editLineup(emptyCast.revision, 'songs', { ...preShowEntry, songId: null })
  await request('/season/set', { token: admin, body: { round: 2, stage: 'performance' } })
  const { data: lateLineup } = await request(lineupPath + '?roundId=' + secondRound, { token: admin })
  const preShowBoard = lateLineup.shows.find(show => show.kind === 'pre_show')
  assert.equal(preShowBoard.castEditable, true)
  assert.equal(preShowBoard.songsEditable, true)
  assert.equal(preShowBoard.assignmentEditable, false)
  await editLineup(emptyStage.revision, 'cast', preShowEntry, { token: first.token, workspace: 'team', status: 409 })
  await editLineup(emptyStage.revision, 'cast', preShowEntry, { kind: 'x_show', status: 409 })
  await request(showPath + '/settle', {
    token: admin, status: 409, body: { roundId: secondRound, revision: emptyStage.revision }
  })
  const { data: restoredSong } = await editLineup(emptyStage.revision, 'songs')
  await editLineup(emptyStage.revision, 'cast', preShowEntry, { status: 409 })
  const { data: restoredCast } = await editLineup(restoredSong.revision, 'cast')
  assert.deepEqual(restoredCast.shows.find(show => show.kind === 'pre_show').entries[0].playerIds, [first.id])
  const { data: preShow } = await request(showPath + '/settle-show', {
    token: admin, body: { roundId: secondRound, revision: restoredCast.revision, kind: 'pre_show' }
  })
  await editLineup(preShow.revision, 'cast', preShowEntry, { status: 409 })
  await editLineup(preShow.revision, 'songs', preShowEntry, { status: 409 })
  const personal = preShow.stageResults[0].stages[0].members[0]
  assert.equal(personal.weightBreakdown.gameSource, 'random')
  assert.equal(personal.weightBreakdown.game, game.score / 100)
  const showAction = { roundId: secondRound, revision: preShow.revision }
  await request(showPath + '/open-reveal', { token: admin, body: { ...showAction, kind: 'pre_show' } })
  const { data: slate } = await request(showPath + '?roundId=' + secondRound, { token: first.token })
  assert.ok(slate.shows[0].stages[0].film.scenes.length >= 2)
  assert.equal(slate.shows[0].stages[0].members[0].votes, null)
  await request(showPath + '/reveal-score', {
    token: admin, body: { ...showAction, kind: 'pre_show', targetId: personal.targetId, digit: 0 }
  })
  const { data: showPreview } = await request(showPath + '/preview?roundId=' + secondRound, { token: admin })
  const { data: showSettlement } = await request(showPath + '/settle', { token: admin, body: showAction })
  assert.deepEqual(showSettlement.result, showPreview.result)
  assert.equal(showSettlement.result.shows[0].stages[0].score, showSettlement.result.shows[0].stages[0].members[0].playerScore)
  assert.equal((await request(showPath + '?roundId=' + secondRound, { token: first.token })).data.standings, null)
  await request(showPath + '/publish', { token: admin, body: { ...showAction, kind: 'all' } })
  const { data: matrix } = await request(showPath + '/matrix?kind=pre_show&page=20&roundId=' + secondRound + '&group=' + encodeURIComponent('全场'), { token: first.token })
  assert.equal(matrix.total, 1000)
  assert.equal(matrix.rows.at(-1).seatNumber, 1000)
  assert.equal(Object.hasOwn(matrix.columns[0], 'votes'), false)
  assert.equal(Object.hasOwn(matrix, 'abstentions'), false)
  const { data: showHistory } = await request('/season/history?roundId=' + secondRound, { token: first.token })
  assert.deepEqual(showHistory.showFormat.standings, showPreview.result.standings)
  assert.deepEqual(showHistory.showFormat.safeTeams[0].playerIds, [first.id])
  await request('/audience-vote/reveal', { token: admin, body: { roundId: secondRound, action: 'open' } })
  await request('/audience-vote/release', { token: admin, body: { roundId: secondRound } })
  await request('/season/set', { token: admin, body: { round: 2, stage: 'danger_confirm' } })
  await request('/elimination/danger/confirm', { token: admin, body: { round: 2, playerIds: [first.id] }, status: 400 })
  await request('/elimination/danger/confirm', { token: admin, body: { round: 2, playerIds: [] } })
  const { data: safeStatus } = await request('/elimination/danger?round=2', { token: first.token })
  assert.equal(safeStatus.confirmed, true)
  assert.deepEqual(safeStatus.queue, [])
  assert.deepEqual(safeStatus.safeTeams[0].playerIds, [first.id])
  const { data: prior } = await request('/season/history?roundId=' + roundId, { token: admin })
  assert.equal(prior.roundIndex, 1)

  await request('/season/set', { token: admin, body: { round: 1, stage: 'preparation' } })
  await request(initialPath, { ...saveRule, body: { ...fixedSettings.config, enabled: true }, status: 409 })
  await request('/season/restart', { token: admin, body: {} })
  const { data: restarted } = await request(initialPath, { token: admin })
  assert.equal(restarted.editable, true)
  assert.equal(restarted.config.enabled, false)
  assert.equal(restarted.config.mode, 'fixed')
  assert.equal(restarted.claimed, 0)
  assert.equal((await request(initialPath, { token: first.token })).data.claim, null)
  const { data: reopened } = await request(initialPath, { ...saveRule, body: { ...restarted.config, enabled: true } })
  const { data: newClaim } = await request(claimPath, { token: first.token, body: { version: reopened.config.version } })
  assert.deepEqual(newClaim.attributes, { vocal: 0, dance: 55, charm: 70 })

  await request(initialPath, { ...saveRule, body: { ...reopened.config, enabled: false } })
  await request('/season/next', { token: admin, body: {} })
  const { data: autoClaim } = await request(initialPath, { token: second.token })
  assert.equal(autoClaim.open, false)
  assert.equal(autoClaim.claim.automatic, true)
  assert.deepEqual(autoClaim.claim.attributes, autoClaim.attributes)
  for (const [key, value] of Object.entries(newClaim.attributes)) {
    assert.equal(Math.floor(autoClaim.attributes[key] / 10), Math.floor(value / 10))
    assert.notEqual(autoClaim.attributes[key] % 10, value % 10)
  }
  assert.deepEqual((await request(initialPath, { token: first.token })).data.claim, newClaim.claim)
})
