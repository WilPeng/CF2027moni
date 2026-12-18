<template>
  <Teleport to="body" :disabled="!viewportFullscreen">
    <section ref="screen" class="stage-screen"
      :class="{ 'stage-viewport-fullscreen': viewportFullscreen, 'stage-fit-cast': fitCast }"
      :style="themeStyle" aria-label="舞台揭晓">
      <header class="stage-header">
        <div>
          <p>{{ preview ? '后台预览' : state.revealedCount === state.players.length ? '揭晓完成' : '现场揭晓' }}</p>
          <h2>{{ state.title || '舞台揭晓' }}</h2>
        </div>
        <div class="stage-buttons">
          <slot />
          <button ref="fullscreenButton" type="button" class="stage-button" @click="toggleFullscreen">
            {{ nativeFullscreen || viewportFullscreen ? '退出全屏' : '全屏' }}
          </button>
        </div>
      </header>
      <div ref="viewport" class="stage-viewport" :tabindex="fitCast ? undefined : 0"
        :aria-label="fitCast ? undefined : '舞台阵容，可左右滚动'">
        <ol class="stage-lineup" :aria-label="fitCast ? '舞台阵容' : undefined" :style="lineupStyle">
          <li v-for="(player, index) in state.players" :key="index" class="stage-panel"
            :data-outcome="isRevealed(index) ? player.outcome : undefined"
            :data-color="isSettled(index) ? player.outcome : undefined"
            :data-fresh="index === animatedIndex ? '' : undefined"
            :data-current="!preview && index === state.revealedCount - 1 ? '' : undefined">
            <div class="stage-flip" :class="{ flipped: state.showCast || isRevealed(index) }">
              <div class="stage-face stage-face-back" aria-hidden="true">
                <span class="stage-concealed-mark">?</span>
              </div>
              <div class="stage-face stage-face-front">
                <span class="stage-outcome" aria-hidden="true"></span>
                <!-- 提前挂载并解码所有公示照，翻牌时无需再等待图片加载。 -->
                <AudienceStagePortrait :round-id="roundId" :player-id="player.playerId || ''"
                  :version="player.portraitVersion ?? null" />
                <template v-if="state.showCast || isRevealed(index)">
                  <span class="stage-name" :title="player.playerName">{{ player.playerName }}</span>
                  <strong v-if="isRevealed(index) && player.outcome" :key="player.outcome" class="stage-verdict">
                    {{ outcomeLabel(player.outcome) }}
                  </strong>
                  <span v-else class="stage-waiting">待揭晓</span>
                </template>
              </div>
            </div>
          </li>
        </ol>
      </div>
      <footer v-if="!preview" class="stage-footer" aria-live="polite">
        <span>{{ latest ? latest.playerName + ' · ' + outcomeLabel(latest.outcome) : '等待公布' }}</span>
        <span>已揭晓 {{ state.revealedCount }} / {{ state.players.length }}</span>
        <slot v-if="nativeFullscreen || viewportFullscreen" name="fullscreen-controls" />
      </footer>
    </section>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import AudienceStagePortrait from './AudienceStagePortrait.vue'
import { DEFAULT_STAGE_THEME } from '../../services/audienceStageService'
import type { AudienceStageOutcome, AudienceStageState, AudienceStageTheme } from '../../types/performance'

const props = defineProps<{
  roundId: string
  state: AudienceStageState
  preview?: boolean
  theme?: AudienceStageTheme
  fitCast?: boolean
}>()
const screen = ref<HTMLElement | null>(null)
const viewport = ref<HTMLElement | null>(null)
const viewportSize = ref({ width: 0, height: 0 })
const embeddedHeight = ref<number>()
const fullscreenButton = ref<HTMLButtonElement | null>(null)
const nativeFullscreen = ref(false)
const viewportFullscreen = ref(false)
const animatedIndex = ref(-1)
const baselineCount = ref(props.state.revealedCount)
const settledIndices = ref(new Set<number>())
const settleTimers = new Map<number, number>()
const SETTLE_DELAY = 1420
const themeStyle = computed(() => ({
  '--stage-bg': props.theme?.background || DEFAULT_STAGE_THEME.background,
  '--stage-safe': props.theme?.safe || DEFAULT_STAGE_THEME.safe,
  '--stage-danger': props.theme?.danger || DEFAULT_STAGE_THEME.danger,
  '--stage-farewell': props.theme?.farewell || DEFAULT_STAGE_THEME.farewell,
  '--stage-embedded-height': embeddedHeight.value === undefined ? undefined : `${embeddedHeight.value}px`
}))
const lineupStyle = computed(() => {
  const count = props.state.players.length
  if (!props.fitCast) return { '--cast': count }

  const { width, height } = viewportSize.value
  let cardHeight = 0
  let columns = 0
  for (let candidate = count; candidate > 0; candidate -= 1) {
    const rows = Math.ceil(count / candidate)
    const fittedHeight = Math.floor(Math.min(width / candidate * 16 / 9, height / rows))
    if (fittedHeight > cardHeight) {
      cardHeight = fittedHeight
      columns = candidate
    }
  }
  const cardWidth = cardHeight * 9 / 16
  return { '--stage-card-width': `${cardWidth}px`, width: `${cardWidth * columns}px` }
})

