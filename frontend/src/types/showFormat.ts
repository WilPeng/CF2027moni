import type { PerformanceGenerationMode } from './performance'
import type { Song } from './song'

export const showLabels = {
  pre_show: '赛前秀',
  team_show: '团秀',
  x_show: 'X 秀',
  captain_show: '队长秀',
  pk_show: 'PK 秀'
} as const

export type ShowKind = keyof typeof showLabels
export type SafetySource = ShowKind | 'overall'
export interface RankSafetyRule { source: SafetySource; top: number }
export interface MatchupSafetyRule { source: 'matchup'; compareBy: SafetySource; teamIds: string[]; safeCount?: number; dangerCount?: number }
export interface MatchupPlan {
  previousIndex?: number
  compareBy: SafetySource
  teamCount: number
  safeCount: number
  dangerCount: number
}
export interface MatchupResult {
  matchNumber: number
  source: SafetySource
  teams: Array<{ teamId: string; teamName: string; score: number; outcome: 'safe' | 'danger' | 'tied' | 'unassigned' }>
}
export type SafetyRule = RankSafetyRule | MatchupSafetyRule
export interface SafeShowTeam {
  teamId: string
  teamName: string | null
  playerIds: string[]
  reasons: Array<{ source: SafetySource; rank: number; group?: string } |
    { source: SafetySource; matchNumber: number } |
    { source: SafetySource; opponents: Array<{ teamId: string; teamName: string }> } |
    { source: 'team_show'; opponentTeamId: string; opponentTeamName: string }>
}

export function safetyReasonLabel(reason: SafeShowTeam['reasons'][number]) {
  if ('matchNumber' in reason) return `第 ${reason.matchNumber} 场 PK（${matchupSourceLabel(reason.source)}）`
  if ('opponents' in reason) return matchupSourceLabel(reason.source) + ' PK 战胜' + reason.opponents.map(team => team.teamName).join('、')
  if ('opponentTeamName' in reason) return '团秀 PK 战胜' + reason.opponentTeamName
  const label = reason.source === 'overall' ? '公演总榜' : showLabels[reason.source]
  return [label, reason.group === '全场' ? null : reason.group, '第 ' + reason.rank + ' 名'].filter(Boolean).join(' · ')
}

export function matchupSourceLabel(source: SafetySource) {
  return source === 'overall' ? '公演总分' : showLabels[source]
}

export function safetySources(shows: ShowConfig[]): SafetySource[] {
  const enabled = shows.filter(show => show.enabled)
  const sources: SafetySource[] = enabled.map(show => show.kind)
  if (enabled.some(show => show.includeScore || (show.rankBonuses ?? [show.winnerBonus]).some(points => points > 0))) {
    sources.unshift('overall')
  }
  return sources
}

export function matchupPlanError(plans: MatchupPlan[], sources: SafetySource[]) {
  for (const [index, plan] of plans.entries()) {
    const prefix = `第 ${index + 1} 场 PK`
    if (!sources.includes(plan.compareBy)) return `${prefix}须选择已开启的成绩来源。`
    if (!Number.isInteger(plan.teamCount) || plan.teamCount < 2 || plan.teamCount > 200) return `${prefix}的参赛团数须为 2 至 200 的整数。`
    const total = plan.safeCount + plan.dangerCount
    if (!Number.isInteger(plan.safeCount) || !Number.isInteger(plan.dangerCount) ||
        plan.safeCount < 0 || plan.dangerCount < 0 || total < 1 || total > plan.teamCount) {
      return `${prefix}须设置至少 1 个安全或危险名额，名额合计不能超过参赛团数。`
    }
  }
  return ''
}

