<template>
  <div class="stage-control">
    <RoundSections v-if="stageSections.length > 1" :model-value="stage?.id ?? 'new'"
      :sections="stageSections" label="舞台场次" @update:model-value="selectedId = $event" />
    <AudienceStageBoard v-if="stage" :state="stage" :round-id="roundId" :theme="themeDraft">
      <t-button v-if="isCurrent && nextPlayer && !released" theme="primary" :loading="busy"
        :disabled="disabled || draft.length <= revealedCount" @click="publishNext">
        揭晓 {{ draft[revealedCount]?.playerName ?? nextPlayer.playerName }}
      </t-button>
      <t-button v-if="isCurrent && !released && revealedCount > 0" variant="outline" :disabled="busy || disabled"
        @click="resetOpen = true">
        重新揭晓
      </t-button>
    </AudienceStageBoard>

    <template v-if="!released && (!stage || (isCurrent && nextPlayer))">
      <p v-if="!publishAllowed" class="stage-note">公布公演总榜后即可开启舞台。</p>
      <t-loading v-else-if="loading" text="正在读取上台名单…" />
      <template v-else-if="candidates.length">
        <div class="stage-config">
          <label v-if="!stage" class="stage-title-field">
            舞台名称
            <input v-model="title" maxlength="80" :placeholder="defaultTitle" :disabled="busy" />
          </label>
          <fieldset v-if="!stage?.ruleTeamId" class="stage-cast" :disabled="busy || disabled">
            <legend>上台选手 · 已选 {{ draft.length }} 人</legend>
            <div class="stage-cast-actions">
              <label>
                搜索选手
                <input v-model="search" type="search" placeholder="输入姓名" />
              </label>
              <label>
                按团筛选
                <select v-model="teamFilter">
                  <option value="">全部选手</option>
                  <option v-for="[key, label] in teams" :key="key" :value="key">{{ label }}</option>
                </select>
              </label>
              <t-button v-if="teamFilter" size="small" variant="outline" :disabled="!groupHasUnselected"
                @click="addTeam">整团加入</t-button>
              <t-button v-if="teamFilter" size="small" variant="text" :disabled="!groupHasRemovable"
                @click="removeTeam">移除该团待揭晓选手</t-button>
              <t-button size="small" variant="text" @click="refresh">刷新名单</t-button>
            </div>
            <div class="stage-cast-list">
              <label v-for="player in visibleCandidates" :key="player.playerId">
                <input type="checkbox" :checked="selectedPlayers.has(player.playerId)"
                  :disabled="lockedPlayers.has(player.playerId)" @change="togglePlayer(player)" />
                <span>{{ player.playerName }}<small>{{ player.teamName || '未组队' }}</small></span>
              </label>
            </div>
          </fieldset>
          <p v-if="!draft.length" class="stage-note">勾选选手后可设置揭晓顺序与结果。</p>
        </div>
        <AudienceStageBoard v-if="!stage && draft.length" :state="preview" :round-id="roundId" preview :theme="themeDraft" />
        <div v-if="draft.length" class="stage-config">
          <div class="stage-config-head">
            <div class="stage-config-title">
              <h3>揭晓顺序与结果</h3>
              <t-button size="small" variant="outline"
                :disabled="busy || !rankings.length || revealedCount >= draft.length"
                @click="sortByPopularity">
                按本轮喜爱度从高到低排序
              </t-button>
            </div>
            <p>{{ stage?.ruleTeamId ? '整团已上台。可拖动或用按钮调整待揭晓顺序，结果按赛制锁定。' : '拖动选手或用按钮调整顺序。也可以直接把选手排到下一位。' }}</p>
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
              :draggable="!busy && !disabled && index >= revealedCount"
              @dragstart="startDrag($event, index)" @dragover.prevent @drop.prevent="dropAt(index)" @dragend="dragIndex = null"
              :class="{ 'is-revealed': index < revealedCount, 'is-next': stage && index === revealedCount }">
              <span class="stage-order-index">{{ index + 1 }}</span>
              <span class="stage-order-name">
                {{ entry.playerName }}
                <t-tag v-if="index < revealedCount" size="small" theme="success" variant="light">已揭晓</t-tag>
                <t-tag v-else-if="stage && index === revealedCount" size="small" theme="warning" variant="light">下一位</t-tag>
              </span>
              <t-radio-group v-model="entry.outcome" size="small" :disabled="busy || disabled || !!stage?.ruleTeamId || index < revealedCount">
                <t-radio-button value="safe">安全</t-radio-button>
                <t-radio-button value="danger">危险</t-radio-button>
                <t-radio-button value="farewell">暂别</t-radio-button>
              </t-radio-group>
              <span v-if="index >= revealedCount" class="stage-order-move">
                <t-button v-if="index > revealedCount" size="small" variant="text" :disabled="busy || disabled"
                  @click="move(index, revealedCount - index)">排下一位</t-button>
                <t-button size="small" variant="text" :disabled="busy || disabled || index <= revealedCount"
                  @click="move(index, -1)">上移</t-button>
                <t-button size="small" variant="text" :disabled="busy || disabled || index >= draft.length - 1"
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
                保存名单、顺序与结果
              </t-button>
              <span class="stage-order-note">已揭晓的选手不能移动或修改。</span>
            </template>
          </div>
        </div>
      </template>
      <template v-else>
        <p v-if="!error">本轮暂无可选的上台选手。</p>
        <t-button v-if="publishAllowed" variant="outline" @click="refresh">刷新名单</t-button>
      </template>
    </template>
    <p v-if="error" class="stage-error" role="alert">{{ error }}</p>

    <t-dialog v-model:visible="confirmOpen" header="开启舞台揭晓"
      :confirm-btn="{ content: '开启舞台', loading: busy, disabled }" @confirm="open">
      <p>「{{ title.trim() || defaultTitle }}」会先显示 {{ draft.length }} 张背面卡片，再按设定顺序逐位揭晓。</p>
      <p>确认舞台结果时，「安全」直接晋级，「危险」进入可选 PK 的队列，「暂别舞台」计入本轮淘汰。</p>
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
import RoundSections from '../common/RoundSections.vue'
import {
  DEFAULT_STAGE_THEME, getAudienceStagePreview, runAudienceStage, saveAudienceStageTheme
} from '../../services/audienceStageService'
import { useSfRefresh } from '../../composables/useSfRefresh'
import type {
  AudienceRevealState, AudienceStageCandidate, AudienceStageOutcome, AudienceStageState, AudienceStageTheme,
  AudienceVoteRankingItem
} from '../../types/performance'

