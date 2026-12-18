import { doRequest } from './api'
import type { EliminationBallotOutcome, EliminationPlan, EliminationPlanAction, EliminationPreparation, EliminationStep, PlayerEliminationPlan } from '../types/elimination'
import type {
  AudienceRevealState, AudienceStageCandidate, AudienceStageEntry, AudienceStageTheme
} from '../types/performance'

const revealPath = '/audience-vote/reveal'
const portraitPath = (playerId: string) => `/audience-vote/reveal-portrait/${encodeURIComponent(playerId)}`

export const DEFAULT_STAGE_THEME: AudienceStageTheme = {
  background: '#100a18',
  safe: '#612981',
  danger: '#b7791f',
  farewell: '#c44a39'
}

export function getAudienceStagePreview(roundId: string) {
  return doRequest<AudienceStageCandidate[]>(`${revealPath}/stage-preview?roundId=${encodeURIComponent(roundId)}`)
}

export function saveAudienceStageTheme(roundId: string, theme: AudienceStageTheme) {
  return doRequest<AudienceRevealState>(`${revealPath}/stage-theme`, {
    method: 'POST', body: JSON.stringify({ roundId, theme })
  })
}

export function runAudienceStage(roundId: string, stageId: string, operation:
  | { action: 'open'; title: string; players: AudienceStageEntry[] }
  | { action: 'open'; ruleTeamId: string; selected: string[]; stepIndex?: number; expectedBallotResult?: string[]; expectedBallotOutcome?: EliminationBallotOutcome }
  | { action: 'open'; overallStep: true; selected: string[]; stepIndex: number }
  | { action: 'configure'; players: AudienceStageEntry[] }
  | { action: 'next'; index: number; players?: AudienceStageEntry[] }
  | { action: 'reset' }
) {
  return doRequest<AudienceRevealState>(`${revealPath}/stage`, {
    method: 'POST', body: JSON.stringify({ roundId, stageId, ...operation })
  })
}

const eliminationPath = `${revealPath}/elimination`

export function getEliminationPlan(roundId: string) {
  return doRequest<EliminationPlan>(`${eliminationPath}?roundId=${encodeURIComponent(roundId)}`)
}

export function getPlayerEliminationPlan(roundId: string) {
  return doRequest<PlayerEliminationPlan>(`${eliminationPath}?roundId=${encodeURIComponent(roundId)}`)
}

export function updateEliminationPlan(roundId: string, action: EliminationPlanAction) {
  return doRequest<EliminationPlan>(eliminationPath, {
    method: 'POST', body: JSON.stringify({ roundId, ...action })
  })
}

export function submitTeamEliminationVote(roundId: string, teamId: string, targetId: string, stepIndex?: number) {
  return doRequest<PlayerEliminationPlan>(eliminationPath, {
    method: 'POST', body: JSON.stringify({ roundId, action: 'vote', teamId, targetId, stepIndex })
  })
}

export function getEliminationPreparation(round: number) {
  return doRequest<EliminationPreparation>(`/admin/round/${round}/elimination-steps`)
}

export function saveEliminationPreparation(round: number, steps: EliminationStep[]) {
  return doRequest<EliminationPreparation>(`/admin/round/${round}/elimination-steps`, {
    method: 'PUT', body: JSON.stringify({ steps })
  })
}

export function getRevealPortrait(playerId: string, roundId?: string) {
  const query = roundId ? `?roundId=${encodeURIComponent(roundId)}` : ''
  return doRequest<{ image: string } | null>(portraitPath(playerId) + query)
}

export function uploadRevealPortrait(playerId: string, image: File) {
  const form = new FormData()
  form.append('image', image)
  return doRequest<void>(portraitPath(playerId), { method: 'PUT', body: form })
}

export function removeRevealPortrait(playerId: string) {
  return doRequest<void>(portraitPath(playerId), { method: 'DELETE' })
}
