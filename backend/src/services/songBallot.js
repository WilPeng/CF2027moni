const { randomInt, randomUUID } = require('node:crypto')
const { getCollection } = require('../config/db')
const Round = require('../models/Round')
const RoundSong = require('../models/RoundSong')
const { findShowFormat, replaceRoundData, roundIds, withRoundMutation } = require('./performanceMutation')
const { formatError } = require('./performanceFormat')
const { RATING_TEXTS } = require('./playerPerformanceScoring')
const { resolveSongType } = require('./roundSongTypes')
const { lineupTeamIds, planError, pkRosterError, poolNumber, selectStage, stageQuota } = require('./showLineupStrategy')
const { allocateBallot, normalizeBallot, normalizeBids } = require('./songBallotAllocation')
const { calculateShowGame } = require('./showStageGame')
const { draftGames, isSongDraft, draftChallenge, draftRevealed, draftHasTeamScore, draftOrder, totalDraftTurns, draftTurn, openDraftSeats, timeoutSeat } = require('./songDraft')
const { expireDraftAttempts, expireDraftChallenge, timedDraftScore } = require('./songDraftGames')

const ballotKinds = ['team_show', 'x_show', 'pk_show']
const collection = () => getCollection('RoundSongBallot')
const readSongBallots = round => collection().find({ roundId: round.id }).toArray()
const findSongBallotById = _id => collection().findOne({ _id })

async function assertSongBallotAllows(round, kinds, options = {}) {
  if (!round) return
  const ballots = await readSongBallots(round)
  if (ballots.some(ballot => ballot.kinds.some(kind => kinds.includes(kind)) && (!options.openOnly || ballot.status !== 'settled'))) {
    throw formatError('该秀已纳入本轮选歌决策，请在选歌管理操作', 409)
  }
}

function ballotRoster(context, ballot) {
  return context.teams.filter(team => team.players.length && !ballot?.preassignedTeamIds?.includes(team.id))
}

function canOpenBallot(round, context) {
  return context.season?.currentRound === round.index &&
    ['concurrent', 'teaming', 'song_select'].includes(context.season.currentStage)
}

function makeStage(id, song, name) {
  const { id: songId, name: songName, artist, style, difficulty, mainAttribute, baseVocal, baseDance, risk, description } = song
  return { id, songId, songName, name: name || songName, artist, style, difficulty, mainAttribute, baseVocal, baseDance, risk, description }
}

function makePool(kind, number, quota, stages, stageCapacity = 1) {
  return { id: `${kind}-${number}`, kind, number, quota, stageCapacity, limit: Math.max(quota, 3), stages }
}

function makeTeamSongPool(rows, context) {
  const candidates = new Map()
  for (const row of rows) {
    const song = context.songsById.get(row.songId)
    if (song && song.enabled !== false && !candidates.has(song.id)) candidates.set(song.id, makeStage(row.id, song))
  }
  return makePool('team_show', 0, 1, [...candidates.values()])
}

function makeExtraSongPools(show, context) {
  const pools = new Map()
  const quota = show.lineupStrategy && !planError(show, context.teamCount) ? stageQuota(show, context.teamCount) : 0
  for (const [index, entry] of show.entries.entries()) {
    const song = context.songsById.get(entry.songId)
    if (!song || song.enabled === false) continue
    const number = poolNumber(show, index)
    if (!pools.has(number)) pools.set(number, [])
    pools.get(number).push(makeStage(entry.id, song, entry.name))
  }
  return [...pools].sort(([a], [b]) => a - b)
    .map(([number, stages]) => makePool(show.kind, number, number ? 1 : quota, stages,
      show.lineupStrategy?.type === 'balanced' ? show.lineupStrategy.playersPerStage : 1))
}

async function previewSongPools(round, context, format) {
  const pools = []
  if (!format || format.shows.some(show => show.kind === 'team_show' && show.enabled)) {
    const rows = await RoundSong.find({ roundId: { $in: roundIds(round) } })
    const pool = makeTeamSongPool(rows.filter(row => (round.songReleased || row.released) &&
      resolveSongType(row, context.songsById.get(row.songId)) === 'team_show'), context)
    if (pool.stages.length) pools.push(pool)
  }
  if (round.songReleased) {
    for (const show of format?.shows ?? []) {
      if (show.enabled && ['x_show', 'pk_show'].includes(show.kind)) pools.push(...makeExtraSongPools(show, context))
    }
  }
  return pools
}

function songPoolsWithDetails(pools, context) {
  return pools.map(pool => ({ ...pool, stages: pool.stages.map(stage => {
    const song = context.songsById.get(stage.songId)
    return song ? { ...makeStage(stage.id, song, stage.name), ...stage } : stage
  }) }))
}

async function ballotOptions(round, context, format) {
  const teams = ballotRoster(context)
  const rows = await RoundSong.find({ roundId: { $in: roundIds(round) } })
  return ballotKinds.map(kind => {
    const show = format?.shows.find(show => show.kind === kind && show.enabled)
    function unavailable(reason) { return { kind, pools: [], reason } }
    if (format && !show) return unavailable('本轮未开启此秀')
    if (format?.result || format?.stageResults?.some(result => result.kind === kind)) return unavailable('该秀已结算')
    if (!teams.length || teams.length !== context.teamCount) return unavailable('请先组齐本轮队伍')
    if (kind === 'team_show') {
      if (round.groupingMode === 'song') return unavailable('按歌组队时，团秀曲目随组队确定')
      const teamSongs = rows.filter(row => resolveSongType(row, context.songsById.get(row.songId)) === 'team_show')
      const preassignedTeamIds = [...new Set([...teams.filter(team => team.songId).map(team => team.id),
        ...teamSongs.map(row => row.assignedTeamId).filter(Boolean)])].filter(id => teams.some(team => team.id === id))
      if (round.groupingMode !== 'free' && preassignedTeamIds.length) return unavailable('已有团秀分配')
      if (preassignedTeamIds.length === teams.length) return unavailable('所有队伍已分配团秀曲目')
      const assignedSongIds = new Set(teams.map(team => team.songId).filter(Boolean))
      const pool = makeTeamSongPool(teamSongs.filter(row => !row.assignedTeamId && !assignedSongIds.has(row.songId)), context)
      if (pool.stages.length < teams.length - preassignedTeamIds.length) return unavailable('可选的团秀曲目少于待选歌的队伍数')
      return { kind, pools: [pool], reason: '', preassignedTeamIds }
    }
    if (!show?.lineupStrategy) return unavailable('请先配置该秀的选歌与派人策略')
    const problem = planError(show, teams.length) || pkRosterError(show, context)
    if (problem) return unavailable(problem)
    if (show.entries.length !== show.stageCount || show.entries.some(entry => {
      const song = context.songsById.get(entry.songId)
      return !song || song.enabled === false
    })) return unavailable('请先为全部舞台设置可用曲目')
    if (show.entries.some(entry => entry.playerIds.length || lineupTeamIds(show, entry, context).length)) {
      return unavailable('已有舞台分配或参演名单')
    }
    const pools = makeExtraSongPools(show, context)
    if (kind === 'x_show' && pools.some(pool => pool.number && pool.stages.length < teams.length)) {
      return unavailable('X 秀每个选歌分区都须至少有一首曲目供每队选择')
    }
    return { kind, pools, reason: '' }
  })
}

