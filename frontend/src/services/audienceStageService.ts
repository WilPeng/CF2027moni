import { doRequest } from './api'
import type { AudienceRevealState, AudienceStagePlayer } from '../types/performance'

const revealPath = '/audience-vote/reveal'
const portraitPath = (playerId: string) => `/audience-vote/reveal-portrait/${encodeURIComponent(playerId)}`

export function getAudienceStagePreview(roundId: string) {
  return doRequest<AudienceStagePlayer[]>(`${revealPath}/stage-preview?roundId=${encodeURIComponent(roundId)}`)
}

export function runAudienceStage(roundId: string, operation:
  { action: 'open'; playerIds: string[]; farewellIds: string[] } | { action: 'next'; index: number }
) {
  return doRequest<AudienceRevealState>(`${revealPath}/stage`, {
    method: 'POST', body: JSON.stringify({ roundId, ...operation })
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
