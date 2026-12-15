<template>
  <div class="strategy-lineup">
    <div class="round-toolbar">
      <label v-if="admin && mode === 'cast' && !autoCast" class="round-toolbar">
        操作队伍
        <t-select v-model="adminTeamId" :options="teamOptions" clearable filterable placeholder="选择本轮队伍" />
      </label>
      <span v-if="autoCast">本轮各队队长自动参演，共同演绎管理员指定的歌曲。</span>
      <span v-else-if="strategy?.type === 'shared'">各队商定 1 人，在同一个舞台共演管理员指定的歌曲。</span>
      <span v-else-if="strategy?.type === 'team'">
        每队选 {{ show.stageQuota }} 首，每场派 {{ strategy.playersPerStage }} 人。{{ strategy.selection === 'grouped' ? '每个分区选一首。' : '每场舞台分给一支队伍。' }}
      </span>
      <span v-else-if="strategy?.type === 'balanced'">每队选 {{ show.planError ? '待定' : show.stageQuota }} 场，每场由 {{ show.stageCapacity }} 支队伍各派 1 人。</span>
    </div>
    <p v-if="show.singleStagePerPlayer" class="round-inline-note">每位选手仅可参加一个 PK 秀舞台。</p>
    <p v-if="show.ballotManaged" class="round-inline-note">本秀舞台由选歌决策统一确认。</p>
    <p v-if="show.planError" role="alert">{{ show.planError }}</p>
    <p v-else-if="show.locked" class="round-inline-note">本环节已结算。</p>
    <p v-else-if="!autoCast && teamId && show.stageQuota" class="round-inline-note">
      {{ strategy?.type === 'shared' ? '共演曲目' : '本队已选曲目' }} {{ confirmed.length }} / {{ show.stageQuota }}。
      {{ ready ? (show.castEditable ? '可以安排参演选手。' : '参演名单目前不可编辑。') :
        strategy?.type === 'shared' ? '等待管理员指定歌曲。' : '确认全部曲目后即可安排参演选手。' }}
    </p>
    <p v-if="error" role="alert" class="strategy-error">{{ error }}</p>

    <p v-if="teamWorkspace && !show.entries.length" class="round-inline-note">等待本队舞台确认。</p>
    <div v-else class="round-table-scroll">
      <table class="round-table">
        <thead><tr><th>舞台</th><th>曲目</th><th>参演队伍</th><th>参演选手</th><th>操作</th></tr></thead>
        <tbody>
          <tr v-for="(entry, index) in show.entries" :key="entry.id">
            <td>
              <strong>{{ entry.name || '舞台 ' + (index + 1) }}</strong>
              <span v-if="entry.pool" class="round-inline-note">选歌分区 {{ entry.pool }}</span>
            </td>
            <td>
              {{ entry.songName || '待分配' }}
              <LineupSongDetails v-if="mode === 'cast' && entry.song" :song="entry.song" />
            </td>
            <td>
              <span v-if="strategy?.type === 'balanced'" class="round-inline-note">
                {{ entry.selectedTeamIds?.length ?? 0 }} / {{ show.stageCapacity }} 支队伍
              </span>
              {{ entry.selectedTeamIds?.map(teamLabel).join('、') || '待选' }}
            </td>
            <td>
              {{ entry.playerIds.map(id => playerLabels.get(id) ?? id).join('、') || '待安排' }}
              <span v-if="!autoCast && selected(entry) && ownCast(entry).length" class="round-inline-note">
                本队已派 {{ ownCast(entry).length }} / {{ castCount }} 人
              </span>
            </td>
            <td>
              <div class="round-toolbar">
                <t-button v-if="admin && mode === 'songs' && show.songsEditable" variant="text"
                  :disabled="saving || songLocked(entry)" @click="edit(entry, 'songs')">
                  {{ entry.songId ? '更换曲目' : '指定曲目' }}
                </t-button>
                <template v-if="admin && mode === 'songs' && show.assignmentEditable && entry.songId">
                  <t-button v-if="eligibleTeams(entry).length" size="small" variant="outline" :disabled="saving"
                    @click="edit(entry, 'selection')">分配给队伍</t-button>
                  <t-button v-for="id in removableTeams(entry)" :key="id" size="small" variant="text"
                    :disabled="saving || hasTeamCast(id)" @click="save('selection', { ...entry, teamId: id }, true)">
                    撤销 {{ teamLabel(id) }} 的分配
                  </t-button>
                </template>
                <t-button v-if="selected(entry) && show.castEditable && (ready || ownCast(entry).length) && (!admin || mode === 'cast')"
                  variant="text" :disabled="saving" @click="edit(entry, 'cast')">安排本队人选</t-button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <t-dialog v-if="editor" :visible="true" :header="editor.mode === 'selection' ? '分配给队伍' : editor.mode === 'songs' ? '指定舞台曲目' : '安排本队人选'"
      width="min(560px, 94vw)" :close-btn="!saving" :close-on-overlay-click="false"
      :close-on-esc-keydown="!saving" @close="editor = null">
      <label v-if="editor.mode === 'songs'" class="strategy-field">歌曲
        <t-select v-model="editor.entry.songId" :options="songOptions" clearable filterable placeholder="选择歌曲" />
      </label>
      <label v-else-if="editor.mode === 'selection'" class="strategy-field">{{ editor.entry.songName || '本舞台' }}的参演队伍
        <t-select v-model="editor.entry.teamId" :options="eligibleTeams(editor.entry)" filterable placeholder="选择队伍" />
      </label>
      <template v-else>
        <div v-if="editor.entry.song">
          <strong>{{ editor.entry.song.name }}</strong>
          <LineupSongDetails :song="editor.entry.song" />
        </div>
        <label class="strategy-field">参演选手（{{ castCount }} 人）
          <t-select v-model="editor.entry.playerIds" :options="playerOptions" multiple filterable placeholder="选择本队参演选手" />
        </label>
      </template>
      <p v-if="error" role="alert" class="strategy-error">{{ error }}</p>
      <template #footer>
        <t-button v-if="editor.mode === 'cast' && ownCast(editor.entry).length" theme="danger" variant="text"
          :disabled="saving" @click="save('cast', editor.entry, true)">清空本队名单</t-button>
        <t-button variant="outline" :disabled="saving" @click="editor = null">取消</t-button>
        <t-button theme="primary" :loading="saving"
          :disabled="(editor.mode === 'selection' && !editor.entry.teamId) || (editor.mode === 'cast' && (!ready || editor.entry.playerIds.length !== castCount))"
          @click="save(editor.mode, editor.entry)">保存</t-button>
      </template>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ShowLineup, ShowLineupMode, ShowLineupShow, ShowLineupStage } from '../../types/showFormat'
