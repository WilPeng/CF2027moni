<template>
  <div class="free-team-page work-view" data-layout="play" data-view="PlayerFreeTeamView">
    <div class="page-header">
      <h1>自由组队</h1>
      <p>第{{ currentRound }}公演 · 自选队伍，首位加入者自动成为队长</p>
    </div>

    <div v-if="myTeam" class="my-team-banner">
      <span>你已加入：<strong>{{ myTeam.name }}</strong></span>
      <t-popconfirm v-if="canManageMyTeam && !myTeam.locked" content="锁定后，队伍将暂停加入、退出和移除成员。"
        @confirm="handleManagement({ action: 'lock' })">
        <t-button size="small" variant="outline" :disabled="busy">锁定队伍</t-button>
      </t-popconfirm>
      <t-button v-else-if="canManageMyTeam && myTeam.lockedByCaptain" size="small" variant="outline" :disabled="busy"
        @click="handleManagement({ action: 'unlock' })">解锁队伍</t-button>
    </div>
    <p v-if="selectionLocked" role="status">本轮已投掷公演骰子，队伍和歌曲已锁定。</p>
    <p v-else-if="myTeam?.locked" role="status">你的队伍已锁定。{{ myTeam.lockedByCaptain ? '队长或管理员' : '管理员' }}解锁后才能退出。</p>

    <div class="round-list-control"><t-input v-model="teamSearch" class="round-search" clearable placeholder="搜索队伍或歌曲" aria-label="搜索队伍或歌曲" /><t-checkbox v-model="availableOnly">只看有空位</t-checkbox></div>
    <!-- 按歌曲选择（管理员已为每首歌指定队伍） -->
    <div v-if="songOptions.length > 0" class="song-section">
      <div class="section-title">🎵 按歌曲选择队伍</div>
      <div class="teams-grid">
        <div
          v-for="opt in visibleSongOptions"
          :key="opt.songId"
          class="team-card song-card"
          :class="{ mine: opt.teamId === myTeamId, full: opt.teamId && opt.memberCount >= opt.maxMembers }"
        >
          <div class="tc-head">
            <div class="sc-song-info">
              <span class="sc-song">{{ opt.songName }}</span>
              <span class="sc-style">{{ opt.style }}</span>
            </div>
            <span class="tc-count">{{ opt.memberCount }}/{{ opt.maxMembers }}</span>
          </div>
          <div class="sc-team">队伍：{{ opt.teamName }}</div>
          <div class="sc-meta">
            <span>🎲 {{ opt.difficulty ?? '-' }} 面</span>
            <span>⚠️ {{ opt.risk ?? '-' }}</span>
            <span>🎤 {{ opt.baseVocal ?? '-' }}</span>
            <span>💃 {{ opt.baseDance ?? '-' }}</span>
            <span>★ {{ ({ vocal: '声乐', dance: '舞蹈', charm: '魅力' } as Record<string,string>)[opt.mainAttribute || ''] || '-' }}</span>
          </div>
          <div class="tc-members">
            <span v-for="m in membersOf(opt.teamId)" :key="m.playerId" class="member-chip">
              <UserAvatar class="chip-av" :name="m.player?.name || m.playerId" :avatar="m.player?.avatar ?? undefined" />
              {{ m.player?.name || m.playerId }}
              <em v-if="isCaptain(opt.teamId, m.playerId)">队长</em>
            </span>
            <span v-if="membersOf(opt.teamId).length === 0" class="empty">暂无成员</span>
          </div>
          <div class="tc-actions">
            <t-button v-if="opt.locked" theme="default" disabled>队伍已锁定</t-button>
            <t-button v-else-if="opt.teamId === myTeamId" theme="danger" variant="outline" :disabled="selectionLocked" :loading="busy" @click="handleLeave">退出队伍</t-button>
            <t-button
              v-else-if="!myTeamId && opt.teamId && opt.memberCount < opt.maxMembers"
              theme="primary"
              :disabled="selectionLocked"
              :loading="busy"
              @click="handleJoinSong(opt.songId)"
            >选择此歌</t-button>
            <t-button v-else theme="default" disabled>
              {{ opt.teamId && opt.memberCount >= opt.maxMembers ? '已满员' : '已加入其他队' }}
            </t-button>
          </div>
        </div>
      </div>
    </div>

    <!-- 队伍列表（无歌曲映射时可直接加入） -->
    <div class="section-title" style="margin-top: 20px">
      {{ songOptions.length > 0 ? '队伍一览' : '可加入的队伍' }}
    </div>
    <div class="teams-grid">
      <div
        v-for="t in visibleTeamOptions"
        :key="t.id"
        class="team-card"
        :class="{ mine: t.id === myTeamId, full: t.memberCount >= t.maxMembers }"
      >
        <div class="tc-head">
          <span class="tc-name">{{ t.name }}</span>
          <span class="tc-count">{{ t.memberCount }}/{{ t.maxMembers }}</span>
        </div>
        <div class="tc-members">
          <span v-for="m in t.members" :key="m.playerId" class="member-chip">
            <UserAvatar class="chip-av" :name="m.player?.name || m.playerId" :avatar="m.player?.avatar ?? undefined" />
            {{ m.player?.name || m.playerId }}
            <em v-if="m.playerId === t.captainId">队长</em>
            <t-popconfirm v-else-if="canManageMyTeam && t.id === myTeamId && !t.locked"
              :content="`将 ${m.player?.name || m.playerId} 移出队伍？`"
              @confirm="handleManagement({ action: 'kick', playerId: m.playerId })">
              <t-button size="small" variant="text" theme="danger" :disabled="busy"
                :aria-label="`移除 ${m.player?.name || m.playerId}`">移除</t-button>
            </t-popconfirm>
          </span>
          <span v-if="t.members.length === 0" class="empty">暂无成员</span>
        </div>
        <div class="tc-actions">
          <t-button v-if="t.locked" theme="default" disabled>队伍已锁定</t-button>
          <t-button v-else-if="t.id === myTeamId" theme="danger" variant="outline" :disabled="selectionLocked" :loading="busy" @click="handleLeave">退出队伍</t-button>
          <t-button
            v-else-if="songOptions.length === 0 && !myTeamId && t.memberCount < t.maxMembers"
            theme="primary"
            :disabled="selectionLocked"
            :loading="busy"
            @click="handleJoin(t.id)"
          >加入</t-button>
          <t-button v-else theme="default" disabled>
            {{ t.memberCount >= t.maxMembers ? '已满员' : (songOptions.length > 0 ? '按歌曲选择' : '已加入其他队') }}
          </t-button>
        </div>
      </div>
      <t-empty v-if="visibleTeamOptions.length === 0" :description="teams.length ? '没有符合条件的队伍' : '管理员尚未配置队伍结构'" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { MessagePlugin } from 'tdesign-vue-next'
