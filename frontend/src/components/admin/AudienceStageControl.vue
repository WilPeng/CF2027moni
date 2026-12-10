<template>
  <div class="stage-control">
    <AudienceStageBoard v-if="stage" :state="stage" :round-id="roundId" :theme="themeDraft">
      <t-button v-if="nextPlayer" theme="primary" :loading="busy" @click="publishNext">
        公布下一位
      </t-button>
      <t-button v-if="!released && revealedCount > 0" variant="outline" :disabled="busy"
        @click="resetOpen = true">
        重新揭晓
      </t-button>
    </AudienceStageBoard>

    <template v-if="!released">
      <p v-if="!publishAllowed" class="stage-note">公布公演总榜后即可开启舞台。</p>
      <t-loading v-else-if="loading" text="正在读取上台名单…" />
      <template v-else-if="draft.length">
        <AudienceStageBoard v-if="!stage" :state="preview" :round-id="roundId" preview :theme="themeDraft" />
        <div class="stage-config">
          <div class="stage-config-head">
            <div class="stage-config-title">
              <h3>揭晓顺序与结果</h3>
              <t-button size="small" variant="outline"
                :disabled="busy || !rankings.length || revealedCount >= draft.length"
                @click="sortByPopularity">
                按本轮喜爱度从高到低排序
              </t-button>
            </div>
            <p>可自由调整顺序，并设置每位选手揭晓后显示的结果。未揭晓前，舞台只显示背面卡片。</p>
            <div class="stage-theme">
              <label v-for="field in themeFields" :key="field.key" class="stage-theme-field">
                <input type="color" :value="themeDraft[field.key]" :disabled="disabled || busy"
                  @input="setThemeColor(field.key, $event)" />
                <span>{{ field.label }}</span>
              </label>
              <t-button size="small" variant="outline" :disabled="disabled || busy || !themeDirty"
                @click="saveTheme">
                保存配色
              </t-button>
              <t-button size="small" variant="text" :disabled="disabled || busy" @click="resetTheme">
                恢复默认
              </t-button>
            </div>
          </div>
          <ol class="stage-order">
            <li v-for="(entry, index) in draft" :key="entry.playerId" class="stage-order-row"
              :class="{ 'is-revealed': index < revealedCount, 'is-next': stage && index === revealedCount }">
              <span class="stage-order-index">{{ index + 1 }}</span>
              <span class="stage-order-name">
                {{ entry.playerName }}
                <t-tag v-if="index < revealedCount" size="small" theme="success" variant="light">已揭晓</t-tag>
                <t-tag v-else-if="stage && index === revealedCount" size="small" theme="warning" variant="light">下一位</t-tag>
              </span>
              <t-radio-group v-model="entry.outcome" size="small" :disabled="busy || index < revealedCount">
                <t-radio-button value="safe">安全</t-radio-button>
                <t-radio-button value="danger">危险</t-radio-button>
                <t-radio-button value="farewell">暂别</t-radio-button>
              </t-radio-group>
              <span v-if="index >= revealedCount" class="stage-order-move">
                <t-button size="small" variant="text" :disabled="busy || index <= revealedCount"
                  @click="move(index, -1)">上移</t-button>
                <t-button size="small" variant="text" :disabled="busy || index >= draft.length - 1"
                  @click="move(index, 1)">下移</t-button>
              </span>
            </li>
          </ol>
          <div class="stage-config-actions">
            <t-button v-if="!stage" theme="primary" :disabled="disabled || busy" @click="confirmOpen = true">
              开启舞台揭晓
            </t-button>
            <template v-else>
              <t-button theme="primary" :disabled="disabled || busy || !dirty" @click="saveOrder">
                保存顺序与结果
              </t-button>
              <span class="stage-order-note">已揭晓的选手不能移动或修改。</span>
            </template>
            <t-button variant="outline" :disabled="busy" @click="refresh">刷新名单</t-button>
          </div>
        </div>
      </template>
      <template v-else>
        <p v-if="!error">本轮没有安全团以外的上台选手。</p>
        <t-button v-if="publishAllowed" variant="outline" @click="refresh">刷新名单</t-button>
      </template>
    </template>
    <p v-else>本轮喜爱度已完成揭晓。</p>
    <p v-if="error" class="stage-error" role="alert">{{ error }}</p>

    <t-dialog v-model:visible="confirmOpen" header="开启舞台揭晓"
      :confirm-btn="{ content: '开启舞台', loading: busy, disabled }" @confirm="open">
      <p>开启后，舞台会先显示 {{ draft.length }} 张背面卡片，再按下面的顺序逐位揭晓。</p>
      <p>每位选手揭晓后显示「安全」「危险」或「暂别舞台」。这里设置的是大屏文案，正式淘汰仍在淘汰工作台处理。</p>
    </t-dialog>
    <t-dialog v-model:visible="resetOpen" header="重新揭晓"
      :confirm-btn="{ content: '重新揭晓', theme: 'warning', loading: busy }" @confirm="resetReveal">
      <p>所有卡片会翻回背面，揭晓进度从头开始。</p>
      <p>已设置的揭晓顺序、安全/危险/暂别结果和舞台配色都会保留。</p>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import AudienceStageBoard from '../common/AudienceStageBoard.vue'
