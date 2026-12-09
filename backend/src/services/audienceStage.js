const { getCollection } = require('../config/db')
const { roundSafety } = require('./eliminationService')

function portraitKey(gameId, playerId) {
  return JSON.stringify([gameId, playerId])
}

async function stagePlayers(gameId, players) {
  if (!players.length) return []
  const keys = players.map(player => portraitKey(gameId, player.playerId))
  const rows = await getCollection('PlayerRevealPortrait').find(
    { _id: { $in: keys } }, { projection: { version: 1 } }
  ).toArray()
  const versions = new Map(rows.map(row => [row._id, row.version]))
  return players.map(({ playerId, playerName }, index) => ({
    playerId, playerName, portraitVersion: versions.get(keys[index]) ?? null
  }))
}

async function eligibleStagePlayers(round, rankings) {
  const { playerIds, teams } = await roundSafety(round)
  const safeTeamIds = new Set(teams.map(team => team.teamId))
  return rankings.filter(row => !playerIds.has(row.playerId) && !safeTeamIds.has(row.teamId))
    .map(row => ({ playerId: row.playerId, playerName: row.playerName || '未命名选手' }))
    .sort((a, b) => a.playerId.localeCompare(b.playerId))
}

async function visibleStage(gameId, stage) {
  if (!stage) return undefined
  const players = await stagePlayers(gameId, stage.players)
  return {
    revealedCount: stage.revealedCount,
    players: players.map((player, index) => index < stage.revealedCount
      ? { ...player, outcome: stage.players[index].outcome }
      : player)
  }
}

module.exports = { portraitKey, stagePlayers, eligibleStagePlayers, visibleStage }
