const RoundSong = require('../models/RoundSong')

const extraShowTypes = new Set(['team_collab', 'x_show', 'pre_show', 'captain_show', 'pk_show'])

function roundSongScope(round) {
  const index = round.index ?? round.roundIndex
  const aliases = index == null ? [] : [`round-${index}`, `round_${index}`]
  return { roundId: { $in: [...new Set([round.id, ...aliases])] } }
}

function resolveSongType(roundSong, librarySong) {
  const type = roundSong?.songType || librarySong?.type
  return extraShowTypes.has(type) ? type : 'team_show'
}

function findRoundSong(songRows, roundId, songId) {
  return songRows.find(song => song.songId === songId && song.roundId === roundId) ||
    songRows.find(song => song.songId === songId)
}

async function getSelectedRoundSong(round, songId) {
  const rows = await RoundSong.find({ ...roundSongScope(round), songId })
  return findRoundSong(rows, round.id, songId)
}

module.exports = { roundSongScope, resolveSongType, findRoundSong, getSelectedRoundSong }