export function matchupError(rules: MatchupSafetyRule[], teams: ShowTeam[], lockedSources: SafetySource[]) {
  const validIds = new Set(teams.filter(team => team.players.length).map(team => team.id))
  const locked = new Set<SafetySource>(lockedSources)
  const groups = new Set<string>()
  for (const [index, rule] of rules.entries()) {
    if (locked.has(rule.compareBy)) continue
    const selected = rule.teamIds.filter(Boolean)
    if (selected.some(id => !validIds.has(id))) return `请更新第 ${index + 1} 场 PK 中已移除的队伍。`
    if (new Set(selected).size !== selected.length) return `第 ${index + 1} 场 PK 有重复的队伍。`
    if (selected.length !== rule.teamIds.length) continue
    const key = JSON.stringify([rule.compareBy, ...selected.sort()])
    if (groups.has(key)) return '同一成绩来源下，参赛队伍完全相同的 PK 只能设置一场。'
    groups.add(key)
  }
  return ''
}
export type ShowScoreSource = 'simulated' | 'manual' | 'approval' | 'choice' | 'stage_choice'
export type ShowVoteMode = Extract<ShowScoreSource, 'approval' | 'choice' | 'stage_choice'>
export interface ShowMatrixKey { kind: ShowKind; group: string; stageId?: string }
export interface ShowMatrixVisibility extends ShowMatrixKey { visible: boolean }
export type RevealDigit = 0 | 1 | 2 | 3 | 4
export type RevealPosition = RevealDigit | 'all'

export const scoreSourceLabels: Record<ShowScoreSource, string> = {
  approval: '大众评审 · 舞台赞成票',
  choice: '大众评审 · 每人一票选选手',
  stage_choice: '大众评审 · 每人一票选舞台',
  simulated: '模拟成绩 · 参演者平均分',
  manual: '管理员录入舞台分或票数'
}

export const showGameOptions: Array<{ value: PerformanceGenerationMode | 'none'; label: string }> = [
  { value: 'none', label: '关闭' },
  { value: 'random', label: '随机老虎机' },
  { value: 'pointer', label: '摆动指针' },
  { value: 'balloon_pop_weighted', label: '旋转指针扎气球（按颜色计分）' },
  { value: 'balloon_pop', label: '旋转指针扎气球（按个数）' },
  { value: 'speed', label: '手速挑战' },
  { value: 'strategy', label: '策略抉择' },
  { value: 'reflex', label: '反应力测试' },
  { value: 'memory', label: '记忆配对' },
  { value: 'bomb', label: '数字炸弹' },
  { value: 'spot_diff', label: '找不同' },
  { value: 'math', label: '算术挑战' }
]

export interface ShowEntry {
  id: string
  teamId: string
  name: string
  group: string
  songId: string | null
  playerIds: string[]
  score: number | null
  allowGuests?: boolean
  selectedTeamIds?: string[]
}
export type ShowLineupEntry = Omit<ShowEntry, 'id' | 'score'> & { id?: string }
export type ShowLineupMode = 'cast' | 'songs' | 'selection'
export type ShowLineupStrategy =
  | { type: 'shared' }
  | { type: 'team'; stagesPerTeam: number; playersPerStage: number; selection: 'open' | 'grouped' }
  | { type: 'balanced'; playersPerStage: number }

export interface ShowLineupStage extends ShowLineupEntry {
  id: string
  pool?: number
  songName?: string
  song?: Song
  removableTeamIds?: string[]
}

export interface ShowLineupShow {
  kind: ShowKind
  scoreSource: ShowScoreSource
  stageCount?: number
  locked: boolean
  entries: ShowLineupStage[]
  lineupStrategy?: ShowLineupStrategy
  castEditable?: boolean
  songsEditable?: boolean
  assignmentEditable?: boolean
  singleStagePerPlayer?: boolean
  ballotManaged?: boolean
  stageQuota?: number
  stageCapacity?: number
  readyTeams?: string[]
  planError?: string
}

export interface ShowLineup {
  castEditable: boolean
  songsEditable: boolean
  captainTeamId: string | null
  revision: number
  shows: ShowLineupShow[]
  teams: ShowTeam[]
  songs: Array<{ id: string; name: string }>
}

