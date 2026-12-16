<template>
  <div class="admin-captain work-view" data-layout="flow" data-view="AdminCaptainView">
    <header class="view-intro">
      <div><h1>队长选举</h1><p>第 {{ currentRound }} 公演 · {{ assignedCount }} / {{ teams.length }} 支队伍已有队长</p></div>
      <t-button variant="outline" :loading="loading" :disabled="saving" @click="loadData">刷新</t-button>
    </header>

    <RoundSections v-model="section" :sections="sections" label="队长选举工作区" />
    <section v-if="section === 'teams'" class="round-panel">
      <div class="round-panel-head">
        <div><h2>队伍席位</h2><p>选中队伍即可指定、替换或取消队长。</p></div>
        <div class="round-toolbar">
          <PreviousLineupDialog :round="currentRound" @changed="teamStore.fetchTeams(roundId)" />
          <t-button theme="primary" :disabled="loading || saving || !votePlan.length" @click="openPlan('votes')">按得票补齐空缺</t-button>
          <t-button variant="outline" :disabled="loading || saving || !randomPlanAvailable" @click="openPlan('random')">随机补齐空缺</t-button>
        </div>
      </div>
      <div class="round-list-control">
        <t-checkbox v-model="onlyVacancies">只看没有队长的队伍</t-checkbox>
        <span class="round-inline-note">已投票 {{ voterCount }} 人 · 可参选 {{ players.length }} 人</span>
      </div>
      <div v-if="visibleTeams.length" class="round-table-scroll">
        <table class="round-table captain-table">
          <thead><tr><th>队伍</th><th>在队 / 容量</th><th>现任队长</th><th>得票</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="team in visibleTeams" :key="team.id">
              <th scope="row">{{ team.name }}</th>
              <td>{{ team.members?.length ?? 0 }} / {{ team.maxMembers }}</td>
              <td>{{ team.captainId ? playerName(team.captainId) : '待指定' }}</td>
              <td>{{ team.captainId ? (voteCounts.get(team.captainId) ?? 0) : '—' }}</td>
              <td>
                <div class="round-toolbar">
                  <t-button size="small" :theme="team.captainId ? 'default' : 'primary'" :variant="team.captainId ? 'outline' : 'base'"
                    :disabled="loading || saving" @click="openTeam(team)">{{ team.captainId ? '更换队长' : '指定队长' }}</t-button>
                  <t-popconfirm v-if="team.captainId" content="取消队长后，该选手仍留在队内。确定继续？" @confirm="clearCaptain(team)">
                    <t-button size="small" theme="danger" variant="text" :disabled="loading || saving">取消队长</t-button>
                  </t-popconfirm>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <t-empty v-else :description="loading ? '正在读取队伍' : teams.length ? '每支队伍都有队长' : '请先在预先准备页创建队伍'" />
    </section>

    <section v-else class="round-panel">
      <div class="round-panel-head">
        <div><h2>候选人票数</h2><p>已投票 {{ voterCount }} 人，共 {{ votes.length }} 票。</p></div>
        <t-input v-model="leaderSearch" class="round-search" aria-label="筛选候选人" placeholder="筛选候选人" clearable />
      </div>
      <div v-if="leaderboard.length" class="round-table-scroll">
        <table class="round-table">
          <thead><tr><th>候选人</th><th>票数</th><th>本轮队伍</th></tr></thead>
          <tbody>
            <tr v-for="player in visibleLeaders" :key="player.id">
              <th scope="row">{{ player.name }}</th><td>{{ voteCounts.get(player.id) ?? 0 }}</td>
              <td>{{ memberTeam.get(player.id)?.name || '未入队' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <t-empty v-else description="没有符合条件的候选人" />
      <t-pagination v-if="leaderboard.length > leaderLimit" v-model="leaderPage" :total="leaderboard.length"
        :page-size="leaderLimit" :show-page-size="false" :folded-max-page-btn="4" size="small" />
    </section>

    <section v-if="section === 'votes' && votes.length" class="round-panel vote-audit">
      <div class="round-panel-head"><h2>投票明细</h2><t-button variant="outline" @click="auditOpen = !auditOpen">{{ auditOpen ? '收起明细' : '查看明细' }}</t-button></div>
      <template v-if="auditOpen">
        <div class="round-table-scroll">
          <table class="round-table">
            <thead><tr><th>投票人</th><th>投给</th></tr></thead>
            <tbody><tr v-for="vote in visibleVotes" :key="vote.voterId + vote.targetId"><td>{{ vote.voterName }}</td><td>{{ vote.targetName }}</td></tr></tbody>
          </table>
        </div>
        <t-pagination v-if="votes.length > leaderLimit" v-model="auditPage" :total="votes.length"
          :page-size="leaderLimit" :show-page-size="false" :folded-max-page-btn="4" size="small" />
      </template>
    </section>

    <t-dialog v-model:visible="pickerOpen" :header="pickerTeam ? pickerTeam.name + ' · 指定队长' : '指定队长'"
      width="680px" :footer="false" :close-on-overlay-click="false" :close-btn="!saving">
      <template v-if="pickerTeam">
        <p class="round-inline-note">{{ pickerTeam.members?.length ?? 0 }} / {{ pickerTeam.maxMembers }} 人。可选队内成员，或将未分队选手加入有空位的队伍。</p>
        <t-input v-model="pickerSearch" aria-label="在本队候选人中筛选" placeholder="筛选可任队长的选手" clearable />
        <p v-if="rankHistoryUnavailable" class="round-inline-note" role="status">部分公演排名未能读取，可刷新后重试。</p>
        <div class="round-table-scroll picker-table">
          <table class="round-table">
            <thead><tr><th>选手</th><th>得票</th><th aria-sort="ascending">历史排名</th><th>当前归属</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="player in visiblePicker" :key="player.id">
                <th scope="row">{{ player.name }}</th><td>{{ voteCounts.get(player.id) ?? 0 }}</td>
                <td class="rank-history">{{ formatRankHistory(player.id) }}</td>
                <td>{{ memberTeam.has(player.id) ? '本队成员' : '未入队' }}</td>
                <td><t-button :loading="saving && savingPlayer === player.id" :disabled="saving" variant="outline" size="small"
                  @click="assignCaptain(pickerTeam, player.id)">任命 {{ player.name }}</t-button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <t-empty v-if="!pickerCandidates.length" description="没有可用候选人" />
        <t-pagination v-if="pickerCandidates.length > pickerLimit" v-model="pickerPage" :total="pickerCandidates.length"
          :page-size="pickerLimit" :show-page-size="false" :folded-max-page-btn="4" size="small" />
      </template>
    </t-dialog>

    <t-dialog v-model:visible="planOpen" :header="planTitle" width="600px" :footer="false"
      :close-on-overlay-click="false" :close-btn="!saving">
      <p class="round-inline-note">将为 {{ plan.length }} 支空缺队伍任命队长。请核对名单后应用。</p>
      <div class="round-table-scroll batch-plan">
        <table class="round-table">
          <thead><tr><th>队伍</th><th>拟任队长</th><th>得票</th></tr></thead>
          <tbody><tr v-for="{ team, player } in plan" :key="team.id">
            <th scope="row">{{ team.name }}</th><td>{{ player.name }}</td><td>{{ voteCounts.get(player.id) ?? 0 }}</td>
          </tr></tbody>
        </table>
      </div>
      <div class="round-toolbar plan-actions">
        <t-button variant="outline" :disabled="saving" @click="planOpen = false">取消</t-button>
        <t-button theme="primary" :loading="saving" :disabled="!plan.length" @click="applyPlan">应用分配</t-button>
      </div>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { MessagePlugin } from 'tdesign-vue-next'
import { getAudienceVoteRanking, getCaptainVoteDetails, getPlayerScores, setTeamCaptain } from '../../services/api'
import { usePlayerStore } from '../../stores/playerStore'
import { useSeasonStore } from '../../stores/seasonStore'
import { useTeamStore } from '../../stores/teamStore'
import RoundSections from '../../components/common/RoundSections.vue'
import PreviousLineupDialog from '../../components/admin/PreviousLineupDialog.vue'
import type { PlayerResult } from '../../types/performance'
import type { RoundTeam } from '../../types/round'
import type { User } from '../../types/user'

type Assignment = { team: RoundTeam; player: User }
const route = useRoute()
const playerStore = usePlayerStore()
const seasonStore = useSeasonStore()
const teamStore = useTeamStore()
const currentRound = computed(() => Number(route.params.round) || seasonStore.currentRoundNumber)
const roundId = computed(() => 'round-' + currentRound.value)

const sections = [{ key: 'teams', label: '队伍席位' }, { key: 'votes', label: '票数与投票明细' }] as const
const section = ref<'teams' | 'votes'>('teams')
const loading = ref(false)
const saving = ref(false)
const savingPlayer = ref('')
const votes = ref<Awaited<ReturnType<typeof getCaptainVoteDetails>>>([])
const onlyVacancies = ref(false)
const teams = computed(() => [...teamStore.teams].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)))
const visibleTeams = computed(() => teams.value.filter(team => !onlyVacancies.value || !team.captainId))
const assignedCount = computed(() => teams.value.filter(team => team.captainId).length)
const playerById = computed(() => new Map(playerStore.users.map(player => [player.id, player])))
const playerName = (id: string) => playerById.value.get(id)?.name || '未知选手'
const memberTeam = computed(() => new Map(teams.value.flatMap(team => (team.members || []).map(member => [member.playerId, team] as const))))
const captainIds = computed(() => new Set(teams.value.flatMap(team => team.captainId ? [team.captainId] : [])))
const voteCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const vote of votes.value) counts.set(vote.targetId, (counts.get(vote.targetId) ?? 0) + 1)
  return counts
})
const voterCount = computed(() => new Set(votes.value.map(vote => vote.voterId)).size)
const players = computed(() => playerStore.users.filter(player => player.role !== 'admin' && player.status !== 'eliminated')
  .sort((a, b) => (voteCounts.value.get(b.id) ?? 0) - (voteCounts.value.get(a.id) ?? 0) || a.name.localeCompare(b.name, 'zh-CN')))

