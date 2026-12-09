const { createHash } = require('node:crypto')
const RoundTeam = require('../models/RoundTeam')
const RoundTeamMember = require('../models/RoundTeamMember')
const TeamSong = require('../models/TeamSong')
const Song = require('../models/Song')
const User = require('../models/User')
const TrainingRecord = require('../models/TrainingRecord')
const { roundScope, pendingAttributeChoice } = require('./trainingMutationService')
const { rehearsalSignals } = require('./rehearsalFilmRules')
const { buildCast, canCast, renderCast } = require('./rehearsalFilmCast')
const copy = require('./rehearsalFilmCopy')

// Select the story type first, so adding copy to a pool cannot change its share of the edit.
const middleWeights = {
  vocal: 5, dance: 5, charm: 5, routine: 5,
  progress: 3, setback: 3, swing: 3,
  teamDown: 5, teamStalled: 4, teamRise: 3,
  longDayDispute: 18, oneStruggling: 24,
  heatedDispute: 8, backstageDrama: 7,
  choice: 2, event: 2, ensemble: 7, sliceOfLife: 4
}

const catalog = Object.fromEntries(Object.entries(copy).map(([group, entries]) => {
  const scopes = new Map()
  for (const shot of entries) {
    if (!scopes.has(shot.scope)) scopes.set(shot.scope, [])
    scopes.get(shot.scope).push(shot)
  }
  return [group, { appliesWhen: entries[0].appliesWhen, scopes }]
}))

function randomIndex(seed, size) {
  return createHash('sha256').update(seed).digest().readUInt32BE(0) % size
}

function pick(items, seed) {
  return items[randomIndex(seed, items.length)]
}

function pickScene(groups, signals, cast, seed, used, ensemblePercent) {
  const candidates = new Map()
  for (const [group, weight] of Object.entries(groups)) {
    const { appliesWhen, scopes } = catalog[group]
    if (!appliesWhen.some(({ signal }) => signals.has(signal))) continue
    for (const [scope, shots] of scopes) {
      const eligible = scope === 'team' ? shots.filter(shot => canCast(shot, cast)) : canCast(shots[0], cast) ? shots : []
      if (!eligible.length) continue
      if (!candidates.has(scope)) candidates.set(scope, [])
      candidates.get(scope).push({ group, weight, eligible })
    }
  }

  const ensembleScopes = [...candidates.keys()].filter(scope => scope !== 0 && scope !== 1)
  const singleScope = candidates.has(1) ? 1 : candidates.has(0) ? 0 : null
  const useEnsemble = ensembleScopes.length && (singleScope === null || randomIndex(`${seed}:ensemble`, 100) < ensemblePercent)
  const scope = useEnsemble ? pick(ensembleScopes, `${seed}:cast-size`) : singleScope
  const choices = candidates.get(scope).flatMap(option => Array(option.weight).fill(option))
  const { group, eligible } = pick(choices, `${seed}:group`)
  const unused = eligible.filter(shot => !used.ids.has(shot.id))
  const freshThemes = unused.filter(shot => !used.themes.has(shot.themeId))
  const pool = freshThemes.length ? freshThemes : unused.length ? unused : eligible
  const shot = pick(pool, seed)
  used.ids.add(shot.id)
  used.themes.add(shot.themeId)

  return { group, shot, text: renderCast(shot.text, cast) }
}

function filmScene(label, selection, signals, includeSource) {
  const scene = { label, text: selection.text }
  if (includeSource) {
    const { shot } = selection
    scene.source = {
      id: shot.id,
      theme: shot.roles.length ? shot.theme : '',
      conditions: shot.appliesWhen.filter(({ signal }) => signals.has(signal)).map(({ description }) => description)
    }
  }
  return scene
}

function buildRehearsalFilms({ roundId, teams, members, teamSongs, songs, records, viewerId, users = [], includeSource = false }) {
  const teamByPlayer = new Map(members.map(member => [member.playerId, member.teamId]))
  const performingTeams = new Set(teamByPlayer.values())
  const recordsByTeam = new Map([...performingTeams].map(teamId => [teamId, []]))
  const playersByTeam = new Map([...performingTeams].map(teamId => [teamId, []]))
  for (const [playerId, teamId] of teamByPlayer) playersByTeam.get(teamId).push(playerId)
  const nameById = new Map(users.map(user => [user.id, user.name?.trim()]))
  for (const record of records) {
    const teamId = teamByPlayer.get(record.playerId || record.userId)
    if (teamId && !pendingAttributeChoice(record)) recordsByTeam.get(teamId).push(record)
  }

  const songByTeam = new Map(teamSongs.map(assignment => [assignment.teamId, assignment.songId]))
  const songNames = new Map(songs.map(song => [song.id, song.name]))
  const usedOpenings = { ids: new Set(), themes: new Set() }
  const usedMiddles = { ids: new Set(), themes: new Set() }
  const usedClosings = { ids: new Set(), themes: new Set() }
  const films = teams
    .filter(team => performingTeams.has(team.id))
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0) || a.id.localeCompare(b.id))
    .map(team => {
      const seed = `${roundId}:${team.id}`
      const teamRecords = recordsByTeam.get(team.id)
      const players = playersByTeam.get(team.id)
      const cast = buildCast(players, nameById, seed)
      const signals = rehearsalSignals(teamRecords, players.length)
      const scenes = []
      if (teamRecords.length) {
        const opening = pickScene({ opening: 1 }, signals, cast, `${seed}:opening`, usedOpenings, 55)
        const middle = pickScene(middleWeights, signals, cast, `${seed}:middle`, usedMiddles, 80)
        const closing = pickScene({ closing: 1 }, signals, cast, `${seed}:closing`, usedClosings, 55)
        const isVarietyClip = middle.group === 'sliceOfLife' || middle.group === 'backstageDrama'
        scenes.push(
          filmScene('练习室', opening, signals, includeSource),
          filmScene(isVarietyClip ? '团综花絮' : '排练回放', middle, signals, includeSource),
          filmScene('候场', closing, signals, includeSource)
        )
      } else {
        const ready = pickScene({ ready: 1 }, signals, cast, `${seed}:ready`, usedMiddles, 55)
        scenes.push(filmScene('候场', ready, signals, includeSource))
      }

      return {
        teamId: team.id,
        teamName: team.name || `第 ${team.index} 团`,
        songName: songNames.get(songByTeam.get(team.id)) || '',
        scenes
      }
    })

  return { myTeamId: teamByPlayer.get(viewerId) || null, films }
}

async function loadRehearsalFilms(round, viewerId, { includeSource = false } = {}) {
  const filter = { roundId: { $in: roundScope(round) } }
  const [teams, members, teamSongs] = await Promise.all([
    RoundTeam.find(filter), RoundTeamMember.find(filter), TeamSong.find(filter)
  ])
  const playerIds = [...new Set(members.map(member => member.playerId))]
  const songIds = [...new Set(teamSongs.map(assignment => assignment.songId).filter(Boolean))]
  const [records, songs, users] = await Promise.all([
    playerIds.length ? TrainingRecord.find({
      ...filter, $or: [{ playerId: { $in: playerIds } }, { userId: { $in: playerIds } }]
    }) : [],
    songIds.length ? Song.find({ id: { $in: songIds } }) : [],
    playerIds.length ? User.find({ id: { $in: playerIds } }) : []
  ])
  return buildRehearsalFilms({ roundId: round.id, teams, members, teamSongs, songs, records, viewerId, users, includeSource })
}

module.exports = { buildRehearsalFilms, loadRehearsalFilms }
