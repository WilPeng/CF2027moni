const { getCollection } = require('../config/db')
const { roundIds, findShowFormat } = require('./performanceMutation')
const { rankShowTeamsForSafety } = require('./performanceFormat')
const { readAudienceStages } = require('./audienceStage')
const { roundSafety, applyStageDecisions, closeStageDanger, getPendingPk } = require('./eliminationService')
const RoundTeamMember = require('../models/RoundTeamMember')
const TeamPerformance = require('../models/TeamPerformance')
const User = require('../models/User')
const Round = require('../models/Round')
const AudienceVoteSession = require('../models/AudienceVoteSession')
const AudienceVoteFinalRanking = require('../models/AudienceVoteFinalRanking')

async function eliminationProgressError(season, roundIndex, stage) {
  if (roundIndex !== season.currentRound || stage !== 'elimination') {
    const previous = await Round.findOne({ seasonId: season.id, index: season.currentRound })
    if (previous) {
      const filter = { roundId: { $in: roundIds(previous) } }
      const session = await AudienceVoteSession.findOne(filter)
      if (session?.eliminationPlan) {
        if (session.eliminationPlan.phase !== 'confirmed') return '请先确认本轮淘汰名单'
        if (!await AudienceVoteFinalRanking.findOne(filter)) return '请先完成本轮个人喜爱度揭晓'
      }
    }
  }
  if (!['danger_confirm', 'elimination'].includes(stage)) return null
  const round = await Round.findOne({ seasonId: season.id, index: roundIndex })
  const format = round && await findShowFormat(round, { projection: { published: 1 } })
  if (!format) return null
  if (!format.published) return '请先公布本轮公演总榜'
  const session = await AudienceVoteSession.findOne({ roundId: { $in: roundIds(round) } })
  return session ? null : '请先生成本轮个人喜爱度投票'
}

function requirePlan(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { status: 409 })
}

function lowest(rows, getScore) {
  const scored = rows.filter(row => Number.isFinite(getScore(row)))
  const bottom = Math.min(...scored.map(getScore))
  return scored.filter(row => getScore(row) === bottom).map(({ teamId }) => teamId)
}

async function loadPlanContext(round, rankings, format) {
  const filter = { roundId: { $in: roundIds(round) } }
  const [members, users, safety, teamResults] = await Promise.all([
    RoundTeamMember.find(filter), User.find({ role: { $in: ['player', 'captain'] } }), roundSafety(round, true),
    format ? [] : TeamPerformance.find(filter)
  ])
  const teamByPlayer = new Map(members.map(member => [member.playerId, member.teamId]))
  const rows = new Map(rankings.map(row => [row.playerId, row]))
  const players = users.filter(user => user.status !== 'eliminated' && (teamByPlayer.has(user.id) || rows.has(user.id)))
    .map(user => {
      const row = rows.get(user.id)
      return {
        playerId: user.id, playerName: user.name, teamId: teamByPlayer.get(user.id) ?? row?.teamId ?? null,
        votes: row?.votes ?? null, eligible: !safety.playerIds.has(user.id)
      }
    })
  const teamShow = format?.result?.shows?.find(show => show.kind === 'team_show')
  const config = format?.shows?.find(show => show.kind === 'team_show')
  const showResults = teamShow && config ? rankShowTeamsForSafety(teamShow, config) : teamResults
  const standings = format?.result?.standings ?? teamResults
  return {
    players,
    teamNames: new Map([...rankings, ...standings, ...showResults].map(row => [row.teamId, row.teamName])),
    bottomTeams: {
      team_show: lowest(showResults, row => row.score ?? row.finalVotes),
      overall: format && !format.result?.scored ? [] : lowest(standings, row => row.points ?? row.finalVotes)
    }
  }
}

function tallyRule(rule) {
  const counts = new Map(rule.candidates.map(id => [id, 0]))
  for (const ballot of rule.ballots) counts.set(ballot.targetId, counts.get(ballot.targetId) + 1)
  return counts
}

function suggestRule(rule, context) {
  if (rule.method === 'manual') return { fixed: [], tied: rule.candidates, missing: rule.quota }
  if (rule.method === 'ballot' && rule.voteStatus !== 'closed') return null
  const popularity = new Map(context.players.map(player => [player.playerId, player.votes]))
  if (rule.candidates.some(id => !Number.isFinite(popularity.get(id)))) return null
  const votes = tallyRule(rule)
  const compare = (left, right) => (rule.method === 'ballot' ? votes.get(right) - votes.get(left) : 0)
    || popularity.get(left) - popularity.get(right)
  const ordered = [...rule.candidates].sort(compare)
  const cutoff = ordered[rule.quota - 1]
  const fixed = ordered.filter(id => compare(id, cutoff) < 0)
  const tied = ordered.filter(id => compare(id, cutoff) === 0)
  const missing = rule.quota - fixed.length
  return tied.length === missing ? { fixed: [...fixed, ...tied], tied: [], missing: 0 } : { fixed, tied, missing }
}

