const assert = require('node:assert/strict')
const test = require('node:test')
const { buildRehearsalFilms } = require('../src/services/rehearsalFilm')
const { rehearsalSignals } = require('../src/services/rehearsalFilmRules')
const { listRehearsalFilmLibrary } = require('../src/services/rehearsalFilmLibrary')
const copy = require('../src/services/rehearsalFilmCopy')

const setup = {
  roundId: 'round-uuid',
  teams: [
    { id: 'a', index: 1, name: '一团' },
    { id: 'b', index: 2, name: '二团' },
    { id: 'c', index: 3, name: '空队' }
  ],
  members: [{ teamId: 'a', playerId: 'p1' }, { teamId: 'b', playerId: 'p2' }],
  teamSongs: [{ teamId: 'a', songId: 'song-a' }],
  songs: [{ id: 'song-a', name: '公演曲目' }],
  viewerId: 'p1'
}

function containsShot(pool, text) {
  return pool.some(entry => entry.text.replaceAll('{member}', '一位队员') === text)
}

test('the catalog contains 5,000+ distinct middle paragraphs with recorded matching conditions', () => {
  const entries = Object.values(copy).flat()
  const midCount = entries.length - copy.opening.length - copy.closing.length - copy.ready.length
  assert.ok(midCount >= 5000)
  assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length)
  const normalized = entries.map(({ text }) => text.replace(/[\p{P}\s]/gu, ''))
  assert.equal(new Set(normalized).size, entries.length)
  assert.ok(entries.filter(({ roles }) => roles.includes('member')).length > entries.length * 0.9)
  assert.ok(entries.filter(({ scope }) => scope === 'team' || scope >= 2).length > entries.length / 2)
  for (const entry of entries) {
    assert.ok(entry.appliesWhen.length)
    assert.ok(entry.appliesWhen.every(rule => rule.signal && rule.description))
    assert.ok(entry.text.length >= 30 && /[。！？][”」]?$/.test(entry.text), entry.id)
    assert.doesNotMatch(entry.text.replace(/\{(?:member|mate|third|fourth|team)\}/g, ''), /[{}]/)
    if (entry.scope !== 'team') assert.equal(entry.roles.length, entry.scope, entry.id)
    assert.doesNotMatch(entry.text, /提前锁定|排名第一|毫无悬念|评委一致|票数|晋级|淘汰/)
  }
})

test('films use applied training effects, legacy owner/effect fields, and a standby shot for unresolved choices', () => {
  const records = [
    { playerId: 'p1', effect: { vocal: 10 }, attrDelta: { dance: 1 } },
    { userId: 'p2', effect: { charm: 1 } },
    { playerId: 'no-team', attrDelta: { vocal: 200 } }
  ]
  const first = buildRehearsalFilms({ ...setup, records })
  assert.equal(first.myTeamId, 'a')
  assert.deepEqual(first.films.map(film => film.teamId), ['a', 'b'])
  assert.equal(first.films[0].songName, '公演曲目')
  assert.deepEqual([...rehearsalSignals([records[0]], 1)], ['rehearsal', 'dance'])
  assert.deepEqual([...rehearsalSignals([records[1]], 1)], ['rehearsal', 'charm'])
  assert.ok(containsShot([...copy.dance, ...copy.sliceOfLife], first.films[0].scenes[1].text))
  assert.ok(containsShot([...copy.charm, ...copy.sliceOfLife], first.films[1].scenes[1].text))
  assert.deepEqual(first, buildRehearsalFilms({ ...setup, records: [...records].reverse() }))

  const pending = { playerId: 'p2', cardType: 'self_select', effect: { selfSelect: 5 }, attrDelta: { dance: 0 } }
  const { films } = buildRehearsalFilms({ ...setup, records: [records[0], pending] })
  assert.deepEqual(films[1].scenes.map(scene => scene.label), ['候场'])
  assert.ok(containsShot(copy.ready, films[1].scenes[0].text))
})

