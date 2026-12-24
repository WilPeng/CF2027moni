<template>
  <div class="admin-layout work-shell" @keydown.esc="mobileMenuOpen = false">
    <a class="skip-content" href="#workspace-main">跳到主要内容</a>
    <header class="admin-header work-topbar">
      <div class="work-topbar-start">
        <button class="work-menu" type="button" aria-label="赛程与页面导航" aria-controls="workspace-nav" :aria-expanded="mobileMenuOpen" @click="mobileMenuOpen = !mobileMenuOpen">
          <MenuIcon />
        </button>
        <router-link class="work-brand" :to="gamePrefix + '/admin/dashboard'">
          <span class="work-mark" aria-hidden="true"><i></i><i></i><i></i></span>
          <strong>乘风2027</strong>
        </router-link>
        <span class="work-role">赛事管理</span>
      </div>
      <div class="work-topbar-actions">
        <span class="work-live"><i aria-hidden="true"></i>{{ stageDisplay }}</span>
        <button class="work-icon-button" type="button" :aria-label="authStore.theme === 'dark' ? '切换浅色模式' : '切换深色模式'" @click="authStore.toggleTheme()">
          <SunnyIcon v-if="authStore.theme === 'dark'" /><MoonIcon v-else />
        </button>
        <details class="work-account">
          <summary aria-label="账号操作">
            <span class="work-avatar" aria-hidden="true">{{ authStore.currentUser?.name?.slice(0, 1) }}</span>
            <span class="work-user">{{ authStore.currentUser?.name }}</span>
            <ChevronDownIcon aria-hidden="true" />
          </summary>
          <div class="work-account-menu">
            <button class="logout-btn" type="button" @click="handleLogout">退出登录</button>
          </div>
        </details>
        <NotificationCenter />
      </div>
    </header>

    <div class="layout-body work-body">
      <aside id="workspace-nav" class="admin-sider work-rail" :class="{ open: mobileMenuOpen }">
        <nav class="sider-nav">
          <!-- 固定菜单 -->
          <div class="nav-section">
            <button type="button"
              v-for="item in fixedItems"
              :key="item.path"
              class="nav-item"
              :class="{ active: $route.path === item.path }"
              @click="navigateTo(item.path)"
            >
              <component :is="navigationIcon(item.path)" class="nav-icon" aria-hidden="true" />
              <span class="nav-text">{{ item.text }}</span>
            </button>
          </div>

          <!-- 赛程控制 -->
          <div class="nav-section">
            <div class="nav-section-title">赛程控制</div>
            <button type="button"
              v-for="item in stageItems"
              :key="item.path"
              class="nav-item"
              :class="{ active: $route.path.startsWith(item.path) }"
              @click="navigateTo(item.path)"
            >
              <component :is="navigationIcon(item.path)" class="nav-icon" aria-hidden="true" />
              <span class="nav-text">{{ item.text }}</span>
            </button>
          </div>

          <!-- 其他管理 -->
          <div class="nav-section">
            <div class="nav-section-title">其他管理</div>
            <button type="button"
              v-for="item in otherItems"
              :key="item.path"
              class="nav-item"
              :class="{ active: $route.path.startsWith(item.path) }"
              @click="navigateTo(item.path)"
            >
              <component :is="navigationIcon(item.path)" class="nav-icon" aria-hidden="true" />
              <span class="nav-text">{{ item.text }}</span>
            </button>
            <button type="button"
              class="nav-item"
              :class="{ disabled: advancingStage || !canAdvanceStage }"
              :disabled="advancingStage || !canAdvanceStage"
              :title="isFinalStage ? '已到达赛程最后一个环节' : undefined"
              :aria-busy="advancingStage"
              @click="advanceStage"
            >
              <ArrowRightIcon class="nav-icon" aria-hidden="true" />
              <span class="nav-text">进入下一环节</span>
            </button>
          </div>
        

          <!-- 按轮次分组的菜单 -->
          <div
            v-for="round in rounds"
            :key="round"
            class="nav-section"
          >
            <button type="button"
              class="nav-section-title"
              :class="{ current: round === currentRoundNumber }"
              :aria-expanded="!isRoundCollapsed(round)" @click="toggleRound(round)"
            >
              <span class="collapse-icon" :class="{ collapsed: isRoundCollapsed(round) }">▾</span>
              <span>第{{ round }}公演</span>
              <span class="round-status" :class="getRoundStatus(round)">{{ getRoundStatusText(round) }}</span>
            </button>
            <div class="collapse-content" :class="{ collapsed: isRoundCollapsed(round) }">
              <div class="collapse-inner">
                <button type="button" class="nav-item" :class="{ active: route.name === 'AdminRoundSongDifficulty' && Number(route.params.round) === round }"
                  @click="navigateTo(`${gamePrefix}/admin/round/${round}/song-difficulty`)">
                  <component :is="navigationIcon('song-difficulty')" class="nav-icon" aria-hidden="true" />
                  <span class="nav-text">公演难度校准</span>
                </button>
                <button type="button"
                  v-for="stage in getRoundStageList(round)"
                  :key="`${round}-${stage.key}`"
                  v-show="isStageVisible(round, stage.key)"
                  class="nav-item"
                  :class="{ active: isActive(round, stage.key) }"
                  @click="navigateTo(`${gamePrefix}/admin/round/${round}/${getStageRoute(round, stage.key)}`)"
                >
                  <component :is="navigationIcon(stage.key)" class="nav-icon" aria-hidden="true" />
                  <span class="nav-text">{{ stage.text }}</span>
                  <span v-if="isCompleted(round, stage.key)" class="item-badge completed">✓</span>
                  <span v-if="isCurrent(round, stage.key)" class="item-badge current">●</span>
                </button>
              </div>
            </div>
          </div>

