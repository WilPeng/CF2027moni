const { getCollection } = require('../config/db')
const { roundIds, findShowFormat } = require('./performanceMutation')
const { rankShowTeamsForSafety } = require('./performanceFormat')
const { readAudienceStages } = require('./audienceStage')
const { roundSafety, applyStageDecisions, closeStageDanger, getPendingPk } = require('./eliminationService')
const RoundTeamMember = require('../models/RoundTeamMember')
const RoundTeam = require('../models/RoundTeam')
const TeamPerformance = require('../models/TeamPerformance')
const User = require('../models/User')
const Round = require('../models/Round')
const AudienceVoteSession = require('../models/AudienceVoteSession')
const AudienceVoteFinalRanking = require('../models/AudienceVoteFinalRanking')
const { settledShows, teamRatingReveals } = require('./performanceFormatReveal')
const { isValidBallotOutcome, rankedTeamGroups, matchupTeamSelection, stageForRule, currentRules, protectStageSurvivors } = require('./eliminationSchedule')

async function eliminationProgressError(season, roundIndex, stage) {
  const stayingInHandoff = roundIndex === season.currentRound && (stage === 'elimination' ||
    (season.currentStage === 'performance' && ['performance', 'danger_confirm'].includes(stage)))
  if (!stayingInHandoff) {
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

function canArrangeStage(season, round, format) {
  return season?.id === round.seasonId && season.currentRound === round.index &&
    (season.currentStage === 'elimination' || (season.currentStage === 'performance' && Boolean(format?.result)))
}

async function loadPlanContext(round, rankings, format) {
  const filter = { roundId: { $in: roundIds(round) } }
  const [members, users, safety, teamResults, teams] = await Promise.all([
    RoundTeamMember.find(filter), User.find({ role: { $in: ['player', 'captain'] } }), roundSafety(round, true),
    format ? [] : TeamPerformance.find(filter), RoundTeam.find(filter)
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
  const matchups = new Map([
    ...(format?.result?.matchupResults ?? []),
    ...settledShows(format).flatMap(show => show.matchupResults ?? [])
  ].map(matchup => [matchup.matchNumber, matchup]))
  const teamGroups = {
    team_show: rankedTeamGroups(showResults, row => row.score ?? row.finalVotes),
    overall: format && !format.result?.scored ? [] : rankedTeamGroups(standings, row => row.points ?? row.finalVotes)
  }
  const teamNames = new Map(teams.map(team => [team.id, team.name]))
  for (const row of [...rankings, ...standings, ...showResults]) {
    if (row.teamId && row.teamName) teamNames.set(row.teamId, row.teamName)
  }
  for (const player of players) {
    if (player.teamId && !teamNames.has(player.teamId)) teamNames.set(player.teamId, player.teamId)
  }
  return {
    players, teamNames, teamGroups, matchups, teamSlots: new Map(teams.map(team => [team.index, team.id])),
    bottomTeams: { team_show: teamGroups.team_show[0] ?? [], overall: teamGroups.overall[0] ?? [] }
  }
}

async function loadBallotPerformances(round, format) {
  const rows = new Map()
  const add = (id, performance) => rows.set(id, [...(rows.get(id) ?? []), performance])
  if (format) {
    const shows = settledShows(format)
    const publicShows = new Set(format.revealed)
    const publicRatings = new Map(teamRatingReveals(format, shows).map(row => [row.stageId, new Set(row.playerIds)]))
    for (const show of shows.filter(item => publicShows.has(item.kind))) {
      for (const stage of show.stages) {
        for (const member of stage.members ?? []) {
          const ratingVisible = show.kind !== 'team_show' || publicRatings.get(stage.id)?.has(member.playerId)
          add(member.playerId, { stage: stage.songName || stage.name || show.label, show: show.label,
            rating: ratingVisible ? member.stageRating || null : null,
            score: ratingVisible && Number.isFinite(member.playerScore) ? member.playerScore : null })
        }
      }
    }
  } else {
    const filter = { roundId: { $in: roundIds(round) } }
    const [members, teams] = await Promise.all([RoundTeamMember.find(filter), TeamPerformance.find(filter)])
    const songs = new Map(teams.filter(team => team.songName).map(team => [team.teamId, team.songName]))
    for (const member of members) {
      if (songs.has(member.teamId)) add(member.playerId, { stage: songs.get(member.teamId), show: '团秀', rating: null, score: null })
    }
  }
  return rows
}

function tallyRule(rule) {
  const counts = new Map(rule.members.map(member => [member.playerId, 0]))
  for (const ballot of rule.ballots) counts.set(ballot.targetId, (counts.get(ballot.targetId) ?? 0) + 1)
  return counts
}

function ballotVoters(rule) {
  return rule.voteStatus === 'closed' ? rule.voters : rule.members.map(member => member.playerId)
}

function resolveCutoff(ids, quota, compare) {
  const ordered = [...ids].sort(compare)
  const cutoff = ordered[quota - 1]
  const fixed = ordered.filter(id => compare(id, cutoff) < 0)
  const tied = ordered.filter(id => compare(id, cutoff) === 0)
  const missing = quota - fixed.length
  return tied.length === missing ? { fixed: [...fixed, ...tied], tied: [], missing: 0 } : { fixed, tied, missing }
}

function suggestRule(rule, context) {
  if (rule.method === 'manual') return { fixed: [], tied: rule.candidates, missing: rule.quota }
  if (rule.method === 'ballot' && rule.voteStatus !== 'closed') return null
  const popularity = new Map(context.players.map(player => [player.playerId, player.votes]))
  if (rule.candidates.some(id => !Number.isFinite(popularity.get(id)))) return null
  const votes = tallyRule(rule)
  const compare = (left, right) => (rule.method === 'ballot' ? votes.get(right) - votes.get(left) : 0)
    || popularity.get(left) - popularity.get(right)
  return resolveCutoff(rule.candidates, rule.quota, compare)
}

function visiblePlan(plan, stages, context, actor, performances = new Map()) {
  if (actor.role !== 'admin') {
    return {
      phase: plan?.phase ?? null,
      ballots: (plan?.rules ?? []).filter(rule => rule.method === 'ballot' && ballotVoters(rule).includes(actor.userId)
        && rule.voteStatus !== 'pending').map(rule => ({
        teamId: rule.teamId, teamName: rule.teamName, stepIndex: rule.stepIndex, status: rule.voteStatus,
        outcome: rule.outcome ?? 'farewell',
        candidates: rule.members.map(member => ({
          ...member, protected: !rule.candidates.includes(member.playerId), performances: performances.get(member.playerId) ?? []
        })),
        myVote: rule.ballots.find(ballot => ballot.voterId === actor.userId)?.targetId ?? null,
        myVoteDefaulted: rule.ballots.some(ballot => ballot.voterId === actor.userId && ballot.defaulted)
      }))
    }
  }
  const schedule = plan?.schedule
  const step = schedule?.steps[schedule.cursor]
  return {
    phase: plan?.phase ?? null,
    manualDanger: plan?.manualDanger ?? [],
    manualDangerCandidates: plan?.phase === 'arranging' ? manualDangerCandidates(context, stages) : [],
    bottomTeams: context?.bottomTeams ?? { team_show: [], overall: [] },
    teams: [...(context?.teamNames ?? [])].filter(([id]) => id).map(([teamId, name]) => ({ teamId, name: name || teamId })),
    rules: (plan?.rules ?? []).map(rule => {
      const stage = stageForRule(stages, rule)
      return {
        ...rule, voters: ballotVoters(rule), submitted: rule.ballots.filter(ballot => !ballot.defaulted).length,
        counts: rule.voteStatus !== 'pending' ? Object.fromEntries(tallyRule(rule)) : {},
        stageId: stage?.id ?? null,
        resolution: stage ? null : suggestRule(rule, context),
        ...(stage && rule.method === 'ballot' && { stageResultIds: stage.players
          .filter(player => player.outcome === (rule.outcome ?? 'farewell')).map(player => player.playerId) })
      }
    }),
    schedule: plan?.schedule ? {
      steps: plan.schedule.steps, cursor: plan.schedule.cursor, active: plan.schedule.active ? {
        teamIds: plan.schedule.active.teamIds, resolution: plan.schedule.active.resolution,
        members: plan.schedule.active.members, applying: Boolean(plan.schedule.active.pendingDecisions),
        stageId: stages.find(stage => stage.stepIndex === plan.schedule.cursor && !stage.ruleTeamId)?.id ?? null
      } : null,
      ...(!schedule.active && step?.source === 'matchup' && {
        matchupSelection: matchupTeamSelection(step, context?.matchups.get(step.matchNumber))
      }),
      completed: (plan.schedule.completed ?? []).map(entry => ({
        eliminated: entry.eliminated, danger: entry.danger ?? [], stageIds: entry.stageIds, skipped: entry.skipped
      }))
    } : null,
    decisions: plan?.decisions ?? null
  }
}

function resolveSelectedIds(result, selected) {
  const chosen = Array.isArray(selected) ? [...new Set(selected)] : []
  requirePlan(chosen.length === result.missing && chosen.every(id => result.tied.includes(id)),
    '请按名额选定选手或完成平票裁定')
  return new Set([...result.fixed, ...chosen])
}

function validBallotSelection(rule, context, ids) {
  return Array.isArray(ids) && ids.length === rule.quota && new Set(ids).size === rule.quota &&
    ids.every(id => rule.candidates.includes(id) && context.players.some(player => player.playerId === id && player.eligible))
}

function lockedStagePlayers(plan, context, teamId, { selected, expectedBallotResult, expectedBallotOutcome }) {
  const rule = currentRules(plan).find(item => item.teamId === teamId)
  requirePlan(rule, '请先为该团保存锁定淘汰规则')
  const outcome = rule.outcome ?? 'farewell'
  if (rule.method === 'ballot' && expectedBallotOutcome !== undefined) {
    requirePlan(expectedBallotOutcome === outcome, '内投结果类型已变更，请核对后再安排上台')
  }
  let selectedIds
  if (rule.method === 'ballot' && rule.ballotOverride?.length) {
    requirePlan(rule.voteStatus === 'closed' && validBallotSelection(rule, context, rule.ballotOverride),
      '管理员调整名单的参选资格已变更，请重新选择')
    selectedIds = new Set(rule.ballotOverride)
  } else {
    const result = suggestRule(rule, context)
    requirePlan(result, rule.method === 'ballot' ? '请先完成团内投票' : '该团个人喜爱度数据不完整')
    selectedIds = resolveSelectedIds(result, selected)
  }
  if (rule.method === 'ballot' && expectedBallotResult !== undefined) {
    requirePlan(Array.isArray(expectedBallotResult) && expectedBallotResult.length === selectedIds.size &&
      new Set(expectedBallotResult).size === selectedIds.size && expectedBallotResult.every(id => selectedIds.has(id)),
    '内投结果已变更，请核对最新名单后再安排上台')
  }
  requirePlan(rule.members.every(member => context.players.some(player => player.playerId === member.playerId)) &&
    [...selectedIds].every(id => context.players.some(player => player.playerId === id && player.eligible)),
  '团员状态或安全资格已变更，请更新赛制规则')
  const cast = rule.members.map(member => ({ ...member, outcome: selectedIds.has(member.playerId) ? outcome : 'safe' }))
  if (rule.order?.length) {
    const position = new Map(rule.order.map((id, index) => [id, index]))
    return cast.sort((left, right) => position.get(left.playerId) - position.get(right.playerId))
  }
  return cast.sort((left, right) => Number(left.outcome === outcome) - Number(right.outcome === outcome))
}

function overallStagePlayers(plan, context, selected) {
  const active = plan?.schedule?.active
  requirePlan(active?.resolution && !active.pendingDecisions, '请先开始本步个人喜爱度淘汰')
  const eliminated = resolveSelectedIds(active.resolution, selected)
  requirePlan([...eliminated].every(id => context.players.some(player => player.playerId === id && player.eligible)),
    '候选选手状态已变更')
  return active.members.filter(member => eliminated.has(member.playerId)).map(member => ({ ...member, outcome: 'farewell' }))
}

function teamRule(context, entry, previous, stepIndex) {
  const { teamId, method, metric, quota, outcome } = entry
  const teamName = context.teamNames.get(teamId) || teamId
  const team = context.players.filter(player => player.teamId === teamId)
  const candidates = team.filter(player => player.eligible).map(player => player.playerId)
  requirePlan(Number.isInteger(quota) && quota >= 1 && quota <= candidates.length,
    `「${teamName}」未获安全资格的在赛团员不足以填满设定名额`)
  requirePlan(['popularity', 'ballot', 'manual'].includes(method), '请选择有效的淘汰方式')
  requirePlan(isValidBallotOutcome(method, outcome), '内投结果须为直接淘汰或进入危险名单')
  requirePlan(method === 'manual' || team.filter(player => player.eligible).every(player => Number.isFinite(player.votes)),
    `「${teamName}」的个人喜爱度数据不完整`)
  const members = team.map(({ playerId, playerName }) => ({ playerId, playerName }))
  const order = previous?.order?.length === members.length &&
    previous.order.every(id => members.some(member => member.playerId === id)) ? previous.order : []
  return { teamId, teamName, metric, method, quota, ...(stepIndex !== undefined && { stepIndex }),
    ...(outcome === 'danger' && { outcome }),
    members, candidates, voters: members.map(member => member.playerId), order, ballots: [], voteStatus: 'pending' }
}

function beginScheduledStep(plan, context, stages, selectedTeamIds) {
  const { schedule } = plan
  const { cursor, steps, active } = schedule
  if (active) return plan
  requirePlan(!stages.some(stage => stage.revealedCount < stage.players.length), '请先完成当前舞台')
  const step = steps[cursor]
  if (step.kind === 'overall') {
    const candidates = context.players.filter(player => player.eligible)
    requirePlan(candidates.length >= step.quota && candidates.every(player => Number.isFinite(player.votes)),
      '剩余可淘汰选手不足，或个人喜爱度数据不完整')
    const votes = new Map(candidates.map(player => [player.playerId, player.votes]))
    const resolution = resolveCutoff([...votes.keys()], step.quota, (left, right) => votes.get(left) - votes.get(right))
    const members = candidates.filter(player => resolution.fixed.includes(player.playerId) || resolution.tied.includes(player.playerId))
      .map(({ playerId, playerName }) => ({ playerId, playerName }))
    return { ...plan, schedule: { ...schedule, active: { resolution, members } } }
  }
  let teamIds
  if (step.source === 'matchup') {
    const match = matchupTeamSelection(step, context.matchups.get(step.matchNumber))
    requirePlan(match, `第 ${step.matchNumber} 场 PK 未结算或不存在所选名次`)
    const selected = Array.isArray(selectedTeamIds) ? [...new Set(selectedTeamIds)] : []
    requirePlan(selected.length === match.ties.reduce((sum, tie) => sum + tie.quota, 0) &&
      match.ties.every(tie => tie.teamIds.filter(id => selected.includes(id)).length === tie.quota),
    '请按每组同分队伍的名额完成 PK 名次裁定')
    teamIds = [...match.fixed, ...selected]
  } else {
    const selected = step.positions.map(position => step.source === 'slots'
      ? context.teamSlots.get(position) : context.teamGroups[step.source][position - 1])
    requirePlan(selected.every(Boolean), '本步有未组建的队伍或不存在的计分档位')
    teamIds = [...new Set(selected.flat())]
  }
  const rules = teamIds.map(teamId => teamRule(context, { ...step, teamId, metric: step.source }, null, cursor))
  return { ...plan, rules: [...plan.rules, ...rules], schedule: { ...schedule, active: { teamIds } } }
}

async function completeScheduledStep(round, plan, context, stages, save) {
  const { schedule } = plan
  const { active, cursor } = schedule
  requirePlan(active, '请先开始本步淘汰')
  let applying = plan
  const scenes = stages.filter(stage => stage.stepIndex === cursor)
  if (!active.pendingDecisions) {
    requirePlan(scenes.length === (active.teamIds?.length ?? 1) &&
      scenes.every(stage => stage.revealedCount === stage.players.length), '请先完成本步骤的所有舞台揭晓')
    const decisions = scenes.flatMap(stage => stage.players.map(player => ({
      ...player, ruleTeamId: stage.ruleTeamId ?? null, overallStep: !stage.ruleTeamId
    })))
    requirePlan(decisions.every(decision => decision.outcome === 'safe' ||
      context.players.some(player => player.playerId === decision.playerId && player.eligible)), '本步骤的选手资格已变更')
    applying = await save({ ...plan, schedule: { ...schedule, active: { ...active, pendingDecisions: decisions } } })
  }
  const decisions = applying.schedule.active.pendingDecisions
  const farewells = decisions.filter(player => player.outcome === 'farewell')
  await applyStageDecisions(round, farewells, currentRules(applying))
  const eliminated = farewells.map(({ playerId, playerName }) => ({ playerId, playerName }))
  const danger = decisions.filter(player => player.outcome === 'danger')
    .map(({ playerId, playerName }) => ({ playerId, playerName }))
  return save({ ...applying, schedule: { ...schedule, cursor: cursor + 1, active: null,
    completed: [...(schedule.completed ?? []), { eliminated, danger, stageIds: scenes.map(stage => stage.id) }] } })
}

function latestStageDecisions(stages) {
  const latest = new Map()
  for (const stage of stages.filter(item => item.managed)) {
    for (const player of stage.players) {
      latest.set(player.playerId, { ...player, ruleTeamId: stage.ruleTeamId ?? null, stepIndex: stage.stepIndex })
    }
  }
  return latest
}

function manualDangerCandidates(context, stages) {
  const decisions = latestStageDecisions(stages)
  return context.players.filter(player => player.eligible &&
    decisions.get(player.playerId)?.outcome !== 'farewell')
    .map(({ playerId, playerName, teamId }) => ({
      playerId, playerName, teamId, teamName: context.teamNames.get(teamId) ?? null
    }))
}

function finalStageDecisions(stages, manualDanger) {
  const latest = latestStageDecisions(stages)
  for (const player of manualDanger) {
    const decision = latest.get(player.playerId)
    if (!decision || decision.outcome === 'safe') {
      latest.set(player.playerId, { ...decision, ...player, outcome: 'danger' })
    }
  }
  // Scheduled farewells have already been applied.
  return [...latest.values()].filter(player => player.stepIndex === undefined || player.outcome === 'danger')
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
    return save({ phase: 'arranging', rules: [], ...(round.eliminationSteps?.length &&
      { schedule: { steps: round.eliminationSteps, cursor: 0 } }) })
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
      requirePlan(!plan.schedule || plan.schedule.cursor >= plan.schedule.steps.length, '请先按顺序完成预设淘汰步骤')
      requirePlan(stages.every(stage => stage.revealedCount === stage.players.length), '请先完成正在进行的舞台揭晓')
      requirePlan(plan.rules.filter(rule => rule.stepIndex === undefined).every(rule => stageForRule(stages, rule)),
        '请先完成所有锁定淘汰团的舞台')
      const manualDanger = plan.manualDanger ?? []
      if (manualDanger.length) {
        const candidates = new Set(manualDangerCandidates(context, stages).map(player => player.playerId))
        requirePlan(manualDanger.every(player => candidates.has(player.playerId)),
          '管理员指定名单含已获安全资格、已暂别或已失去本轮参赛资格的选手，请移除后再确认')
      }
      const decisions = finalStageDecisions(stages, manualDanger)
      requirePlan(decisions.every(decision => context.players.some(player => player.playerId === decision.playerId &&
        (decision.outcome === 'safe' || player.eligible))), '舞台选手状态或安全资格已变更，请核对后重试')
      applying = await save({ ...plan, phase: 'applying', decisions })
    }
    await applyStageDecisions(round, applying.decisions, applying.rules)
    return save({ ...applying, phase: 'pk' })
  }

  requirePlan(plan.phase === 'arranging', '舞台结果已锁定')
  if (action === 'saveManualDanger') {
    const candidates = new Map(manualDangerCandidates(context, stages).map(player => [player.playerId, player]))
    const { playerIds, expectedIds } = body
    const currentIds = (plan.manualDanger ?? []).map(player => player.playerId)
    requirePlan(Array.isArray(expectedIds) && expectedIds.length === currentIds.length &&
      expectedIds.every((id, index) => id === currentIds[index]), '管理员指定名单已变更，请刷新后重试')
    requirePlan(Array.isArray(playerIds) && new Set(playerIds).size === playerIds.length &&
      playerIds.every(id => candidates.has(id)), '请选择本轮符合资格的选手，每人只能指定一次')
    return save({ ...plan, manualDanger: playerIds.map(id => candidates.get(id)) })
  }
  const schedule = plan.schedule
  const activeContext = protectStageSurvivors(context, stages, schedule?.cursor)
  if (['beginStep', 'completeStep', 'skipStep'].includes(action)) {
    requirePlan(schedule && body.stepIndex === schedule.cursor && schedule.cursor < schedule.steps.length,
      '当前淘汰步骤已变更，请刷新后重试')
    if (action === 'beginStep') return save(beginScheduledStep(plan, activeContext, stages, body.selectedTeamIds))
    if (action === 'completeStep') return completeScheduledStep(round, plan, activeContext, stages, save)
    requirePlan(!schedule.active, '已开始执行的步骤不能跳过')
    return save({ ...plan, schedule: { ...schedule, cursor: schedule.cursor + 1,
      completed: [...(schedule.completed ?? []), { eliminated: [], stageIds: [], skipped: true }] } })
  }
  requirePlan(!schedule || !schedule.active?.pendingDecisions, '本步名单正在写入，请重试确认本步淘汰')
  const rule = currentRules(plan).find(item => item.teamId === teamId)
  const saveRule = updated => save({ ...plan, rules: plan.rules.map(item => item === rule ? updated : item) })
  if (action === 'saveRule' || action === 'saveRules') {
    requirePlan(!schedule, '本轮按预先准备的顺序执行团内淘汰')
    const { metric, method, quota, outcome } = body
    const ids = action === 'saveRule' ? [teamId] : Array.isArray(body.teamIds) ? [...new Set(body.teamIds)] : []
    requirePlan(ids.length && ids.every(id => context.teamNames.has(id)) &&
      (metric === 'selected' || ['team_show', 'overall'].includes(metric) && ids.every(id => context.bottomTeams[metric].includes(id))),
    '请选择本轮适用队伍')
    const updated = ids.map(id => {
      const previous = plan.rules.find(item => item.teamId === id)
      requirePlan(!previous || (!stageForRule(stages, previous) && previous.voteStatus === 'pending'), '已开始内投或上台的赛制规则已锁定')
      const next = teamRule(context, { teamId: id, method, quota, metric, outcome }, previous)
      requirePlan(!stages.some(stage => stage.managed && stage.players.some(player => next.voters.includes(player.playerId))),
        `「${next.teamName}」已有选手参加本轮舞台揭晓`)
      return next
    })
    return save({ ...plan, rules: [...plan.rules.filter(item => !ids.includes(item.teamId)), ...updated] })
  }
  requirePlan(rule && !stageForRule(stages, rule) && body.stepIndex === rule.stepIndex, '该团的规则不存在、已上台或所属步骤已变更')
  if (action === 'removeRule') {
    requirePlan(!schedule && rule.voteStatus === 'pending', '预设赛制或已开启内投的规则不可移除')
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
    return saveRule({ ...rule, voters: ballotVoters(rule), voteStatus: 'open' })
  }
  if (action === 'setBallotOutcome') {
    const { outcome } = body
    requirePlan(rule.voteStatus === 'open' || rule.voteStatus === 'closed', '请先开启团内投票')
    requirePlan(outcome !== undefined && isValidBallotOutcome(rule.method, outcome), '内投结果须为直接淘汰或进入危险名单')
    return saveRule({ ...rule, outcome })
  }
  if (action === 'reopenVote' || action === 'setBallotOverride') {
    requirePlan(actor.role === 'admin', '仅管理员可处理内投结果')
    requirePlan(rule.voteStatus === 'closed', '请先截止并计票')
    if (action === 'reopenVote') {
      return saveRule({ ...rule, voteStatus: 'open', ballotOverride: [],
        ballots: rule.ballots.filter(ballot => !ballot.defaulted) })
    }
    const ids = body.playerIds
    requirePlan(Array.isArray(ids) && (!ids.length || validBallotSelection(rule, activeContext, ids)),
      '请按本团名额选择仍在赛且未获安全资格的选手')
    return saveRule({ ...rule, ballotOverride: ids })
  }
  if (action === 'closeVote') {
    if (rule.voteStatus === 'closed') return plan
    requirePlan(rule.voteStatus === 'open', '请先开启团内投票')
    const active = new Set(activeContext.players.map(player => player.playerId))
    const members = rule.members.filter(member => active.has(member.playerId))
    const voters = members.map(member => member.playerId)
    const candidates = rule.candidates.filter(id => active.has(id))
    requirePlan(candidates.length >= rule.quota, '本团的在赛淘汰候选人不足以填满名额')
    const submitted = rule.ballots.filter(ballot => active.has(ballot.voterId) && active.has(ballot.targetId))
    const voted = new Set(submitted.map(ballot => ballot.voterId))
    const ballots = [...submitted, ...voters.filter(id => !voted.has(id))
      .map(id => ({ voterId: id, targetId: id, defaulted: true }))]
    return saveRule({ ...rule, members, candidates, voters, ballots, voteStatus: 'closed',
      order: rule.order?.filter(id => active.has(id)) })
  }
  requirePlan(action === 'vote' && rule.voteStatus === 'open' && ballotVoters(rule).includes(actor.userId) &&
    rule.members.some(member => member.playerId === body.targetId) &&
    [actor.userId, body.targetId].every(id => context.players.some(player => player.playerId === id)),
  '仅可在内投开放时投票给本团仍在赛的团员（含自己）')
  return saveRule({ ...rule, ballots: [...rule.ballots.filter(ballot => ballot.voterId !== actor.userId),
    { voterId: actor.userId, targetId: body.targetId }] })
}

module.exports = { eliminationProgressError, requirePlan, canArrangeStage, loadPlanContext, loadBallotPerformances, visiblePlan,
  lockedStagePlayers, overallStagePlayers, updatePlan }
