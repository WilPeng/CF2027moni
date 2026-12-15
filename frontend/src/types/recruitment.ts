export const RECRUITMENT_MODES = ['blind_door', 'seat_challenge', 'card_recruitment'] as const
export type RecruitmentMode = typeof RECRUITMENT_MODES[number]

export const RECRUITMENT_OPTIONS = [
  { value: 'blind_door', name: '开门盲选', desc: '选手和队长分别暗选，互选成功后统一开门，剩余席位自由补位。' },
  { value: 'seat_challenge', name: '满员席位挑战', desc: '满员队公开一个挑战席。未入队选手可按上一公个人喜爱度排名发起挑战。' },
  { value: 'card_recruitment', name: '抽卡招募', desc: '队长从随机候选卡选一人邀约，选手自主回应，余位自由补齐。' }
] as const

export type RecruitmentAction =
  | { action: 'start'; seats: { teamId: string; playerId: string }[] }
  | { action: 'advance'; phase: 'collect' | 'offers' }
  | { action: 'captain-picks'; playerIds: string[] }
  | { action: 'draw' }
  | { action: 'nominate'; playerId: string }
  | { action: 'pick' | 'accept' | 'join'; teamId: string }
  | { action: 'finish'; autoFill: boolean }

interface Person {
  id: string
  name: string
}

export interface RecruitmentTeam {
  id: string
  name: string
  capacity: number
  captain: Person | null
  members: Person[]
  challengeSeat: Person | null
  challengeRank?: number
  seatCandidates: (Person & { rank: number })[]
}

export interface RecruitmentState {
  mode: RecruitmentMode
  phase: 'setup' | 'collect' | 'offers' | 'fill' | 'completed'
  released: boolean
  canAct: boolean
  rankReady: boolean
  myRank?: number
  myTeamId?: string
  captainTeamId?: string
  myPick: string
  myCaptainPicks: string[]
  myNomination: string
  offerTeams: string[]
  eligiblePlayers: Person[]
  canDrawCard: boolean
  myCard: Person[]
  unassignedCount: number
  nominationsSent?: number
  captainListsSent?: number
  playerChoicesSent?: number
  teams: RecruitmentTeam[]
  results: { teamId: string; player: Person; incumbent: Person | null }[]
}

export function isRecruitmentMode(mode: string): mode is RecruitmentMode {
  return (RECRUITMENT_MODES as readonly string[]).includes(mode)
}