test('a rehearsal shot can describe both gains and setbacks without exposing training data', () => {
  const gain = new Set()
  const loss = new Set()
  const contrast = new Set()
  for (let index = 1; index <= 64; index++) {
    for (const [delta, shots] of [
      [{ vocal: 10 }, gain],
      [{ vocal: -10 }, loss],
      [{ vocal: 8, dance: -4 }, contrast]
    ]) {
      const { films } = buildRehearsalFilms({
        ...setup, roundId: `round-${index}`, records: [{ playerId: 'p1', attrDelta: delta, cardName: 'private' }]
      })
      assert.deepEqual(Object.keys(films[0]), ['teamId', 'teamName', 'songName', 'scenes'])
      assert.deepEqual(Object.keys(films[0].scenes[1]), ['label', 'text'])
      shots.add(films[0].scenes[1].text)
    }
  }
  assert.ok([...gain].some(shot => loss.has(shot) && containsShot(copy.vocal, shot)))
  assert.ok([...gain].some(shot => containsShot(copy.progress, shot)))
  assert.ok([...loss].some(shot => containsShot(copy.setback, shot)))
  assert.ok([...contrast].some(shot => containsShot(copy.swing, shot)))
  assert.ok([...gain].some(shot => containsShot(copy.sliceOfLife, shot)))
  assert.ok([...loss].some(shot => containsShot(copy.sliceOfLife, shot)))
})

test('team signals count distinct members and require observed changes for at least half the team', () => {
  const delta = (playerId, dance) => ({ playerId, attrDelta: { dance } })
  const singleLoss = rehearsalSignals([delta('a', -10), delta('a', -3)], 3)
  assert.ok(singleLoss.has('setback'))
  assert.ok(!singleLoss.has('teamDown') && !singleLoss.has('teamStalled'))
  const sparse = rehearsalSignals([delta('a', -10), delta('b', -3)], 5)
  assert.ok(!sparse.has('teamDown') && !sparse.has('teamStalled'))
  const broadLoss = rehearsalSignals([delta('a', -10), delta('b', -3), delta('c', 1)], 3)
  assert.ok(broadLoss.has('teamDown') && broadLoss.has('teamStalled'))
  const smallGains = rehearsalSignals([delta('a', 1), delta('b', 2), delta('c', 0)], 3)
  assert.ok(smallGains.has('teamStalled') && !smallGains.has('teamDown'))
  const broadGain = rehearsalSignals([delta('a', 3), delta('a', 3), delta('b', 7)], 3)
  assert.ok(broadGain.has('teamRise') && !broadGain.has('teamStalled'))
})

test('rehearsal conflicts and everyday scenes can use two different teammates without leaking the roster or conditions', () => {
  const members = [...setup.members, { teamId: 'a', playerId: 'p3' }]
  const users = [{ id: 'p1', name: '岑苒' }, { id: 'p2', name: '林佑' }, { id: 'p3', name: '许暄' }]
  const records = [{ playerId: 'p1', attrDelta: { vocal: 1 } }, { playerId: 'p3', attrDelta: { dance: 1 } }]
  let showsDisagreement = false
  let showsLife = false
  for (let index = 1; index <= 64; index++) {
    const data = buildRehearsalFilms({ ...setup, roundId: `round-${index}`, members, users, records })
    const middle = data.films[0].scenes[1]
    assert.doesNotMatch(JSON.stringify(data.films[0]), /林佑|\{(?:member|mate)\}|appliesWhen|attrDelta/)
    if (middle.label === '团综花絮') showsLife = true
    const namedConflict = [copy.teamDown, copy.teamStalled].flat().some(entry =>
      entry.roles.includes('mate') && [
        entry.text.replaceAll('{member}', '岑苒').replaceAll('{mate}', '许暄'),
        entry.text.replaceAll('{member}', '许暄').replaceAll('{mate}', '岑苒')
      ].includes(middle.text)
    )
    if (namedConflict) showsDisagreement = true
    if (showsDisagreement && showsLife) break
  }
  assert.ok(showsDisagreement && showsLife)
})

