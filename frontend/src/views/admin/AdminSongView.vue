<template>
  <div class="admin-song-selection work-view" data-layout="catalog" data-view="AdminSongView">
    <div class="page-header">
      <h1>选歌阶段</h1>
      <div class="header-actions">
        <t-button theme="primary" @click="refreshData">刷新</t-button>
      </div>
    </div>

    <SongPlanningTabs :round="String(route.params.round || seasonStore.currentRoundNumber)" />
    <SongBallotPanel :round-id="getRoundId()" kind="team_show" admin @managed="managedShows = $event" @withdrawn="refreshData" />

    <div class="round-desk">
      <section class="round-panel">
        <div class="round-panel-head"><div><h2>本轮曲目</h2><p>{{ managedShows.includes('team_show') ? '团秀曲目由本轮选歌决策统一分配。' : '加入曲目后可开放选歌决策，或由管理员直接分配。' }}</p></div>
          <t-button v-if="!managedShows.includes('team_show')" theme="primary" :loading="loadingSongLibrary || adding" @click="openAddDialog">从歌曲库添加</t-button></div>
        <dl class="round-metrics">
          <div><dt>曲目</dt><dd>{{ roundSongs.length }}</dd></div><div><dt>待开放</dt><dd>{{ pendingSongsCount }}</dd></div>
          <div><dt>待分配</dt><dd>{{ releasedSongsCount }}</dd></div><div><dt>已分配</dt><dd>{{ assignedSongsCount }}</dd></div>
        </dl>
        <div class="round-list-control"><t-input v-model="songSearch" class="round-search" placeholder="搜索曲名" aria-label="搜索本轮曲目" clearable />
          <t-select v-model="songFilter" aria-label="曲目状态" style="width:130px" :options="songFilters" /></div>
        <div v-if="visibleSongs.length" class="round-table-scroll" role="region" tabindex="0" aria-label="本轮曲目操作表">
          <table class="round-table">
            <thead><tr><th class="wide-cell">歌曲</th><th>状态与归属</th><th class="action-cell">操作</th></tr></thead>
            <tbody><tr v-for="song in visibleSongs" :key="song.id">
              <td><strong>{{ getSongName(song.songId) }}</strong><div class="round-inline-note">{{ getSongStyle(song.songId) }} · {{ getSongTypeLabel(song.songType) }}</div>
                <div class="round-inline-note">难度 {{ getSongDifficulty(song.songId) }} · {{ getSongMainAttr(song.songId) }} · 基准 {{ getSongBase(song.songId) }} · 风险 {{ getSongRisk(song.songId) }}</div></td>
              <td><t-tag :theme="songStatusTheme(song)" variant="light" size="small">{{ songStatusText(song) }}</t-tag></td>
            <td><div v-if="!managedShows.includes('team_show')" class="round-toolbar">
            <template v-if="!song.assignedTeamId">
              <t-button v-if="!song.released" theme="primary" size="small" @click="releaseSong(song.id)">开放分配</t-button>
              <t-button v-else theme="success" size="small" @click="openAssignDialog(song)">直接分配</t-button>
              <t-button theme="danger" variant="outline" size="small" @click="handleRemoveSong(song)">移出</t-button>
            </template>
            <t-button v-else theme="warning" variant="outline" size="small" @click="releaseSong(song.id)">重新释放</t-button>
          </div></td>
            </tr></tbody>
          </table>
        </div>
        <t-empty v-else :description="roundSongs.length ? '没有符合筛选条件的曲目' : '还没有本轮曲目'" />
        <details v-if="roundSongs.length" class="round-disclosure"><summary>清理本轮曲目</summary><div class="round-toolbar"><t-button
            variant="outline"
            size="small"
            theme="danger"
            :disabled="roundSongs.length === 0"
            @click="handleClearRound"
          >
            🗑️ 清空本轮曲目
          </t-button></div></details>
      </section>
      <aside class="round-panel">
        <div class="round-panel-head"><div><h2>队伍选歌进度</h2><p>{{ teamsWithoutSong.length }} 支队伍尚未选歌</p></div></div>
        <t-button v-if="!managedShows.includes('team_show')" variant="outline" :loading="randomAssigning" :disabled="!unassignedTeams.length || !unassignedSongs.length" @click="handleRandomAssign">随机分配剩余歌曲</t-button>
        <div class="team-song-progress">
          <t-checkbox v-model="showUnassignedSongsOnly">只看未选歌的队伍</t-checkbox>
          <div v-for="{ team, assignment, song } in teamProgressOnPage" :key="team.id" class="team-song-progress-row">
            <h3>{{ team.name }}</h3>
            <RoundSongDetails v-if="song" :song="song" />
            <p v-else class="round-inline-note">{{ assignment ? '曲目资料不可用' : '待选歌' }}</p>
            <dl class="song-team-roster">
              <div><dt>队长</dt><dd>{{ getCaptainName(team) }}</dd></div>
              <div><dt>成员 {{ team.members?.length || 0 }} 人</dt>
                <dd>{{ team.members?.map(member => member.player?.name || '未知选手').join('、') || '暂无成员' }}</dd></div>
            </dl>
            <StagePhotoDialog v-if="assignment?.songType === 'team_show'"
              :key="`${getRoundId()}:${team.id}`" :team-id="team.id" :round-id="getRoundId()" />
          </div>
          <t-empty v-if="!teamProgress.length" :description="teams.length ? '每支队伍均已选歌' : '暂无队伍'" />
          <t-pagination v-if="teamProgress.length > 5" v-model="teamProgressPage" :total="teamProgress.length"
            :page-size="5" :show-page-size="false" :folded-max-page-btn="4" size="small" />
        </div>
      </aside>
    </div>
    <!-- 添加曲目弹窗 -->
    <t-dialog
      v-model:visible="showAddDialog"
      header="从歌曲库添加本轮曲目"
      width="560px"
      :close-on-overlay-click="false"
      :destroy-on-close="true"
      :footer="false"
    >
      <div class="add-form">
        <div class="add-form-item">
          <label>选择歌曲（可多选）</label>
          <t-select
            v-model="selectedAddSongIds"
            :options="addableSongs"
            multiple
            placeholder="选择要加入本轮公演的歌曲"
            style="width: 100%"
          />
        </div>
        <div class="random-add-bar">
          <span class="random-add-label">🎲 随机选曲：</span>
          <t-input-number
            v-model="randomAddCount"
            :min="1"
            :max="Math.max(addableSongs.length, 1)"
            theme="normal"
            size="small"
            style="width: 80px"
          />
          <span class="random-add-hint">首（曲库可用 {{ addableSongs.length }} 首）</span>
          <t-button
            size="small"
            theme="warning"
            :disabled="addableSongs.length === 0"
            @click="handleRandomAdd"
          >
            随机选 {{ randomAddCount }} 首
          </t-button>
        </div>
        <div v-if="addableSongs.length === 0" class="add-empty">
          歌曲库为空，请先到「歌曲管理」添加歌曲
        </div>
        <div class="assign-form-actions">
          <t-button @click="showAddDialog = false">取消</t-button>
          <t-button
            theme="primary"
            :loading="adding"
            :disabled="selectedAddSongIds.length === 0"
            @click="handleAddSongs"
          >
            添加 ({{ selectedAddSongIds.length }})
          </t-button>
        </div>
      </div>
    </t-dialog>

    <!-- 分配歌曲弹窗 -->
    <t-dialog
      v-model:visible="showAssignDialog"
      header="分配歌曲给队伍"
      width="400px"
      :close-on-overlay-click="false"
      :destroy-on-close="true"
      :footer="false"
    >
      <div class="assign-form">
        <div class="assign-song-info">
          <span class="assign-label">歌曲：</span>
          <span class="assign-song-name">{{ selectedSong?.song?.name || getSongName(selectedSong?.songId || '') }}</span>
        </div>
        <div class="assign-form-item">
          <label>选择队伍</label>
          <t-select v-model="assignTeamId" placeholder="选择要分配的队伍">
            <t-option
              v-for="team in teamsWithoutSong"
              :key="team.id"
              :value="team.id"
              :label="team.name"
            />
          </t-select>
        </div>
        <div class="assign-form-actions">
          <t-button @click="showAssignDialog = false">取消</t-button>
          <t-button theme="primary" :loading="assigning" @click="handleAdminAssign">确认分配</t-button>
        </div>
      </div>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import { MessagePlugin } from 'tdesign-vue-next'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useTeamStore } from '../../stores/teamStore'
