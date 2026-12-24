const { randomInt } = require('node:crypto')
const { FLIP_RECRUITMENT, requireRule, prepareRecruitment, sample } = require('./recruitment')
const { remaining } = require('./recruitmentProgress')

function createFlipRecruitment(round) {
  return {
    _id: round.id, roundId: round.id, roundIndex: round.index, mode: FLIP_RECRUITMENT,
    phase: 'setup', cycle: 0, cardsPerDraw: 3, intentions: {}, hands: {}, history: [], results: []
  }
}

function randomIntention() {
  return randomInt(3) < 2
}

function flipRoster({ teams, members, players }) {
  const captainIds = new Set(teams.map(team => team.captainId).filter(id => players.has(id)))
  const assigned = new Set(members.map(member => member.playerId))
  const ordinaryIds = [...players.keys()].filter(id => !captainIds.has(id))
  return {
    captainIds, ordinaryIds, assigned,
    pool: ordinaryIds.filter(id => !assigned.has(id)),
    recruiting: teams.filter(team => captainIds.has(team.captainId) && remaining(team, members) > 0)
  }
}

// Keep each initial roll across reloads, roster edits and later cycles.
function seedFlipIntentions(state, roster) {
  const { captainIds, ordinaryIds } = flipRoster(roster)
  let changed = false
  for (const id of ordinaryIds) {
    for (const captainId of captainIds) {
      const row = state.intentions[id] ??= {}
      if (Object.hasOwn(row, captainId)) continue
      row[captainId] = randomIntention()
      changed = true
    }
  }
  return changed
}

function reservedPlayers(state) {
  return new Set(Object.values(state.hands).flatMap(hand => hand.cards))
}

function eligiblePlayers(state, pool, team, reserved) {
  return pool.filter(id => !reserved.has(id) && state.intentions[id]?.[team.captainId] === true)
}

function setCardsPerDraw(state, value) {
  requireRule(Number.isSafeInteger(value) && value > 0, '每次翻牌数量须为正整数。', 400)
  state.cardsPerDraw = value
}

