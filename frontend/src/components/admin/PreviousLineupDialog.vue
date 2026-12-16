<template>
  <t-button v-if="available" type="button" variant="outline" @click="open">沿用上一公名单</t-button>
  <t-dialog v-model:visible="visible" header="沿用上一公名单" width="600px" :footer="false"
    :close-btn="!saving" :close-on-overlay-click="false" :close-on-esc-keydown="!saving">
    <p v-if="loading" role="status">正在读取上一公名单…</p>
    <p v-if="error" class="lineup-error" role="alert">{{ error }}</p>
    <t-button v-if="error && !loading" variant="outline" @click="load">重新读取</t-button>
    <template v-if="data">
      <p v-if="!data.previousTeams.length && !data.previousCaptains.length">上一公暂无队伍名单。</p>
      <p v-else-if="!data.editable">本轮组队名单已停止编辑。</p>
      <p v-else-if="!data.teams.length">请先在「预先准备」保存本轮队伍配置。</p>
      <p v-else-if="!targetOptions.length">本轮队伍均已锁定。请先解锁目标队伍。</p>
      <div v-else class="lineup-form">
        <t-radio-group v-model="mode" :disabled="saving" aria-label="沿用方式">
          <t-radio value="team" :disabled="!data.previousTeams.length">恢复原队伍</t-radio>
          <t-radio value="group" :disabled="!captainOptions.length">原队长组队</t-radio>
          <t-radio value="captain" :disabled="!captainOptions.length">原队长续任</t-radio>
        </t-radio-group>
        <label class="lineup-field">
          加入本轮队伍
          <t-select v-model="targetId" :options="targetOptions" :disabled="saving"
            aria-label="本轮目标队伍" placeholder="选择目标队伍" />
        </label>
        <label v-if="mode === 'team'" class="lineup-field">
          上一公队伍
          <t-select v-model="sourceId" :options="sourceOptions" :disabled="saving"
            aria-label="上一公队伍" placeholder="选择要恢复的队伍" />
        </label>
        <label v-else class="lineup-field">
          {{ mode === 'group' ? '上一公队长（可多选）' : '续任人选' }}
          <t-select v-if="mode === 'group'" key="group" v-model="groupIds" multiple :options="captainOptions"
            :disabled="saving" aria-label="选择一起组队的上一公队长" placeholder="选择上一公队长" />
          <t-select v-else key="captain" v-model="captainId" :options="captainOptions"
            :disabled="saving" aria-label="选择续任队长" placeholder="选择续任人选" />
        </label>
        <ul v-if="mode === 'team' && selectedPlayers.length" class="lineup-preview" aria-label="上一公队员名单">
          <li v-for="player in selectedPlayers" :key="player.id">
            {{ player.name }}<small v-if="source?.captainId === player.id"> · 原队长</small>
            <small v-if="player.unavailable"> · {{ player.unavailable }}，将跳过</small>
          </li>
        </ul>
        <p v-if="mode === 'captain' && target?.captainId && captainId && target.captainId !== captainId" class="round-inline-note">
          保存后，所选队长将接任「{{ target.name }}」。
        </p>
        <p v-else-if="mode !== 'captain' && eligible.length" class="round-inline-note">
          拟加入 {{ newMembers.length }} 人<span v-if="eligible.length > newMembers.length">，已有 {{ eligible.length - newMembers.length }} 人在本队</span>。
        </p>
        <p v-if="conflict" class="lineup-error" role="status">{{ conflict }}</p>
        <div class="round-toolbar">
          <t-button type="button" theme="primary" :loading="saving" :disabled="!canSave || loading" @click="save">
            {{ mode === 'captain' ? '确认续任' : mode === 'team' ? '恢复队员' : '加入队伍' }}
          </t-button>
          <t-button type="button" variant="outline" :disabled="saving" @click="visible = false">取消</t-button>
        </div>
      </div>
    </template>
  </t-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { useSeasonStore } from '../../stores/seasonStore'
import { doRequest } from '../../services/api'

interface Team {
  id: string
  name: string
  captainId: string | null
  memberIds: string[]
}

interface Lineup {
  editable: boolean
  teams: (Team & { locked: boolean; maxMembers: number; storedCaptainId: string | null })[]
  previousTeams: Team[]
  previousCaptains: { id: string; teamName: string | null }[]
  players: { id: string; name: string; unavailable: string | null }[]
}

const props = defineProps<{ round: number }>()
const emit = defineEmits<{ changed: [] }>()
const seasonStore = useSeasonStore()
const available = computed(() => props.round > 1 && props.round === seasonStore.currentRoundNumber &&
  ['preparation', 'captain_vote', 'concurrent'].includes(seasonStore.currentStage))