async function openSongBallot(round, context, format, { kinds, deadline, mode = 'ranked', diceCount = 3,
  game, gamesByKind, turnMinutes, preferenceMinutes, participation = 'representative' }, adminId) {
  if (!canOpenBallot(round, context)) throw formatError('请在本轮组队或选歌阶段开放选歌决策', 409)
  if (!Array.isArray(kinds) || !kinds.length || kinds.length > ballotKinds.length ||
      new Set(kinds).size !== kinds.length || kinds.some(kind => !ballotKinds.includes(kind))) throw formatError('请选择需要投票的秀')
  const existing = await readSongBallots(round)
  if (existing.some(ballot => ballot.kinds.some(kind => kinds.includes(kind)))) {
    throw formatError('所选秀已开启过选歌决策', 409)
  }
  const end = typeof deadline === 'string' ? Date.parse(deadline) : NaN
  if (!Number.isFinite(end) || end <= Date.now()) throw formatError('截止时间须晚于当前时间')
  if (!['ranked', 'bidding', 'claim'].includes(mode) && !isSongDraft(mode)) throw formatError('请选择有效的选歌方式')
  if (mode === 'draw' && (!Number.isInteger(turnMinutes) || turnMinutes < 1 || turnMinutes > 120)) {
    throw formatError('每次轮选时间须为 1 至 120 分钟')
  }
  if (mode === 'challenge') {
    if (!['representative', 'all'].includes(participation)) throw formatError('请选择挑战参与方式')
    if (preferenceMinutes !== undefined && (!Number.isInteger(preferenceMinutes) || preferenceMinutes < 1 || preferenceMinutes > 120)) {
      throw formatError('意向填报时间须为 1 至 120 分钟')
    }
    if (gamesByKind !== undefined && (!gamesByKind || typeof gamesByKind !== 'object' ||
        Object.keys(gamesByKind).length !== kinds.length || !kinds.every(kind => Object.hasOwn(gamesByKind, kind)))) {
      throw formatError('请为所有参与的秀选择排位小游戏')
    }
    const games = gamesByKind ? kinds.map(kind => gamesByKind[kind]) : [game]
    if (games.some(game => typeof game !== 'string' || !Object.hasOwn(draftGames, game))) throw formatError('请选择可用的排位小游戏')
    if (games.some(game => end - Date.now() <= draftGames[game].minimumStartTime)) {
      throw formatError('请为队伍预留足够的小游戏时间')
    }
  }
  if (mode === 'bidding' && (!Number.isInteger(diceCount) || diceCount < 1 || diceCount > 30)) {
    throw formatError('骰子数量须为 1 至 30 的整数')
  }
  const options = (await ballotOptions(round, context, format)).filter(option => kinds.includes(option.kind))
  const unavailable = options.find(option => option.reason)
  if (unavailable) throw formatError(unavailable.reason, 409)
  const pools = options.flatMap(option => option.pools)
  const preassignedTeamIds = options.find(option => option.kind === 'team_show')?.preassignedTeamIds ?? []
  if (preassignedTeamIds.length && kinds.length > 1) {
    throw formatError('已有队伍预分配团秀曲目，请单独为剩余队伍开启团秀选歌', 409)
  }
  const teamIds = ballotRoster(context, { preassignedTeamIds }).map(team => team.id)
  const challenges = mode === 'challenge' && gamesByKind && options.map(({ kind }) => ({ kind, game: gamesByKind[kind], attempts: [] }))
  const ballot = {
    _id: kinds.length === 1 ? `${round.id}:${kinds[0]}` : round.id,
    roundId: round.id, gameId: round.gameId ?? context.season.gameId, kinds,
    mode, sessionId: randomUUID(), pools, ...(preassignedTeamIds.length && { preassignedTeamIds }),
    ...(isSongDraft(mode) && { draft: {
      ...(challenges ? { challenges } : { ...(mode === 'challenge' ? { game } : { turnMinutes }), attempts: [] }),
      ...(mode === 'challenge' && { participation }),
      ...(mode === 'challenge' && preferenceMinutes && { preferenceMinutes, preferences: [] }),
      picks: [], revision: 0
    } }),
    ...(mode === 'claim' && { claims: [], claimsRevision: 0 }),
    ...(mode === 'bidding' && { diceCount, teamPlans: [], plansRevision: 0, diceRevision: 0,
      diceRolls: teamIds.map(teamId => ({ teamId, faces: Array.from({ length: diceCount }, () => randomInt(1, 7)) })) }),
    teamIds, deadline: new Date(end), seed: randomUUID(),
    createdBy: adminId, status: 'open', ballots: []
  }
  await collection().insertOne(ballot)
  return ballot
}

async function cancelSongBallot(ballot) {
  if (ballot?.status !== 'open') throw formatError('当前志愿无法取消', 409)
  await collection().deleteOne({ _id: ballot._id, status: 'open' })
}

function submissionFilter(ballot) {
  return { _id: ballot._id, sessionId: ballot.sessionId ?? { $exists: false }, status: 'open',
    deadline: { $gt: new Date() }, closedEarlyAt: { $exists: false } }
}

function submissionId(vote) {
  return vote.submissionId ?? vote.playerId
}

async function saveSongBallot(ballot, team, playerId, choices, reopenToken) {
  if (isSongDraft(ballot?.mode)) throw formatError('请使用本轮的轮选入口', 409)
  if (ballot?.mode === 'bidding') throw formatError('本轮使用团队筹码，请在队内决策中保存', 409)
  if (ballot?.mode === 'claim') throw formatError('本轮由队长抢选曲目', 409)
  if (ballot?.status !== 'open' || ballot.closedEarlyAt || ballot.deadline.getTime() <= Date.now()) throw formatError('本轮志愿已截止', 409)
  if (!team || !ballot.teamIds.includes(team.id)) throw formatError('请先加入本轮队伍', 403)
  const revoked = ballot.voteRevocations?.find(vote => vote.playerId === playerId)
  if (revoked && reopenToken !== revoked.submissionId) throw formatError('管理员已撤销你的志愿，请刷新后重新提交', 409)
  const previous = ballot.ballots.find(vote => vote.playerId === playerId)
  if (previous) {
    if (JSON.stringify(previous.choices) === JSON.stringify(choices)) return ballot
    throw formatError('每位选手在本轮只能提交一次', 409)
  }
  const vote = { playerId, teamId: team.id, choices, submissionId: randomUUID() }
  const saved = { ...ballot, ballots: [...ballot.ballots, vote] }
  const update = await collection().updateOne({ ...submissionFilter(ballot), votesRevision: ballot.votesRevision ?? { $exists: false },
    'ballots.playerId': { $ne: playerId } }, { $push: { ballots: vote }, $inc: { votesRevision: 1 } })
  if (!update.modifiedCount) throw formatError('志愿已截止或已提交', 409)
  return saved
}

