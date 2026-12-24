const express = require('express')
const { randomUUID } = require('node:crypto')
const { auth, requireAdmin } = require('../middleware/auth')
const { getCollection } = require('../config/db')
const Season = require('../models/Season')
const Round = require('../models/Round')
const RoundTeam = require('../models/RoundTeam')
const RoundTeamMember = require('../models/RoundTeamMember')
const TeamSong = require('../models/TeamSong')
const Song = require('../models/Song')
const User = require('../models/User')
const TeamPerformance = require('../models/TeamPerformance')
const PlayerPerformance = require('../models/PlayerPerformance')
const PerformanceValue = require('../models/PerformanceValue')
const PerformanceRoundState = require('../models/PerformanceRoundState')
const AudienceVoteFinalRanking = require('../models/AudienceVoteFinalRanking')
const AudienceVoteSession = require('../models/AudienceVoteSession')
const AudienceMember = require('../models/AudienceMember')
const Elimination = require('../models/Elimination')
const DangerConfirm = require('../models/DangerConfirm')
const { roundIds, findShowFormat, showTeamRatingRules, withRoundMutation, replaceRoundData } = require('../services/performanceMutation')
const { ensureRoundAudience, generateAudienceVoteForRound } = require('../services/audienceVoteService')
const { SHOW_LABELS, formatError, normalizeShows, showEntries, calculateShow, calculateFormat, rankBy, rankShowTeamsByGroup } = require('../services/performanceFormat')
const { planError, pkRosterError, assertPkSingleStage, poolNumber, lineupTeamIds, stageQuota, teamSongsReady, selectStage, castStage, usesCaptainLineup } = require('../services/showLineupStrategy')
const { assertSongBallotAllows, ballotKinds, fixedSongSeats, readSongBallots, reserveSongSeat } = require('../services/songBallot')
const { createSongBallotRouter } = require('./songBallot')
const {
  settledShows, adminShowView, adminFormatResult, matrixGroups, playerMatrixGroups, selectMatrixBallot, matrixPage, visibleFormatResults,
  addScoreReveal, teamRatingReveals, liveFormatStandings, formatStandingColumns
} = require('../services/performanceFormatReveal')
const { createShowGameRouter } = require('./showStageGame')
const { loadShowGameContributions } = require('../services/showStageGame')
const { loadShowFilmContext, addShowFilms } = require('../services/showStageFilm')
const { SHOW_JUDGE_COUNT } = require('../services/showAudienceScoring')
const { readSafetyRules, applyMatchupPlans, normalizeSafetyRules, snapshotSafety, snapshotMatchupSafety, snapshotShowSafety, showSafety } = require('../services/performanceSafety')

const collection = () => getCollection('RoundShowFormat')
const outputCollections = [
  'RoundShowFormat', 'TeamPerformance', 'PlayerPerformance',
  'AudienceVoteSession', 'AudienceVote', 'AudienceMember', 'AudienceVoteFinalRanking'
]

async function clearShowSettlement(round, format, updates = {}, extraCollections = []) {
  const { result, settledAt, settledBy, ...saved } = format
  const next = {
    ...saved, revision: format.revision + 1, stageResults: [], openedShows: [], revealed: [],
    scoreReveals: [], ratingReveals: [], matrixVisibility: [], published: false,
    ...(showFormatHasStarted(format) && { performanceStarted: true }), ...updates
  }
  if (!result && !extraCollections.length) {
    await collection().replaceOne({ _id: round.id }, next)
    return next
  }

  const collections = [...outputCollections, ...extraCollections]
  await replaceRoundData(round, collections, async query => {
    for (const name of collections) {
      if (name !== 'RoundShowFormat') await getCollection(name).deleteMany(query)
    }
    await collection().replaceOne({ _id: round.id }, next)
  })
  return next
}

async function restartShowFormat(round, format, resetPlayerResults) {
  const updates = {
    ballotSeed: randomUUID(),
    performanceStarted: showFormatHasStarted(format) || await roundPerformanceStarted(round)
  }
  const extraCollections = ['AudienceTeamVote', 'PerformanceRoundState']
  if (resetPlayerResults) {
    updates.seed = randomUUID()
    extraCollections.push('PerformanceValue', 'ShowGamePlay')
  }
  return clearShowSettlement(round, format, updates, extraCollections)
}

async function loadContext(round) {
  const filter = { roundId: { $in: roundIds(round) } }
  const [teams, members, assignments, songs, users, season, performanceStarted] = await Promise.all([
    RoundTeam.find(filter), RoundTeamMember.find(filter), TeamSong.find(filter), Song.find({}),
    User.find({ role: { $ne: 'admin' }, status: { $ne: 'eliminated' } }), Season.findOne({ id: round.seasonId }),
    roundPerformanceStarted(round)
  ])
  const usersById = new Map(users.filter(user => !user.gameId || !season?.gameId || user.gameId === season.gameId)
    .map(user => [user.id, { id: user.id, name: user.name, attributes: user.attributes }]))
  const teamSongs = new Map(assignments.map(assignment => [assignment.teamId, assignment.songId]))
  const roster = teams.sort((a, b) => (a.index ?? Infinity) - (b.index ?? Infinity) || a.name.localeCompare(b.name, 'zh-CN'))
    .map(team => ({ id: team.id, name: team.name, captainId: team.captainId, songId: teamSongs.get(team.id) ?? null, players: [] }))
  const teamsById = new Map(roster.map(team => [team.id, team]))
  const added = new Set()
  for (const member of members) {
    const player = usersById.get(member.playerId)
    const team = teamsById.get(member.teamId)
    if (!player || !team || added.has(player.id)) continue
    team.players.push(player)
    added.add(player.id)
  }
  const availableSongs = songs.filter(song => !song.gameId || !season?.gameId || song.gameId === season.gameId)
  return {
    teams: roster, teamsById, songsById: new Map(availableSongs.map(song => [song.id, song])),
    roundIndex: round.index, teamCount: round.teamCount ?? roster.length, season, performanceStarted
  }
}

async function roundPerformanceStarted(round) {
  return Boolean(await PerformanceRoundState.findOne({ roundId: { $in: roundIds(round) }, started: true }))
}

function showFormatHasStarted(format) {
  // Older restarts kept the new ballot seed after clearing the performance state and results.
  return Boolean(format?.result || format?.stageResults?.some(result => result.kind !== 'pre_show') ||
    (format?.performanceStarted ?? format?.ballotSeed))
}

function canEditShowRules(format, { season, roundIndex, performanceStarted }) {
  return Boolean(season && !performanceStarted && !showFormatHasStarted(format) &&
    (season.currentRound < roundIndex || (season.currentRound === roundIndex &&
      !['danger_confirm', 'elimination', 'completed'].includes(season.currentStage))))
}

function requireCurrentPerformance(round, season) {
  if (season?.currentRound !== round.index || season.currentStage !== 'performance') {
    throw formatError('请先将赛程推进到当前轮的公演阶段', 409)
  }
}

function requireShowActivity(round, season, kind) {
  if (kind === 'pre_show' && season?.currentRound === round.index && season.currentStage === 'concurrent') return
  requireCurrentPerformance(round, season)
}

async function requireEditable(round, format, season) {
  if (!season || round.index < season.currentRound ||
      (round.index === season.currentRound && ['danger_confirm', 'elimination', 'completed'].includes(season.currentStage)) ||
      format?.result ||
      await TeamPerformance.findOne({ roundId: { $in: roundIds(round) } })) {
    throw formatError('该轮赛制已锁定', 409)
  }
}

