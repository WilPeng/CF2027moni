<template>
  <div class="player-layout work-shell" @keydown.esc="mobileMenuOpen = false">
    <a class="skip-content" href="#workspace-main">跳到主要内容</a>
    <div class="player-top">
      <header class="player-header work-topbar">
        <div class="work-topbar-start">
          <button class="work-menu" type="button" aria-label="赛程与页面导航" aria-controls="workspace-nav" :aria-expanded="mobileMenuOpen" @click="mobileMenuOpen = !mobileMenuOpen">
            <MenuIcon />
          </button>
          <router-link class="work-brand" :to="gamePrefix + '/player/home'">
            <span class="work-mark" aria-hidden="true"><i></i><i></i><i></i></span>
            <strong>乘风2027</strong>
          </router-link>
          <span class="work-role">选手工作台</span>
        </div>
        <div class="work-topbar-actions">
          <span class="work-live"><i aria-hidden="true"></i>{{ stageName }}</span>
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
              <button type="button" @click="openSwitchModal">切换参赛身份</button>
              <button class="logout-btn" type="button" @click="handleLogout">退出登录</button>
            </div>
          </details>
          <PlayerChatLauncher />
          <NotificationCenter />
        </div>
      </header>
      <div id="player-notice-slot"></div>
    </div>

    <div v-if="isEliminated" class="eliminated-banner">
      💔 你已被淘汰，无法参与组队 / 选歌 / 训练 / 抽取发挥值等环节
    </div>

    <div class="layout-body work-body">
      <aside id="workspace-nav" class="player-sidebar work-rail" :class="{ open: mobileMenuOpen }">
        <div class="sidebar-nav">
          <!-- 固定菜单项 -->
          <div class="nav-section">
            <router-link
              v-for="item in fixedItems"
              :key="item.path"
              :to="item.path"
              class="nav-item"
              :class="{ active: isActive(item.path) }"
              @click="mobileMenuOpen = false"
            >
              <component :is="navigationIcon(item.path)" class="nav-icon" aria-hidden="true" />
              <span class="nav-text">{{ item.text }}</span>
            </router-link>
          </div>

          <!-- 按轮次分组的菜单 -->
          <div
            v-for="round in rounds"
            :key="round"
            class="nav-section"
          >
            <button type="button"
              class="nav-section-header"
              :class="{ current: round === currentRoundNumber }"
              :aria-expanded="!isRoundCollapsed(round)" @click="toggleRound(round)"
            >
              <span class="collapse-icon" :class="{ collapsed: isRoundCollapsed(round) }">▾</span>
              <span class="section-icon" aria-hidden="true"><CalendarIcon /></span>
              <span class="section-title">第{{ round }}公演</span>
              <span class="section-status" :class="getRoundStatus(round)">{{ getRoundStatusText(round) }}</span>
            </button>
            <div class="collapse-content" :class="{ collapsed: isRoundCollapsed(round) }">
              <div class="collapse-inner">
                <router-link
                  v-for="stage in getRoundStages(round)"
                  :key="`${round}-${stage.type}`"
                  :to="getStagePath(round, stage.type)"
                  class="nav-item stage-item"
                  :class="{
                    active: isActive(getStagePath(round, stage.type)),
                    disabled: !isStageAccessible(round, stage.type),
                    completed: isStageCompleted(round, stage.type),
                    current: isStageActive(round, stage.type)
                  }"
                  @click="handleStageClick($event, round, stage.type)"
                >
                  <component :is="navigationIcon(stage.type)" class="nav-icon" aria-hidden="true" />
                  <span class="nav-text">{{ stage.name }}</span>
                  <span v-if="isStageCompleted(round, stage.type)" class="stage-badge completed">✓</span>
                  <span v-if="isStageActive(round, stage.type)" class="stage-badge current">●</span>
                </router-link>
              </div>
            </div>
          </div>
        </div>
      </aside>

      <button type="button" class="overlay" v-if="mobileMenuOpen" aria-label="关闭导航" @click="mobileMenuOpen = false"></button>

      <main id="workspace-main" :key="route.path" class="player-main work-main" tabindex="-1">
        <InitialAttributesPanel :key="authStore.currentUser?.id" :show-result="route.name === 'PlayerHome'" />
        <router-view
          :key="`${String(route.name)}:${route.params.round || ''}:${realtime.stageTick}:${performanceRestartKey}`"
          v-on="route.name === 'PlayerHome' ? { switchPlayer: openSwitchModal } : {}"
        />
      </main>
    </div>

    <nav class="mobile-tab-bar" aria-label="快捷导航">
      <router-link
        v-for="item in tabItems"
        :key="item.path"
        class="tab-item"
        :class="{ active: isActive(item.path) }"
        :to="item.path"
      >
        <component :is="navigationIcon(item.path)" class="tab-icon" aria-hidden="true" />
        <span class="tab-text">{{ item.text }}</span>
      </router-link>
    </nav>
  </div>

  <!-- 切换选手弹窗 -->
  <Teleport to="body">
    <div v-if="showSwitchModal" class="switch-overlay" @click.self="showSwitchModal = false">
      <div class="switch-modal" role="dialog" aria-modal="true" aria-labelledby="switch-title" @keydown.esc="showSwitchModal = false">
        <div class="switch-modal-header">
          <h3 id="switch-title">切换参赛身份</h3>
          <button type="button" class="switch-close-btn" aria-label="关闭" @click="showSwitchModal = false">✕</button>
        </div>
        <div class="switch-search">
          <input
            v-model="switchKeyword"
            type="text"
            placeholder="搜索选手姓名..."
            aria-label="搜索选手姓名"
            class="switch-search-input"
          />
        </div>
        <div class="switch-list">
          <button
            v-for="player in filteredPlayers"
            :key="player.id"
            type="button"
            class="switch-item"
            :class="{ active: player.id === currentUser?.id, switching: switchingUserId === player.id }"
            :disabled="player.id === currentUser?.id || Boolean(switchingUserId)"
            @click="handleSwitchPlayer(player)"
          >
            <div class="switch-item-avatar">
              <img
                v-if="getAvatarUrl(player.avatar)"
                :src="getAvatarUrl(player.avatar)"
                alt=""
                class="switch-avatar-img"
              />
              <span v-else class="switch-avatar-placeholder">{{ player.name?.[0] || '?' }}</span>
            </div>
            <div class="switch-item-info">
              <span class="switch-item-name">{{ player.name }}</span>
              <span v-if="player.status === 'eliminated'" class="switch-item-current">已淘汰</span>
            </div>
            <div v-if="player.id === currentUser?.id" class="switch-item-current">当前</div>
            <div v-if="switchingUserId === player.id" class="switch-item-loading">切换中...</div>
          </button>
          <div v-if="loadingPlayers || switchError || filteredPlayers.length === 0" class="switch-empty" role="status">
            {{ loadingPlayers ? '正在加载参赛身份…' : switchError || '没有找到匹配的选手' }}
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import NotificationCenter from '../components/common/NotificationCenter.vue'
import PlayerChatLauncher from '../components/player/PlayerChatLauncher.vue'
import InitialAttributesPanel from '../components/player/InitialAttributesPanel.vue'
import { CalendarIcon, ChevronDownIcon, MenuIcon, MoonIcon, SunnyIcon } from 'tdesign-icons-vue-next'
import { navigationIcon } from './navigationIcons'
import { orderNavigationRounds } from './roundNavigation'
import { computed, ref, onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '../stores/authStore'
import { useSeasonStore } from '../stores/seasonStore'
import { useSfRealtimeStore } from '../stores/sfRealtimeStore'
import { STAGE_ORDER, STAGE_NAMES, CONCURRENT_ACTIONS } from '../types/season'
import type { StageType } from '../types/season'
import type { AccountPlayer } from '../types/user'
import { MessagePlugin } from 'tdesign-vue-next'
import { getAccountPlayers, getAvatarUrl, getCurrentUser } from '../services/api'
import type { GroupingMode } from '../services/api'
import { playerStagePath } from '../router/playerStage'
import { getOpeningStage } from '../services/openingStageService'
import { useSfRefresh } from '../composables/useSfRefresh'
import { providePlayerChat } from '../composables/usePlayerChat'

const authStore = useAuthStore()
const seasonStore = useSeasonStore()
const realtime = useSfRealtimeStore()
const route = useRoute()
const router = useRouter()
providePlayerChat()
const mobileMenuOpen = ref(false)
const openingStageVisible = ref(false)

async function loadOpeningStageLink() {
  const stage = await getOpeningStage().catch(() => null)
  if (stage) openingStageVisible.value = stage.status !== 'draft'
}

useSfRefresh(loadOpeningStageLink, /\/opening-stage(?:$|\/)|\/season\/(?:reset|restart)/)
watch(() => realtime.connected, connected => { if (connected) void loadOpeningStageLink() })

// 管理员切换轮次/赛季配置后，选手端通过 websocket 实时跟进（进度、菜单、当前轮分组模式）
watch(() => realtime.seasonTick, async () => {
  try {
    await seasonStore.fetchProgress()
    const cur = seasonStore.currentRoundNumber || currentRoundNumber.value
    if (cur) loadGroupingMode(cur)
  } catch { /* ignore */ }
})

// 任意写操作（并发开放/关闭等）→ 只刷新并发开放状态（去抖），避免频繁重拉菜单
let sfRefreshTimer: number | undefined
watch(() => realtime.tick, () => {
  if (!/\/concurrent|\/teams\/setup/.test(realtime.lastPath || '')) return
  if (sfRefreshTimer) return
  sfRefreshTimer = window.setTimeout(async () => {
    sfRefreshTimer = undefined
    try {
      await seasonStore.fetchAllConcurrentRelease()
    } catch { /* ignore */ }
  }, 1000)
})

import { GAMES, getGameById } from '../config/games'
import { isFlipPreparation } from '../types/recruitment'

const gamePrefix = computed(() => `/games/${authStore.currentGameId}`)
const gameName = computed(() => {
  const game = getGameById(authStore.currentGameId)
  return game?.name || '模拟游戏'
})

const showSwitchModal = ref(false)
const switchKeyword = ref('')
const switchingUserId = ref<string | null>(null)
const accountPlayers = ref<AccountPlayer[]>([])
const loadingPlayers = ref(false)
const switchError = ref('')

const filteredPlayers = computed(() => {
  const keyword = switchKeyword.value.trim()
  return accountPlayers.value.filter(player => player.name.includes(keyword))
})

async function openSwitchModal() {
  showSwitchModal.value = true
  switchKeyword.value = ''
  if (loadingPlayers.value) return
  loadingPlayers.value = true
  switchError.value = ''
  accountPlayers.value = []
  try {
    accountPlayers.value = await getAccountPlayers()
  } catch (error) {
    switchError.value = error instanceof Error ? error.message : '获取参赛身份失败'
  } finally {
    loadingPlayers.value = false
  }
}

async function handleSwitchPlayer(player: AccountPlayer) {
  if (player.id === authStore.currentUser?.id || switchingUserId.value) return
  switchingUserId.value = player.id
  try {
    await authStore.switchPlayer(player.id)
    window.location.replace(router.resolve(authStore.getDefaultRedirectPath()).href)
  } catch (e: any) {
    MessagePlugin.error(e.message || '切换失败')
    switchingUserId.value = null
  }
}

// 每轮公演的折叠状态，默认所有轮次都展开
const collapsedRounds = ref<Record<number, boolean>>({})

function toggleRound(round: number) {
  collapsedRounds.value[round] = !isRoundCollapsed(round)
  // 展开时按需加载该轮分组模式，避免初始化时逐轮请求造成请求风暴
  if (!collapsedRounds.value[round] && groupingModeCache.value[round] === undefined) {
    loadGroupingMode(round)
  }
}

function isRoundCollapsed(round: number): boolean {
  return collapsedRounds.value[round] ?? (round !== currentRoundNumber.value && round !== Number(route.params.round))
}

const currentUser = computed(() => authStore.currentUser)
const stageName = computed(() => seasonStore.stageName)
const currentRoundNumber = computed(() => seasonStore.currentRoundNumber)
const performanceRestartKey = computed(() => Number(route.params.round) === currentRoundNumber.value &&
  (route.name === 'PlayerPerformance' || route.name === 'PlayerPerformanceDraw') ? realtime.performanceRestartTick : 0)
const rounds = computed(() => orderNavigationRounds(seasonStore.totalRounds, currentRoundNumber.value))

// 已淘汰选手不得参与组队/选歌/训练/抽取发挥值/队长投票等环节
const isEliminated = computed(() => authStore.currentUser?.status === 'eliminated')
const PARTICIPATION_STAGES: StageType[] = ['captain_vote', 'concurrent', 'teaming', 'song_select', 'training', 'performance_draw']

const stageClass = computed(() => {
  const stage = seasonStore.currentStage
  const classMap: Record<string, string> = {
    preparation: 'preparation',
    captain_vote: 'captain',
    concurrent: 'concurrent',
    teaming: 'team',
    song_select: 'song',
    training: 'training',
    performance: 'performance',
    elimination: 'elimination'
  }
  return classMap[stage] || ''
})

// 固定菜单项
const fixedItems = computed(() => [
  { path: `${gamePrefix.value}/player/home`, icon: '🏠', text: '首页' },
  { path: `${gamePrefix.value}/player/profile`, icon: '✨', text: '我的属性' },
  ...(openingStageVisible.value ? [{ path: `${gamePrefix.value}/player/opening-stage`, text: '初舞台 1V1' }] : []),
  { path: `${gamePrefix.value}/player/chat`, icon: '💬', text: '聊天室' },
  { path: `${gamePrefix.value}/player/history`, icon: '📝', text: '我的记录' }
])

// 阶段配置
const stageConfig: Record<StageType, { icon: string; name: string }> = {
  preparation: { icon: '📋', name: '预先准备' },
  captain_vote: { icon: '👑', name: '队长选举' },
  concurrent: { icon: '⚡', name: '并发行动' },
  teaming: { icon: '👥', name: '组队' },
  song_select: { icon: '🎵', name: '选歌' },
  captain_choice: { icon: '🤝', name: '意向匹配' },
  training: { icon: '💪', name: '训练' },
  performance_draw: { icon: '🎲', name: '抽取发挥值' },
  performance: { icon: '🌟', name: '公演结果' },
  danger_confirm: { icon: '⚠️', name: '危险名单' },
  elimination: { icon: '📊', name: '舞台与淘汰' }
}

// 并发子行动 → 菜单阶段的映射
const ACTION_TO_STAGE: Record<string, StageType> = {
  team: 'teaming',
  song: 'song_select',
  training: 'training',
  performance: 'performance_draw'
}

// 各轮次的分组模式（按歌分组时组队入口指向选歌页，不显示独立选歌）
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
  const releasedMode = seasonStore.concurrentRelease[`round-${round}`]?.groupingMode as GroupingMode | undefined
  return releasedMode || groupingModeCache.value[round] || 'captain'
}