</nav>
      </aside>

      <button type="button" class="overlay" v-if="mobileMenuOpen" aria-label="关闭导航" @click="mobileMenuOpen = false"></button>

      <main id="workspace-main" :key="route.path" class="admin-main work-main" tabindex="-1">
        <router-view :key="`${String(route.name)}:${route.params.round || ''}:${realtime.stageTick}:${performanceRestartKey}`" />
      </main>
    </div>

    <nav class="mobile-tab-bar" aria-label="快捷导航">
      <button type="button"
        class="tab-item"
        :class="{ active: $route.path === `${gamePrefix}/admin/dashboard` }"
        @click="navigateTo(`${gamePrefix}/admin/dashboard`)"
      >
        <DashboardIcon class="tab-icon" aria-hidden="true" />
        <span class="tab-text">总览</span>
      </button>
      <button type="button"
        class="tab-item"
        :class="{ active: $route.path === `${gamePrefix}/admin/stage` }"
        @click="navigateTo(`${gamePrefix}/admin/stage`)"
      >
        <CalendarIcon class="tab-icon" aria-hidden="true" />
        <span class="tab-text">赛程</span>
      </button>
      <button type="button"
        class="tab-item"
        :class="{ active: $route.path === `${gamePrefix}/admin/players` }"
        @click="navigateTo(`${gamePrefix}/admin/players`)"
      >
        <UsergroupIcon class="tab-icon" aria-hidden="true" />
        <span class="tab-text">玩家</span>
      </button>
      <button type="button"
        class="tab-item"
        :class="{ active: $route.path === `${gamePrefix}/admin/logs` }"
        @click="navigateTo(`${gamePrefix}/admin/logs`)"
      >
        <TimeIcon class="tab-icon" aria-hidden="true" />
        <span class="tab-text">日志</span>
      </button>
    </nav>
  </div>
</template>

<script setup lang="ts">
import NotificationCenter from '../components/common/NotificationCenter.vue'
import { ArrowRightIcon, CalendarIcon, ChevronDownIcon, DashboardIcon, MenuIcon, MoonIcon, SunnyIcon, TimeIcon, UsergroupIcon } from 'tdesign-icons-vue-next'
import { MessagePlugin } from 'tdesign-vue-next'
import { navigationIcon } from './navigationIcons'
import { orderNavigationRounds } from './roundNavigation'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAuthStore } from '../stores/authStore'
import { useSeasonStore } from '../stores/seasonStore'
import { useSfRealtimeStore } from '../stores/sfRealtimeStore'
import { STAGE_ORDER, CONCURRENT_ACTIONS } from '../types/season'
import type { StageType } from '../types/season'
import type { GroupingMode } from '../services/api'
import { isFlipPreparation } from '../types/recruitment'

