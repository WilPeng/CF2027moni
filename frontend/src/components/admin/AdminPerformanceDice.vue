<template>
  <section class="round-panel dice-panel" aria-label="公演骰子投掷情况" :aria-busy="loading">
    <div class="round-panel-head">
      <h2>投掷情况</h2>
      <div class="round-toolbar">
        <t-checkbox v-model="onlyPending">只看未投掷</t-checkbox>
        <t-button variant="outline" :loading="loading" @click="loadRatings">刷新</t-button>
      </div>
    </div>

    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="ratings">
      <dl class="round-metrics">
        <div><dt>选手</dt><dd>{{ ratings.length }}</dd></div>
        <div><dt>已投掷</dt><dd>{{ ratings.length - pendingRatings.length }}</dd></div>
        <div><dt>未投掷</dt><dd>{{ pendingRatings.length }}</dd></div>
      </dl>
      <div v-if="pageRows.length" class="round-table-scroll" tabindex="0" role="region" aria-label="选手投掷记录">
        <table class="round-table">
          <thead>
            <tr>
              <th scope="col">选手</th><th scope="col">队伍</th><th scope="col">公演曲目</th>
              <th scope="col">投掷状态</th><th scope="col">点数</th><th scope="col">个人评级</th>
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
            </tr>
          </tbody>
        </table>
      </div>
      <t-empty v-else :description="onlyPending && ratings.length ? '没有未投掷的选手' : '本轮暂无选手'" />
      <t-pagination v-if="visibleRatings.length > pageSize" v-model="page" :total="visibleRatings.length"
        :page-size="pageSize" :show-page-size="false" :folded-max-page-btn="4" size="small" />
    </template>
    <t-loading v-else-if="loading" text="正在读取投掷情况…" />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { getRatingOverview, type PlayerRatingOverviewRow } from '../../services/api'

const props = defineProps<{ roundId: string }>()
const ratings = ref<PlayerRatingOverviewRow[]>()
const error = ref('')
const loading = ref(false)
const onlyPending = ref(false)
const page = ref(1)
const pageSize = 20
const pendingRatings = computed(() => ratings.value?.filter(row => !row.rating) ?? [])
const visibleRatings = computed(() => onlyPending.value ? pendingRatings.value : ratings.value ?? [])
const pageRows = computed(() => visibleRatings.value.slice((page.value - 1) * pageSize, page.value * pageSize))

watch(onlyPending, () => { page.value = 1 })
watch(() => visibleRatings.value.length, count => {
  page.value = Math.min(page.value, Math.max(1, Math.ceil(count / pageSize)))
})

function rollStatus(row: PlayerRatingOverviewRow) {
  if (row.rating) return '已投掷'
  if (!row.hasTeam) return '未入队'
  return row.hasSong ? '未投掷' : '待选歌'
}

let latestRequest = 0
async function loadRatings() {
  const request = ++latestRequest
  error.value = ''
  loading.value = true
  try {
    const result = await getRatingOverview(props.roundId)
    if (request === latestRequest) ratings.value = result.list
  } catch (requestError) {
    if (request === latestRequest) {
      error.value = requestError instanceof Error ? requestError.message : '读取投掷情况失败'
    }
  } finally {
    if (request === latestRequest) loading.value = false
  }
}

onMounted(loadRatings)
useSfRefresh(loadRatings, /\/(?:teams|songs)\/|\/performance\/(?:roll-rating(?:-admin)?|restart)(?:$|\?)/)
</script>

<style scoped>
.dice-panel .round-table { min-width: 460px; }
.dice-panel :deep(.t-pagination) { flex-wrap: wrap; gap: 8px; margin-top: 12px; }
</style>