import { useSongStore } from '../../stores/songStore'
import RoundSongDetails from '../../components/common/RoundSongDetails.vue'
import SongPlanningTabs from '../../components/admin/SongPlanningTabs.vue'
import SongBallotPanel from '../../components/common/SongBallotPanel.vue'
import type { BallotKind } from '../../services/songBallotService'
import StagePhotoDialog from '../../components/admin/StagePhotoDialog.vue'
import { useSeasonStore } from '../../stores/seasonStore'
import { getTeams as dsGetTeams } from '../../services/dataService'
import type { RoundTeam } from '../../types/round'
import type { RoundSong } from '../../types/song'

const route = useRoute()
const teamStore = useTeamStore()
const songStore = useSongStore()
const seasonStore = useSeasonStore()

const loading = ref(false)
const showAssignDialog = ref(false)
const selectedSong = ref<RoundSong | null>(null)
const assignTeamId = ref('')
const assigning = ref(false)

// 添加曲目相关
const showAddDialog = ref(false)
const selectedAddSongIds = ref<string[]>([])
const loadingSongLibrary = ref(false)
const adding = ref(false)
const randomAddCount = ref(5)

// 一键随机分配相关
const randomAssigning = ref(false)

const teams = computed(() => teamStore.teams)
const songSearch = ref('')
const songFilter = ref('all')
const songFilters = [{value:'all',label:'全部'},{value:'pending',label:'待开放'},{value:'released',label:'待分配'},{value:'assigned',label:'已分配'}]
const managedShows = ref<BallotKind[]>([])
const visibleSongs = computed(() => roundSongs.value.filter(song => {
  const state = song.assignedTeamId ? 'assigned' : song.released ? 'released' : 'pending'
  return (songFilter.value === 'all' || songFilter.value === state) && getSongName(song.songId).toLocaleLowerCase().includes(songSearch.value.trim().toLocaleLowerCase())
}))

