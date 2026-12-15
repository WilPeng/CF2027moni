<template>
  <div class="stage-control">
    <RoundSections v-if="stageSections.length > 1" :model-value="stage?.id ?? 'new'"
      :sections="stageSections" label="舞台场次" @update:model-value="selectStage" />
    <ol v-if="canOperate && (!stage || isCurrent)" class="stage-steps" aria-label="舞台控制步骤">
      <li v-for="(item, index) in steps" :key="item.key" :aria-current="activeStep === item.key ? 'step' : undefined"
        :class="{ 'step-done': activeStepIndex > index }">
        <span>{{ index + 1 }}</span><strong>{{ item.label }}</strong>
      </li>
    </ol>

    <section v-if="activeStep === 'cast'" class="stage-content" aria-labelledby="cast-title">
      <div class="stage-heading">
        <div><h3 id="cast-title" ref="stepHeading" tabindex="-1">上台名单</h3><p>已选 {{ draft.length }} 人 · 本场可选 {{ availableCandidates.length }} 人</p></div>
        <label v-if="!stage" class="stage-field">
          舞台名称 <input v-model="title" maxlength="80" :placeholder="defaultTitle" :disabled="busy" />
        </label>
      </div>
      <t-loading v-if="loading" text="正在读取上台名单…" />
      <fieldset v-else class="stage-cast" :disabled="busy">
        <legend class="sr-only">选择上台选手</legend>
        <div class="stage-bulk">
          <t-button theme="primary" variant="outline" :disabled="busy || !hasUnselected"
            @click="selectAll">全选所有人</t-button>
          <t-button variant="text" :disabled="busy || draft.length <= revealedCount" @click="clearSelection">
            {{ stage ? '清除待揭晓选手' : '清空已选' }}
          </t-button>
          <span v-if="unavailableCount">{{ unavailableCount }} 人已在其他场次或锁定为整团上台</span>
        </div>
        <div class="stage-filters">
          <label class="stage-field">
            搜索姓名 <input v-model="search" type="search" placeholder="输入选手姓名" />
          </label>
          <label class="stage-field">
            按团筛选
            <select v-model="teamFilter">
              <option value="">全部团</option>
              <option v-for="[key, label] in teams" :key="key" :value="key">{{ label }}</option>
            </select>
          </label>
          <t-button v-if="teamFilter" size="small" variant="outline" :disabled="busy || !groupHasUnselected"
            @click="addTeam">全选该团</t-button>
          <t-button v-if="teamFilter" size="small" variant="text" :disabled="busy || !groupHasRemovable"
            @click="removeTeam">移除该团</t-button>
          <t-button size="small" variant="text" :disabled="busy" @click="refresh">刷新名单</t-button>
        </div>
        <div v-if="visibleCandidates.length" class="stage-cast-list">
          <label v-for="player in visibleCandidates" :key="player.playerId"
            :class="{ 'cast-selected': selectedPlayers.has(player.playerId) }">
            <input type="checkbox" :checked="selectedPlayers.has(player.playerId)"
              :disabled="lockedPlayers.has(player.playerId)" @change="togglePlayer(player)" />
            <span>{{ player.playerName }}<small>{{ lockedPlayers.has(player.playerId) ? '已揭晓' : player.teamName || '未组队' }}</small></span>
          </label>
        </div>
        <p v-else role="status">{{ availableCandidates.length ? '没有符合当前筛选的选手。' : '本场暂无可选的上台选手。' }}</p>
      </fieldset>
    </section>

    <section v-else-if="activeStep === 'order'" class="stage-content" aria-labelledby="order-title">
      <div class="stage-heading">
        <div>
          <h3 id="order-title" ref="stepHeading" tabindex="-1">揭晓顺序与结果</h3>
          <p>{{ castLocked ? '名单和结果已由赛制锁定，可调整待揭晓顺序。' : '按列表从上到下揭晓。可拖动调序，也可用每行的排序按钮。' }}</p>
        </div>
        <t-button size="small" variant="outline" :disabled="busy || !rankings.length || draft.length - revealedCount < 2"
          @click="sortByPopularity">按喜爱度从高到低排</t-button>
      </div>
      <ol class="stage-order">
        <li v-for="(entry, index) in draft" :key="entry.playerId" class="stage-order-row"
          :draggable="!busy && index >= revealedCount"
          @dragstart="startDrag($event, index)" @dragover.prevent @drop.prevent="dropAt(index)" @dragend="dragIndex = null"
          :class="{ 'is-revealed': index < revealedCount }">
          <span class="stage-order-index">{{ index + 1 }}</span>
          <span class="stage-order-name">
            {{ entry.playerName }}
            <t-tag v-if="index < revealedCount" size="small" theme="success" variant="light">已揭晓</t-tag>
          </span>
          <span v-if="castLocked || index < revealedCount" :data-outcome="entry.outcome" class="outcome-label">
            {{ outcomeLabels[entry.outcome] }}
          </span>
          <t-radio-group v-else v-model="entry.outcome" size="small" :disabled="busy" :aria-label="entry.playerName + '的结果'">
            <t-radio-button value="safe">安全</t-radio-button>
            <t-radio-button value="danger">危险</t-radio-button>
            <t-radio-button value="farewell">暂别</t-radio-button>
          </t-radio-group>
          <span v-if="index >= revealedCount" class="stage-order-move">
            <t-button v-if="index > revealedCount" size="small" variant="text" :disabled="busy"
              @click="move(index, revealedCount - index)">{{ stage ? '排下一位' : '置顶' }}</t-button>
            <t-button size="small" variant="text" :disabled="busy || index <= revealedCount"
              :aria-label="'上移 ' + entry.playerName" @click="move(index, -1)">上移</t-button>
            <t-button size="small" variant="text" :disabled="busy || index >= draft.length - 1"
              :aria-label="'下移 ' + entry.playerName" @click="move(index, 1)">下移</t-button>
          </span>
        </li>
      </ol>
    </section>

    <section v-else-if="activeStep === 'review'" class="stage-content" aria-labelledby="review-title">
      <div class="stage-heading">
        <div>
          <h3 id="review-title" ref="stepHeading" tabindex="-1">{{ stage ? '核对调整' : '开场核对' }}</h3>
          <p>{{ stage?.title || title.trim() || defaultTitle }} · 共 {{ draft.length }} 人</p>
        </div>
        <div class="outcome-counts">
          <span v-for="item in outcomeCounts" :key="item.key" :data-outcome="item.key" class="outcome-label">
            {{ item.label }} {{ item.count }}
          </span>
        </div>
      </div>
      <ol class="stage-review-list" aria-label="本场揭晓顺序">
        <li v-for="(entry, index) in draft" :key="entry.playerId">
          <span>{{ index + 1 }}. {{ entry.playerName }}</span>
          <span :data-outcome="entry.outcome" class="outcome-label">{{ outcomeLabels[entry.outcome] }}</span>
        </li>
      </ol>
      <p v-if="!stage" class="stage-note">开启后，选手端会立即看到本场舞台。</p>
      <p v-else-if="draft.length === revealedCount" class="stage-note">待揭晓名单已清空，保存后本场结束。</p>
      <details class="stage-settings">
        <summary>大屏预览与配色</summary>
        <div class="stage-theme">
          <label v-for="field in themeFields" :key="field.key">
            <input type="color" :value="themeDraft[field.key]" :disabled="busy" @input="setThemeColor(field.key, $event)" />
            {{ field.label }}
          </label>
          <t-button size="small" variant="text" :disabled="busy" @click="resetTheme">恢复默认配色</t-button>
        </div>
        <AudienceStageBoard :state="preview" :round-id="roundId" preview :theme="themeDraft" />
      </details>
    </section>

    <section v-else-if="stage" class="stage-content" aria-label="现场揭晓">
      <AudienceStageBoard :key="stage.id" :state="stage" :round-id="roundId" :theme="themeSource">
        <template #fullscreen-controls>
          <t-button v-if="canOperate && isCurrent && nextPlayer && !stageLocked" theme="primary" :loading="busy"
            @click="publishNext">揭晓 {{ nextPlayer.playerName }}</t-button>
        </template>
      </AudienceStageBoard>
    </section>
    <div v-else-if="plannedStep" class="stage-actions">
      <p class="stage-note">本轮按预设顺序执行，请从当前淘汰步骤安排上台。</p>
      <t-button theme="primary" @click="emit('reviewResults')">前往当前淘汰步骤</t-button>
    </div>
    <p v-else-if="!publishAllowed" class="stage-note">开启本轮舞台后可安排上台名单。</p>
    <p v-else class="stage-note">当前可查看已开放的舞台。</p>

    <p v-if="error" class="stage-error" role="alert">{{ error }}</p>
    <footer v-if="canOperate && (!stage || isCurrent) && (!plannedStep || stage)" class="stage-actions" aria-label="当前步骤操作">
      <div class="stage-action-summary" aria-live="polite">
        <template v-if="activeStep === 'live' && nextPlayer">
          <strong>下一位 · {{ nextPlayer.playerName }}</strong>
          <span v-if="nextPlayer.outcome">{{ outcomeLabels[nextPlayer.outcome] }}</span>
        </template>
        <strong v-else-if="activeStep === 'live'">本场揭晓完成</strong>
        <strong v-else>本场已选 {{ draft.length }} 人</strong>
      </div>
      <div class="stage-action-buttons">
        <t-button v-if="activeStep === 'cast' && stage" variant="text" :disabled="busy" @click="cancelEdit">取消调整</t-button>
        <t-button v-if="activeStep === 'order' || activeStep === 'review'" variant="outline" :disabled="busy" @click="goBack">
          {{ activeStep === 'order' && castLocked ? '取消调整' : '上一步' }}
        </t-button>
        <t-button v-if="activeStep === 'cast'" theme="primary" :disabled="busy || !draft.length"
          @click="goToStep('order')">下一步 · 排顺序</t-button>
        <t-button v-else-if="activeStep === 'order'" theme="primary" :disabled="busy || !draft.length"
          @click="goToStep('review')">下一步 · 核对</t-button>
        <t-button v-else-if="activeStep === 'review'" theme="primary" :loading="busy" :disabled="!draft.length"
          @click="commitReview">{{ stage ? '保存并回到现场' : '开启舞台揭晓' }}</t-button>
        <template v-else>
          <t-button v-if="nextPlayer && !stageLocked" variant="outline" :disabled="busy" @click="goToStep(castLocked ? 'order' : 'cast')">
            调整待揭晓
          </t-button>
          <t-button v-if="revealedCount > 0 && !stageLocked" variant="text" :disabled="busy" @click="resetOpen = true">重新揭晓</t-button>
          <t-button v-if="nextPlayer && !stageLocked" theme="primary" :loading="busy" @click="publishNext">揭晓 {{ nextPlayer.playerName }}</t-button>
          <template v-else>
            <t-button v-if="!plannedStep" variant="outline" :disabled="busy" @click="selectStage('new')">准备下一场</t-button>
            <t-button theme="primary" :disabled="busy" @click="emit('reviewResults')">
              {{ plannedStep ? '返回当前淘汰步骤' : '前往淘汰确认' }}
            </t-button>
          </template>
        </template>
      </div>
    </footer>

    <t-dialog v-model:visible="resetOpen" header="重新揭晓"
      :confirm-btn="{ content: '重新揭晓', theme: 'warning', loading: busy }" @confirm="resetReveal">
      <p>本场结果将从第一位重新揭晓。当前名单、顺序和结果设置都会保留。</p>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import AudienceStageBoard from '../common/AudienceStageBoard.vue'
