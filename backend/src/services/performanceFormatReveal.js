const { showSafety } = require('./performanceSafety')
const { SHOW_LABELS, byTeamName, rankBy, weightedScore } = require('./performanceFormat')

const revealReelDuration = 2240

function settledShows(format) {
  const shows = format?.result?.shows ?? format?.stageResults ?? []
  return shows.map(show => show.scoreSource ? show : {
    ...show, scoreSource: format.shows?.find(config => config.kind === show.kind)?.scoreSource
  })
}

function formatStandingColumns(format, shows, songsById) {
  const configs = format.shows?.filter(show => show.enabled) ?? shows
  return configs.flatMap(({ kind, entries }) => {
    const label = SHOW_LABELS[kind]
    if (kind !== 'pk_show') return [{ kind, label }]

    const stages = shows.find(show => show.kind === kind)?.stages ?? []
    const stageSongs = new Map(stages.map(stage => [stage.id, stage.songName]))
    const lineup = entries?.length ? entries : [...stages].sort((a, b) => a.id.localeCompare(b.id))
    if (lineup.length <= 1) return [{ kind, label }]
    return lineup.map(({ id, songId }) => ({
      kind, stageId: id, label: 'PK秀', songName: stageSongs.get(id) ?? songsById?.get(songId)?.name ?? null
    }))
  })
}

function matrixGroups(show) {
  return (show.ballots ?? []).flatMap(({ group, mode, columns, stageId }) => mode === 'approval'
    ? columns.map(({ stageId }) => ({ group, mode, stageId }))
    : [stageId === undefined ? { group, mode } : { group, mode, stageId }])
}

function playerMatrixGroups(format, show) {
  return matrixGroups(show).filter(({ group, stageId }) => {
    const setting = format.matrixVisibility?.find(row => row.kind === show.kind && row.group === group && row.stageId === stageId)
    return setting?.visible ?? format.revealed?.includes(show.kind)
  })
}

function adminShowView(show) {
  const { ballots, ...result } = show
  return { ...result, matrixGroups: matrixGroups(show) }
}

function adminFormatResult(result) {
  if (!result) return null
  return { ...result, shows: result.shows.map(adminShowView) }
}

function selectMatrixBallot(show, group, stageId) {
  const ballots = show?.ballots?.filter(ballot => ballot.group === group) ?? []
  if (stageId === undefined) return ballots.length === 1 ? ballots[0] : null
  const stageBallot = ballots.find(ballot => ballot.stageId === stageId)
  if (stageBallot) return stageBallot
  const matrix = ballots.find(ballot => ballot.mode === 'approval')
  if (!matrix) return null
  const column = matrix.columns.findIndex(target => target.stageId === stageId)
  if (column === -1) return null
  return { ...matrix, stageId, columns: [matrix.columns[column]], votes: [matrix.votes[column]] }
}

function matrixPage(matrix, page, isAdmin, audience = [], pageSize = 50) {
  const start = (page - 1) * pageSize
  const end = Math.min(start + pageSize, matrix.seatCount)
  const bitsets = matrix.mode === 'approval' ? matrix.votes.map(bits => Buffer.from(bits, 'base64')) : null
  const rows = []
  const audienceBySeat = new Map(audience.map(member => [member.seatNumber, member]))
  for (let seat = start; seat < end; seat++) {
    const choices = bitsets ? matrix.columns.filter((column, index) => bitsets[index][seat >> 3] & (1 << (seat & 7))).map(column => column.id)
      : matrix.votes[seat] >= 0 ? [matrix.columns[matrix.votes[seat]].id] : []
    const member = audienceBySeat.get(seat + 1)
    rows.push({
      seatNumber: seat + 1, choices, audienceId: member?.id ?? null,
      name: member?.name ?? null, age: member?.age ?? null, occupation: member?.occupation ?? null
    })
  }
  const columns = isAdmin ? matrix.columns : matrix.columns.map(({ id, label, stageId, teamId, teamName, playerId }) => ({
    id, label, stageId, teamId, teamName, playerId
  }))
  return {
    group: matrix.group, mode: matrix.mode, stageId: matrix.stageId, columns, rows, page, pageSize, total: matrix.seatCount,
    ...(isAdmin && { abstainRate: matrix.abstainRate, abstentions: matrix.abstentions })
  }
}

