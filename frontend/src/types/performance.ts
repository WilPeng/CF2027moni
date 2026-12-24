// ================== 评分机制（团队评级规则预设） ==================

export type TeamRatingValue = 'S' | 'A' | 'B' | 'C' | 'D'
export type TeamRatingMetric = 'countRating' | 'teamScore' | 'avgCharm' | 'avgPerformance' | 'avgVocal' | 'avgDance'
export type TeamRatingOperator = '>=' | '<=' | '>' | '<' | '='

export interface TeamRatingCondition {
  metric: TeamRatingMetric
  ratings: TeamRatingValue[]
  op: TeamRatingOperator
  value: number
  actual?: number
  matched?: boolean
}

export interface TeamRatingRule {
  combine: 'all' | 'any'
  teamRating: TeamRatingValue
  conditions: TeamRatingCondition[]
}

// default 为通用规则；'2' / '3' ... 为对应人数队伍的专用规则
export type TeamRatingRules = Record<string, TeamRatingRule[]>

export interface RatingMechanism {
  id: string
  name: string
  description: string
  rules: TeamRatingRules
  gameId?: string | null
  usageCount?: number
  createdAt?: string
  updatedAt?: string
}

export interface RatingMechanismRound {
  roundId: string
  index: number
  status: 'completed' | 'active' | 'pending'
  settled: boolean
  locked: boolean
  mechanismId: string | null
  mechanismName: string
  custom: boolean
  appliedAt: string | null
  rules: TeamRatingRules
  ruleCount: number
  scopeCount: number
}

export interface PlayerTeamRatingRules {
  name: string
  locked: boolean
  rules: TeamRatingRules
}

export interface RatingMechanismOverview {
  mechanisms: RatingMechanism[]
  rounds: RatingMechanismRound[]
  sizes: number[]
  defaults: TeamRatingRules
  currentRound: number
}

// 舞台事件
export interface StageEvent {
  id: string
  name: string
  voteEffect: number
  description: string
}

// 队伍公演结果（新结构）
export interface TeamPerformanceResult {
  roundId: string
  teamId: string
  teamName: string
  songId: string
  songName: string
  memberCount: number
  baseVotes: number
  attributeVotes: number
  performanceVotes: number
  compatibilityVotes: number
  eventVotes: number
  finalVotes: number
  audienceYesRate?: number
  avgCharmPerf?: number
  maxCharmPerf?: number
  globalMaxCharmPerf?: number
  teamRatingWeight?: number
  maxCharmShare?: number
  charmDivisor?: number | null
  boostPercent?: number
  rank: number
  status: 'pending' | 'calculated' | 'confirmed' | string
  teamScore: number              // 团队综合得分
  teamRating: string             // S/A/B/C/D
  teamRatingText: string         // 评级描述
  teamRatingRuleIndex?: number
  teamRatingRule?: {
    scope: string
    combine?: 'all' | 'any'
    conditions?: {
      metric: string
      ratings: string[]
      op: string
      value: number
      actual: number
      matched: boolean
    }[]
  }
  revealHundreds?: boolean       // 逐位揭晓：百位
  revealTens?: boolean           // 逐位揭晓：十位
  revealUnits?: boolean          // 逐位揭晓：个位
  players?: PlayerPerformanceResult[]
  memberPerformances?: PlayerPerformanceResult[]
  // 详细信息
  songWeights?: {
    vocal: number
    dance: number
    charm: number
  }
  teamAttributes?: {
    vocal: number
    dance: number
    charm: number
  }
  compatibilityScore?: number
  stageEvent?: StageEvent
  playerPerformances?: PlayerPerformanceResult[]
}

// 选手公演结果（新结构）
export interface PlayerPerformanceResult {
  roundId: string
  playerId: string
  playerName: string
  teamId: string
  teamName: string
  performanceValue: number       // 随机发挥值 (-5~15)
  contribution: number           // 贡献票数
  rankInTeam: number             // 队内排名
  playerScore: number            // 选手个人最终得分 (0~120)
  stageRating: string            // S/A/B/C/D
  stageRatingText: string        // 评级描述文字
  performanceText?: string
  // 个人评级（骰子）明细
  ratingRoll?: number
  ratingMainAttr?: 'vocal' | 'dance' | 'charm' | string
  ratingDifficulty?: number
  ratingRisk?: number
  ratingFaces?: { a: number; b: number; c: number; d?: number }
  attributeScore?: number
  difficultyFactor?: number
  performanceBonus?: number
}

// 公演结算请求
export interface CalculatePerformanceRequest {
  roundId: string
}