async function saveTeamPlan(ballot, team, playerId, payload) {
  if (ballot?.mode !== 'bidding' || ballot.status !== 'open' || ballot.closedEarlyAt || ballot.deadline.getTime() <= Date.now()) {
    throw formatError('本轮团队筹码尚未开放或已截止', 409)
  }
  if (!team || !ballot.teamIds.includes(team.id)) throw formatError('只有本轮队员可以修改本队方案', 403)
  const roll = ballot.diceRolls?.find(roll => roll.teamId === team.id)
  if (ballot.diceRolls && !roll?.rolledAt) throw formatError('请先掷骰确定本队筹码', 409)
  const budget = roll ? roll.faces.reduce((total, face) => total + face, 0) : ballot.budget
  const previous = ballot.teamPlans.find(plan => plan.teamId === team.id)
  const revision = previous?.revision ?? 0
  if (payload.sessionId !== ballot.sessionId || payload.revision !== revision) {
    throw formatError('本队方案已变更，请载入最新版再修改', 409)
  }
  const updatedAt = new Date().toISOString()
  const submittedOrder = (ballot.plansRevision ?? 0) + 1
  const bids = normalizeBids(ballot.pools, payload.bids, budget, formatError).map(bid => {
    const saved = previous?.bids.find(item => item.poolId === bid.poolId && item.stageId === bid.stageId && item.points === bid.points)
    return { ...bid, submittedAt: saved?.submittedAt ?? (saved ? previous.updatedAt : updatedAt),
      submittedOrder: saved?.submittedOrder ?? (saved ? 0 : submittedOrder) }
  })
  const plan = { teamId: team.id, bids, revision: revision + 1, updatedBy: playerId, updatedAt }
  const teamPlans = [...ballot.teamPlans.filter(item => item.teamId !== team.id), plan]
  const update = await collection().updateOne({ ...submissionFilter(ballot), plansRevision: ballot.plansRevision ?? { $exists: false } },
  { $set: { teamPlans }, $inc: { plansRevision: 1 } })
  if (!update.modifiedCount) throw formatError('本轮筹码已截止或方案有更新，请重新载入', 409)
  return { ...ballot, teamPlans }
}

async function revokeSubmission(ballot, payload, adminId) {
  if (isSongDraft(ballot?.mode)) throw formatError('轮选记录已锁定', 409)
  if (ballot?.status !== 'open' || ballot.closedEarlyAt || ballot.deadline.getTime() <= Date.now()) {
    throw formatError('仅可在选歌截止前撤销提交', 409)
  }
  if (payload.sessionId !== ballot.sessionId) throw formatError('选歌决策已更新，请刷新后重试', 409)
  const revokedAt = new Date().toISOString()
  if (ballot.mode === 'claim') {
    if (!ballot.claims.some(claim => claim.id === payload.claimId)) throw formatError('该席位已更新，请刷新后重试', 409)
    return saveClaims(ballot, ballot.claims.filter(claim => claim.id !== payload.claimId))
  }
  if (ballot.mode === 'bidding') {
    const plan = ballot.teamPlans.find(plan => plan.teamId === payload.teamId)
    if (!plan || plan.revokedAt || plan.revision !== payload.revision) throw formatError('该队方案已更新，请刷新后重试', 409)
    const teamPlans = ballot.teamPlans.map(item => item === plan
      ? { ...plan, bids: [], revision: plan.revision + 1, revokedAt, revokedBy: adminId } : item)
    const update = await collection().updateOne({ ...submissionFilter(ballot), plansRevision: ballot.plansRevision ?? { $exists: false } },
      { $set: { teamPlans }, $inc: { plansRevision: 1 } })
    if (!update.modifiedCount) throw formatError('选歌决策已变更，请刷新后重试', 409)
  } else {
    const vote = ballot.ballots.find(vote => vote.playerId === payload.playerId)
    if (!vote || submissionId(vote) !== payload.submissionId) throw formatError('该选手志愿已更新，请刷新后重试', 409)
    const ballots = ballot.ballots.filter(item => item !== vote)
    const voteRevocations = (ballot.voteRevocations ?? []).filter(item => item.playerId !== vote.playerId)
    voteRevocations.push({ playerId: vote.playerId, submissionId: submissionId(vote), revokedAt, revokedBy: adminId })
    const update = await collection().updateOne({ ...submissionFilter(ballot), votesRevision: ballot.votesRevision ?? { $exists: false } },
      { $set: { ballots, voteRevocations }, $inc: { votesRevision: 1 } })
    if (!update.modifiedCount) throw formatError('选歌决策已变更，请刷新后重试', 409)
  }
  return collection().findOne({ _id: ballot._id })
}

async function rollTeamDice(ballot, team, sessionId, playerId) {
  const roll = ballot?.diceRolls?.find(roll => roll.teamId === team?.id)
  if (!team || (ballot && !ballot.teamIds.includes(team.id))) throw formatError('只有本轮队员可以掷骰', 403)
  if (!roll || sessionId !== ballot.sessionId) throw formatError('当前没有可掷骰的选歌决策', 409)
  if (roll.rolledAt) return ballot
  if (ballot.status !== 'open' || ballot.closedEarlyAt || ballot.deadline.getTime() <= Date.now()) {
    throw formatError('本轮选歌已截止', 409)
  }
  const diceRolls = ballot.diceRolls.map(item => item === roll ? { ...roll, rolledBy: playerId, rolledAt: new Date().toISOString() } : item)
  const update = await collection().updateOne({ _id: ballot._id, status: 'open', diceRevision: ballot.diceRevision,
    deadline: { $gt: new Date() }, closedEarlyAt: { $exists: false } }, { $set: { diceRolls }, $inc: { diceRevision: 1 } })
  if (!update.modifiedCount) throw formatError('掷骰状态已更新，请重新载入', 409)
  return { ...ballot, diceRolls }
}

