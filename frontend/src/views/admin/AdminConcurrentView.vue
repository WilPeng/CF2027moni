<template>
  <div class="admin-concurrent work-view" data-layout="flow" data-view="AdminConcurrentView">
    <header class="view-intro"><div><h1>并发行动</h1><p>第 {{ roundIndex }} 公演</p></div>
      <div class="round-toolbar"><router-link class="round-inline-link" :to="{ name: 'AdminRoundSongDifficulty', params: { round: roundIndex } }">公演难度校准</router-link>
        <router-link class="round-inline-link" :to="{ name: 'AdminRoundTeam', params: { round: roundIndex }, query: { tab: 'lineup' } }">额外秀排人</router-link>
        <router-link class="round-inline-link" :to="{ name: 'AdminRoundShowLineup', params: { round: roundIndex }, query: { grouping: status?.groupingMode } }">额外秀选歌</router-link>
        <router-link class="round-inline-link" :to="{ name: 'AdminRoundPreparation', params: { round: roundIndex }, query: { tab: 'format' }, hash: '#rank-safety-settings' }">排名安全与计分倍率</router-link>
        <router-link class="round-inline-link" :to="{ name: 'AdminRoundPreparation', params: { round: roundIndex }, query: { tab: 'format' }, hash: '#pk-safety-plan' }">PK 场次</router-link>
        <router-link class="round-inline-link" :to="{ name: 'AdminRoundPreparation', params: { round: roundIndex }, query: { tab: 'elimination' } }">淘汰步骤</router-link>
        <router-link class="round-inline-link" :to="{ name: 'AdminRoundPerformance', params: { round: roundIndex }, query: { tab: 'format' } }">公演结算与揭晓</router-link>
        <router-link class="round-inline-link" :to="{ name: 'AdminRoundPerformance', params: { round: roundIndex }, query: { tab: 'rehearsal-films' } }">赛前小片与舞台图片</router-link>
        <t-button variant="outline" :loading="loading" :disabled="!!toggling || stageChanging" @click="loadData">刷新进度</t-button>
        <t-button v-if="isLive" theme="primary" :loading="stageChanging" :disabled="!canEnterPerformance" @click="enterPerformance">进入公演</t-button></div>
    </header>
    <div class="round-desk">
      <section class="round-panel" aria-labelledby="workflows-title">
        <div class="round-panel-head"><div><h2 id="workflows-title">开放状态与完成进度</h2><p>开放后选手可以操作。需要处理个别队伍或选手时，进入该项管理。</p></div></div>
        <div v-if="status" class="round-row-list">
          <div v-for="(item,index) in releaseItems" :key="item.action" class="round-row">
            <div><strong>{{ item.name }}</strong><span class="round-inline-note">{{ item.progressText }}</span></div>
            <t-tag :theme="item.released ? 'success' : 'default'" variant="light">{{ item.released ? '开放中' : '未开放' }}</t-tag>
            <div class="round-toolbar"><t-button :theme="item.released ? 'default' : 'primary'" variant="outline" :loading="toggling === item.action" :disabled="loading || !!toggling || stageChanging" @click="toggleRelease(item.action, !item.released)">{{ item.released ? '关闭' : '开放' }}</t-button>
              <router-link class="round-inline-link" :to="{ name: adminLinks[index].route, params: { round: roundIndex } }">{{ adminLinks[index].label }}</router-link></div>
          </div>
        </div>
        <t-loading v-else-if="loading" text="正在读取本轮进度…" />
        <t-empty v-else description="未读取到本轮行动状态" />
      </section>
      <aside class="round-stack">
        <section class="round-panel"><div class="round-panel-head"><div><h2>发挥值玩法</h2><p>{{ publishedMode ? "当前使用 " + MODE_NAMES[publishedMode]?.name : "尚未读取玩法设置" }}</p></div></div>
          <form class="round-stack" @submit.prevent="handleSaveMode">
            <t-select v-model="genMode" aria-label="发挥值玩法" :options="Object.entries(MODE_NAMES).map(([value, mode]) => ({value, label:mode.name}))" :disabled="!publishedMode || savingMode" />
            <p class="round-compact round-inline-note">{{ currentModeInfo.desc }}</p>
            <div><t-button type="submit" theme="primary" :loading="savingMode" :disabled="!publishedMode || genMode === publishedMode">保存玩法</t-button></div>
          </form>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { MessagePlugin } from 'tdesign-vue-next'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useAuthStore } from '../../stores/authStore'
import { useSeasonStore } from '../../stores/seasonStore'
import { getConcurrentStatus, setConcurrentRelease, setPerformanceGenerationMode, getPerformanceRoundStatus } from '../../services/api'
import type { ConcurrentStatusResponse, ConcurrentActionType } from '../../types/season'
import type { PerformanceGenerationMode } from '../../types/performance'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const seasonStore = useSeasonStore()

const loading = ref(false)
const toggling = ref<ConcurrentActionType | ''>('')
const status = ref<ConcurrentStatusResponse | null>(null)
const genMode = ref<PerformanceGenerationMode>('random')
const savingMode = ref(false)
const publishedMode = ref('')
const stageChanging = ref(false)

const roundIndex = computed(() => {
  const val = route.params.round as string
  const n = parseInt(val, 10)
  return isNaN(n) ? 1 : n
})
const roundId = computed(() => `round-${roundIndex.value}`)
const gamePrefix = computed(() => `/games/${authStore.currentGameId}`)