watch([viewport, () => props.fitCast], ([element, fitCast], _, onCleanup) => {
  if (!element || !fitCast) return

  const workspace = element.closest('.work-main')
  const observer = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      if (target === element) {
        viewportSize.value = { width: contentRect.width, height: contentRect.height }
      } else {
        embeddedHeight.value = contentRect.height
      }
    }
  })
  observer.observe(element)
  if (workspace) observer.observe(workspace)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

const latest = computed(() => {
  for (let index = props.state.revealedCount - 1; index >= 0; index -= 1) {
    if (isSettled(index)) return props.state.players[index]
  }
  return undefined
})

function isRevealed(index: number) {
  return index < props.state.revealedCount
}

function isSettled(index: number) {
  return index < baselineCount.value || settledIndices.value.has(index)
}

function outcomeLabel(outcome?: AudienceStageOutcome) {
  if (outcome === 'danger') return '危险'
  if (outcome === 'farewell') return '暂别舞台'
  return '安全'
}

watch(() => [props.state.id, props.state.revealedCount] as const, ([id, count], [previousId, previous]) => {
  if (id !== previousId || count < previous) {
    for (const timer of settleTimers.values()) window.clearTimeout(timer)
    settleTimers.clear()
    settledIndices.value.clear()
    baselineCount.value = Math.max(0, count)
    animatedIndex.value = -1
    if (viewport.value) viewport.value.scrollLeft = 0
    return
  }
  for (let index = previous; index < count; index += 1) {
    animatedIndex.value = index
    if (settleTimers.has(index)) continue
    settleTimers.set(index, window.setTimeout(() => {
      settleTimers.delete(index)
      settledIndices.value.add(index)
    }, SETTLE_DELAY))
  }
})

function syncFullscreen() {
  nativeFullscreen.value = document.fullscreenElement === screen.value
  requestAnimationFrame(followCurrentPlayer)
}

async function toggleFullscreen() {
  if (nativeFullscreen.value) {
    await document.exitFullscreen()
    return
  }
  if (!viewportFullscreen.value && document.fullscreenEnabled && screen.value?.requestFullscreen) {
    try {
      await screen.value.requestFullscreen()
      return
    } catch { /* Embedded browsers can require the in-page view. */ }
  }
  viewportFullscreen.value = !viewportFullscreen.value
  await nextTick()
  fullscreenButton.value?.focus({ preventScroll: true })
  followCurrentPlayer()
}

function exitViewportFullscreen(event: KeyboardEvent) {
  if (event.key === 'Escape' && viewportFullscreen.value) void toggleFullscreen()
}

onMounted(() => {
  document.addEventListener('fullscreenchange', syncFullscreen)
  document.addEventListener('keydown', exitViewportFullscreen)
  followCurrentPlayer()
})
onUnmounted(() => {
  document.removeEventListener('fullscreenchange', syncFullscreen)
  document.removeEventListener('keydown', exitViewportFullscreen)
  for (const timer of settleTimers.values()) window.clearTimeout(timer)
  settleTimers.clear()
})

function followCurrentPlayer() {
  if (props.preview || props.fitCast) return
  const strip = viewport.value
  const card = strip?.querySelector<HTMLElement>('[data-current]')
  if (!strip || !card || strip.scrollWidth === strip.clientWidth) return
  const offset = card.getBoundingClientRect().left - strip.getBoundingClientRect().left
  strip.scrollTo({
    left: strip.scrollLeft + offset - (strip.clientWidth - card.offsetWidth) / 2,
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
  })
}

