const { getCollection } = require('../config/db')
const { roundSafety } = require('./eliminationService')

const STAGE_OUTCOMES = ['safe', 'danger', 'farewell']
const STAGE_THEME_DEFAULT = { background: '#100a18', safe: '#612981', danger: '#b7791f', farewell: '#c44a39' }
const STAGE_THEME_KEYS = Object.keys(STAGE_THEME_DEFAULT)
const HEX_COLOR = /^#[0-9a-f]{6}$/i

function normalizeStageTheme(value) {
  const theme = { ...STAGE_THEME_DEFAULT }
  if (value && typeof value === 'object') {
    for (const key of STAGE_THEME_KEYS) {
      const color = typeof value[key] === 'string' ? value[key].trim() : ''
      if (HEX_COLOR.test(color)) theme[key] = color.toLowerCase()
    }
  }
  return theme
}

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

function normalizeStageEntries(value, roster) {
  if (!Array.isArray(value) || value.length !== roster.size) return null
  const seen = new Set()
  const entries = []
  for (const item of value) {
    const playerId = item?.playerId
    const outcome = item?.outcome
    if (typeof playerId !== 'string' || !roster.has(playerId) || seen.has(playerId) ||
        !STAGE_OUTCOMES.includes(outcome)) return null
    seen.add(playerId)
    entries.push({ playerId, outcome })
  }
  return entries
}

async function visibleStage(gameId, stage, admin = false) {
  if (!stage) return undefined
  const players = await stagePlayers(gameId, stage.players)
  return {
    revealedCount: stage.revealedCount,
    players: players.map((player, index) => {
      const revealed = index < stage.revealedCount
      if (!revealed && !admin) return {}
      return { ...player, outcome: stage.players[index].outcome }
    })
  }
}

module.exports = {
  STAGE_OUTCOMES,
  STAGE_THEME_DEFAULT,
  normalizeStageTheme,
  portraitKey,
  stagePlayers,
  eligibleStagePlayers,
  normalizeStageEntries,
  visibleStage
}