function showFlipEntry(round: number): boolean {
  return round === currentRoundNumber.value && isFlipPreparation(getGroupingMode(round), seasonStore.currentStage)
}

// 主阶段列表（不含并发子行动）
const MAIN_STAGES: StageType[] = STAGE_ORDER.filter(
  type => !CONCURRENT_ACTIONS.includes(type)
)

// 某轮的阶段列表：主阶段 + 该轮已开放的并发子行动（插在"并发行动"之后）
function getRoundStages(round: number): { type: StageType; icon: string; name: string }[] {
  const released = seasonStore.getReleasedConcurrentActions(round)
  const groupingMode = getGroupingMode(round)
  let releasedStages: StageType[] = released
    .map(action => ACTION_TO_STAGE[action])
    .filter(Boolean)
  if (showFlipEntry(round) && !releasedStages.includes('teaming')) releasedStages.unshift('teaming')

  // 按歌分组：组队环节即选歌，隐藏独立"选歌"入口
  if (groupingMode === 'song') {
    releasedStages = releasedStages.filter(s => s !== 'song_select')
  }

  const ordered: StageType[] = []
  for (const stage of MAIN_STAGES) {
    if (stage === 'danger_confirm' && seasonStore.getStageStatus(round, stage) !== 'current') continue
    ordered.push(stage)
    if (stage === 'concurrent') {
      ordered.push(...releasedStages)
    }
  }
  return ordered.map(type => ({
    type,
    icon: stageConfig[type].icon,
    name: type === 'teaming' && groupingMode === 'flip_recruitment' ? '翻牌选人' : stageConfig[type].name
  }))
}