import RoundSections from '../common/RoundSections.vue'
import {
  DEFAULT_STAGE_THEME, getAudienceStagePreview, runAudienceStage, saveAudienceStageTheme
} from '../../services/audienceStageService'
import { useSfRefresh } from '../../composables/useSfRefresh'
import type {
  AudienceRevealState, AudienceStageCandidate, AudienceStageOutcome, AudienceStageState, AudienceStageTheme,
  AudienceVoteRankingItem
} from '../../types/performance'

type StageStep = 'cast' | 'order' | 'review' | 'live'
interface DraftEntry {
  playerId: string
  playerName: string
  outcome: AudienceStageOutcome
}

const props = defineProps<{
  roundId: string
  stages: AudienceStageState[]
  rankings: AudienceVoteRankingItem[]
  theme?: AudienceStageTheme
  publishAllowed: boolean
  released: boolean
  disabled: boolean
  reservedIds?: string[]
  plannedStep?: boolean
  lockedStageIds?: string[]
}>()
const emit = defineEmits<{ update: [state: AudienceRevealState]; refresh: []; reviewResults: [] }>()
const steps: { key: StageStep; label: string }[] = [
  { key: 'cast', label: '选名单' },
  { key: 'order', label: '排序与结果' },
  { key: 'review', label: '核对' },
  { key: 'live', label: '现场揭晓' }
]
const outcomeLabels: Record<AudienceStageOutcome, string> = { safe: '安全', danger: '危险', farewell: '暂别舞台' }
const step = ref<StageStep>('cast')
const stepHeading = ref<HTMLHeadingElement | null>(null)
const selectedId = ref<string | null>(null)
const title = ref('')
const teamFilter = ref('')
const search = ref('')
const dragIndex = ref<number | null>(null)
const candidates = ref<AudienceStageCandidate[]>([])
const newDraft = ref<DraftEntry[]>([])
const stageDraft = ref<DraftEntry[]>([])
const resetOpen = ref(false)
const busy = ref(false)
const loading = ref(false)
const error = ref('')
const latestStage = computed(() => props.stages[props.stages.length - 1])
const latestLive = computed(() => Boolean(latestStage.value &&
  latestStage.value.revealedCount < latestStage.value.players.length))
