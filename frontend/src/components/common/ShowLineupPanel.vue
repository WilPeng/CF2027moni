<template>
  <section v-if="!hideEmpty || board?.shows.length || failure" class="round-panel">
    <div class="round-panel-head">
      <div>
        <h2>{{ casting ? '额外秀参演名单' : '额外秀选歌' }}</h2>
        <p v-if="teamWorkspace">舞台确认后，本队成员都可以修改参演名单。</p>
      </div>
      <div class="round-toolbar">
        <slot name="links" />
        <router-link v-if="casting && !admin && !teamWorkspace" class="round-inline-link"
          :to="{ name: 'PlayerTeam', query: { tab: 'lineup' } }">队内参演名单</router-link>
        <t-button variant="outline" :loading="loading" @click="load">刷新</t-button>
      </div>
    </div>
    <p v-if="failure" role="alert">{{ failure }}</p>
    <t-empty v-else-if="board && !board.shows.length" description="本轮未开启额外秀" />
    <template v-else-if="board && show">
      <RoundSections v-model="active" :sections="sections" label="额外秀" />
      <StrategyShowLineup v-if="show.lineupStrategy || (admin && !casting && show.assignmentEditable)" :key="roundId + show.kind" :round-id="roundId" :board="board"
        :show="show" :mode="mode" :admin="admin" :team-workspace="teamWorkspace" @update="updateBoard" @reload="load" />
      <template v-else>
      <p v-if="show.singleStagePerPlayer" class="round-inline-note">每位选手仅可参加一个 PK 秀舞台。</p>
      <div class="lineup-actions">
        <span>{{ casting ? '已安排' : '已分配曲目' }} {{ completed }} / {{ show.stageCount ?? show.entries.length }} 个舞台</span>
        <t-button v-if="canEdit && casting && !teamWorkspace && show.stageCount === undefined" theme="primary" @click="edit()">添加舞台</t-button>
        <t-tag v-if="!canEdit" variant="light">{{ show.locked ? '本环节已结算' : casting ? '排人未开放或已锁定' : '选歌未开放或已锁定' }}</t-tag>
      </div>
      <t-empty v-if="!show.entries.length" description="本环节尚无舞台" />
      <div v-else class="round-table-scroll">
        <table class="round-table">
          <thead><tr><th>舞台</th><th>组别</th><th>{{ casting ? '参演选手' : '歌曲' }}</th><th v-if="canEdit">操作</th></tr></thead>
          <tbody><tr v-for="(entry, index) in show.entries" :key="entry.id">
            <td>
              <strong>{{ entry.name || (entry.teamId ? teamName(entry.teamId) : '第 ' + (index + 1) + ' 个舞台') }}</strong>
              <div v-if="entry.teamId" class="round-inline-note">
                {{ teamName(entry.teamId) }}发起<template v-if="casting && entry.allowGuests"> · 跨团报名</template>
              </div>
              <template v-if="casting && entry.song">
                <div v-if="entry.song.name !== entry.name" class="round-inline-note">{{ entry.song.name }}</div>
                <LineupSongDetails :song="entry.song" />
              </template>
            </td>
            <td>{{ entry.group }}</td>
            <td v-if="casting">{{ entry.playerIds.map(playerLabel).join('、') || '待安排' }}</td>
            <td v-else>{{ songNames.get(entry.songId ?? '') || (entry.songId ? '已分配' : '待选歌') }}</td>
            <td v-if="canEdit">
              <t-button v-if="canManage(entry) || (casting && entry.allowGuests)" variant="text" @click="edit(entry)">
                {{ casting ? (canManage(entry) ? '安排人选' : '安排本队选手') : (entry.songId ? '更换曲目' : '分配曲目') }}
              </t-button>
            </td>
          </tr></tbody>
        </table>
      </div>
      </template>
    </template>
    <t-loading v-else-if="loading" text="正在读取舞台…" />
    <t-dialog v-if="draft" :visible="true" :header="casting ? (draft.id ? '安排参演人选' : '添加舞台') : '分配曲目'" width="min(620px, 94vw)"
      :close-btn="!saving" :close-on-overlay-click="false" :close-on-esc-keydown="!saving" @close="draft = null">
      <div class="lineup-fields">
        <template v-if="casting">
          <div v-if="draftSong">
            <strong>{{ draftSong.name }}</strong>
            <LineupSongDetails :song="draftSong" />
          </div>
          <template v-if="canManage(draft) && !teamWorkspace">
            <label v-if="admin">发起队伍<select v-model="draft.teamId">
              <option value="" disabled>选择队伍</option>
              <option v-for="team in board?.teams" :key="team.id" :value="team.id">{{ team.name }}</option>
            </select></label>
            <label>舞台名称<input v-model.trim="draft.name" maxlength="80" placeholder="可使用发起队名" /></label>
            <label>对阵组别<input v-model.trim="draft.group" maxlength="80" placeholder="全场" /></label>
            <label class="lineup-switch">允许其他队长安排本队选手 <t-switch v-model="draft.allowGuests" /></label>
          </template>
          <label>参演选手<t-select v-model="draft.playerIds" :options="playerOptions" multiple filterable placeholder="选择参演选手" /></label>
          <p v-if="otherCast.length" class="round-inline-note">合作队伍已安排 {{ otherCast.map(playerLabel).join('、') }}</p>
        </template>
        <label v-else>歌曲<t-select v-model="draft.songId" :options="songOptions" clearable filterable placeholder="选择歌曲" /></label>
        <p v-if="saveError" role="alert">{{ saveError }}</p>
      </div>
      <template #footer>
        <t-button v-if="casting && !teamWorkspace && draft.id && originallyAssigned && canManage(draft) && !otherCast.length" variant="text"
          theme="danger" :disabled="saving" @click="remove">{{ removeLabel }}</t-button>
        <t-button variant="outline" :disabled="saving" @click="draft = null">取消</t-button>
        <t-button theme="primary" :disabled="casting && admin && !draft.teamId" :loading="saving" @click="save(false)">保存</t-button>
      </template>
    </t-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { DialogPlugin } from 'tdesign-vue-next'