// 移动端底部导航
const tabItems = computed(() => {
  const prefix = gamePrefix.value
  const items = [
    { path: `${prefix}/player/home`, icon: '🏠', text: '首页' },
    { path: `${prefix}/player/profile`, icon: '✨', text: '我的' }
  ]

  // 添加当前轮次的当前阶段（并发阶段使用并发行动中心）
  if (seasonStore.season) {
    const currentStage = seasonStore.currentStage
    const stageInfo = stageConfig[currentStage]
    if (stageInfo) {
      items.push({
        path: getStagePath(currentRoundNumber.value, currentStage),
        icon: stageInfo.icon,
        text: stageInfo.name
      })
    }
  }

  return items
})

// 获取阶段路径
function getStagePath(round: number, stage: StageType): string {
  return playerStagePath(gamePrefix.value, round, stage, getGroupingMode(round))
}

// 获取轮次状态
function getRoundStatus(round: number): string {
  if (round < currentRoundNumber.value) return 'completed'
  if (round === currentRoundNumber.value) return 'current'
  return 'future'
}

// 获取轮次状态文本
function getRoundStatusText(round: number): string {
  const status = getRoundStatus(round)
  const textMap: Record<string, string> = {
    completed: '已完成',
    current: '进行中',
    future: '未开始'
  }
  return textMap[status]
}

