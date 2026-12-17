import { doRequest } from './api'

export type RevealDigit = 'hundreds' | 'tens' | 'units'
export type OpeningOutcome = 'win' | 'loss' | 'tie'
export type OpeningPhase = 'select' | 'left' | 'rolling' | 'stopping' | 'right' | 'votes' | 'between' | 'complete'
export interface OpeningCard { id: string; keyword: string; name?: string; used: boolean }
export interface OpeningMatch {
  left: string
  right: string | null
  leftAt: number | null
  rightAt: number | null
  stopAt: number | null
  pool: string[]
  starts: Partial<Record<RevealDigit, number>>
  displays?: string[]
  abstained: number | null
  result?: [OpeningOutcome, OpeningOutcome] | null
}
interface OpeningRankingEntry { id: string; name: string; votes: number; rank: number; result?: OpeningOutcome }
export interface OpeningDraftPlayer { id: string; name: string; keyword: string; hasPhoto: boolean }
export interface OpeningManagement {
  version: string | null
  editable: boolean
  players?: OpeningDraftPlayer[]
  abstention?: { min: number; max: number }
  pendingAttributes?: number
  nextSession?: { currentTitle: string; nextTitle: string } | null
}
export interface OpeningStage {
  status: 'draft' | 'live' | 'complete'
  phase?: OpeningPhase
  serverNow?: number
  cards?: OpeningCard[]
  active?: OpeningMatch | null
  ranking?: OpeningRankingEntry[]
  sessionRankings?: { title: string; ranking: OpeningRankingEntry[] }[]
  highlightCount?: number
  matchNumber?: number
  management?: OpeningManagement
}
export type OpeningAction =
  | { action: 'configure'; keywords: { playerId: string; keyword: string }[]; abstention: { min: number; max: number } }
  | { action: 'select'; cardId: string }
  | { action: 'reveal-digit'; digit: RevealDigit }
  | { action: 'open-session'; currentTitle: string; nextTitle: string }
  | { action: 'configure-highlight'; count: number }
  | { action: 'launch' | 'flip-left' | 'stop' | 'flip-right' | 'next' }

const path = '/opening-stage'
const photo = (id: string) => `${path}/photo/${encodeURIComponent(id)}`

export function getOpeningStage() {
  return doRequest<OpeningStage>(path)
}

export function runOpeningAction(input: OpeningAction, version: string | null) {
  return doRequest<OpeningStage>(path, { method: 'POST', body: JSON.stringify({ ...input, version }) })
}

export function getOpeningPhoto(id: string, signal: AbortSignal) {
  return doRequest(`${photo(id)}?raw=1`, { signal }, 'blob')
}

export const openingPhotoBatchSize = 6

export function uploadOpeningPhotos(rows: { playerId: string; file: File }[], version: string | null) {
  const body = new FormData()
  body.append('playerIds', JSON.stringify(rows.map(row => row.playerId)))
  for (const { file } of rows) body.append('images', file)
  const query = version ? `?version=${encodeURIComponent(version)}` : ''
  return doRequest<OpeningStage>(`${path}/photos${query}`, { method: 'POST', body })
}
