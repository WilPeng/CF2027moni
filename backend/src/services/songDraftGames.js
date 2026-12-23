const { randomInt } = require('node:crypto')
const { formatError } = require('./performanceFormat')

function shuffledIndexes(size) {
  const indexes = Array.from({ length: size }, (_, index) => index)
  for (let index = size - 1; index > 0; index--) {
    const other = randomInt(index + 1)
    const value = indexes[index]
    indexes[index] = indexes[other]
    indexes[other] = value
  }
  return indexes
}

function timedGame(duration, makeBoards, solution, minElapsed = 0) {
  return { direction: 'asc', duration, minimumStartTime: duration + 3000, minElapsed, makeBoards, solution }
}

const timedDraftGames = {
  number_grid: timedGame(120_000,
    () => [shuffledIndexes(25).map(index => index + 1)],
    ([board]) => board.map((_, index) => board.indexOf(index + 1))),
  odd_tile: timedGame(45_000,
    () => Array.from({ length: 12 }, () => {
      const symbol = randomInt(5) * 2
      const board = Array(16).fill(symbol)
      board[randomInt(board.length)] = symbol + 1
      return board
    }),
    boards => boards.map(board => board.findIndex(symbol => symbol % 2 === 1))),
  pattern_echo: timedGame(60_000,
    () => Array.from({ length: 5 }, (_, round) => shuffledIndexes(9).slice(0, round + 3)),
    boards => boards.flat(), 9000)
}

function timedDraftScore(rules, attempt, moves, now) {
  const elapsed = now - attempt.startedAt
  if (elapsed >= rules.duration) return rules.duration
  const solution = rules.solution(attempt.boards)
  if (!Array.isArray(moves) || moves.length !== solution.length || solution.some((cell, index) => moves[index] !== cell)) {
    throw formatError('请完成本次挑战后提交成绩')
  }
  if (elapsed < rules.minElapsed) throw formatError('成绩与本次挑战用时不符', 409)
  return elapsed
}

function expireDraftChallenge(challenge, cutoff) {
  const rules = timedDraftGames[challenge.game]
  if (!rules || !challenge.attempts.some(attempt => attempt.value == null && cutoff - attempt.startedAt >= rules.duration)) {
    return challenge
  }
  return { ...challenge, attempts: challenge.attempts.map(attempt =>
    attempt.value == null && cutoff - attempt.startedAt >= rules.duration ? { ...attempt, value: rules.duration } : attempt) }
}

function expireDraftAttempts(draft, cutoff) {
  if (!draft.challenges) return expireDraftChallenge(draft, cutoff)
  const challenges = draft.challenges.map(challenge => expireDraftChallenge(challenge, cutoff))
  return challenges.some((challenge, index) => challenge !== draft.challenges[index]) ? { ...draft, challenges } : draft
}

module.exports = { timedDraftGames, timedDraftScore, expireDraftAttempts, expireDraftChallenge }
