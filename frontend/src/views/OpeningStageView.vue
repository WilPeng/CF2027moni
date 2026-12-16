<template>
  <div class="opening-stage">
    <header class="opening-title">
      <div>
        <p>乘风2027 · 赛季开场</p>
        <h1>初舞台 <em>1V1</em></h1>
      </div>
      <span class="stage-status" :class="{ broadcasting: stage?.status === 'live' }"><i />{{ statusText }}</span>
    </header>

    <div v-if="error" class="opening-error" role="alert">
      {{ error }} <button type="button" class="action" :disabled="busy" @click="load()">刷新状态</button>
    </div>
    <OpeningStageSetup v-if="stage?.status === 'draft' && stage.management" :config="stage.management" :busy="busy"
      :upload-photos="uploadPhotos" @action="perform" @lock="lockAttributes" />
    <section v-else-if="!stage || stage.status === 'draft'" class="stage-idle" role="status">
      {{ stage ? '初舞台尚未开放' : error ? '暂时无法读取初舞台' : '正在读取初舞台…' }}
    </section>

    <div v-else class="stage-layout">
      <div class="stage-main">
        <details class="keyword-deck" open>
          <summary class="section-top deck-summary">
            <h2 id="keyword-deck-title">关键词卡阵</h2>
            <span>{{ stage.cards?.length ?? 0 }} 张卡 · {{ stage.ranking?.length ?? 0 }} 人已完成</span>
            <span class="deck-state"><span class="when-open">收起</span><span class="when-closed">展开</span></span>
          </summary>
          <div class="matrix-zoom">
            <label for="keyword-card-zoom">卡牌大小</label>
            <input id="keyword-card-zoom" v-model.number="matrixZoom" type="range"
              :min="matrixZoomMin" :max="matrixZoomMax" step="5" :aria-valuetext="`${matrixZoom}%`">
            <output for="keyword-card-zoom" aria-hidden="true">{{ matrixZoom }}%</output>
          </div>
          <div class="matrix" aria-labelledby="keyword-deck-title" :style="{ '--matrix-card-width': `${matrixCardWidth}px` }">
            <component :is="admin ? 'button' : 'div'" v-for="card in stage.cards" :key="card.id" class="matrix-item"
              :class="{ selected: selectedId === card.id || isOnStage(card.id), used: card.used }"
              :type="admin ? 'button' : undefined"
              :aria-pressed="admin && !card.used ? selectedId === card.id : undefined"
              :disabled="admin ? busy || stage.phase !== 'select' || card.used : undefined"
              @click="selectCard(card)">
              <OpeningStageCard :keyword="card.keyword" :name="card.name" :photo="images[card.id]" :flipped="isFlipped(card)" />
            </component>
          </div>
        </details>

        <section class="arena" aria-labelledby="opening-match-title">
          <div class="section-top">
            <h2 id="opening-match-title">{{ match ? `第 ${stage.matchNumber} 组对决` : '1V1 对决' }}</h2>
            <span>{{ sessionRankings.length > 1 ? `${sessionRankings[sessionRankings.length - 1]?.title} · ` : '' }}1,000 位大众评审</span>
          </div>
          <div class="duel">
            <div class="duelist">
              <Transition name="take-stage">
                <OpeningStageCard v-if="left" :key="left.id" :keyword="left.keyword" :name="left.name"
                  :photo="images[left.id]" :flipped="isFlipped(left)" />
                <div v-else class="slot-placeholder">关键词选手</div>
              </Transition>
              <div v-if="showVotes && match" class="duelist-score">
                <VoteRevealDigits :key="match.left" v-bind="voteProps(0)" />
                <span v-if="match.result" class="outcome-badge" :class="match.result[0]">{{ outcomeLabels[match.result[0]] }}</span>
              </div>
            </div>
            <div class="versus" aria-label="对阵"><span>VS</span></div>
            <div class="duelist">
              <div v-if="reel" class="reel" :aria-label="stage.phase === 'stopping' ? '抽取逐渐停止' : '正在随机抽取对手'">
                <div class="reel-window" aria-hidden="true">
                  <div class="reel-item" :style="{ transform: `translateY(${-reel.fraction * 100}%)` }">{{ reel.current }}</div>
                  <div class="reel-item" :style="{ transform: `translateY(${(1 - reel.fraction) * 100}%)` }">{{ reel.next }}</div>
                </div>
              </div>
              <OpeningStageCard v-else-if="right" :keyword="right.keyword" :name="right.name"
                :photo="images[right.id]" :flipped="isFlipped(right)" />
              <div v-else class="slot-placeholder">随机对手</div>
              <div v-if="showVotes && match" class="duelist-score">
                <VoteRevealDigits :key="match.left + '-opponent'" v-bind="voteProps(1)" />
                <span v-if="match.result" class="outcome-badge" :class="match.result[1]">{{ outcomeLabels[match.result[1]] }}</span>
              </div>
            </div>
          </div>

          <div class="arena-controls">
            <div aria-live="polite">
              <p>{{ cueText }}</p>
              <small v-if="match?.abstained != null">{{ match.abstained }} 位评审弃权</small>
            </div>
            <div v-if="admin && stage.phase === 'votes'" class="arena-actions" role="group" aria-label="揭晓票数">
              <button v-for="{ digit, label } in teamVotePositions" :key="digit" type="button" class="action"
                :class="{ primary: !match?.starts[digit] }" :disabled="busy || !showVotes || !!match?.starts[digit]"
                :aria-label="match?.starts[digit] ? `${label}已选` : `揭晓${label}`"
                @click="perform({ action: 'reveal-digit', digit })">{{ label }}</button>
            </div>
            <div v-else-if="control || stage.management?.nextSession" class="arena-actions">
              <button v-if="control" type="button" class="action primary" :disabled="busy || control.disabled"
                @click="perform(control.input)">{{ control.label }}</button>
              <button v-if="stage.management?.nextSession" type="button" class="action" :disabled="busy"
                @click="editNextSession">开启下一场次</button>
            </div>
          </div>
        </section>
      </div>

      <aside class="opening-ranking" aria-labelledby="opening-ranking-title">
        <div class="section-top"><h2 id="opening-ranking-title">初舞台榜单</h2><span>得票</span></div>
        <form v-if="admin" class="rank-highlight-form" @submit.prevent="saveHighlightCount">
          <label for="opening-highlight-count">每榜高亮前几名</label>
          <input id="opening-highlight-count" v-model.number="highlightDraft" type="number" min="0"
            :max="stage.cards?.length" step="1" :disabled="busy" required>
          <button type="submit" class="action" :disabled="busy || !canSaveHighlight">保存</button>
        </form>
        <t-tabs class="ranking-tabs" :value="rankingTab" @change="changeRankingTab">
          <t-tab-panel v-for="board in rankingTabs" :key="board.key" :value="board.key" :label="board.title">
            <p v-if="!board.ranking.length" class="ranking-empty">首组票数揭晓后入榜。</p>
            <TransitionGroup v-else tag="ol" name="rank" class="ranking-list">
              <li v-for="entry in board.ranking" :key="entry.id" :class="{ highlighted: entry.rank <= highlightCount }">
                <span class="rank-number">{{ entry.rank }}</span>
                <div class="rank-player">
                  <strong>{{ entry.name }}</strong>
                  <span v-if="entry.result" class="outcome-badge" :class="entry.result">{{ outcomeLabels[entry.result] }}</span>
                </div>
                <b>{{ entry.votes }}</b>
              </li>
            </TransitionGroup>
          </t-tab-panel>
        </t-tabs>
      </aside>
    </div>
    <t-dialog v-if="admin" v-model:visible="sessionDialogOpen" header="开启下一场次"
      :confirm-btn="{ content: '开启场次', disabled: busy || !canConfirmSession }" @confirm="openNextSession">
      <div class="session-form">
        <p>已经完成的对决保留在本场榜单。之后的对决计入新榜单。</p>
        <label>本场名称 <input v-model.trim="sessionDraft.currentTitle" maxlength="20"></label>
        <label>下一场名称 <input v-model.trim="sessionDraft.nextTitle" maxlength="20"></label>
      </div>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import OpeningStageSetup from '../components/admin/OpeningStageSetup.vue'