async function closeSongBallot(round, ballot, actorId, loadContext) {
  if (!ballot) throw formatError('本轮尚未开放选歌决策', 409)
  if (isSongDraft(ballot.mode)) {
    if (ballot.status !== 'open' || songBallotDue(ballot)) return settleSongBallot(round, ballot, loadContext)
    if (draftRevealed(ballot.draft)) throw formatError('本轮仍有队伍等待选曲', 409)
    return progressSongDraft(round, ballot, await loadContext(round), await findShowFormat(round), actorId)
  }
  if (ballot.status === 'open' && !ballot.closedEarlyAt && ballot.deadline.getTime() > Date.now()) {
    const closedEarlyAt = new Date()
    await collection().updateOne({ _id: ballot._id, status: 'open', closedEarlyAt: { $exists: false } }, { $set: { closedEarlyAt, closedBy: actorId } })
    ballot = await findSongBallotById(ballot._id)
  }
  return settleSongBallot(round, ballot, loadContext)
}

function stagePicker(format, context) {
  const used = new Set()
  const shows = new Map((format?.shows ?? []).map(show => [show.kind, { ...show, entries: [...show.entries] }]))
  return (pool, stageId, teamId) => {
    if (pool.kind === 'team_show') {
      if (used.has(stageId)) throw formatError('这首歌已被其他队伍抢选', 409)
      used.add(stageId)
      return
    }
    const show = shows.get(pool.kind)
    const index = show?.entries.findIndex(entry => entry.id === stageId) ?? -1
    if (index < 0 || !show.lineupStrategy) throw formatError('舞台配置已变更，请联系管理员', 409)
    if (lineupTeamIds(show, show.entries[index], context).includes(teamId)) throw formatError('本队已抢选该舞台', 409)
    show.entries[index] = selectStage(show, show.entries[index], context.teamsById.get(teamId), context, false, formatError)
  }
}

function fixedSongSeats(ballot) {
  return [...(ballot?.reservedSeats ?? []), ...(ballot?.claims ?? []), ...(ballot?.draft?.picks ?? [])]
}

async function withdrawSongAssignments(round, kind) {
  const scope = { roundId: { $in: roundIds(round) } }
  const [ballots, format, roundSongs, teamAssignment] = await Promise.all([
    readSongBallots(round), findShowFormat(round), RoundSong.find(scope), getCollection('TeamSong').findOne(scope)
  ])
  const targetKinds = kind ? ballots.find(ballot => ballot.kinds.includes(kind))?.kinds ?? [kind] : null
  const includesKind = candidate => !targetKinds || targetKinds.includes(candidate)
  const assignedSongIds = includesKind('team_show') ? roundSongs.filter(song => song.assignedTeamId).map(song => song.id) : []
  const withdrawTeamSongs = includesKind('team_show') && Boolean(teamAssignment || assignedSongIds.length)
  const withdrawnBallots = ballots.filter(ballot => ballot.kinds.some(includesKind) &&
    (ballot.status !== 'open' || fixedSongSeats(ballot).length || ballot.draft?.pendingPick))
  const affectedKinds = new Set(withdrawnBallots.flatMap(ballot => ballot.kinds))
  if (withdrawTeamSongs) affectedKinds.add('team_show')

  let showsChanged = false
  let hasCast = false
  const shows = format?.shows?.map(show => {
    if (!includesKind(show.kind)) return show
    if (show.lineupStrategy?.type === 'shared' || (!show.lineupStrategy &&
        !(show.stageCount !== undefined && ['x_show', 'pk_show', 'captain_show'].includes(show.kind)))) return show
    const entries = show.entries.map(entry => {
      if (!entry.teamId && !entry.selectedTeamIds?.length) return entry
      if (entry.playerIds?.length) hasCast = true
      showsChanged = true
      affectedKinds.add(show.kind)
      return { ...entry, teamId: '', ...(entry.selectedTeamIds && { selectedTeamIds: [] }) }
    })
    return { ...show, entries }
  })

  if (!affectedKinds.size) return false
  if (format?.result || format?.stageResults?.some(result => affectedKinds.has(result.kind)) ||
      (affectedKinds.has('team_show') && await getCollection('TeamPerformance').findOne(scope))) {
    throw formatError('请先撤回相关公演结算，再撤回歌曲分配', 409)
  }
  if (withdrawTeamSongs && await getCollection('PerformanceValue').findOne({ ...scope, rating: { $in: Object.keys(RATING_TEXTS) } })) {
    throw formatError('本轮已有按歌曲难度生成的团秀评级，请先重置个人评级，再撤回歌曲分配', 409)
  }
  if (hasCast) throw formatError('请先清空已分配舞台的参演名单，再撤回歌曲分配', 409)
  const collections = []
  if (withdrawTeamSongs) collections.push('RoundSong', 'TeamSong')
  if (showsChanged) collections.push('RoundShowFormat')
  if (withdrawnBallots.length) collections.push('RoundSongBallot')
  await replaceRoundData(round, collections, async query => {
    if (withdrawTeamSongs) {
      await getCollection('TeamSong').deleteMany(query)
      await getCollection('RoundSong').updateMany({ ...query, id: { $in: assignedSongIds } }, {
        $set: { assignedTeamId: null, updatedAt: new Date().toISOString() }
      })
    }
    if (showsChanged) {
      await getCollection('RoundShowFormat').updateOne({ _id: round.id }, { $set: { shows }, $inc: { revision: 1 } })
    }
    if (withdrawnBallots.length) await collection().deleteMany({ ...query, _id: { $in: withdrawnBallots.map(ballot => ballot._id) } })
  })
  return true
}

function pickAvailableSeat(ballot, format, context, pool, stageId, teamId) {
  const pick = stagePicker(format, context)
  const seats = fixedSongSeats(ballot)
  if (seats.filter(seat => seat.poolId === pool.id && seat.teamId === teamId).length >= pool.quota) {
    throw formatError('这支队伍在此曲库的选歌配额已用完', 409)
  }
  for (const seat of seats) {
    const assignedPool = ballot.pools.find(item => item.id === seat.poolId)
    if (assignedPool?.kind === pool.kind) pick(assignedPool, seat.stageId, seat.teamId)
  }
  pick(pool, stageId, teamId)
}

async function reserveSongSeat(ballot, format, context, kind, stageId, teamId, remove) {
  if (isSongDraft(ballot.mode)) throw formatError('本轮席位按轮选顺序获得，请进入选歌决策', 409)
  const pool = ballot.pools.find(pool => pool.kind === kind && pool.stages.some(stage => stage.id === stageId))
  if (!pool || !ballot.teamIds.includes(teamId)) throw formatError('请选择本轮选歌范围内的舞台和队伍', 409)
  const reservedSeats = ballot.reservedSeats ?? []
  const matches = seat => seat.poolId === pool.id && seat.stageId === stageId && seat.teamId === teamId
  if (remove && !reservedSeats.some(matches)) throw formatError('该席位没有管理员分配记录', 409)
  if (!remove && reservedSeats.some(matches)) return ballot
  if (!remove) pickAvailableSeat(ballot, format, context, pool, stageId, teamId)
  const next = remove ? reservedSeats.filter(seat => !matches(seat)) :
    [...reservedSeats, { id: randomUUID(), poolId: pool.id, stageId, teamId, assigned: true }]
  const updated = await collection().updateOne({ ...submissionFilter(ballot),
    seatsRevision: ballot.seatsRevision ?? { $exists: false }, claimsRevision: ballot.claimsRevision ?? { $exists: false } },
  { $set: { reservedSeats: next }, $inc: { seatsRevision: 1 } })
  if (!updated.modifiedCount) throw formatError('可分配席位已更新，请刷新后重试', 409)
  return { ...ballot, reservedSeats: next }
}

