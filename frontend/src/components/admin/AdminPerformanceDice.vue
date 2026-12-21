<template>
  <section class="round-panel dice-panel" aria-label="公演骰子投掷情况" :aria-busy="loading">
    <div class="round-panel-head">
      <h2>投掷情况</h2>
      <div class="round-toolbar">
        <router-link class="round-inline-link"
          :to="{ name: 'AdminRoundPerformance', params: { round: roundNumber }, query: { tab: 'vote-tuning' } }">得票率试算</router-link>
        <t-button v-if="ratings && !settled" theme="primary" :loading="generating"
          :disabled="loading || resetting || !eligiblePendingCount" @click="generatePendingRatings">
          一键补齐本轮骰子<span v-if="eligiblePendingCount">（{{ eligiblePendingCount }}）</span>
        </t-button>
        <t-button v-if="ratings && !settled" theme="danger" variant="outline"
          :disabled="loading || mutating || !ratings.some(row => row.rating)" @click="confirmReset()">重置本轮骰子</t-button>
        <t-tag v-else-if="settled" variant="light">本轮已结算</t-tag>
        <t-button variant="outline" :loading="loading" @click="loadRatings">刷新</t-button>
      </div>
    </div>

    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="ratings">
      <div class="round-toolbar dice-filters">
        <t-select v-model="selectedTeam" class="dice-team-filter" :options="teamOptions" filterable aria-label="按队伍筛选" />
        <t-input v-model="playerSearch" class="round-search" clearable placeholder="搜索选手姓名" aria-label="搜索选手姓名" />
        <t-checkbox v-model="onlyPending">只看未投掷</t-checkbox>
      </div>
      <dl class="round-metrics">
        <div><dt>选手</dt><dd>{{ matchedRatings.length }}</dd></div>
        <div><dt>已投掷</dt><dd>{{ matchedRatings.length - pendingRatings.length }}</dd></div>
        <div><dt>未投掷</dt><dd>{{ pendingRatings.length }}</dd></div>
      </dl>
      <div v-if="pageRows.length" class="round-table-scroll" tabindex="0" role="region" aria-label="选手投掷记录">
        <table class="round-table">
          <thead>
            <tr>
              <th v-for="column in sortColumns" :key="column.key" scope="col"
                :aria-sort="sort.key === column.key ? sort.direction : undefined">
                <button type="button" class="sort-button" @click="toggleSort(column.key)">
                  {{ column.label }} <span aria-hidden="true">{{ sortIndicator(column.key) }}</span>
                </button>
              </th>
              <th v-if="!settled" scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in pageRows" :key="row.playerId">
              <th scope="row">{{ row.playerName }}</th>
              <td>{{ row.teamName || '—' }}</td>
              <td>{{ row.songName || '—' }}</td>
              <td><t-tag :theme="row.rating ? 'success' : 'default'" variant="light" size="small">{{ rollStatus(row) }}</t-tag></td>
              <td>{{ row.ratingRoll ?? '—' }}</td>
              <td>{{ row.rating || '—' }}</td>
              <td v-if="!settled">
                <t-button v-if="row.rating" theme="danger" variant="text" size="small"
                  :aria-label="`重置${row.playerName}的公演骰子`" :disabled="loading || mutating"
                  @click="confirmReset(row)">重置</t-button>
                <span v-else>—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <t-empty v-else :description="emptyDescription" />
      <t-pagination v-if="visibleRatings.length > pageSize" v-model="page" :total="visibleRatings.length"
        :page-size="pageSize" :show-page-size="false" :folded-max-page-btn="4" size="small" />
    </template>
    <t-loading v-else-if="loading" text="正在读取投掷情况…" />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { adminRollPendingRatings, getRatingOverview, resetPerformanceRating, type PlayerRatingOverviewRow } from '../../services/api'
import { ratingGrades } from '../../utils/songDifficulty'

const props = defineProps<{ roundId: string; roundNumber: number }>()
const ratings = ref<PlayerRatingOverviewRow[]>()
const error = ref('')
const loading = ref(false)
const settled = ref(false)
const resetting = ref(false)
const generating = ref(false)
const mutating = computed(() => resetting.value || generating.value)
const eligiblePendingCount = computed(() => ratings.value?.filter(row => !row.rating && row.hasTeam && row.hasSong).length ?? 0)
const allTeams = 0
const unassignedTeam = -1
const selectedTeam = ref<string | number>(allTeams)
const playerSearch = ref('')
const onlyPending = ref(false)
const page = ref(1)
const pageSize = 20
const nameCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

const teamOptions = computed(() => {
  const teams = new Map<string, string>()
  for (const row of ratings.value ?? []) {
    if (row.teamId) teams.set(row.teamId, row.teamName || row.teamId)
  }
  const options = [...teams].map(([value, label]) => ({ value, label }))
    .sort((left, right) => nameCollator.compare(left.label, right.label))
  return [{ value: allTeams, label: '全部队伍' }, ...options, { value: unassignedTeam, label: '未入队' }]
})
const matchedRatings = computed(() => {
  const search = playerSearch.value.trim().toLowerCase()
  const team = selectedTeam.value
  return (ratings.value ?? []).filter(row => {
    const matchesTeam = team === allTeams || row.teamId === team || (team === unassignedTeam && !row.hasTeam)
    return matchesTeam && row.playerName.toLowerCase().includes(search)
  })
})
const pendingRatings = computed(() => matchedRatings.value.filter(row => !row.rating))
const emptyDescription = computed(() => {
  if (!ratings.value?.length) return '本轮暂无选手'
  if (!matchedRatings.value.length) return '没有符合筛选条件的选手'
  return '没有未投掷的选手'
})

