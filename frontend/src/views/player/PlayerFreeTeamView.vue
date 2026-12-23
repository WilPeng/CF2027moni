<template>
  <div class="free-team-page work-view" data-layout="play" data-view="PlayerFreeTeamView">
    <header class="free-header">
      <div>
        <p class="round-label">第 {{ currentRound }} 公演</p>
        <h1>自由组队</h1>
      </div>
      <p>空队的首位成员成为队长。加入已有队长的队伍后，须经队长确认才能投掷公演骰子。</p>
    </header>

    <p v-if="loadError" class="team-notice" role="alert">
      {{ loadError }} <t-button size="small" variant="text" @click="load">重试</t-button>
    </p>
    <t-loading v-else-if="loading && !teams.length" text="正在读取队伍…" />

    <section v-if="myTeam" class="my-team" aria-labelledby="own-team-heading">
      <header class="own-team-header">
        <div>
          <p>我的队伍 <span v-if="isCaptain" class="team-label">队长</span></p>
          <h2 id="own-team-heading">{{ myTeam.name }}</h2>
          <span class="own-song">{{ songByTeam.get(myTeam.id)?.songName || '曲目待定' }}</span>
        </div>
        <div class="own-capacity">
          <strong>{{ myTeam.memberCount }}<small> / {{ myTeam.maxMembers }}</small></strong>
          <span>已占席位</span>
          <progress :value="myTeam.memberCount" :max="myTeam.maxMembers" aria-label="已占席位" />
        </div>
      </header>

      <div class="own-team-body">
        <div class="own-team-status">
          <p v-if="myMembership?.awaitingCaptainApproval" class="team-label pending" role="status">待队长确认 · 公演骰子暂不可投掷</p>
          <p v-if="myTeam.locked" class="team-label" role="status">{{ myTeam.lockedByCaptain ? '队长已锁队' : '管理员已锁队' }}</p>
          <p v-if="selectionLocked" class="team-label" role="status">已掷骰 · 无法自行换队或换歌</p>
        </div>

        <section v-if="pendingMembers.length" class="roster-section pending-section" aria-labelledby="pending-heading">
          <header class="roster-heading">
            <h3 id="pending-heading">待确认 <span>{{ pendingMembers.length }}</span></h3>
            <p v-if="isCaptain">确认后，队员即可按公演规则掷骰。</p>
          </header>
          <ul class="roster">
            <li v-for="member in pendingMembers" :key="member.playerId" class="roster-row">
              <span class="member-avatar"><UserAvatar :name="memberName(member)" :avatar="member.player?.avatar ?? undefined" /></span>
              <strong class="member-name">{{ memberName(member) }}<small v-if="member.playerId === myId"> · 你</small></strong>
              <div v-if="canManage && (!myTeam.locked || myTeam.lockedByCaptain)" class="roster-actions">
                <t-button size="small" variant="outline" theme="primary" :disabled="busy" @click="manage({ action: 'approve', playerId: member.playerId })">确认入队</t-button>
                <t-button size="small" variant="text" theme="danger" :disabled="busy" @click="confirmRemoval(member)">移出</t-button>
              </div>
            </li>
          </ul>
        </section>

        <section class="roster-section" aria-labelledby="members-heading">
          <header class="roster-heading"><h3 id="members-heading">正式成员 <span>{{ confirmedMembers.length }}</span></h3></header>
          <ul class="roster">
            <li v-for="member in confirmedMembers" :key="member.playerId" class="roster-row">
              <span class="member-avatar"><UserAvatar :name="memberName(member)" :avatar="member.player?.avatar ?? undefined" /></span>
              <strong class="member-name">{{ memberName(member) }}<small v-if="member.playerId === myId"> · 你</small></strong>
              <span v-if="member.playerId === myTeam.captainId" class="team-label">{{ myTeam.presetCaptainId ? '指定队长' : '队长' }}</span>
              <div v-else-if="isCaptain && (member.ratingRolled || (canManage && !myTeam.locked))" class="roster-actions">
                <span v-if="member.ratingRolled" class="member-note">已掷骰</span>
                <t-button v-if="canManage && !myTeam.locked" size="small" variant="text" theme="danger"
                  :disabled="busy" :aria-label="`移出 ${memberName(member)}`" @click="confirmRemoval(member)">移出</t-button>
              </div>
            </li>
          </ul>
        </section>

        <footer v-if="showTeamActions" class="own-team-actions">
          <t-button v-if="canManage && myTeam.lockedByCaptain" size="small" variant="outline" :disabled="busy"
            @click="manage({ action: 'unlock' })">解锁队伍</t-button>
          <t-button v-else-if="canManage && !myTeam.locked" size="small" variant="outline" :disabled="busy"
            @click="confirmLock">锁定队伍</t-button>
          <t-button v-if="canLeave" size="small" variant="text" theme="danger" :disabled="busy"
            @click="confirmLeave">{{ myMembership?.awaitingCaptainApproval ? '撤回入队' : '退出队伍' }}</t-button>
        </footer>
      </div>
    </section>

    <section v-if="!loading || teams.length" class="team-directory" aria-labelledby="directory-heading">
      <header class="directory-header">
        <h2 id="directory-heading">{{ myTeam ? '其他队伍' : '队伍一览' }}</h2>
        <div class="directory-tools">
          <t-input v-model="teamSearch" class="directory-search" clearable placeholder="搜索队伍、队长或曲目" aria-label="搜索队伍、队长或曲目" />
          <t-checkbox v-model="availableOnly">只看可加入</t-checkbox>
        </div>
      </header>
      <div v-if="visibleTeams.length" class="directory-grid">
        <article v-for="team in visibleTeams" :key="team.id" class="directory-card">
          <header>
            <h3>{{ team.name }}</h3>
            <span class="team-label">{{ team.memberCount }} / {{ team.maxMembers }} 人</span>
          </header>
          <div class="directory-song">
            <strong>{{ songByTeam.get(team.id)?.songName || '曲目待定' }}</strong>
            <span>{{ songDetails(team.id) }}</span>
          </div>
          <ul v-if="team.members.length" class="directory-members" aria-label="队伍成员">
            <li v-for="member in team.members" :key="member.playerId" class="directory-member">
              <span class="member-avatar"><UserAvatar :name="memberName(member)" :avatar="member.player?.avatar ?? undefined" /></span>
              <span>{{ memberName(member) }}</span>
              <small v-if="member.playerId === team.captainId">{{ team.presetCaptainId ? '指定队长' : '队长' }}</small>
            </li>
          </ul>
          <p v-else class="member-note">暂无成员</p>
          <footer>
            <t-button v-if="joinAction(team)" block variant="outline" theme="primary" :disabled="busy" @click="join(team)">
              {{ team.captainId ? '加入队伍' : '加入并担任队长' }}
            </t-button>
            <span v-else class="member-note">{{ team.locked ? '已锁队' : team.memberCount >= team.maxMembers ? '已满员' : myTeam ? '你已有队伍' : '个人队伍已锁定' }}</span>
          </footer>
        </article>
      </div>
      <p v-else-if="!loadError" class="directory-empty" role="status">
        {{ teams.length === 0 ? '管理员尚未配置队伍' : teams.length === 1 && myTeam ? '本轮暂无其他队伍' : '没有符合条件的队伍' }}
      </p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import { getFreeTeams, joinFreeTeam, leaveFreeTeam, manageFreeTeam, getSongGroupOptions } from '../../services/api'