function visiblePlan(plan, stages, context, actor) {
  if (actor.role !== 'admin') {
    return {
      phase: plan?.phase ?? null,
      ballots: (plan?.rules ?? []).filter(rule => rule.method === 'ballot' && rule.voters.includes(actor.userId)
        && rule.voteStatus !== 'pending').map(rule => ({
        teamId: rule.teamId, teamName: rule.teamName, status: rule.voteStatus,
        candidates: rule.members.filter(member => member.playerId !== actor.userId && rule.candidates.includes(member.playerId)),
        myVote: rule.ballots.find(ballot => ballot.voterId === actor.userId)?.targetId ?? null
      }))
    }
  }
  return {
    phase: plan?.phase ?? null,
    bottomTeams: context?.bottomTeams ?? { team_show: [], overall: [] },
    teams: [...(context?.teamNames ?? [])].filter(([id]) => id).map(([teamId, name]) => ({ teamId, name: name || teamId })),
    rules: (plan?.rules ?? []).map(({ ballots, ...rule }) => ({
      ...rule, submitted: ballots.length,
      counts: rule.voteStatus === 'closed' ? Object.fromEntries(tallyRule({ ...rule, ballots })) : {},
      stageId: stages.find(stage => stage.ruleTeamId === rule.teamId)?.id ?? null,
      resolution: suggestRule({ ...rule, ballots }, context)
    })),
    decisions: plan?.decisions ?? null
  }
}

function lockedStagePlayers(plan, context, teamId, selected) {
  const rule = plan?.rules.find(item => item.teamId === teamId)
  requirePlan(rule, '请先为该团保存锁定淘汰规则')
  const result = suggestRule(rule, context)
  requirePlan(result, rule.method === 'ballot' ? '请先完成团内投票' : '该团个人喜爱度数据不完整')
  const chosen = Array.isArray(selected) ? [...new Set(selected)] : []
  requirePlan(chosen.length === result.missing && chosen.every(id => result.tied.includes(id)),
    '请选择足够的淘汰选手或完成平票裁定')
  const eliminated = new Set([...result.fixed, ...chosen])
  requirePlan(rule.members.every(member => context.players.some(player => player.playerId === member.playerId)) &&
    [...eliminated].every(id => context.players.some(player => player.playerId === id && player.eligible)),
  '团员状态或安全资格已变更，请更新赛制规则')
  const cast = rule.members.map(member => ({ ...member, outcome: eliminated.has(member.playerId) ? 'farewell' : 'safe' }))
  if (rule.order?.length) {
    const position = new Map(rule.order.map((id, index) => [id, index]))
    return cast.sort((left, right) => position.get(left.playerId) - position.get(right.playerId))
  }
  return cast.sort((left, right) => Number(left.outcome === 'farewell') - Number(right.outcome === 'farewell'))
}