test('teams with the same rehearsal context receive different available shots', () => {
  const { films } = buildRehearsalFilms({
    ...setup,
    records: setup.members.map(member => ({ playerId: member.playerId, attrDelta: { vocal: 5 } }))
  })
  assert.ok(films[0].scenes.every((scene, index) => scene.text !== films[1].scenes[index].text))
})

test('opening, story, and closing use the current team cast, with ensemble stories predominating', () => {
  const names = ['岑苒', '许暄', '晏宁', '沈俞', '梁攸', '薛遥']
  const users = names.map((name, index) => ({ id: `cast-${index}`, name }))
  const records = users.map(user => ({ playerId: user.id, attrDelta: { vocal: 1 } }))
  const scopeCounts = new Map()
  for (const teamSize of [1, 2, 3, 4, 6]) {
    const members = users.map((user, index) => ({ playerId: user.id, teamId: index < teamSize ? 'a' : 'b' }))
    let ensembleStories = 0
    for (let index = 0; index < 100; index++) {
      const input = { ...setup, roundId: `cast-round-${index}`, members, users, records }
      const { films: [film] } = buildRehearsalFilms(input)
      const middleCount = names.filter(name => film.scenes[1].text.includes(name)).length
      if (middleCount > 1) ensembleStories++
      if (teamSize === 6) scopeCounts.set(middleCount, (scopeCounts.get(middleCount) ?? 0) + 1)

      for (const scene of film.scenes) {
        assert.doesNotMatch(scene.text, /[{}]|undefined/)
        assert.ok(names.slice(0, teamSize).some(name => scene.text.includes(name)))
        assert.ok(names.slice(teamSize).every(name => !scene.text.includes(name)))
      }

      if (!index) {
        const reordered = { ...input, users: [...users].reverse(), members: [...members].reverse() }
        assert.deepEqual(buildRehearsalFilms(reordered), buildRehearsalFilms(input))
      }
    }
    if (teamSize > 1) assert.ok(ensembleStories >= 65, `${teamSize}: ${ensembleStories}`)
  }
  for (const count of [2, 3, 4, 6]) assert.ok(scopeCounts.get(count) > 5, `${count}: ${scopeCounts.get(count)}`)
})

test('ambiguous and missing display names skip roles that need a full cast', () => {
  const members = ['a1', 'a2', 'a3', 'a4'].map(playerId => ({ playerId, teamId: 'a' }))
  const records = members.map(({ playerId }) => ({ playerId, attrDelta: { dance: -3 } }))
  const users = [{ id: 'a1', name: '重复姓名' }, { id: 'a2', name: '重复姓名' }, { id: 'a3', name: '独立姓名' }]
  for (let index = 0; index < 25; index++) {
    const { films: [film] } = buildRehearsalFilms({ ...setup, roundId: `missing-${index}`, members, records, users })
    for (const scene of film.scenes) assert.doesNotMatch(scene.text, /[{}]|undefined|重复姓名、重复姓名/)
  }
})

test('heated disputes match rehearsal strain, and backstage drama can appear across outcomes', () => {
  const users = ['岑苒', '晏宁', '许暄', '沈俞'].map((name, index) => ({ id: `drama-${index}`, name }))
  const members = users.map(user => ({ playerId: user.id, teamId: 'a' }))
  for (const [amount, canShowDispute] of [[-4, true], [1, true], [8, false]]) {
    const records = users.map(user => ({ playerId: user.id, attrDelta: { vocal: amount } }))
    const counts = { dispute: 0, backstage: 0 }
    for (let index = 0; index < 120; index++) {
      const { films: [film] } = buildRehearsalFilms({
        ...setup, roundId: `drama-round-${index}`, users, members, records, includeSource: true
      })
      const middle = film.scenes[1]
      if (middle.source.id.startsWith('heatedDispute:')) {
        counts.dispute++
        assert.ok(middle.source.conditions.length > 0)
        assert.ok(users.filter(user => middle.text.includes(user.name)).length >= 2)
      }
      if (middle.source.id.startsWith('backstageDrama:')) {
        counts.backstage++
        assert.equal(middle.label, '团综花絮')
      }
    }
    assert.ok(canShowDispute ? counts.dispute > 0 : counts.dispute === 0)
    assert.ok(counts.backstage > 0)
  }
})

