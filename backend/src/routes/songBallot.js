const express = require('express')
const { auth, requireAdmin } = require('../middleware/auth')
const { ACTION_TYPES, logAction } = require('../utils/helpers')
const { findShowFormat, withRoundMutation } = require('../services/performanceMutation')
const { formatError } = require('../services/performanceFormat')
const { normalizeBallot } = require('../services/songBallotAllocation')
const { draftGames, isSongDraft, draftRevealed, draftHasTeamScore, draftTeamScore, draftTurn, totalDraftTurns } = require('../services/songDraft')
const {
  assertSongBallotAllows, ballotKinds, ballotOptions, ballotRoster, canOpenBallot, cancelSongBallot, claimSongStage, closeSongBallot, fixedSongSeats,
  openSongBallot, previewSongPools, readSongBallots, revokeSubmission, rollTeamDice, saveSongBallot, saveTeamPlan, settleSongBallot,
  songBallotDue, songPoolsWithDetails, submissionId, withdrawSongAssignments, draftWithExpiredAttempts, saveDraftTimeouts,
  advanceDraftTurn, canPickChallengeSong, draftPreferencePhase, draftSeatOptions, pickDraftSong, saveDraftPreference,
  setDraftPicker, setDraftRepresentative, stopDraftPreferences, writeDraftGame
} = require('../services/songBallot')

function guardTeamSongWrite(resolveRound, handler, options) {
  return async (req, res, next) => {
    try {
      const round = await resolveRound(req)
      if (!round) return handler(req, res)
      return await withRoundMutation(round, async () => {
        await assertSongBallotAllows(round, ['team_show'], options)
        return handler(req, res)
      })
    } catch (error) {
      if (error.status) return res.status(error.status).json({ success: false, error: error.message, code: 'SONG_BALLOT_ACTIVE' })
      next(error)
    }
  }
}