import { saveShowLineup } from '../../services/showFormatService'
import LineupSongDetails from './LineupSongDetails.vue'

const props = defineProps<{
  roundId: string
  board: ShowLineup
  show: ShowLineupShow
  mode: Exclude<ShowLineupMode, 'selection'>
  admin?: boolean
  teamWorkspace?: boolean
}>()
const emit = defineEmits<{ update: [ShowLineup]; reload: [] }>()
const adminTeamId = ref<string | null>(null)
const editor = ref<{ mode: ShowLineupMode; entry: ShowLineupStage; revision: number } | null>(null)
const saving = ref(false)
const error = ref('')
const strategy = computed(() => props.show.lineupStrategy)
const autoCast = computed(() => props.show.kind === 'captain_show' && strategy.value?.type === 'shared')
const teamId = computed(() => props.admin ? adminTeamId.value : props.board.captainTeamId)
const activeTeams = computed(() => props.board.teams.filter(team => team.players.length))
const teamNames = computed(() => new Map(props.board.teams.map(team => [team.id, team.name])))
const teamOptions = computed(() => [...new Set([
  ...activeTeams.value.map(team => team.id),
  ...props.show.entries.flatMap(entry => entry.selectedTeamIds ?? [])
])].map(id => ({ value: id, label: teamLabel(id) })))
const players = computed(() => activeTeams.value.find(team => team.id === teamId.value)?.players ?? [])
const ownPlayerIds = computed(() => new Set(players.value.map(player => player.id)))
const playersOnOtherStages = computed(() => new Set(props.show.singleStagePerPlayer
  ? props.show.entries.filter(stage => stage.id !== editor.value?.entry.id).flatMap(stage => stage.playerIds) : []))
