<template>
  <div class="timed-game">
    <t-button v-if="!attempt" theme="primary" :loading="busy" @click="start">开始正式挑战</t-button>
    <p v-else-if="result !== null" role="status">成绩已提交 · {{ formatDraftValue(result, game) }}</p>
    <template v-else-if="pendingMoves">
      <p v-if="busy" role="status">正在提交成绩…</p>
      <t-button v-else theme="primary" @click="submit">重试提交</t-button>
    </template>
    <template v-else>
      <div class="game-progress">
        <strong>{{ game === 'number_grid' ? `请点 ${picks.length + 1}` : `第 ${round + 1} / ${attempt.boards.length} 关` }}</strong>
        <span>剩余 <strong class="game-clock">{{ (remainingMs / 1000).toFixed(1) }}</strong> 秒</span>
      </div>
      <p v-if="game === 'pattern_echo'" class="game-instruction" role="status">
        {{ feedback }}{{ previewing ? '记住编号顺序。' : `请点第 ${picks.length + 1} 格。` }}
      </p>
      <p v-else class="game-instruction" role="status">{{ feedback }}</p>
      <div class="game-grid" :style="{ '--columns': columns }" :aria-label="draftGames[game].name + '棋盘'">
        <button v-for="(cell, index) in cells" :key="index" type="button" class="game-cell"
          :class="{ 'cell-picked': picks.includes(index), 'cell-preview': previewing && cell > 0 }"
          :disabled="previewing" :aria-label="cellLabel(cell, index)" @click="choose(index)">
          {{ game === 'odd_tile' ? symbols[cell] : cell || '' }}
        </button>
      </div>
    </template>
    <p v-if="failure" role="alert">{{ failure }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { createDraftAttemptId, draftGames, formatDraftValue, saveDraftMoves, startDraftGame } from '../../services/songBallotService'
import type { BallotKind, TimedDraftAttempt, TimedDraftGame } from '../../services/songBallotService'

const props = defineProps<{
  game: TimedDraftGame; roundId: string; sessionId: string; kind?: BallotKind; resume?: TimedDraftAttempt
}>()
const emit = defineEmits<{ refresh: [] }>()
const symbols = ['▲', '▼', '◆', '◈', '●', '◉', '＋', '×', '□', '▣']
const symbolNames = ['上三角', '下三角', '实心菱形', '双层菱形', '实心圆', '双层圆', '加号', '乘号', '空心方块', '带点方块']
const attempt = ref<TimedDraftAttempt>()
const remainingMs = ref(0)
const busy = ref(false)
const failure = ref('')
const feedback = ref('')
const result = ref<number | null>(null)
const pendingMoves = ref<number[]>()
const picks = ref<number[]>([])
const completed = ref<number[]>([])
const round = ref(0)
const previewing = ref(false)
const board = computed(() => attempt.value?.boards[round.value] ?? [])
const columns = computed(() => props.game === 'number_grid' ? 5 : props.game === 'odd_tile' ? 4 : 3)
const cells = computed(() => props.game === 'pattern_echo'
  ? Array.from({ length: 9 }, (_, index) => previewing.value ? board.value.indexOf(index) + 1 : 0)
  : board.value)

let requestedAttemptId: string | undefined
let endsAt = 0
let clock: number | undefined
let previewTimer: number | undefined
let disposed = false
onScopeDispose(() => {
  disposed = true
  stopTimers()
})

function stopTimers() {
  window.clearInterval(clock)
  window.clearTimeout(previewTimer)
}

function initialize(saved: TimedDraftAttempt) {
  if (disposed || attempt.value) return
  attempt.value = saved
  failure.value = ''
  remainingMs.value = saved.remainingMs
  endsAt = performance.now() + saved.remainingMs
  if (props.game === 'pattern_echo') showPattern()
  clock = window.setInterval(updateClock, 50)
}

watch(() => props.resume, saved => {
  if (saved) initialize(saved)
}, { immediate: true })

async function start() {
  if (busy.value || attempt.value) return
  busy.value = true
  failure.value = ''
  requestedAttemptId ??= createDraftAttemptId()
  try {
    const { ballot } = await startDraftGame(props.roundId, props.sessionId, requestedAttemptId, props.kind)
    const draft = ballot?.draft
    const challenge = draft?.challenges ? draft.challenges.find(item => item.kind === props.kind) : draft
    if (!challenge?.timedAttempt) throw new Error('暂时无法载入本次挑战')
    initialize(challenge.timedAttempt)
  } catch (error) {
    if (!attempt.value) failure.value = error instanceof Error ? error.message : '开始挑战失败'
  } finally {
    busy.value = false
    emit('refresh')
  }
}

function updateClock() {
  remainingMs.value = Math.max(0, endsAt - performance.now())
  if (!remainingMs.value) finish([])
}

function showPattern() {
  previewing.value = true
  previewTimer = window.setTimeout(() => {
    previewing.value = false
  }, 1800)
}

function cellLabel(cell: number, index: number) {
  if (props.game === 'number_grid') return picks.value.includes(index) ? `${cell}，已点亮` : String(cell)
  if (props.game === 'odd_tile') return symbolNames[cell]
  return `第 ${index + 1} 格${cell ? `，顺序 ${cell}` : ''}`
}

function choose(index: number) {
  if (!attempt.value || pendingMoves.value || previewing.value) return
  updateClock()
  if (pendingMoves.value) return
  feedback.value = ''
  const { game } = props
  if (game === 'number_grid') {
    if (board.value[index] !== picks.value.length + 1) {
      picks.value = []
      feedback.value = '点错了，请从 1 重新开始。'
      return
    }
    picks.value.push(index)
    if (picks.value.length === board.value.length) finish(picks.value)
    return
  }
  if (game === 'odd_tile') {
    if ((board.value[index] ?? 0) % 2 === 1) nextRound([index])
    else feedback.value = '再找找不同的图案。'
    return
  }
  if (board.value[picks.value.length] !== index) {
    picks.value = []
    feedback.value = '顺序有误，本关重试。'
    showPattern()
    return
  }
  picks.value.push(index)
  if (picks.value.length === board.value.length) nextRound(picks.value)
}

function nextRound(moves: number[]) {
  completed.value.push(...moves)
  if (round.value + 1 === attempt.value?.boards.length) {
    finish(completed.value)
    return
  }
  round.value++
  picks.value = []
  if (props.game === 'pattern_echo') showPattern()
}

function finish(moves: number[]) {
  stopTimers()
  pendingMoves.value = moves
  void submit()
}

async function submit() {
  if (!attempt.value || !pendingMoves.value || busy.value) return
  busy.value = true
  failure.value = ''
  try {
    const { ballot } = await saveDraftMoves(props.roundId, props.sessionId, attempt.value.id, pendingMoves.value, props.kind)
    const draft = ballot?.draft
    const challenge = draft?.challenges ? draft.challenges.find(item => item.kind === props.kind) : draft
    const value = challenge?.ownAttempt?.value
    if (value == null) throw new Error('暂时无法确认本次成绩')
    result.value = value
  } catch (error) {
    failure.value = error instanceof Error ? error.message : '提交成绩失败'
  } finally {
    busy.value = false
    emit('refresh')
  }
}
</script>

<style scoped>
.timed-game { width: min(100%, 24rem); margin-block: .7rem; }
.game-progress { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .35rem .7rem; }
.game-clock { font-variant-numeric: tabular-nums; }
.game-instruction { min-height: 1.5em; margin: .35rem 0; color: var(--ink-muted); }
.game-grid { display: grid; grid-template-columns: repeat(var(--columns), minmax(0, 1fr)); gap: .35rem; }
.game-cell {
  display: grid;
  place-items: center;
  min-width: 0;
  min-height: 2.65rem;
  aspect-ratio: 1;
  border: 1px solid var(--line);
  border-radius: .55rem;
  background: var(--td-bg-color-container);
  color: inherit;
  font: inherit;
  font-size: clamp(1.05rem, 3.5vw, 1.5rem);
  font-weight: 700;
  cursor: pointer;
  touch-action: manipulation;
}
.game-cell:focus-visible { outline: 2px solid var(--draft-accent); outline-offset: 1px; }
.game-cell:disabled { cursor: default; }
.cell-picked, .cell-preview { border-color: var(--draft-accent); background: var(--draft-accent); color: #fff; }
</style>