function ballotView(ballot, context, actor, format) {
  if (!ballot) return null
  const { deadline, closedEarlyAt, status, pools, kinds, settledAt, results, ballots, error, mode = 'ranked', teamPlans = [] } = ballot
  const admin = actor.role === 'admin'
  const teams = ballotRoster(context, ballot)
  const ownTeam = teams.find(team => team.players.some(player => player.id === actor.userId))
  const remainingTime = deadline.getTime() - Date.now()
  const open = status === 'open' && !closedEarlyAt && remainingTime > 0
  const accepting = !admin && ballot.teamIds.includes(ownTeam?.id) && open
  const ownBallot = ballots.find(vote => vote.playerId === actor.userId)?.choices ?? []
  const revokedVote = !ownBallot.length && ballot.voteRevocations?.find(vote => vote.playerId === actor.userId)
  const progress = teams.filter(team => admin || team === ownTeam).map(team => {
    const members = new Set(team.players.map(player => player.id))
    return { teamId: team.id, name: team.name, total: members.size,
      submitted: ballots.filter(vote => vote.teamId === team.id && members.has(vote.playerId)).length }
  })
  const describePlan = ({ revokedBy, ...plan }) => ({ ...plan, teamName: context.teamsById.get(plan.teamId)?.name ?? plan.teamId,
    editorName: teams.flatMap(team => team.players).find(player => player.id === plan.updatedBy)?.name ?? plan.updatedBy,
    ...(admin && revokedBy && { revokedBy }) })
  const ownPlan = teamPlans.find(plan => plan.teamId === ownTeam?.id)
  const describeDice = roll => {
    const revealed = Boolean(roll.rolledAt || status === 'settled')
    return { teamId: roll.teamId, teamName: context.teamsById.get(roll.teamId)?.name ?? roll.teamId,
      rolledAt: roll.rolledAt, ...(revealed && { faces: roll.faces, total: roll.faces.reduce((sum, face) => sum + face, 0) }) }
  }
  const ownRoll = ballot.diceRolls?.find(roll => roll.teamId === ownTeam?.id)
  const dice = ownRoll && describeDice(ownRoll)
  const votes = admin ? ballots.map(vote => {
    const team = context.teamsById.get(vote.teamId)
    return { ...vote, submissionId: submissionId(vote), teamName: team?.name ?? vote.teamId,
      playerName: team?.players.find(player => player.id === vote.playerId)?.name ?? vote.playerId }
  }) : undefined
  const describeSeat = seat => ({ ...seat, teamName: context.teamsById.get(seat.teamId)?.name ?? seat.teamId })
  let draft
  if (isSongDraft(mode)) {
    const { challenges, turnMinutes, preferenceMinutes, preferences, picks, pendingPick, pickDelegates = [],
      participation = 'representative' } = ballot.draft
    const allPlayers = participation === 'all'
    const revealed = draftRevealed(ballot.draft)
    const preferencePhase = draftPreferencePhase(ballot)
    const turn = preferencePhase ? null : draftTurn(ballot)
    const ownPreference = preferences?.find(item => item.teamId === ownTeam?.id)
    const preferenceEligible = Boolean(ownTeam && draftHasTeamScore(ballot.draft, ownTeam.id))
    const canLockPreference = accepting && preferenceEligible && ownTeam?.captainId === actor.userId
    const challengeOpen = mode === 'challenge' && open && !revealed
    const canAdvance = admin && mode === 'challenge' && status === 'open' && !!turn
    const ownsTurn = !!turn && turn.teamId === ownTeam?.id
    const hasCurrentRoster = teams.length === ballot.teamIds.length && teams.every(team => ballot.teamIds.includes(team.id))
    const canPick = !!turn && !pendingPick && hasCurrentRoster &&
      (mode === 'challenge' ? status === 'open' && (admin || (ownsTurn && canPickChallengeSong(ballot, ownTeam, actor.userId))) :
        accepting && ownsTurn)
    const currentTeam = canAdvance && canPick ? context.teamsById.get(turn.teamId) : undefined
    const describePlayer = ({ id, name }) => ({ playerId: id, playerName: name })
    const describeMemberProgress = (members, attempts) => members.map(player => {
      const attempt = attempts.find(item => item.playerId === player.id)
      return { ...describePlayer(player), started: Boolean(attempt), value: attempt?.value ?? null }
    })
    const captain = currentTeam?.players.find(player => player.id === currentTeam.captainId)
    const describeAttempt = ({ id, teamId, playerId, value }) => ({
      teamId, value: value ?? null, ...(admin && { id, playerId }),
      playerName: context.teamsById.get(teamId)?.players.find(player => player.id === playerId)?.name ?? '队员'
    })
    const describeChallenge = ({ kind, game, order, attempts, representatives = [] }) => {
      const rules = draftGames[game]
      const representativeByTeam = new Map(representatives.map(({ teamId, playerId }) => [teamId, playerId]))
      const describeRepresentative = teamId => {
        const playerId = representativeByTeam.get(teamId)
        return playerId && {
          playerId, playerName: context.teamsById.get(teamId)?.players.find(player => player.id === playerId)?.name ?? '队员'
        }
      }
      const ownAttempts = attempts.filter(attempt => attempt.teamId === ownTeam?.id)
      const ownAttempt = allPlayers ? ownAttempts.find(attempt => attempt.playerId === actor.userId) : ownAttempts[0]
      const ownRepresentative = allPlayers ? undefined : describeRepresentative(ownTeam?.id)
      const canRepresent = !ownRepresentative || ownRepresentative.playerId === actor.userId
      const canResume = challengeOpen && accepting && canRepresent && ownAttempt?.playerId === actor.userId &&
        ownAttempt.value == null
      return {
        kind, game, ownRepresentative,
        teams: ballot.teamIds.map(teamId => {
          const team = describeSeat({ teamId })
          if (!admin || mode !== 'challenge') return team
          const teamAttempts = attempts.filter(attempt => attempt.teamId === teamId)
          const members = describeMemberProgress(context.teamsById.get(teamId)?.players ?? [], teamAttempts)
          if (allPlayers) {
            return { ...team, members, value: draftTeamScore(teamAttempts, participation, game),
              completed: teamAttempts.filter(attempt => attempt.value != null).length,
              total: members.length }
          }
          return { ...team, representative: describeRepresentative(teamId), members }
        }),
        ownAttempt: ownAttempt && describeAttempt(ownAttempt),
        ...(allPlayers && ownTeam && {
          ownProgress: {
            value: draftTeamScore(ownAttempts, participation, game),
            members: describeMemberProgress(ownTeam.players, ownAttempts)
          }
        }),
        ...(admin && { attempts: attempts.map(describeAttempt), canEditRepresentatives: challengeOpen && !allPlayers }),
        canStart: challengeOpen && accepting && canRepresent && !ownAttempt &&
          remainingTime >= rules.minimumStartTime,
        ...(canResume && { resumeAttemptId: ownAttempt.id }),
        ...(canResume && rules.duration && { timedAttempt: {
          id: ownAttempt.id, boards: ownAttempt.boards,
          remainingMs: Math.max(0, ownAttempt.startedAt + rules.duration - Date.now())
        } }),
        order: order?.map(describeSeat)
      }
    }
    draft = {
      ...(challenges ? { challenges: challenges.map(describeChallenge) } : describeChallenge(ballot.draft)),
      ...(mode === 'challenge' && { participation }),
      ...(mode === 'draw' && { turnMinutes }), ownTeamId: ownTeam?.id, revealed,
      ...(preferenceMinutes && { preferenceMinutes }),
      ...(preferenceMinutes && {
        ownPreference,
        preferenceEligible,
        canEditPreference: accepting && preferenceEligible && (!ownPreference?.locked || canLockPreference),
        canLockPreference,
        ...(admin && { preferenceProgress: ballot.teamIds.map(teamId => {
          const preference = preferences.find(item => item.teamId === teamId)
          const choices = preference?.choices ?? []
          return { ...describeSeat({ teamId }), choices, submitted: Boolean(choices.length), locked: Boolean(preference?.locked) }
        }) })
      }),
      canReveal: admin && status === 'open' && !revealed,
      turn: turn && describeSeat(turn),
      nextTurns: Array.from({ length: 5 }, (_, i) => turn && draftTurn(ballot, turn.index + i + 1))
        .filter(Boolean).map(describeSeat),
      totalTurns: totalDraftTurns(ballot),
      picks: picks.map(describeSeat),
      pendingPick: pendingPick && describeSeat(pendingPick),
      ...(currentTeam && { pickAccess: {
        captain: captain && describePlayer(captain),
        members: currentTeam.players.filter(player => player.id !== currentTeam.captainId)
          .map(player => ({ ...describePlayer(player), allowed: pickDelegates.includes(player.id) }))
      } }),
      canPick,
      canAdvance,
      available: canPick ? draftSeatOptions(ballot, format, context, turn) : []
    }
  }
  return {
    deadline, closedEarlyAt, status, mode, pools: songPoolsWithDetails(pools, context), kinds, settledAt, ownBallot, progress,
    ...(revokedVote && { voteRevokedAt: revokedVote.revokedAt, reopenToken: revokedVote.submissionId }),
    sessionId: ballot.sessionId, diceCount: ballot.diceCount, dice, budget: dice?.total ?? ballot.budget, ownPlan: ownPlan && describePlan(ownPlan),
    canVote: mode !== 'claim' && !isSongDraft(mode) && accepting,
    ...(draft && { draft }),
    ...(status !== 'settled' && ballot.reservedSeats?.length ? { reservedSeats: ballot.reservedSeats.map(describeSeat) } : {}),
    ...(mode === 'claim' && { ownTeamId: ownTeam?.id,
      canClaim: accepting && ownTeam?.captainId === actor.userId && canOpenBallot({ index: context.roundIndex }, context),
      claims: fixedSongSeats(ballot).map(describeSeat) }),
    ...(admin && { error, votes, teamPlans: teamPlans.map(describePlan), diceRolls: ballot.diceRolls?.map(describeDice) }),
    ...(status === 'settled' && { results: results.map(({ teamId, rank, points, ...result }) => ({ ...result, teamId,
      teamName: context.teamsById.get(teamId)?.name ?? teamId, ...(admin || teamId === ownTeam?.id ? { rank, points } : {}) })) })
  }
}

