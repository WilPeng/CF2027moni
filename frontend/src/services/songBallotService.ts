import { doRequest } from './api'
import type { PerformanceGenerationMode } from '../types/performance'

export type BallotKind = 'team_show' | 'x_show' | 'pk_show'
export type BallotMode = 'ranked' | 'bidding' | 'claim' | 'challenge' | 'draw'
export type TimedDraftGame = 'number_grid' | 'odd_tile' | 'pattern_echo'
export type DraftGame = Extract<PerformanceGenerationMode, 'speed' | 'reflex' | 'memory' | 'math' | 'balloon_pop' | 'balloon_pop_weighted'> | TimedDraftGame

export const draftGames: Record<DraftGame, { name: string; rule: string; unit: string; duration?: number }> = {
  number_grid: { name: '数字顺点', rule: '在 5×5 方格中从 1 点到 25。点错清空高亮，从 1 重来，计时继续。超时记 120 秒', unit: '秒', duration: 120 },
  odd_tile: { name: '找不同', rule: '共 12 关，每关点出唯一不同的图案。点错留在当前关，计时继续。超时记 45 秒', unit: '秒', duration: 45 },
  pattern_echo: { name: '图案复现', rule: '记住格子上的编号顺序，提示消失后依次点击，共 5 关。点错重试当前关，计时继续。超时记 60 秒', unit: '秒', duration: 60 },
  speed: { name: '十秒手速', rule: '点击次数从高到低', unit: '次' },
  reflex: { name: '变灯反应', rule: '反应用时从短到长，抢跑按 9,999 毫秒记', unit: '毫秒' },
  memory: { name: '记忆配对', rule: '完成用时从短到长', unit: '秒' },
  math: { name: '极速算术', rule: '答对题数从高到低', unit: '题' },
  balloon_pop_weighted: { name: '旋转指针扎气球（按颜色计分）', rule: '扎破不同颜色的气球得 1 至 5 分，按总分从高到低排位', unit: '分' },
  balloon_pop: { name: '旋转指针扎气球（按个数）', rule: '停止指针后向上投掷，按扎破的气球数从高到低排位', unit: '个' },
}

export function isTimedDraftGame(game?: DraftGame): game is TimedDraftGame {
  return !!game && draftGames[game]?.duration !== undefined
}

export function formatDraftValue(value: number, game?: DraftGame) {
  const displayed = isTimedDraftGame(game) ? value / 1000 : value
  const unit = game ? draftGames[game]?.unit : ''
  return `${displayed.toLocaleString('zh-CN')}${unit ? ' ' + unit : ''}`
}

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
  automatic?: boolean
  selectedByAdmin?: boolean
  rank?: number
}

interface DraftPlayer {
  playerId: string
  playerName: string
}

interface DraftMember extends DraftPlayer {
  started: boolean
  value: number | null
}

interface DraftTeam {
  teamId: string
  teamName: string
  representative?: DraftPlayer
  members?: DraftMember[]
  value?: number | null
  completed?: number
  total?: number
}

interface DraftAttempt {
  teamId: string
  id?: string
  playerId?: string
  playerName: string
  value: number | null
}

interface DraftTurn extends DraftTeam {
  index: number
  lap: number
  poolId?: string
  kind?: BallotKind
}

export interface TimedDraftAttempt {
  id: string
  boards: number[][]
  remainingMs: number
}

interface DraftChallenge {
  kind?: BallotKind
  game?: DraftGame
  ownRepresentative?: DraftPlayer
  teams: DraftTeam[]
  attempts?: DraftAttempt[]
  ownAttempt?: DraftAttempt
  ownProgress?: { value: number | null; members: DraftMember[] }
  canStart: boolean
  canEditRepresentatives?: boolean
  resumeAttemptId?: string
  timedAttempt?: TimedDraftAttempt
  order?: (DraftTeam & { value: number | null })[]
}

export type DraftParticipation = 'representative' | 'all'

export type SongDraft = (DraftChallenge & { challenges?: undefined } | {
  challenges: (DraftChallenge & { kind: BallotKind })[]
}) & {
  turnMinutes?: number
  participation?: DraftParticipation
  preferenceMinutes?: number
  preferenceEligible?: boolean
  ownPreference?: { revision: number; choices: BallotChoice[]; locked: boolean }
  canEditPreference?: boolean
  canLockPreference?: boolean
  preferenceProgress?: { teamId: string; teamName: string; submitted: boolean; locked: boolean; choices: BallotChoice[] }[]
  ownTeamId?: string
  revealed: boolean
  canPick: boolean
  canAdvance: boolean
  canReveal: boolean
  turn: DraftTurn | null
  nextTurns: DraftTurn[]
  totalTurns: number
  picks: StageClaim[]
  pendingPick?: StageClaim
  pickAccess?: { captain?: DraftPlayer; members: (DraftPlayer & { allowed: boolean })[] }
  available: { poolId: string; stageId: string }[]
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
  draft?: SongDraft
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
  ballots?: SongBallot[]
  previewPools?: BallotPool[]
  canOpen?: boolean
  options?: { kind: BallotKind; pools: BallotPool[]; reason: string }[]
}