async function saveClaims(ballot, claims) {
  const updated = await collection().updateOne({ ...submissionFilter(ballot), claimsRevision: ballot.claimsRevision,
    seatsRevision: ballot.seatsRevision ?? { $exists: false } },
    { $set: { claims }, $inc: { claimsRevision: 1 } })
  if (!updated.modifiedCount) throw formatError('抢选状态已更新，请刷新后重试', 409)
  return { ...ballot, claims }
}

async function claimSongStage(round, ballot, format, context, actorId, { sessionId, poolId, stageId }) {
  if (ballot?.mode !== 'claim' || ballot.sessionId !== sessionId || ballot.status !== 'open' || ballot.closedEarlyAt ||
      ballot.deadline.getTime() <= Date.now() || !canOpenBallot(round, context)) throw formatError('本轮抢选尚未开放或已截止', 409)
  const teams = ballotRoster(context, ballot)
  if (teams.length !== ballot.teamIds.length || teams.some(team => !ballot.teamIds.includes(team.id))) {
    throw formatError('本轮队伍有变动，请联系管理员重新开放抢选', 409)
  }
  const team = teams.find(team => team.captainId === actorId && team.players.some(player => player.id === actorId))
  if (!team) throw formatError('只有本轮队长可以抢选', 403)
  const pool = ballot.pools.find(pool => pool.id === poolId && pool.stages.some(stage => stage.id === stageId))
  if (!pool) throw formatError('请选择本轮开放抢选的曲目', 400)
  if (fixedSongSeats(ballot).some(seat => seat.poolId === poolId && seat.stageId === stageId && seat.teamId === team.id)) return ballot
  pickAvailableSeat(ballot, format, context, pool, stageId, team.id)
  return saveClaims(ballot, [...ballot.claims, { id: randomUUID(), poolId, stageId, teamId: team.id }])
}

async function saveDraft(ballot, draft, fields = {}, mustBeOpen = true) {
  const updated = await collection().updateOne({
    ...(mustBeOpen ? submissionFilter(ballot) : { _id: ballot._id, sessionId: ballot.sessionId, status: 'open' }),
    'draft.revision': ballot.draft.revision
  }, { $set: { ...fields, draft: { ...draft, revision: draft.revision + 1 }, error: '' } })
  if (!updated.modifiedCount) throw formatError('轮选已更新，请刷新后重试', 409)
  return findSongBallotById(ballot._id)
}

function assertDraftAction(ballot, team, { sessionId }) {
  if (!team || !ballot?.teamIds.includes(team.id)) throw formatError('只有本轮队员可以参与', 403)
  if (!isSongDraft(ballot.mode) || ballot.sessionId !== sessionId || ballot.status !== 'open' ||
      ballot.deadline.getTime() <= Date.now()) throw formatError('本次轮选操作已截止，请刷新查看进度', 409)
}

function saveDraftChallenge(ballot, challenge) {
  const { challenges } = ballot.draft
  const draft = challenges ? { ...ballot.draft, challenges: challenges.map(item => item.kind === challenge.kind ? challenge : item) } : challenge
  return saveDraft(ballot, draft)
}

function draftWithExpiredAttempts(ballot) {
  const { draft, mode, status, deadline, closedEarlyAt } = ballot
  if (mode !== 'challenge' || status !== 'open' || draftRevealed(draft)) return draft
  return expireDraftAttempts(draft, Math.min(Date.now(), deadline.getTime(), closedEarlyAt?.getTime() ?? Infinity))
}

async function saveDraftTimeouts(ballot) {
  const draft = draftWithExpiredAttempts(ballot)
  if (draft === ballot.draft) return ballot
  const saved = await saveDraft(ballot, draft, {}, false)
  announceSongBallot(saved)
  return saved
}

async function setDraftRepresentative(ballot, team, { sessionId, playerId, expectedAttemptId, kind }) {
  if (ballot?.mode !== 'challenge' || ballot.sessionId !== sessionId || ballot.status !== 'open' ||
      ballot.draft.participation === 'all' || ballot.closedEarlyAt || draftRevealed(ballot.draft) || ballot.deadline.getTime() <= Date.now()) {
    throw formatError('请在挑战截止和揭晓排位前调整出场代表', 409)
  }
  if (!team || !ballot.teamIds.includes(team.id) ||
      (playerId !== null && !team.players.some(player => player.id === playerId))) {
    throw formatError('请选择本队队员作为出场代表')
  }
  const current = draftChallenge(ballot.draft, kind)
  if (!current) throw formatError('请选择要调整出场代表的挑战')
  const challenge = expireDraftChallenge(current, Date.now())
  const attempt = challenge.attempts.find(item => item.teamId === team.id)
  if (attempt?.value != null) throw formatError('本队成绩已提交，出场代表已锁定', 409)
  if ((attempt?.id ?? null) !== expectedAttemptId) {
    throw formatError('本队挑战状态已更新，请核对后重试', 409)
  }
  const representatives = (challenge.representatives ?? []).filter(item => item.teamId !== team.id)
  if (playerId !== null) representatives.push({ teamId: team.id, playerId })
  const attempts = attempt && attempt.playerId !== playerId ? challenge.attempts.filter(item => item !== attempt) : challenge.attempts
  return saveDraftChallenge(ballot, { ...challenge, representatives, attempts })
}

function draftPreferencePhase(ballot) {
  return Boolean(ballot?.mode === 'challenge' && ballot.draft.preferenceMinutes && draftRevealed(ballot.draft))
}