const roundSongs = computed(() => songStore.roundSongs)

// 可从歌曲库添加的歌曲（排除已在本轮的）
const addableSongs = computed(() => {
  const existingIds = new Set(roundSongs.value.map(rs => rs.songId))
  return songStore.songs
    .filter(s => !existingIds.has(s.id))
    .map(s => ({ label: `${s.name}（${s.style || '未知风格'} · 难度${s.difficulty || '-'}）`, value: s.id }))
})

// 没有选歌的队伍
const teamsWithoutSong = computed(() => {
  return teams.value.filter(team => !getTeamSong(team.id))
})

// 未选歌队伍（用于一键随机分配）
const unassignedTeams = computed(() => teamsWithoutSong.value)

// 未分配的轮次歌曲（用于一键随机分配）
const unassignedSongs = computed(() => {
  return roundSongs.value.filter(rs => !rs.assignedTeamId)
})

function getRoundId(): string {
  const roundFromRoute = parseInt(route.params.round as string) || 0
  return roundFromRoute > 0 ? `round-${roundFromRoute}` : seasonStore.currentRoundId
}

function getTeamName(teamId: string): string {
  if (!teams.value || teams.value.length === 0) {
    console.warn('[AdminSongView] teams 为空，无法获取队伍名称, teamId:', teamId)
    return '未知队伍'
  }
  const team = teams.value.find(t => t.id === teamId)
  if (!team) {
    console.warn(`[AdminSongView] 未找到队伍: ${teamId}`, teams.value.map(t => t.id))
    return '未知队伍'
  }
  return team.name || '未知队伍'
}

