<template>
  <Teleport to="body" :disabled="!viewportFullscreen">
    <section ref="screen" class="stage-screen" :class="{ 'stage-viewport-fullscreen': viewportFullscreen }" aria-label="喜爱度揭晓舞台">
      <header class="stage-header">
        <div>
          <p>{{ preview ? '后台预览' : state.revealedCount === state.players.length ? '揭晓完成' : '现场揭晓' }}</p>
          <h2>喜爱度揭晓舞台</h2>
        </div>
        <div class="stage-buttons">
          <slot />
          <button ref="fullscreenButton" type="button" class="stage-button" @click="toggleFullscreen">
            {{ nativeFullscreen || viewportFullscreen ? '退出全屏' : '全屏' }}
          </button>
        </div>
      </header>
      <div ref="viewport" class="stage-viewport" tabindex="0" aria-label="舞台阵容，可左右滚动">
        <ol class="stage-lineup" :style="{ '--cast': state.players.length }">
          <li v-for="(player, index) in state.players" :key="player.playerId" class="stage-panel"
            :data-outcome="player.outcome" :data-current="!preview && index === state.revealedCount - 1 ? '' : undefined">
            <AudienceStagePortrait :round-id="roundId" :player-id="player.playerId" :version="player.portraitVersion" />
            <span class="stage-name" :title="player.playerName">{{ player.playerName }}</span>
            <strong v-if="player.outcome" :key="player.outcome" class="stage-verdict">
              {{ player.outcome === 'safe' ? '安全' : '暂别舞台' }}
            </strong>
            <span v-else class="stage-waiting">待揭晓</span>
          </li>
        </ol>
      </div>
      <footer v-if="!preview" class="stage-footer" aria-live="polite">
        <span>{{ latest ? latest.playerName + ' · ' + (latest.outcome === 'safe' ? '安全' : '暂别舞台') : '等待公布' }}</span>
        <span>已揭晓 {{ state.revealedCount }} / {{ state.players.length }}</span>
      </footer>
    </section>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import AudienceStagePortrait from './AudienceStagePortrait.vue'
import type { AudienceStageState } from '../../types/performance'

const props = defineProps<{ roundId: string; state: AudienceStageState; preview?: boolean }>()
const screen = ref<HTMLElement | null>(null)
const viewport = ref<HTMLElement | null>(null)
const fullscreenButton = ref<HTMLButtonElement | null>(null)
const nativeFullscreen = ref(false)
const viewportFullscreen = ref(false)
const latest = computed(() => props.state.players[props.state.revealedCount - 1])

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
})

function followCurrentPlayer() {
  const strip = viewport.value
  const card = strip?.querySelector<HTMLElement>('[data-current]')
  if (props.preview || !strip || !card || strip.scrollWidth === strip.clientWidth) return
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
  background: radial-gradient(ellipse at 38% 0%, #3b1850, transparent 70%), #100a18;
  border: 1px solid #6f4a79;
  border-radius: 12px;
  overflow: hidden;
}
.stage-screen:is(:fullscreen, .stage-viewport-fullscreen) {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  border: 0;
  border-radius: 0;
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
  background: radial-gradient(ellipse at 84% 3%, #745681 0%, #352342 51%, #120b1d 100%);
  border-inline-end: 1px solid #e0b5ed54;
  transition: background-color .35s ease;
}
.stage-screen:is(:fullscreen, .stage-viewport-fullscreen) .stage-panel {
  --panel-width: clamp(96px, calc(100vw / var(--cast)), 270px);
  height: min(76svh, calc(2.4 * var(--panel-width)));
}
.stage-panel[data-outcome='safe'] {
  background: radial-gradient(ellipse at 86% 0%, #aa56c0, #612981 52%, #20184a 100%);
}
.stage-panel[data-outcome='farewell'] {
  background: radial-gradient(ellipse at 85% 4%, #ffad63, #c44a39 53%, #4f172c 100%);
}
.stage-panel::after {
  position: absolute;
  inset: 0;
  content: '';
  pointer-events: none;
  background: linear-gradient(90deg, #18091d60, transparent 64%), linear-gradient(0deg, #100819 1%, transparent 36%);
}
.stage-panel[data-current]::after {
  box-shadow: inset 0 0 0 2px #f4d8ff;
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
  animation: stage-reveal 600ms cubic-bezier(.16, .7, .18, 1) both;
}
.stage-panel[data-outcome='farewell'] .stage-verdict {
  color: #ffe0bb;
  font-size: clamp(20px, 18cqw, 49px);
}
.stage-waiting {
  inset: auto auto 6% 7%;
  color: #f0d7fa;
  font-size: clamp(12px, 10cqw, 22px);
}
@keyframes stage-reveal {
  from { opacity: 0; transform: translateY(28%) scale(1.11); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .stage-verdict { animation: none; }
}
</style>
