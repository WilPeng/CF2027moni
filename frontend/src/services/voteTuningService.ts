import { doRequest } from './api'

export interface VoteTuning {
  maxCharmShare: number
  charmDivisor?: number | null
  boostPercent: number
}

export interface VoteTuningTeam {
  teamId: string
  teamName: string
  teamRating: string
  avgCharmPerf: number
  maxCharmPerf: number
  globalMaxCharmPerf: number
  teamWeight: number
  eventVotes: number
}

export interface VoteTuningPreview {
  tuning: VoteTuning
  teams: VoteTuningTeam[]
  totalAudience: number
}

export interface VoteTuningUnavailable {
  reason: string
  message: string
}

const route = '/performance/vote-tuning'

export function getVoteTuning(roundId: string) {
  return doRequest<VoteTuningPreview | VoteTuningUnavailable | null>(route + '?roundId=' + encodeURIComponent(roundId))
}

export function saveVoteTuning(roundId: string, tuning: VoteTuning) {
  return doRequest<VoteTuningPreview>(route, {
    method: 'PUT', body: JSON.stringify({ roundId, ...tuning })
  })
}