import OpeningStageCard from '../components/common/OpeningStageCard.vue'
import VoteRevealDigits from '../components/common/VoteRevealDigits.vue'
import { useSfRefresh } from '../composables/useSfRefresh'
import { useRevealRefresh } from '../composables/useRevealRefresh'
import { useSfRealtimeStore } from '../stores/sfRealtimeStore'
import { closeInitialAttributes } from '../services/api'
import {
  getOpeningPhoto, getOpeningStage, runOpeningAction, uploadOpeningPhotos,
  type OpeningAction, type OpeningCard, type OpeningStage
} from '../services/openingStageService'
import { revealReelDuration, teamVotePositions } from '../utils/voteRevealTiming'

const props = defineProps<{ admin?: boolean }>()
const realtime = useSfRealtimeStore()
const stage = ref<OpeningStage | null>(null)
const busy = ref(false)
const error = ref('')
const selectedId = ref('')
const matrixZoomMin = 80
const matrixZoomMax = 200
const matrixZoomKey = 'shengfeng2027:opening-matrix-zoom'
const matrixZoom = ref(100)
const matrixCardWidth = computed(() => 64 * matrixZoom.value / 100)
const rankingTab = ref('overall')
const highlightDraft = ref<number | string>(1)
const sessionDialogOpen = ref(false)
const sessionDraft = ref({ currentTitle: '', nextTitle: '' })
const outcomeLabels = { win: '胜利', loss: '失利', tie: '平局' }
const images = ref<Record<string, string>>({})
const clock = ref(Date.now())
const clockOffset = ref(0)
const flipDuration = 850
const stopDuration = 2800
const reelStep = 115
const reducingMotion = ref(false)
let requestId = 0
let frame = 0
let offlinePoll = 0
let refreshPending = false
const pendingPhotos = new Set<string>()