async function updatePlan(round, session, context, actor, body, progress) {
  const { action, teamId } = body
  const stages = readAudienceStages(session.reveal)
  const plan = session.eliminationPlan
  const collection = getCollection('AudienceVoteSession')
  const save = async next => {
    const saved = await collection.updateOne({ id: session.id, roundId: session.roundId }, {
      $set: { eliminationPlan: next, ...(!session.reveal && { reveal: progress }) }
    })
    requirePlan(saved.matchedCount, '本轮投票数据已变更，请刷新后重试')
    return next
  }
  if (action === 'start') {
    if (plan) return plan
    requirePlan(!await getCollection('DangerConfirm').findOne({ roundId: { $in: roundIds(round) }, confirmed: true }) &&
      !await getCollection('EliminationPk').findOne({ roundId: { $in: roundIds(round) } }),
    '本轮已使用原危险名单或 PK，请在原工作区继续处理')
    return save({ phase: 'arranging', rules: [] })
  }
  requirePlan(plan, '请先开启本轮舞台与淘汰')
  if (action === 'finish') {
    if (plan.phase === 'confirmed') return plan
    requirePlan(plan.phase === 'pk', '请先确认舞台结果')
    requirePlan(!await getPendingPk(round), '请先裁定或撤回进行中的 PK')
    await closeStageDanger(round)
    return save({ ...plan, phase: 'confirmed' })
  }
  if (action === 'apply') {
    if (['pk', 'confirmed'].includes(plan.phase)) return plan
    let applying = plan
    if (plan.phase === 'arranging') {
      requirePlan(stages.every(stage => stage.revealedCount === stage.players.length), '请先完成正在进行的舞台揭晓')
      requirePlan(plan.rules.every(rule => stages.some(stage => stage.ruleTeamId === rule.teamId)), '请先完成所有锁定淘汰团的舞台')
      const decisions = stages.filter(stage => stage.managed).flatMap(stage => stage.players.map(player => ({
        ...player, ruleTeamId: stage.ruleTeamId ?? null
      })))
      requirePlan(decisions.every(decision => context.players.some(player => player.playerId === decision.playerId &&
        (decision.outcome === 'safe' || player.eligible))), '舞台选手状态或安全资格已变更，请核对后重试')
      applying = await save({ ...plan, phase: 'applying', decisions })
    }
    await applyStageDecisions(round, applying.decisions, applying.rules)
    return save({ ...applying, phase: 'pk' })
  }

  requirePlan(plan.phase === 'arranging', '舞台结果已锁定')
  const rule = plan.rules.find(item => item.teamId === teamId)
  const staged = stages.some(stage => stage.ruleTeamId === teamId)
  const saveRule = updated => save({ ...plan, rules: [...plan.rules.filter(item => item.teamId !== teamId), updated] })
  if (action === 'saveRule') {
    const { metric, method, quota } = body
    requirePlan(!staged && (!rule || rule.voteStatus === 'pending'), '已开始内投或上台的赛制规则已锁定')
    requirePlan(['team_show', 'overall'].includes(metric) && context.bottomTeams[metric].includes(teamId), '请选择该榜单的垫底团')
    const team = context.players.filter(player => player.teamId === teamId)
    const candidates = team.filter(player => player.eligible).map(player => player.playerId)
    const members = team.map(({ playerId, playerName }) => ({ playerId, playerName }))
    requirePlan(Number.isInteger(quota) && quota >= 1 && quota <= candidates.length, '淘汰名额须在可淘汰团员人数以内')
    requirePlan(['popularity', 'ballot', 'manual'].includes(method), '请选择有效的淘汰方式')
    requirePlan(method === 'manual' || team.filter(player => player.eligible).every(player => Number.isFinite(player.votes)),
      '该团个人喜爱度数据不完整，可使用管理员指定')
    const voters = members.map(member => member.playerId).filter(id => candidates.some(candidate => candidate !== id))
    requirePlan(method !== 'ballot' || voters.length >= 2, '符合内投资格的团员不足两人')
    requirePlan(!stages.some(stage => stage.managed && stage.players.some(player => members.some(member => member.playerId === player.playerId))),
      '该团已有选手参加本轮舞台揭晓')
    const order = rule?.order?.length === members.length &&
      rule.order.every(id => members.some(member => member.playerId === id)) ? rule.order : []
    return saveRule({ teamId, teamName: context.teamNames.get(teamId) || teamId, metric, method, quota,
      members, candidates, voters, order, ballots: [], voteStatus: 'pending' })
  }
  requirePlan(rule && !staged, '该团的规则不存在或已上台')
  if (action === 'removeRule') {
    requirePlan(rule.voteStatus === 'pending', '内投开始后规则已锁定')
    return save({ ...plan, rules: plan.rules.filter(item => item.teamId !== teamId) })
  }
  if (action === 'saveOrder') {
    const order = body.order
    requirePlan(Array.isArray(order) && (order.length === 0 || (new Set(order).size === rule.members.length &&
      order.length === rule.members.length && rule.members.every(member => order.includes(member.playerId)))),
    '揭晓顺序须包含全体团员，每人一次')
    return saveRule({ ...rule, order })
  }
  requirePlan(rule.method === 'ballot', '该团未使用内投淘汰')
  if (action === 'openVote') {
    requirePlan(rule.voteStatus !== 'closed', '本团内投已结束')
    return saveRule({ ...rule, voteStatus: 'open' })
  }
  if (action === 'closeVote') {
    if (rule.voteStatus === 'closed') return plan
    requirePlan(rule.voteStatus === 'open' && rule.ballots.length === rule.voters.length, '请等待所有具备内投资格的团员投票')
    return saveRule({ ...rule, voteStatus: 'closed' })
  }
  requirePlan(action === 'vote' && rule.voteStatus === 'open' && rule.voters.includes(actor.userId) &&
    rule.candidates.includes(body.targetId) && body.targetId !== actor.userId &&
    context.players.some(player => player.playerId === actor.userId), '仅可在内投开放时投票给本团其他候选选手')
  return saveRule({ ...rule, ballots: [...rule.ballots.filter(ballot => ballot.voterId !== actor.userId),
    { voterId: actor.userId, targetId: body.targetId }] })
}

module.exports = { eliminationProgressError, requirePlan, loadPlanContext, visiblePlan, lockedStagePlayers, updatePlan }