const path = '/performance/show-format/song-ballot'

export function getSongBallot(roundId: string, preview = false, kind?: BallotKind) {
  const query = new URLSearchParams({ roundId })
  if (preview) query.set('preview', '1')
  if (kind) query.set('kind', kind)
  return doRequest<BallotPage>(path + '?' + query)
}

export function openSongBallot(roundId: string, kind: BallotKind, deadline: string, mode: BallotMode,
  game: DraftGame, minutes: number, participation: DraftParticipation) {
  return writeBallot('open', { roundId, kinds: [kind], deadline, mode,
    ...(mode === 'challenge' ? { preferenceMinutes: minutes, participation, game } :
      { turnMinutes: minutes }) })
}

export function submitSongBallot(roundId: string, choices: BallotChoice[], ballotKind: BallotKind, sessionId?: string, reopenToken?: string) {
  return writeBallot('submit', { roundId, choices, ballotKind, sessionId, reopenToken })
}

export function cancelSongBallot(roundId: string, ballotKind: BallotKind, sessionId?: string) {
  return writeBallot('cancel', { roundId, ballotKind, sessionId })
}

export function closeSongBallot(roundId: string, ballotKind: BallotKind, sessionId?: string) {
  return writeBallot('close', { roundId, ballotKind, sessionId })
}

export function withdrawSongAssignments(roundId: string, ballotKind?: BallotKind, sessionId?: string) {
  return doRequest<{ withdrawn: boolean }>(path + '/withdraw-assignments', {
    method: 'POST',
    body: JSON.stringify({ roundId, ballotKind, sessionId })
  })
}

export function saveTeamPlan(roundId: string, sessionId: string, revision: number, bids: StageBid[]) {
  return writeBallot('team-plan', { roundId, sessionId, revision, bids })
}

export function rollTeamDice(roundId: string, sessionId: string) {
  return writeBallot('roll', { roundId, sessionId })
}

export function revokeSongSubmission(roundId: string, sessionId: string | undefined, target: RevokedSubmission, ballotKind: BallotKind) {
  return writeBallot('revoke', { roundId, sessionId, ...target, ballotKind })
}

export function claimSongStage(roundId: string, sessionId: string, poolId: string, stageId: string) {
  return writeBallot('claim', { roundId, sessionId, poolId, stageId })
}

export function startDraftGame(roundId: string, sessionId: string, attemptId: string, kind?: BallotKind) {
  return writeBallot('draft-start', { roundId, sessionId, attemptId, kind })
}

export function createDraftAttemptId() {
  return Array.from(window.crypto.getRandomValues(new Uint8Array(18)), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function saveDraftScore(roundId: string, sessionId: string, attemptId: string, value: number, kind?: BallotKind) {
  return writeBallot('draft-score', { roundId, sessionId, attemptId, value, kind })
}

export function saveDraftMoves(roundId: string, sessionId: string, attemptId: string, moves: number[], kind?: BallotKind) {
  return writeBallot('draft-score', { roundId, sessionId, attemptId, moves, kind })
}

export function setDraftRepresentative(roundId: string, sessionId: string, teamId: string, playerId: string | null, expectedAttemptId: string | null, kind?: BallotKind) {
  return writeBallot('draft-representative', { roundId, sessionId, teamId, playerId, expectedAttemptId, kind })
}

export function saveDraftPreference(roundId: string, sessionId: string, revision: number, change: { choices: BallotChoice[] } | { locked: boolean }) {
  return writeBallot('draft-preference', { roundId, sessionId, revision, ...change })
}

export function stopDraftPreferences(roundId: string, sessionId: string) {
  return writeBallot('draft-stop', { roundId, sessionId })
}

export function pickDraftSong(roundId: string, sessionId: string, turnIndex: number, poolId: string, stageId: string) {
  return writeBallot('draft-pick', { roundId, sessionId, turnIndex, poolId, stageId })
}

export function setDraftPicker(roundId: string, sessionId: string, turnIndex: number, playerId: string, allowed: boolean) {
  return writeBallot('draft-pick-access', { roundId, sessionId, turnIndex, playerId, allowed })
}

export function advanceDraftTurn(roundId: string, sessionId: string, turnIndex: number, expectedPickId: string | null) {
  return writeBallot('draft-advance', { roundId, sessionId, turnIndex, expectedPickId })
}

function writeBallot(action: 'open' | 'submit' | 'cancel' | 'close' | 'team-plan' | 'roll' | 'revoke' | 'claim' |
  'draft-start' | 'draft-score' | 'draft-representative' | 'draft-preference' | 'draft-stop' | 'draft-pick' | 'draft-pick-access' | 'draft-advance', body: object) {
  return doRequest<BallotPage>(path + '/' + action, { method: 'POST', body: JSON.stringify(body) })
}