import type { FreeTeam, FreeTeamMember, FreeTeamOperation, SongGroupOption } from '../../services/api'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useAuthStore } from '../../stores/authStore'
import UserAvatar from '../../components/common/UserAvatar.vue'

const route = useRoute()
const authStore = useAuthStore()
const currentRound = computed(() => Number(route.params.round) || 1)
const roundId = computed(() => `round-${currentRound.value}`)
const teams = ref<FreeTeam[]>([])
const songOptions = ref<SongGroupOption[]>([])
const myId = computed(() => authStore.currentUser?.id)
const myTeamId = ref<string | null>(null)
const selectionLocked = ref(false)
const captainManagementOpen = ref(false)
const loading = ref(true)
const busy = ref(false)
const loadError = ref('')
const teamSearch = ref('')
const availableOnly = ref(false)

const songByTeam = computed(() => new Map(songOptions.value.map(song => [song.teamId, song])))
const myTeam = computed(() => teams.value.find(team => team.id === myTeamId.value))
const myMembership = computed(() => myTeam.value?.members.find(member => member.playerId === myId.value))
const isCaptain = computed(() => Boolean(myTeam.value && myTeam.value.captainId === myId.value))
const canManage = computed(() => authStore.isPlayer && isCaptain.value && captainManagementOpen.value)
const canLeave = computed(() => Boolean(myTeam.value && !selectionLocked.value && !myTeam.value.locked &&
  myTeam.value.presetCaptainId !== myId.value))