watch(() => props.state.revealedCount, followCurrentPlayer, { flush: 'post' })
</script>

<style scoped>
.stage-screen {
  min-width: 0;
  color: #fff7ff;
  background:
    radial-gradient(ellipse at 38% 0%, #ffffff1f, transparent 70%),
    var(--stage-bg, #100a18);
  border: 1px solid #6f4a79;
  border-radius: 12px;
  overflow: hidden;
}
.stage-screen:is(:fullscreen, .stage-viewport-fullscreen, .stage-fit-cast) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr) auto;
}
.stage-screen:is(:fullscreen, .stage-viewport-fullscreen) {
  border: 0;
  border-radius: 0;
}
.stage-fit-cast:not(:is(:fullscreen, .stage-viewport-fullscreen)) {
  box-sizing: border-box;
  height: var(--stage-embedded-height, 100vh);
  height: var(--stage-embedded-height, 100dvh);
}
.stage-viewport-fullscreen { position: fixed; inset: 0; z-index: 9000; }
.stage-header, .stage-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: clamp(12px, 2vw, 26px);
}
.stage-header h2, .stage-header p { margin: 0; color: inherit; }
.stage-header h2 { font-size: clamp(20px, 2.8vw, 40px); font-weight: 850; }
.stage-header p, .stage-footer { color: #d7bbdf; font-size: 13px; }
.stage-buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.stage-button {
  background: #2a1b36;
  color: #fff7ff;
  border: 1px solid #8a6598;
  border-radius: 5px;
  padding: 6px 12px;
  white-space: nowrap;
  cursor: pointer;
}
.stage-button:focus-visible, .stage-viewport:focus-visible { outline: 2px solid #ffe6a3; outline-offset: -2px; }
.stage-viewport { overflow-x: auto; scrollbar-color: #9c79ad #19101f; }
.stage-screen:is(:fullscreen, .stage-viewport-fullscreen) .stage-viewport {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: center;
}
.stage-lineup {
  display: grid;
  grid-template-columns: repeat(var(--cast), minmax(96px, 1fr));
  width: 100%;
  max-width: calc(var(--cast) * 270px);
  padding: 0;
  margin: 0 auto;
  list-style: none;
  border-block: 1px solid #b07bbb;
}
.stage-panel {
  container-type: inline-size;
  position: relative;
  isolation: isolate;
  overflow: hidden;
  height: clamp(230px, 33vw, 510px);
  background:
    radial-gradient(ellipse at 84% 3%, #ffffff17, transparent 60%),
    var(--stage-bg, #100a18);
  border-inline-end: 1px solid #e0b5ed54;
  perspective: 1400px;
}
.stage-screen:not(.stage-fit-cast):is(:fullscreen, .stage-viewport-fullscreen) .stage-panel {
  --panel-width: clamp(96px, calc(100vw / var(--cast)), 270px);
  height: min(76svh, calc(2.4 * var(--panel-width)));
}
.stage-fit-cast .stage-viewport {
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  overflow: hidden;
}
.stage-fit-cast .stage-lineup {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  max-width: none;
  border: 0;
}
.stage-fit-cast .stage-panel {
  box-sizing: border-box;
  flex: none;
  width: var(--stage-card-width);
  height: auto;
  aspect-ratio: 9 / 16;
  border: 0;
  outline: 1px solid #e0b5ed54;
  outline-offset: -1px;
}
.stage-fit-cast :deep(.stage-portrait) {
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  mask-image: none;
}
.stage-fit-cast :is(.stage-header, .stage-footer) {
  gap: 8px;
  padding-block: clamp(4px, 1.5dvh, 20px);
  overflow-wrap: anywhere;
}
.stage-fit-cast .stage-header h2 { font-size: min(clamp(20px, 2.8vw, 40px), 10dvh); }
.stage-panel::before {
  position: absolute;
  inset: 0;
  content: '';
  pointer-events: none;
  z-index: 0;
  background: linear-gradient(90deg, #18091d60, transparent 64%), linear-gradient(0deg, #100819 1%, transparent 36%);
}
.stage-panel::after {
  position: absolute;
  inset: 0;
  content: '';
  pointer-events: none;
  z-index: 2;
}
.stage-panel[data-current]::after {
  box-shadow: inset 0 0 0 2px #f4d8ff;
}
.stage-flip {
  position: absolute;
  inset: 0;
  z-index: 1;
  transform-style: preserve-3d;
  -webkit-transform-style: preserve-3d;
  transition: transform .62s cubic-bezier(.22, .72, .2, 1);
  will-change: transform;
}
.stage-flip.flipped { transform: rotateY(180deg); }
.stage-face {
  position: absolute;
  inset: 0;
  overflow: hidden;
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}
.stage-face-front { transform: rotateY(180deg); }
.stage-outcome {
  position: absolute;
  inset: 0;
  z-index: 0;
  opacity: 0;
  pointer-events: none;
  transition: opacity .45s ease;
  background:
    radial-gradient(ellipse at 86% 0%, #ffffff33, transparent 58%),
    linear-gradient(0deg, #00000045, transparent 55%),
    var(--stage-outcome-color, var(--stage-safe, #612981));
}
.stage-panel[data-color='safe'] .stage-outcome {
  --stage-outcome-color: var(--stage-safe);
  opacity: 1;
}
.stage-panel[data-color='danger'] .stage-outcome {
  --stage-outcome-color: var(--stage-danger);
  opacity: 1;
}
.stage-panel[data-color='farewell'] .stage-outcome {
  --stage-outcome-color: var(--stage-farewell);
  opacity: 1;
}
.stage-face-back {
  display: grid;
  place-items: center;
  background:
    repeating-linear-gradient(135deg, #ffffff0a 0 2px, transparent 2px 16px),
    radial-gradient(ellipse at 50% 0%, #ffffff12, transparent 70%),
    var(--stage-bg, #100a18);
}
.stage-concealed-mark {
  color: #bda6cc;
  font-size: clamp(46px, 34cqw, 118px);
  font-weight: 900;
  line-height: 1;
  opacity: .5;
  text-shadow: 0 4px 24px #0a0610;
}
.stage-name, .stage-verdict, .stage-waiting {
  position: absolute;
  z-index: 1;
  text-shadow: 0 2px 12px #100719, 1px 0 3px #100719;
}
.stage-name {
  inset: 4% auto auto 7%;
  max-height: 57%;
  max-width: 84%;
  overflow: hidden;
  writing-mode: vertical-rl;
  text-orientation: mixed;
  font-size: clamp(21px, 16cqw, 48px);
  line-height: 1.05;
  font-weight: 450;
}
.stage-verdict {
  inset: auto auto 4% 7%;
  font-size: clamp(25px, 26cqw, 71px);
  color: #c8efff;
  font-weight: 950;
  line-height: 1;
  writing-mode: vertical-rl;
}
/* 翻牌 0.62s 后停留 0.4s，再盖章式显示结果（1.02s）。 */
.stage-panel[data-fresh] .stage-verdict {
  animation: stage-stamp 440ms cubic-bezier(.18, .82, .24, 1.08) 1.02s both;
}
.stage-panel[data-outcome='farewell'] .stage-verdict {
  color: #ffe0bb;
  font-size: clamp(20px, 18cqw, 49px);
}
.stage-panel[data-outcome='danger'] .stage-verdict {
  color: #ffe9a3;
}
.stage-waiting {
  inset: auto auto 6% 7%;
  color: #f0d7fa;
  font-size: clamp(12px, 10cqw, 22px);
}
.stage-fit-cast .stage-concealed-mark { font-size: min(34cqw, 118px); }
.stage-fit-cast .stage-name { font-size: min(16cqw, 48px); }
.stage-fit-cast .stage-verdict { font-size: min(26cqw, 71px); }
.stage-fit-cast .stage-panel[data-outcome='farewell'] .stage-verdict { font-size: min(18cqw, 49px); }
.stage-fit-cast .stage-waiting { font-size: min(12cqw, 22px); }
@keyframes stage-stamp {
  0% { opacity: 0; transform: scale(2.6) rotate(-14deg); filter: blur(3px); }
  46% { opacity: 1; transform: scale(.9) rotate(-2deg); filter: blur(0); }
  66% { transform: scale(1.06) rotate(1deg); }
  100% { opacity: 1; transform: scale(1) rotate(0deg); }
}
@media (prefers-reduced-motion: reduce) {
  .stage-flip { transition: none; }
  .stage-panel[data-fresh] .stage-verdict { animation: none; }
}
</style>