type StageOutcome = AudienceStageOutcome
interface DraftEntry {
  playerId: string
  playerName: string
  outcome: StageOutcome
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
}>()
const emit = defineEmits<{ update: [state: AudienceRevealState]; refresh: [] }>()
const selectedId = ref<string | null>(null)
const title = ref('')
const teamFilter = ref('')
const search = ref('')
const dragIndex = ref<number | null>(null)
const candidates = ref<AudienceStageCandidate[]>([])
const draft = ref<DraftEntry[]>([])
const confirmOpen = ref(false)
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
const stage = computed(() => selectedId.value === 'new' && !latestLive.value
  ? undefined
  : props.stages.find(item => item.id === selectedId.value) ?? latestStage.value)
const stageSections = computed(() => [
  ...props.stages.map(item => ({ key: item.id, label: item.title })),
  ...(!props.released && !latestLive.value ? [{ key: 'new', label: '新增舞台' }] : [])
])
const isCurrent = computed(() => stage.value?.id === latestStage.value?.id)
const nextStageId = computed(() => `stage-${props.stages.length + 1}`)
const defaultTitle = computed(() => `第 ${props.stages.length + 1} 场`)
const revealedCount = computed(() => stage.value?.revealedCount ?? 0)
const nextPlayer = computed(() => stage.value?.players[revealedCount.value])
const selectedPlayers = computed(() => new Set(draft.value.map(entry => entry.playerId)))
const lockedPlayers = computed(() => new Set(stage.value?.players.slice(0, revealedCount.value).map(player => player.playerId)))
const teamKey = (player: AudienceStageCandidate) => player.teamId ? `team:${player.teamId}` : 'ungrouped'
const teams = computed(() => [...new Map(candidates.value.map(player => [
  teamKey(player), player.teamName || (player.teamId ? '未命名队伍' : '未组队')
])).entries()].sort((left, right) => left[1].localeCompare(right[1], 'zh-CN')))
const unavailablePlayers = computed(() => new Set([
  ...props.reservedIds ?? [],
  ...props.stages.filter(item => item.id !== stage.value?.id).flatMap(item =>
    item.players.flatMap(player => player.playerId ? [player.playerId] : []))
]))
const groupCandidates = computed(() => candidates.value.filter(player => (!teamFilter.value || teamKey(player) === teamFilter.value) &&
  (!unavailablePlayers.value.has(player.playerId) || selectedPlayers.value.has(player.playerId))))