function getCaptainName(team: RoundTeam): string {
  const captain = team.members?.find(m => m.playerId === team.captainId)
  return captain?.player?.name || team.captainName || '未指定'
}

function getTeamSong(teamId: string) {
  return songStore.teamSongs.find(ts => ts.teamId === teamId)
}

const teamProgressPage = ref(1)
const showUnassignedSongsOnly = ref(false)
const teamProgress = computed(() => teams.value.map(team => {
  const assignment = getTeamSong(team.id)
  const song = assignment?.song || songStore.songs.find(item => item.id === assignment?.songId)
  return { team, assignment, song }
}).filter(row => !showUnassignedSongsOnly.value || !row.assignment))
const teamProgressOnPage = computed(() => teamProgress.value.slice((teamProgressPage.value - 1) * 5, teamProgressPage.value * 5))
watch(showUnassignedSongsOnly, () => { teamProgressPage.value = 1 })
watch(() => teamProgress.value.length, count => {
  teamProgressPage.value = Math.min(teamProgressPage.value, Math.max(1, Math.ceil(count / 5)))
})

function getSongName(songId: string): string {
  const song = songStore.songs.find(s => s.id === songId)
  return song?.name || '未知歌曲'
}

function getSongStyle(songId: string): string {
  const song = songStore.songs.find(s => s.id === songId)
  return song?.style || '-'
}

function getSongDifficulty(songId: string): number {
  const song = songStore.songs.find(s => s.id === songId)
  return song?.difficulty || 0
}

function getSongMainAttr(songId: string): string {
  const song = songStore.songs.find(s => s.id === songId)
  const map: Record<string, string> = { vocal: '🎤 声乐', dance: '💃 舞蹈', charm: '✨ 魅力' }
  return map[song?.mainAttribute || 'vocal'] || '🎤 声乐'
}

function getSongBase(songId: string): string {
  const song = songStore.songs.find(s => s.id === songId)
  return `${song?.baseVocal ?? 30} / ${song?.baseDance ?? 30}`
}

function getSongRisk(songId: string): number {
  const song = songStore.songs.find(s => s.id === songId)
  return song?.risk ?? 10
}

function getSongTypeLabel(type?: string): string {
  const m: Record<string, string> = { team_show: '团秀', team_collab: '合作秀', captain_show: '队长秀', pk_show: 'PK秀' }
  return m[type || 'team_show'] || '团秀'
}

function songStatusText(song: any): string {
  if (song.assignedTeamId) return `已归 ${getTeamName(song.assignedTeamId)}`
  if (song.released) return '待分配'
  return '未释放'
}

function songStatusTheme(song: any): string {
  if (song.assignedTeamId) return 'success'
  if (song.released) return 'warning'
  return 'default'
}

const assignedSongsCount = computed(() => roundSongs.value.filter((s: any) => s.assignedTeamId).length)
const releasedSongsCount = computed(() => roundSongs.value.filter((s: any) => s.released && !s.assignedTeamId).length)
const pendingSongsCount = computed(() => roundSongs.value.filter((s: any) => !s.released && !s.assignedTeamId).length)

async function releaseSong(roundSongId: string) {
  try {
    await songStore.releaseSong(roundSongId, getRoundId())
    MessagePlugin.success('曲目已开放分配')
  } catch (error: any) {
    MessagePlugin.error(error.message || '释放失败')
  }
}

async function openAddDialog() {
  if (loadingSongLibrary.value || adding.value) return
  loadingSongLibrary.value = true
  try {
    await songStore.fetchSongs()
    selectedAddSongIds.value = []
    showAddDialog.value = true
  } catch (error: any) {
    MessagePlugin.error(error.message || '加载歌曲库失败')
  } finally {
    loadingSongLibrary.value = false
  }
}

// 随机从曲库选 N 首加入本轮
async function handleRandomAdd() {
  const pool = addableSongs.value
  const count = Math.min(Math.max(randomAddCount.value, 1), pool.length)
  if (pool.length === 0) {
    MessagePlugin.warning('曲库没有可选的歌曲')
    return
  }
  // 随机打乱并取前 N 首
  const shuffled = pool.map(s => s.value).sort(() => Math.random() - 0.5)
  selectedAddSongIds.value = [...new Set([...selectedAddSongIds.value, ...shuffled.slice(0, count)])]
  MessagePlugin.success(`已随机选中 ${count} 首`)
}

