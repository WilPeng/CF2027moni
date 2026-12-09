<template>
  <div class="score-display">
    <VoteRevealDigits v-if="useReels" :key="digits" :digits="digits" :votes="shownValue" :reveal="reelFlags" :reveal-starts="reelStarts"
      @digit-settled="digit => $emit('digit-settled', digit)" />
    <strong v-else-if="value != null && !wholePending" class="full-value" aria-live="polite">{{ value }}<small>{{ unit }}</small></strong>
    <span v-else class="no-score" :class="{ 'whole-pending': wholePending }">{{ wholePending ? '正在揭晓' : '待揭晓' }}</span>
    <div v-if="canReveal && !visibility?.complete" class="digit-actions" aria-label="选择公开的位数">
      <t-button v-for="position in availablePositions" :key="position" size="small" variant="text"
        :disabled="busy || visibility?.digits.includes(position)" :aria-label="'揭晓' + positionNames[position]"
        @click="$emit('reveal', position)">{{ positionNames[position] }}</t-button>
      <t-button size="small" variant="outline" :disabled="busy" @click="$emit('reveal', 'all')">整项揭晓</t-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRevealRefresh } from '../../composables/useRevealRefresh'
import { revealReelDuration, revealDigitNames } from '../../utils/voteRevealTiming'
import type { RevealDigit, RevealPosition, ScoreVisibility } from '../../types/showFormat'
import VoteRevealDigits from './VoteRevealDigits.vue'

const props = withDefaults(defineProps<{
  value?: number | null
  visibility?: ScoreVisibility
  digits?: number
  unit?: string
  canReveal?: boolean
  fullOnly?: boolean
  busy?: boolean
}>(), { digits: 3, unit: '' })
const emit = defineEmits<{ reveal: [digit: RevealPosition]; 'digit-settled': [digit: string] }>()

const positions: RevealDigit[] = [4, 3, 2, 1, 0]
const positionNames: Record<RevealDigit, string> = { 0: '个位', 1: '十位', 2: '百位', 3: '千位', 4: '万位' }
const availablePositions = computed(() => props.fullOnly ? [] : positions.filter(position => position < props.digits))
const useReels = computed(() => !props.fullOnly && Boolean(props.visibility || props.value != null))
const shownValue = computed(() => props.value ?? Number((props.visibility?.display ?? '').replace(/[^0-9]/g, '0')))
const reelFlags = computed(() => Object.fromEntries(positions.map(position => [
  revealDigitNames[position], props.visibility?.complete || props.visibility?.digits.includes(position) || (!props.visibility && props.value != null)
])))
const reelStarts = computed(() => Object.fromEntries(positions.map(position => [revealDigitNames[position], props.visibility?.startsAt?.[position]])))
const wholeRevealAt = computed(() => {
  const starts = Object.values(props.visibility?.startsAt ?? {})
  return props.fullOnly && props.visibility?.complete && starts.length ? Math.max(...starts) + revealReelDuration : null
})
const wholeSettledAt = ref(0)
const wholePending = computed(() => wholeRevealAt.value !== null && Math.max(Date.now(), wholeSettledAt.value) < wholeRevealAt.value)
useRevealRefresh(() => wholeRevealAt.value, () => {
  wholeSettledAt.value = Date.now()
  emit('digit-settled', 'all')
})
</script>

<style scoped>
.score-display { display: grid; align-content: start; justify-items: start; gap: 5px; }
.full-value { color: #ffda84; background: #17243b; border-radius: 8px; padding: .45em .65em; font-size: 1.35rem; font-variant-numeric: tabular-nums; white-space: nowrap; animation: show-digit-in 630ms ease-out both; }
.full-value small { margin-left: .25rem; font-size: .75rem; font-weight: normal; }
.digit-actions { display: flex; gap: 2px; flex-wrap: wrap; }
.no-score { color: var(--td-text-color-secondary); }
.whole-pending { padding: .6em .8em; border-radius: 8px; color: #ffda84; background: #17243b; animation: whole-pulse 980ms ease-in-out infinite alternate; white-space: nowrap; }
@keyframes show-digit-in {
  from { transform: translateY(6px) scale(.92); opacity: .35; box-shadow: 0 0 15px #f4ba66; }
  to { transform: translateY(0); opacity: 1; }
}
@keyframes whole-pulse { to { box-shadow: 0 0 0 3px #ffd68255; } }
@media (prefers-reduced-motion: reduce) { .full-value, .whole-pending { animation: none; } }
</style>