async function saveDraftPreference(ballot, team, playerId, { sessionId, revision, choices, locked }) {
  if (ballot?.mode !== 'challenge' || !ballot.draft.preferenceMinutes || ballot.sessionId !== sessionId || ballot.status !== 'open' ||
      ballot.closedEarlyAt || ballot.deadline.getTime() <= Date.now()) {
    throw formatError('本轮选歌意向尚未开放或已截止', 409)
  }
  if (!team || !ballot.teamIds.includes(team.id)) throw formatError('只有本轮队员可以修改本队意向', 403)
  const draft = draftWithExpiredAttempts(ballot)
  if (!draftHasTeamScore(draft, team.id)) throw formatError('本队有选手提交挑战成绩后即可填报意向', 409)
  const { preferences } = draft
  const previous = preferences.find(item => item.teamId === team.id)
  const isCaptain = team.captainId === playerId
  const changingLock = locked !== undefined
  if ((changingLock || previous?.locked) && !isCaptain) throw formatError('本队意向仅队长可以锁定或在锁定后修改', 403)
  if (revision !== (previous?.revision ?? 0)) throw formatError('本队意向已更新，请载入最新版', 409)
  if (changingLock && (typeof locked !== 'boolean' || choices !== undefined || !previous?.choices.length)) {
    throw formatError('请先保存本队意向再锁定或解锁')
  }
  let nextChoices = previous?.choices
  if (!changingLock) {
    nextChoices = Array.isArray(choices) && !choices.length ? [] : normalizeBallot(ballot.pools, choices, formatError)
  }
  const preference = { teamId: team.id, revision: revision + 1, choices: nextChoices,
    locked: changingLock ? locked : Boolean(previous?.locked) }
  if (preference.locked && !preference.choices.length) throw formatError('请先解锁本队意向再清空')
  return saveDraft(ballot, { ...draft, preferences: [...preferences.filter(item => item !== previous), preference] })
}

async function stopDraftPreferences(round, ballot, { sessionId }, adminId, loadContext) {
  if (!draftPreferencePhase(ballot) || ballot.sessionId !== sessionId) throw formatError('当前没有可停止的意向填报', 409)
  if (ballot.status === 'open' && !songBallotDue(ballot)) {
    ballot = await saveDraft(ballot, ballot.draft, { closedEarlyAt: new Date(), closedBy: adminId }, false)
  }
  return settleSongBallot(round, ballot, loadContext)
}

async function writeDraftGame(ballot, team, playerId, payload, start) {
  assertDraftAction(ballot, team, payload)
  const { attemptId, value, kind, moves } = payload
  const challenge = draftChallenge(ballot.draft, kind)
  if (ballot.mode !== 'challenge' || !challenge || draftRevealed(ballot.draft) || typeof attemptId !== 'string' || !/^[\da-f-]{36}$/i.test(attemptId)) {
    throw formatError('当前没有可提交的排位挑战', 409)
  }
  const allPlayers = ballot.draft.participation === 'all'
  const representative = !allPlayers && challenge.representatives?.find(item => item.teamId === team.id)
  if (representative && representative.playerId !== playerId) throw formatError('请由管理员指定的本队代表挑战', 403)
  const attempt = challenge.attempts.find(item => item.teamId === team.id && (!allPlayers || item.playerId === playerId))
  if (attempt && (attempt.playerId !== playerId || attempt.id !== attemptId)) {
    throw formatError(allPlayers ? '你已使用本场正式挑战机会' : '本队的正式挑战机会已由队员使用', 409)
  }
  const now = Date.now()
  const rules = draftGames[challenge.game]
  if (start) {
    if (attempt) return ballot
    if (ballot.deadline.getTime() - now < rules.minimumStartTime) throw formatError('剩余时间不足以开始挑战', 409)
    const boards = rules.makeBoards?.()
    const next = { id: attemptId, teamId: team.id, playerId, startedAt: now, ...(boards && { boards }) }
    return saveDraftChallenge(ballot, { ...challenge, attempts: [...challenge.attempts, next] })
  }
  if (!attempt) throw formatError('请先开始本队的正式挑战', 409)
  if (attempt.value != null) return ballot
  let score
  if (rules.duration) {
    score = timedDraftScore(rules, attempt, moves, now)
  } else {
    score = calculateShowGame(challenge.game, { value }).value
    if (now - attempt.startedAt < Math.max(rules.minElapsed, challenge.game === 'memory' ? value * 1000 - 500 : 0)) {
      throw formatError('成绩与本次挑战用时不符', 409)
    }
  }
  return saveDraftChallenge(ballot, { ...challenge, attempts: challenge.attempts.map(item =>
    item === attempt ? { ...item, value: score } : item) })
}

function draftSeatOptions(ballot, format, context, turn) {
  return openDraftSeats(ballot, turn, (pool, stageId, owner) => {
    try {
      pickAvailableSeat(ballot, format, context, pool, stageId, owner)
      return true
    } catch (error) {
      if (error.status !== 409) throw error
      return false
    }
  })
}

function makeDraftPick(turn, seat, { automatic = false, selectedByAdmin = false } = {}) {
  return { ...seat, id: randomUUID(), teamId: turn.teamId, automatic,
    ...(automatic ? {} : { picked: true }), ...(selectedByAdmin && { selectedByAdmin }) }
}

async function recordDraftPick(ballot, pick) {
  const { pendingPick, pickDelegates, ...draft } = ballot.draft
  const next = { ...draft, picks: [...draft.picks, pick] }
  const finished = next.picks.length === totalDraftTurns(ballot)
  const fields = {}
  if (ballot.mode === 'draw') {
    const basedOn = pick.automatic ? ballot.deadline.getTime() : Date.now()
    fields.deadline = new Date(finished ? Date.now() : basedOn + next.turnMinutes * 60000)
  }
  return saveDraft(ballot, next, { ...fields, ...(finished && {
    status: 'settling', results: next.picks.map(({ id, ...result }) => result)
  }) }, ballot.mode === 'draw' && !pick.automatic)
}

function assertPickingTurn(ballot, { sessionId, turnIndex }) {
  if (!isSongDraft(ballot?.mode) || draftPreferencePhase(ballot) || ballot.sessionId !== sessionId || ballot.status !== 'open' ||
      (ballot.mode === 'draw' && ballot.deadline.getTime() <= Date.now())) {
    throw formatError('本次轮选操作已截止，请刷新查看进度', 409)
  }
  const turn = draftTurn(ballot)
  if (!turn || turn.index !== turnIndex) throw formatError('当前选曲顺位已更新，请刷新查看进度', 409)
  return turn
}

function canPickChallengeSong(ballot, team, playerId) {
  return team?.captainId === playerId || Boolean(ballot.draft.pickDelegates?.includes(playerId))
}

async function setDraftPicker(ballot, context, payload) {
  if (ballot?.mode !== 'challenge') throw formatError('仅挑战排位轮选可授权队员选曲', 409)
  const turn = assertPickingTurn(ballot, payload)
  if (ballot.draft.pendingPick) throw formatError('本席已选曲，选曲权限已锁定', 409)
  const { playerId, allowed } = payload
  const team = context.teamsById.get(turn.teamId)
  if (typeof allowed !== 'boolean' || !team?.players.some(player => player.id === playerId && player.id !== team.captainId)) {
    throw formatError('请选择当前队伍的非队长成员并设置选曲权限')
  }
  const pickDelegates = ballot.draft.pickDelegates ?? []
  if (pickDelegates.includes(playerId) === allowed) return ballot
  const next = allowed ? [...pickDelegates, playerId] : pickDelegates.filter(id => id !== playerId)
  return saveDraft(ballot, { ...ballot.draft, pickDelegates: next }, {}, false)
}

