const express = require('express')
const { auth, requireAdmin } = require('../middleware/auth')
const { ACTION_TYPES, logAction } = require('../utils/helpers')
const { findShowFormat, withRoundMutation } = require('../services/performanceMutation')
const { formatError } = require('../services/performanceFormat')
const { normalizeBallot } = require('../services/songBallotAllocation')
const { draftGames, isSongDraft, draftRevealed, draftTurn, totalDraftTurns } = require('../services/songDraft')
const {
  assertSongBallotAllows, ballotOptions, ballotRoster, canOpenBallot, cancelSongBallot, claimSongStage, closeSongBallot, fixedSongSeats, openSongBallot, previewSongPools,
  readSongBallot, revokeSubmission, rollTeamDice, saveSongBallot, saveTeamPlan, settleSongBallot, songBallotDue, songPoolsWithDetails, submissionId, withdrawSongAssignments,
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
  const teams = ballotRoster(context)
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
    const { challenges, turnMinutes, preferenceMinutes, preferences, picks, pendingPick, pickDelegates = [] } = ballot.draft
    const revealed = draftRevealed(ballot.draft)
    const preferencePhase = draftPreferencePhase(ballot)
    const turn = preferencePhase ? null : draftTurn(ballot)
    const ownPreference = preferences?.find(item => item.teamId === ownTeam?.id)
    const canLockPreference = accepting && ownTeam?.captainId === actor.userId
    const challengeOpen = mode === 'challenge' && open && !revealed
    const canAdvance = admin && mode === 'challenge' && status === 'open' && !!turn
    const ownsTurn = !!turn && turn.teamId === ownTeam?.id
    const hasCurrentRoster = teams.length === ballot.teamIds.length && teams.every(team => ballot.teamIds.includes(team.id))
    const canPick = !!turn && !pendingPick && hasCurrentRoster &&
      (mode === 'challenge' ? status === 'open' && (admin || (ownsTurn && canPickChallengeSong(ballot, ownTeam, actor.userId))) :
        accepting && ownsTurn)
    const currentTeam = canAdvance && canPick ? context.teamsById.get(turn.teamId) : undefined
    const describePlayer = ({ id, name }) => ({ playerId: id, playerName: name })
    const captain = currentTeam?.players.find(player => player.id === currentTeam.captainId)
    const describeAttempt = ({ id, teamId, playerId, value }) => ({
      teamId, value: value ?? null, ...(admin && { id, playerId }),
      playerName: context.teamsById.get(teamId)?.players.find(player => player.id === playerId)?.name ?? '队员'
    })
    const describeChallenge = ({ kind, game, order, attempts, representatives = [] }) => {
      const representativeByTeam = new Map(representatives.map(({ teamId, playerId }) => [teamId, playerId]))
      const describeRepresentative = teamId => {
        const playerId = representativeByTeam.get(teamId)
        return playerId && {
          playerId, playerName: context.teamsById.get(teamId)?.players.find(player => player.id === playerId)?.name ?? '队员'
        }
      }
      const ownAttempt = attempts.find(attempt => attempt.teamId === ownTeam?.id)
      const ownRepresentative = describeRepresentative(ownTeam?.id)
      const canRepresent = !ownRepresentative || ownRepresentative.playerId === actor.userId
      return {
        kind, game, ownRepresentative,
        teams: ballot.teamIds.map(teamId => ({
          ...describeSeat({ teamId }),
          ...(admin && mode === 'challenge' && {
            representative: describeRepresentative(teamId),
            members: context.teamsById.get(teamId)?.players.map(describePlayer) ?? []
          })
        })),
        ownAttempt: ownAttempt && describeAttempt(ownAttempt),
        ...(admin && { attempts: attempts.map(describeAttempt), canEditRepresentatives: challengeOpen }),
        canStart: challengeOpen && accepting && canRepresent && !ownAttempt &&
          remainingTime >= draftGames[game].minimumStartTime,
        ...(challengeOpen && accepting && canRepresent && ownAttempt?.playerId === actor.userId &&
          ownAttempt.value == null && { resumeAttemptId: ownAttempt.id }),
        order: order?.map(describeSeat)
      }
    }
    draft = {
      ...(challenges ? { challenges: challenges.map(describeChallenge) } : describeChallenge(ballot.draft)),
      ...(mode === 'draw' && { turnMinutes }), ownTeamId: ownTeam?.id, revealed,
      ...(preferenceMinutes && { preferenceMinutes }),
      ...(preferencePhase && {
        ownPreference,
        canEditPreference: accepting && (!ownPreference?.locked || canLockPreference),
        canLockPreference,
        ...(admin && { preferenceProgress: ballot.teamIds.map(teamId => {
          const preference = preferences.find(item => item.teamId === teamId)
          return { ...describeSeat({ teamId }), submitted: Boolean(preference?.choices.length), locked: Boolean(preference?.locked) }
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
    let ballot = await readSongBallot(round)
    if (songBallotDue(ballot) && !ballot.error) {
      ballot = await withRoundMutation(round, async () => settleSongBallot(round, await readSongBallot(round), loadContext))
    }
    if (!ballot && req.user.role !== 'admin' && req.query.preview !== '1') return { ballot: null }
    const context = await loadContext(round)
    if (ballot) {
      const needsSeatOptions = ballot.draft && draftRevealed(ballot.draft) && !draftPreferencePhase(ballot) && ballot.status === 'open'
      const format = needsSeatOptions ? await findShowFormat(round) : undefined
      return { ballot: ballotView(ballot, context, req.user, format) }
    }
    const format = await findShowFormat(round)
    if (req.user.role !== 'admin') return { ballot: null, previewPools: await previewSongPools(round, context, format) }
    return { ballot: null, canOpen: canOpenBallot(round, context), options: await ballotOptions(round, context, format) }
  }))

  router.post('/open', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [context, format] = await Promise.all([loadContext(round), findShowFormat(round)])
    const ballot = await openSongBallot(round, context, format, req.body ?? {}, req.user.userId)
    return { ballot: ballotView(ballot, context, req.user) }
  })))

  router.post('/submit', auth, endpoint((round, req) => withRoundMutation(round, async () => {
    if (req.user.role === 'admin') throw formatError('请使用本轮选手身份提交', 403)
    const ballot = await readSongBallot(round)
    if (!ballot) throw formatError('本轮未开放全员志愿', 409)
    const context = await loadContext(round)
    const team = ballotRoster(context).find(team => team.players.some(player => player.id === req.user.userId))
    const choices = normalizeBallot(ballot.pools, req.body?.choices, formatError)
    const saved = await saveSongBallot(ballot, team, req.user.userId, choices, req.body?.reopenToken)
    return { ballot: ballotView(saved, context, req.user) }
  })))

  router.post('/claim', auth, endpoint((round, req) => withRoundMutation(round, async () => {
    const [context, ballot, format] = await Promise.all([loadContext(round), readSongBallot(round), findShowFormat(round)])
    const saved = await claimSongStage(round, ballot, format, context, req.user.userId, req.body ?? {})
    return { ballot: ballotView(saved, context, req.user) }
  })))

  for (const [action, start] of [['draft-start', true], ['draft-score', false]]) {
    router.post('/' + action, auth, endpoint((round, req) => withRoundMutation(round, async () => {
      if (req.user.role === 'admin') throw formatError('请使用本轮队员身份挑战', 403)
      const [context, ballot] = await Promise.all([loadContext(round), readSongBallot(round)])
      const team = ballotRoster(context).find(team => team.players.some(player => player.id === req.user.userId))
      const saved = await writeDraftGame(ballot, team, req.user.userId, req.body ?? {}, start)
      return { ballot: ballotView(saved, context, req.user) }
    })))
  }

  router.post('/draft-representative', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [context, ballot] = await Promise.all([loadContext(round), readSongBallot(round)])
    const body = req.body ?? {}
    const saved = await setDraftRepresentative(ballot, context.teamsById.get(body.teamId), body)
    return { ballot: ballotView(saved, context, req.user) }
  })))

  router.post('/draft-preference', auth, endpoint((round, req) => withRoundMutation(round, async () => {
    if (req.user.role === 'admin') throw formatError('请使用本轮队员身份提交意向', 403)
    const [context, ballot] = await Promise.all([loadContext(round), readSongBallot(round)])
    const team = ballotRoster(context).find(team => team.players.some(player => player.id === req.user.userId))
    const saved = await saveDraftPreference(ballot, team, req.user.userId, req.body ?? {})
    return { ballot: ballotView(saved, context, req.user) }
  })))

  router.post('/draft-stop', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const ballot = await stopDraftPreferences(round, await readSongBallot(round), req.body ?? {}, req.user.userId, loadContext)
    return { ballot: ballotView(ballot, await loadContext(round), req.user) }
  })))

  router.post('/draft-pick', auth, endpoint((round, req) => withRoundMutation(round, async () => {
    const [context, ballot, format] = await Promise.all([loadContext(round), readSongBallot(round), findShowFormat(round)])
    const team = ballotRoster(context).find(team => team.players.some(player => player.id === req.user.userId))
    const saved = await pickDraftSong(round, ballot, context, format, team, req.body ?? {}, loadContext, req.user)
    return { ballot: ballotView(saved, context, req.user, format) }
  })))

  router.post('/draft-pick-access', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [context, ballot, format] = await Promise.all([loadContext(round), readSongBallot(round), findShowFormat(round)])
    const saved = await setDraftPicker(ballot, context, req.body ?? {})
    return { ballot: ballotView(saved, context, req.user, format) }
  })))

  router.post('/draft-advance', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const [context, ballot, format] = await Promise.all([loadContext(round), readSongBallot(round), findShowFormat(round)])
    const saved = await advanceDraftTurn(round, ballot, context, format, req.body ?? {}, loadContext)
    return { ballot: ballotView(saved, context, req.user, format) }
  })))

  router.post('/team-plan', auth, endpoint((round, req) => withRoundMutation(round, async () => {
    if (req.user.role === 'admin') throw formatError('请使用本轮选手身份修改队内决策', 403)
    const [context, ballot] = await Promise.all([loadContext(round), readSongBallot(round)])
    const team = ballotRoster(context).find(team => team.players.some(player => player.id === req.user.userId))
    const saved = await saveTeamPlan(ballot, team, req.user.userId, req.body ?? {})
    return { ballot: ballotView(saved, context, req.user) }
  })))

  router.post('/roll', auth, endpoint((round, req) => withRoundMutation(round, async () => {
    if (req.user.role === 'admin') throw formatError('请使用本轮选手身份掷骰', 403)
    const [context, ballot] = await Promise.all([loadContext(round), readSongBallot(round)])
    const team = ballotRoster(context).find(team => team.players.some(player => player.id === req.user.userId))
    const saved = await rollTeamDice(ballot, team, req.body?.sessionId, req.user.userId)
    return { ballot: ballotView(saved, context, req.user) }
  })))

  router.post('/close', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const ballot = await closeSongBallot(round, await readSongBallot(round), req.user.userId, loadContext)
    return { ballot: ballotView(ballot, await loadContext(round), req.user) }
  })))

  router.post('/revoke', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    const ballot = await revokeSubmission(await readSongBallot(round), req.body ?? {}, req.user.userId)
    return { ballot: ballotView(ballot, await loadContext(round), req.user) }
  })))

  router.post('/withdraw-assignments', auth, requireAdmin, endpoint(async (round, req) => {
    const withdrawn = await withRoundMutation(round, () => withdrawSongAssignments(round))
    if (withdrawn) {
      await logAction(req.user.userId, req.user.name || 'admin', 'admin', ACTION_TYPES.TEAM_SONG_WITHDRAW,
        'round', round.id, '撤回本轮全部歌曲分配')
    }
    return { withdrawn }
  }))

  router.post('/cancel', auth, requireAdmin, endpoint((round, req) => withRoundMutation(round, async () => {
    await cancelSongBallot(await readSongBallot(round))
    const context = await loadContext(round)
    return { ballot: null, canOpen: canOpenBallot(round, context), options: await ballotOptions(round, context, await findShowFormat(round)) }
  })))

  return router
}

module.exports = { createSongBallotRouter, guardTeamSongWrite }