const authStore = useAuthStore()
const seasonStore = useSeasonStore()
const realtime = useSfRealtimeStore()
const router = useRouter()
const route = useRoute()
const mobileMenuOpen = ref(false)

// websocket：赛季/轮次变化时刷新进度与当前轮分组模式（不再一次性拉取所有轮次，避免请求风暴）
watch(() => realtime.seasonTick, async () => {
  try {
    await seasonStore.fetchProgress()
    const cur = seasonStore.currentRoundNumber || currentRoundNumber.value
    if (cur) loadGroupingMode(cur)
  } catch { /* ignore */ }
})

// 任意写操作 → 轻量刷新阶段进度（去抖）
let sfRefreshTimer: number | undefined
watch(() => realtime.tick, () => {
  if (!/\/season|\/admin|\/concurrent/.test(realtime.lastPath || '')) return
  if (sfRefreshTimer) return
  sfRefreshTimer = window.setTimeout(async () => {
    sfRefreshTimer = undefined
    try {
      await seasonStore.fetchProgress()
    } catch { /* ignore */ }
  }, 1000)
})

const gamePrefix = computed(() => `/games/${authStore.currentGameId}`)

// 每轮公演的折叠状态，默认所有轮次都展开
const collapsedRounds = ref<Record<number, boolean>>({})

function toggleRound(round: number) {
  collapsedRounds.value[round] = !isRoundCollapsed(round)
  // 展开时按需加载该轮分组模式，避免初始化时逐轮请求
  if (!collapsedRounds.value[round] && groupingModeCache.value[round] === undefined) {
    loadGroupingMode(round)
  }
}

function isRoundCollapsed(round: number): boolean {
  return collapsedRounds.value[round] ?? (round !== currentRoundNumber.value && round !== Number(route.params.round))
}

const currentRoundNumber = computed(() => seasonStore.currentRoundNumber)
const advancingStage = ref(false)
const isFinalStage = computed(() => Boolean(seasonStore.season) &&
  !seasonStore.getNextStage() && currentRoundNumber.value >= seasonStore.totalRounds)
const canAdvanceStage = computed(() => Boolean(seasonStore.season) && !seasonStore.loading && !isFinalStage.value)
const performanceRestartKey = computed(() => {
  const related = ['AdminPerformance', 'AdminRoundPerformance', 'AdminRoundPerformanceDraw', 'AdminAudienceVote'].includes(String(route.name))
  const round = Number(route.params.round) || currentRoundNumber.value
  return related && round === currentRoundNumber.value ? realtime.performanceRestartTick : 0
})
const rounds = computed(() => orderNavigationRounds(seasonStore.totalRounds, currentRoundNumber.value))

const stageDisplay = computed(() => {
  return `${seasonStore.currentRoundNumber}公 - ${seasonStore.stageName}`
})

// 固定菜单
const fixedItems = computed(() => [
  { path: `${gamePrefix.value}/admin/dashboard`, icon: '📊', text: '总览' },
  { path: `${gamePrefix.value}/admin/players`, icon: '👥', text: '选手管理' }
])

// 赛程控制菜单
const stageItems = computed(() => [
  { path: `${gamePrefix.value}/admin/stage`, icon: '🎯', text: '赛程矩阵' },
  { path: `${gamePrefix.value}/admin/opening-stage`, icon: '🎬', text: '初舞台 1V1' }
])

// 阶段配置（按新的阶段顺序，单个轮次内使用并发行动中心）
const stageConfig: Record<StageType, { icon: string; text: string }> = {
  preparation: { icon: '📋', text: '预先准备' },
  captain_vote: { icon: '👑', text: '队长选举' },
  concurrent: { icon: '⚡', text: '并发行动' },
  performance: { icon: '🌟', text: '公演' },
  danger_confirm: { icon: '⚠️', text: '危险名单' },
  elimination: { icon: '📝', text: '舞台与淘汰' },
  teaming: { icon: '👥', text: '队伍管理' },
  song_select: { icon: '🎵', text: '选歌' },
  captain_choice: { icon: '🤝', text: '意向匹配' },
  training: { icon: '💪', text: '训练' },
  performance_draw: { icon: '🎲', text: '抽取发挥值' }
}