import { showLabels } from '../../types/showFormat'
import type { ShowKind, ShowLineup, ShowLineupEntry, ShowLineupMode } from '../../types/showFormat'
import { getShowLineup, saveShowLineup } from '../../services/showFormatService'
import { useSfRefresh } from '../../composables/useSfRefresh'
import RoundSections from './RoundSections.vue'
import StrategyShowLineup from './StrategyShowLineup.vue'
import LineupSongDetails from './LineupSongDetails.vue'

const props = defineProps<{ roundId: string; mode: Exclude<ShowLineupMode, 'selection'>; admin?: boolean; hideEmpty?: boolean; teamWorkspace?: boolean }>()
const board = ref<ShowLineup | null>(null)
const active = ref<ShowKind>('x_show')
const draft = ref<ShowLineupEntry | null>(null)
const loading = ref(false)
const saving = ref(false)
const failure = ref('')
const saveError = ref('')
const casting = computed(() => props.mode === 'cast')
const sections = computed(() => board.value?.shows.map(show => ({ key: show.kind, label: showLabels[show.kind] })) ?? [])
const show = computed(() => board.value?.shows.find(show => show.kind === active.value))
const draftSong = computed(() => show.value?.entries.find(entry => entry.id === draft.value?.id)?.song)
const canEdit = computed(() => !show.value?.locked && (casting.value
  ? show.value?.castEditable ?? board.value?.castEditable
  : show.value?.songsEditable ?? board.value?.songsEditable))
const completed = computed(() => show.value?.entries.filter(entry => casting.value
  ? entry.teamId && entry.playerIds.length : entry.songId).length ?? 0)
const originallyAssigned = computed(() => Boolean(show.value?.entries.find(entry => entry.id === draft.value?.id)?.teamId))
const removeLabel = computed(() => show.value?.stageCount !== undefined || draft.value?.songId ? '清空参演安排' : '移除舞台')
const songNames = computed(() => new Map(board.value?.songs.map(song => [song.id, song.name])))
const songOptions = computed(() => board.value?.songs.map(song => ({ value: song.id, label: song.name })) ?? [])
const players = computed(() => board.value?.teams.flatMap(team => team.players.map(player => ({ ...player, team }))) ?? [])
const byPlayer = computed(() => new Map(players.value.map(player => [player.id, player])))
const playersOnOtherStages = computed(() => new Set(show.value?.singleStagePerPlayer
  ? show.value.entries.filter(stage => stage.id !== draft.value?.id).flatMap(stage => stage.playerIds) : []))