const showTeamActions = computed(() => canLeave.value || (canManage.value && (!myTeam.value?.locked || myTeam.value.lockedByCaptain)))
const pendingMembers = computed(() => myTeam.value?.members.filter(member => member.awaitingCaptainApproval) ?? [])
const confirmedMembers = computed(() => (myTeam.value?.members.filter(member => !member.awaitingCaptainApproval) ?? [])
  .sort((a, b) => Number(b.playerId === myTeam.value?.captainId) - Number(a.playerId === myTeam.value?.captainId)))
const memberName = (member: FreeTeamMember) => member.player?.name || member.playerId
const hasSpace = (team: FreeTeam) => !team.locked && team.memberCount < team.maxMembers
const joinAction = (team: FreeTeam) => !myTeam.value && !selectionLocked.value && hasSpace(team)
const visibleTeams = computed(() => {
  const search = teamSearch.value.trim().toLocaleLowerCase()
  return teams.value.filter(team => team.id !== myTeamId.value && (!availableOnly.value || hasSpace(team)) &&
    [team.name, songByTeam.value.get(team.id)?.songName, team.members.find(member => member.playerId === team.captainId)?.player?.name]
      .some(value => value?.toLocaleLowerCase().includes(search)))
})

function songDetails(teamId: string) {
  const song = songByTeam.value.get(teamId)
  if (!song) return ''
  const attributes: Record<string, string> = { vocal: '声乐', dance: '舞蹈', charm: '魅力' }
  return [
    song.style,
    song.difficulty != null && `${song.difficulty} 面骰`,
    song.risk != null && `风险 ${song.risk}`,
    song.baseVocal != null && `声乐 ${song.baseVocal}`,
    song.baseDance != null && `舞蹈 ${song.baseDance}`,
    song.mainAttribute && attributes[song.mainAttribute] && `主属性 ${attributes[song.mainAttribute]}`
  ].filter(Boolean).join(' · ')
}

