const RoundTeam = require('../models/RoundTeam')
const RoundTeamMember = require('../models/RoundTeamMember')
const TeamSong = require('../models/TeamSong')
const Song = require('../models/Song')
const { roundSongScope, resolveSongType, getSelectedRoundSong } = require('./roundSongTypes')

async function readStagePhotoCast(round, teamId) {
  const scope = roundSongScope(round)
  const team = await RoundTeam.findOne({ ...scope, id: teamId })
  if (!team) return null

  const [roster, assignments] = await Promise.all([
    RoundTeamMember.find({ ...scope, teamId }),
    TeamSong.find({ ...scope, teamId })
  ])
  const assignment = assignments.find(item => item.roundId === round.id) || assignments[0]
  const memberIds = [...new Set(roster.map(member => member.playerId).filter(Boolean))].sort()
  const [song, roundSong] = assignment ? await Promise.all([
    Song.findOne({ id: assignment.songId }), getSelectedRoundSong(round, assignment.songId)
  ]) : []
  const songType = song ? resolveSongType(roundSong, song) : null
  return { team, song, songType, memberIds }
}

module.exports = { readStagePhotoCast }