// 显示的阶段列表（按 STAGE_ORDER 顺序，仅显示主阶段）
const stageList = computed(() => {
  return STAGE_ORDER.map(key => ({ key: key as StageType, ...stageConfig[key as StageType] }))
})

// 并发子行动 → 菜单阶段 key 的映射（与管理端路由段保持一致）
const ACTION_TO_STAGE_KEY: Record<string, StageType> = {
  team: 'teaming',
  song: 'song_select',
  training: 'training',
  performance: 'performance_draw'
}

// 菜单阶段 key → 并发子行动的反向映射
const STAGE_TO_ACTION: Record<string, 'team' | 'song' | 'training' | 'performance'> = {
  teaming: 'team',
  song_select: 'song',
  training: 'training',
  performance_draw: 'performance'
}

// 各轮次的分组模式缓存（按歌分组时组队入口指向选歌分组页，不显示独立选歌）
const groupingModeCache = ref<Record<number, GroupingMode>>({})

async function loadGroupingMode(round: number) {
  try {
    const { getGroupingMode } = await import('../services/api')
    groupingModeCache.value[round] = await getGroupingMode(`round-${round}`)
  } catch (e) {
    groupingModeCache.value[round] = 'captain'
  }
}

function getGroupingMode(round: number): GroupingMode {
  const cached = groupingModeCache.value[round]
  if (cached) return cached
  // 批量开放状态接口已携带每轮分组模式，无需再逐轮请求
  const status = seasonStore.concurrentRelease[`round-${round}`] as any
  if (status?.groupingMode) return status.groupingMode
  return 'captain'
}

// 管理员端分组模式页面对应的路由段
function getStageRoute(round: number, stage: StageType): string {
  const groupingMode = getGroupingMode(round)
  if (stage === 'teaming') {
    return groupingMode === 'song' ? 'song-group' : 'teaming'
  }
  if (stage === 'song_select') {
    return groupingMode === 'song' ? 'song-group' : 'song_select'
  }
  if (stage === 'captain_choice') {
    return 'captain-choice'
  }
  return stage
}

// 某轮的菜单列表：主阶段 + 该轮已开放的并发子行动（插在"并发行动"之后）
function getRoundStageList(round: number): { key: StageType; icon: string; text: string }[] {
  const released = seasonStore.getReleasedConcurrentActions(round)
  const groupingMode = getGroupingMode(round)
  let releasedKeys: StageType[] = released
    .map(action => ACTION_TO_STAGE_KEY[action])
    .filter(Boolean)
  if (showFlipEntry(round) && !releasedKeys.includes('teaming')) releasedKeys.unshift('teaming')

  // 按歌分组：组队环节即选歌，隐藏独立"选歌"管理入口
  if (groupingMode === 'song') {
    releasedKeys = releasedKeys.filter(s => s !== 'song_select')
  }

  // 意向队长分组：组队之外追加独立的"意向匹配"管理入口
  if (groupingMode === 'captain_choice') {
    const idx = releasedKeys.indexOf('teaming')
    if (idx >= 0) {
      releasedKeys.splice(idx + 1, 0, 'captain_choice' as StageType)
    }
  }

  const ordered: StageType[] = []
  for (const stage of stageList.value) {
    if (stage.key === 'danger_confirm' && seasonStore.getStageStatus(round, stage.key) !== 'current') continue
    ordered.push(stage.key)
    if (stage.key === 'concurrent') {
      ordered.push(...releasedKeys)
    }
  }
  return ordered.map(key => ({ key, ...stageConfig[key] }))
}