let loadSequence = 0
async function load() {
  const round = roundId.value
  const sequence = ++loadSequence
  try {
    const [result, songs] = await Promise.all([getFreeTeams(round), getSongGroupOptions(round)])
    if (sequence !== loadSequence) return
    teams.value = result.teams
    myTeamId.value = result.myTeamId
    selectionLocked.value = result.selectionLocked
    captainManagementOpen.value = result.captainManagementOpen
    songOptions.value = songs.options
    loadError.value = ''
  } catch (error) {
    if (sequence === loadSequence) loadError.value = error instanceof Error ? error.message : '获取队伍失败'
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}

async function run(action: (round: string) => Promise<string>) {
  if (busy.value) return
  const round = roundId.value
  busy.value = true
  try {
    const message = await action(round)
    if (round === roundId.value) MessagePlugin.success(message)
  } catch (error) {
    if (round === roundId.value) MessagePlugin.error(error instanceof Error ? error.message : '操作失败')
  } finally {
    if (round === roundId.value) await load()
    busy.value = false
  }
}

function join(team: FreeTeam) {
  if (!joinAction(team)) return
  void run(async round => {
    const result = await joinFreeTeam(round, team.id)
    return result.awaitingCaptainApproval ? '已加入，等待队长确认' : '已加入队伍'
  })
}

function manage(operation: FreeTeamOperation) {
  const team = myTeam.value
  if (!canManage.value || !team) return
  void run(async round => {
    const result = await manageFreeTeam(round, team.id, operation)
    if (result?.ratingReset) return '已移出队员，并清除原公演骰子结果'
    return { approve: '已确认入队', kick: '已移出队员', lock: '队伍已锁定', unlock: '队伍已解锁' }[operation.action]
  })
}

function confirmAction(header: string, body: string, onConfirm: () => void, confirmBtn = '确认') {
  const round = roundId.value
  const teamId = myTeamId.value
  const dialog = DialogPlugin.confirm({
    header, body, confirmBtn, theme: 'warning',
    onConfirm: () => {
      dialog.destroy()
      if (round === roundId.value && teamId === myTeamId.value) onConfirm()
    },
    onCancel: () => dialog.destroy()
  })
}

function confirmRemoval(member: FreeTeamMember) {
  const body = member.ratingRolled
    ? '移出后，原曲目的公演骰子结果会被清除。该选手需要按新队伍的曲目重新掷骰。'
    : '该选手可以重新选择队伍。若已有公演骰子结果，移出时会一并清除。'
  confirmAction(`移出 ${memberName(member)}`, body, () => manage({ action: 'kick', playerId: member.playerId }), '确认移出')
}

function confirmLock() {
  confirmAction('锁定队伍', '锁定期间暂停加入和退出。队长仍可处理待确认名单，解锁后可调整正式成员。',
    () => manage({ action: 'lock' }))
}

function confirmLeave() {
  const pending = myMembership.value?.awaitingCaptainApproval
  confirmAction(pending ? '撤回入队' : '退出队伍',
    isCaptain.value ? '退出后，队伍有其他成员时会由一位成员接任队长。' : '确认后，你可以重新选择队伍。', () => {
      if (!canLeave.value) return
      void run(async round => {
        await leaveFreeTeam(round)
        return pending ? '已撤回入队' : '已退出队伍'
      })
    })
}

useSfRefresh(load, '/teams|/songs|/concurrent|/season|/performance/roll-rating|/performance/reset-rating|/performance/restart|/song-ballot')
watch(roundId, () => {
  teams.value = []
  songOptions.value = []
  myTeamId.value = null
  selectionLocked.value = false
  captainManagementOpen.value = false
  loadError.value = ''
  teamSearch.value = ''
  availableOnly.value = false
  loading.value = true
  void load()
}, { immediate: true })
</script>

<style scoped lang="scss">
.free-team-page { display: grid; gap: clamp(20px, 3vw, 36px); max-width: 1220px; margin-inline: auto; min-width: 0; }
.free-header { display: flex; justify-content: space-between; align-items: end; gap: 12px 32px; flex-wrap: wrap; }
.free-header h1 { margin: 0; font-size: clamp(32px, 5vw, 56px); font-weight: 900; line-height: 1.08; letter-spacing: -.05em; }
.free-header p { margin: 0; color: var(--ink-muted); line-height: 1.6; max-width: 24rem; }
.free-header .round-label { margin-bottom: 5px; font-size: .82rem; font-weight: 750; }
.my-team { border: 2px solid var(--ink); background: var(--surface); box-shadow: 5px 5px 0 var(--ink); }
.own-team-header { display: flex; gap: 16px; justify-content: space-between; align-items: end; padding: clamp(16px, 3vw, 30px); background: #c9f3dc; color: #17241d; border-bottom: 2px solid #17241d; }
.own-team-header p { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 5px; font-weight: 750; font-size: .84rem; }
.own-team-header h2 { margin: 0; font-size: clamp(25px, 3.5vw, 39px); font-weight: 900; overflow-wrap: anywhere; }
.own-song { display: block; margin-top: 5px; font-size: .91rem; }
.own-capacity { display: grid; justify-items: end; gap: 4px; min-width: 80px; white-space: nowrap; }
.own-capacity strong { font-size: clamp(24px, 3.5vw, 36px); line-height: 1; font-variant-numeric: tabular-nums; }
.own-capacity small, .own-capacity span { font-size: .8rem; }
.own-capacity progress { width: clamp(74px, 14vw, 126px); height: 7px; accent-color: #16543a; }
.own-team-body { display: grid; gap: 16px; padding: clamp(12px, 2.4vw, 24px); }
.own-team-status { display: flex; flex-wrap: wrap; gap: 6px; }
.own-team-status:empty { display: none; }
.team-label { display: inline-flex; align-items: center; margin: 0; padding: 3px 8px; background: var(--surface-muted); color: var(--ink); border: 1px solid var(--line); font-size: .76rem; font-weight: 700; line-height: 1.4; }
.team-label.pending { background: #fff0bf; color: #543900; border-color: #b1872f; }
.roster-section { min-width: 0; }
.roster-heading { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: baseline; margin-bottom: 8px; }
.roster-heading h3 { margin: 0; font-size: 1rem; font-weight: 800; }
.roster-heading h3 span { margin-left: 3px; font-size: .85rem; color: var(--ink-muted); }
.roster-heading p { margin: 0; font-size: .83rem; color: var(--ink-muted); }
.roster, .directory-members { list-style: none; margin: 0; padding: 0; }
.roster { border: 1px solid var(--line); }
.roster-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 10px; align-items: center; min-height: 52px; padding: 7px 10px; }
.roster-row + .roster-row { border-top: 1px solid var(--line); }
.member-avatar { display: inline-grid; place-items: center; overflow: hidden; width: 34px; height: 34px; flex: none; border-radius: 50%; background: var(--surface-muted); }
.member-name { overflow-wrap: anywhere; font-size: .94rem; }
.member-name small, .member-note { color: var(--ink-muted); font-weight: 500; font-size: .8rem; }
.roster-actions, .own-team-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px; }
.own-team-actions { padding-top: 10px; border-top: 1px solid var(--line); }
.directory-header, .directory-tools, .directory-card header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px 16px; }
.directory-header { margin-bottom: 14px; }
.directory-header h2, .directory-card h3 { margin: 0; font-weight: 850; overflow-wrap: anywhere; }
.directory-search { width: min(250px, 100%); }
.directory-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 255px), 1fr)); gap: 14px; }
.directory-card { display: flex; flex-direction: column; min-width: 0; gap: 12px; padding: 15px; border: 1px solid var(--line); background: var(--surface); }
.directory-card footer { margin-top: auto; padding-top: 4px; }
.directory-card h3 { font-size: 1.05rem; }
.directory-song { display: grid; gap: 4px; padding: 8px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
.directory-song span:empty { display: none; }
.directory-song span, .directory-member small { font-size: .76rem; color: var(--ink-muted); }
.directory-members { display: flex; flex-wrap: wrap; gap: 5px 12px; }
.directory-member { display: inline-flex; flex-wrap: wrap; gap: 4px; align-items: center; font-size: .82rem; overflow-wrap: anywhere; }
.directory-member .member-avatar { width: 22px; height: 22px; }
.directory-card p { margin: 0; }
.directory-empty, .team-notice { margin: 0; padding: 14px; border: 1px solid var(--line); color: var(--ink-muted); }
@media (max-width: 520px) {
  .directory-tools { width: 100%; }
  .directory-search { flex: 1 1 185px; }
  .pending-section .roster-row:has(.roster-actions) { grid-template-columns: auto minmax(0, 1fr); }
  .pending-section .roster-actions { grid-column: 2; justify-content: flex-start; }
}
</style>