const releaseItems = computed(() => {
  const s = status.value
  if (!s) return []
  const summary = s.summary
  return [
    {
      action: 'team' as ConcurrentActionType,
      name: '组队',
      released: s.teamReleased,
      progressText: `${summary.teamCompleted} / ${summary.totalTeams} 队伍`
    },
    {
      action: 'song' as ConcurrentActionType,
      name: '选歌',
      released: s.songReleased,
      progressText: `${summary.songCompleted} / ${summary.totalTeams} 队伍`
    },
    {
      action: 'training' as ConcurrentActionType,
      name: '训练',
      released: s.trainingReleased,
      progressText: `${summary.trainingCompleted} / ${summary.totalPlayers} 选手`
    },
    {
      action: 'performance' as ConcurrentActionType,
      name: '发挥值抽取',
      released: s.performanceReleased,
      progressText: `${summary.performanceDrawn || 0} / ${summary.totalPlayers} 选手已抽取`
    }
  ]
})

const adminLinks = computed(() => [
  { route: status.value?.groupingMode === 'song' ? 'AdminRoundSongGroup' : status.value?.groupingMode === 'captain_choice' ? 'AdminRoundCaptainChoice' : 'AdminRoundTeam', label: '组队管理' },
  { route: status.value?.groupingMode === 'song' ? 'AdminRoundSongGroup' : 'AdminRoundSong', label: '选歌管理' },
  { route: 'AdminRoundTraining', label: '训练管理' },
  { route: 'AdminRoundPerformanceDraw', label: '发挥值管理' }
])

async function loadData() {
  loading.value = true
  try {
    status.value = await getConcurrentStatus(roundId.value)
    if (status.value) {
      seasonStore.applyConcurrentStatus(roundIndex.value, status.value)
    }
    // 读取发挥值抽取方式（实时回显当前设置，支持全部 7 种模式）
    try {
      const rs = await getPerformanceRoundStatus(roundId.value)
      if (rs?.generationMode && MODE_NAMES[rs.generationMode]) {
        genMode.value = rs.generationMode
        publishedMode.value = rs.generationMode
      }
    } catch { /* ignore */ }
  } catch (e: any) {
    MessagePlugin.error(e.message || '加载并发状态失败')
  } finally {
    loading.value = false
  }
}

// 各模式的中文名称
const MODE_NAMES: Record<string, { name: string; icon: string; desc: string }> = {
  random: { name: '随机老虎机', icon: '🎰', desc: '纯随机抽取' },
  pointer: { name: '摆动指针', icon: '🎯', desc: '反应与时机' },
  balloon_pop_weighted: { name: '旋转指针扎气球（按颜色计分）', icon: '🎈', desc: '每种颜色 1 至 5 分，按扎破的气球总分计成绩' },
  balloon_pop: { name: '旋转指针扎气球（按个数）', icon: '🎈', desc: '抓准时机停止并投掷，扎破越多成绩越高' },
  speed: { name: '手速挑战', icon: '⚡', desc: '快速连击' },
  strategy: { name: '策略抉择', icon: '🧠', desc: '风险权衡' },
  reflex: { name: '反应力', icon: '🔴', desc: '变灯点击' },
  memory: { name: '记忆配对', icon: '🃏', desc: '翻牌找相同' },
  bomb: { name: '数字炸弹', icon: '💣', desc: '缩小范围猜数' },
  spot_diff: { name: '找不同', icon: '🔍', desc: '两矩阵找10处不同' },
  math: { name: '算术挑战', icon: '🧮', desc: '限时答算术题' }
}

const currentModeInfo = computed(() => {
  return MODE_NAMES[genMode.value] || { name: genMode.value, icon: '🎲', desc: '' }
})

async function handleSaveMode() {
  if (savingMode.value || !publishedMode.value || publishedMode.value === genMode.value || !MODE_NAMES[genMode.value]) return
  const mode = genMode.value
  savingMode.value = true
  try {
    await setPerformanceGenerationMode(roundId.value, mode)
    publishedMode.value = mode
    MessagePlugin.success(`抽取方式已设置为 ${MODE_NAMES[mode].name}`)
  } catch (e: any) {
    MessagePlugin.error(e.message || '保存失败')
  } finally {
    savingMode.value = false
  }
}

async function toggleRelease(action: ConcurrentActionType, released: boolean) {
  if (toggling.value || loading.value || stageChanging.value) return
  toggling.value = action
  try {
    status.value = await setConcurrentRelease(roundId.value, action, released)
    if (status.value) {
      // 同步到 store，侧边栏"当轮公演"菜单立即显示/隐藏已开放的板块
      seasonStore.applyConcurrentStatus(roundIndex.value, status.value)
    }
    MessagePlugin.success(`${released ? '已开放' : '已关闭'} ${actionName(action)}`)
  } catch (e: any) {
    MessagePlugin.error(e.message || '设置失败')
  } finally {
    toggling.value = ''
  }
}

function actionName(action: ConcurrentActionType): string {
  const map: Record<ConcurrentActionType, string> = {
    team: '组队',
    song: '选歌',
    training: '训练',
    performance: '发挥值抽取'
  }
  return map[action]
}

const isLive = computed(() => seasonStore.currentRoundNumber === roundIndex.value && seasonStore.currentStage === 'concurrent')
const canEnterPerformance = computed(() => isLive.value && !!status.value && !loading.value && !toggling.value)

async function enterPerformance() {
  if (!canEnterPerformance.value || stageChanging.value) return
  if (!window.confirm('确定将本轮推进到公演阶段？进入后可在公演工作台查看评级与结算。')) return
  stageChanging.value = true
  try {
    await seasonStore.setStage(roundIndex.value, 'performance')
    await router.push(gamePrefix.value + '/admin/round/' + roundIndex.value + '/performance')
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '推进赛程失败')
  } finally { stageChanging.value = false }
}

onMounted(loadData)

// websocket：其他管理员开放/关闭环节、选手组队或选歌后，进度实时刷新
useSfRefresh(() => { void loadData() }, /\/(?:concurrent|teams|songs)\//)
</script>