export interface ShowConfig {
  kind: ShowKind
  singleStagePerPlayer?: boolean
  enabled: boolean
  scoreSource: ShowScoreSource
  includeScore: boolean
  scoreMultiplier?: number
  winnerBonus: number
  rankBonuses?: number[]
  abstainRange?: { min: number; max: number }
  abstainRate?: number
  gameMode?: PerformanceGenerationMode | 'none' | null
  filmEnabled?: boolean
  teamRankBy?: 'best' | 'total'
  tieAward: 'all' | 'none'
  stageCount?: number
  lineupStrategy?: ShowLineupStrategy
  entries: ShowEntry[]
}

export interface ShowTeam {
  id: string
  name: string
  songId: string | null
  players: Array<{ id: string; name: string }>
}

export interface ScheduledStage {
  id: string
  name: string
  group: string
  teamName?: string
  songName?: string | null
  gameMode?: PerformanceGenerationMode | 'none' | null
  gameOpen?: boolean
}

export interface StageFilm {
  heading: string
  scenes: Array<{ label: string; text: string }>
}

export interface ScoreVisibility {
  display: string
  digits: RevealDigit[]
  complete: boolean
  startsAt?: Partial<Record<RevealDigit, number>>
}

export interface ScoreReveal {
  kind: ShowKind
  targetId: string
  digits: RevealDigit[]
  full: boolean
  startsAt?: Partial<Record<RevealDigit, number>>
}

export interface StageRatingReveal {
  stageId: string
  playerIds: string[]
}

export interface StageMemberResult {
  playerId: string
  playerName: string
  teamId?: string
  teamName?: string
  playerScore: number | null
  stageRating: string | null
  stageRatingText?: string | null
  ratingAvailable?: boolean
  ratingRoll?: number | null
  ratingFaces?: { a: number; b: number; c: number; d: number }
  ratingMainAttr?: string
  ratingMainBase?: number
  ratingDifficulty?: number
  ratingRisk?: number
  ratingExcess?: number
  ratingDeficit?: number
  performanceValue: number | null
  targetId?: string
  votes?: number | null
  voteRank?: number | null
  voteProbability?: number | null
  voteWeight?: number | null
  weightBreakdown?: {
    attributes: number
    performance: number
    game: number
    gameSource?: string
  } | null
  visibility?: ScoreVisibility
}

export interface ScoredStage extends ScheduledStage {
  teamId: string
  teamRating?: string | null
  rank: number | null
  score: number | null
  scorePoints: number | null
  bonusPoints: number | null
  votes?: number | null
  voteProbability?: number | null
  voteWeight?: number | null
  approvalBreakdown?: {
    avgCharmPerf: number
    maxCharmPerf: number
    teamWeight: number
    globalMaxCharmPerf: number
    maxCharmShare?: number
    charmDivisor?: number | null
    boostPercent?: number
  } | null
  visibility?: ScoreVisibility
  film?: StageFilm | null
  credits?: Array<{ teamId: string; teamName: string; scorePoints: number; bonusPoints: number }>
  members: StageMemberResult[]
}

export interface ShowResult {
  kind: ShowKind
  label: string
  stages: ScoredStage[]
  scoreSource?: ShowScoreSource
  fullyRevealed?: boolean
  matrixOnly?: boolean
  awardScope?: 'stage'
  matchupResults?: MatchupResult[]
  matrixGroups?: Array<{ group: string; mode: ShowVoteMode; stageId?: string }>
  teamAwards?: Array<{ group: string; teamId: string; teamName: string; rank: number; score: number; bonusPoints: number; stageId: string }>
}

