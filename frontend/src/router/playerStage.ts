import type { StageType } from '../types/season'

const teamPages: Record<string, string> = {
  song: 'song-group',
  captain_choice: 'captain-choice',
  free: 'free-team',
  captain_draft: 'captain-draft',
  blind_door: 'recruitment',
  seat_challenge: 'recruitment',
  card_recruitment: 'recruitment',
  flip_recruitment: 'recruitment',
}

export function playerStagePath(prefix: string, round: number, stage: StageType, groupingMode = 'captain'): string {
  const pages: Record<StageType, string> = {
    preparation: 'preparation',
    captain_vote: 'captain',
    concurrent: 'concurrent',
    teaming: teamPages[groupingMode] ?? 'team',
    song_select: 'song-selection',
    captain_choice: 'captain-choice',
    training: 'training',
    performance_draw: 'performance-draw',
    performance: 'performance',
    danger_confirm: 'elimination',
    elimination: 'elimination',
  }
  return `${prefix}/player/round/${round}/${pages[stage]}`
}