// 公演结算响应
export interface CalculatePerformanceResponse {
  success: boolean
  teamResults: TeamPerformanceResult[]
  playerResults: PlayerPerformanceResult[]
  rankings: {
    teamRankings: TeamPerformanceResult[]
    playerRankings: PlayerPerformanceResult[]
  }
}

// 队伍结算结果（旧结构，保留兼容）
export interface TeamResult {
  id: string
  teamId: string
  teamName: string
  songId: string
  songName: string
  teamVocal: number
  teamDance: number
  teamCharm: number
  memberCount?: number
  avgVocal?: number
  avgDance?: number
  avgCharm?: number
  attrScore: number
  randomScore: number
  teamRankBonus?: number
  finalScore: number
  rank: number
  round?: number
  dangerTeam?: boolean
}

export interface CalculatePerformanceResult {
  round: number
  teamResults: TeamResult[]
  playerResults: PlayerResult[]
  teamCount: number
  playerCount: number
  dangerTeams: { teamId: string; teamName: string; rank: number }[]
}

// 选手结算结果（旧结构，保留兼容）
export interface PlayerResult {
  id: string
  userId: string
  userName: string
  teamId: string
  teamName: string
  vocalScore: number
  danceScore: number
  charmScore: number
  randomScore: number
  teamBonus: number
  finalScore: number
  rank: number
  round?: number
}

// 发挥值生成方式
export type PerformanceGenerationMode = 'random' | 'pointer' | 'balloon_pop' | 'balloon_pop_weighted' | 'speed' | 'strategy' | 'reflex' | 'memory' | 'bomb' | 'spot_diff' | 'math'

// 公演配置
export interface PerformanceConfig {
  baseScore: number
  scoreMultiplier: number
  teamRandomMin: number
  teamRandomMax: number
  playerRandomMin: number
  playerRandomMax: number
  teamRankBonusBase: number
  teamRankBonusMultiplier: number
}

// 公演统计
export interface PerformanceStats {
  totalTeams: number
  totalPlayers: number
  avgTeamScore: number
  avgPlayerScore: number
  highestTeam: {
    teamId: string
    teamName: string
    finalScore: number
    rank: number
  }
  lowestTeam: {
    teamId: string
    teamName: string
    finalScore: number
    rank: number
  }
  highestPlayer: {
    userId: string
    userName: string
    finalScore: number
    rank: number
  }
  lowestPlayer: {
    userId: string
    userName: string
    finalScore: number
    rank: number
  }
}

// 历史公演记录
export interface PerformanceHistory {
  round: number
  teams: {
    teamId: string
    teamName: string
    finalScore: number
    rank: number
  }[]
  totalTeams: number
}

// 预览结果
export interface PreviewResult {
  teamResults: TeamResult[]
  playerResults: PlayerResult[]
  summary: {
    totalTeams: number
    totalPlayers: number
    avgTeamScore: number
  }
}

// 公演结算结果（兼容旧接口）
export interface PerformanceResult {
  id: string
  teamId: string
  songId: string
  teamVocal: number
  teamDance: number
  teamCharm: number
  attrScore: number
  randomScore: number
  finalScore: number
  rank: number
}

// 选手得分（兼容旧接口）
export interface PlayerScore {
  id: string
  userId: string
  teamId: string
  vocalScore: number
  danceScore: number
  charmScore: number
  randomScore: number
  teamBonus: number
  finalScore: number
  rank: number
}

// 安全团标记
export interface SafeTeamMark {
  id: string
  round: number
  teamId: string
  teamName: string
  markedAt: string
}

export interface SafeTeamMarkRequest {
  round: number
  teamIds: string[]
}

// ================== 大众评审喜爱度投票 ==================

// 评审投票会话
export interface AudienceVoteSession {
  id: string
  roundId: string
  createdAt: string
}

// 大众评审成员
export interface AudienceMember {
  id: string
  roundId: string
  seatNumber: number
  name?: string | null     // 中文姓名，与 gender 相关
  gender?: string | null   // 男 / 女
  age?: number | null      // 18-60
  occupation?: string | null // 职业
}

// 评审投票记录
export interface AudienceVote {
  id: string
  roundId: string
  audienceId: string
  seatNumber: number
  voteOrder: number // 1, 2, 3
  playerId: string
  playerName?: string
}

// 选手喜爱度权重
export interface PlayerPopularityWeight {
  playerId: string
  playerName: string
  teamId: string
  teamName: string
  baseContribution: number
  performanceContribution?: number
  personalWeight?: number
  teamWeight?: number
  stageRating?: string
  teamRating?: string
  teamRankBonus?: number
  mvpBonus?: number
  audienceLuck?: number
  totalWeight: number
}