const playerOptions = computed(() => players.value.map(player => {
  const taken = playersOnOtherStages.value.has(player.id)
  return { value: player.id, label: taken ? `${player.name}（已参加其他 PK 秀舞台）` : player.name, disabled: taken }
}))
const playerLabels = computed(() => new Map(activeTeams.value.flatMap(team =>
  team.players.map(player => [player.id, player.name + ' · ' + team.name]))))
const songOptions = computed(() => props.board.songs.map(song => ({ value: song.id, label: song.name })))
const chosen = computed(() => props.show.entries.filter(selected))
const confirmed = computed(() => chosen.value.filter(entry => entry.songName))
const ready = computed(() => Boolean(teamId.value && props.show.readyTeams?.includes(teamId.value)))
const castCount = computed(() => strategy.value?.type === 'team' ? strategy.value.playersPerStage : 1)

function teamLabel(id: string) {
  return teamNames.value.get(id) ?? '已移除队伍（' + id + '）'
}

function selected(entry: ShowLineupStage) {
  return Boolean(teamId.value && entry.selectedTeamIds?.includes(teamId.value))
}

function ownCast(entry: ShowLineupStage) {
  return props.show.entries.find(stage => stage.id === entry.id)?.playerIds.filter(id => ownPlayerIds.value.has(id)) ?? []
}

function eligibleTeams(entry: ShowLineupStage) {
  const { entries, stageQuota = Infinity, planError, stageCapacity = 1 } = props.show
  if (planError || (entry.selectedTeamIds?.length ?? 0) >= stageCapacity) return []
  return activeTeams.value.filter(team => {
    const assigned = entries.filter(stage => stage.selectedTeamIds?.includes(team.id))
    return assigned.length < stageQuota && !assigned.some(stage => stage.id === entry.id || (entry.pool && stage.pool === entry.pool))
  }).map(team => ({ value: team.id, label: team.name }))
}

function removableTeams(entry: ShowLineupStage) {
  if (!strategy.value && props.show.stageCount === undefined) return []
  return entry.removableTeamIds ?? entry.selectedTeamIds ?? []
}

function hasTeamCast(id: string) {
  const teamPlayers = new Set(activeTeams.value.find(team => team.id === id)?.players.map(player => player.id))
  return props.show.entries.some(entry => entry.selectedTeamIds?.includes(id) && entry.playerIds.some(player => teamPlayers.has(player)))
}

function songLocked(entry: ShowLineupStage) {
  return !autoCast.value && (entry.playerIds.length > 0 || (strategy.value?.type !== 'shared' && Boolean(entry.selectedTeamIds?.length)))
}

function edit(entry: ShowLineupStage, mode: ShowLineupMode) {
  error.value = ''
  editor.value = { mode, entry: { ...entry, ...(mode === 'selection' && { teamId: '' }), playerIds: ownCast(entry) }, revision: props.board.revision }
}

async function save(mode: ShowLineupMode, entry: ShowLineupStage, remove = false) {
  if (saving.value) return
  saving.value = true
  error.value = ''
  const { roundId, show, board } = props
  try {
    const updated = await saveShowLineup(roundId, editor.value?.revision ?? board.revision, show.kind, mode,
      { ...entry, teamId: mode === 'selection' ? entry.teamId : teamId.value ?? '', songId: entry.songId || null,
        playerIds: remove && props.teamWorkspace ? [] : entry.playerIds },
      remove && !props.teamWorkspace, props.teamWorkspace)
    if (roundId === props.roundId) {
      editor.value = null
      emit('update', updated)
    }
  } catch (failure) {
    if (roundId !== props.roundId) return
    error.value = failure instanceof Error ? failure.message : '保存舞台失败'
    if ((failure as { status?: number }).status === 409) {
      editor.value = null
      emit('reload')
    }
  } finally { saving.value = false }
}

watch(teamId, () => { editor.value = null; error.value = '' })
</script>

<style scoped>
.strategy-lineup { display: grid; gap: 12px; margin-block-start: 12px; }
.strategy-lineup p { margin: 0; }
.strategy-lineup .round-toolbar :deep(.t-select) { min-width: 180px; }
.strategy-lineup td .round-inline-note { display: block; }
.strategy-field { display: grid; gap: 8px; }
.strategy-error { color: var(--td-error-color); }
</style>