function digitWidth(show, value) {
  return show.scoreSource === 'manual' && Number.isInteger(value) && value >= 1000
    ? String(value).length : 3
}

function describeScore(show, value, progress) {
  const width = digitWidth(show, value)
  const digits = (progress?.digits ?? []).filter(digit => digit < width)
  const canRevealDigits = Number.isInteger(value) && value >= 0 && value < 10 ** width
  const complete = Boolean(progress?.full || (canRevealDigits && digits.length === width))
  const startsAt = progress?.startsAt
  if (complete) return { display: String(value), digits, complete, ...(startsAt && { startsAt }) }
  const text = canRevealDigits ? String(value).padStart(width, '0') : '·'.repeat(width)
  const display = [...text].map((character, index) => digits.includes(width - index - 1) ? character : '·').join('')
  return { display, digits, complete, ...(startsAt && { startsAt }) }
}

function findScoreTarget(show, targetId) {
  for (const stage of show.stages) {
    if (stage.id === targetId && show.scoreSource !== 'choice') return stage.score
    const member = stage.members.find(member => member.targetId === targetId)
    if (member && Number.isFinite(member.votes)) return member.votes
  }
  return null
}

function addScoreReveal(format, show, targetId, digit) {
  if (typeof targetId !== 'string' || !targetId) return null
  const value = findScoreTarget(show, targetId)
  if (!Number.isFinite(value)) return null
  const width = digitWidth(show, value)
  if (digit !== 'all' && (!Number.isInteger(digit) || digit < 0 || digit >= width ||
      !Number.isInteger(value) || value < 0 || value >= 10 ** width)) return null

  const reveals = format.scoreReveals ?? []
  const index = reveals.findIndex(row => row.kind === show.kind && row.targetId === targetId)
  const previous = reveals[index]
  const oldDigits = (previous?.digits ?? []).filter(digit => digit < width)
  const digits = digit === 'all' ? Array.from({ length: width }, (_, index) => index)
    : [...new Set([...oldDigits, digit])].sort()
  const full = digit === 'all' || Boolean(previous?.full) || digits.length === width
  const startsAt = { ...previous?.startsAt }
  const start = Date.now() + 550
  for (const position of digits) if (!oldDigits.includes(position)) startsAt[position] = start
  const next = [...reveals]
  const row = { kind: show.kind, targetId, digits, full, startsAt }
  if (index === -1) next.push(row)
  else next[index] = row
  return next
}

function teamRatingReveals(format, shows = settledShows(format)) {
  if (format.ratingReveals) return format.ratingReveals
  if (!format.revealed?.includes('team_show')) return []
  const teamShow = shows.find(show => show.kind === 'team_show')
  return (teamShow?.stages ?? []).map(stage => ({
    stageId: stage.id, playerIds: stage.members.filter(member => member.stageRating).map(member => member.playerId)
  }))
}

function hiddenTeamRatingPlayers(format) {
  const teamShow = settledShows(format).find(show => show.kind === 'team_show')
  if (!teamShow) return new Set()
  const shown = new Map(teamRatingReveals(format, [teamShow]).map(row => [row.stageId, new Set(row.playerIds)]))
  return new Set(teamShow.stages.flatMap(stage => stage.members
    .filter(member => member.stageRating && !shown.get(stage.id)?.has(member.playerId))
    .map(member => member.playerId)))
}

