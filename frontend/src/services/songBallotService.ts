import { doRequest } from './api'

export type BallotKind = 'team_show' | 'x_show' | 'pk_show'
export type BallotMode = 'ranked' | 'bidding' | 'claim'

export interface BallotStage {
  id: string
  name: string
  songName: string
  artist?: string
  style?: string
  difficulty?: number
  mainAttribute?: 'vocal' | 'dance' | 'charm'
  baseVocal?: number
  baseDance?: number
  risk?: number
  description?: string
}

export interface BallotPool {
  id: string
  kind: BallotKind
  number: number
  quota: number
  stageCapacity?: number
  limit: number
  stages: BallotStage[]
}

export interface BallotChoice {
  poolId: string
  stageIds: string[]
}

export interface StageBid {
  poolId: string
  stageId: string
  points: number
  submittedAt?: string
}

export interface TeamDice {
  teamId: string
  teamName: string
  rolledAt?: string
  faces?: number[]
  total?: number
}

export interface TeamPlan {
  teamId: string
  teamName: string
  bids: StageBid[]
  revision: number
  editorName: string
  updatedAt: string
  revokedAt?: string
}

export interface PlayerBallot {
  playerId: string
  playerName: string
  teamId: string
  teamName: string
  choices: BallotChoice[]
  submissionId: string
}

export type RevokedSubmission = { playerId: string; submissionId: string } | { teamId: string; revision: number } | { claimId: string }

export interface StageClaim {
  id: string
  poolId: string
  stageId: string
  teamId: string
  teamName: string
  assigned?: boolean
}

export interface SongBallot {
  deadline: string
  status: 'open' | 'settling' | 'settled'
  mode: BallotMode
  sessionId?: string
  closedEarlyAt?: string
  budget?: number
  diceCount?: number
  dice?: TeamDice
  diceRolls?: TeamDice[]
  ownPlan?: TeamPlan
  teamPlans?: TeamPlan[]
  votes?: PlayerBallot[]
  kinds: BallotKind[]
  pools: BallotPool[]
  canVote: boolean
  canClaim?: boolean
  ownTeamId?: string
  claims?: StageClaim[]
  reservedSeats?: StageClaim[]
  ownBallot: BallotChoice[]
  voteRevokedAt?: string
  reopenToken?: string
  progress: { teamId: string; name: string; total: number; submitted: number }[]
  results?: { poolId: string; stageId: string; teamId: string; teamName: string; rank?: number | null; points?: number; claimed?: boolean; assigned?: boolean }[]
  error?: string
}

interface BallotPage {
  ballot: SongBallot | null
  previewPools?: BallotPool[]
  canOpen?: boolean
  options?: { kind: BallotKind; pools: BallotPool[]; reason: string }[]
}

const path = '/performance/show-format/song-ballot'

export function getSongBallot(roundId: string, preview = false) {
  return doRequest<BallotPage>(path + '?roundId=' + encodeURIComponent(roundId) + (preview ? '&preview=1' : ''))
}

export function openSongBallot(roundId: string, kinds: BallotKind[], deadline: string, mode: BallotMode, diceCount: number) {
  return writeBallot('open', { roundId, kinds, deadline, mode, ...(mode === 'bidding' && { diceCount }) })
}

export function submitSongBallot(roundId: string, choices: BallotChoice[], reopenToken?: string) {
  return writeBallot('submit', { roundId, choices, reopenToken })
}

export function cancelSongBallot(roundId: string) {
  return writeBallot('cancel', { roundId })
}

export function closeSongBallot(roundId: string) {
  return writeBallot('close', { roundId })
}

export function saveTeamPlan(roundId: string, sessionId: string, revision: number, bids: StageBid[]) {
  return writeBallot('team-plan', { roundId, sessionId, revision, bids })
}

export function rollTeamDice(roundId: string, sessionId: string) {
  return writeBallot('roll', { roundId, sessionId })
}

export function revokeSongSubmission(roundId: string, sessionId: string | undefined, target: RevokedSubmission) {
  return writeBallot('revoke', { roundId, sessionId, ...target })
}

export function claimSongStage(roundId: string, sessionId: string, poolId: string, stageId: string) {
  return writeBallot('claim', { roundId, sessionId, poolId, stageId })
}

function writeBallot(action: 'open' | 'submit' | 'cancel' | 'close' | 'team-plan' | 'roll' | 'revoke' | 'claim', body: object) {
  return doRequest<BallotPage>(path + '/' + action, { method: 'POST', body: JSON.stringify(body) })
}