function accept(data: OpeningStage) {
  if (data.serverNow !== undefined) clockOffset.value = Date.now() - data.serverNow
  clock.value = Date.now()
  if (data.phase !== 'select' || data.sessionRankings?.length !== stage.value?.sessionRankings?.length) selectedId.value = ''
  if (!data.management?.nextSession) sessionDialogOpen.value = false
  if (highlightDraft.value === highlightCount.value || data.status === 'draft') {
    highlightDraft.value = data.highlightCount ?? 1
  }
  stage.value = data
  if (data.status === 'draft') {
    images.value = {}
    rankingTab.value = 'overall'
  }
}

async function load(clearError = true) {
  if (busy.value) {
    refreshPending = true
    return
  }
  refreshPending = false
  const id = ++requestId
  try {
    const data = await getOpeningStage()
    if (id !== requestId) return
    accept(data)
    if (clearError) error.value = ''
  } catch (problem) {
    if (id === requestId) error.value = (problem as Error).message
  }
}

async function mutate(operation: () => Promise<OpeningStage>, throwOnError = false) {
  if (busy.value) {
    if (throwOnError) throw new Error('初舞台正在保存，请稍后重试')
    return
  }
  ++requestId
  busy.value = true
  error.value = ''
  let failure: unknown
  try {
    accept(await operation())
  } catch (problem) {
    failure = problem
    if (!throwOnError) error.value = (problem as Error).message
  } finally {
    busy.value = false
  }
  if (failure || refreshPending) await load(false)
  if (failure && throwOnError) throw failure
}

const version = () => stage.value?.management?.version ?? null
const perform = (input: OpeningAction) => mutate(() => runOpeningAction(input, version()))
const uploadPhotos = (rows: { playerId: string; file: File }[]) => mutate(() => uploadOpeningPhotos(rows, version()), true)
const lockAttributes = () => mutate(async () => {
  await closeInitialAttributes()
  return getOpeningStage()
})