function requireRevision(format, revision) {
  if (revision !== (format?.revision ?? 0)) throw formatError('本轮赛制已更新，请重新载入后再操作', 409)
}

function lineupView(format, context, round, actor, ballots, teamWorkspace = false) {
  const admin = actor.role === 'admin'
  const memberTeam = context.teams.find(team => team.players.some(player => player.id === actor.userId))
  const captain = memberTeam?.captainId === actor.userId ? memberTeam : null
  if (!admin && !captain && (!teamWorkspace || !memberTeam)) throw formatError('请先加入本轮队伍', 403)
  const season = context.season
  const current = season?.currentRound === round.index
  const adminEditable = admin && canManageLineups(format, context)
  const adminInPerformance = admin && current && season.currentStage === 'performance'
  const castOpen = current && ['concurrent', 'teaming'].includes(season?.currentStage) &&
    (round.teamReleased || (round.groupingMode === 'song' && round.songReleased))
  const songsOpen = current && ['concurrent', 'song_select'].includes(season?.currentStage) && round.songReleased
  const strategyCastOpen = castOpen || (current && season.currentStage === 'song_select' && round.songReleased)
  const availableTeams = context.teams.filter(team => team.players.length)
  const settled = new Map(settledShows(format).map(show => [show.kind, show]))
  return {
    castEditable: Boolean(!format?.result && (adminEditable || (!admin && castOpen))),
    songsEditable: Boolean(!format?.result && (adminEditable || (!admin && songsOpen))),
    captainTeamId: (teamWorkspace ? memberTeam : captain)?.id ?? null, revision: format?.revision ?? 0,
    shows: (format?.shows ?? []).filter(show => show.enabled && show.kind !== 'team_show').map(show => {
      const { kind, scoreSource, stageCount, lineupStrategy } = show
      const settledShow = settled.get(kind)
      const locked = Boolean(format.result || settledShow)
      const adminShowEditable = adminEditable || (kind === 'pre_show' && adminInPerformance)
      const autoCast = usesCaptainLineup(show)
      const settledStages = autoCast ? settledShow?.stages : undefined
      const entries = autoCast && !settledStages ? showEntries(show, context) : show.entries
      const ballot = ballots.find(item => item.kinds.includes(kind))
      const ballotManaged = Boolean(ballot)
      const activeDecision = ballotManaged && ballot.status !== 'settled'
      const fixedSeats = admin && activeDecision ? fixedSongSeats(ballot).filter(seat => ballot.pools.some(pool => pool.id === seat.poolId && pool.kind === kind)) : []
      const assignmentEditable = admin && !locked && canManageLineups(format, context) &&
        (lineupStrategy ? lineupStrategy.type !== 'shared' : ['x_show', 'pk_show', 'captain_show'].includes(kind)) &&
        (!activeDecision || (ballot.status === 'open' && !ballot.closedEarlyAt && ballot.deadline.getTime() > Date.now()))
      const songsConfirmed = ballotManaged && ballot.status === 'settled' && current &&
        ['concurrent', 'teaming', 'song_select'].includes(season?.currentStage)
      return {
        kind, scoreSource, stageCount, locked, assignmentEditable, singleStagePerPlayer: show.singleStagePerPlayer === true,
        songsEditable: Boolean(!locked && !ballotManaged && (adminShowEditable || (!admin && !lineupStrategy && songsOpen))),
        castEditable: Boolean(!autoCast && !locked && (adminShowEditable || (!admin &&
          (lineupStrategy ? strategyCastOpen || songsConfirmed : castOpen)))),
        ...(lineupStrategy && {
          lineupStrategy, ballotManaged, planError: planError(show, context.teamCount), stageQuota: stageQuota(show, context.teamCount),
          readyTeams: availableTeams.filter(team => teamSongsReady(show, team.id, context)).map(team => team.id),
          stageCapacity: lineupStrategy.type === 'shared' ? context.teamCount :
            lineupStrategy.type === 'balanced' ? lineupStrategy.playersPerStage : 1
        }),
        entries: entries.map(({ score, ...entry }, index) => {
          const fixed = fixedSeats.filter(seat => seat.stageId === entry.id)
          const song = context.songsById.get(entry.songId)
          const stage = { ...entry, songName: song?.name }
          const settledStage = settledStages?.find(row => row.id === entry.id)
          if (settledStage) stage.playerIds = settledStage.members.map(member => member.playerId)
          if (kind === 'pk_show' && song) {
            const { id, name, artist, style, difficulty, mainAttribute, baseVocal, baseDance, risk, description } = song
            stage.song = { id, name, artist, style, difficulty, mainAttribute, baseVocal, baseDance, risk, description, type: kind }
          }
          if (!lineupStrategy) return { ...stage, selectedTeamIds: entry.teamId ? [entry.teamId] : [] }
          return { ...stage, selectedTeamIds: [...lineupTeamIds(show, entry, context), ...fixed.map(seat => seat.teamId)],
            pool: poolNumber(show, index), ...(admin && activeDecision && { removableTeamIds: fixed.filter(seat => seat.assigned).map(seat => seat.teamId) }) }
        }).filter(entry => !teamWorkspace || admin || (lineupStrategy ? entry.selectedTeamIds?.includes(memberTeam?.id) :
          entry.teamId && (entry.teamId === memberTeam?.id || entry.allowGuests)))
      }
    }),
    teams: context.teams.map(team => ({
      id: team.id, name: team.name,
      players: team.players.map(({ id, name }) => ({ id, name }))
    })),
    songs: [...context.songsById.values()].filter(song => song.enabled !== false).map(({ id, name }) => ({ id, name }))
  }
}

function ruleSettings(shows) {
  return shows.map(({ entries, stageCount, lineupStrategy, singleStagePerPlayer, ...rules }) => rules)
}

function canManageLineups(format, context) {
  const { season, roundIndex } = context
  return Boolean(!format?.result && season && (season.currentRound < roundIndex ||
    (season.currentRound === roundIndex && ['preparation', 'captain_vote', 'concurrent', 'teaming', 'song_select', 'training', 'performance_draw'].includes(season.currentStage))))
}

function allocationSettings(show) {
  const policy = show?.lineupStrategy
  return [show?.stageCount, policy?.type === 'team' ? { type: policy.type, stagesPerTeam: policy.stagesPerTeam, selection: policy.selection } : policy]
}

function lineupPlanLock(show, format, context, ballots) {
  if (format?.stageResults?.some(result => result.kind === show.kind)) return '本秀已结算'
  if (!canEditShowRules(format, context)) return '公演开始后锁定舞台和派人策略'
  const ballot = ballots?.find(item => item.kinds.includes(show.kind))
  if (ballot) {
    if (ballot.status === 'settled') return '本秀已统一分配曲目，舞台配额和分区已锁定'
    if (ballot.status === 'settling') return '本轮正在分配曲目，请等待结果'
    return '请先在选歌管理取消本轮正在进行的决策'
  }
  if (show.lineupStrategy && show.entries.some(entry => entry.teamId || entry.playerIds.length || entry.selectedTeamIds?.length)) {
    return '请先在参演名单清空本秀名单，并在选歌管理撤回已分配的舞台'
  }
  return ''
}

