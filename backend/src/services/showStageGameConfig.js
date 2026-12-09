const SHOW_GAME_MODES = Object.freeze(['random', 'pointer', 'speed', 'strategy', 'reflex', 'memory', 'bomb', 'spot_diff', 'math'])

function showGameKey(kind, stageId, playerId) {
  return JSON.stringify([kind, stageId, playerId])
}

module.exports = { SHOW_GAME_MODES, showGameKey }