const visible = ref(false)
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const data = ref<Lineup | null>(null)
const mode = ref<'team' | 'group' | 'captain'>('team')
const targetId = ref('')
const sourceId = ref('')
const groupIds = ref<string[]>([])
const captainId = ref('')
const targetOptions = computed(() => (data.value?.teams || []).filter(team => !team.locked).map(team => ({
  label: `${team.name}（${occupants(team).size}/${team.maxMembers}）`, value: team.id
})))
const sourceOptions = computed(() => (data.value?.previousTeams || []).map(team => ({
  label: `${team.name}（${team.memberIds.length} 人）`, value: team.id
})))
const target = computed(() => data.value?.teams.find(team => team.id === targetId.value))
const source = computed(() => data.value?.previousTeams.find(team => team.id === sourceId.value))

function occupants(team: Team) {
  return new Set([...team.memberIds, ...(team.captainId ? [team.captainId] : [])])
}

const captainOptions = computed(() => {
  const teams = new Map(data.value?.previousCaptains.map(captain => [captain.id, captain.teamName]))
  return (data.value?.players || []).filter(player => teams.has(player.id)).map(player => ({
    value: player.id, disabled: !!player.unavailable,
    label: [player.name, teams.get(player.id), player.unavailable].filter(Boolean).join(' · ')
  }))
})
const selectedPlayers = computed(() => {
  const ids = new Set(mode.value === 'team' ? source.value?.memberIds : mode.value === 'group' ? groupIds.value : [captainId.value])
  return (data.value?.players || []).filter(player => ids.has(player.id))
})
const eligible = computed(() => selectedPlayers.value.filter(player => !player.unavailable))
const newMembers = computed(() => eligible.value.filter(player => !target.value?.memberIds.includes(player.id)))
const conflict = computed(() => {
  if (!target.value || !eligible.value.length) return ''
  const others = data.value?.teams.filter(team => team.id !== targetId.value) || []
  const otherIds = new Set(others.flatMap(team => [...occupants(team)]))
  const conflicts = eligible.value.filter(player => otherIds.has(player.id))
  if (conflicts.length) return `${conflicts.map(player => player.name).join('、')}已在其他队伍，请先处理归属。`
  const count = new Set([...occupants(target.value), ...eligible.value.map(player => player.id)]).size
  return count > target.value.maxMembers ? '目标队伍空位不足，请调整容量或另选队伍。' : ''
})
const canSave = computed(() => !saving.value && !!target.value && !conflict.value && (mode.value === 'captain'
  ? eligible.value.length === 1 && target.value.storedCaptainId !== captainId.value
  : newMembers.value.length > 0))

async function load() {
  loading.value = true
  error.value = ''
  try {
    data.value = await doRequest<Lineup>(`/teams/admin/previous-lineup?roundId=round-${props.round}`)
    if (!data.value.previousTeams.length && mode.value === 'team') mode.value = 'captain'
  } catch (issue) {
    error.value = issue instanceof Error ? issue.message : '读取上一公名单失败。'
  } finally {
    loading.value = false
  }
}

function open() {
  data.value = null
  mode.value = 'team'
  targetId.value = ''
  sourceId.value = ''
  groupIds.value = []
  captainId.value = ''
  visible.value = true
  if (!loading.value) void load()
}

async function save() {
  if (!canSave.value || !target.value) return
  const selection = mode.value === 'captain' ? { captainId: captainId.value, expectedCaptainId: target.value.storedCaptainId }
    : mode.value === 'group' ? { playerIds: groupIds.value } : { sourceTeamId: sourceId.value }
  saving.value = true
  error.value = ''
  try {
    const result = await doRequest<{ added: number; skipped: number } | { captainId: string }>('/teams/admin/previous-lineup', {
      method: 'POST',
      body: JSON.stringify({ roundId: `round-${props.round}`, teamId: targetId.value, ...selection })
    })
    MessagePlugin.success('added' in result
      ? `已加入 ${result.added} 人${result.skipped ? `，跳过 ${result.skipped} 位不可用选手` : ''}`
      : '队长已任命')
    visible.value = false
    emit('changed')
  } catch (issue) {
    error.value = issue instanceof Error ? issue.message : '保存上一公名单失败。'
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.lineup-form, .lineup-field { display: grid; gap: 8px; }
.lineup-form { gap: 16px; }
.lineup-preview { margin: 0; padding-inline-start: 1.4em; display: grid; gap: 4px; }
.lineup-preview small { color: var(--ink-muted); }
.lineup-error { color: var(--td-error-color); margin: 0; }
.lineup-form :deep(.t-radio-group) { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
