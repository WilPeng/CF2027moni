import type { User } from './user'

export const initialAttributeFields = [
  { key: 'vocal', label: '声乐' },
  { key: 'dance', label: '舞蹈' },
  { key: 'charm', label: '魅力' }
] as const

type AttributeValues = User['attributes']
type AttributeMode = 'random' | 'fixed'
export type AttributeRanges = Record<keyof AttributeValues, { min: number; max: number }>

export interface InitialAttributeConfig {
  enabled: boolean
  mode: AttributeMode
  ranges: AttributeRanges
  rerolls: number
  version: string | null
}

export interface InitialAttributeCandidate {
  id: string
  name: string
  drawing: boolean
  attributes?: AttributeValues | null
}

export interface InitialAttributeRedrawCandidate extends InitialAttributeCandidate {
  attributes: AttributeValues | null
  claimedAt: string | null
  /** 当前是否已被管理员选中补抽 */
  selected: boolean
}

export type InitialAttributeProgress = { id: string; name: string } & (
  | { status: 'unstarted' | 'pending-redraw' }
  | { status: 'drawing' | 'redrawing'; used: number; required: number }
  | { status: 'locked'; source: 'player' | 'admin' | 'system' }
)

export interface InitialAttributeSettings {
  config: InitialAttributeConfig
  editable: boolean
  assignable: boolean
  assignmentCandidates: InitialAttributeCandidate[]
  total: number
  claimed: number
  drawing: number
  openingScoresDrawn?: number
  playerProgress: InitialAttributeProgress[]
  /** 当前已选中补抽的人数 */
  redraw: number
  /** 可补抽名单（管理员代抽或系统自动锁定的选手） */
  redrawCandidates: InitialAttributeRedrawCandidate[]
  locked: boolean
  reopened: boolean
}

export interface InitialAttributeClaim {
  attributes: AttributeValues
  claimedAt: string
  automatic?: boolean
  assignedByAdmin?: boolean
}

export interface InitialAttributeDraw {
  id: string
  attributes: AttributeValues
  required: number
  used: number
}

export interface InitialAttributeStatus extends InitialAttributeResult {
  open: boolean
  mode: AttributeMode
  ranges: AttributeRanges
  rerolls: number
  version: string | null
  /** 管理员已重新开放补抽，可覆盖当前自动锁定的属性 */
  redraw?: boolean
}

export interface InitialAttributeResult {
  claim: InitialAttributeClaim | null
  draw: InitialAttributeDraw | null
  attributes: AttributeValues | null
  openingStageScore?: number | null
}
