<template>
  <div class="vote-reveal-digits" :class="{ 'wide-reel': length > 3, 'all-settled': slots.every(slot => slot.phase === 'settled') }"
    aria-live="polite" :aria-label="slots.map((slot, index) => slot.phase === 'settled' ? targetDigit(index) : '待揭晓').join(' ')">
    <div
      v-for="(slot, i) in slots"
      :key="i"
      class="digit-slot"
      :class="{ rolling: slot.phase !== 'settled', stopping: slot.phase === 'stopping', settled: slot.flash }"
      aria-hidden="true"
    >
      <div v-show="motionAllowed && slot.phase !== 'settled'" :ref="el => { strips[i] = el as HTMLElement | null }"
        class="digit-reel" aria-hidden="true">
        <span v-for="(digit, step) in strip" :key="step" class="digit-num">{{ digit }}</span>
      </div>
      <span v-if="slot.phase === 'settled'" class="digit-num" :class="{ 'wide-digit': targetDigit(i) >= 10 }">
        {{ targetDigit(i) }}
      </span>
      <span v-else-if="!motionAllowed" class="digit-num" aria-label="未揭晓">·</span>
      <span class="digit-gloss" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import {
  revealDigitNames, revealReelDuration, voteReelCycle, voteReelCycleDuration, voteReelLanding, voteReelPhase
} from '../../utils/voteRevealTiming'

const props = defineProps<{
  votes: number
  reveal?: Record<string, boolean>
  digits?: number
  revealStarts?: Record<string, number | undefined>
}>()
const emit = defineEmits<{ 'digit-settled': [digit: string] }>()

const length = props.digits ?? 3
const positions = revealDigitNames.slice(0, length).reverse()
const strip = [...voteReelCycle, ...voteReelCycle, ...voteReelCycle, voteReelCycle[0]]
type Phase = 'idle' | 'rolling' | 'stopping' | 'settled'
const slots = ref(Array.from({ length }, (): { phase: Phase; flash: boolean } => ({ phase: 'idle', flash: false })))
const motionAllowed = ref(true)
const strips: Array<HTMLElement | null> = []
const animations: Array<Animation | undefined> = []
const timers: Array<number | undefined> = []

function targetDigit(index: number): number {
  const scale = 10 ** (length - index - 1)
  const value = Math.floor(Math.max(0, props.votes || 0) / scale)
  return index === 0 ? value : value % 10
}

function clearMotion(index: number) {
  window.clearTimeout(timers[index])
  timers[index] = undefined
  animations[index]?.cancel()
  animations[index] = undefined
}

function stripPosition(step: number) {
  return { transform: `translateY(${-step * 100 / strip.length}%)` }
}

function roll(index: number) {
  clearMotion(index)
  slots.value[index] = { phase: 'rolling', flash: false }
  if (!motionAllowed.value) return
  const animation = strips[index]?.animate([stripPosition(0), stripPosition(voteReelCycle.length)], {
    duration: voteReelCycleDuration, iterations: Infinity
  })
  if (!animation) return
  animation.currentTime = voteReelPhase(Date.now(), index) * voteReelCycleDuration / voteReelCycle.length
  animations[index] = animation
}

function settle(index: number, notify: boolean) {
  clearMotion(index)
  slots.value[index] = { phase: 'settled', flash: notify && motionAllowed.value }
  if (notify) emit('digit-settled', positions[index])
}

function decelerate(index: number, start: number) {
  clearMotion(index)
  const elapsed = Math.max(0, Date.now() - start)
  if (elapsed >= revealReelDuration) {
    settle(index, true)
    return
  }
  if (motionAllowed.value) {
    const from = voteReelPhase(start, index)
    const { to, easing } = voteReelLanding(from, targetDigit(index))
    const animation = strips[index]?.animate([stripPosition(from), stripPosition(to)], {
      duration: revealReelDuration, easing, fill: 'both'
    })
    if (animation) {
      animation.currentTime = elapsed
      animations[index] = animation
    }
  }
  timers[index] = window.setTimeout(() => settle(index, true), revealReelDuration - elapsed)
}