function eligible(team: RoundTeam, player: User) {
  if (captainIds.value.has(player.id)) return false
  const existing = memberTeam.value.get(player.id)
  return existing ? existing.id === team.id : !team.locked && (team.members?.length ?? 0) < team.maxMembers
}

const leaderSearch = ref('')
const leaderPage = ref(1)
const leaderLimit = 15
const auditPage = ref(1)
const auditOpen = ref(false)
const leaderboard = computed(() => players.value.filter(player => player.name.includes(leaderSearch.value.trim())))
const visibleLeaders = computed(() => leaderboard.value.slice((leaderPage.value - 1) * leaderLimit, leaderPage.value * leaderLimit))
const visibleVotes = computed(() => votes.value.slice((auditPage.value - 1) * leaderLimit, auditPage.value * leaderLimit))
watch(leaderSearch, () => { leaderPage.value = 1 })

const pickerOpen = ref(false)
const pickerId = ref('')
const pickerTeam = computed(() => teams.value.find(team => team.id === pickerId.value))
const pickerSearch = ref('')
const pickerPage = ref(1)
const pickerLimit = 8
const rankHistory = ref(new Map<string, Map<number, number>>())
const rankHistoryUnavailable = ref(false)
function formatRankHistory(playerId: string) {
  const ranks = rankHistory.value.get(playerId)
  return ranks ? Array.from(ranks.values()).join('-') : '—'
}