watch(() => latestStage.value?.id, id => {
  if (id && latestLive.value) selectedId.value = id
})
const stage = computed(() => selectedId.value === 'new' && !latestLive.value && !props.plannedStep
  ? undefined
  : props.stages.find(item => item.id === selectedId.value) ?? latestStage.value)
const stageSections = computed(() => [
  ...props.stages.map(item => ({ key: item.id, label: item.title })),
  ...(!props.released && !latestLive.value && !props.plannedStep && props.publishAllowed ? [{ key: 'new', label: '新场草稿' }] : [])
])
const isCurrent = computed(() => stage.value?.id === latestStage.value?.id)
const castLocked = computed(() => !!(stage.value?.ruleTeamId || stage.value?.lockedCast))
const stageLocked = computed(() => !!stage.value && props.lockedStageIds?.includes(stage.value.id))
const canOperate = computed(() => props.publishAllowed && !props.released && !props.disabled)
const nextStageId = computed(() => `stage-${props.stages.length + 1}`)
const defaultTitle = computed(() => `第 ${props.stages.length + 1} 场`)
const revealedCount = computed(() => stage.value?.revealedCount ?? 0)
const nextPlayer = computed(() => stage.value?.players[revealedCount.value])
const activeStep = computed<StageStep>(() =>
  !canOperate.value || stageLocked.value || (!stage.value && props.plannedStep) ||
  (stage.value && (!isCurrent.value || !nextPlayer.value)) ? 'live' : step.value)