export interface ShowVoteMatrix {
  roundId: string
  group: string
  mode: ShowVoteMode
  stageId?: string
  columns: Array<{
    id: string
    label: string
    stageId: string
    teamId: string
    teamName?: string
    playerId?: string
    votes?: number
    probability?: number
    rank?: number
  }>
  rows: Array<{ seatNumber: number; choices: string[]; audienceId: string | null; name: string | null; age: number | null; occupation: string | null }>
  total: number
  page: number
  pageSize: number
  abstainRate?: number
  abstentions?: number
}

export interface ShowStanding {
  teamId: string
  teamName: string
  rank: number | null
  points: number
  breakdown: Array<{
    kind: ShowKind
    stageId: string
    stageName: string
    scorePoints: number
    bonusPoints: number
  }>
}

export interface ShowStandingColumn {
  kind: ShowKind
  label: string
  stageId?: string
  songName?: string | null
}

export interface ShowFormatResult {
  shows: ShowResult[]
  standings: ShowStanding[]
  scored: boolean
  matchupResults?: MatchupResult[]
}

export interface LiveShowStandings {
  standings: ShowStanding[]
  scored: boolean
  rankedShows: ShowKind[]
  nextRevealAt: number | null
  nextRevealInMs: number | null
}

export interface AdminShowFormatState {
  revision: number
  shows: ShowConfig[] | null
  result: ShowFormatResult | null
  stageResults: ShowResult[]
  revealed: ShowKind[]
  matrixVisibility: ShowMatrixVisibility[]
  openedShows?: ShowKind[]
  scoreReveals?: ScoreReveal[]
  ratingReveals?: StageRatingReveal[]
  liveStandings: LiveShowStandings | null
  standingsColumns: ShowStandingColumn[]
  published: boolean
  locked: boolean
  rulesLocked: boolean
  concurrentScoringEditable: boolean
  lineupPlansEditable: boolean
  pkParticipationEditable: boolean
  lineupPlanLocks: Partial<Record<ShowKind, string>>
  xShowCastSizeLock: string
  matchupsEditable: boolean
  concurrentPkPlansEditable: boolean
  safetyRules: SafetyRule[]
  safeTeams: SafeShowTeam[]
  teams: ShowTeam[]
  songs: Array<{ id: string; name: string }>
}

export interface PlayerShowFormatState {
  schedule: Array<{ kind: ShowKind; label: string; stages: ScheduledStage[]; gameMode?: PerformanceGenerationMode | 'none' | null }>
  shows: ShowResult[]
  published: boolean
  liveStandings: LiveShowStandings
  standingsColumns: ShowStandingColumn[]
  safeTeams: SafeShowTeam[]
  matchupResults?: MatchupResult[]
}

export function defaultLineupStrategy(kind: ShowKind): ShowLineupStrategy | undefined {
  if (kind === 'pre_show' || kind === 'captain_show') return { type: 'shared' }
  if (kind === 'x_show') return { type: 'team', stagesPerTeam: 1, playersPerStage: 2, selection: 'open' }
  if (kind === 'pk_show') return { type: 'balanced', playersPerStage: 2 }
}

export function defaultShows(): ShowConfig[] {
  return (Object.keys(showLabels) as ShowKind[]).map(kind => {
    const soloRanking = kind === 'pre_show' || kind === 'captain_show'
    return {
      kind, enabled: kind === 'team_show' || kind === 'pre_show',
      scoreSource: kind === 'x_show' ? 'stage_choice' : soloRanking || kind === 'pk_show' ? 'choice' : 'approval',
      includeScore: kind === 'team_show' || kind === 'x_show',
      winnerBonus: soloRanking ? 50 : 0, rankBonuses: soloRanking ? [50, 40] : [],
      abstainRange: { min: 0.05, max: 0.05 }, gameMode: 'none',
      filmEnabled: true, teamRankBy: 'best', tieAward: 'all', entries: [],
      lineupStrategy: kind === 'pk_show' ? undefined : defaultLineupStrategy(kind)
    }
  })
}

