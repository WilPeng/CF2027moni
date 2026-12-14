import { doRequest } from './api'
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
  | { action: 'configure'; players: AudienceStageEntry[] }
  | { action: 'next'; index: number; players?: AudienceStageEntry[] }
  | { action: 'reset' }
) {
  return doRequest<AudienceRevealState>(`${revealPath}/stage`, {
    method: 'POST', body: JSON.stringify({ roundId, stageId, ...operation })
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