function xShowCastSizeLock(show, format, context) {
  if (format?.stageResults?.some(result => result.kind === show.kind)) return '本秀已结算'
  if (!canEditShowRules(format, context)) return '公演开始后锁定每场人数'
  return show.entries.some(entry => entry.playerIds.length) ? '调整每场人数前，请先清空本秀参演名单' : ''
}

function canEditMatchups(format, season, roundIndex) {
  return Boolean(format && !format.result && season?.currentRound === roundIndex &&
    ['concurrent', 'teaming', 'song_select', 'training', 'performance_draw', 'performance'].includes(season.currentStage))
}

function canEditConcurrentFormat(format, context) {
  const { season, roundIndex } = context
  return Boolean(format && canEditShowRules(format, context) &&
    season.currentRound === roundIndex && season.currentStage === 'concurrent')
}

async function updatePkPlans(round, plans, previous, format) {
  const updated = applyMatchupPlans(plans, previous)
  const settledKinds = new Set((format?.stageResults ?? []).map(show => show.kind))
  for (const [index, rule] of previous.entries()) {
    if (!settledKinds.has(rule.compareBy)) continue
    const plan = plans[index]
    if (plan?.previousIndex !== index || plan.compareBy !== rule.compareBy || plan.teamCount !== rule.teamIds.length ||
        plan.safeCount !== (rule.safeCount ?? 1) || plan.dangerCount !== (rule.dangerCount ?? 0)) {
      throw formatError(`第 ${index + 1} 场 PK 的成绩已结算，场次和名额已锁定`, 409)
    }
  }
  if (updated.some((rule, index) => settledKinds.has(rule.compareBy) && !settledKinds.has(previous[index]?.compareBy))) {
    throw formatError('新增或调整的 PK 须使用尚未结算的成绩来源', 409)
  }
  const current = await Round.findOne({ id: round.id })
  for (const step of current?.eliminationSteps ?? []) {
    if (step.kind !== 'teams' || step.source !== 'matchup') continue
    const index = step.matchNumber - 1
    if (plans[index]?.previousIndex !== index || step.positions.some(position => position > updated[index].teamIds.length)) {
      throw formatError(`淘汰步骤已引用第 ${step.matchNumber} 场 PK 的名次，请先调整淘汰步骤`, 409)
    }
  }
  return updated
}

function stageLineup(entries) {
  return entries.map(({ score, ...entry }) => entry)
}

function resizeShowStages(show) {
  if (show.stageCount === undefined) return show
  const entries = [...show.entries]
  for (let index = entries.length - 1; index >= 0 && entries.length > show.stageCount; index--) {
    const entry = entries[index]
    if (!entry.teamId && !entry.songId && !entry.playerIds.length && !entry.selectedTeamIds?.length && entry.score == null) entries.splice(index, 1)
  }
  if (entries.length > show.stageCount) {
    throw formatError(`${SHOW_LABELS[show.kind]}已有参演安排或曲目，请先清空相应舞台后再减少数量`, 409)
  }
  while (entries.length < show.stageCount) {
    entries.push({
      id: randomUUID(), teamId: '', name: '', group: '全场', playerIds: [], songId: null, score: null,
      allowGuests: !show.lineupStrategy && (show.kind === 'pk_show' || show.kind === 'captain_show')
    })
  }
  return { ...show, entries }
}

function adminState(format, context, ballots) {
  const settled = settledShows(format).map(adminShowView)
  const xShow = format?.shows.find(show => show.kind === 'x_show' && show.lineupStrategy?.type === 'team')
  const rulesEditable = canEditShowRules(format, context)
  const concurrentEditable = canEditConcurrentFormat(format, context)
  return {
    revision: format?.revision ?? 0, shows: format?.shows ?? null,
    result: format?.result ? { ...format.result, shows: settled } : null,
    revealed: format?.revealed ?? [], published: format?.published ?? false, matrixVisibility: format?.matrixVisibility ?? [],
    stageResults: format?.result ? [] : settled, scoreReveals: format?.scoreReveals ?? [],
    openedShows: format?.openedShows ?? [], ratingReveals: format ? teamRatingReveals(format, settled) : [],
    liveStandings: format ? liveFormatStandings(format, context.teams) : null,
    standingsColumns: format ? formatStandingColumns(format, settled, context.songsById) : [],
    rulesLocked: !rulesEditable,
    concurrentScoringEditable: concurrentEditable,
    lineupPlansEditable: rulesEditable,
    pkParticipationEditable: rulesEditable && !settled.some(show => show.kind === 'pk_show'),
    lineupPlanLocks: Object.fromEntries((format?.shows ?? []).filter(show => show.kind !== 'team_show')
      .map(show => [show.kind, lineupPlanLock(show, format, context, ballots)])),
    xShowCastSizeLock: xShow ? xShowCastSizeLock(xShow, format, context) : '',
    matchupsEditable: canEditMatchups(format, context.season, context.roundIndex),
    concurrentPkPlansEditable: concurrentEditable,
    safetyRules: readSafetyRules(format?.safetyRules), safeTeams: showSafety(format, true),
    teams: context.teams.map(team => ({
      ...team, players: team.players.map(({ id, name }) => ({ id, name }))
    })),
    songs: [...context.songsById.values()].map(({ id, name }) => ({ id, name }))
  }
}

function playerState(format, context, playerId) {
  if (!format) return null
  const settled = settledShows(format)
  const settledByKind = new Map(settled.map(show => [show.kind, show]))
  const configByKind = new Map(format.shows.map(show => [show.kind, show]))
  const schedule = format.shows.filter(show => show.enabled).map(show => settledByKind.get(show.kind) ?? ({
    kind: show.kind, label: SHOW_LABELS[show.kind],
    stages: showEntries(show, context).map(entry => ({
      id: entry.id, teamName: context.teamsById.get(entry.teamId)?.name,
      name: entry.name || (show.lineupStrategy ? context.songsById.get(entry.songId)?.name : ''),
      group: entry.group, songName: context.songsById.get(entry.songId)?.name,
      members: entry.playerIds.map(playerId => ({ playerId }))
    }))
  }))
  const liveStandings = liveFormatStandings(format, context?.teams)
  return {
    schedule: schedule.map(({ kind, label, stages }) => {
      const gameMode = configByKind.get(kind)?.gameMode || null
      const season = context?.season
      const allowed = season?.currentRound === context?.roundIndex &&
        (season?.currentStage === 'performance' || (season?.currentStage === 'concurrent' && kind === 'pre_show'))
      const gameOpen = Boolean(gameMode && gameMode !== 'none' && allowed && !settledByKind.has(kind))
      return {
        kind, label,
        stages: stages.filter(stage => stage.members.some(member => member.playerId === playerId))
          .map(({ id, name, group, teamName, songName }) => ({ id, name, group, teamName, songName, gameMode, gameOpen }))
      }
    }),
    ...visibleFormatResults(format, false, liveStandings, context?.songsById),
    liveStandings,
    published: Boolean(format.published)
  }
}