const visibleCandidates = computed(() => groupCandidates.value.filter(player => player.playerName.includes(search.value.trim())))
const groupHasUnselected = computed(() => groupCandidates.value.some(player => !selectedPlayers.value.has(player.playerId)))
const groupHasRemovable = computed(() => groupCandidates.value.some(player =>
  selectedPlayers.value.has(player.playerId) && !lockedPlayers.value.has(player.playerId)))
const preview = computed<AudienceStageState>(() => ({
  id: nextStageId.value,
  title: title.value.trim() || defaultTitle.value,
  revealedCount: 0,
  players: draft.value.map(entry => ({
    playerId: entry.playerId, playerName: entry.playerName, portraitVersion: null
  }))
}))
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
  draft.value = stage.players.map(player => ({
    playerId: player.playerId || '',
    playerName: player.playerName || '未命名选手',
    outcome: player.outcome ?? 'safe'
  }))
}

watch(stageSignature, () => {
  if (stage.value) {
    applyStage(stage.value)
  } else {
    draft.value = []
    title.value = ''
    teamFilter.value = ''
    search.value = ''
  }
}, { immediate: true })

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
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const state = await runAudienceStage(props.roundId, stageId, operation)
    if (operation.action === 'open') selectedId.value = stageId
    emit('update', state)
    confirmOpen.value = false
    resetOpen.value = false
    if (operation.action === 'configure') MessagePlugin.success('舞台名单与揭晓设置已保存')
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

async function open() {
  if (props.disabled || stage.value || latestLive.value || !draft.value.length) return
  if (!await persistTheme()) return
  await run({ action: 'open', title: title.value, players: stageEntries() }, nextStageId.value)
}

function saveOrder() {
  if (!stage.value || !isCurrent.value || !dirty.value || props.disabled) return
  void run({ action: 'configure', players: stageEntries() }, stage.value.id)
}

function resetReveal() {
  if (!stage.value || !isCurrent.value || stage.value.revealedCount === 0 || props.released) return
  void run({ action: 'reset' }, stage.value.id)
}

async function publishNext() {
  const current = stage.value
  if (!current || !isCurrent.value || !nextPlayer.value || busy.value || props.disabled || draft.value.length <= revealedCount.value) return
  if (!await persistTheme()) return
  await run({ action: 'next', index: current.revealedCount, players: dirty.value ? stageEntries() : undefined }, current.id)
}

watch(() => props.publishAllowed, refresh, { immediate: true })
useSfRefresh(refresh, /\/audience-vote\/generate(?:\/|\?|$)/)
</script>

<style scoped>
.stage-control { display: grid; min-width: 0; gap: 12px; }
.stage-note { margin: 0; }
.stage-config { max-width: 720px; padding-block: 4px; }
.stage-title-field, .stage-cast-actions label { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.stage-title-field input, .stage-cast select {
  padding: 6px 8px;
  background: var(--td-bg-color-container);
  color: inherit;
  border: 1px solid var(--td-component-stroke);
  border-radius: 6px;
}
.stage-cast { min-width: 0; margin: 8px 0; padding: 10px; border: 1px solid var(--td-component-stroke); border-radius: 8px; }
.stage-cast-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; }
.stage-cast-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(155px, 1fr)); gap: 6px; max-height: 220px; overflow-y: auto; }
.stage-cast-list label { display: flex; align-items: center; gap: 8px; padding: 4px; cursor: pointer; }
.stage-cast-list small { display: block; color: var(--td-text-color-secondary); }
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