// 检查阶段是否可访问
function isStageAccessible(round: number, stage: StageType): boolean {
  if (isEliminated.value && PARTICIPATION_STAGES.includes(stage)) return false
  if (stage === 'teaming' && showFlipEntry(round)) return true
  return seasonStore.isStageAccessible(round, stage)
}

// 检查阶段是否已完成
function isStageCompleted(round: number, stage: StageType): boolean {
  return seasonStore.isStageCompleted(round, stage)
}

// 检查阶段是否当前激活
function isStageActive(round: number, stage: StageType): boolean {
  return seasonStore.isStageActive(round, stage)
}

// 判断路径是否激活
function isActive(path: string): boolean {
  return route.path === path || route.path.startsWith(path + '/')
}

// 处理阶段点击
function handleStageClick(event: Event, round: number, stage: StageType) {
  if (!isStageAccessible(round, stage)) {
    event.preventDefault()
    MessagePlugin.warning(isEliminated.value && PARTICIPATION_STAGES.includes(stage)
      ? '你已被淘汰，无法参与该环节'
      : '该阶段尚未开放')
    return
  }
  mobileMenuOpen.value = false
}

function initCollapsedRounds() {
  rounds.value.forEach(round => {
    if (getRoundStatus(round) === 'completed') {
      collapsedRounds.value[round] = true
    }
  })
}

