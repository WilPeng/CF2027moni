const assert = require('node:assert/strict')
const test = require('node:test')
const { planTeamSetup } = require('../src/services/teamSetupService')
const { poolSlotFilter, choiceDelta, roundDrawLimit } = require('../src/services/trainingMutationService')

test('normal team configuration retains team identity, captain, and members', () => {
  const team = { id: 'team-1', name: '一队', index: 1, captainId: 'p1', locked: true }
  const plan = planTeamSetup([team], [{ teamId: team.id, playerId: 'p1' }], new Set(), [2, 1])
  assert.equal(plan.retained[0].team, team)
  assert.equal(plan.retained[1].team, undefined)
  assert.deepEqual(plan.removed, [])
})

test('team setup rejects lowering capacity below membership or removing a used team', () => {
  const teams = [{ id: 'a', name: '一队', index: 1 }, { id: 'b', name: '二队', index: 2 }]
  assert.match(planTeamSetup(teams, [{ teamId: 'a' }, { teamId: 'a' }], new Set(), [1, 1]).error, /超过新容量/)
  assert.match(planTeamSetup(teams, [], new Set(['b']), [2]).error, /无法直接移除/)
  assert.deepEqual(planTeamSetup(teams, [], new Set(), [2]).removed, [teams[1]])
})

test('team setup PUT changes configuration without clearing existing relations', async (t) => {
  const db = require('../src/config/db')
  const Round = require('../src/models/Round')
  const Team = require('../src/models/RoundTeam')
  const Member = require('../src/models/RoundTeamMember')
  const Application = require('../src/models/TeamApplication')
  const Invite = require('../src/models/TeamInvite')
  const TeamSong = require('../src/models/TeamSong')
  const helpers = require('../src/utils/helpers')

  const round = new Round({ id: 'round-id', index: 1 })
  const team = new Team({ id: 'existing-id', index: 1, roundId: round.id, name: '第一队', captainId: 'p1', locked: true })
  t.mock.method(helpers, 'logAction', async () => {})
  t.mock.method(Round, 'findOne', async () => round)
  t.mock.method(Team, 'find', async () => [team])
  t.mock.method(Member, 'find', async () => [{ teamId: team.id, playerId: 'p1' }])
  for (const model of [Application, Invite, TeamSong]) t.mock.method(model, 'find', async () => [])
  t.mock.method(Member, 'deleteMany', async () => assert.fail('队伍配置不应删除成员'))
  let teamWrites
  t.mock.method(db, 'getCollection', name => {
    if (name === 'User') return {
      countDocuments: async filter => {
        assert.deepEqual(filter, { role: { $ne: 'admin' }, status: { $ne: 'eliminated' } })
        return 2
      }
    }
    if (name === 'RoundTeam') return { bulkWrite: async writes => { teamWrites = writes } }
    assert.equal(name, 'Round')
    return { updateOne: async () => {} }
  })

  const router = require('../src/routes/teams')
  const handler = router.stack.find(layer => layer.route?.path === '/setup' && layer.route.methods.put).route.stack.at(-1).handle
  const response = { status(code) { this.statusCode = code; return this }, json(result) { this.result = result } }
  await handler({ method: 'PUT', body: { roundId: round.id, teamCount: 1, teamSizes: [2] }, user: { userId: 'admin' } }, response)

  assert.equal(response.result.success, true)
  assert.deepEqual(response.result.data[0].memberIds, ['p1'])
  assert.equal(response.result.data[0].captainId, 'p1')
  assert.equal(teamWrites.length, 1)
  assert.equal(teamWrites[0].updateOne.filter.id, team.id)
  assert.equal(teamWrites[0].updateOne.update.$set.maxMembers, 2)
  assert.equal(Object.hasOwn(teamWrites[0].updateOne.update.$set, 'captainId'), false)
})

test('legacy record reversal releases only its matching pool slot', () => {
  const ids = ['canonical-round-id', 'round-1']
  assert.equal(poolSlotFilter({ playerId: 'player', cardId: 'card' }, ids), null)
  assert.deepEqual(poolSlotFilter({ playerId: 'player', cardId: 'card', cardIndex: 5 }, ids), {
    roundId: { $in: ids }, index: 5, cardId: 'card', drawnBy: 'player'
  })
})

