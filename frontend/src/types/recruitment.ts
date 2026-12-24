export const RECRUITMENT_MODES = ['blind_door', 'seat_challenge', 'card_recruitment', 'flip_recruitment'] as const
export type RecruitmentMode = typeof RECRUITMENT_MODES[number]

export const RECRUITMENT_OPTIONS = [
  { value: 'blind_door', name: '开门盲选', desc: '选手敲门，队长按回合设置选择开门名单。互选成功后统一揭晓。' },
  { value: 'seat_challenge', name: '满员席位挑战', desc: '满员队公开一个挑战席。未入队选手可按上一公个人喜爱度排名发起挑战。' },
  { value: 'card_recruitment', name: '抽卡招募', desc: '队长每回合抽取候选卡并发出优先邀约，由选手决定是否接受。' },
  { value: 'flip_recruitment', name: '翻牌选人', desc: '选手为每位队长设置入队意向，队长先到先抽，每回合最多选一人直接入队。' }
] as const

export type RecruitmentAction = (
  | { action: 'start' | 'repeat'; seats?: { teamId: string; playerId: string }[]; doorLimit?: number; cardLimit?: number; cardsPerDraw?: number }
  | { action: 'advance'; phase: 'collect' | 'offers' }
  | { action: 'set-door-limit'; doorLimit: number }
  | { action: 'open-free' }
  | { action: 'captain-picks'; playerIds: string[] }
  | { action: 'draw'; expectedDraws: number }
  | { action: 'nominate'; playerId: string }
  | { action: 'pick' | 'accept' | 'join'; teamId: string }
  | { action: 'finish'; autoFill: boolean }
  | { action: 'set-intention'; teamId: string; willing: boolean; targetPlayerId?: string }
  | { action: 'randomize-intentions'; targetPlayerId?: string }
  | { action: 'set-cards-per-draw'; cardsPerDraw: number }
  | { action: 'draw-cards'; teamId: string }
  | { action: 'decide-card'; teamId: string; playerId: string }
) & { cycle?: number }

interface Person {
  id: string
  name: string
  avatar?: string
}

export interface FlipHand {
  teamId: string
  status: 'waiting' | 'drawn' | 'selected' | 'passed' | 'inactive'
  cards: Person[]
  order?: number
  selectedId?: string
  available?: number
  canDraw: boolean
  canDecide: boolean
}

export interface FlipRecruitment {
  cardsPerDraw: number
  canEditIntentions: boolean
  myIntentions?: Record<string, boolean>
  intentions?: { player: Person; assigned: boolean; teams: Record<string, boolean> }[]
  hands: FlipHand[]
}

export interface RecruitmentProgress {
  playerId: string
  name: string
  team?: string
  task: string
  status: 'pending' | 'progress' | 'submitted' | 'passed'
  detail: string
}

interface RecruitmentResult {
  teamId: string
  player: Person
  incumbent: Person | null
}

export interface RecruitmentTeam {
  id: string
  name: string
  capacity: number
  locked: boolean
  captain: Person | null
  members: Person[]
  challengeSeat: Person | null
  challengeRank?: number
  seatCandidates: (Person & { rank: number })[]
}

export interface RecruitmentState {
  mode: RecruitmentMode
  phase: 'setup' | 'collect' | 'offers' | 'review' | 'free' | 'completed'
  released: boolean
  canAct: boolean
  rankReady: boolean
  myRank?: number
  myTeamId?: string
  captainTeamId?: string
  myPick: string
  myCaptainPicks: string[]
  myNomination: string
  cycle: number
  doorLimit: number | null
  cardLimit: number
  myDoorLimit: number
  myDraws: number
  mySubmitted: boolean
  captainSubmitted: boolean
  chatAvailable: boolean
  progress?: RecruitmentProgress[]
  offerTeams: string[]
  eligiblePlayers: Person[]
  canDrawCard: boolean
  myCard: Person[]
  unassignedCount: number
  teams: RecruitmentTeam[]
  results: RecruitmentResult[]
  history: { cycle: number; results: RecruitmentResult[]; progress?: RecruitmentProgress[] }[]
  flip?: FlipRecruitment
}

export interface RecruitmentChat {
  peers: (Person & { canMessage: boolean; team?: string })[]
  messages: { id: string; senderId: string; recipientId: string; text: string; createdAt: string }[]
}

export function isRecruitmentMode(mode: string): mode is RecruitmentMode {
  return (RECRUITMENT_MODES as readonly string[]).includes(mode)
}

export function isFlipPreparation(mode: string, stage: string): boolean {
  return mode === 'flip_recruitment' && ['preparation', 'captain_vote', 'concurrent'].includes(stage)
}