async function loadScoringContext(round, format, context) {
  const [gameContributions, records, currentRound, performanceValues, performanceState] = await Promise.all([
    loadShowGameContributions(round, format.shows),
    loadShowFilmContext(round),
    Round.findOne({ id: round.id }),
    PerformanceValue.find({ roundId: { $in: roundIds(round) } }),
    PerformanceRoundState.findOne({ roundId: { $in: roundIds(round) } })
  ])
  const teamShowRatings = new Map(performanceValues.filter(value => value.rating).map(value => [
    value.playerId, { rating: value.rating, roll: value.ratingRoll, snapshot: value.ratingSnapshot }
  ]))
  return {
    scoring: {
      ...context, seed: format.seed, ballotSeed: format.ballotSeed, gameContributions, teamShowRatings,
      teamVoteTuning: performanceState?.teamVoteTuning,
      teamRatingRules: showTeamRatingRules(currentRound ?? round, context.season, format),
      ...(format.ruleInputs && { season: { ...context.season, ratingWeights: format.ruleInputs.ratingWeights } })
    },
    films: { ...context, roundId: round.id, records }
  }
}

async function previewTeamShowVotes(round, format) {
  const show = format.shows.find(show => show.kind === 'team_show' && show.enabled && show.scoreSource === 'approval')
  if (!show) return { reason: 'NO_APPROVAL_VOTE', message: '本轮团秀须使用大众评审赞成票赛制才能试算得票率。' }
  const context = await loadContext(round)
  const entries = showEntries(show, context)
  if (!entries.length) return { reason: 'NO_TEAMS', message: '请先为本轮团秀安排参演队伍。' }
  const { scoring } = await loadScoringContext(round, format, context)
  const requiredIds = new Set(entries.flatMap(entry => entry.playerIds))
  const pending = [...requiredIds].filter(id => !scoring.teamShowRatings.has(id)).length
  if (pending) {
    return { reason: 'MISSING_PLAYER_RATINGS', message: `还有 ${pending} 位参演选手未完成个人评级掷骰。` }
  }
  try {
    const result = calculateShow(show, scoring)
    return { teams: result.stages.map(stage => ({
      teamId: stage.teamId, teamName: stage.teamName, teamRating: stage.teamRating,
      ...stage.approvalBreakdown, eventVotes: 0
    })) }
  } catch (error) {
    if (error.status) return { reason: 'INVALID_SHOW', message: error.message }
    throw error
  }
}

function settleShowSafety(show, format, context) {
  if (show.safeTeams) return show
  const rules = readSafetyRules(format.safetyRules)
  const rankRule = rules.some(rule => rule.source === show.kind)
  if (!rankRule && !rules.some(rule => rule.source === 'matchup' && rule.compareBy === show.kind)) return show
  const config = format.shows.find(config => config.kind === show.kind)
  const rankings = rankRule && show.awardScope === 'stage'
    ? rankShowTeamsByGroup(show, config)
    : show.teamAwards ?? []
  return { ...show, ...snapshotShowSafety(show, config, rankings, rules, context.teamsById) }
}

function settleSafety(result, format, context) {
  if (!format.safetyRules?.length) return result
  const rules = readSafetyRules(format.safetyRules)
  const safeTeams = snapshotSafety('overall', result.standings, rules, context.teamsById)
  const scores = result.standings.map(row => ({ ...row, score: row.points }))
  const matchups = snapshotMatchupSafety('overall', scores, rules, context.teamsById)
  return {
    ...result,
    shows: result.shows.map(show => settleShowSafety(show, format, context)),
    safeTeams: [...safeTeams, ...matchups.safeTeams],
    ...(matchups.matchupResults.length && { matchupResults: matchups.matchupResults })
  }
}

function buildRoundResults(round, result, context) {
  const referenceStages = [...result.shows].sort((a, b) => Number(b.kind === 'team_show') - Number(a.kind === 'team_show'))
    .flatMap(show => show.stages)
  const memberResults = new Map()
  const teamReferences = new Map()
  for (const stage of referenceStages) {
    for (const { teamId } of stage.credits ?? [stage]) {
      if (stage.teamRating && !teamReferences.has(teamId)) teamReferences.set(teamId, stage)
    }
    for (const member of stage.members) {
      if (member.playerScore !== null && !memberResults.has(member.playerId)) memberResults.set(member.playerId, member)
    }
  }

  const teams = result.standings.map(entry => {
    const reference = teamReferences.get(entry.teamId)
    return new TeamPerformance({
      id: `show-total-${round.id}-${entry.teamId}`, roundId: round.id, roundIndex: round.index,
      teamId: entry.teamId, teamName: entry.teamName, rank: entry.rank,
      finalScore: entry.points, finalVotes: null, baseVotes: 0, isShowTotal: true,
      songId: reference?.songId, songName: reference?.songName, teamRating: reference?.teamRating,
      memberCount: context.teamsById.get(entry.teamId).players.length
    })
  })

  const players = result.standings.flatMap(entry => {
    const team = context.teamsById.get(entry.teamId)
    const participants = team.players.filter(player => memberResults.has(player.id))
    const ranked = rankBy(participants, player => memberResults.get(player.id).playerScore)
    const teamRanks = new Map(ranked.map(player => [player.id, player.rank]))
    return team.players.map(player => {
      const member = memberResults.get(player.id)
      const score = member?.playerScore ?? null
      const { votes, voteProbability, voteWeight, voteRank, weightBreakdown, targetId, ...performance } = member ?? {}
      return {
        ...performance, id: `show-player-${round.id}-${player.id}`, roundId: round.id, roundIndex: round.index,
        playerId: player.id, playerName: player.name, teamId: team.id, teamName: team.name,
        playerScore: score, finalScore: score, rankInTeam: teamRanks.get(player.id) ?? null
      }
    })
  })
  const rankedPlayers = new Map(rankBy(players.filter(player => player.playerScore !== null), player => player.playerScore)
    .map(player => [player.playerId, player.rank]))
  return {
    teams, players: players.map(player => new PlayerPerformance({ ...player, rank: rankedPlayers.get(player.playerId) ?? null }))
  }
}