async function handleAddSongs() {
  if (selectedAddSongIds.value.length === 0) {
    MessagePlugin.warning('请选择要添加的歌曲')
    return
  }
  adding.value = true
  try {
    await songStore.addRoundSongs(selectedAddSongIds.value, getRoundId())
    MessagePlugin.success(`已添加 ${selectedAddSongIds.value.length} 首曲目到本轮`)
    showAddDialog.value = false
    await refreshData()
  } catch (error: any) {
    MessagePlugin.error(error.message || '添加失败')
  } finally {
    adding.value = false
  }
}

async function handleRemoveSong(song: RoundSong) {
  if (song.assignedTeamId) {
    MessagePlugin.warning('该歌曲已被队伍选走，不能移出本轮')
    return
  }
  const ok = window.confirm(`确定将「${getSongName(song.songId)}」移出本轮曲目吗？`)
  if (!ok) return
  try {
    await songStore.removeRoundSong(song.id, getRoundId())
    MessagePlugin.success('已移出本轮')
    await refreshData()
  } catch (error: any) {
    MessagePlugin.error(error.message || '移除失败')
  }
}

async function handleClearRound() {
  const ok = window.confirm(`确定清空本轮全部曲目（${roundSongs.value.length} 首）吗？`)
  if (!ok) return
  try {
    await songStore.clearRoundSongs(getRoundId())
    MessagePlugin.success('已清空本轮曲目')
    await refreshData()
  } catch (error: any) {
    MessagePlugin.error(error.message || '清空失败')
  }
}

function openAssignDialog(song: RoundSong) {
  selectedSong.value = song
  assignTeamId.value = ''
  showAssignDialog.value = true
}

async function handleAdminAssign() {
  if (!selectedSong.value || !assignTeamId.value) {
    MessagePlugin.warning('请选择队伍')
    return
  }
  
  assigning.value = true
  try {
    await songStore.assignTeamSongs([
      {
        teamId: assignTeamId.value,
        songId: selectedSong.value.songId
      }
    ], getRoundId())
    MessagePlugin.success('分配成功')
    showAssignDialog.value = false
    await refreshData()
  } catch (error: any) {
    MessagePlugin.error(error.message || '分配失败')
  } finally {
    assigning.value = false
  }
}

// 一键随机分配剩余歌曲：把未分配歌曲随机分给未选歌队伍
async function handleRandomAssign() {
  const teams = unassignedTeams.value
  const songs = unassignedSongs.value
  if (teams.length === 0) {
    MessagePlugin.warning('所有队伍都已选歌')
    return
  }
  if (songs.length === 0) {
    MessagePlugin.warning('本轮没有剩余未分配歌曲，请先从歌曲库添加')
    return
  }
  if (songs.length < teams.length) {
    MessagePlugin.warning(`剩余歌曲 ${songs.length} 首不足队伍数 ${teams.length}，将只分配给前 ${songs.length} 个队伍`)
  }

  const assignCount = Math.min(teams.length, songs.length)
  const ok = window.confirm(`一键随机分配：将 ${songs.length} 首剩余歌曲随机分配给 ${teams.length} 个未选歌队伍（本次分配 ${assignCount} 个）？`)
  if (!ok) return

  randomAssigning.value = true
  try {
    // 随机打乱歌曲与队伍
    const shuffledSongs = songs.map(s => s.songId).sort(() => Math.random() - 0.5)
    const shuffledTeams = teams.map(t => t.id).sort(() => Math.random() - 0.5)
    const assignments = []
    for (let i = 0; i < assignCount; i++) {
      assignments.push({ teamId: shuffledTeams[i], songId: shuffledSongs[i] })
    }
    await songStore.assignTeamSongs(assignments, getRoundId())
    MessagePlugin.success(`已随机分配 ${assignCount} 首歌曲`)
    await refreshData()
  } catch (error: any) {
    MessagePlugin.error(error.message || '随机分配失败')
  } finally {
    randomAssigning.value = false
  }
}