const activeStepIndex = computed(() => steps.findIndex(item => item.key === activeStep.value))
const draft = computed({
  get: () => (stage.value ? stageDraft.value : newDraft.value),
  set: (entries: DraftEntry[]) => {
    if (stage.value) stageDraft.value = entries
    else newDraft.value = entries
  }
})
const selectedPlayers = computed(() => new Set(draft.value.map(entry => entry.playerId)))
const lockedPlayers = computed(() => new Set(stage.value?.players.slice(0, revealedCount.value).map(player => player.playerId)))
const teamKey = (player: AudienceStageCandidate) => player.teamId ? `team:${player.teamId}` : 'ungrouped'
const teams = computed(() => [...new Map(candidates.value.map(player => [
  teamKey(player), player.teamName || (player.teamId ? '未命名队伍' : '未组队')
])).entries()].sort((left, right) => left[1].localeCompare(right[1], 'zh-CN')))
const unavailablePlayers = computed(() => new Set([
  ...(props.reservedIds ?? []),
  ...props.stages.filter(item => item.id !== stage.value?.id).flatMap(item =>
    item.players.flatMap(player => player.playerId ? [player.playerId] : []))
]))
const availableCandidates = computed(() => candidates.value.filter(player =>
  !unavailablePlayers.value.has(player.playerId) || lockedPlayers.value.has(player.playerId)))