test('the admin library can find the new conflict topics by keyword and cast size', () => {
  const disputes = listRehearsalFilmLibrary({ category: 'heatedDispute', scope: '2', keyword: '吵架' })
  assert.ok(disputes.total >= 64)
  assert.ok(disputes.items.every(item => item.castLabel === '双人' &&
    item.text.includes('【队员甲】') && item.text.includes('【队员乙】')))
  const backstage = listRehearsalFilmLibrary({ category: 'backstageDrama', keyword: '冷战' })
  assert.ok(backstage.total >= 64)
})

test('one teammate struggles only when every other teammate clearly improved', () => {
  const delta = (playerId, vocal) => ({ playerId, attrDelta: { vocal } })
  const otherGains = [delta('a', 5), delta('b', 9), delta('c', 8)]
  const loss = [delta('d', 2), delta('d', -5)]
  assert.ok(rehearsalSignals([...otherGains, ...loss], 4).has('oneStruggling'))
  assert.ok(rehearsalSignals([delta('a', 5), delta('b', -3)], 2).has('oneStruggling'))
  assert.ok(!rehearsalSignals([...otherGains, ...loss], 5).has('oneStruggling'))
  assert.ok(!rehearsalSignals([...otherGains, delta('d', -2)], 4).has('oneStruggling'))
  assert.ok(!rehearsalSignals([delta('a', 5), delta('b', 9), delta('c', -3), ...loss], 4).has('oneStruggling'))
  assert.ok(!rehearsalSignals([delta('a', 5), delta('b', 9), delta('c', 4), ...loss], 4).has('oneStruggling'))
  const unresolvedLegacyEffect = { playerId: 'd', effect: { vocal: 0, randomOne: 6 } }
  assert.ok(!rehearsalSignals([...otherGains, ...loss, unresolvedLegacyEffect], 4).has('oneStruggling'))
})

test('long rehearsal disputes can also follow sustained draws with gains across the team', () => {
  const users = ['岑苒', '晏宁', '许暄', '沈俞'].map((name, index) => ({ id: `pressure-${index}`, name }))
  const members = users.map(user => ({ playerId: user.id, teamId: 'a' }))
  const improving = users.map(user => ({ playerId: user.id, attrDelta: { vocal: 6 } }))
  const oneFalls = [...improving.slice(0, -1), { playerId: users[3].id, attrDelta: { vocal: -5 } }]
  const sustained = [...improving, ...improving.slice(0, 2), ...improving.slice(0, 2)]
  assert.ok(!rehearsalSignals(improving, 4).has('sustainedPractice'))
  assert.ok(rehearsalSignals(sustained, 4).has('sustainedPractice'))
  for (const [records, expectedGroup] of [[oneFalls, 'oneStruggling'], [sustained, 'longDayDispute']]) {
    const groups = new Set()
    for (let index = 0; index < 60; index++) {
      const { films: [film] } = buildRehearsalFilms({
        ...setup, roundId: `pressure-round-${index}`, users, members, records, includeSource: true
      })
      groups.add(film.scenes[1].source.id.split(':', 1)[0])
    }
    assert.ok(groups.has(expectedGroup))
    assert.ok(groups.size > 1)
    if (expectedGroup === 'longDayDispute') assert.ok(!groups.has('oneStruggling'))
  }
  assert.ok(listRehearsalFilmLibrary({ category: 'longDayDispute', keyword: '关门' }).total > 0)
  assert.ok(listRehearsalFilmLibrary({ category: 'oneStruggling', scope: 'team' }).total >= 64)
})