async function pickDraftSong(round, ballot, context, format, team, payload, loadContext, actor) {
  const admin = actor.role === 'admin'
  if (admin && ballot?.mode !== 'challenge') throw formatError('仅支持为挑战排位轮选代选', 403)
  if (!admin && (!team || !ballot?.teamIds.includes(team.id))) {
    throw formatError('只有本轮队员可以参与', 403)
  }
  const turn = assertPickingTurn(ballot, payload)
  if (!admin && turn.teamId !== team.id) throw formatError('当前未轮到本队选曲', 409)
  if (!admin && ballot.mode === 'challenge' && !canPickChallengeSong(ballot, team, actor.userId)) {
    throw formatError('本席仅队长和管理员授权的本队成员可以选曲', 403)
  }
  if (ballot.draft.pendingPick) throw formatError('本席已选曲，等待管理员推进', 409)
  await assertBallotConfiguration(round, ballot, context, format)
  const seat = draftSeatOptions(ballot, format, context, turn)
    .find(seat => seat.poolId === payload.poolId && seat.stageId === payload.stageId)
  if (!seat) throw formatError('该席位已占用或选中后无法满足其他队伍的配额', 409)
  const pick = makeDraftPick(turn, seat, { selectedByAdmin: admin })
  if (ballot.mode === 'challenge') {
    return saveDraft(ballot, { ...ballot.draft, pendingPick: pick }, {}, false)
  }
  const saved = await recordDraftPick(ballot, pick)
  return saved.status === 'settling' ? settleSongBallot(round, saved, loadContext) : saved
}

async function advanceDraftTurn(round, ballot, context, format, payload, loadContext) {
  if (ballot?.mode !== 'challenge') throw formatError('仅挑战排位轮选可手动推进', 409)
  const turn = assertPickingTurn(ballot, payload)
  const { pendingPick } = ballot.draft
  if ((pendingPick?.id ?? null) !== payload.expectedPickId) {
    throw formatError('本席选曲已更新，请核对后重试', 409)
  }
  await assertBallotConfiguration(round, ballot, context, format)
  const pick = pendingPick ?? makeDraftPick(turn, timeoutSeat(ballot, turn, draftSeatOptions(ballot, format, context, turn)),
    { automatic: true, selectedByAdmin: true })
  const saved = await recordDraftPick(ballot, pick)
  return saved.status === 'settling' ? settleSongBallot(round, saved, loadContext) : saved
}

async function progressSongDraft(round, ballot, context, format, earlyAdminId) {
  await assertBallotConfiguration(round, ballot, context, format)
  if (!draftRevealed(ballot.draft)) {
    ballot = { ...ballot, draft: draftWithExpiredAttempts(ballot) }
    const fields = {}
    if (ballot.mode === 'draw') {
      const basedOn = earlyAdminId ? Date.now() : ballot.deadline.getTime()
      fields.deadline = new Date(basedOn + ballot.draft.turnMinutes * 60000)
    } else if (ballot.draft.preferenceMinutes) {
      fields.deadline = new Date(Date.now() + ballot.draft.preferenceMinutes * 60000)
    } else if (earlyAdminId) {
      fields.closedEarlyAt = new Date()
      fields.closedBy = earlyAdminId
    }
    const { challenges } = ballot.draft
    const rankings = challenges ? { revealedAt: new Date(), challenges: challenges.map(challenge => ({ ...challenge, order: draftOrder(ballot, challenge) })) } :
      { order: draftOrder(ballot) }
    const poolTurns = Boolean(challenges || ballot.draft.preferenceMinutes || ballot.pools.some(pool => pool.kind === 'pk_show'))
    ballot = await saveDraft(ballot, { ...ballot.draft, ...rankings, ...(poolTurns && { poolTurns }) }, fields, false)
  }
  while (ballot.mode === 'draw' && ballot.status === 'open' && ballot.deadline.getTime() <= Date.now()) {
    const turn = draftTurn(ballot)
    const seats = draftSeatOptions(ballot, format, context, turn)
    ballot = await recordDraftPick(ballot, makeDraftPick(turn, timeoutSeat(ballot, turn, seats), { automatic: true }))
  }
  announceSongBallot(ballot)
  return ballot
}

async function allocateDraftPreferences(ballot, context, format) {
  const picks = []
  const draft = { ...ballot.draft, picks }
  const workingBallot = { ...ballot, draft }
  const preferences = new Map(draft.preferences.map(item => [item.teamId, item.choices]))
  const pools = new Map(ballot.pools.map(pool => [pool.id, pool]))
  const pick = stagePicker(format, context)
  for (let turn = draftTurn(workingBallot); turn; turn = draftTurn(workingBallot)) {
    const choices = preferences.get(turn.teamId)?.find(choice => choice.poolId === turn.poolId)?.stageIds ?? []
    const seats = openDraftSeats(workingBallot, turn)
    const byStage = new Map(seats.map(seat => [seat.stageId, seat]))
    const trySeat = ({ poolId, stageId }) => {
      try {
        pick(pools.get(poolId), stageId, turn.teamId)
        return true
      } catch (error) {
        if (error.status !== 409) throw error
        return false
      }
    }
    const index = choices.findIndex(id => byStage.has(id) && trySeat(byStage.get(id)))
    const seat = index >= 0 ? byStage.get(choices[index]) : timeoutSeat(ballot, turn, seats, trySeat)
    picks.push({ ...makeDraftPick(turn, seat, { automatic: index < 0 }), ...(index >= 0 && { rank: index + 1 }) })
  }
  return saveDraft(ballot, draft, { status: 'settling', results: picks.map(({ id, ...result }) => result) }, false)
}

function planAssignments(ballot, teams, format, context) {
  const pick = stagePicker(format, context)
  const validBallots = ballot.ballots.filter(ballot => teams.some(team => team.id === ballot.teamId &&
    team.players.some(player => player.id === ballot.playerId)))
  return allocateBallot(ballot.pools, teams, validBallots, ballot.seed, (pool, stageId, teamId) => {
    try {
      pick(pool, stageId, teamId)
      return true
    } catch (error) {
      if (error.status !== 409) throw error
      return false
    }
  }, { teamPlans: ballot.mode === 'bidding' ? ballot.teamPlans : undefined, claims: fixedSongSeats(ballot) })
}