const sortColumns = [
  { key: 'playerName', label: '选手' },
  { key: 'teamName', label: '队伍' },
  { key: 'songName', label: '公演曲目' },
  { key: 'status', label: '投掷状态' },
  { key: 'ratingRoll', label: '点数' },
  { key: 'rating', label: '个人评级' }
] as const
type SortKey = (typeof sortColumns)[number]['key']
type SortDirection = 'ascending' | 'descending'
const sort = ref<{ key: SortKey; direction: SortDirection }>({ key: 'playerName', direction: 'ascending' })
const ratingRank = new Map<string, number>(ratingGrades.map((grade, index) => [grade, ratingGrades.length - index]))
const statusOrder = { 已投掷: 0, 未投掷: 1, 待选歌: 2, 未入队: 3 }

function rollStatus(row: PlayerRatingOverviewRow) {
  if (row.rating) return '已投掷'
  if (!row.hasTeam) return '未入队'
  return row.hasSong ? '未投掷' : '待选歌'
}

function sortValue(row: PlayerRatingOverviewRow, key: SortKey) {
  if (key === 'status') return statusOrder[rollStatus(row)]
  if (key === 'rating') return ratingRank.get(row.rating ?? '') ?? null
  return row[key] === '' ? null : row[key]
}

function toggleSort(key: SortKey) {
  const current = sort.value
  let direction: SortDirection = key === 'rating' || key === 'ratingRoll' ? 'descending' : 'ascending'
  if (current.key === key) direction = current.direction === 'ascending' ? 'descending' : 'ascending'
  sort.value = { key, direction }
}

function sortIndicator(key: SortKey) {
  if (sort.value.key !== key) return '↕'
  return sort.value.direction === 'ascending' ? '↑' : '↓'
}

const visibleRatings = computed(() => {
  const rows = onlyPending.value ? pendingRatings.value : matchedRatings.value
  const { key, direction } = sort.value
  const multiplier = direction === 'ascending' ? 1 : -1
  return [...rows].sort((left, right) => {
    const a = sortValue(left, key)
    const b = sortValue(right, key)
    if (a === null && b !== null) return 1
    if (b === null && a !== null) return -1
    const difference = typeof a === 'number' && typeof b === 'number'
      ? a - b
      : nameCollator.compare(String(a ?? ''), String(b ?? ''))
    return difference * multiplier || nameCollator.compare(left.playerName, right.playerName)
  })
})
const pageRows = computed(() => visibleRatings.value.slice((page.value - 1) * pageSize, page.value * pageSize))

watch(teamOptions, options => {
  if (!options.some(option => option.value === selectedTeam.value)) selectedTeam.value = allTeams
})
watch([selectedTeam, playerSearch, onlyPending, sort], () => { page.value = 1 })
watch(() => visibleRatings.value.length, count => {
  page.value = Math.min(page.value, Math.max(1, Math.ceil(count / pageSize)))
})

let latestRequest = 0
async function loadRatings() {
  const request = ++latestRequest
  error.value = ''
  loading.value = true
  try {
    const result = await getRatingOverview(props.roundId)
    if (request === latestRequest) {
      ratings.value = result.list
      settled.value = result.settled
    }
  } catch (requestError) {
    if (request === latestRequest) {
      error.value = requestError instanceof Error ? requestError.message : '读取投掷情况失败'
    }
  } finally {
    if (request === latestRequest) loading.value = false
  }
}

async function generatePendingRatings() {
  if (loading.value || mutating.value || settled.value || !eligiblePendingCount.value) return
  generating.value = true
  try {
    const { generatedCount } = await adminRollPendingRatings(props.roundId)
    MessagePlugin.success(generatedCount ? `已为 ${generatedCount} 位选手生成公演骰子` : '本轮暂无可补投的选手')
  } catch (requestError) {
    MessagePlugin.error(requestError instanceof Error ? requestError.message : '批量生成公演骰子失败')
  } finally {
    await loadRatings()
    generating.value = false
  }
}

function confirmReset(row?: PlayerRatingOverviewRow) {
  const target = row ? `${row.playerName}的` : `第 ${props.roundNumber} 轮所有选手的`
  const dialog = DialogPlugin.confirm({
    header: row ? '重置公演骰子' : '重置本轮公演骰子',
    body: `将清除${target}掷骰点数和个人评级，选手可重新投掷。确定重置？`,
    theme: 'danger',
    confirmBtn: { content: '确认重置', theme: 'danger' },
    cancelBtn: '取消',
    onConfirm: async () => {
      dialog.destroy()
      if (mutating.value) return
      resetting.value = true
      try {
        await resetPerformanceRating(props.roundId, row?.playerId)
        MessagePlugin.success('公演骰子已重置')
        await loadRatings()
      } catch (requestError) {
        MessagePlugin.error(requestError instanceof Error ? requestError.message : '重置公演骰子失败')
      } finally {
        resetting.value = false
      }
    }
  })
}

onMounted(loadRatings)
useSfRefresh(loadRatings, /\/(?:teams|songs)\/|\/performance\/(?:roll-rating(?:-admin)?|reset-rating|calculate|restart|show-format)(?:\/|\?|$)/)
</script>

<style scoped>
.dice-filters { margin-bottom: 12px; }
.dice-team-filter { width: min(100%, 190px); }
.dice-panel .round-table { min-width: 510px; }
.sort-button { display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; white-space: nowrap; }
.sort-button:hover, .sort-button:focus-visible { text-decoration: underline; }
.sort-button span { opacity: 0.6; }
th[aria-sort] .sort-button span { opacity: 1; }
.dice-panel :deep(.t-pagination) { flex-wrap: wrap; gap: 8px; margin-top: 12px; }
</style>