import { getFreeTeams, joinFreeTeam, leaveFreeTeam, manageFreeTeam, getSongGroupOptions, selectSongForGroup } from '../../services/api'
import type { FreeTeam, FreeTeamOperation, SongGroupOption } from '../../services/api'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useAuthStore } from '../../stores/authStore'
import UserAvatar from '../../components/common/UserAvatar.vue'

const route = useRoute()
const authStore = useAuthStore()
const currentRound = computed(() => parseInt(route.params.round as string) || 1)
const roundId = computed(() => `round-${currentRound.value}`)

const teams = ref<FreeTeam[]>([])
const songOptions = ref<SongGroupOption[]>([])
const myTeamId = ref<string | null>(null)
const selectionLocked = ref(false)
const captainManagementOpen = ref(false)
const busy = ref(false)
const teamSearch = ref('')
const availableOnly = ref(false)
const matchTeam = (name: string) => name.toLocaleLowerCase().includes(teamSearch.value.trim().toLocaleLowerCase())
const visibleSongOptions = computed(() => songOptions.value.filter(option =>
  (matchTeam(option.songName) || matchTeam(option.teamName || '')) &&
  (!availableOnly.value || (!option.locked && option.memberCount < option.maxMembers) || option.teamId === myTeamId.value)
))
const visibleTeamOptions = computed(() => teams.value.filter(team =>
  matchTeam(team.name) && (!availableOnly.value || (!team.locked && team.memberCount < team.maxMembers) || team.id === myTeamId.value)
))

const myTeam = computed(() => teams.value.find(t => t.id === myTeamId.value))
const canManageMyTeam = computed(() => authStore.isPlayer && captainManagementOpen.value && !selectionLocked.value &&
  Boolean(myTeam.value && myTeam.value.captainId === authStore.currentUser?.id))

function membersOf(teamId: string | null) {
  if (!teamId) return []
  return teams.value.find(t => t.id === teamId)?.members || []
}

function isCaptain(teamId: string | null, playerId: string) {
  if (!teamId) return false
  return teams.value.find(t => t.id === teamId)?.captainId === playerId
}