// 退出登录
async function handleLogout() {
  realtime.disconnect()
  await authStore.logout()
  await router.replace(`${gamePrefix.value}/login`)
}

// 初始化：加载赛季进度和菜单
// 参与类环节路径（已淘汰选手不可进入）
const PARTICIPATION_PATHS = ['/team', '/free-team', '/song-group', '/song-selection', '/training', '/performance-draw', '/captain-choice', '/captain-draft', '/recruitment', '/concurrent', '/captain']
function isParticipationPath(p: string): boolean {
  return PARTICIPATION_PATHS.some(seg => p.includes(seg))
}
function redirectIfEliminated() {
  if (isEliminated.value && isParticipationPath(route.path)) {
    router.push(`${gamePrefix.value}/player/home`)
    MessagePlugin.warning('你已被淘汰，无法参与该环节')
  }
}
async function refreshCurrentUser() {
  try {
    const u = await getCurrentUser()
    if (u?.id) authStore.updateUser(u)
  } catch { /* ignore */ }
}

onMounted(async () => {
  realtime.connect()
  void loadOpeningStageLink()
  await refreshCurrentUser()
  try {
    await seasonStore.fetchProgress()
    initCollapsedRounds()
    // 拉取各轮并发行动开放状态（侧边栏菜单依赖），失败不影响主流程
    seasonStore.fetchAllConcurrentRelease().catch(() => {})
    // 仅加载当前轮分组模式；其他轮次在展开时按需加载
    loadGroupingMode(seasonStore.currentRoundNumber)
  } catch (e) {
    console.error('[PlayerLayout] 初始化加载失败:', e)
  }
  // 初始化主题
  authStore.initTheme()
  redirectIfEliminated()
})

