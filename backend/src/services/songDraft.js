const { lottery } = require('./songBallotAllocation')
const { formatError } = require('./performanceFormat')
const { timedDraftGames } = require('./songDraftGames')

const draftGames = {
  speed: { direction: 'desc', minimumStartTime: 10500, minElapsed: 10000 },
  reflex: { direction: 'asc', minimumStartTime: 5000, minElapsed: 900 },
  memory: { direction: 'asc', minimumStartTime: 10000, minElapsed: 0 },
  math: { direction: 'desc', minimumStartTime: 31000, minElapsed: 0 },
  balloon_pop: { direction: 'desc', minimumStartTime: 5000, minElapsed: 750 },
  balloon_pop_weighted: { direction: 'desc', minimumStartTime: 5000, minElapsed: 750 },
  ...timedDraftGames
}

function isSongDraft(mode) {
  return mode === 'challenge' || mode === 'draw'
}

function draftChallenge(draft, kind) {
  if (draft.challenges) return draft.challenges.find(challenge => challenge.kind === kind)
  return kind === undefined ? draft : undefined
}

function draftRevealed(draft) {
  return Boolean(draft.order || draft.revealedAt)
}

function draftHasTeamScore(draft, teamId) {
  return (draft.challenges ?? [draft]).some(({ attempts }) =>
    attempts.some(attempt => attempt.teamId === teamId && attempt.value != null))
}

function draftTeamScore(attempts, participation, game) {
  if (participation !== 'all') return attempts[0]?.value ?? null
  const values = attempts.filter(attempt => attempt.value != null).map(attempt => attempt.value)
  if (!values.length) return null
  const best = draftGames[game]?.direction === 'asc' ? Math.min(...values) : Math.max(...values)
  return (values.reduce((sum, value) => sum + value, 0) / values.length + best) / 2
}

function draftOrder(ballot, { attempts, game, kind } = ballot.draft) {
  const direction = draftGames[game]?.direction === 'asc' ? 1 : -1
  return ballot.teamIds.map(teamId => {
    const value = draftTeamScore(attempts.filter(item => item.teamId === teamId), ballot.draft.participation, game)
    const tie = kind ? lottery(ballot.seed, 'order', kind, teamId) : lottery(ballot.seed, 'order', teamId)
    return { teamId, value, tie }
  }).sort((a, b) => Number(a.value === null) - Number(b.value === null) ||
    direction * ((a.value ?? 0) - (b.value ?? 0)) || a.tie.localeCompare(b.tie))
    .map(({ teamId, value }) => ({ teamId, value }))
}

function totalDraftTurns(ballot) {
  return ballot.teamIds.length * ballot.pools.reduce((sum, pool) => sum + pool.quota, 0)
}

function draftTurn(ballot, index = ballot.draft.picks.length) {
  if (!draftRevealed(ballot.draft) || index >= totalDraftTurns(ballot)) return null
  let offset = index
  let pool
  if (ballot.draft.poolTurns) {
    for (const candidate of ballot.pools) {
      const turns = candidate.quota * ballot.teamIds.length
      if (offset < turns) {
        pool = candidate
        break
      }
      offset -= turns
    }
  }
  const order = draftChallenge(ballot.draft, ballot.draft.challenges ? pool.kind : undefined).order
  const lap = Math.floor(offset / order.length)
  const slot = offset % order.length
  const reverse = lap % 2 && pool?.kind !== 'pk_show'
  return { index, lap: lap + 1, teamId: order[reverse ? order.length - 1 - slot : slot].teamId,
    ...(pool && { poolId: pool.id, kind: pool.kind }) }
}

function openDraftSeats(ballot, { teamId, poolId }, canSeat = () => true) {
  const picks = ballot.draft.picks
  return ballot.pools.flatMap(pool => {
    if (poolId && pool.id !== poolId) return []
    if (picks.filter(pick => pick.poolId === pool.id && pick.teamId === teamId).length >= pool.quota) return []
    return pool.stages.filter(stage => {
      const seats = picks.filter(pick => pick.poolId === pool.id && pick.stageId === stage.id)
      return seats.length < (pool.stageCapacity ?? 1) && !seats.some(seat => seat.teamId === teamId) &&
        canSeat(pool, stage.id, teamId)
    }).map(stage => ({ poolId: pool.id, stageId: stage.id }))
  })
}

function timeoutSeat(ballot, turn, seats, canSeat = () => true) {
  const chosen = seats.map(seat => ({ seat, tie: lottery(ballot.seed, 'timeout', turn.index, seat.poolId, seat.stageId) }))
    .sort((a, b) => a.tie.localeCompare(b.tie)).find(({ seat }) => canSeat(seat))
  if (!chosen) throw formatError('当前队伍没有可用席位，请核对本轮曲库和赛制', 409)
  return chosen.seat
}

module.exports = {
  draftGames, isSongDraft, draftChallenge, draftRevealed, draftHasTeamScore, draftTeamScore, draftOrder,
  totalDraftTurns, draftTurn, openDraftSeats, timeoutSeat
}
