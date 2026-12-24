const BALLOON_GAME_RULES = new Map([
  ['balloon_pop', { maxValue: 32, fullScore: 8 }],
  // The 32-balloon layout has six of each color, plus one extra 1- and 2-point balloon.
  ['balloon_pop_weighted', { maxValue: 93, fullScore: 24 }]
])
const SHOW_GAME_MODES = Object.freeze(['random', 'pointer', ...BALLOON_GAME_RULES.keys(), 'speed', 'strategy', 'reflex', 'memory', 'bomb', 'spot_diff', 'math'])

function showGameKey(kind, stageId, playerId) {
  return JSON.stringify([kind, stageId, playerId])
}

module.exports = { SHOW_GAME_MODES, BALLOON_GAME_RULES, showGameKey }