function requestedKind(kind) {
  if (kind !== undefined && !ballotKinds.includes(kind)) throw formatError('请选择有效的秀')
  return kind
}

async function readActionBallot(round, { sessionId, ballotKind } = {}) {
  const kind = requestedKind(ballotKind)
  const ballots = (await readSongBallots(round)).filter(ballot => !kind || ballot.kinds.includes(kind))
  if (sessionId !== undefined) {
    const ballot = ballots.find(ballot => ballot.sessionId === sessionId)
    if (!ballot) throw formatError('该场选歌决策已变化，请刷新后重试', 409)
    return ballot
  }
  if (ballots.length > 1) throw formatError('请选择要操作的选歌场次', 409)
  return ballots[0]
}

function createSongBallotRouter(resolveRound, loadContext) {
  const router = express.Router()

  function endpoint(handler) {
    return async (req, res) => {
      try {
        const round = await resolveRound(req)
        if (!round) throw formatError('轮次不存在', 404)
        const data = await handler(round, req)
        res.set('Cache-Control', 'no-store').json({ success: true, data })
      } catch (error) {
        if (!error.status) console.error('Song ballot error:', error)
        res.status(error.status || 500).json({ success: false, error: error.status ? error.message : '全员志愿操作失败' })
      }
    }
  }

  router.get('/', auth, endpoint(async (round, req) => {
    const kind = requestedKind(req.query.kind)
    const matchesKind = item => !kind || item.kind === kind
    const readVisibleBallots = async () => (await readSongBallots(round)).filter(ballot => !kind || ballot.kinds.includes(kind))
    let ballots = await readVisibleBallots()
    if (ballots.some(ballot => (songBallotDue(ballot) && !ballot.error) || draftWithExpiredAttempts(ballot) !== ballot.draft)) {
      ballots = await withRoundMutation(round, async () => {
        const current = []
        for (const ballot of await readVisibleBallots()) {
          current.push(songBallotDue(ballot) && !ballot.error ? await settleSongBallot(round, ballot, loadContext) : await saveDraftTimeouts(ballot))
        }
        return current
      })
    }
    if (!ballots.length && req.user.role !== 'admin' && req.query.preview !== '1') return { ballot: null }
    const context = await loadContext(round)
    if (ballots.length) {
      const needsSeatOptions = ballots.some(ballot => ballot.draft && draftRevealed(ballot.draft) &&
        !draftPreferencePhase(ballot) && ballot.status === 'open')
      const format = needsSeatOptions ? await findShowFormat(round) : undefined
      const views = ballots.map(ballot => ballotView(ballot, context, req.user, format))
      return { ballot: views[0], ...(views.length > 1 && { ballots: views }) }
    }
    const format = await findShowFormat(round)
    if (req.user.role !== 'admin') {
      return { ballot: null, previewPools: (await previewSongPools(round, context, format)).filter(matchesKind) }
    }
    return { ballot: null, canOpen: canOpenBallot(round, context), options: (await ballotOptions(round, context, format)).filter(matchesKind) }
  }))

  router.post('/open', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [context, format] = await Promise.all([loadContext(round), findShowFormat(round)])
    const ballot = await openSongBallot(round, context, format, req.body ?? {}, req.user.userId)
    return { ballot: ballotView(ballot, context, req.user) }
  })))

  router.post('/submit', auth, endpoint((round, req) => withRoundMutation(round, async () => {
    if (req.user.role === 'admin') throw formatError('请使用本轮选手身份提交', 403)
    const ballot = await readActionBallot(round, req.body)
    if (!ballot) throw formatError('本轮未开放全员志愿', 409)
    const context = await loadContext(round)
    const team = ballotRoster(context).find(team => team.players.some(player => player.id === req.user.userId))
    const choices = normalizeBallot(ballot.pools, req.body?.choices, formatError)
    const saved = await saveSongBallot(ballot, team, req.user.userId, choices, req.body?.reopenToken)
    return { ballot: ballotView(saved, context, req.user) }
  })))

  router.post('/claim', auth, endpoint((round, req) => withRoundMutation(round, async () => {
    const [context, ballot, format] = await Promise.all([loadContext(round), readActionBallot(round, req.body), findShowFormat(round)])
    const saved = await claimSongStage(round, ballot, format, context, req.user.userId, req.body ?? {})
    return { ballot: ballotView(saved, context, req.user) }
  })))

  for (const [action, start] of [['draft-start', true], ['draft-score', false]]) {
    router.post('/' + action, auth, endpoint((round, req) => withRoundMutation(round, async () => {
      if (req.user.role === 'admin') throw formatError('请使用本轮队员身份挑战', 403)
      const [context, ballot] = await Promise.all([loadContext(round), readActionBallot(round, req.body)])
      const team = ballotRoster(context).find(team => team.players.some(player => player.id === req.user.userId))
      const saved = await writeDraftGame(ballot, team, req.user.userId, req.body ?? {}, start)
      return { ballot: ballotView(saved, context, req.user) }
    })))
  }

  router.post('/draft-representative', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [context, ballot] = await Promise.all([loadContext(round), readActionBallot(round, req.body)])
    const body = req.body ?? {}
    const saved = await setDraftRepresentative(ballot, context.teamsById.get(body.teamId), body)
    return { ballot: ballotView(saved, context, req.user) }
  })))

  router.post('/draft-preference', auth, endpoint((round, req) => withRoundMutation(round, async () => {
    if (req.user.role === 'admin') throw formatError('请使用本轮队员身份提交意向', 403)
    const [context, ballot] = await Promise.all([loadContext(round), readActionBallot(round, req.body)])
    const team = ballotRoster(context).find(team => team.players.some(player => player.id === req.user.userId))
    const saved = await saveDraftPreference(ballot, team, req.user.userId, req.body ?? {})
    return { ballot: ballotView(saved, context, req.user) }
  })))

  router.post('/draft-stop', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const ballot = await stopDraftPreferences(round, await readActionBallot(round, req.body), req.body ?? {}, req.user.userId, loadContext)
    return { ballot: ballotView(ballot, await loadContext(round), req.user) }
  })))

  router.post('/draft-pick', auth, endpoint((round, req) => withRoundMutation(round, async () => {
    const [context, ballot, format] = await Promise.all([loadContext(round), readActionBallot(round, req.body), findShowFormat(round)])
    const team = ballotRoster(context).find(team => team.players.some(player => player.id === req.user.userId))
    const saved = await pickDraftSong(round, ballot, context, format, team, req.body ?? {}, loadContext, req.user)
    return { ballot: ballotView(saved, context, req.user, format) }
  })))

  router.post('/draft-pick-access', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [context, ballot, format] = await Promise.all([loadContext(round), readActionBallot(round, req.body), findShowFormat(round)])
    const saved = await setDraftPicker(ballot, context, req.body ?? {})
    return { ballot: ballotView(saved, context, req.user, format) }
  })))

  router.post('/draft-advance', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [context, ballot, format] = await Promise.all([loadContext(round), readActionBallot(round, req.body), findShowFormat(round)])
    const saved = await advanceDraftTurn(round, ballot, context, format, req.body ?? {}, loadContext)
    return { ballot: ballotView(saved, context, req.user, format) }
  })))

  router.post('/team-plan', auth, endpoint((round, req) => withRoundMutation(round, async () => {
    if (req.user.role === 'admin') throw formatError('请使用本轮选手身份修改队内决策', 403)
    const [context, ballot] = await Promise.all([loadContext(round), readActionBallot(round, req.body)])
    const team = ballotRoster(context).find(team => team.players.some(player => player.id === req.user.userId))
    const saved = await saveTeamPlan(ballot, team, req.user.userId, req.body ?? {})
    return { ballot: ballotView(saved, context, req.user) }
  })))

  router.post('/roll', auth, endpoint((round, req) => withRoundMutation(round, async () => {
    if (req.user.role === 'admin') throw formatError('请使用本轮选手身份掷骰', 403)
    const [context, ballot] = await Promise.all([loadContext(round), readActionBallot(round, req.body)])
    const team = ballotRoster(context).find(team => team.players.some(player => player.id === req.user.userId))
    const saved = await rollTeamDice(ballot, team, req.body?.sessionId, req.user.userId)
    return { ballot: ballotView(saved, context, req.user) }
  })))

  router.post('/close', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const ballot = await closeSongBallot(round, await readActionBallot(round, req.body), req.user.userId, loadContext)
    return { ballot: ballotView(ballot, await loadContext(round), req.user) }
  })))

  router.post('/revoke', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const ballot = await revokeSubmission(await readActionBallot(round, req.body), req.body ?? {}, req.user.userId)
    return { ballot: ballotView(ballot, await loadContext(round), req.user) }
  })))

  router.post('/withdraw-assignments', auth, requireAdmin, endpoint(async (round, req) => {
    const kind = requestedKind(req.body?.ballotKind)
    const withdrawn = await withRoundMutation(round, async () => {
      if (kind && req.body.sessionId !== undefined) await readActionBallot(round, req.body)
      return withdrawSongAssignments(round, kind)
    })
    if (withdrawn) {
      await logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TEAM_SONG_WITHDRAW,
        'round', round.id, kind ? `撤回选歌分配（${kind}）` : '撤回本轮全部歌曲分配')
    }
    return { withdrawn }
  }))

  router.post('/cancel', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    await cancelSongBallot(await readActionBallot(round, req.body))
    const kind = requestedKind(req.body?.ballotKind)
    const context = await loadContext(round)
    const options = (await ballotOptions(round, context, await findShowFormat(round))).filter(option => !kind || option.kind === kind)
    return { ballot: null, canOpen: canOpenBallot(round, context), options }
  })))

  return router
}

module.exports = { createSongBallotRouter, guardTeamSongWrite }