function publicShowView(show, fullyRevealed, progress, ratings, ranksReady, matrixGroups) {
  const byTarget = new Map(progress.map(row => [row.targetId, row]))
  const stages = fullyRevealed ? show.stages
    : [...show.stages].sort((a, b) => a.group.localeCompare(b.group) || a.id.localeCompare(b.id))
  return {
    kind: show.kind, label: show.label, scoreSource: show.scoreSource,
    awardScope: show.awardScope,
    matrixGroups,
    teamAwards: ranksReady ? show.teamAwards : undefined,
    fullyRevealed,
    stages: stages.map(stage => {
      const { id, name, group, teamId, teamName, songId, songName } = stage
      const stageVisibility = describeScore(show, stage.score, fullyRevealed ? { full: true }
        : show.scoreSource === 'choice' ? null : byTarget.get(id))
      const memberRows = fullyRevealed ? stage.members
        : [...stage.members].sort((a, b) => a.playerId.localeCompare(b.playerId))
      const stageRatings = ratings.get(id) ?? new Set()
      const teamShow = show.kind === 'team_show'
      const allRatingsVisible = stage.members.every(member => !member.stageRating || stageRatings.has(member.playerId))
      return {
        id, name, group, teamId, teamName, songId, songName,
        film: stage.film, credits: fullyRevealed ? stage.credits : undefined,
        score: fullyRevealed || stageVisibility.complete ? stage.score : null,
        ...(Number.isFinite(stage.votes) && { votes: fullyRevealed || stageVisibility.complete ? stage.votes : null }),
        rank: ranksReady ? stage.rank : null,
        scorePoints: fullyRevealed ? stage.scorePoints : null,
        bonusPoints: fullyRevealed ? stage.bonusPoints : null,
        teamRating: (teamShow ? allRatingsVisible : fullyRevealed) ? stage.teamRating : null,
        visibility: stageVisibility,
        members: memberRows.map(member => {
          const personalVote = Number.isFinite(member.votes)
          const ratingVisible = teamShow ? stageRatings.has(member.playerId) : fullyRevealed
          const visibility = personalVote
            ? describeScore(show, member.votes, fullyRevealed ? { full: true } : byTarget.get(member.targetId)) : undefined
          return {
            playerId: member.playerId, playerName: member.playerName, targetId: member.targetId,
            teamId: member.teamId, teamName: member.teamName,
            playerScore: ratingVisible ? member.playerScore : null,
            stageRating: ratingVisible ? member.stageRating : null,
            performanceValue: ratingVisible ? member.performanceValue : null,
            ...(teamShow && { ratingAvailable: Boolean(member.stageRating) }),
            ...(teamShow && ratingVisible && {
              stageRatingText: member.stageRatingText, ratingRoll: member.ratingRoll, ratingFaces: member.ratingFaces,
              ratingMainAttr: member.ratingMainAttr, ratingMainBase: member.ratingMainBase,
              ratingDifficulty: member.ratingDifficulty, ratingRisk: member.ratingRisk,
              ratingExcess: member.ratingExcess, ratingDeficit: member.ratingDeficit
            }),
            ...(personalVote && {
              votes: fullyRevealed || visibility.complete ? member.votes : null,
              voteRank: ranksReady ? member.voteRank : null, visibility
            })
          }
        })
      }
    })
  }
}

function liveFormatStandings(format, teams = [], now = Date.now()) {
  const configs = (format.shows ?? []).filter(show => show.enabled)
  const finalStandings = format.result?.standings ?? []
  const scored = format.result?.scored ?? configs.some(show =>
    show.includeScore || (show.rankBonuses ?? [show.winnerBonus]).some(points => points > 0))
  const revealed = new Set(format.revealed)
  const rankedShows = new Set(revealed)
  const entries = new Map((finalStandings.length ? finalStandings : teams.filter(team => team.players.length))
    .map(team => {
      const teamId = team.teamId ?? team.id
      return [teamId, { teamId, teamName: team.teamName ?? team.name, points: 0, breakdown: [] }]
    }))
  const shows = settledShows(format)
  if (format.published && format.result) {
    return { standings: finalStandings, scored, rankedShows: shows.map(show => show.kind), nextRevealAt: null, nextRevealInMs: null }
  }

  let nextRevealAt = null
  let pointsRevealed = false
  function addPoints(credit, stage, kind, scorePoints, bonusPoints) {
    const { teamId, teamName } = credit
    const team = entries.get(teamId) ?? { teamId, teamName, points: 0, breakdown: [] }
    entries.set(teamId, team)
    const score = Math.round(scorePoints * 100)
    const bonus = Math.round(bonusPoints * 100)
    team.points += score + bonus
    team.breakdown.push({ kind, stageId: stage.id, stageName: stage.name, scorePoints: score / 100, bonusPoints: bonus / 100 })
    pointsRevealed = true
  }

  for (const show of shows) {
    const config = configs.find(config => config.kind === show.kind)
    const finished = revealed.has(show.kind)
    const progress = new Map((format.scoreReveals ?? []).filter(row => row.kind === show.kind)
      .map(row => [row.targetId, row]))
    function scoreReady(targetId, value) {
      if (finished) return true
      const visibility = describeScore(show, value, progress.get(targetId))
      if (!visibility.complete) return false
      const starts = Object.values(visibility.startsAt ?? {})
      const landsAt = starts.length ? Math.max(...starts) + revealReelDuration : 0
      if (landsAt <= now) return true
      nextRevealAt = nextRevealAt === null ? landsAt : Math.min(nextRevealAt, landsAt)
      return false
    }

    const personal = show.scoreSource === 'choice'
    const stages = show.stages.map(stage => {
      const candidates = personal ? stage.members.filter(member => Number.isFinite(member.votes)) : []
      const visible = candidates.filter(member => scoreReady(member.targetId, member.votes))
      const ready = personal ? candidates.length > 0 && candidates.length === visible.length : scoreReady(stage.id, stage.score)
      return { stage, visible, ready }
    })
    const ranksReady = finished || (stages.length > 0 && stages.every(stage => stage.ready))
    if (ranksReady) rankedShows.add(show.kind)
    const withBonuses = (config?.rankBonuses ?? [config?.winnerBonus]).some(points => points > 0)
    if (withBonuses && !ranksReady) continue

    for (const { stage, ready, visible } of stages) {
      const credits = stage.credits ?? [stage]
      for (const credit of credits) {
        const members = visible.filter(member => (member.teamId ?? stage.teamId) === credit.teamId)
        const scoreVisible = config?.includeScore && (ready || members.length > 0)
        if (!scoreVisible && !withBonuses) continue
        const score = ready ? credit.scorePoints ?? 0 : weightedScore(members.reduce((sum, member) => sum + member.votes, 0), config)
        addPoints(credit, stage, show.kind, scoreVisible ? score : 0, withBonuses ? credit.bonusPoints ?? 0 : 0)
      }
    }
  }
  const standings = rankBy([...entries.values()], team => team.points, byTeamName).map(team => ({
    ...team, points: team.points / 100, rank: scored && pointsRevealed ? team.rank : null
  }))
  return {
    standings, scored, rankedShows: [...rankedShows], nextRevealAt,
    nextRevealInMs: nextRevealAt === null ? null : nextRevealAt - now
  }
}

