const { createHash } = require('node:crypto')

function lottery(seed, ...labels) {
  return createHash('sha256').update(JSON.stringify([seed, ...labels])).digest('hex')
}

function normalizeBallot(pools, choices, fail) {
  if (!Array.isArray(choices) || !choices.length || choices.length > pools.length) throw fail('至少填写一个曲目的志愿')
  const seen = new Set()
  return choices.map(choice => {
    const pool = pools.find(pool => pool.id === choice?.poolId)
    const { stageIds } = choice ?? {}
    if (!pool || seen.has(pool.id) || !Array.isArray(stageIds) || !stageIds.length || stageIds.length > pool.limit ||
        new Set(stageIds).size !== stageIds.length || stageIds.some(id => !pool.stages.some(stage => stage.id === id))) {
      throw fail('志愿包含重复、无效或超出可填数量的曲目')
    }
    seen.add(pool.id)
    return { poolId: pool.id, stageIds }
  })
}

function rankStages(pool, ballots, teamId, seed) {
  const ranks = new Map()
  for (const ballot of ballots) {
    if (ballot.teamId !== teamId) continue
    const choice = ballot.choices.find(choice => choice.poolId === pool.id)
    choice?.stageIds.forEach((stageId, index) => {
      const score = ranks.get(stageId) ?? { points: 0, firsts: 0 }
      score.points += pool.limit - index
      score.firsts += Number(index === 0)
      ranks.set(stageId, score)
    })
  }
  return [...ranks].map(([id, rank]) => ({ id, ...rank, draw: lottery(seed, pool.id, teamId, id) }))
    .sort((a, b) => b.points - a.points || b.firsts - a.firsts || a.draw.localeCompare(b.draw))
}

function normalizeBids(pools, bids, budget, fail) {
  if (!Array.isArray(bids) || bids.length > budget) throw fail('请提交有效的筹码分配')
  const seen = new Set()
  let total = 0
  return bids.map(bid => {
    const { poolId, stageId, points } = bid ?? {}
    if (!pools.some(pool => pool.id === poolId && pool.stages.some(stage => stage.id === stageId)) ||
        !Number.isInteger(points) || points < 1 || points > budget) throw fail('请选择有效舞台和筹码数量')
    const key = JSON.stringify([poolId, stageId])
    total += points
    if (total > budget) throw fail('已超出本队筹码预算')
    if (seen.has(key)) throw fail('每个舞台只能分配一笔筹码')
    seen.add(key)
    return { poolId, stageId, points }
  })
}

function allocateBallot(pools, teams, ballots, seed, trySeat, { teamPlans, claims = [] } = {}) {
  const results = []
  for (const pool of pools) {
    const orders = teams.map(team => ({ teamId: team.id, rank: rankStages(pool, ballots, team.id, seed),
      remaining: pool.quota, draw: lottery(seed, pool.id, team.id) }))
      .sort((a, b) => a.draw.localeCompare(b.draw))
    function assign(order, stageId, rank) {
      if (!trySeat(pool, stageId, order.teamId)) return false
      results.push({ poolId: pool.id, stageId, teamId: order.teamId, rank })
      order.remaining--
      return true
    }
    for (const claim of claims.filter(claim => claim.poolId === pool.id)) {
      const order = orders.find(item => item.teamId === claim.teamId)
      if (!order?.remaining || !assign(order, claim.stageId, null)) throw new Error('已抢选的席位无法保留')
      if (claim.assigned) results.at(-1).assigned = true
      else results.at(-1).claimed = true
    }
    if (teamPlans) {
      const bids = orders.flatMap(order => {
        const plan = teamPlans.find(plan => plan.teamId === order.teamId)
        return (plan?.bids ?? []).filter(bid => bid.poolId === pool.id)
          .map(bid => ({ ...bid, submittedAt: bid.submittedAt ?? plan.updatedAt ?? '', order,
            draw: lottery(seed, pool.id, bid.stageId, order.teamId) }))
      }).sort((a, b) => b.points - a.points || (a.submittedOrder ?? 0) - (b.submittedOrder ?? 0) ||
        a.submittedAt.localeCompare(b.submittedAt) || a.draw.localeCompare(b.draw))
      for (const bid of bids) {
        if (!bid.order.remaining) continue
        const before = results.length
        assign(bid.order, bid.stageId, null)
        if (results.length > before) results.at(-1).points = bid.points
      }
    } else {
      for (const order of orders) {
        for (const [index, stage] of order.rank.entries()) {
          if (!order.remaining) break
          assign(order, stage.id, index + 1)
        }
      }
    }
    for (const order of orders) {
      const fallback = pool.stages.map(stage => ({ id: stage.id, draw: lottery(seed, pool.id, order.teamId, '补位', stage.id) }))
        .sort((a, b) => a.draw.localeCompare(b.draw))
      for (const stage of fallback) {
        if (!order.remaining) break
        assign(order, stage.id, null)
      }
      if (order.remaining) throw new Error('曲库剩余席位无法填满，请检查舞台与队伍配置')
    }
  }
  return results
}

module.exports = { normalizeBallot, normalizeBids, allocateBallot, lottery }