async function applyAssignments(round, ballot, format) {
  const teamResults = ballot.results.filter(result => result.poolId === 'team_show-0')
  const extraKinds = ballot.kinds.filter(kind => kind !== 'team_show')
  const teamPool = ballot.pools.find(pool => pool.kind === 'team_show')
  const collections = ['RoundSongBallot']
  if (teamPool) collections.push('RoundSong', 'TeamSong')
  if (extraKinds.length) collections.push('RoundShowFormat')
  const now = new Date().toISOString()
  await replaceRoundData(round, collections, async query => {
    for (const result of teamResults) {
      const stage = teamPool.stages.find(stage => stage.id === result.stageId)
      const update = await getCollection('RoundSong').updateOne({ ...query, id: stage.id, songId: stage.songId,
        assignedTeamId: { $in: [null, result.teamId] } }, { $set: { assignedTeamId: result.teamId, updatedAt: now } })
      if (update.matchedCount !== 1) throw formatError('团秀曲库已更改，请核对本轮曲目', 409)
      await getCollection('TeamSong').updateOne({ roundId: round.id, teamId: result.teamId, songId: stage.songId }, {
        $setOnInsert: { id: randomUUID(), roundIndex: round.index, assignedBy: ballot.createdBy, createdAt: now, updatedAt: now }
      }, { upsert: true })
    }
    if (extraKinds.length) {
      const shows = format.shows.map(show => extraKinds.includes(show.kind) ? { ...show, entries: show.entries.map(entry => {
        const pool = ballot.pools.find(pool => pool.kind === show.kind && pool.stages.some(stage => stage.id === entry.id))
        const owners = pool ? ballot.results.filter(result => result.poolId === pool.id && result.stageId === entry.id)
          .map(result => result.teamId) : []
        return show.kind === 'x_show' ? { ...entry, teamId: owners[0] ?? '' } : { ...entry, selectedTeamIds: owners }
      }) } : show)
      await getCollection('RoundShowFormat').updateOne({ _id: round.id }, { $set: { shows }, $inc: { revision: 1 } })
    }
    await collection().updateOne({ _id: ballot._id }, { $set: { status: 'settled', settledAt: now, error: '' } })
  })
  announceSongBallot(ballot)
  return findSongBallotById(ballot._id)
}

function announceSongBallot(ballot) {
  if (ballot.gameId) {
    require('../socket/sfGame').broadcastSfGame(ballot.gameId, { path: '/performance/show-format/song-ballot', method: 'POST' })
  }
}

async function assertBallotConfiguration(round, ballot, context, format) {
  const teams = ballotRoster(context, ballot)
  if (teams.length !== ballot.teamIds.length || teams.some(team => !ballot.teamIds.includes(team.id))) {
    throw formatError('本轮队伍有变动，请取消选歌后重新开放', 409)
  }
  const options = (await ballotOptions(round, context, format)).filter(option => ballot.kinds.includes(option.kind))
  const pools = options.flatMap(option => option.pools)
  const signature = pools => JSON.stringify(pools.map(({ id, quota, stageCapacity, stages }) =>
    [id, quota, stageCapacity ?? 1, stages.map(({ id, songId }) => [id, songId]).sort()]))
  if (signature(pools) !== signature(ballot.pools)) throw formatError('本轮曲库或舞台配置有变动，请取消选歌后重新开放', 409)
  return teams
}

function songBallotDue(ballot) {
  if (ballot?.status === 'settling') return true
  return ballot?.status === 'open' &&
    !(ballot.mode === 'challenge' && !ballot.draft.preferenceMinutes && draftRevealed(ballot.draft)) &&
    (Boolean(ballot.closedEarlyAt) || ballot.deadline.getTime() <= Date.now())
}

async function settleSongBallot(round, ballot, loadContext) {
  if (!songBallotDue(ballot)) return ballot
  try {
    const format = await findShowFormat(round)
    if (ballot.status === 'open') {
      const context = await loadContext(round)
      if (draftPreferencePhase(ballot)) {
        await assertBallotConfiguration(round, ballot, context, format)
        ballot = await allocateDraftPreferences(ballot, context, format)
      } else if (isSongDraft(ballot.mode)) {
        ballot = await progressSongDraft(round, ballot, context, format)
      } else {
        const teams = await assertBallotConfiguration(round, ballot, context, format)
        const results = planAssignments(ballot, teams, format, context)
        await collection().updateOne({ _id: ballot._id, status: 'open' }, { $set: { status: 'settling', results } })
        ballot = await findSongBallotById(ballot._id)
      }
      if (ballot?.status !== 'settling') return ballot
    }
    return await applyAssignments(round, ballot, format)
  } catch (error) {
    if (!error.status) console.error('Song ballot settlement failed:', error)
    const message = error.status ? error.message : '分配暂未完成，系统会自动重试'
    await collection().updateOne({ _id: ballot._id }, { $set: { error: message } })
    return { ...ballot, error: message }
  }
}

function scheduleSongBallots(server, loadContext) {
  let running = false
  async function checkDeadlines() {
    if (running) return
    running = true
    try {
      const due = await collection().find({ $or: [
        { status: 'settling' },
        { status: 'open', $nor: [
          { mode: 'challenge', 'draft.preferenceMinutes': { $exists: false }, 'draft.order': { $exists: true } },
          { mode: 'challenge', 'draft.preferenceMinutes': { $exists: false }, 'draft.revealedAt': { $exists: true } }
        ],
          $or: [{ deadline: { $lte: new Date() } }, { closedEarlyAt: { $exists: true } }] }
      ] }).toArray()
      for (const ballot of due) {
        const round = await Round.findOne({ id: ballot.roundId })
        if (round) await withRoundMutation(round, async () => {
          const current = await findSongBallotById(ballot._id)
          if (current?.sessionId === ballot.sessionId) await settleSongBallot(round, current, loadContext)
        })
      }
    } catch (error) {
      console.error('Song ballot deadline check failed:', error)
    } finally {
      running = false
    }
  }
  const timer = setInterval(checkDeadlines, 5000)
  timer.unref()
  server.once('close', () => clearInterval(timer))
  void checkDeadlines()
}

module.exports = {
  assertSongBallotAllows, ballotKinds, ballotOptions, ballotRoster, canOpenBallot, cancelSongBallot, closeSongBallot,
  claimSongStage, fixedSongSeats, openSongBallot, previewSongPools, readSongBallots, reserveSongSeat, revokeSubmission, rollTeamDice, saveSongBallot, saveTeamPlan, scheduleSongBallots,
  settleSongBallot, songBallotDue, songPoolsWithDetails, submissionId, withdrawSongAssignments, draftWithExpiredAttempts, saveDraftTimeouts,
  advanceDraftTurn, canPickChallengeSong, draftPreferencePhase, draftSeatOptions, pickDraftSong, saveDraftPreference,
  setDraftPicker, setDraftRepresentative, stopDraftPreferences, writeDraftGame
}
