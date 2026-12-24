<template>
  <div class="balloon-game">
    <div class="balloon-score" role="status">已扎破 <strong>{{ popped.length }}</strong> 个</div>
    <svg class="balloon-board" :viewBox="`0 0 ${field.width} ${field.height}`" aria-hidden="true">
      <path class="sweep-arc" d="M 153 280 A 63 63 0 0 1 247 280" />
      <circle class="launcher-ring" :cx="field.x" :cy="field.y" r="17" />
      <circle class="launcher-center" :cx="field.x" :cy="field.y" r="7" />
      <g v-for="(balloon, index) in balloons" :key="index" :transform="`translate(${balloon.x} ${balloon.y})`"
        :class="['target', `target-${balloon.lane}`]">
        <template v-if="!popped.includes(index)">
          <path class="balloon-string" d="M 0 18 Q -4 23 0 29 T 0 38" />
          <path class="balloon-body" d="M 0 14 L 4 21 H -4 Z" />
          <ellipse class="balloon-body" :rx="radius.x" :ry="radius.y" />
          <ellipse class="balloon-shine" cx="-5.5" cy="-7" rx="3.5" ry="6" transform="rotate(25 -5.5 -7)" />
        </template>
        <g v-else class="burst">
          <path d="M -19 0 H -11 M 11 0 H 19 M 0 -19 V -11 M 0 11 V 19 M -13 -13 L -8 -8 M 8 8 L 13 13 M -13 13 L -8 8 M 8 -8 L 13 -13" />
        </g>
      </g>
      <g :transform="`translate(${tip.x} ${tip.y}) rotate(${angle})`">
        <path v-if="phase === 'aiming'" class="aim-line" d="M 0 -8 V -44" />
        <path class="pointer" d="M 0 0 L 6 13 L 2 11 V 30 L 0 34 L -2 30 V 11 L -6 13 Z" />
      </g>
    </svg>
    <p class="balloon-rule">等指针对准气球，点击停止并投掷。每局投一次，扎破越多，成绩越高。</p>
    <t-button theme="primary" size="large" :loading="phase === 'starting'"
      :disabled="phase === 'flying' || phase === 'done'" @click="phase === 'aiming' ? throwPointer() : start()">
      {{ buttonText }}
    </t-button>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { BALLOON_FIELD as field, BALLOON_POINTER_LENGTH, BALLOON_RADIUS as radius, BALLOON_SWEEP_LIMIT, balloons,
  balloonShotDirection, getBalloonHits } from '../../utils/balloonPop'

const props = defineProps<{ authorizeStart: () => Promise<boolean> }>()
const emit = defineEmits<{ finish: [count: number] }>()
const phase = ref<'idle' | 'starting' | 'aiming' | 'flying' | 'done'>('idle')
const angle = ref(0)
const distance = ref(BALLOON_POINTER_LENGTH)
const popped = ref<number[]>([])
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
  const hits = getBalloonHits(angle.value)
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
    emit('finish', popped.value.length)
  }

  frame = requestAnimationFrame(fly)
}
</script>

<style scoped>
.balloon-game { width: min(100%, 400px); margin-inline: auto; text-align: center; }
.balloon-score { margin-block: 0 8px; font-size: 15px; }
.balloon-score strong { font-size: 20px; font-variant-numeric: tabular-nums; }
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
.target-0 { color: #ff829c; }
.target-1 { color: #70e4d6; }
.target-2 { color: #ffce72; }
.balloon-body { fill: currentColor; }
.balloon-string { fill: none; stroke: currentColor; opacity: .6; }
.balloon-shine { fill: #fff; opacity: .65; }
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