// 喜爱度排行榜条目
export interface AudienceVoteRankingItem {
  playerId: string
  playerName: string
  teamId: string
  teamName: string
  votes: number
  rank: number
  totalWeight?: number
}

export type AudienceRevealField = 'playerName' | 'teamName' | 'votes'

export interface AudienceRevealRow {
  rank: number
  playerName?: string | null
  teamName?: string | null
  votes?: number
}

export type AudienceStageOutcome = 'safe' | 'danger' | 'farewell'

export interface AudienceStageTheme {
  background: string
  safe: string
  danger: string
  farewell: string
}

export interface AudienceRevealState {
  started: boolean
  released: boolean
  votesLocked?: boolean
  myRank?: number
  rows: AudienceRevealRow[]
  groups: { ranks: number[]; names: string[] }[]
  stage?: AudienceStageState
  stages?: AudienceStageState[]
  stageTheme?: AudienceStageTheme
  eliminationPhase?: import('./elimination').EliminationPhase | null
}

export interface AudienceStagePlayer {
  playerId?: string
  playerName?: string
  portraitVersion?: string | null
  outcome?: AudienceStageOutcome
}

export interface AudienceStageEntry {
  playerId: string
  outcome: AudienceStageOutcome
}

export interface AudienceStageCandidate {
  playerId: string
  playerName: string
  teamId: string | null
  teamName: string | null
}

export interface AudienceStageState {
  id: string
  title: string
  players: AudienceStagePlayer[]
  revealedCount: number
  showCast?: boolean
  ruleTeamId?: string
  stepIndex?: number
  lockedCast?: boolean
}

export type AudienceRevealAction =
  | { action: 'open' }
  | { action: 'rank'; rank: number }
  | { action: 'votes'; rank: number; votes: number }
  | { action: 'cells'; ranks: number[] | 'all'; fields: AudienceRevealField[] }
  | { action: 'team'; teamId: string }
  | { action: 'group'; ranks: number[] }

// 评审座位信息（带投票状态）
export interface AudienceSeat {
  id: string
  seatNumber: number
  voted: boolean
  votes?: string[] // 投票的选手名称列表
  name?: string | null     // 姓名
  gender?: string | null   // 性别
  age?: number | null      // 年龄
  occupation?: string | null // 职业
}

// 评审对舞台的 yes 票
export interface AudienceTeamVoteItem {
  teamId: string
  teamName: string
}

// 某评审的投票详情
export interface AudienceVoteDetail {
  seatNumber: number
  name?: string | null
  gender?: string | null
  age?: number | null
  occupation?: string | null
  teamVotes?: AudienceTeamVoteItem[] // 该评审投 yes 的舞台列表
  votes: {
    voteOrder: number
    playerId: string
    playerName: string
  }[]
}

// 生成喜爱度投票请求
export interface GenerateAudienceVoteRequest {
  roundId: string
}

// 生成喜爱度投票响应
export interface GenerateAudienceVoteResponse {
  success: boolean
  sessionId: string
  totalAudience: number
  totalVotes: number
  rankings: AudienceVoteRankingItem[]
  weights: PlayerPopularityWeight[]
}

// 喜爱度排行榜响应
export interface AudienceVoteRankingResponse {
  success: boolean
  generated?: boolean
  totalVotes: number
  totalAudience: number
  rankings: AudienceVoteRankingItem[]
  weights: PlayerPopularityWeight[]
  data?: AudienceVoteRankingResponse
}

// 评审席响应
export interface AudienceSeatsResponse {
  success: boolean
  totalSeats: number
  seats: AudienceSeat[]
}

// 评审投票详情响应
export interface AudienceVoteDetailResponse {
  success: boolean
  detail: AudienceVoteDetail
}

// 某支队伍的大众评审投票矩阵座位
export interface TeamAudienceMatrixSeat {
  seatNumber: number
  votedYes: boolean
  name?: string | null
  gender?: string | null
  age?: number | null
  occupation?: string | null
}

// 某支队伍的大众评审投票矩阵响应
export interface TeamAudienceMatrixResponse {
  success: boolean
  totalSeats: number
  yesCount: number
  teamId: string
  seats: TeamAudienceMatrixSeat[]
}
export interface RehearsalFilm {
  teamId: string
  teamName: string
  songName: string
  scenes: { label: string; text: string }[]
}

export interface RehearsalFilmResponse {
  myTeamId: string | null
  films: RehearsalFilm[]
}