function syncReels() {
  slots.value.forEach(({ phase }, index) => {
    const position = positions[index]
    if (!props.reveal?.[position]) {
      if (phase !== 'rolling') roll(index)
      return
    }
    if (phase === 'settled' || phase === 'stopping') return
    const now = Date.now()
    const start = props.revealStarts?.[position]
    if (phase === 'idle' && (start === undefined || start + revealReelDuration <= now)) {
      settle(index, false)
      return
    }
    if (phase === 'idle') roll(index)
    slots.value[index].phase = 'stopping'
    if (start !== undefined && start > now) timers[index] = window.setTimeout(() => decelerate(index, start), start - now)
    else decelerate(index, start ?? now)
  })
}

onMounted(() => {
  motionAllowed.value = !!strips[0]?.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  syncReels()
})

watch(() => [props.reveal, props.revealStarts], syncReels, { deep: true })
onBeforeUnmount(() => slots.value.forEach((_, index) => clearMotion(index)))
</script>

<style scoped>
.vote-reveal-digits {
  display: inline-flex;
  gap: 6px;
  padding: 6px;
  border-radius: 12px;
  background: radial-gradient(circle at 50% 0%, rgba(255, 215, 0, 0.12), rgba(0, 0, 0, 0) 70%);
}
.digit-slot {
  --digit-height: 56px;
  position: relative;
  width: 42px;
  height: calc(var(--digit-height) + 2px);
  box-sizing: border-box;
  border-radius: 10px;
  overflow: hidden;
  background: linear-gradient(180deg, #232b47 0%, #10162a 55%, #05070f 100%);
  border: 1px solid rgba(255, 215, 0, 0.28);
  box-shadow:
    inset 0 2px 6px rgba(0, 0, 0, 0.7),
    inset 0 -2px 6px rgba(0, 0, 0, 0.5),
    0 2px 10px rgba(0, 0, 0, 0.35);
}
.wide-reel { gap: 4px; }
.wide-reel .digit-slot { width: 32px; }
.wide-reel .digit-num { font-size: 27px; }
.digit-slot.stopping { border-color: #ffd682; }
.digit-slot.stopping::before {
  content: '';
  position: absolute;
  z-index: 1;
  inset: auto 0 0;
  height: 3px;
  background: #ffda84;
  transform-origin: left;
  animation: reel-lock-progress 2240ms linear both;
}
.all-settled { background: radial-gradient(ellipse at 50% 0%, #ffc7663d, transparent 80%); }
.digit-reel {
  position: absolute;
  inset: 0 0 auto;
}
.digit-num {
  display: grid;
  place-items: center;
  height: var(--digit-height);
  font-size: 34px;
  font-weight: 900;
  line-height: 1;
  color: #ffe066;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 0 10px rgba(255, 215, 0, 0.55), 0 1px 0 rgba(0, 0, 0, 0.6);
}
.digit-num.wide-digit { font-size: 24px; }
.digit-gloss {
  position: absolute;
  left: 0; right: 0; top: 0;
  height: 42%;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.18), rgba(255, 255, 255, 0));
  pointer-events: none;
}
/* 锁定：金色闪光 + 回弹 */
.digit-slot.settled {
  animation: lockPop 0.5s cubic-bezier(0.2, 1.6, 0.4, 1);
}
.digit-slot.settled::after {
  content: '';
  position: absolute;
  inset: 0;
  background: radial-gradient(circle, rgba(255, 215, 0, 0.65), rgba(255, 215, 0, 0) 70%);
  animation: lockFlash 0.8s ease-out forwards;
  pointer-events: none;
}
.digit-slot.settled > .digit-num { animation: lockDigit 0.8s ease-out; }
@keyframes lockDigit {
  0% { color: #fff; text-shadow: 0 0 16px rgba(255, 215, 0, 0.95); }
}
@keyframes lockPop {
  0% { transform: scale(1.25); }
  60% { transform: scale(0.94); }
  100% { transform: scale(1); }
}
@keyframes lockFlash {
  0% { opacity: 1; }
  100% { opacity: 0; }
}
@keyframes reel-lock-progress { from { transform: scaleX(0); } }
@media (prefers-reduced-motion: reduce) {
  .digit-slot.stopping::before, .digit-slot.settled, .digit-slot.settled::after, .digit-slot.settled > .digit-num { animation: none; }
}
</style>
