import { doRequest } from './api'
import type {
  AdminShowFormatState, MatchupPlan, PlayerShowFormatState, RevealPosition, RankSafetyRule, ShowConfig, ShowFormatResult, ShowKind, ShowLineup, ShowLineupEntry, ShowLineupMode, ShowMatrixVisibility, ShowVoteMatrix
} from '../types/showFormat'

const route = '/performance/show-format'
const query = (roundId: string) => '?roundId=' + encodeURIComponent(roundId)

export function getAdminShowFormat(roundId: string) {
  return doRequest<AdminShowFormatState>(route + query(roundId))
}

export function getPlayerShowFormat(roundId: string) {
  return doRequest<PlayerShowFormatState | null>(route + query(roundId))
}

export function saveShowFormat(roundId: string, revision: number, shows: ShowConfig[], safetyRules?: RankSafetyRule[], matchupPlans?: MatchupPlan[]) {
  return doRequest<AdminShowFormatState>(route, {
    method: 'PUT', body: JSON.stringify({ roundId, revision, shows, safetyRules, matchupPlans })
  })
}

export function savePkAssignments(roundId: string, revision: number, assignments: string[][]) {
  return doRequest<AdminShowFormatState>(route + '/pk-matchups', {
    method: 'PUT', body: JSON.stringify({ roundId, revision, assignments })
  })
}

export function savePkPlans(roundId: string, revision: number, matchupPlans: MatchupPlan[]) {
  return doRequest<AdminShowFormatState>(route + '/pk-plans', {
    method: 'PUT', body: JSON.stringify({ roundId, revision, matchupPlans })
  })
}

export function deleteShowFormat(roundId: string, revision: number) {
  return doRequest<{ revision: number }>(route, {
    method: 'DELETE', body: JSON.stringify({ roundId, revision })
  })
}

export function previewShowFormat(roundId: string) {
  return doRequest<{ revision: number; result: ShowFormatResult }>(route + '/preview' + query(roundId))
}

export function runShowFormatAction(
  roundId: string, revision: number, action: 'settle-show' | 'settle' | 'open-reveal' | 'publish' | 'reopen', kind?: ShowKind | 'all'
) {
  return doRequest<AdminShowFormatState>(route + '/' + action, {
    method: 'POST', body: JSON.stringify({ roundId, revision, kind })
  })
}

export function revealShowScore(roundId: string, revision: number, kind: ShowKind, targetId: string, digit: RevealPosition) {
  return doRequest<AdminShowFormatState>(route + '/reveal-score', {
    method: 'POST', body: JSON.stringify({ roundId, revision, kind, targetId, digit })
  })
}

export function revealTeamShowRating(roundId: string, revision: number, stageId: string, playerId?: string) {
  return doRequest<AdminShowFormatState>(route + '/reveal-rating', {
    method: 'POST', body: JSON.stringify({ roundId, revision, stageId, playerId })
  })
}

export function getShowVoteMatrix(roundId: string, kind: ShowKind, group: string, stageId?: string) {
  const search = new URLSearchParams({ roundId, kind, group, view: 'seats' })
  if (stageId) search.set('stageId', stageId)
  return doRequest<ShowVoteMatrix>(route + '/matrix?' + search.toString())
}

export function setShowMatrixVisibility(roundId: string, revision: number, matrix: ShowMatrixVisibility) {
  return doRequest<AdminShowFormatState>(route + '/matrix-visibility', {
    method: 'POST', body: JSON.stringify({ roundId, revision, ...matrix })
  })
}

export function getShowLineup(roundId: string, teamWorkspace = false) {
  return doRequest<ShowLineup>(route + '/lineup' + query(roundId) + (teamWorkspace ? '&workspace=team' : ''))
}

export function saveShowLineup(roundId: string, revision: number, kind: ShowKind, mode: ShowLineupMode, entry: ShowLineupEntry,
  remove: boolean, teamWorkspace = false) {
  const { id, songId, teamId, name, group, allowGuests, playerIds } = entry
  const payload = mode === 'songs' ? { id, songId } :
    mode === 'selection' ? { id, teamId } : { id, teamId, name, group, allowGuests, playerIds }
  return doRequest<ShowLineup>(route + '/lineup', {
    method: 'PUT', body: JSON.stringify({ roundId, revision, kind, mode, entry: payload, remove,
      ...(teamWorkspace && { workspace: 'team' }) })
  })
}