// 其他管理菜单
const otherItems = computed(() => [
  { path: `${gamePrefix.value}/admin/rating-mechanisms`, icon: '⚖️', text: '评分机制' },
  { path: `${gamePrefix.value}/admin/songs`, icon: '🎵', text: '歌曲管理' },
  { path: `${gamePrefix.value}/admin/training-cards`, icon: '🃏', text: '训练卡牌' },
  { path: `${gamePrefix.value}/admin/training-records`, icon: '📈', text: '训练记录' },
  { path: `${gamePrefix.value}/admin/ranking`, icon: '🏅', text: '排名总览' },
  { path: `${gamePrefix.value}/admin/chat`, icon: '💬', text: '聊天室' },
  { path: `${gamePrefix.value}/admin/logs`, icon: '📜', text: '操作日志' }
])

// 获取轮次状态
function getRoundStatus(round: number): string {
  if (round < currentRoundNumber.value) return 'completed'
  if (round === currentRoundNumber.value) return 'current'
  return 'future'
}

function getRoundStatusText(round: number): string {
  const status = getRoundStatus(round)
  const textMap: Record<string, string> = {
    completed: '已完成',
    current: '进行中',
    future: '未开始'
  }
  return textMap[status]
}

// 检查阶段是否完成
function isCompleted(round: number, stage: StageType): boolean {
  if (stage === 'captain_choice') return false
  return seasonStore.getStageStatus(round, stage) === 'completed'
}

// 检查阶段是否当前
function isCurrent(round: number, stage: StageType): boolean {
  if (stage === 'captain_choice') return false
  return seasonStore.getStageStatus(round, stage) === 'current'
}

// 检查阶段是否可见（已完成或当前；并发子行动由开放状态控制，进入列表即显示）
function isStageVisible(round: number, stage: StageType): boolean {
  if (stage === 'teaming' && showFlipEntry(round)) return true
  // 意向匹配管理入口：组队释放即显示
  if (stage === 'captain_choice') {
    return seasonStore.isConcurrentActionReleased(round, 'team')
  }
  if (CONCURRENT_ACTIONS.includes(stage)) {
    return seasonStore.isConcurrentActionReleased(round, STAGE_TO_ACTION[stage])
  }
  const status = seasonStore.getStageStatus(round, stage)
  return status === 'completed' || status === 'current'
}

function showFlipEntry(round: number): boolean {
  return round === currentRoundNumber.value && isFlipPreparation(getGroupingMode(round), seasonStore.currentStage)
}

// 检查路由是否激活
function isActive(round: number, stage: StageType): boolean {
  const stagePath = `${gamePrefix.value}/admin/round/${round}/${getStageRoute(round, stage)}`
  return route.path.startsWith(stagePath)
}

// 导航
function navigateTo(path: string) {
  mobileMenuOpen.value = false
  return router.push(path)
}

async function advanceStage() {
  if (advancingStage.value || !canAdvanceStage.value) return
  advancingStage.value = true
  try {
    await seasonStore.nextStage()
    const round = currentRoundNumber.value
    collapsedRounds.value[round] = false
    await navigateTo(`${gamePrefix.value}/admin/round/${round}/${getStageRoute(round, seasonStore.currentStage)}`)
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '推进赛程失败')
  } finally {
    advancingStage.value = false
  }
}

async function handleLogout() {
  realtime.disconnect()
  await authStore.logout()
  await router.replace(`/games/${authStore.currentGameId}/login`)
}

function initCollapsedRounds() {
  rounds.value.forEach(round => {
    if (getRoundStatus(round) === 'completed') {
      collapsedRounds.value[round] = true
    }
  })
}

// 初始化加载
onMounted(async () => {
  realtime.connect()
  try {
    await seasonStore.fetchProgress()
    initCollapsedRounds()
    // 并发子行动开放状态（侧边栏“队伍/选歌/训练/发挥值”入口依赖）
    seasonStore.fetchAllConcurrentRelease().catch(() => {})
    // 只加载当前轮分组模式，其他轮次展开时再按需加载
    loadGroupingMode(seasonStore.currentRoundNumber)
  } catch (e) {
    console.error('[AdminLayout] 初始化加载失败:', e)
  }
  // 初始化主题
  authStore.initTheme()
})
onBeforeUnmount(() => {
  realtime.disconnect()
  if (sfRefreshTimer !== undefined) window.clearTimeout(sfRefreshTimer)
})
</script>