const sessionRankings = computed(() => stage.value?.sessionRankings ?? [{ title: '全场', ranking: stage.value?.ranking ?? [] }])
const rankingTabs = computed(() => [
  { key: 'overall', title: '总榜', ranking: stage.value?.ranking ?? [] },
  ...(sessionRankings.value.length > 1 ? sessionRankings.value.map((session, index) => ({ ...session, key: `session-${index}` })) : [])
])
const highlightCount = computed(() => stage.value?.highlightCount ?? 1)
const canSaveHighlight = computed(() => {
  const count = highlightDraft.value
  return typeof count === 'number' && Number.isInteger(count) && count >= 0 &&
    count <= (stage.value?.cards?.length ?? 0) && count !== highlightCount.value
})

function changeRankingTab(tab: string | number) {
  rankingTab.value = String(tab)
}

function saveHighlightCount() {
  const count = highlightDraft.value
  if (canSaveHighlight.value && typeof count === 'number') return perform({ action: 'configure-highlight', count })
}
const canConfirmSession = computed(() => {
  const { currentTitle, nextTitle } = sessionDraft.value
  return Boolean(stage.value?.management?.nextSession && currentTitle && nextTitle && currentTitle !== nextTitle)
})

function editNextSession() {
  const suggested = stage.value?.management?.nextSession
  if (!suggested) return
  sessionDraft.value = { ...suggested }
  sessionDialogOpen.value = true
}

function openNextSession() {
  if (!canConfirmSession.value || busy.value) return
  sessionDialogOpen.value = false
  return perform({ action: 'open-session', ...sessionDraft.value })
}

const statusText = computed(() => {
  if (stage.value?.status === 'complete') return '初舞台已完成'
  if (stage.value?.status === 'live') return '初舞台进行中'
  return '尚未开放'
})
const match = computed(() => stage.value?.active ?? null)
const cardMap = computed(() => new Map(stage.value?.cards?.map(card => [card.id, card])))
const left = computed(() => cardMap.value.get(match.value?.left ?? ''))
const stopAt = computed(() => localTime(match.value?.stopAt))
const stopEnd = computed(() => stopAt.value + stopDuration)
const rollStart = computed(() => localTime(match.value?.leftAt) + flipDuration)
const right = computed(() => clock.value >= stopEnd.value ? cardMap.value.get(match.value?.right ?? '') : undefined)
const showVotes = computed(() => !!match.value?.rightAt && clock.value >= localTime(match.value.rightAt) + flipDuration)

function localTime(time?: number | null) {
  return time == null ? Infinity : time + clockOffset.value
}

function isOnStage(id: string) {
  return left.value?.id === id || right.value?.id === id
}

function isFlipped(card: OpeningCard) {
  if (card.id === left.value?.id) return clock.value >= localTime(match.value?.leftAt)
  if (card.id === right.value?.id) return clock.value >= localTime(match.value?.rightAt)
  return !!card.name
}

function selectCard(card: OpeningCard) {
  if (props.admin && stage.value?.phase === 'select' && !card.used) {
    selectedId.value = selectedId.value === card.id ? '' : card.id
  }
}

const reel = computed(() => {
  const pool = match.value?.pool ?? []
  if (!pool.length || clock.value < rollStart.value || clock.value >= stopEnd.value) return null
  const free = (clock.value - rollStart.value) / reelStep
  const stopping = clock.value >= stopAt.value
  if (reducingMotion.value) return { current: '正在抽取…', next: '', fraction: 0 }
  const from = (stopAt.value - rollStart.value) / reelStep
  const landing = Math.ceil(from + 12)
  const t = stopping ? (clock.value - stopAt.value) / stopDuration : 0
  const position = stopping ? from + (landing - from) * (1 - (1 - t) ** 2.2) : free
  const index = Math.floor(position)
  const keyword = (step: number) => cardMap.value.get(
    stopping && step === landing ? match.value?.right ?? '' : pool[step % pool.length] ?? ''
  )?.keyword
  return { current: keyword(index), next: keyword(index + 1), fraction: position - index }
})