const unavailableCount = computed(() => candidates.value.length - availableCandidates.value.length)
const hasUnselected = computed(() => availableCandidates.value.some(player => !selectedPlayers.value.has(player.playerId)))
const groupCandidates = computed(() => availableCandidates.value.filter(player => !teamFilter.value || teamKey(player) === teamFilter.value))
const visibleCandidates = computed(() => groupCandidates.value.filter(player => player.playerName.includes(search.value.trim())))
const groupHasUnselected = computed(() => groupCandidates.value.some(player => !selectedPlayers.value.has(player.playerId)))
const groupHasRemovable = computed(() => groupCandidates.value.some(player =>
  selectedPlayers.value.has(player.playerId) && !lockedPlayers.value.has(player.playerId)))
const preview = computed<AudienceStageState>(() => ({
  id: stage.value?.id ?? nextStageId.value,
  title: stage.value?.title ?? (title.value.trim() || defaultTitle.value),
  revealedCount: revealedCount.value,
  showCast: stage.value?.showCast,
  players: draft.value.map((entry, index) => ({
    playerId: entry.playerId, playerName: entry.playerName, portraitVersion: null,
    outcome: index < revealedCount.value ? entry.outcome : undefined
  }))
}))
const outcomeCounts = computed(() => themeFields.filter(field => field.key !== 'background').map(field => ({
  ...field, count: draft.value.filter(entry => entry.outcome === field.key).length
})))
const stageSignature = computed(() => stage.value
  ? JSON.stringify([stage.value.id, stage.value.revealedCount, stage.value.players.map(player => [player.playerId, player.outcome])])
  : '')
