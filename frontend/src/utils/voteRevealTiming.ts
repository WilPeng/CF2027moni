export const revealReelDuration = 2240
export const revealDigitNames = ['units', 'tens', 'hundreds', 'thousands', 'tenThousands'] as const
export const voteReelCycle = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0] as const
export const voteReelCycleDuration = revealReelDuration / 3

export const teamVotePositions = [
  { digit: 'hundreds', field: 'revealHundreds', label: '百位', scale: 100 },
  { digit: 'tens', field: 'revealTens', label: '十位', scale: 10 },
  { digit: 'units', field: 'revealUnits', label: '个位', scale: 1 }
] as const

type TeamVote = {
  teamId: string
  teamName: string
  finalVotes: number
  revealHundreds?: boolean
  revealTens?: boolean
  revealUnits?: boolean
}

function settledTeamVoteScore(team: TeamVote, pending: ReadonlySet<string>) {
  const votes = Math.max(0, Math.floor(Number(team.finalVotes) || 0))
  return teamVotePositions.reduce((score, { digit, field, scale }) => {
    if (!team[field] || pending.has(team.teamId + ':' + digit)) return score
    const value = Math.floor(votes / scale)
    return score + (scale === 100 ? value : value % 10) * scale
  }, 0)
}

export function compareRevealedTeamVotes(a: TeamVote, b: TeamVote, pending: ReadonlySet<string>) {
  return settledTeamVoteScore(b, pending) - settledTeamVoteScore(a, pending)
    || a.teamName.localeCompare(b.teamName, 'zh-CN', { numeric: true })
}

export function voteReelPhase(time: number, position: number) {
  const offset = position * (voteReelCycleDuration / 5)
  return ((time + offset) % voteReelCycleDuration) / voteReelCycleDuration * voteReelCycle.length
}

export function voteReelLanding(from: number, target: number) {
  const cycle = voteReelCycle.length
  const targetIndex = cycle - 1 - target % cycle
  const to = targetIndex + Math.ceil((from + cycle - targetIndex) / cycle) * cycle
  // The starting speed matches the free-running strip, and the final speed is zero.
  const easing = `cubic-bezier(${1 / 3}, ${cycle / (to - from)}, ${2 / 3}, 1)`
  return { to, easing }
}

export function revealedVoteSortValue(
  display: string, width: number, startsAt: Partial<Record<number, number>> | undefined, now: number
) {
  return Number([...display.padStart(width, '0')].map((character, index) => {
    const start = startsAt?.[width - index - 1]
    return /\d/.test(character) && (!start || now >= start + revealReelDuration) ? character : '0'
  }).join(''))
}
