<template>
  <div class="balloon-game">
    <div class="balloon-score" role="status">
      <template v-if="weighted">得分 <strong>{{ score }}</strong> 分 · 扎破 {{ popped.length }} 个</template>
      <template v-else>已扎破 <strong>{{ popped.length }}</strong> 个</template>
    </div>
    <ul v-if="weighted" class="balloon-legend" aria-label="气球分值">
      <li v-for="entry in BALLOON_COLORS" :key="entry.name">
        <span class="color-dot" :style="{ backgroundColor: entry.color }" aria-hidden="true"></span>{{ entry.name }} {{ entry.points }} 分
      </li>
    </ul>
    <svg class="balloon-board" :viewBox="`0 0 ${field.width} ${field.height}`" aria-hidden="true">
      <path class="sweep-arc" d="M 153 280 A 63 63 0 0 1 247 280" />
      <circle class="launcher-ring" :cx="field.x" :cy="field.y" r="17" />
      <circle class="launcher-center" :cx="field.x" :cy="field.y" r="7" />
      <g v-for="(balloon, index) in balloons" :key="index" :transform="`translate(${balloon.x} ${balloon.y})`"
        :style="{ color: balloon.color }">
        <template v-if="!popped.includes(index)">
          <path class="balloon-string" d="M 0 12 Q -2.5 15 0 18 T 0 23" />
          <path class="balloon-body" d="M 0 9 L 2.5 14 H -2.5 Z" />
          <ellipse class="balloon-body" :rx="radius.x" :ry="radius.y" />
          <ellipse class="balloon-shine" cx="-3.5" cy="-4.5" rx="2.2" ry="3.7" transform="rotate(25 -3.5 -4.5)" />
          <text v-if="weighted" class="balloon-points" text-anchor="middle" y="4">{{ balloon.points }}</text>
        </template>
        <g v-else class="burst">
          <path d="M -13 0 H -7 M 7 0 H 13 M 0 -13 V -7 M 0 7 V 13 M -9 -9 L -5 -5 M 5 5 L 9 9 M -9 9 L -5 5 M 5 -5 L 9 -9" />
        </g>
      </g>
      <g :transform="`translate(${tip.x} ${tip.y}) rotate(${angle})`">
        <path v-if="phase === 'aiming'" class="aim-line" d="M 0 -8 V -44" />
        <path class="pointer" d="M 0 0 L 6 13 L 2 11 V 30 L 0 34 L -2 30 V 11 L -6 13 Z" />
      </g>
    </svg>
    <p class="balloon-rule">等指针对准气球，点击停止并投掷。每局投一次，{{ weighted ? '扎破的气球分数相加。' : '扎破越多，成绩越高。' }}</p>
    <t-button theme="primary" size="large" :loading="phase === 'starting'"
      :disabled="phase === 'flying' || phase === 'done'" @click="phase === 'aiming' ? throwPointer() : start()">
      {{ buttonText }}
    </t-button>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { BALLOON_COLORS, BALLOON_FIELD as field, BALLOON_POINTER_LENGTH, BALLOON_RADIUS as radius,
  BALLOON_SWEEP_LIMIT, balloonShotDirection, createBalloons, getBalloonHits, getBalloonScore } from '../../utils/balloonPop'

const props = defineProps<{ authorizeStart: () => Promise<boolean>; weighted?: boolean }>()
const emit = defineEmits<{ finish: [value: number] }>()
const balloons = createBalloons()
const phase = ref<'idle' | 'starting' | 'aiming' | 'flying' | 'done'>('idle')
const angle = ref(0)
const distance = ref(BALLOON_POINTER_LENGTH)
const popped = ref<number[]>([])
const score = computed(() => getBalloonScore(balloons, popped.value))
const buttonText = computed(() => {
  if (phase.value === 'aiming') return '停止并投掷'
  if (phase.value === 'flying' || phase.value === 'done') return '投掷中…'
  return '开始挑战'
})
const tip = computed(() => {
  const direction = balloonShotDirection(angle.value)
  return { x: field.x + direction.x * distance.value, y: field.y + direction.y * distance.value }
})