onBeforeUnmount(() => {
  realtime.disconnect()
  if (sfRefreshTimer !== undefined) window.clearTimeout(sfRefreshTimer)
})

watch(() => route.path, () => redirectIfEliminated())
watch(isEliminated, () => redirectIfEliminated())
</script>

<style lang="scss" scoped>
.switch-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  z-index: 10000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.switch-modal {
  background: var(--switch-modal-bg);
  border-radius: 16px;
  width: 100%;
  max-width: 420px;
  max-height: 80vh;
  display: flex;
  flex-direction: column;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.15);
  overflow: hidden;
}

.switch-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20px 24px 12px;

  h3 {
    margin: 0;
    font-size: 18px;
    font-weight: 600;
    color: var(--switch-modal-text);
  }
}

.switch-close-btn {
  background: none;
  border: 1px solid var(--button-border);
  font-size: 18px;
  color: var(--text-tertiary);
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 6px;
  transition: all 0.2s;

  &:hover {
    background: var(--hover-bg);
    color: var(--text-primary);
  }
}

.switch-search {
  padding: 8px 24px 12px;

  .switch-search-input {
    width: 100%;
    padding: 10px 14px;
    border: 1px solid var(--switch-input-border);
    border-radius: 10px;
    font-size: 14px;
    outline: none;
    transition: border-color 0.2s;
    box-sizing: border-box;
    background: transparent;
    color: var(--switch-modal-text);

    &:focus {
      border-color: #667eea;
      box-shadow: 0 0 0 2px rgba(102, 126, 234, 0.1);
    }

    &::placeholder {
      color: var(--switch-input-placeholder);
    }
  }
}

.switch-list {
  flex: 1;
  overflow-y: auto;
  padding: 0 12px 16px;
}

.switch-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border-radius: 12px;
  cursor: pointer;
  transition: all 0.15s;
  position: relative;
  background: transparent;
  border: 1px solid transparent;
  color: inherit;
  font: inherit;
  text-align: left;

  &:hover {
    background: var(--switch-hover);
  }

  &.active {
    background: rgba(102, 126, 234, 0.08);
    border: 1px solid rgba(102, 126, 234, 0.2);
  }

  &.switching {
    opacity: 0.6;
    pointer-events: none;
  }
}

.switch-item-avatar {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  overflow: hidden;
  flex-shrink: 0;
  background: linear-gradient(135deg, #667eea, #764ba2);
  display: flex;
  align-items: center;
  justify-content: center;
}

.switch-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.switch-avatar-placeholder {
  color: #fff;
  font-size: 16px;
  font-weight: 600;
}

.switch-item-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.switch-item-name {
  font-size: 15px;
  font-weight: 500;
  color: var(--switch-modal-text);
}

.switch-item-current {
  font-size: 12px;
  color: #667eea;
  font-weight: 500;
  padding: 2px 10px;
  background: rgba(102, 126, 234, 0.1);
  border-radius: 20px;
  flex-shrink: 0;
}

.switch-item-loading {
  font-size: 12px;
  color: var(--text-tertiary);
  flex-shrink: 0;
}

.switch-empty,
.switch-loading {
  text-align: center;
  padding: 32px 16px;
  color: var(--text-tertiary);
  font-size: 14px;
}
</style>