const lastDigitEnd = computed(() =>
  Math.max(...teamVotePositions.map(({ digit }) => localTime(match.value?.starts[digit]))) + revealReelDuration
)
const nextServerRefresh = computed(() => {
  if (stage.value?.phase === 'stopping') return stopEnd.value
  return stage.value?.phase === 'votes' && Number.isFinite(lastDigitEnd.value) ? lastDigitEnd.value : null
})
useRevealRefresh(() => nextServerRefresh.value, () => load(false))

const animationActive = computed(() => {
  const active = match.value
  if (!active) return false
  const now = clock.value
  if (active.leftAt && now < stopEnd.value) return true
  if (active.rightAt && now < localTime(active.rightAt) + flipDuration) return true
  return Object.values(active.starts).some(start => now < localTime(start) + revealReelDuration)
})

function animate() {
  clock.value = Date.now()
  frame = animationActive.value ? window.requestAnimationFrame(animate) : 0
}

watch(animationActive, active => {
  if (active && !frame) frame = window.requestAnimationFrame(animate)
})

watch(() => stage.value?.cards, cards => {
  for (const card of cards ?? []) {
    if (!card.name || images.value[card.id] || pendingPhotos.has(card.id)) continue
    pendingPhotos.add(card.id)
    void getOpeningPhoto(card.id).then(data => {
      if (data && cardMap.value.has(card.id)) images.value[card.id] = data.image
    }).catch(() => {}).finally(() => pendingPhotos.delete(card.id))
  }
})

function voteProps(side: number) {
  const active = match.value
  const starts = active?.starts ?? {}
  return {
    votes: Number(active?.displays?.[side]?.replace(/\?/g, '0') ?? 0),
    reveal: Object.fromEntries(Object.keys(starts).map(digit => [digit, true])),
    revealStarts: Object.fromEntries(Object.entries(starts).map(([digit, time]) => [digit, localTime(time)]))
  }
}

const cues = {
  select: '从卡阵中选定本组的首个关键词。',
  left: '首张关键词卡已就位，等待确认翻牌。',
  rolling: '首位选手亮相，右侧随机抽取对手。',
  stopping: '对手抽取即将停在一个关键词。',
  right: '对手关键词已确定，等待确认翻牌。',
  votes: '两位选手的票数按位同步揭晓。',
  between: '本组票数已入榜，等待下一组。',
  complete: '全部对决已完成。'
}
const cueText = computed(() => {
  const phase = stage.value?.phase
  if (phase === 'select' && selectedId.value) return `已选「${cardMap.value.get(selectedId.value)?.keyword}」`
  if (phase === 'votes' && Number.isFinite(lastDigitEnd.value)) return '等待最后的票数动画播完。'
  return phase ? cues[phase] : ''
})

const control = computed<{ label: string; input: OpeningAction; disabled?: boolean } | null>(() => {
  if (!props.admin) return null
  switch (stage.value?.phase) {
    case 'select':
      return { label: '确认选卡', input: { action: 'select', cardId: selectedId.value }, disabled: !selectedId.value }
    case 'left':
      return { label: '翻开左侧卡牌', input: { action: 'flip-left' } }
    case 'rolling':
      return { label: '停止抽取', input: { action: 'stop' }, disabled: clock.value < rollStart.value }
    case 'right':
      return { label: '翻开右侧卡牌', input: { action: 'flip-right' } }
    case 'between':
      return { label: '进入下一组', input: { action: 'next' } }
    default:
      return null
  }
})

