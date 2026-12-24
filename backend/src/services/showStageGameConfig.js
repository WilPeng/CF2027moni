const SHOW_GAME_MODES = Object.freeze(['random', 'pointer', 'balloon_pop', 'speed', 'strategy', 'reflex', 'memory', 'bomb', 'spot_diff', 'math'])
const BALLOON_MAX_SCORE = 5

function showGameKey(kind, stageId, playerId) {
  return JSON.stringify([kind, stageId, playerId])
}

module.exports = { SHOW_GAME_MODES, BALLOON_MAX_SCORE, showGameKey }