test('training routes enforce ownership and count repeated slot and choice submissions once', async (t) => {
  const db = require('../src/config/db')
  const Round = require('../src/models/Round')
  const Season = require('../src/models/Season')
  const User = require('../src/models/User')
  const Pool = require('../src/models/TrainingCardPool')
  const Record = require('../src/models/TrainingRecord')
  const Status = require('../src/models/TrainingStatus')
  const OperationLog = require('../src/models/OperationLog')

  const round = new Round({ id: 'round-id', index: 1, trainingReleased: true })
  const attrs = { vocal: 30, dance: 30, charm: 30 }
  const poolSlot = { id: 'pool-1', index: 1, cardId: 'card', cardName: '自选', cardType: 'self_select', effect: { selfSelect: 5 }, perPersonDrawCount: 1 }
  const secondSlot = { ...poolSlot, id: 'pool-2', index: 2, drawnBy: null }
  const records = []
  let finished = false
  let currentRound = 1

  t.mock.method(Round, 'findOne', async () => round)
  t.mock.method(Season, 'findOne', async () => ({ currentRound }))
  t.mock.method(User, 'findOne', async ({ id }) => ({ id, name: id, role: 'player', status: 'active', attributes: { ...attrs } }))
  t.mock.method(User, 'find', async () => [{ id: 'p1' }])
  t.mock.method(Pool, 'findOne', async ({ index }) => index === 2 ? secondSlot : poolSlot)
  t.mock.method(Pool, 'find', async () => [poolSlot, secondSlot])
  t.mock.method(Pool, 'countDocuments', async () => Number(!poolSlot.drawnBy) + Number(!secondSlot.drawnBy))
  t.mock.method(Record, 'find', async () => records)
  t.mock.method(Record, 'findOne', async ({ id }) => records.find(record => record.id === id))
  t.mock.method(Record.prototype, 'save', async function save() {
    if (!records.includes(this)) records.push(this)
    return this
  })
  t.mock.method(Status, 'findOne', async () => finished ? { finished: true } : null)
  t.mock.method(OperationLog.prototype, 'save', async () => {})
  t.mock.method(db, 'getCollection', name => {
    if (name === 'Round') {
      return { updateOne: async (_filter, update) => Object.assign(round, update.$set) }
    }
    if (name === 'TrainingCardPool') {
      return { findOneAndUpdate: async (filter, update) => {
        const slot = filter.index === 2 ? secondSlot : poolSlot
        if (slot.drawnBy) return null
        return Object.assign(slot, update.$set)
      } }
    }
    assert.equal(name, 'User')
    return { findOneAndUpdate: async (_filter, pipeline) => {
      for (const key of ['vocal', 'dance', 'charm']) {
        attrs[key] += pipeline[0].$set.attributes.$mergeObjects[1][key].$add[1]
      }
      return { attributes: { ...attrs } }
    } }
  })

  const router = require('../src/routes/training')
  async function request(path, actor, body, role = 'player') {
    const stack = router.stack.find(layer => layer.route?.path === path).route.stack
    const response = { statusCode: 200, status(code) { this.statusCode = code; return this }, json(result) { this.result = result } }
    const req = { body, query: body, user: { userId: actor, role } }
    if (path === '/card-display') {
      let allowed = false
      stack.at(-2).handle(req, response, () => { allowed = true })
      if (!allowed) return response
    }
    await stack.at(-1).handle(req, response)
    return response
  }

  const data = { roundId: round.id, slotIndex: 1 }
  const defaultPool = (await request('/pool', 'p1', data)).result.data
  assert.deepEqual(defaultPool.display, { mode: 'fixed', cardCount: 10 })
  const fixedDisplay = { mode: 'fixed', cardCount: 1 }
  assert.equal((await request('/card-display', 'p1', { ...data, ...fixedDisplay })).statusCode, 403)
  assert.equal((await request('/card-display', 'admin', { ...data, ...fixedDisplay, cardCount: 51 }, 'admin')).statusCode, 400)
  assert.deepEqual((await request('/card-display', 'admin', { ...data, ...fixedDisplay }, 'admin')).result.data, fixedDisplay)
  assert.equal((await request('/pool', 'p1', { ...data, sample: '2' })).result.data.cards.length, 1)
  assert.equal((await request('/pool', 'admin', data, 'admin')).result.data.cards.length, 2)

  assert.equal((await request('/pool/draw', 'p2', { ...data, playerId: 'p1' })).statusCode, 403)
  const [draw, retry] = await Promise.all([request('/pool/draw', 'p1', data), request('/pool/draw', 'p1', data)])
  assert.equal(draw.result.data.recordId, retry.result.data.recordId)
  assert.equal(draw.result.data.remainingDraws, 0)
  assert.equal(records.length, 1)
  assert.equal((await request('/pool/draw', 'p1', { ...data, slotIndex: 2 })).result.code, 'DRAW_LIMIT_REACHED')

  const choice = { recordId: draw.result.data.recordId, selectedAttr: 'dance' }
  assert.equal((await request('/apply-self-select', 'p2', choice)).statusCode, 403)
  await Promise.all([request('/apply-self-select', 'p1', choice), request('/apply-self-select', 'p1', choice)])
  assert.deepEqual(attrs, { vocal: 30, dance: 35, charm: 30 })
  assert.equal((await request('/apply-self-select', 'p1', { ...choice, selectedAttr: 'vocal' })).statusCode, 409)

  finished = true
  assert.equal((await request('/pool/draw', 'p3', { ...data, slotIndex: 2 })).result.code, 'TRAINING_FINISHED')
  currentRound = 2
  assert.equal((await request('/pool/draw', 'p3', { ...data, slotIndex: 2 })).result.code, 'TRAINING_NOT_RELEASED')

  currentRound = 1
  finished = false
  const quota = { roundId: round.id, drawsPerPlayer: 2 }
  assert.equal((await request('/round-quota', 'admin', { ...quota, drawsPerPlayer: 3 }, 'admin')).result.code, 'QUOTA_EXCEEDS_POOL')
  assert.equal((await request('/round-quota', 'admin', quota, 'admin')).result.data.drawsPerPlayer, 2)
  const fixedPool = (await request('/pool', 'p1', data)).result.data
  assert.equal(fixedPool.perPersonDrawCount, 2)
  assert.deepEqual(fixedPool.cards.map(card => card.index), [2])
  assert.equal(fixedPool.cards[0].card, null)

  const personalDisplay = { mode: 'player', cardCount: 1 }
  assert.deepEqual((await request('/card-display', 'admin', { ...data, ...personalDisplay }, 'admin')).result.data, personalDisplay)
  const personalPool = (await request('/pool', 'p1', { ...data, sample: '2' })).result.data
  assert.deepEqual(personalPool.cards.map(card => card.index), [1, 2])
  assert.deepEqual((await request('/pool', 'p1', { ...data, sample: '-1' })).result.data.cards.map(card => card.index), [2])
  const focus = { mode: 'focus', value: 3, attributes: ['vocal', 'charm'] }
  secondSlot.effect = { dance: 1, attributeChoice: focus }
  const newDraw = await request('/pool/draw', 'p1', { ...data, slotIndex: 2 })
  assert.deepEqual(newDraw.result.data.pendingChoice, focus)
  assert.deepEqual((await request('/pool', 'p1', { ...data, sample: '2' })).result.data.cards[1].pendingChoice, focus)
  assert.deepEqual(attrs, { vocal: 30, dance: 35, charm: 30 })
  assert.equal((await request('/finish', 'p1', data)).result.code, 'PENDING_SELF_SELECT')
  const focusChoice = { recordId: newDraw.result.data.recordId, selectedAttr: 'dance' }
  assert.equal((await request('/apply-self-select', 'p1', focusChoice)).result.code, 'CHOICE_NOT_ALLOWED')
  const selected = await request('/apply-self-select', 'p1', { ...focusChoice, selectedAttr: 'charm' })
  assert.deepEqual(selected.result.data.attrDelta, { vocal: -3, dance: -2, charm: 6 })
  assert.deepEqual(attrs, { vocal: 27, dance: 33, charm: 36 })
  assert.equal((await request('/round-quota', 'admin', { ...quota, drawsPerPlayer: 1 }, 'admin')).result.code, 'QUOTA_BELOW_USED')
  assert.equal((await request('/pool', 'p1', { ...data, sample: '2' })).result.data.cards[1].pendingChoice, null)
})

test('round limits retain existing pool and season defaults, and selected multipliers affect one attribute', () => {
  const pool = { perPersonDrawCount: 4 }
  const season = { trainingDrawsPerPlayer: 3 }
  assert.equal(roundDrawLimit({ trainingDrawsPerPlayer: 2 }, pool, season), 2)
  assert.equal(roundDrawLimit({}, pool, season), 4)
  assert.equal(roundDrawLimit({}, null, season), 3)
  assert.deepEqual(choiceDelta({ mode: 'multiply', value: 1.5 }, 'dance', { vocal: 10, dance: 31, charm: 28 }), { dance: 16 })
})