import {
  DEFAULT_STAGE_THEME, getAudienceStagePreview, runAudienceStage, saveAudienceStageTheme
} from '../../services/audienceStageService'
import { useSfRefresh } from '../../composables/useSfRefresh'
import type {
  AudienceRevealState, AudienceStageOutcome, AudienceStageState, AudienceStageTheme, AudienceVoteRankingItem
} from '../../types/performance'

type StageOutcome = AudienceStageOutcome
interface DraftEntry {
  playerId: string
  playerName: string
  outcome: StageOutcome
}

const props = defineProps<{
  roundId: string
  stage?: AudienceStageState
  rankings: AudienceVoteRankingItem[]
  theme?: AudienceStageTheme
  publishAllowed: boolean
  released: boolean
  disabled: boolean
}>()
const emit = defineEmits<{ update: [state: AudienceRevealState]; refresh: [] }>()
const draft = ref<DraftEntry[]>([])
const confirmOpen = ref(false)
const resetOpen = ref(false)
const busy = ref(false)
const loading = ref(false)
const error = ref('')
const revealedCount = computed(() => props.stage?.revealedCount ?? 0)
const nextPlayer = computed(() => props.stage?.players[props.stage.revealedCount])
const preview = computed<AudienceStageState>(() => ({
  revealedCount: 0,
  players: draft.value.map(entry => ({
    playerId: entry.playerId, playerName: entry.playerName, portraitVersion: null
  }))
}))
const stageSignature = computed(() => props.stage
  ? JSON.stringify([props.stage.revealedCount, props.stage.players.map(player => [player.playerId, player.outcome])])
  : '')
const dirty = computed(() => {
  if (!props.stage) return false
  const current = props.stage.players
  return current.length !== draft.value.length || draft.value.some((entry, index) =>
    entry.playerId !== current[index]?.playerId || entry.outcome !== (current[index]?.outcome ?? 'safe'))
})
const themeFields: { key: keyof AudienceStageTheme; label: string }[] = [
  { key: 'background', label: '整体背景' },
  { key: 'safe', label: '安全' },
  { key: 'danger', label: '危险' },
  { key: 'farewell', label: '暂别舞台' }
]
const themeDraft = ref<AudienceStageTheme>({ ...DEFAULT_STAGE_THEME })
const themeSource = computed(() => ({ ...DEFAULT_STAGE_THEME, ...props.theme }))
const themeSignature = computed(() => JSON.stringify([
  themeSource.value.background, themeSource.value.safe, themeSource.value.danger, themeSource.value.farewell
]))
const themeDirty = computed(() => themeDraft.value.background !== themeSource.value.background ||
  themeDraft.value.safe !== themeSource.value.safe ||
  themeDraft.value.danger !== themeSource.value.danger ||
  themeDraft.value.farewell !== themeSource.value.farewell)
let request = 0

watch(themeSignature, () => {
  themeDraft.value = { ...themeSource.value }
}, { immediate: true })

function applyStage(stage: AudienceStageState) {
  draft.value = stage.players.map(player => ({
    playerId: player.playerId || '',
    playerName: player.playerName || '未命名选手',
    outcome: player.outcome ?? 'safe'
  }))
}

watch(stageSignature, () => {
  if (props.stage) {
    loading.value = false
    applyStage(props.stage)
  } else {
    draft.value = []
  }
}, { immediate: true })

async function refresh() {
  const sequence = ++request
  if (props.stage || props.released || !props.publishAllowed) return
  loading.value = true
  error.value = ''
  try {
    const roster = await getAudienceStagePreview(props.roundId)
    if (sequence !== request) return
    const previous = new Map(draft.value.map(entry => [entry.playerId, entry.outcome]))
    draft.value = roster.map(player => ({
      playerId: player.playerId || '',
      playerName: player.playerName || '未命名选手',
      outcome: previous.get(player.playerId || '') ?? 'safe'
    }))
  } catch (reason) {
    if (sequence === request) error.value = reason instanceof Error ? reason.message : '读取上台名单失败'
  } finally {
    if (sequence === request) loading.value = false
  }
}

function stageEntries() {
  return draft.value.map(({ playerId, outcome }) => ({ playerId, outcome }))
}

async function run(operation: Parameters<typeof runAudienceStage>[1]) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    emit('update', await runAudienceStage(props.roundId, operation))
    confirmOpen.value = false
    resetOpen.value = false
    if (operation.action === 'configure') MessagePlugin.success('揭晓顺序与结果已保存')
    if (operation.action === 'reset') MessagePlugin.success('已重置揭晓进度')
  } catch (reason) {
    confirmOpen.value = false
    resetOpen.value = false
    emit('refresh')
    if (operation.action === 'open') await refresh()
    error.value = reason instanceof Error ? reason.message : '舞台揭晓失败'
  } finally {
    busy.value = false
  }
}

