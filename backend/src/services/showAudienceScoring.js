const { createHash } = require('node:crypto')
const { showGameKey } = require('./showStageGameConfig')

const SHOW_JUDGE_COUNT = 1000
const DEFAULT_VOTE_TUNING = Object.freeze({ maxCharmShare: 50, charmDivisor: null, boostPercent: 0 })
const AUDIENCE_MODES = ['approval', 'choice', 'stage_choice']
const DEFAULT_TEAM_RATING_WEIGHTS = { S: 1, A: 0.9, B: 0.8, C: 0.7, D: 0.6 }
const ATTRIBUTE_NAMES = ['vocal', 'dance', 'charm']
const ABSTAIN_ATTRIBUTE_WEIGHT = 0.4
const ABSTAIN_ATTRIBUTE_REFERENCE = 50

function clamp(value, lower, upper) {
  return Math.max(lower, Math.min(upper, value))
}

function approvalProbability(team, globalMaxCharmPerf, totalAudience = SHOW_JUDGE_COUNT, tuning = DEFAULT_VOTE_TUNING) {
  const { maxCharmShare, charmDivisor, boostPercent } = tuning
  const weightedCharm = ((team.avgCharmPerf || 0) * (100 - maxCharmShare) +
    (team.maxCharmPerf || 0) * maxCharmShare) / 100
  const divisor = charmDivisor ?? Math.max(1, globalMaxCharmPerf)
  const baseRate = weightedCharm / divisor * (team.teamWeight ?? 1) * (1 + boostPercent / 100)
  return clamp(clamp(baseRate, 0.05, 0.95) + (team.eventVotes || 0) / totalAudience, 0.05, 0.95)
}

function seededRandom(parts) {
  let state = createHash('sha256').update(JSON.stringify(parts)).digest().readUInt32LE(0)
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
}

function showAbstainRange(show) {
  const rate = show.abstainRate ?? 0.05
  return show.abstainRange === undefined ? { min: rate, max: rate } : show.abstainRange
}

function readGame({ gameMode, kind }, context, stageId, playerId) {
  if (!gameMode) return { game: 0.5, gameSource: 'none' }
  const key = showGameKey(kind, stageId, playerId)
  const record = context.gameContributions?.get(key)
  if (record?.mode === gameMode && Number.isFinite(record.score)) {
    return { game: clamp(record.score / 100, 0, 1), gameSource: gameMode }
  }
  return { game: 0.5, gameSource: 'neutral' }
}

function contestantInputs(player, song, performanceValue, game) {
  // The song's featured skill receives 40%; each supporting skill receives 30%.
  const mainAttribute = song?.mainAttribute
  const values = player.attributes ?? {}
  const attribute = key => Math.max(0, Number(values[key]) || 0)
  const attributes = ATTRIBUTE_NAMES.includes(mainAttribute)
    ? 0.3 * ATTRIBUTE_NAMES.reduce((sum, key) => sum + attribute(key), 0) + 0.1 * attribute(mainAttribute)
    : ATTRIBUTE_NAMES.reduce((sum, key) => sum + attribute(key), 0) / 3
  const performance = clamp((performanceValue + 5) / 20, 0, 1)
  return {
    attributes, performance, ...game,
    effectiveCharm: attribute('charm') * (1 + (performance - 0.5) * 0.16 + (game.game - 0.5) * 0.08)
  }
}