let loadSequence = 0
async function load() {
  const round = roundId.value
  const sequence = ++loadSequence
  try {
    const [res, songRes] = await Promise.all([
      getFreeTeams(round),
      getSongGroupOptions(round).catch(() => ({ options: [] }))
    ])
    if (round !== roundId.value || sequence !== loadSequence) return
    teams.value = res.teams
    myTeamId.value = res.myTeamId
    selectionLocked.value = res.selectionLocked
    captainManagementOpen.value = res.captainManagementOpen
    songOptions.value = songRes.options.filter(o => o.teamId)
  } catch (e: any) {
    console.error(e)
  }
}

async function handleJoin(teamId: string) {
  busy.value = true
  try {
    await joinFreeTeam(roundId.value, teamId)
    MessagePlugin.success('已加入队伍')
    await load()
  } catch (e: any) {
    MessagePlugin.error(e?.message || '加入失败')
  } finally {
    busy.value = false
  }
}

async function handleJoinSong(songId: string) {
  busy.value = true
  try {
    await selectSongForGroup(roundId.value, songId)
    MessagePlugin.success('已加入该歌曲对应的队伍')
    await load()
  } catch (e: any) {
    MessagePlugin.error(e?.message || '加入失败')
  } finally {
    busy.value = false
  }
}

async function handleLeave() {
  busy.value = true
  try {
    await leaveFreeTeam(roundId.value)
    MessagePlugin.success('已退出队伍')
    await load()
  } catch (e: any) {
    MessagePlugin.error(e?.message || '退出失败')
  } finally {
    busy.value = false
  }
}

async function handleManagement(operation: FreeTeamOperation) {
  if (!canManageMyTeam.value || !myTeam.value || busy.value) return
  busy.value = true
  try {
    await manageFreeTeam(roundId.value, myTeam.value.id, operation)
    MessagePlugin.success({ kick: '已移除队员', lock: '队伍已锁定', unlock: '队伍已解锁' }[operation.action])
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '管理队伍失败')
  } finally {
    await load()
    busy.value = false
  }
}

useSfRefresh(load, '/teams|/concurrent|/season|/performance/roll-rating|/performance/restart')
watch(roundId, () => {
  teams.value = []
  songOptions.value = []
  myTeamId.value = null
  selectionLocked.value = false
  captainManagementOpen.value = false
  void load()
}, { immediate: true })
</script>

<style scoped lang="scss">
.free-team-page { padding: 16px; max-width: 1000px; margin: 0 auto; }
.page-header { margin-bottom: 16px; h1 { margin: 0 0 6px; font-size: 22px; } p { margin: 0; color: var(--text-secondary); font-size: 13px; } }
.section-title { font-size: 15px; font-weight: 700; margin-bottom: 12px; }
.my-team-banner { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-bottom: 14px; padding: 10px 14px; border-radius: 10px; background: rgba(255,215,0,0.12); border: 1px solid rgba(255,215,0,0.4); strong { color: #ffb300; } }
.teams-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 14px; }
.team-card { border: 1px solid var(--border-color); border-radius: 12px; padding: 14px; background: var(--card-bg); display: flex; flex-direction: column; gap: 10px; }
.team-card.mine { border: 2px solid #ffd700; box-shadow: 0 0 14px rgba(255,215,0,0.4); }
.team-card.full { opacity: 0.85; }
.team-card.song-card { border-left: 4px solid #3860df; }
.tc-head { display: flex; justify-content: space-between; align-items: center; }
.tc-head .tc-name { font-size: 16px; font-weight: 700; }
.tc-head .tc-count { font-size: 13px; color: var(--text-secondary); }
.sc-song-info { display: flex; flex-direction: column; }
.sc-song { font-size: 15px; font-weight: 700; }
.sc-style { font-size: 12px; color: var(--text-tertiary); }
.sc-team { font-size: 13px; color: var(--text-secondary); }
.sc-meta { display: flex; flex-wrap: wrap; gap: 6px; span { font-size: 11px; padding: 1px 7px; border-radius: 7px; background: var(--hover-bg); color: var(--text-secondary); } }
.tc-members { display: flex; flex-wrap: wrap; gap: 6px; min-height: 28px; }
.member-chip { padding: 2px 8px; border-radius: 10px; background: var(--hover-bg); font-size: 12px; display: inline-flex; align-items: center; gap: 5px; em { color: #ffb300; font-style: normal; margin-left: 4px; font-size: 11px; } }
.member-chip .chip-av { width: 18px; height: 18px; border-radius: 50%; overflow: hidden; display: inline-flex; flex-shrink: 0; background: var(--card-bg); }
.tc-members .empty { font-size: 12px; color: var(--text-tertiary); }
.tc-actions { display: flex; }
</style>