useSfRefresh(() => load(false), /\/opening-stage(?:$|\/)|\/season\/(?:reset|restart|initial-attributes)|\/admin\/progress\/|\/users(?:$|\/)/, 45)
watch(() => realtime.connected, connected => { if (connected) void load(false) })
watch(matrixZoom, zoom => localStorage.setItem(matrixZoomKey, String(zoom)))
onMounted(() => {
  const savedZoom = Number(localStorage.getItem(matrixZoomKey))
  if (Number.isInteger(savedZoom) && savedZoom >= matrixZoomMin && savedZoom <= matrixZoomMax) matrixZoom.value = savedZoom
  reducingMotion.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  void load()
  offlinePoll = window.setInterval(() => {
    if (!realtime.connected) void load(false)
  }, 3500)
})
onBeforeUnmount(() => {
  ++requestId
  window.cancelAnimationFrame(frame)
  window.clearInterval(offlinePoll)
})
</script>

<style scoped>
.opening-stage {
  --gold: #ecc889; --muted: #becbc6; --line: #425052; --surface: #111f2a; --rim: #6d624a;
  --opening-card-ratio: 9 / 16;
  min-width: 0; max-width: 1500px; margin: 0 auto; padding: clamp(12px, 2.4vw, 36px);
  color: #fbf3e5; border: 1px solid #485658; border-radius: 22px;
  background: radial-gradient(ellipse at 33% -10%, #305955, transparent 47%), linear-gradient(155deg, #10232c, #08131d 50%, #111825);
}
.opening-stage button:focus-visible { outline: 2px solid #fff0b4; outline-offset: 3px; }
.opening-title { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; margin-bottom: clamp(15px, 2.6vw, 33px); }
.opening-title p { color: #e2c996; font-weight: 650; letter-spacing: .15em; margin: 0 0 5px; font-size: .76rem; }
.opening-title h1 { margin: 0; font-size: clamp(2.1rem, 5vw, 4.65rem); line-height: 1.12; letter-spacing: -.055em; }
.opening-title em { color: var(--gold); font-weight: 550; font-family: Georgia, serif; }
.stage-status { display: inline-flex; gap: 7px; align-items: center; padding: 6px 10px; white-space: nowrap; border: 1px solid var(--rim); border-radius: 999px; font-size: .75rem; }
.stage-status i { background: var(--gold); width: 6px; height: 6px; border-radius: 50%; }
.stage-status.broadcasting i { background: #88e8bd; box-shadow: 0 0 9px #88e8bd8c; }
.stage-idle, .opening-error { padding: 14px; border: 1px solid var(--line); background: var(--surface); border-radius: 10px; }
.opening-error { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 12px; color: #ffcebb; }
.stage-layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(185px, .285fr); gap: clamp(12px, 2vw, 23px); align-items: start; }
.stage-main { display: grid; gap: clamp(12px, 2vw, 23px); min-width: 0; }
.keyword-deck, .arena, .opening-ranking { min-width: 0; padding: clamp(12px, 2vw, 22px); border: 1px solid var(--line); border-radius: 16px; }
.keyword-deck, .opening-ranking { background: #111f2ae8; }
.section-top { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 10px; margin-bottom: 13px; }
.section-top h2 { margin: 0; color: #fbf3e5; font-size: clamp(.97rem, 2.1vw, 1.25rem); }
.section-top span { font-size: .74rem; color: var(--muted); }
.deck-summary { cursor: pointer; list-style: none; justify-content: flex-start; }
.deck-summary::-webkit-details-marker { display: none; }
.deck-summary:focus-visible { outline: 2px solid var(--gold); outline-offset: 3px; border-radius: 3px; }
.deck-summary .deck-state { margin-left: auto; }
.deck-state span { color: var(--gold); }
.keyword-deck[open] .when-closed, .keyword-deck:not([open]) .when-open { display: none; }
.keyword-deck:not([open]) .deck-summary { margin-bottom: 0; }
.matrix-zoom {
  display: grid; grid-template-columns: auto minmax(0, 130px) 4ch; align-items: center; gap: 8px;
  justify-content: end; margin-bottom: 5px; color: var(--muted); font-size: .75rem;
}
.matrix-zoom input { width: 100%; margin: 0; accent-color: var(--gold); cursor: pointer; }
.matrix-zoom input:focus-visible { outline: 2px solid var(--gold); outline-offset: 3px; border-radius: 4px; }
.matrix-zoom output { text-align: right; color: var(--gold); font-variant-numeric: tabular-nums; }
.matrix {
  display: grid; grid-template-columns: repeat(auto-fill, min(100%, var(--matrix-card-width))); justify-content: center; gap: 7px;
  max-height: min(330px, 44vh); overflow-y: auto; padding: 5px;
}
.matrix-item { background: none; padding: 0; border: 0; border-radius: 12px; color: inherit; font: inherit; font-size: clamp(.65rem, calc(var(--matrix-card-width) * .19), 1.2rem); min-width: 0; }
button.matrix-item:not(:disabled) { cursor: pointer; transition: translate 180ms ease, filter 180ms ease; }
button.matrix-item:not(:disabled):hover { translate: 0 -3px; filter: brightness(1.2); }
.matrix-item.used:not(.selected) { opacity: .73; }
.matrix-item.selected { outline: 2px solid var(--gold); outline-offset: 2px; }
.arena {
  background: radial-gradient(ellipse at 50% 50%, #59644757, transparent 52%),
    repeating-linear-gradient(123deg, transparent 0 56px, #edd2a207 57px 58px, transparent 59px 112px), #101d28;
  border-color: var(--rim);
}
.duel {
  --duel-center: clamp(32px, 8vw, 64px);
  --duel-gap: 8px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--duel-center) minmax(0, 1fr);
  align-items: start;
  gap: var(--duel-gap);
  width: min(100%, 504px);
  margin-inline: auto;
  container-type: inline-size;
}
.duelist { min-width: 0; container-type: inline-size; display: grid; gap: 9px; justify-items: center; font-size: clamp(.78rem, 2.1vw, 1.5rem); }
.duelist > :first-child { width: 100%; }
.duelist-score { display: flex; max-width: 100%; flex-wrap: wrap; justify-content: center; align-items: center; gap: 5px 8px; }
.outcome-badge { padding: .25em .6em; border: 1px solid currentColor; border-radius: 999px; font-size: .79rem; font-weight: 750; line-height: 1.4; white-space: nowrap; }
.outcome-badge.win { color: #ffe4a8; background: #58452a; }
.outcome-badge.loss { color: #f0c4c6; background: #442b39; }
.outcome-badge.tie { color: #c6dedb; background: #243f45; }
.slot-placeholder, .reel {
  display: grid; place-items: center; position: relative; overflow: hidden; aspect-ratio: var(--opening-card-ratio); box-sizing: border-box;
  border: 1px dashed #838872; border-radius: 12px; color: var(--muted); background: #09171f86;
}
.reel { border-style: solid; border-color: var(--gold); background: radial-gradient(ellipse, #305854, #102631 79%); }
.reel-window { position: absolute; inset: 20% 5%; overflow: hidden; mask-image: linear-gradient(transparent, #000 29% 71%, transparent); }
.reel::after { position: absolute; content: ''; inset: 29% 5%; pointer-events: none; border-block: 1px solid #e6ca875c; }
.reel-item { display: grid; place-items: center; text-align: center; padding: 0 5px; position: absolute; inset: 0; color: #fff0d3; font-weight: 750; overflow-wrap: anywhere; }
.versus {
  display: grid;
  place-items: center;
  height: calc((100cqw - var(--duel-center) - 2 * var(--duel-gap)) * 8 / 9);
}
.versus span { color: var(--gold); text-shadow: 0 0 24px #dca95795; font: italic 600 clamp(1.15rem, 3vw, 3rem) Georgia, serif; }
.arena-controls { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; align-items: center; min-height: 44px; margin-top: 13px; }
.arena-controls p { margin: 0; color: #e6eee6; font-size: .83rem; }
.arena-controls small { color: var(--muted); }
.arena-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.action { cursor: pointer; color: #f9edda; background: #20343b; border: 1px solid #8a7959; border-radius: 8px; font: inherit; font-size: .83rem; padding: 7px 12px; }
.action.primary { color: #152119; background: var(--gold); border-color: var(--gold); font-weight: 750; }
.action:disabled { opacity: .48; cursor: default; }
.action:not(:disabled):hover { filter: brightness(1.1); }
.opening-ranking { position: sticky; top: 10px; }
.rank-highlight-form {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 5px 7px; align-items: center; margin-bottom: 11px;
}
.rank-highlight-form label { grid-column: 1 / -1; color: var(--muted); font-size: .76rem; }
.rank-highlight-form input {
  width: 100%; min-width: 0; box-sizing: border-box; padding: 6px 8px; border: 1px solid var(--rim); border-radius: 7px;
  background: #081820; color: #fbf3e5; font: inherit; font-size: .83rem;
}
.rank-highlight-form .action { padding: 6px 8px; }
.ranking-tabs {
  --td-bg-color-container: transparent; --td-bg-color-secondarycontainer: #172a35;
  --td-bg-color-secondarycontainer-hover: #223b43; --td-text-color-primary: #fbf3e5;
  --td-text-color-secondary: var(--muted); --td-brand-color: var(--gold); --td-component-stroke: var(--line);
}
.ranking-tabs :deep(.t-tabs__nav-item-wrapper) { margin-inline: 0; padding-inline: 8px; }
.ranking-tabs :deep(.t-tabs__btn) { width: 25px; }
.ranking-tabs :deep(.t-tab-panel) { padding-top: 10px; }
.session-form { display: grid; gap: 12px; }
.session-form p { margin: 0; }
.session-form label { display: grid; gap: 5px; }
.session-form input {
  min-width: 0; width: 100%; padding: 8px 10px; border: 1px solid var(--td-component-stroke);
  border-radius: 6px; background: var(--td-bg-color-container); color: var(--td-text-color-primary); font: inherit;
}
.ranking-empty { color: var(--muted); font-size: .83rem; margin: 4px 0; }
.ranking-list { display: grid; gap: 5px; padding: 0; margin: 0; list-style: none; }
.ranking-list li { display: grid; align-items: center; grid-template-columns: 2em minmax(0, 1fr) auto; gap: 5px; padding: 7px 4px; background: #1d2b34; border-radius: 8px; font-size: .83rem; }
.ranking-list li.highlighted { background: #514430; box-shadow: inset 2px 0 var(--gold); }
.ranking-list li strong { overflow-wrap: anywhere; }
.rank-player { display: flex; align-items: center; flex-wrap: wrap; gap: 3px 6px; min-width: 0; }
.rank-player .outcome-badge { font-size: .68rem; padding: .1em .45em; }
.ranking-list b, .rank-number { text-align: center; color: var(--gold); font-variant-numeric: tabular-nums; }
.ranking-list b { padding-right: 4px; }
.rank-move, .rank-enter-active { transition: transform 450ms ease, opacity 450ms ease; }
.rank-enter-from { opacity: 0; transform: translateX(10px); }
.take-stage-enter-active { animation: take-stage .48s cubic-bezier(.15,.83,.26,1) both; }
@keyframes take-stage { from { opacity: .12; transform: translateY(-13px) scale(.93); } }
@container (max-width: 146px) {
  .duelist :deep(.digit-slot) { width: 26px; --digit-height: 36px; }
  .duelist :deep(.digit-num) { font-size: 24px; }
  .duelist :deep(.vote-reveal-digits) { gap: 3px; padding: 3px; }
}
@media (max-width: 930px) {
  .stage-layout { grid-template-columns: minmax(0, 1fr); }
  .opening-ranking { position: static; }
}
@media (prefers-reduced-motion: reduce) {
  .rank-move, .rank-enter-active, button.matrix-item { transition: none; }
  .take-stage-enter-active { animation: none; }
}
</style>