function createPerformanceFormatRouter(resolveRound) {
  const router = express.Router()
  router.use('/game', createShowGameRouter(resolveRound, loadContext))
  router.use('/song-ballot', createSongBallotRouter(resolveRound, loadContext))

  function endpoint(handler) {
    return async (req, res) => {
      try {
        const round = await resolveRound(req)
        if (!round) throw formatError('轮次不存在', 404)
        const data = await handler(round, req)
        res.set('Cache-Control', 'no-store').json({ success: true, data })
      } catch (error) {
        if (!error.status) console.error('Show format error:', error)
        res.status(error.status || 500).json({ success: false, error: error.status ? error.message : '公演赛制操作失败' })
      }
    }
  }

  router.get('/', auth, endpoint(async (round, req) => {
    const format = await findShowFormat(round)
    if (req.user.role !== 'admin') {
      if (!format) return null
      return playerState(format, format.result ? null : await loadContext(round), req.user.userId)
    }
    const [context, ballots] = await Promise.all([loadContext(round), readSongBallots(round)])
    const locked = Boolean(format?.result || await TeamPerformance.findOne({ roundId: { $in: roundIds(round) } }))
    const state = adminState(format, context, ballots)
    return { ...state, rulesLocked: locked || state.rulesLocked, locked }
  }))

  router.get('/matrix', auth, endpoint(async (round, req) => {
    const page = req.query.page === undefined ? 1 : Number(req.query.page)
    const pageSize = req.query.view === 'seats' ? SHOW_JUDGE_COUNT : 50
    const { kind, group, stageId } = req.query
    if (!Number.isSafeInteger(page) || page < 1 || page > Math.ceil(SHOW_JUDGE_COUNT / pageSize) ||
        typeof group !== 'string' || (stageId !== undefined && (typeof stageId !== 'string' || !stageId))) {
      throw formatError('无效的评审矩阵分页、组别或舞台')
    }
    const format = await findShowFormat(round)
    const admin = req.user.role === 'admin'
    const show = settledShows(format).find(show => show.kind === kind)
    const ballot = selectMatrixBallot(show, group, stageId)
    if (!admin) {
      const available = show ? playerMatrixGroups(format, show).filter(matrix => matrix.group === group) : []
      const stageIds = ballot?.mode === 'approval' ? ballot.columns.map(column => column.stageId) : [ballot?.stageId]
      if (!(ballot ? stageIds.every(id => available.some(matrix => matrix.stageId === id)) : format?.revealed?.includes(kind))) {
        throw formatError('该评审矩阵暂未向选手开放', 403)
      }
    }
    if (!ballot) throw formatError('暂无这个舞台或组别的评审记录', 404)
    const seats = Array.from({ length: pageSize }, (_, index) => (page - 1) * pageSize + index + 1)
    const filter = { roundId: { $in: roundIds(round) }, seatNumber: { $in: seats } }
    let audience = await AudienceMember.find(filter)
    if (!audience.length) {
      const members = await withRoundMutation(round, async () => {
        const latest = await findShowFormat(round)
        if (latest?.revision !== format.revision) throw formatError('本轮公演结果已变更，请重新打开评审矩阵', 409)
        return ensureRoundAudience(round)
      })
      audience = members.filter(member => seats.includes(member.seatNumber))
    }
    return { roundId: round.id, ...matrixPage(ballot, page, admin, audience, pageSize) }
  }))

  router.post('/matrix-visibility', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [format, context] = await Promise.all([findShowFormat(round), loadContext(round)])
    if (!format) throw formatError('请先保存本轮赛制', 409)
    requireRevision(format, req.body.revision)
    const { kind, group, stageId, visible } = req.body
    const show = settledShows(format).find(show => show.kind === kind)
    if (typeof visible !== 'boolean' || !show || !matrixGroups(show).some(row => row.group === group && row.stageId === stageId)) {
      throw formatError('请选择本轮已结算的评审矩阵和有效的可见状态')
    }
    const settings = (format.matrixVisibility ?? []).filter(row => !(row.kind === kind && row.group === group && row.stageId === stageId))
    const matrix = { kind, group, ...(stageId !== undefined && { stageId }), visible }
    const next = { ...format, matrixVisibility: [...settings, matrix] }
    await collection().replaceOne({ _id: round.id }, next)
    return { ...adminState(next, context), locked: Boolean(next.result) }
  })))

  router.get('/lineup', auth, endpoint(async (round, req) => {
    const [format, context, ballots] = await Promise.all([findShowFormat(round), loadContext(round), readSongBallots(round)])
    return lineupView(format, context, round, req.user, ballots, req.query.workspace === 'team')
  }))

  router.put('/lineup', auth, endpoint((round, req) => withRoundMutation(round, async () => {
    const [format, context, ballots] = await Promise.all([findShowFormat(round), loadContext(round), readSongBallots(round)])
    const { kind, mode, entry, remove } = req.body
    if (!['cast', 'songs', 'selection'].includes(mode)) throw formatError('请选择排人或选歌')
    const teamWorkspace = req.body.workspace === 'team'
    const board = lineupView(format, context, round, req.user, ballots, teamWorkspace)
    const ballot = ballots.find(item => item.kinds.includes(kind))
    const ballotManaged = Boolean(ballot)
    if (mode === 'songs' && ballotManaged) throw formatError('该秀已纳入本轮选歌决策，请保留当前曲库', 409)
    const show = format?.shows.find(show => show.enabled && show.kind !== 'team_show' && show.kind === kind)
    const showBoard = board.shows.find(show => show.kind === kind)
    const admin = req.user.role === 'admin'
    if (!admin && mode === 'selection') {
      if (show?.lineupStrategy?.type === 'shared') throw formatError(`${SHOW_LABELS[kind]}由各队共演管理员指定的歌曲`)
      throw formatError('请在队内聊天室填写选歌决策，舞台将统一分配', 409)
    }
    if (show && mode === 'cast' && usesCaptainLineup(show)) throw formatError('队长秀自动采用本轮各队队长名单', 409)
    if (teamWorkspace && (mode !== 'cast' || remove === true)) throw formatError('这里只能编辑本队的参演名单', 403)
    if (!show || showBoard.locked) throw formatError('该环节已锁定或尚未开启', 409)
    const editable = mode === 'selection' ? showBoard.assignmentEditable : mode === 'cast' ? showBoard.castEditable : showBoard.songsEditable
    if (!editable) {
      throw formatError(mode === 'selection' ? '当前阶段无法直接分配该秀的曲目' :
        mode === 'cast' ? '当前阶段无法安排该秀的参演人选' : '当前阶段无法分配该秀的曲目', 409)
    }
    requireRevision(format, req.body.revision)
    if (!entry || typeof entry !== 'object') throw formatError('请选择舞台')
    const existing = show.entries.find(stage => stage.id === entry.id)
    if (entry.id && !existing) throw formatError('舞台不存在，请重新载入', 404)
    if (teamWorkspace && !showBoard.entries.some(stage => stage.id === entry.id)) throw formatError('只能编辑本队的参演名单', 403)
    const ownTeam = context.teamsById.get(board.captainTeamId)
    let updated
    if (mode === 'songs') {
      if (!existing) throw formatError('请选择已规划的舞台')
      if (!admin && (show.lineupStrategy || ['x_show', 'pk_show'].includes(kind) || existing.teamId !== ownTeam.id)) {
        throw formatError('该舞台的曲目由管理员设置', 403)
      }
      const { songId } = entry
      if (songId !== null && (typeof songId !== 'string' || !context.songsById.has(songId) ||
          (songId !== existing.songId && context.songsById.get(songId).enabled === false))) {
        throw formatError('请选择有效歌曲')
      }
      if (show.lineupStrategy && songId !== existing.songId && (existing.playerIds.length ||
          (show.lineupStrategy.type !== 'shared' && lineupTeamIds(show, existing, context).length))) {
        throw formatError('请先清空该舞台的参演名单或撤回队伍选歌，再更换曲目', 409)
      }
      updated = { ...existing, songId }
    } else if (mode === 'selection') {
      if (!existing) throw formatError('请选择已规划的舞台')
      const team = context.teamsById.get(entry.teamId)
      const owners = show.lineupStrategy ? lineupTeamIds(show, existing, context) : [existing.teamId]
      if (!team?.players.length && !(remove === true && owners.includes(entry.teamId))) throw formatError('请选择已有队员的本轮队伍')
      if (ballotManaged && ballot.status !== 'settled') {
        const nextBallot = await reserveSongSeat(ballot, format, context, kind, existing.id, entry.teamId, remove === true)
        return lineupView(format, context, round, req.user, ballots.map(item => item === ballot ? nextBallot : item), teamWorkspace)
      }
      if (show.lineupStrategy) {
        updated = selectStage(show, existing, team ?? { id: entry.teamId, players: [] }, context, remove === true, formatError)
      } else {
        if (existing.playerIds.length) throw formatError('请先清空该舞台参演名单', 409)
        if (remove === true) {
          if (existing.teamId !== entry.teamId || show.stageCount === undefined) throw formatError('请从队伍管理调整该舞台的归属', 409)
          updated = { ...existing, teamId: '' }
        } else {
          const song = context.songsById.get(existing.songId)
          if (!song || song.enabled === false) throw formatError('请先指定可用的舞台曲目', 409)
          if (existing.teamId && existing.teamId !== team.id) throw formatError('请先撤销该舞台的现有分配', 409)
          updated = { ...existing, teamId: team.id }
        }
      }
    } else if (show.lineupStrategy) {
      if (!existing) throw formatError('请选择已规划的舞台')
      const team = admin ? context.teamsById.get(entry.teamId) : ownTeam
      if (!team?.players.length) throw formatError('请选择已有队员的本轮队伍')
      updated = castStage(show, existing, team, context, remove === true ? [] : entry.playerIds, formatError)
    } else {
      if (!admin && ['x_show', 'pk_show'].includes(kind) && (!existing?.teamId || !existing.songId)) {
        throw formatError('请等待舞台统一分配后再安排参演选手', 409)
      }
      if (!existing && show.stageCount !== undefined) throw formatError('请使用预先准备中配置的舞台', 409)
      const ownPlayers = new Set(ownTeam?.players.map(player => player.id) ?? [])
      const mayManage = admin || !existing?.teamId || existing.teamId === ownTeam.id
      if (!mayManage && !existing.allowGuests) throw formatError('这场舞台尚未开放跨团报名', 403)
      const foreign = admin ? [] : (existing?.playerIds ?? []).filter(id => !ownPlayers.has(id))
      if (remove) {
        if (!existing || !mayManage || foreign.length) throw formatError('该舞台含合作队伍，请由管理员清空', 403)
        if (show.stageCount !== undefined) {
          updated = { ...existing, teamId: '', name: '', group: '全场', playerIds: [], score: null,
            allowGuests: kind === 'pk_show' || kind === 'captain_show' }
        } else if (existing.songId) updated = { ...existing, playerIds: [], score: null }
      } else {
        if (!Array.isArray(entry.playerIds) || entry.playerIds.length > 200) throw formatError('请提供有效的参演名单')
        const allowed = admin ? new Set(context.teams.flatMap(team => team.players.map(player => player.id))) : ownPlayers
        if (entry.playerIds.some(id => !allowed.has(id))) throw formatError('请安排有权限选择的本轮选手', 403)
        const metadata = mayManage && !teamWorkspace ? entry : existing
        const teamId = admin ? entry.teamId : existing?.teamId || ownTeam.id
        if (!context.teamsById.has(teamId)) throw formatError('请选择本轮队伍')
        updated = {
          id: existing?.id ?? randomUUID(), teamId,
          playerIds: [...new Set([...foreign, ...entry.playerIds])],
          name: metadata.name, group: metadata.group, allowGuests: metadata.allowGuests,
          songId: existing?.songId ?? null, score: existing?.score ?? null
        }
      }
    }
    if (mode === 'cast' && updated) assertPkSingleStage(show, show.entries, formatError, updated)
    const entries = updated
      ? existing ? show.entries.map(stage => stage.id === existing.id ? updated : stage) : [...show.entries, updated]
      : show.entries.filter(stage => stage.id !== existing.id)
    const shows = normalizeShows(format.shows.map(item => item.kind === kind ? { ...show, entries } : item))
    const next = { ...format, shows, revision: format.revision + 1 }
    let nextBallot = ballot
    if (mode === 'selection' && ballotManaged) {
      const pool = ballot.pools.find(pool => pool.kind === kind && pool.stages.some(stage => stage.id === existing.id))
      if (pool) {
        const matches = result => result.poolId === pool.id && result.stageId === existing.id && result.teamId === entry.teamId
        const results = remove === true ? ballot.results.filter(result => !matches(result)) : ballot.results.some(matches) ? ballot.results :
          [...ballot.results, { poolId: pool.id, stageId: existing.id, teamId: entry.teamId, assigned: true }]
        await replaceRoundData(round, ['RoundShowFormat', 'RoundSongBallot'], async () => {
          await collection().replaceOne({ _id: round.id }, next)
          await getCollection('RoundSongBallot').updateOne({ _id: ballot._id }, { $set: { results } })
        })
        nextBallot = { ...ballot, results }
      } else {
        throw formatError('该舞台不在已结算的选歌曲库中', 409)
      }
    } else {
      await collection().replaceOne({ _id: round.id }, next)
    }
    return lineupView(next, context, round, req.user, ballots.map(item => item === ballot ? nextBallot : item), teamWorkspace)
  })))

  router.put('/', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const shows = normalizeShows(req.body.shows)
    const [format, context] = await Promise.all([findShowFormat(round), loadContext(round)])
    requireRevision(format, req.body.revision)
    await requireEditable(round, format, context.season)
    const previousShows = format?.shows && normalizeShows(format.shows)
    const ballots = await readSongBallots(round)
    for (const kind of ballots.flatMap(ballot => ballot.kinds)) {
      const current = previousShows?.find(show => show.kind === kind)
      const next = shows.find(show => show.kind === kind)
      if (!next?.enabled || (kind !== 'team_show' && (JSON.stringify(allocationSettings(current)) !== JSON.stringify(allocationSettings(next)) ||
          JSON.stringify(stageLineup(current?.entries ?? [])) !== JSON.stringify(stageLineup(next.entries))))) {
        throw formatError(lineupPlanLock(current ?? next, format, context, ballots) || '该秀已进入选歌决策', 409)
      }
    }
    for (const show of shows.filter(show => show.enabled && show.lineupStrategy)) {
      const previous = previousShows?.find(item => item.kind === show.kind)
      if (previous?.enabled && previous.stageCount === show.stageCount &&
          JSON.stringify(previous.lineupStrategy) === JSON.stringify(show.lineupStrategy)) continue
      const problem = planError(show, context.teamCount)
      if (problem) throw formatError(problem)
      if (!previous?.lineupStrategy && show.entries.some(entry => entry.teamId || entry.playerIds.length || entry.selectedTeamIds?.length)) {
        throw formatError('请先清空原有舞台的队伍和参演名单，再启用选歌与派人策略', 409)
      }
    }
    const previousSafety = readSafetyRules(format?.safetyRules)
    const isMatchup = rule => rule.source === 'matchup'
    const previousPkRules = previousSafety.filter(isMatchup)
    const previousRankRules = previousSafety.filter(rule => !isMatchup(rule))
    const canEditRules = canEditShowRules(format, context)
    if (req.body.matchupPlans !== undefined && !canEditRules) {
      throw formatError('公演开始后，PK 场次和名额已锁定', 409)
    }
    const requestedRules = req.body.safetyRules ?? previousRankRules
    if (!Array.isArray(requestedRules) || requestedRules.some(rule => rule?.source === 'matchup' || rule?.source === 'team_show_pk')) {
      throw formatError('请通过 PK 赛制设置场次，并在 PK 对阵中选择参赛团')
    }
    const pkRules = req.body.matchupPlans === undefined ? previousPkRules
      : await updatePkPlans(round, req.body.matchupPlans, previousPkRules, format)
    const safetyRules = normalizeSafetyRules([...requestedRules, ...pkRules], shows)
    const rankRules = safetyRules.filter(rule => !isMatchup(rule))
    const performing = context.season.currentRound === round.index && context.season.currentStage === 'performance'
    if (!canEditRules && (!previousShows ||
        JSON.stringify(ruleSettings(previousShows)) !== JSON.stringify(ruleSettings(shows)) ||
        JSON.stringify(previousRankRules) !== JSON.stringify(rankRules))) {
      throw formatError('本轮赛制已锁定', 409)
    }
    for (const previous of previousShows ?? []) {
      if (previous.kind === 'team_show') continue
      const updated = shows.find(show => show.kind === previous.kind)
      if (previous.kind === 'pk_show' && previous.singleStagePerPlayer !== updated.singleStagePerPlayer) {
        if (!canEditRules || format.stageResults?.some(result => result.kind === 'pk_show')) {
          throw formatError('当前阶段无法修改 PK 秀的参演限制', 409)
        }
        if (ballots.some(ballot => ballot.kinds.includes('pk_show'))) {
          const error = pkRosterError(updated, context)
          if (error) throw formatError(error, 409)
        }
      }
      const allocationChanged = JSON.stringify(allocationSettings(previous)) !== JSON.stringify(allocationSettings(updated))
      const castSizeChanged = previous.lineupStrategy?.type === 'team' && updated.lineupStrategy?.type === 'team' &&
        previous.lineupStrategy.playersPerStage !== updated.lineupStrategy.playersPerStage
      if (allocationChanged || castSizeChanged) {
        const reason = allocationChanged ? lineupPlanLock(previous, format, context, ballots) : xShowCastSizeLock(previous, format, context)
        if (reason) throw formatError(reason, 409)
      }
      if ((performing || previous.stageCount !== undefined || updated.stageCount !== undefined) &&
          JSON.stringify(stageLineup(previous.entries.map(entry => updated.lineupStrategy ? { ...entry, allowGuests: false } : entry))) !==
          JSON.stringify(stageLineup(updated.entries))) {
        throw formatError('请在组队页面安排额外秀人选，在选歌页面分配曲目', 409)
      }
    }
    for (const show of format?.stageResults ?? []) {
      if (previousRankRules.find(rule => rule.source === show.kind)?.top !== rankRules.find(rule => rule.source === show.kind)?.top) {
        throw formatError(`${SHOW_LABELS[show.kind]}已结算，排名安全资格已锁定`, 409)
      }
      const current = previousShows.find(item => item.kind === show.kind)
      const updated = shows.find(item => item.kind === show.kind)
      if (JSON.stringify(current) !== JSON.stringify(updated)) {
        throw formatError(`${SHOW_LABELS[show.kind]}已结算，赛制和舞台名单已锁定`, 409)
      }
    }
    const pkShow = shows.find(show => show.kind === 'pk_show' && show.enabled)
    if (pkShow) assertPkSingleStage(pkShow, pkShow.entries, formatError)
    const next = {
      ...format, _id: round.id, roundId: round.id, revision: (format?.revision ?? 0) + 1,
      seed: format?.seed ?? randomUUID(), shows: shows.map(resizeShowStages), safetyRules, stageResults: format?.stageResults ?? [],
      revealed: format?.revealed ?? [], scoreReveals: format?.scoreReveals ?? [],
      openedShows: format?.openedShows ?? [], ratingReveals: format ? teamRatingReveals(format) : [], published: false
    }
    await collection().replaceOne({ _id: round.id }, next, { upsert: true })
    return { ...adminState(next, context, ballots), locked: false }
  })))

  router.put('/pk-plans', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [format, context, ballots] = await Promise.all([findShowFormat(round), loadContext(round), readSongBallots(round)])
    requireRevision(format, req.body.revision)
    await requireEditable(round, format, context.season)
    if (!canEditConcurrentFormat(format, context)) {
      throw formatError('请在公演开始前通过公演赛制保存 PK 场次', 409)
    }
    const rules = readSafetyRules(format.safetyRules)
    const matchups = await updatePkPlans(round, req.body.matchupPlans, rules.filter(rule => rule.source === 'matchup'), format)
    const safetyRules = normalizeSafetyRules([...rules.filter(rule => rule.source !== 'matchup'), ...matchups], normalizeShows(format.shows))
    const next = { ...format, safetyRules, revision: format.revision + 1 }
    await collection().replaceOne({ _id: round.id }, next)
    return { ...adminState(next, context, ballots), locked: false }
  })))

  router.put('/pk-matchups', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [format, context, ballots] = await Promise.all([findShowFormat(round), loadContext(round), readSongBallots(round)])
    requireRevision(format, req.body.revision)
    await requireEditable(round, format, context.season)
    if (!canEditMatchups(format, context.season, round.index)) {
      throw formatError('请在预先准备结束、队伍建立后安排 PK 对阵', 409)
    }
    const rules = readSafetyRules(format.safetyRules)
    const plans = rules.filter(rule => rule.source === 'matchup')
    const { assignments } = req.body
    if (!Array.isArray(assignments) || assignments.length !== plans.length) {
      throw formatError('PK 对阵须按已保存的场次填写')
    }
    const settledKinds = new Set(settledShows(format).map(show => show.kind))
    const matchups = plans.map((rule, index) => {
      const teamIds = assignments[index]
      if (!Array.isArray(teamIds) || teamIds.length !== rule.teamIds.length) {
        throw formatError(`第 ${index + 1} 场 PK 的参赛团数须符合赛制`)
      }
      if (teamIds.every((id, seat) => id === rule.teamIds[seat])) return rule
      if (settledKinds.has(rule.compareBy)) {
        throw formatError(`${SHOW_LABELS[rule.compareBy]}已结算，对应的 PK 对阵已锁定`, 409)
      }
      if (teamIds.some(id => id !== '' && !context.teamsById.get(id)?.players.length)) {
        throw formatError(`第 ${index + 1} 场 PK 须选择本轮已组队的参赛团`)
      }
      return { ...rule, teamIds }
    })
    const safetyRules = normalizeSafetyRules([...rules.filter(rule => rule.source !== 'matchup'), ...matchups], normalizeShows(format.shows))
    const next = { ...format, safetyRules, revision: format.revision + 1 }
    await collection().replaceOne({ _id: round.id }, next)
    return { ...adminState(next, context, ballots), locked: false }
  })))

  router.delete('/', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [format, season, performanceStarted] = await Promise.all([
      findShowFormat(round), Season.findOne({ id: round.seasonId }), roundPerformanceStarted(round)
    ])
    requireRevision(format, req.body.revision)
    await requireEditable(round, format, season)
    await assertSongBallotAllows(round, ballotKinds)
    if (!canEditShowRules(format, { season, roundIndex: round.index, performanceStarted })) throw formatError('本轮赛制已锁定', 409)
    if (format?.stageResults?.length) throw formatError('已有环节结算，请先撤回，再切换赛制', 409)
    await updatePkPlans(round, [], readSafetyRules(format?.safetyRules).filter(rule => rule.source === 'matchup'), format)
    await collection().deleteOne({ _id: round.id })
    return { revision: 0 }
  })))

  router.get('/preview', auth, requireAdmin, endpoint(async round => {
    const [format, context] = await Promise.all([findShowFormat(round), loadContext(round)])
    if (!format) throw formatError('请先保存本轮赛制', 409)
    if (format.result) return { revision: format.revision, result: adminFormatResult({ ...format.result, shows: settledShows(format) }) }
    const { scoring, films } = await loadScoringContext(round, format, context)
    const filmResult = addShowFilms(calculateFormat(format.shows, scoring, format.stageResults), format.shows, films)
    const result = settleSafety(filmResult, format, context)
    return { revision: format.revision, result: adminFormatResult(result) }
  }))

  router.post('/settle-show', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [format, context] = await Promise.all([findShowFormat(round), loadContext(round)])
    if (!format) throw formatError('请先保存本轮赛制', 409)
    requireRevision(format, req.body.revision)
    const show = format.shows.find(show => show.enabled && show.kind === req.body.kind)
    if (!show) throw formatError('本轮没有这个环节')
    await assertSongBallotAllows(round, [show.kind], { openOnly: true })
    requireShowActivity(round, context.season, show.kind)
    if (format.result || format.stageResults.some(result => result.kind === show.kind)) {
      return { ...adminState(format, context), locked: Boolean(format.result) }
    }
    const { scoring, films } = await loadScoringContext(round, format, context)
    const result = settleShowSafety(addShowFilms(calculateShow(show, scoring), format.shows, films), format, context)
    if (result.ballots?.length) await ensureRoundAudience(round)
    const next = {
      ...format, revision: format.revision + 1, stageResults: [...format.stageResults, result],
      ...(context.season.currentStage === 'performance' && { performanceStarted: true })
    }
    await collection().replaceOne({ _id: round.id }, next)
    return { ...adminState(next, context), locked: false }
  })))

  router.post('/settle', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [format, context] = await Promise.all([findShowFormat(round), loadContext(round)])
    if (!format) throw formatError('请先保存本轮赛制', 409)
    requireRevision(format, req.body.revision)
    if (format.result) return { ...adminState(format, context), locked: true }
    requireCurrentPerformance(round, context.season)
    await requireEditable(round, format, context.season)
    await assertSongBallotAllows(round, ballotKinds, { openOnly: true })

    const { scoring, films } = await loadScoringContext(round, format, context)
    const filmResult = addShowFilms(calculateFormat(format.shows, scoring, format.stageResults), format.shows, films)
    const result = settleSafety(filmResult, format, context)
    const { teams, players } = buildRoundResults(round, result, context)
    const next = { ...format, result, stageResults: [], settledAt: new Date().toISOString(), settledBy: req.user.userId }
    await replaceRoundData(round, outputCollections, async () => {
      await TeamPerformance.insertMany(teams)
      await PlayerPerformance.insertMany(players)
      await generateAudienceVoteForRound(round, { lockHeld: true })
      await collection().replaceOne({ _id: round.id }, next)
    })
    return { ...adminState(next, context), locked: true }
  })))

  router.post('/publish', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [format, context] = await Promise.all([findShowFormat(round), loadContext(round)])
    if (!format) throw formatError('请先保存本轮赛制', 409)
    requireRevision(format, req.body.revision)
    const { kind } = req.body
    requireShowActivity(round, context.season, kind)
    const enabled = settledShows(format).map(show => show.kind)
    const next = { ...format, ratingReveals: teamRatingReveals(format) }
    if (kind === 'all') {
      if (!format.result) throw formatError('请先完成公演结算', 409)
      next.revealed = enabled
      next.published = true
    } else {
      if (!enabled.includes(kind)) throw formatError('本轮没有这个环节')
      next.revealed = [...new Set([...format.revealed, kind])]
    }
    await collection().replaceOne({ _id: round.id }, next)
    return { ...adminState(next, context), locked: Boolean(next.result) }
  })))

  router.post('/reveal-score', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [format, context] = await Promise.all([findShowFormat(round), loadContext(round)])
    if (!format) throw formatError('请先保存本轮赛制', 409)
    requireRevision(format, req.body.revision)
    const { kind, targetId, digit } = req.body
    requireShowActivity(round, context.season, kind)
    const result = settledShows(format).find(show => show.kind === kind)
    if (!result) throw formatError('请先结算这个环节', 409)
    const scoreSource = result.scoreSource ?? format.shows.find(show => show.kind === kind)?.scoreSource
    const scoreReveals = addScoreReveal(format, { ...result, scoreSource }, targetId, digit)
    if (!scoreReveals) throw formatError('这个分数或数位不可揭晓')
    const next = { ...format, scoreReveals }
    await collection().replaceOne({ _id: round.id }, next)
    return { ...adminState(next, context), locked: Boolean(next.result) }
  })))

  router.post('/reveal-rating', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [format, context] = await Promise.all([findShowFormat(round), loadContext(round)])
    if (!format) throw formatError('请先保存本轮赛制', 409)
    requireRevision(format, req.body.revision)
    requireShowActivity(round, context.season, 'team_show')
    if (!format.openedShows?.includes('team_show') && !format.revealed?.includes('team_show')) {
      throw formatError('请先开启团秀揭晓', 409)
    }

    const { stageId, playerId } = req.body
    const teamShow = settledShows(format).find(show => show.kind === 'team_show')
    const stage = teamShow?.stages.find(stage => stage.id === stageId)
    const players = stage?.members.filter(member => member.stageRating &&
      (playerId === undefined || member.playerId === playerId))
    if (!players?.length) throw formatError('请选择本舞台有评级的选手')

    const progress = teamRatingReveals(format)
    const previous = progress.find(row => row.stageId === stageId)
    const playerIds = [...new Set([...(previous?.playerIds ?? []), ...players.map(member => member.playerId)])]
    const next = { ...format, ratingReveals: [...progress.filter(row => row.stageId !== stageId), { stageId, playerIds }] }
    await collection().replaceOne({ _id: round.id }, next)
    return { ...adminState(next, context), locked: Boolean(next.result) }
  })))

  router.post('/open-reveal', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [format, context] = await Promise.all([findShowFormat(round), loadContext(round)])
    if (!format) throw formatError('请先保存本轮赛制', 409)
    requireRevision(format, req.body.revision)
    const { kind } = req.body
    requireShowActivity(round, context.season, kind)
    if (!settledShows(format).some(show => show.kind === kind)) throw formatError('请先结算这个环节', 409)
    const next = { ...format, openedShows: [...new Set([...(format.openedShows ?? []), kind])] }
    await collection().replaceOne({ _id: round.id }, next)
    return { ...adminState(next, context), locked: Boolean(next.result) }
  })))

  router.post('/reopen', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [format, context] = await Promise.all([findShowFormat(round), loadContext(round)])
    if (!format?.result && !format?.stageResults?.length) throw formatError('本轮暂无可撤回的公演结算', 409)
    requireRevision(format, req.body.revision)
    const onlyPreShow = !format.result && format.stageResults.every(show => show.kind === 'pre_show')
    requireShowActivity(round, context.season, onlyPreShow ? 'pre_show' : null)
    const filter = { roundId: { $in: roundIds(round) } }
    const [danger, elimination, audience, session] = await Promise.all([
      DangerConfirm.findOne({ ...filter, confirmed: true }), Elimination.findOne(filter),
      AudienceVoteFinalRanking.findOne(filter), AudienceVoteSession.findOne(filter)
    ])
    if (session?.eliminationPlan) throw formatError('本轮已开启舞台与淘汰，无法撤回结算', 409)
    if (danger || elimination || audience || format.published || format.revealed.length ||
        format.scoreReveals?.length || format.ratingReveals?.length) {
      throw formatError('已有公开结果或淘汰记录，本轮赛制已锁定', 409)
    }
    const next = await clearShowSettlement(round, format)
    return { ...adminState(next, context), locked: false }
  })))

  return router
}

module.exports = { createPerformanceFormatRouter, restartShowFormat, loadContext, previewTeamShowVotes }
