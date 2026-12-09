export function orderNavigationRounds(totalRounds: number, currentRound: number): number[] {
  const rounds = Array.from({ length: totalRounds }, (_, index) => index + 1)
  return rounds.slice(0, currentRound).reverse().concat(rounds.slice(currentRound))
}