async function refreshData() {
  loading.value = true
  try {
    // 从路由参数获取轮次号，确保不同轮次加载各自的选歌数据
    const roundFromRoute = parseInt(route.params.round as string) || 0
    const roundId = roundFromRoute > 0 ? `round-${roundFromRoute}` : seasonStore.currentRoundId
    if (!roundId) {
      MessagePlugin.error('当前轮次未设置')
      return
    }
    // 先加载队伍数据（getTeamName 依赖于 teams），再并行加载歌曲数据
    await teamStore.fetchTeams(roundId)
    console.log('[AdminSongView] teams loaded:', teams.value.length, 'teams')
    
    // 如果 teams 为空，从 dataService 直接读取（防止 seasonStore 干扰）
    if (teams.value.length === 0) {
      const dsData = dsGetTeams(roundId)
      if (dsData.length > 0) {
        console.log('[AdminSongView] 从 dataService 恢复队伍数据:', dsData.length, 'teams')
        teamStore.teams = dsData
      }
    }
    
    await Promise.all([
      songStore.fetchRoundSongs(roundId),
      songStore.fetchTeamSongs(roundId),
      songStore.fetchSongs()
    ])
    console.log('[AdminSongView] all data loaded')
  } catch (error: any) {
    MessagePlugin.error(error.message || '刷新失败')
  } finally {
    loading.value = false
  }
}

watch(getRoundId, refreshData, { immediate: true })

// websocket：管理员释放歌曲、队长抢选、队伍变更后实时刷新
useSfRefresh(() => { void refreshData() }, /\/(?:songs\/|teams\/|performance\/show-format\/song-ballot)/)
</script>

<style scoped lang="scss">
.admin-song-selection {
  padding: 24px;
  max-width: 1400px;
  margin: 0 auto;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 32px;

  h1 {
    font-size: 28px;
    font-weight: 600;
    margin: 0;
  }
}

.section {
  margin-bottom: 40px;

  h2 {
    font-size: 20px;
    font-weight: 600;
    margin-bottom: 16px;
  }
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
  gap: 12px;

  h2 {
    margin: 0;
  }

  .section-actions {
    display: flex;
    gap: 8px;
  }
}

.action-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.add-form {
  padding: 16px 0;

  .add-form-item {
    margin-bottom: 16px;

    label {
      display: block;
      margin-bottom: 8px;
      font-size: 14px;
      font-weight: 500;
      color: var(--text-primary);
    }
  }

  .add-empty {
    font-size: 13px;
    color: var(--text-tertiary);
    padding: 12px;
    background: var(--bg-primary);
    border-radius: 6px;
    margin-bottom: 16px;
  }

  .random-add-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    background: rgba(243, 156, 18, 0.08);
    border: 1px dashed rgba(243, 156, 18, 0.4);
    border-radius: 8px;
    margin-bottom: 12px;

    .random-add-label {
      font-size: 13px;
      font-weight: 600;
      color: #d35400;
    }

    .random-add-hint {
      font-size: 12px;
      color: var(--text-secondary);
      flex: 1;
    }
  }
}

.teams-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 16px;
}

.team-card {
  background: var(--card-bg);
  border-radius: 12px;
  padding: 20px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
  transition: all 0.3s;

  &:hover {
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.1);
  }
}

.team-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
}

.team-name {
  font-size: 18px;
  font-weight: 600;
}

.team-members {
  .captain-info {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;
    padding: 8px 12px;
    background: var(--bg-primary);
    border-radius: 6px;

    .label {
      font-size: 14px;
      color: var(--text-secondary);
    }

    .captain-name {
      font-size: 14px;
      font-weight: 600;
      color: #0052cc;
    }
  }

  .members-list {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .member-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    background: var(--bg-primary);
    border-radius: 6px;
    font-size: 14px;

    .member-name {
      color: var(--text-primary);
    }
  }
}