const pickerCandidates = computed(() => {
  const team = pickerTeam.value
  if (!team) return []

  const latestRound = currentRound.value - 1
  const search = pickerSearch.value.trim()
  return players.value.filter(player => eligible(team, player) && player.name.includes(search))
    .sort((a, b) => {
      const rankA = rankHistory.value.get(a.id)?.get(latestRound) ?? Number.MAX_SAFE_INTEGER
      const rankB = rankHistory.value.get(b.id)?.get(latestRound) ?? Number.MAX_SAFE_INTEGER
      return rankA - rankB
    })
})
const visiblePicker = computed(() => pickerCandidates.value.slice((pickerPage.value - 1) * pickerLimit, pickerPage.value * pickerLimit))
watch(pickerSearch, () => { pickerPage.value = 1 })

function openTeam(team: RoundTeam) {
  pickerId.value = team.id
  pickerSearch.value = ''
  pickerPage.value = 1
  pickerOpen.value = true
}

const plan = ref<Assignment[]>([])
const planOpen = ref(false)
const planTitle = ref('')
const vacancies = computed(() => teams.value.filter(team => !team.captainId))

function buildPlan(pool: User[]) {
  const available = [...pool]
  const assignments: Assignment[] = []
  for (const team of vacancies.value) {
    const index = available.findIndex(player => eligible(team, player))
    if (index < 0) continue
    const [player] = available.splice(index, 1)
    assignments.push({ team, player })
  }
  return assignments
}

const votePlan = computed(() => buildPlan(players.value.filter(player => (voteCounts.value.get(player.id) ?? 0) > 0)))
const randomPlanAvailable = computed(() => vacancies.value.some(team => players.value.some(player => eligible(team, player))))