const sweepMs = 1350
const flightMs = 680
const flightDistance = 400
let frame = 0
let aimStartedAt = 0
let disposed = false

onBeforeUnmount(() => {
  disposed = true
  cancelAnimationFrame(frame)
})

async function start() {
  if (phase.value !== 'idle') return
  phase.value = 'starting'
  const authorized = await props.authorizeStart()
  if (disposed) return
  if (!authorized) {
    phase.value = 'idle'
    return
  }
  phase.value = 'aiming'
  angle.value = -BALLOON_SWEEP_LIMIT
  aimStartedAt = performance.now()
  frame = requestAnimationFrame(rotatePointer)
}

function rotatePointer(now: number) {
  const cycle = ((now - aimStartedAt) / sweepMs) % 2
  angle.value = (1 - 2 * Math.abs(1 - cycle)) * BALLOON_SWEEP_LIMIT
  frame = requestAnimationFrame(rotatePointer)
}

function throwPointer() {
  if (phase.value !== 'aiming') return
  cancelAnimationFrame(frame)
  phase.value = 'flying'
  const hits = getBalloonHits(angle.value, balloons)
  const launchedAt = performance.now()
  let nextHit = 0

  function fly(now: number) {
    const elapsed = now - launchedAt
    const progress = Math.min(1, elapsed / flightMs)
    distance.value = BALLOON_POINTER_LENGTH + progress * flightDistance
    while (nextHit < hits.length && hits[nextHit].distance <= distance.value) {
      popped.value.push(hits[nextHit].index)
      nextHit++
    }
    if (elapsed < flightMs + 160) {
      frame = requestAnimationFrame(fly)
      return
    }
    phase.value = 'done'
    emit('finish', props.weighted ? score.value : popped.value.length)
  }

  frame = requestAnimationFrame(fly)
}
</script>

<style scoped>
.balloon-game { width: min(100%, 400px); margin-inline: auto; text-align: center; }
.balloon-score { margin-block: 0 8px; font-size: 15px; }
.balloon-score strong { font-size: 20px; font-variant-numeric: tabular-nums; }
.balloon-legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 12px; margin: 0 0 8px; padding: 0; list-style: none; font-size: 13px; }
.balloon-legend li { display: flex; align-items: center; gap: 4px; }
.color-dot { width: .75em; height: .75em; flex: none; border: 1px solid #495a73; border-radius: 50%; }
.balloon-board {
  display: block;
  width: 100%;
  border: 1px solid #3c5378;
  border-radius: 14px;
  background:
    radial-gradient(ellipse at 50% 95%, #243e68, transparent 62%),
    radial-gradient(circle, #9fb6da5c 1px, transparent 1.5px) 2px 6px / 23px 23px,
    #101d37;
}
.sweep-arc, .launcher-ring, .aim-line { fill: none; stroke: #8cb4f5; }
.sweep-arc { stroke-dasharray: 2 5; opacity: .7; }
.launcher-ring { stroke-width: 1.5; }
.launcher-center { fill: #8cb4f5; }
.aim-line { stroke: #fbf7da; stroke-dasharray: 2 5; stroke-width: 1.5; }
.pointer { fill: #fff1ae; stroke: #4a361c; stroke-width: 1; }
.balloon-body { fill: currentColor; }
.balloon-string { fill: none; stroke: currentColor; opacity: .6; }
.balloon-shine { fill: #fff; opacity: .65; }
.balloon-points { fill: #18243a; font-size: 12px; font-weight: 700; }
.burst { fill: none; stroke: currentColor; stroke-width: 2.5; stroke-linecap: round; animation: balloon-burst .32s ease-out both; }
.balloon-rule { margin: 10px 0 14px; color: var(--text-secondary); font-size: 14px; }

@keyframes balloon-burst {
  from { opacity: 1; transform: scale(.65); }
  to { opacity: 0; transform: scale(1.35); }
}

@media (prefers-reduced-motion: reduce) {
  .burst { animation: none; }
}
</style>
