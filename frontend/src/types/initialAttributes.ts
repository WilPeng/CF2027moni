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

export interface InitialAttributeSettings {
  config: InitialAttributeConfig
  editable: boolean
  total: number
  claimed: number
  drawing: number
  /** 可补抽人数（赛前被系统自动锁定的选手） */
  redraw: number
  locked: boolean
  reopened: boolean
}

export interface InitialAttributeClaim {
  attributes: AttributeValues
  claimedAt: string
  automatic?: boolean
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
}