function openPlan(mode: 'votes' | 'random') {
  if (mode === 'votes') {
    plan.value = votePlan.value
  } else {
    const pool = [...players.value]
    for (let i = pool.length - 1; i > 0; i--) {
      const index = Math.floor(Math.random() * (i + 1))
      const alternate = pool[index]
      pool[index] = pool[i]
      pool[i] = alternate
    }
    plan.value = buildPlan(pool)
  }
  planTitle.value = mode === 'votes' ? '核对按票数分配结果' : '核对随机分配结果'
  planOpen.value = true
}

function saveCaptain(team: RoundTeam, playerId: string) {
  return setTeamCaptain(team.id, playerId, { roundId: roundId.value, expectedCaptainId: team.captainId || null })
}

async function assignCaptain(team: RoundTeam, playerId: string) {
  if (saving.value) return
  saving.value = true
  savingPlayer.value = playerId
  try {
    await saveCaptain(team, playerId)
    pickerOpen.value = false
    MessagePlugin.success('队长已保存')
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '指定队长失败')
  } finally {
    await teamStore.fetchTeams(roundId.value)
    savingPlayer.value = ''
    saving.value = false
  }
}

async function clearCaptain(team: RoundTeam) {
  if (saving.value) return
  saving.value = true
  try {
    await saveCaptain(team, '')
    MessagePlugin.success('已取消队长')
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '取消队长失败')
  } finally {
    await teamStore.fetchTeams(roundId.value)
    saving.value = false
  }
}

async function applyPlan() {
  if (saving.value || !plan.value.length) return
  saving.value = true
  const failures: string[] = []
  const assignments = plan.value
  try {
    for (const { team, player } of assignments) {
      try {
        await saveCaptain(team, player.id)
      } catch (error) {
        failures.push(team.name + ' · ' + (error instanceof Error ? error.message : '保存失败'))
      }
    }
    planOpen.value = false
    const completed = assignments.length - failures.length
    if (failures.length) MessagePlugin.warning('已保存 ' + completed + ' 支。' + failures.join('；'))
    else MessagePlugin.success('已补齐 ' + completed + ' 支队伍的队长')
  } finally {
    await teamStore.fetchTeams(roundId.value)
    saving.value = false
  }
}

async function loadRankHistory(round: number) {
  const results = await Promise.allSettled(Array.from({ length: round - 1 }, async (_, index) => {
    const previousRound = index + 1
    const popularity = await getAudienceVoteRanking(`round-${previousRound}`)
    if (popularity.success && popularity.rankings?.length) return popularity.rankings

    // 与选手排名总览一致，兼容只保存了公演排名的轮次。
    const scores: (PlayerResult & { playerId?: string })[] = await getPlayerScores(previousRound)
    return scores.map(score => ({ playerId: score.playerId || score.userId || score.id, rank: score.rank }))
  }))

  const history = new Map<string, Map<number, number>>()
  for (const [index, result] of results.entries()) {
    if (result.status === 'rejected') continue
    const previousRound = index + 1
    for (const { playerId, rank } of result.value) {
      if (!playerId || !Number.isInteger(rank) || rank < 1) continue
      const ranks = history.get(playerId) ?? new Map<number, number>()
      ranks.set(previousRound, rank)
      history.set(playerId, ranks)
    }
  }
  rankHistory.value = history
  rankHistoryUnavailable.value = results.some(result => result.status === 'rejected')
}

async function loadData() {
  loading.value = true
  const historyRequest = loadRankHistory(currentRound.value)
  try {
    const [, , records] = await Promise.all([
      playerStore.fetchAllUsers(true), teamStore.fetchTeams(roundId.value), getCaptainVoteDetails(roundId.value)
    ])
    votes.value = records
    leaderPage.value = 1
    auditPage.value = 1
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '读取队长选举数据失败')
  } finally {
    await historyRequest
    loading.value = false
  }
}

onMounted(loadData)
</script>

<style scoped>
.captain-table { min-width: 540px; }
.round-table th { overflow-wrap: anywhere; }
.picker-table { margin-top: 12px; }
.picker-table table { min-width: 425px; }
.rank-history { font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.batch-plan { max-height: min(48vh, 400px); }
.plan-actions { justify-content: flex-end; margin-top: 14px; }
.vote-audit { margin-top: 14px; }
.round-panel :deep(.t-pagination), .picker-table + :deep(.t-pagination) { margin-top: 12px; flex-wrap: wrap; gap: 8px; }
</style>
