import type { TrainingAttribute, TrainingAttributeChoice, TrainingEffect } from '../types/training'

export const attributeLabels: Record<TrainingAttribute, string> = {
  vocal: '声乐', dance: '舞蹈', charm: '魅力'
}

export const attributeOptions = [
  { value: 'vocal', label: attributeLabels.vocal },
  { value: 'dance', label: attributeLabels.dance },
  { value: 'charm', label: attributeLabels.charm }
] as const

export const cardTypeOptions = [
  { value: 'mixed', label: '综合' },
  ...attributeOptions,
  { value: 'event', label: '事件' },
  { value: 'self_select', label: '自主特训' }
]

export const effectOptions = [
  { value: 'vocal', label: '声乐加减', target: '声乐', kind: 'points', initial: 3 },
  { value: 'dance', label: '舞蹈加减', target: '舞蹈', kind: 'points', initial: 3 },
  { value: 'charm', label: '魅力加减', target: '魅力', kind: 'points', initial: 3 },
  { value: 'teamAll', label: '三项等额加减', target: '三项各', kind: 'points', initial: 2 },
  { value: 'randomOne', label: '随机一项加减', target: '随机一项', kind: 'points', initial: 3 },
  { value: 'randomTwo', label: '随机两项加减', target: '随机两项各', kind: 'points', initial: 3 },
  { value: 'lowest', label: '最低属性加减', target: '最低项', kind: 'points', initial: 3 },
  { value: 'highest', label: '最高属性加减', target: '最高项', kind: 'points', initial: 3 },
  { value: 'balance', label: '最高／最低属性调整', target: '', kind: 'balance', initial: 3 },
  { value: 'lucky', label: '幸运加成', target: '幸运加成 · 随机一项', kind: 'points', initial: 5 },
  { value: 'multiply', label: '随机一项乘倍率', target: '随机一项', kind: 'factor', initial: 1.5 },
  { value: 'multiplyAll', label: '三项分别乘倍率', target: '三项各', kind: 'factor', initial: 1.5 },
  { value: 'roundUp', label: '随机一项向上取整', target: '随机一项向上取整', kind: 'round', initial: 10 },
  { value: 'roundDown', label: '随机一项向下取整', target: '随机一项向下取整', kind: 'round', initial: 10 },
  { value: 'swapDigits', label: '随机一项十位个位互换', target: '随机一项', kind: 'swap', initial: 1 },
  { value: 'swapDigitsAll', label: '三项十位个位互换', target: '三项', kind: 'swap', initial: 1 }
] as const

export function signed(value: number) {
  return value > 0 ? `+${value}` : String(value)
}

export function readAttributeChoice(effect?: TrainingEffect): TrainingAttributeChoice | null {
  if (effect?.attributeChoice) return effect.attributeChoice
  if (effect?.selfSelect) {
    return { mode: 'add', value: effect.selfSelect, attributes: attributeOptions.map(option => option.value) }
  }
  return null
}

export function describeAttributeChoice(choice: TrainingAttributeChoice) {
  const { mode, value } = choice
  if (mode === 'focus') return `选中项 +${value * 2}，其余两项各 −${value}`
  if (mode === 'multiply') return `选中项 ×${value}`
  return `选中项 ${signed(value)}`
}

export function describeTrainingEffect(effect?: TrainingEffect | null): string[] {
  if (!effect) return []
  const lines: string[] = []
  for (const { value: key, target, kind } of effectOptions) {
    const value = effect[key]
    if (!value || (kind === 'factor' && value === 1)) continue
    if (kind === 'round') lines.push(`${target}至 ${value} 的倍数`)
    else if (kind === 'factor') lines.push(`${target} ×${value}`)
    else if (kind === 'balance') {
      const points = Math.max(-10, Math.min(10, value))
      lines.push(`最低项 ${signed(points)}，最高项 ${signed(-points)}`)
    } else if (kind === 'swap') lines.push(`${target}十位与个位互换`)
    else lines.push(`${target} ${signed(value)}`)
  }
  const choice = readAttributeChoice(effect)
  if (choice) lines.push(`从${choice.attributes.map(key => attributeLabels[key]).join('、')}中选一项 · ${describeAttributeChoice(choice)}`)
  return lines
}