function updateFlipRecruitment(state, roster, actor, body, { released, intentionsOpen }) {
  const { action } = body
  const { teams, members, players } = roster
  const admin = actor.role === 'admin'
  const { captainIds, ordinaryIds, pool, recruiting } = flipRoster(roster)
  if (action === 'set-intention' || action === 'randomize-intentions') {
    requireRule(intentionsOpen && state.phase !== 'completed', '当前阶段无法修改入队意向。', 403)
    const id = admin ? body.targetPlayerId : actor.userId
    requireRule(ordinaryIds.includes(id) && (admin || body.targetPlayerId == null), '只能修改普通选手的意向。', 403)
    if (action === 'randomize-intentions') {
      for (const captainId of captainIds) state.intentions[id][captainId] = randomIntention()
    } else {
      const team = teams.find(item => item.id === body.teamId)
      requireRule(team && captainIds.has(team.captainId) && typeof body.willing === 'boolean', '请选择有效的队长和意向。', 400)
      state.intentions[id][team.captainId] = body.willing
    }
    return []
  }

  if (action === 'set-cards-per-draw' && state.phase === 'setup') {
    requireRule(admin && intentionsOpen, '只有管理员可以设置翻牌数量。', 403)
    setCardsPerDraw(state, body.cardsPerDraw)
    return []
  }

  requireRule(released, '请先在当前公演的并发行动中开放组队。')
  requireRule(body.cycle === state.cycle, '翻牌回合已变化，请刷新后再试。')

  if (action === 'start' || action === 'repeat') {
    requireRule(admin, '只有管理员可以开启翻牌回合。', 403)
    requireRule(state.phase === (action === 'start' ? 'setup' : 'review'), '当前阶段无法开启翻牌回合。')
    if (body.cardsPerDraw != null) setCardsPerDraw(state, body.cardsPerDraw)
    const { additions } = prepareRecruitment({ mode: state.mode, teams, members, players })
    const rosterWithCaptains = members.concat(additions)
    const vacancies = teams.reduce((count, team) => count + Math.max(0, remaining(team, rosterWithCaptains)), 0)
    requireRule(vacancies >= pool.length, '可招募席位不足，请检查锁队和队伍容量。')
    state.cycle++
    state.phase = pool.length ? 'collect' : 'review'
    state.hands = {}
    state.results = []
    if (!pool.length) state.history.push({ cycle: state.cycle, results: [] })
    return additions
  }
  if (action === 'set-cards-per-draw') {
    requireRule(admin && ['collect', 'review'].includes(state.phase), '当前阶段无法设置翻牌数量。', 403)
    setCardsPerDraw(state, body.cardsPerDraw)
    return []
  }
  if (action === 'finish') {
    requireRule(admin, '只有管理员可以结束组队。', 403)
    if (state.phase === 'completed') return []
    requireRule(state.phase === 'review' && pool.length === 0, '请先完成所有选手的组队。')
    state.phase = 'completed'
    return []
  }

  requireRule(action === 'draw-cards' || action === 'decide-card', '当前阶段无法提交此操作。')
  const team = teams.find(item => admin ? item.id === body.teamId : item.captainId === actor.userId)
  requireRule(team && captainIds.has(team.captainId) && (admin || body.teamId == null || body.teamId === team.id),
    '只有本队队长或管理员可以操作这副牌。', 403)
  const hand = state.hands[team.id]
  if (action === 'draw-cards' && hand) return []
  const playerId = body.playerId
  if (action === 'decide-card' && hand && hand.decision !== null) {
    requireRule(hand.decision === playerId, '本队已经确认本回合的选择。')
    return []
  }
  requireRule(state.phase === 'collect' && recruiting.includes(team), '本队当前没有可操作的招募席位。')
  if (action === 'draw-cards') {
    // The round mutation lock covers reading the pool, reserving these cards and persisting the hand.
    const cards = sample(eligiblePlayers(state, pool, team, reservedPlayers(state)), state.cardsPerDraw)
    state.hands[team.id] = { cards, order: Object.keys(state.hands).length + 1, decision: null }
    return []
  }

  requireRule(hand, '请先为本队翻牌。')
  requireRule(playerId === '' || (hand.cards.includes(playerId) && pool.includes(playerId)), '请选择本队已翻出的可用选手。', 400)
  hand.decision = playerId
  const additions = playerId ? [{ teamId: team.id, playerId }] : []
  state.results = state.results.concat(additions)
  if (pool.length === additions.length || recruiting.every(item => state.hands[item.id]?.decision != null)) {
    state.phase = 'review'
    state.history.push({ cycle: state.cycle, results: state.results })
  }
  return additions
}

function flipRecruitmentView(state, roster, actor, person, intentionsOpen) {
  const { teams, players } = roster
  const admin = actor.role === 'admin'
  const id = actor.userId
  const { ordinaryIds, assigned, pool, recruiting } = flipRoster(roster)
  const reserved = reservedPlayers(state)
  const intentionRow = playerId => Object.fromEntries(teams.flatMap(team => {
    const value = state.intentions[playerId]?.[team.captainId]
    return players.has(team.captainId) && typeof value === 'boolean' ? [[team.id, value]] : []
  }))
  const myIntentions = ordinaryIds.includes(id) ? intentionRow(id) : undefined
  return {
    cardsPerDraw: state.cardsPerDraw,
    canEditIntentions: intentionsOpen && state.phase !== 'completed' && (admin || Boolean(myIntentions)),
    myIntentions,
    intentions: admin ? ordinaryIds.map(playerId => ({
      player: person(playerId), assigned: assigned.has(playerId), teams: intentionRow(playerId)
    })) : undefined,
    hands: teams.filter(team => admin || team.captainId === id).map(team => {
      const hand = state.hands[team.id]
      const active = recruiting.includes(team)
      return {
        teamId: team.id,
        status: hand?.decision ? 'selected' : hand?.decision === '' ? 'passed'
          : !hand && !active ? 'inactive' : hand ? 'drawn' : 'waiting',
        cards: (hand?.cards || []).map(person),
        order: hand?.order,
        selectedId: hand?.decision || undefined,
        available: admin && !hand && active ? eligiblePlayers(state, pool, team, reserved).length : undefined,
        canDraw: state.phase === 'collect' && active && !hand,
        canDecide: state.phase === 'collect' && active && hand?.decision === null
      }
    })
  }
}

module.exports = { createFlipRecruitment, seedFlipIntentions, updateFlipRecruitment, flipRecruitmentView }