const dirty = computed(() => {
  if (!stage.value) return false
  const current = stage.value.players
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
  stageDraft.value = stage.players.map(player => ({
    playerId: player.playerId || '',
    playerName: player.playerName || '未命名选手',
    outcome: player.outcome ?? 'safe'
  }))
}

watch(stageSignature, () => {
  if (stage.value) applyStage(stage.value)
}, { immediate: true })

watch(() => stage.value?.id, id => {
  step.value = id ? 'live' : 'cast'
  teamFilter.value = ''
  search.value = ''
  error.value = ''
}, { immediate: true })

watch(unavailablePlayers, ids => {
  newDraft.value = newDraft.value.filter(entry => !ids.has(entry.playerId))
})

async function goToStep(next: StageStep) {
  step.value = next
  await nextTick()
  stepHeading.value?.focus()
}

function selectStage(id: string) {
  if (busy.value) return
  selectedId.value = id
}

function cancelEdit() {
  if (!stage.value) return
  applyStage(stage.value)
  themeDraft.value = { ...themeSource.value }
  void goToStep('live')
}

function goBack() {
  if (activeStep.value === 'review') void goToStep('order')
  else if (castLocked.value) cancelEdit()
  else void goToStep('cast')
}

async function refresh() {
  const sequence = ++request
  if (props.released || !props.publishAllowed) return
  loading.value = !candidates.value.length
  error.value = ''
  try {
    const roster = await getAudienceStagePreview(props.roundId)
    if (sequence !== request) return
    candidates.value = roster
    if (teamFilter.value && !teams.value.some(([key]) => key === teamFilter.value)) teamFilter.value = ''
  } catch (reason) {
    if (sequence === request) error.value = reason instanceof Error ? reason.message : '读取上台名单失败'
  } finally {
    if (sequence === request) loading.value = false
  }
}

function addPlayers(players: AudienceStageCandidate[]) {
  draft.value = draft.value.concat(players.filter(player => !selectedPlayers.value.has(player.playerId))
    .map(({ playerId, playerName }) => ({ playerId, playerName, outcome: 'safe' as const })))
}

function selectAll() {
  addPlayers(availableCandidates.value)
  teamFilter.value = ''
  search.value = ''
}

function clearSelection() {
  draft.value = draft.value.slice(0, revealedCount.value)
}

function togglePlayer(player: AudienceStageCandidate) {
  if (lockedPlayers.value.has(player.playerId)) return
  if (selectedPlayers.value.has(player.playerId)) {
    draft.value = draft.value.filter(entry => entry.playerId !== player.playerId)
  } else {
    addPlayers([player])
  }
}

function addTeam() {
  if (!stage.value && !title.value.trim() && !draft.value.length && groupCandidates.value[0]?.teamName) {
    title.value = groupCandidates.value[0].teamName.slice(0, 80)
  }
  addPlayers(groupCandidates.value)
}

function removeTeam() {
  const removable = new Set(groupCandidates.value.filter(player => !lockedPlayers.value.has(player.playerId))
    .map(player => player.playerId))
  draft.value = draft.value.filter(entry => !removable.has(entry.playerId))
}

function stageEntries() {
  return draft.value.map(({ playerId, outcome }) => ({ playerId, outcome }))
}

async function run(operation: Parameters<typeof runAudienceStage>[2], stageId: string) {
  if (busy.value) return false
  busy.value = true
  error.value = ''
  try {
    const state = await runAudienceStage(props.roundId, stageId, operation)
    if (operation.action === 'open') {
      selectedId.value = stageId
      newDraft.value = []
      title.value = ''
    }
    emit('update', state)
    resetOpen.value = false
    if (operation.action === 'configure') MessagePlugin.success('舞台名单与揭晓设置已保存')
    if (operation.action === 'reset') MessagePlugin.success('已重置揭晓进度')
    return true
  } catch (reason) {
    resetOpen.value = false
    emit('refresh')
    if (operation.action === 'open') await refresh()
    error.value = reason instanceof Error ? reason.message : '舞台揭晓失败'
    return false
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

function move(index: number, delta: number) {
  const target = index + delta
  if (index < revealedCount.value || target < revealedCount.value || target >= draft.value.length || busy.value || props.disabled) return
  const entry = draft.value[index]
  if (!entry) return
  draft.value.splice(index, 1)
  draft.value.splice(target, 0, entry)
}

function startDrag(event: DragEvent, index: number) {
  dragIndex.value = index
  event.dataTransfer?.setData('text/plain', draft.value[index]?.playerName || '')
}

function dropAt(index: number) {
  if (dragIndex.value === null) return
  move(dragIndex.value, index - dragIndex.value)
  dragIndex.value = null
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

async function commitReview() {
  if (!canOperate.value || stageLocked.value || busy.value || !draft.value.length) return
  const current = stage.value
  const players = stageEntries()
  if (!await persistTheme()) return
  if (current) {
    if (!isCurrent.value) return
    if (!dirty.value || await run({ action: 'configure', players }, current.id)) await goToStep('live')
  } else if (!latestLive.value && !props.plannedStep) {
    await run({ action: 'open', title: title.value, players }, nextStageId.value)
  }
}

function resetReveal() {
  if (!canOperate.value || stageLocked.value || !stage.value || !isCurrent.value || stage.value.revealedCount === 0) return
  void run({ action: 'reset' }, stage.value.id)
}

async function publishNext() {
  const current = stage.value
  if (!current || !isCurrent.value || !nextPlayer.value || busy.value || !canOperate.value || stageLocked.value) return
  await run({ action: 'next', index: current.revealedCount }, current.id)
}

watch(() => props.publishAllowed, refresh, { immediate: true })
useSfRefresh(refresh, /\/audience-vote\/generate(?:\/|\?|$)/)
</script>

<style scoped>
.stage-control { display: grid; min-width: 0; gap: 16px; }
.stage-note { margin: 0; }
.stage-steps {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
  list-style: none;
  margin: 0;
  padding: 5px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-muted);
}
.stage-steps li {
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 7px;
  padding: 8px 4px;
  border-radius: 6px;
  color: var(--ink-muted);
  font-size: .85rem;
}
.stage-steps li span {
  display: grid;
  place-items: center;
  width: 21px;
  height: 21px;
  flex: none;
  border-radius: 50%;
  background: var(--surface);
}
.stage-steps li[aria-current='step'] {
  background: var(--td-brand-color-light);
  color: var(--td-brand-color-active);
}
.stage-steps li[aria-current='step'] span { background: var(--td-brand-color); color: var(--td-font-white-1); }
.stage-steps .step-done { color: var(--ink); }
.stage-content {
  display: grid;
  align-content: start;
  gap: 14px;
  min-width: 0;
  min-height: clamp(260px, 43dvh, 360px);
}
.stage-heading, .stage-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.stage-heading h3 { margin: 0; }
.stage-heading p { margin: 4px 0 0; font-size: .88rem; }
.stage-field { display: grid; gap: 4px; font-size: .85rem; }
.stage-field input, .stage-field select {
  max-width: 100%;
  min-height: 34px;
  padding: 5px 8px;
  background: var(--surface);
  color: inherit;
  border: 1px solid var(--line);
  border-radius: 6px;
}
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.stage-cast { display: grid; gap: 12px; min-width: 0; margin: 0; padding: 0; border: 0; }
.stage-bulk, .stage-filters, .stage-theme, .stage-action-buttons, .outcome-counts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.stage-bulk {
  background: var(--surface-muted);
  padding: 9px;
  border-radius: 8px;
}
.stage-bulk span { color: var(--ink-muted); font-size: .82rem; }
.stage-filters { align-items: end; }
.stage-cast-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(150px, 100%), 1fr));
  gap: 6px;
  max-height: 340px;
  overflow: auto;
  padding: 2px;
}
.stage-cast-list label {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 44px;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: 7px;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.stage-cast-list .cast-selected { border-color: var(--td-brand-color-focus); background: var(--td-brand-color-light); }
.stage-cast-list small { display: block; color: var(--ink-muted); }
.stage-settings { padding: 10px; border: 1px solid var(--line); border-radius: 8px; }
.stage-settings summary { cursor: pointer; }
.stage-theme { margin-block: 12px; }
.stage-theme label { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; }
.stage-theme input[type='color'] {
  width: 34px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--td-component-stroke);
  border-radius: 6px;
  background: none;
  cursor: pointer;
}
.stage-order, .stage-review-list {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 420px;
  overflow-y: auto;
}
.stage-order-row, .stage-review-list li {
  display: grid;
  grid-template-columns: 28px minmax(80px, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--td-component-stroke);
  border-radius: 8px;
  background: var(--td-bg-color-container);
}
.stage-order-row[draggable='true'] { cursor: grab; }
.stage-order-row.is-revealed { background: var(--surface-muted); }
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
.stage-order-move { display: flex; flex-wrap: wrap; }
.stage-review-list { max-height: 300px; }
.stage-review-list li { grid-template-columns: minmax(0, 1fr) auto; }
.outcome-label { width: fit-content; padding: 2px 7px; border-radius: 5px; background: var(--surface-muted); font-size: .82rem; }
.outcome-label[data-outcome='safe'] { color: var(--td-success-color); }
.outcome-label[data-outcome='danger'] { color: var(--td-warning-color); }
.outcome-label[data-outcome='farewell'] { color: var(--td-error-color); }
.stage-actions {
  position: sticky;
  bottom: 0;
  z-index: 3;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  box-shadow: var(--depth);
}
.stage-action-summary { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: .85rem; }
.stage-action-summary span { color: var(--ink-muted); }
.stage-action-buttons { margin-inline-start: auto; }
.stage-error { color: var(--td-error-color); margin: 0; }
@media (max-width: 760px) {
  .stage-order-row { grid-template-columns: 24px minmax(80px, 1fr) auto; gap: 5px; }
  .stage-order-move { grid-column: 2 / -1; }
}
@media (max-width: 480px) {
  .stage-steps li { flex-direction: column; font-size: .75rem; }
  .stage-order-row { grid-template-columns: 24px minmax(0, 1fr); }
  .stage-order-row :is(.t-radio-group, .outcome-label) { grid-column: 2; }
}
</style>
