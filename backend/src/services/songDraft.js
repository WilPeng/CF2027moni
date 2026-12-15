const { lottery } = require('./songBallotAllocation')
const { formatError } = require('./performanceFormat')

const draftGames = {
  speed: { direction: 'desc', minimumStartTime: 10500, minElapsed: 10000 },
  reflex: { direction: 'asc', minimumStartTime: 5000, minElapsed: 900 },
  memory: { direction: 'asc', minimumStartTime: 10000, minElapsed: 0 },
  math: { direction: 'desc', minimumStartTime: 31000, minElapsed: 0 }
}

function isSongDraft(mode) {
  return mode === 'challenge' || mode === 'draw'
}

function draftOrder(ballot) {
  const { attempts, game } = ballot.draft
  const direction = draftGames[game]?.direction === 'asc' ? 1 : -1
  return ballot.teamIds.map(teamId => {
    const attempt = attempts.find(item => item.teamId === teamId)
    return { teamId, value: attempt?.value ?? null, tie: lottery(ballot.seed, 'order', teamId) }
  }).sort((a, b) => Number(a.value === null) - Number(b.value === null) ||
    direction * ((a.value ?? 0) - (b.value ?? 0)) || a.tie.localeCompare(b.tie))
    .map(({ teamId, value }) => ({ teamId, value }))
}

function totalDraftTurns(ballot) {
  return ballot.teamIds.length * ballot.pools.reduce((sum, pool) => sum + pool.quota, 0)
}

function draftTurn(ballot, index = ballot.draft.picks.length) {
  const order = ballot.draft.order
  if (!order || index >= totalDraftTurns(ballot)) return null
  const lap = Math.floor(index / order.length)
  const slot = index % order.length
  return { index, lap: lap + 1, teamId: order[lap % 2 ? order.length - 1 - slot : slot].teamId }
}

function openDraftSeats(ballot, teamId, canSeat = () => true) {
  const picks = ballot.draft.picks
  return ballot.pools.flatMap(pool => {
    if (picks.filter(pick => pick.poolId === pool.id && pick.teamId === teamId).length >= pool.quota) return []
    return pool.stages.filter(stage => {
      const seats = picks.filter(pick => pick.poolId === pool.id && pick.stageId === stage.id)
      return seats.length < (pool.stageCapacity ?? 1) && !seats.some(seat => seat.teamId === teamId) &&
        canSeat(pool, stage.id, teamId)
    }).map(stage => ({ poolId: pool.id, stageId: stage.id }))
  })
}

function timeoutSeat(ballot, turn, seats) {
  if (!seats.length) throw formatError('当前队伍没有可用席位，请核对本轮曲库和赛制', 409)
  return seats.map(seat => ({ seat, tie: lottery(ballot.seed, 'timeout', turn.index, seat.poolId, seat.stageId) }))
    .sort((a, b) => a.tie.localeCompare(b.tie))[0].seat
}

module.exports = { draftGames, isSongDraft, draftOrder, totalDraftTurns, draftTurn, openDraftSeats, timeoutSeat }
