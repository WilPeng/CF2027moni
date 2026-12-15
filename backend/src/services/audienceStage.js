const { getCollection } = require('../config/db')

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

function stageRoster(rankings) {
  return new Map(rankings.map(row => [row.playerId, {
    playerId: row.playerId,
    playerName: row.playerName || '未命名选手',
    teamId: row.teamId ?? null,
    teamName: row.teamName ?? null
  }]))
}

function normalizeStageEntries(value, roster) {
  if (!Array.isArray(value) || !value.length || value.length > roster.size) return null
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

function readAudienceStages(progress) {
  if (Array.isArray(progress?.stages)) return progress.stages
  return progress?.stage ? [{ ...progress.stage, id: 'stage-1', title: '第 1 场' }] : []
}

async function visibleStages(gameId, stages, admin) {
  const cast = new Map()
  for (const stage of stages) {
    const visible = admin || stage.ruleTeamId ? stage.players : stage.players.slice(0, stage.revealedCount)
    for (const player of visible) cast.set(player.playerId, player)
  }
  const players = await stagePlayers(gameId, [...cast.values()])
  const portraits = new Map(players.map(player => [player.playerId, player.portraitVersion]))
  return stages.map(stage => ({
    id: stage.id,
    title: stage.title,
    revealedCount: stage.revealedCount,
    ...(stage.ruleTeamId && { showCast: true }),
    ...(admin && stage.ruleTeamId && { ruleTeamId: stage.ruleTeamId }),
    ...(admin && stage.stepIndex !== undefined && { stepIndex: stage.stepIndex, lockedCast: stage.lockedCast }),
    players: stage.players.map(({ playerId, playerName, outcome }, index) =>
      admin || stage.ruleTeamId || index < stage.revealedCount
        ? { playerId, playerName, portraitVersion: portraits.get(playerId) ?? null,
          ...(admin || index < stage.revealedCount ? { outcome } : {}) }
        : {})
  }))
}

module.exports = {
  STAGE_OUTCOMES,
  STAGE_THEME_DEFAULT,
  normalizeStageTheme,
  portraitKey,
  stagePlayers,
  stageRoster,
  normalizeStageEntries,
  readAudienceStages,
  visibleStages
}