function makeTarget(stage, member) {
  return {
    id: member?.targetId ?? stage.id,
    label: member?.playerName ?? stage.name,
    stageId: stage.id, teamId: member?.teamId ?? stage.teamId, teamName: member?.teamName ?? stage.teamName,
    ...(member ? { playerId: member.playerId } : {})
  }
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function groupAbstainRate(show, seed, contestantAttributes) {
  const { min, max } = showAbstainRange(show)
  if (min === max) return min

  const average = mean(contestantAttributes)
  // A fixed reference keeps the ability effect monotone even above 100.
  const attributePosition = ABSTAIN_ATTRIBUTE_REFERENCE / (ABSTAIN_ATTRIBUTE_REFERENCE + average)
  const randomPosition = seededRandom([...seed, 'abstention-rate'])()
  const position = ABSTAIN_ATTRIBUTE_WEIGHT * attributePosition + (1 - ABSTAIN_ATTRIBUTE_WEIGHT) * randomPosition
  return min + (max - min) * position
}

function weightFor(inputs, attributeMax) {
  const attributes = inputs.attributes / attributeMax
  const weight = 0.88 * attributes + 0.08 * inputs.performance + 0.04 * inputs.game
  return {
    weight: Math.max(0.01, weight),
    weightBreakdown: {
      attributes, performance: inputs.performance, game: inputs.game, gameSource: inputs.gameSource
    }
  }
}

function approvalBallot(show, context, group, stages) {
  const maxCharm = Math.max(1, ...stages.flatMap(stage => stage.members.map(member => member.audienceInputs.effectiveCharm)))
  const teamWeights = context.season?.ratingWeights?.team ?? DEFAULT_TEAM_RATING_WEIGHTS
  const votes = []
  const approvalDetails = new Map()
  const tuning = (show.kind === 'team_show' && context.teamVoteTuning) || DEFAULT_VOTE_TUNING
  const columns = stages.map(stage => {
    const charm = stage.members.map(member => member.audienceInputs.effectiveCharm)
    const details = {
      avgCharmPerf: mean(charm), maxCharmPerf: Math.max(...charm), teamWeight: teamWeights[stage.teamRating] ?? 1,
      globalMaxCharmPerf: maxCharm, ...tuning
    }
    approvalDetails.set(stage.id, details)
    const probability = approvalProbability(details, maxCharm, SHOW_JUDGE_COUNT, tuning)
    const rand = seededRandom([context.ballotSeed ?? context.seed, show.kind, group, stage.id, 'approval'])
    const seats = Buffer.alloc(Math.ceil(SHOW_JUDGE_COUNT / 8))
    let count = 0
    for (let seat = 0; seat < SHOW_JUDGE_COUNT; seat++) {
      if (rand() >= probability) continue
      seats[seat >> 3] |= 1 << (seat & 7)
      count++
    }
    if (count === SHOW_JUDGE_COUNT) {
      const seat = SHOW_JUDGE_COUNT - 1
      seats[seat >> 3] &= ~(1 << (seat & 7))
      count--
    }
    votes.push(seats.toString('base64'))
    return { ...makeTarget(stage), probability, votes: count }
  })
  return { columns, votes, approvalDetails }
}

function exclusiveBallot(show, context, group, stages, rankBy, stageId) {
  const contestantAttributes = stages.flatMap(stage => stage.members.map(member => member.audienceInputs.attributes))
  const attributeMax = Math.max(100, ...contestantAttributes)
  const columns = stages.flatMap(stage => {
    const weighted = stage.members.map(member => {
      const { weight, weightBreakdown } = weightFor(member.audienceInputs, attributeMax)
      Object.assign(member, { voteWeight: weight, weightBreakdown })
      return { ...makeTarget(stage, member), weight }
    })
    return show.scoreSource === 'choice'
      ? weighted
      : [{ ...makeTarget(stage), weight: mean(weighted.map(target => target.weight)) }]
  })
  const seed = [context.ballotSeed ?? context.seed, show.kind, group, show.scoreSource]
  if (stageId !== undefined) seed.push(stageId)
  const abstainRate = groupAbstainRate(show, seed, contestantAttributes)
  // A display-order change should leave every candidate's votes unchanged.
  const selectionOrder = columns.map((column, index) => ({ id: column.id, index }))
    .sort((a, b) => a.id === b.id ? 0 : a.id < b.id ? -1 : 1)
  const totalWeight = selectionOrder.reduce((sum, { index }) => sum + columns[index].weight, 0)
  const probabilities = columns.map(target => target.weight / totalWeight * (1 - abstainRate))
  const votes = []
  const counts = columns.map(() => 0)
  const rand = seededRandom(seed)
  let abstentions = 0
  for (let seat = 0; seat < SHOW_JUDGE_COUNT; seat++) {
    const draw = rand()
    if (draw < abstainRate) {
      votes.push(-1)
      abstentions++
      continue
    }
    let limit = abstainRate
    const selected = selectionOrder.find(({ index }) => {
      limit += probabilities[index]
      return draw < limit
    })
    const position = (selected ?? selectionOrder.at(-1)).index
    votes.push(position)
    counts[position]++
  }
  const allForOneStage = mode => mode === 'choice'
    ? new Set(votes.map(index => columns[index].stageId)).size === 1
    : counts.includes(SHOW_JUDGE_COUNT)
  if (!abstentions && allForOneStage(show.scoreSource)) {
    const lastChoice = votes[SHOW_JUDGE_COUNT - 1]
    votes[SHOW_JUDGE_COUNT - 1] = -1
    counts[lastChoice]--
    abstentions++
  }
  const ranked = rankBy(columns.map((column, index) => ({
    ...column, votes: counts[index], probability: probabilities[index]
  })), column => column.votes)
  const byId = new Map(ranked.map(column => [column.id, column]))
  return { columns: columns.map(column => byId.get(column.id)), votes, abstainRate, abstentions }
}

function voteForStages(show, context, group, stages, rankBy, stageId) {
  const { scoreSource: mode } = show
  const { approvalDetails, ...result } = mode === 'approval'
    ? approvalBallot(show, context, group, stages)
    : exclusiveBallot(show, context, group, stages, rankBy, stageId)
  const columns = new Map(result.columns.map(column => [column.id, column]))
  const updates = stages.map(stage => {
    const members = stage.members.map(({ audienceInputs, ...member }) => {
      if (mode !== 'choice') {
        const { targetId, voteWeight, ...visible } = member
        return visible
      }
      const target = columns.get(member.targetId)
      return { ...member, votes: target.votes, voteProbability: target.probability, voteRank: target.rank }
    })
    if (mode === 'choice') {
      const votes = members.reduce((sum, member) => sum + member.votes, 0)
      return { ...stage, members, score: votes, votes }
    }
    const target = columns.get(stage.id)
    return {
      ...stage, members, score: target.votes, votes: target.votes, voteProbability: target.probability,
      ...(approvalDetails ? { approvalBreakdown: approvalDetails.get(stage.id) } : {}),
      ...(target.weight === undefined ? {} : { voteWeight: target.weight })
    }
  })
  const rankedStages = rankBy(updates, stage => stage.score)
  if (mode === 'approval') {
    const stagesById = new Map(rankedStages.map(stage => [stage.id, stage]))
    result.columns = result.columns.map(column => ({ ...column, rank: stagesById.get(column.id).rank }))
  }
  const ballot = { group, mode, seatCount: SHOW_JUDGE_COUNT, ...result }
  if (stageId !== undefined) ballot.stageId = stageId
  return { stages: rankedStages, ballot }
}

module.exports = {
  SHOW_JUDGE_COUNT, DEFAULT_VOTE_TUNING, AUDIENCE_MODES, approvalProbability, readGame, contestantInputs, voteForStages,
  showAbstainRange, seededRandom
}