const playerOptions = computed(() => players.value.filter(player => props.admin || player.team.id === board.value?.captainTeamId)
  .map(({ id, name, team }) => {
    const taken = playersOnOtherStages.value.has(id)
    return { value: id, label: `${name} · ${team.name}${taken ? '（已参加其他 PK 秀舞台）' : ''}`, disabled: taken }
  }))
const otherCast = computed(() => props.admin ? [] : show.value?.entries.find(entry => entry.id === draft.value?.id)?.playerIds
  .filter(id => byPlayer.value.get(id)?.team.id !== board.value?.captainTeamId) ?? [])
let draftRevision = 0
let loadRequest = 0

function updateBoard(updated: ShowLineup) {
  loadRequest++
  loading.value = false
  board.value = updated
}

function teamName(id: string) { return board.value?.teams.find(team => team.id === id)?.name ?? '队伍' }
function playerLabel(id: string) {
  const player = byPlayer.value.get(id)
  return player ? player.name + ' · ' + player.team.name : id
}

function canManage(entry: ShowLineupEntry) {
  return props.admin || (casting.value && !entry.teamId) || entry.teamId === board.value?.captainTeamId
}

function edit(entry?: ShowLineupEntry) {
  const teamId = board.value?.captainTeamId ?? board.value?.teams.find(team => team.players.length)?.id ?? ''
  draftRevision = board.value?.revision ?? 0
  draft.value = entry ? { ...entry, playerIds: entry.playerIds.filter(id => props.admin || byPlayer.value.get(id)?.team.id === teamId) }
    : { teamId: props.admin ? teamId : '', name: '', group: '全场', songId: null, playerIds: [],
        allowGuests: active.value === 'pk_show' || active.value === 'captain_show' }
  saveError.value = ''
}

async function load() {
  const roundId = props.roundId
  const request = ++loadRequest
  loading.value = true
  failure.value = ''
  try {
    const data = await getShowLineup(roundId, props.teamWorkspace)
    if (request !== loadRequest || roundId !== props.roundId) return
    board.value = data
    if (!data.shows.some(show => show.kind === active.value) && data.shows[0]) active.value = data.shows[0].kind
  } catch (error) {
    if (request === loadRequest && roundId === props.roundId) failure.value = error instanceof Error ? error.message : '读取舞台失败'
  } finally { if (request === loadRequest && roundId === props.roundId) loading.value = false }
}

async function save(removeStage: boolean) {
  if (!draft.value || !board.value || saving.value) return
  saving.value = true
  saveError.value = ''
  const roundId = props.roundId
  try {
    const updated = await saveShowLineup(roundId, draftRevision, active.value, props.mode,
      { ...draft.value, songId: draft.value.songId || null }, removeStage, props.teamWorkspace)
    if (roundId === props.roundId) {
      updateBoard(updated)
      draft.value = null
    }
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : '保存舞台失败'
    if ((error as { status?: number }).status === 409) await load()
  } finally { saving.value = false }
}

function remove() {
  const dialog = DialogPlugin.confirm({
    header: removeLabel.value,
    body: removeLabel.value === '移除舞台' ? '确认移除本场舞台和参演名单？' : '确认清空此舞台的参演名单？曲目将保留。',
    onConfirm: () => { dialog.hide(); void save(true) }
  })
}

watch(() => props.roundId, () => { draft.value = null; board.value = null; void load() }, { immediate: true })
useSfRefresh(load, /\/(?:performance\/show-format|concurrent\/release|teams)(?:\/|\?|$)/)
</script>

<style scoped>
.lineup-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-block: 12px; }
.lineup-fields { display: grid; gap: 12px; }
.lineup-fields label { display: grid; gap: 4px; }
.lineup-fields .lineup-switch { display: flex; justify-content: space-between; align-items: center; }
.lineup-fields :is(input, select) { min-height: 34px; padding: 4px 8px; border: 1px solid var(--line); background: var(--surface); color: var(--ink); }
</style>