function visibleFormatResults(format, isAdmin = false, live = null, songsById) {
  const settled = settledShows(format)
  const revealed = new Set(format.revealed)
  const progress = format.scoreReveals ?? []
  const ratings = new Map(teamRatingReveals(format, settled).map(row => [row.stageId, new Set(row.playerIds)]))
  const previewed = new Set([...(format.openedShows ?? []), ...progress.map(row => row.kind)])
  const ranked = live ? new Set(live.rankedShows) : revealed
  const published = format.published || isAdmin
  return {
    standingsColumns: formatStandingColumns(format, settled, songsById),
    shows: isAdmin ? settled.map(adminShowView) : settled.flatMap(show => {
      const matrices = playerMatrixGroups(format, show)
      if (revealed.has(show.kind) || previewed.has(show.kind)) {
        return [publicShowView(show, revealed.has(show.kind), progress.filter(row => row.kind === show.kind), ratings, ranked.has(show.kind), matrices)]
      }
      if (!matrices.length) return []
      const stages = show.stages.filter(stage => matrices.some(matrix => matrix.stageId === stage.id))
        .sort((a, b) => a.group.localeCompare(b.group) || a.id.localeCompare(b.id))
        .map(({ id, name, group, teamId, teamName, songName }) => ({
          id, name, group, teamId, teamName, songName, members: [], score: null, rank: null, scorePoints: null, bonusPoints: null
        }))
      return [{ kind: show.kind, label: show.label, stages, matrixGroups: matrices, fullyRevealed: false, matrixOnly: true }]
    }),
    standings: published ? format.result?.standings ?? null : null,
    scored: published ? format.result?.scored ?? false : false,
    matchupResults: [
      ...settled.filter(show => isAdmin || revealed.has(show.kind)).flatMap(show => show.matchupResults ?? []),
      ...(published ? format.result?.matchupResults ?? [] : [])
    ].sort((a, b) => a.matchNumber - b.matchNumber),
    safeTeams: showSafety(format, isAdmin)
  }
}

module.exports = {
  settledShows, adminShowView, adminFormatResult, matrixGroups, playerMatrixGroups, selectMatrixBallot, matrixPage, visibleFormatResults, addScoreReveal,
  teamRatingReveals, hiddenTeamRatingPlayers, liveFormatStandings, formatStandingColumns
}