.song-summary {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 16px;

  @media (max-width: 600px) { grid-template-columns: repeat(2, 1fr); }
}

.song-summary .sum-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 10px;
  border-radius: 10px;
  background: var(--hover-bg);
  border: 1px solid var(--border-color);
}

.song-summary .sum-val { font-size: 22px; font-weight: 800; }
.song-summary .sum-lbl { font-size: 12px; color: var(--text-secondary); }
.song-summary .is-assigned .sum-val { color: #2ba471; }
.song-summary .is-released .sum-val { color: #e6a23c; }
.song-summary .is-pending .sum-val { color: var(--text-tertiary); }

.songs-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 16px;
}

.song-card {
  position: relative;
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 12px;
  padding: 16px 16px 14px;
  overflow: hidden;
  transition: transform 0.2s, box-shadow 0.2s;

  &:hover {
    transform: translateY(-2px);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.1);
  }

  &.is-assigned { border-color: rgba(43, 164, 113, 0.4); }
  &.is-released { border-color: rgba(230, 162, 60, 0.4); }
}

.song-card .sc-band {
  position: absolute;
  top: 0; left: 0; right: 0;
  height: 4px;
  background: var(--border-color);
}

.song-card.is-assigned .sc-band { background: linear-gradient(90deg, #2ba471, #4ecdc4); }
.song-card.is-released .sc-band { background: linear-gradient(90deg, #e6a23c, #f1c40f); }

.sc-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 12px;
}

.sc-title-wrap { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.sc-title { font-size: 17px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sc-sub { font-size: 12px; color: var(--text-tertiary); }

.sc-stats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-bottom: 12px;
}

.sc-stat {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 6px 10px;
  background: var(--hover-bg);
  border-radius: 8px;
}

.sc-stat .k { font-size: 12px; color: var(--text-secondary); }
.sc-stat .v { font-size: 13px; font-weight: 700; }

.sc-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.weight-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;

  &:last-child {
    margin-bottom: 0;
  }
}

.weight-label {
  width: 48px;
  font-size: 12px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.weight-track {
  flex: 1;
  height: 8px;
  background: var(--progress-bg);
  border-radius: 4px;
  overflow: hidden;
}

.weight-fill {
  height: 100%;
  border-radius: 4px;
  transition: width 0.3s ease;

  &.vocal {
    background: linear-gradient(90deg, #e34d59, #f78ba7);
  }

  &.dance {
    background: linear-gradient(90deg, #00a870, #8fd4a0);
  }

  &.charm {
    background: linear-gradient(90deg, #ed7b2f, #ffcbae);
  }
}

.weight-value {
  width: 20px;
  font-size: 12px;
  font-weight: 600;
  text-align: right;
  color: var(--text-primary);
}

.assign-form {
  padding: 16px 0;
}

.assign-song-info {
  margin-bottom: 20px;
  padding: 12px;
  background: var(--bg-primary);
  border-radius: 6px;
}

.assign-label {
  font-size: 14px;
  color: var(--text-secondary);
  margin-right: 8px;
}

.assign-song-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.assign-form-item {
  margin-bottom: 20px;

  label {
    display: block;
    margin-bottom: 8px;
    font-size: 14px;
    font-weight: 500;
    color: var(--text-primary);
  }
}

.assign-form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 24px;
}

.team-song-progress { margin-top: 12px; }
.team-song-progress-row { padding: 10px 0; border-bottom: 1px solid var(--line); }
.team-song-progress-row h3, .team-song-progress-row > p { margin: 0 0 4px; }
.team-song-progress-row h3 { font-size: .92rem; }
.song-team-roster { display: grid; gap: 4px; margin: 8px 0 0; font-size: .82rem; }
.song-team-roster > div { display: grid; grid-template-columns: 5rem minmax(0,1fr); gap: 4px; }
.song-team-roster dt { color: var(--ink-muted); }
.song-team-roster dd { margin: 0; overflow-wrap: anywhere; }
.team-song-progress :deep(.t-pagination) { margin-top: 12px; flex-wrap: wrap; gap: 6px; }
</style>
