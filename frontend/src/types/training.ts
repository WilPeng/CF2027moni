export interface TrainingCard {
  id: string
  name: string
  type: 'vocal' | 'dance' | 'charm' | 'mixed' | 'event' | 'self_select'
  description: string
  effect: TrainingEffect
  weight: number
  enabled: boolean
  icon?: string
}

export interface TrainingEffect {
  vocal?: number
  dance?: number
  charm?: number
  randomOne?: number
  randomTwo?: number
  highest?: number
  lowest?: number
  selfSelect?: number   // 自选属性 +/-N，由前端弹出选择
  multiply?: number     // 随机一项属性乘以该倍数（1.5=+50%, 2=翻倍, 0.5=减半），自动转换为加减值
  multiplyAll?: number  // 三项属性全部乘以该倍数，自动转换为加减值
  roundUp?: number      // 随机一项属性向上取整至该数的倍数（如 97→120, 倍率30）
  roundDown?: number    // 随机一项属性向下取整至该数的倍数（如 97→90, 倍率30）
  swapDigits?: number   // 随机一项属性的十位与个位互换（如 37→73）
  swapDigitsAll?: number // 三项属性的十位与个位全部互换
  lucky?: number
  balance?: number
  teamAll?: number
  attributeChoice?: TrainingAttributeChoice
}

export type TrainingAttribute = 'vocal' | 'dance' | 'charm'

export interface TrainingAttributeChoice {
  mode: 'add' | 'multiply' | 'focus'
  value: number
  attributes: TrainingAttribute[]
}

export interface TrainingPoolSlot {
  index: number
  drawn: boolean
  mine: boolean
  drawnByName: string
  recordId: string | null
  delta: TrainingEffect | null
  pendingChoice: TrainingAttributeChoice | null
  card: Pick<TrainingCard, 'id' | 'name' | 'type' | 'effect'> | null
}

export const MAX_TRAINING_DISPLAY_CARDS = 50

export interface TrainingCardDisplay {
  mode: 'fixed' | 'player'
  cardCount: number
}

export interface TrainingPool {
  roundId: string
  totalCards: number
  perPersonDrawCount: number
  myDrawnCount: number
  totalFiltered: number
  display: TrainingCardDisplay
  cards: TrainingPoolSlot[]
}

export interface TrainingPoolDrawResult {
  recordId: string
  cardIndex: number
  card: NonNullable<TrainingPoolSlot['card']>
  pendingChoice: TrainingAttributeChoice | null
  attrDelta: TrainingEffect
  attributesAfter: Record<TrainingAttribute, number>
  remainingDraws: number
  drawsTotal: number
}

export type TrainingCardDraft = Pick<TrainingCard, 'name' | 'type' | 'description' | 'effect' | 'weight' | 'enabled'>

export interface TrainingConfig {
  drawsPerPlayer: number
  currentRound: number
  totalRounds: number
}

// 训练统计（根据新接口文档）
export interface TrainingStats {
  totalPlayers: number
  activePlayers: number
  playersInTeams: number
  playersNotInTeams: number
  totalTrainingCount: number
  averageTrainingCount: number
  completedTrainingPlayers: number
  completionRate: number
  trainingDistribution: Record<string, number>
  topImprovers: {
    userId: string
    name: string
    improvement: number
  }[]
}

export interface TrainingRecord {
  id: string
  userId: string
  userName?: string
  cardId: string
  cardName: string
  cardType: TrainingCard['type']
  cardIndex?: number | null
  pendingSelfSelect?: number | null
  pendingChoice?: TrainingAttributeChoice | null
  effect: TrainingEffect
  attributesAfter?: {
    vocal: number
    dance: number
    charm: number
  }
  round?: number
  settledAt?: string
  createdAt: string
}

export interface TrainingDrawResult {
  record: TrainingRecord
  user: {
    id: string
    name: string
    attributes: {
      vocal: number
      dance: number
      charm: number
    }
    trainingCount: number
    remainingDraws: number
  }
}

export interface AutoCompleteResult {
  processedCount: number
  totalDraws: number
  skippedCount?: number
  results: {
    playerId: string
    playerName: string
    drawsCount: number
    draws: {
      cardName: string
      effect: TrainingEffect
      pendingChoice?: TrainingAttributeChoice | null
    }[]
    finalAttributes: {
      vocal: number
      dance: number
      charm: number
    }
  }[]
}

export interface TrainingRecordQuery {
  round?: number
  userId?: string
  cardId?: string
  cardType?: string
  startDate?: string
  endDate?: string
  page?: number
  pageSize?: number
}

export interface TrainingRecordListResponse {
  list: TrainingRecord[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

export interface PresetCard {
  name: string
  type: TrainingCard['type']
  description: string
  effect: TrainingEffect
  weight: number
}