function setThemeColor(key: keyof AudienceStageTheme, event: Event) {
  const value = (event.target as HTMLInputElement).value
  themeDraft.value = { ...themeDraft.value, [key]: value }
}

function resetTheme() {
  themeDraft.value = { ...DEFAULT_STAGE_THEME }
}

async function persistTheme() {
  if (!themeDirty.value) return true
  busy.value = true
  error.value = ''
  try {
    emit('update', await saveAudienceStageTheme(props.roundId, themeDraft.value))
    return true
  } catch (reason) {
    emit('refresh')
    error.value = reason instanceof Error ? reason.message : '保存舞台配色失败'
    return false
  } finally {
    busy.value = false
  }
}

async function saveTheme() {
  if (busy.value || !themeDirty.value) return
  if (await persistTheme()) MessagePlugin.success('舞台配色已保存')
}

function move(index: number, delta: number) {
  const target = index + delta
  if (target < revealedCount.value || target >= draft.value.length) return
  const entries = draft.value
  ;[entries[index], entries[target]] = [entries[target], entries[index]]
}

// 本轮个人喜爱度从高到低：已揭晓的选手保持原位，只重排剩余选手。
function sortByPopularity() {
  if (busy.value || !props.rankings.length || revealedCount.value >= draft.value.length) return
  const order = new Map([...props.rankings]
    .sort((left, right) => right.votes - left.votes || left.rank - right.rank)
    .map((row, index) => [row.playerId, index]))
  const revealed = draft.value.slice(0, revealedCount.value)
  const rest = draft.value.slice(revealedCount.value).sort((left, right) => {
    const leftOrder = order.get(left.playerId)
    const rightOrder = order.get(right.playerId)
    if (leftOrder === undefined && rightOrder === undefined) {
      return left.playerName.localeCompare(right.playerName, 'zh-CN')
    }
    if (leftOrder === undefined) return 1
    if (rightOrder === undefined) return -1
    return leftOrder - rightOrder
  })
  draft.value = [...revealed, ...rest]
}

async function open() {
  if (props.disabled || props.stage || !draft.value.length) return
  if (!await persistTheme()) return
  await run({ action: 'open', players: stageEntries() })
}

function saveOrder() {
  if (!props.stage || !dirty.value || props.disabled) return
  void run({ action: 'configure', players: stageEntries() })
}

function resetReveal() {
  if (!props.stage || props.stage.revealedCount === 0 || props.released) return
  void run({ action: 'reset' })
}

async function publishNext() {
  if (!props.stage || !nextPlayer.value || busy.value) return
  if (!await persistTheme()) return
  const index = props.stage.revealedCount
  if (!dirty.value) return run({ action: 'next', index })
  busy.value = true
  error.value = ''
  try {
    emit('update', await runAudienceStage(props.roundId, { action: 'configure', players: stageEntries() }))
  } catch (reason) {
    emit('refresh')
    error.value = reason instanceof Error ? reason.message : '保存顺序与结果失败'
    busy.value = false
    return
  }
  busy.value = false
  await run({ action: 'next', index })
}

watch(() => props.publishAllowed, refresh, { immediate: true })
useSfRefresh(refresh, /\/(?:audience-vote\/(?:reveal-portrait|generate)|performance\/safe-teams)(?:\/|\?|$)/)
</script>

<style scoped>
.stage-control { display: grid; min-width: 0; gap: 12px; }
.stage-note { margin: 0; }
.stage-config { max-width: 720px; padding-block: 4px; }
.stage-config-head h3 { margin: 0; font-size: 15px; }
.stage-config-title { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.stage-config-head p { margin: 6px 0 12px; color: var(--td-text-color-secondary); font-size: 13px; }
.stage-theme { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-bottom: 12px; }
.stage-theme-field { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; }
.stage-theme-field input[type='color'] {
  width: 34px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--td-component-stroke);
  border-radius: 6px;
  background: none;
  cursor: pointer;
}
.stage-order {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 420px;
  overflow-y: auto;
}
.stage-order-row {
  display: grid;
  grid-template-columns: 28px minmax(80px, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--td-component-stroke);
  border-radius: 8px;
  background: var(--td-bg-color-container);
}
.stage-order-row.is-revealed { opacity: .62; }
.stage-order-row.is-next { border-color: var(--td-warning-color); box-shadow: 0 0 0 1px var(--td-warning-color); }
.stage-order-index {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--td-bg-color-secondarycontainer);
  font-size: 12px;
  font-weight: 700;
}
.stage-order-name { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.stage-order-move { display: flex; white-space: nowrap; }
.stage-config-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 12px; }
.stage-order-note { color: var(--td-text-color-secondary); font-size: 12px; }
.stage-error { color: var(--td-error-color); margin: 0; }
</style>
