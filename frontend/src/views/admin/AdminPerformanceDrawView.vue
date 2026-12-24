<template>
  <div class="admin-perf-draw work-view" data-layout="flow" data-view="AdminPerformanceDrawView">
    <div class="page-head">
      <div>
        <h1>发挥值管理</h1>
        <p>第{{ currentRoundNumber }}公演 · 管理选手的公演发挥值抽取</p>
      </div>
      <div class="page-head-actions">
        <t-tag :theme="performanceReleased ? 'success' : 'warning'" variant="light" size="large">
          {{ performanceReleased ? '选手可抽取发挥值' : '发挥值抽取未开放' }}
        </t-tag>
        <t-button variant="outline" :loading="loading" @click="loadData">刷新</t-button>
      </div>
    </div>

    <!-- 概览 -->
    <div class="overview-section">
      <div class="overview-grid">
        <div class="overview-item">
          <span class="label">当前轮次</span>
          <span class="value">第{{ currentRoundNumber }}次公演</span>
        </div>
        <div class="overview-item">
          <span class="label">参与选手</span>
          <span class="value">{{ allPlayers.length }}人</span>
        </div>
        <div class="overview-item">
          <span class="label">已生成</span>
          <span class="value" :class="{ highlight: generatedCount > 0 }">{{ generatedCount }}</span>
        </div>
        <div class="overview-item">
          <span class="label">待生成</span>
          <span class="value">{{ allPlayers.length - generatedCount }}</span>
        </div>
      </div>
    </div>

    <!-- 发挥成绩排名与分段（颜色表示奖励/惩罚） -->
    

    <!-- 开放开关 + 抽取方式 -->
    

    <!-- 操作区 -->
    

    <!-- 选手发挥表格 -->
    <div class="round-desk">
    <section class="round-stack">
<div class="action-section">
      <div class="round-toolbar">
        <t-button theme="primary" :loading="bulkGenerating" @click="handleGenerateAll">
          一键全部生成
        </t-button>
        <t-button
          theme="danger"
          variant="outline"
          :loading="bulkRevoking"
          :disabled="generatedCount === 0"
          @click="handleRevokeAll"
        >
          撤回全部 ({{ generatedCount }})
        </t-button>
        <t-button
          theme="danger"
          variant="outline"
          :disabled="selectedRevokeIds.length === 0"
          @click="handleRevokeSelected"
        >
          撤回所选 ({{ selectedRevokeIds.length }})
        </t-button>
      </div>
    </div>
<t-card title="选手发挥值登记" :bordered="false" class="player-table-card">
      <div class="round-list-control"><t-input v-model="playerSearch" class="round-search" clearable placeholder="搜索选手或队伍" aria-label="搜索选手或队伍" /><t-checkbox v-model="onlyMissingScores">只看尚未生成</t-checkbox></div>
      <div class="table-toolbar">
        <t-pagination
          v-model="playerPage"
          :total="visibleStatuses.length"
          :page-size="10"
          :show-jumper="true"
          size="small"
        />
      </div>
      <div class="work-table-scroll" role="region" aria-label="选手发挥成绩表" tabindex="0">
        <table class="player-table">
          <thead>
            <tr>
              <th style="width: 40px">
                <t-checkbox
                  :checked="pageFullySelected"
                  :indeterminate="selectedOnPage > 0 && !pageFullySelected"
                  @change="(checked: any) => toggleSelectAllRevoke(!!checked)"
                />
              </th>
              <th>#</th>
              <th>选手</th>
              <th>队伍</th>
              <th>发挥值</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(player, idx) in pagedPlayers" :key="player.playerId">
              <td>
                <t-checkbox
                  v-if="player.generated"
                  :checked="selectedRevokeIds.includes(player.playerId)"
                  @change="() => toggleRevokeSelect(player.playerId)"
                />
              </td>
              <td>{{ (playerPage - 1) * 10 + idx + 1 }}</td>
              <td class="player-name">{{ player.playerName }}</td>
              <td class="team-name">{{ player.teamName }}</td>
              <td class="performance-value">
                <span v-if="player.generated" :class="['value', player.performanceValue >= 0 ? 'positive' : 'negative']">
                  {{ player.performanceValue >= 0 ? '+' : '' }}{{ player.performanceValue }}
                </span>
                <span v-else class="value pending">待生成</span>
              </td>
              <td>
                <t-tag v-if="player.generated" theme="success" variant="light" size="small">已生成</t-tag>
                <t-tag v-else theme="warning" variant="light" size="small">待生成</t-tag>
              </td>
              <td>
                <t-button
                  v-if="!player.generated"
                  size="small"
                  variant="outline"
                  :loading="generatingPlayerId === player.playerId"
                  @click="handleGeneratePlayer(player)"
                >
                  代生成
                </t-button>
                <t-button
                  v-else
                  size="small"
                  variant="text"
                  theme="danger"
                  :loading="revokingPlayerId === player.playerId"
                  @click="handleRevokePlayer(player)"
                >
                  撤回
                </t-button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <t-empty v-if="visibleStatuses.length === 0" description="暂无选手数据，请先完成组队" />
    </t-card>
    </section>
    <aside class="round-stack">
<div class="config-grid">
      <t-card title="抽取开放" :bordered="false" class="config-card">
        <div class="config-row">
          <div class="config-info">
            <span class="config-icon">🔓</span>
            <div>
              <div class="config-title">开放选手抽取</div>
              <div class="config-desc">开启后选手端可进入发挥值抽取页面</div>
            </div>
          </div>
          <t-switch :value="performanceReleased" @change="handleToggleRelease" />
        </div>
      </t-card>

      <t-card title="抽取方式" :bordered="false" class="config-card">
        <div class="config-row">
          <div class="config-info">
            <span class="config-icon">🎲</span>
            <div>
              <div class="config-title">发挥值生成方式</div>
              <div class="config-desc">{{ modeHint }}</div>
            </div>
          </div>
          <t-select
            v-model="generationMode"
            style="width: 180px"
            size="small"
            placeholder="选择抽取方式"
            @change="handleGenerationModeChange"
          >
            <t-option value="random" label="🎰 随机老虎机（随机）" />
            <t-option value="pointer" label="🎯 摆动指针（反应）" />
            <t-option value="balloon_pop_weighted" label="🎈 旋转指针扎气球（按颜色计分）" />
            <t-option value="balloon_pop" label="🎈 旋转指针扎气球（按个数）" />
            <t-option value="speed" label="⚡ 手速挑战（连击）" />
            <t-option value="strategy" label="🧠 策略抉择（风险）" />
            <t-option value="reflex" label="🔴 反应力（变灯点击）" />
            <t-option value="memory" label="🃏 记忆配对（翻牌）" />
            <t-option value="bomb" label="💣 数字炸弹（猜数）" />
            <t-option value="spot_diff" label="🔍 找不同（限时）" />
            <t-option value="math" label="🧮 算术挑战（限时）" />
          </t-select>
        </div>
      </t-card>
    </div>
<details class="round-disclosure"><summary>查看发挥排名及加减成区间</summary><t-card title="🏆 发挥成绩排名" :bordered="false" class="rank-card">
      <div class="rank-head">
        {{ genModeZh }} · 共 {{ perfRanked.length }} 人有成绩（{{ isLowerBetter ? '越小越好' : '越大越好' }}）
      </div>
      <div class="rank-segments">
        <div v-for="seg in performanceSegments" :key="seg.key" class="rank-seg" :style="{ borderColor: seg.color, background: seg.bg }">
          <div class="seg-title" :style="{ color: seg.color }">{{ seg.label }} <span class="seg-bonus">{{ seg.bonusText }}</span></div>
          <div class="seg-members">
            <span v-for="(m, i) in seg.members" :key="m.playerId" class="seg-tag" :style="{ background: seg.bg, color: seg.color }">
              {{ seg.startRank + i }}. {{ m.playerName }}（{{ m.value }}）
            </span>
            <span v-if="seg.members.length === 0" class="seg-empty">无</span>
          </div>
        </div>
      </div>
    </t-card></details>
    </aside>
  </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { MessagePlugin } from 'tdesign-vue-next'
import { useSeasonStore } from '../../stores/seasonStore'
import { useTeamStore } from '../../stores/teamStore'
import { usePlayerStore } from '../../stores/playerStore'
import { useSfRefresh } from '../../composables/useSfRefresh'
import type { PerformanceGenerationMode } from '../../types/performance'
import { BALLOON_FULL_SCORE, WEIGHTED_BALLOON_FULL_SCORE } from '../../utils/balloonPop'
import {
  setPerformanceGenerationMode,
  setConcurrentRelease,
  getConcurrentReleaseStatus,
  getPlayerPerformanceStatus,
  savePerformancePlayerStatus,
  startPerformance,
  revokePlayerPerformance
} from '../../services/api'

const route = useRoute()
const seasonStore = useSeasonStore()
const teamStore = useTeamStore()
const playerStore = usePlayerStore()

const loading = ref(false)

const routeRound = Number(route.params.round)
const currentRoundNumber = computed(() => routeRound || seasonStore.currentRoundNumber)
const currentRoundId = computed(() => `round-${currentRoundNumber.value}`)

// ==================== 状态 ====================
const performanceStarted = ref<boolean | null>(null)
const performanceReleased = ref(false)
const generationMode = ref<PerformanceGenerationMode>('random')
const playerStatuses = ref<any[]>([])
const playerPage = ref(1)
const playerSearch = ref('')
const onlyMissingScores = ref(false)
watch([playerSearch, onlyMissingScores], () => { playerPage.value = 1 })
const generatingPlayerId = ref('')
const bulkGenerating = ref(false)
const revokingPlayerId = ref('')
const bulkRevoking = ref(false)
const selectedRevokeIds = ref<string[]>([])

const generatedPlayers = computed(() => playerStatuses.value.filter((p: any) => p.generated))
const generatedCount = computed(() => generatedPlayers.value.length)

const allPlayers = computed(() => {
  const players: any[] = []
  for (const team of teamStore.teams) {
    if (team.members) {
      for (const member of team.members) {
        players.push({
          playerId: member.playerId,
          playerName: member.player?.name || '未知',
          teamId: team.id,
          teamName: team.name,
          generated: false,
          performanceValue: null
        })
      }
    }
  }
  return players
})

const visibleStatuses = computed(() => {
  const query = playerSearch.value.trim().toLocaleLowerCase()
  return playerStatuses.value.filter(player => (!onlyMissingScores.value || !player.generated) &&
    (!query || [player.playerName, player.teamName].some(name => name?.toLocaleLowerCase().includes(query))))
})
const pagedPlayers = computed(() => {
  const start = (playerPage.value - 1) * 10
  return visibleStatuses.value.slice(start, start + 10)
})
const revocableOnPage = computed(() => pagedPlayers.value.filter(player => player.generated).map(player => player.playerId))
const selectedOnPage = computed(() => revocableOnPage.value.filter(id => selectedRevokeIds.value.includes(id)).length)
const pageFullySelected = computed(() => selectedOnPage.value > 0 && selectedOnPage.value === revocableOnPage.value.length)

// ===== 发挥成绩排名与分段（奖励/惩罚用颜色区分）=====
const LOWER_BETTER_MODES = ['reflex', 'memory', 'bomb', 'spot_diff', 'math']
const isLowerBetter = computed(() => LOWER_BETTER_MODES.includes(generationMode.value))
const MODE_NAMES: Record<string, string> = {
  random: '随机分数', pointer: '摆动指针', speed: '手速挑战', strategy: '策略抉择',
  balloon_pop: '旋转指针扎气球（个）',
  balloon_pop_weighted: '旋转指针扎气球（分）',
  reflex: '反应力(ms)', memory: '记忆配对(秒)', bomb: '数字炸弹(秒)', spot_diff: '找不同(秒)', math: '算术(秒)'
}
const genModeZh = computed(() => MODE_NAMES[generationMode.value] || generationMode.value)
const perfRanked = computed(() => {
  const list = playerStatuses.value.filter((p: any) => p.generated && p.performanceValue !== null && p.performanceValue !== undefined)
  const lower = isLowerBetter.value
  return [...list].sort((a: any, b: any) => lower
    ? Number(a.performanceValue) - Number(b.performanceValue)
    : Number(b.performanceValue) - Number(a.performanceValue))
})
const performanceSegments = computed(() => {
  const ranked = perfRanked.value
  const total = ranked.length || 1
  const colors = ['#2ba471', '#5ecf8a', '#8a8f99', '#e6a23c', '#e74c3c']
  const bgs = ['rgba(43,164,113,.12)', 'rgba(94,207,138,.12)', 'rgba(138,143,153,.12)', 'rgba(230,162,60,.12)', 'rgba(231,76,60,.12)']
  const defs = [
    { key: 'p1', label: '前 20%', bonusText: '魅力 +20%' },
    { key: 'p2', label: '20% ~ 40%', bonusText: '魅力 +10%' },
    { key: 'p3', label: '40% ~ 60%', bonusText: '魅力 0%' },
    { key: 'p4', label: '60% ~ 80%', bonusText: '魅力 -10%' },
    { key: 'p5', label: '后 20%', bonusText: '魅力 -20%' }
  ]
  return defs.map((d, i) => {
    const start = Math.floor(i * total / 5)
    const end = Math.floor((i + 1) * total / 5)
    return {
      ...d, color: colors[i], bg: bgs[i], startRank: start + 1,
      members: ranked.slice(start, end).map((p: any) => ({ playerId: p.playerId, playerName: p.playerName, value: p.performanceValue }))
    }
  })
})

const MODE_HINTS: Record<string, string> = {
  random: '选手端点击后随机给出 0~100 分',
  pointer: '指针 0~100 摆动，越靠中间分数越高',
  balloon_pop: '停止旋转指针并向上投掷，扎破的气球越多，成绩越高',
  balloon_pop_weighted: '扎破不同颜色的气球得 1 至 5 分，成绩为总分',
  speed: '限时快速点击，成绩为点击次数',
  strategy: '选择风险档位（30~50 / 20~70 / 0~100）',
  reflex: '变绿后点击，成绩为反应时间（毫秒，越小越好）',
  memory: '翻牌配对，成绩为完成用时（秒，越小越好）',
  bomb: '猜数字缩小范围，成绩为完成用时（秒，越小越好）',
  spot_diff: '两个10×10矩阵找10处不同，成绩为用时（秒）',
  math: '限时30秒算术题，成绩为用时（秒）'
}
const modeHint = computed(() => MODE_HINTS[generationMode.value] || '')

// ==================== 初始化 ====================
let statusRequest = 0
async function initPlayerStatuses() {
  const requestedRound = currentRoundId.value
  const request = ++statusRequest
  const result = await getPlayerPerformanceStatus(requestedRound)
  if (request !== statusRequest || requestedRound !== currentRoundId.value) return
  if (result.generationMode) generationMode.value = result.generationMode
  playerStatuses.value = result.players || []
  performanceStarted.value = result.started || false
}

// ==================== 开放开关 ====================
async function handleToggleRelease(value: boolean) {
  try {
    await setConcurrentRelease(currentRoundId.value, 'performance', value)
    performanceReleased.value = value
    MessagePlugin.success(value ? '已开放选手抽取发挥值' : '已关闭发挥值抽取')
  } catch (e: any) {
    MessagePlugin.error(e.message || '切换失败')
  }
}

// ==================== 抽取方式 ====================
async function handleGenerationModeChange(value: string | number | boolean) {
  const mode = value as PerformanceGenerationMode
  try {
    await setPerformanceGenerationMode(currentRoundId.value, mode)
    generationMode.value = mode
    MessagePlugin.success(`已切换到 ${MODE_HINTS[mode] || mode}`)
  } catch (e: any) {
    MessagePlugin.error(e.message || '切换生成方式失败')
  }
}

// ==================== 生成 ====================
const BALLOON_FULL_SCORES: Partial<Record<PerformanceGenerationMode, number>> = {
  balloon_pop: BALLOON_FULL_SCORE,
  balloon_pop_weighted: WEIGHTED_BALLOON_FULL_SCORE,
}

function generateRandomValue(): number {
  const max = BALLOON_FULL_SCORES[generationMode.value] ?? 100
  return Math.floor(Math.random() * (max + 1))
}

// 为"未生成"的选手生成垫底成绩：不超过已有最低分（越大越好），或不低于已有最高分（越小越好）
function generateBottomValue(): number {
  const existing = playerStatuses.value
    .filter((p: any) => p.generated && p.performanceValue !== null && Number.isFinite(Number(p.performanceValue)))
    .map((p: any) => Number(p.performanceValue))
  if (existing.length === 0) return generateRandomValue()
  if (LOWER_BETTER_MODES.includes(generationMode.value)) {
    const maxExisting = Math.floor(Math.max(...existing))
    return maxExisting + 1 + Math.floor(Math.random() * 30)
  }
  const minExisting = Math.floor(Math.min(...existing))
  const hi = minExisting - 1
  return hi >= 0 ? Math.floor(Math.random() * (hi + 1)) : 0
}

async function handleGeneratePlayer(player: any) {
  generatingPlayerId.value = player.playerId
  try {
    const value = generateBottomValue()
    const result = await savePerformancePlayerStatus(
      currentRoundId.value,
      [{ playerId: player.playerId, performanceValue: value }],
      true,
    )
    if (result.skippedPlayerIds?.includes(player.playerId)) {
      await initPlayerStatuses()
      MessagePlugin.info('该选手已有成绩，已保留原成绩')
      return
    }
    const idx = playerStatuses.value.findIndex((p: any) => p.playerId === player.playerId)
    if (idx !== -1) {
      playerStatuses.value[idx].generated = true
      playerStatuses.value[idx].performanceValue = value
    }
    MessagePlugin.success(`已为 ${player.playerName} 生成发挥值 ${value}`)
  } catch (e: any) {
    MessagePlugin.error(e.message || '生成失败')
  } finally {
    generatingPlayerId.value = ''
  }
}

async function handleGenerateAll() {
  bulkGenerating.value = true
  try {
    // 只给尚未生成（或发挥值为空的）选手生成，不覆盖已有发挥值
    const toGenerate = playerStatuses.value.filter((p: any) => !p.generated || p.performanceValue === null)
    if (toGenerate.length === 0) {
      MessagePlugin.info('所有选手都已生成发挥值，无需生成')
      return
    }
    const players = toGenerate.map((p: any) => ({ playerId: p.playerId, performanceValue: generateBottomValue() }))
    const result = await savePerformancePlayerStatus(currentRoundId.value, players, true)
    const saved = new Set(result.savedPlayerIds ?? players.map(p => p.playerId))
    const valueMap = new Map(players.filter(p => saved.has(p.playerId)).map(p => [p.playerId, p.performanceValue]))
    for (const p of playerStatuses.value) {
      if (valueMap.has(p.playerId)) {
        p.generated = true
        p.performanceValue = valueMap.get(p.playerId)
      }
    }
    MessagePlugin.success(`已为 ${saved.size} 位选手生成发挥值`)
    if (result.skippedPlayerIds?.length) void initPlayerStatuses().catch(() => {})
  } catch (e: any) {
    MessagePlugin.error(e.message || '一键生成失败')
  } finally {
    bulkGenerating.value = false
  }
}

// ==================== 撤回 ====================
async function handleRevokePlayer(player: any) {
  revokingPlayerId.value = player.playerId
  try {
    await revokePlayerPerformance(currentRoundId.value, [player.playerId])
    const idx = playerStatuses.value.findIndex((p: any) => p.playerId === player.playerId)
    if (idx !== -1) {
      playerStatuses.value[idx].generated = false
      playerStatuses.value[idx].performanceValue = null
    }
    MessagePlugin.success(`已撤回 ${player.playerName || '该选手'} 的发挥值`)
  } catch (e: any) {
    MessagePlugin.error(e.message || '撤回失败')
  } finally {
    revokingPlayerId.value = ''
  }
}

async function handleRevokeSelected() {
  if (selectedRevokeIds.value.length === 0) {
    MessagePlugin.warning('请先勾选要撤回的选手')
    return
  }
  const ok = window.confirm(`确定撤回所选 ${selectedRevokeIds.value.length} 位选手的发挥值吗？`)
  if (!ok) return
  bulkRevoking.value = true
  try {
    await revokePlayerPerformance(currentRoundId.value, selectedRevokeIds.value)
    const idSet = new Set(selectedRevokeIds.value)
    for (const p of playerStatuses.value) {
      if (idSet.has(p.playerId)) {
        p.generated = false
        p.performanceValue = null
      }
    }
    selectedRevokeIds.value = []
    MessagePlugin.success(`已撤回 ${idSet.size} 位选手的发挥值`)
  } catch (e: any) {
    MessagePlugin.error(e.message || '批量撤回失败')
  } finally {
    bulkRevoking.value = false
  }
}

async function handleRevokeAll() {
  if (generatedCount.value === 0) {
    MessagePlugin.warning('暂无已生成的发挥值')
    return
  }
  const ok = window.confirm(`确定撤回全部 ${generatedCount.value} 位选手的发挥值吗？此操作不可撤销。`)
  if (!ok) return
  bulkRevoking.value = true
  try {
    await revokePlayerPerformance(currentRoundId.value)
    for (const p of playerStatuses.value) {
      p.generated = false
      p.performanceValue = null
    }
    selectedRevokeIds.value = []
    MessagePlugin.success('已撤回全部选手的发挥值')
  } catch (e: any) {
    MessagePlugin.error(e.message || '撤回全部失败')
  } finally {
    bulkRevoking.value = false
  }
}

function toggleRevokeSelect(playerId: string) {
  const idx = selectedRevokeIds.value.indexOf(playerId)
  if (idx >= 0) selectedRevokeIds.value.splice(idx, 1)
  else selectedRevokeIds.value.push(playerId)
}

function toggleSelectAllRevoke(checked: boolean) {
  const pageIds = new Set(revocableOnPage.value)
  selectedRevokeIds.value = checked
    ? [...new Set([...selectedRevokeIds.value, ...pageIds])]
    : selectedRevokeIds.value.filter(id => !pageIds.has(id))
}

// ==================== 启动公演 ====================
async function handleStartPerformance() {
  try {
    await startPerformance(currentRoundId.value, generationMode.value)
    performanceStarted.value = true
    await initPlayerStatuses()
    MessagePlugin.success('公演已开启，选手可以开始操作')
  } catch (e: any) {
    MessagePlugin.error(e.message || '开启公演失败')
  }
}

// ==================== 加载 ====================
async function loadData() {
  if (loading.value) return
  loading.value = true
  try {
    if (!seasonStore.season) await seasonStore.fetchSeason()
    const [release] = await Promise.all([
      getConcurrentReleaseStatus(currentRoundId.value),
      teamStore.fetchTeams(currentRoundId.value),
      playerStore.fetchAllUsers(),
      initPlayerStatuses(),
    ])
    performanceReleased.value = !!release.performanceReleased
  } catch (e: any) {
    MessagePlugin.error(e.message || '加载失败')
  } finally {
    loading.value = false
  }
}

// websocket：选手端生成/抽取发挥值后，管理端「选手实时发挥」表格与排名实时刷新
useSfRefresh(initPlayerStatuses, '/performance')

onMounted(loadData)
</script>

<style lang="scss" scoped>
.admin-perf-draw {
  min-height: 100%;
  padding: 16px;
  background: var(--bg-primary);
  max-width: 1400px;
  margin: 0 auto;
}

.page-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;

  h1 {
    margin: 0 0 4px;
    color: var(--text-primary);
    font-size: 22px;
  }

  p {
    margin: 0;
    color: var(--text-secondary);
    font-size: 13px;
  }

  .page-head-actions {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-shrink: 0;
  }
}

.overview-section {
  margin-bottom: 16px;
}

.overview-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.overview-item {
  background: var(--card-bg);
  border: 1px solid var(--card-border);
  border-radius: 12px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 4px;

  .label {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .value {
    font-size: 22px;
    font-weight: 700;
    color: var(--text-primary);

    &.highlight {
      color: #3860df;
    }
  }
}

.config-grid {
  display: grid;
  grid-template-columns: 1fr 1.2fr;
  gap: 12px;
  margin-bottom: 16px;
}

.config-card {
  border-radius: 14px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.04);
  border: 1px solid var(--card-border);
}

.config-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;

  .config-info {
    display: flex;
    align-items: center;
    gap: 12px;

    .config-icon {
      font-size: 26px;
    }

    .config-title {
      font-size: 14px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .config-desc {
      font-size: 12px;
      color: var(--text-secondary);
    }
  }
}

.action-section {
  margin-bottom: 16px;
}

.player-table-card {
  border-radius: 14px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.04);
  border: 1px solid var(--card-border);
}

.table-toolbar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 12px;
}

.player-table {
  width: 100%;
  border-collapse: collapse;

  thead {
    th {
      padding: 10px 12px;
      text-align: left;
      font-size: 12px;
      font-weight: 600;
      color: var(--text-secondary);
      border-bottom: 1px solid var(--border-color);
    }
  }

  tbody {
    tr {
      border-bottom: 1px solid var(--border-color);

      &:hover {
        background: var(--hover-bg);
      }
    }

    td {
      padding: 10px 12px;
      font-size: 13px;
      color: var(--text-primary);
    }
  }
}

.player-name {
  font-weight: 500;
}

.team-name {
  color: var(--text-secondary);
}

.performance-value {
  .value {
    font-weight: 700;

    &.positive {
      color: #2ba471;
    }

    &.negative {
      color: #e74c3c;
    }

    &.pending {
      color: var(--text-tertiary);
      font-weight: 500;
    }
  }
}

.pending-text {
  color: var(--text-tertiary);
}

@media (max-width: 768px) {
  .overview-grid {
    grid-template-columns: repeat(2, 1fr);
  }

  .config-grid {
    grid-template-columns: 1fr;
  }
}

.rank-card { margin-bottom: 16px; }
.rank-head { font-size: 13px; color: var(--text-tertiary, #888); margin-bottom: 10px; }
.rank-segments { display: flex; flex-direction: column; gap: 8px; }
.rank-seg { display: flex; gap: 10px; align-items: flex-start; padding: 8px 10px; border: 1px solid; border-radius: 8px; }
.rank-seg .seg-title { min-width: 130px; font-weight: 700; font-size: 13px; }
.rank-seg .seg-bonus { font-weight: 400; font-size: 12px; opacity: 0.85; }
.rank-seg .seg-members { display: flex; flex-wrap: wrap; gap: 6px; }
.rank-seg .seg-tag { padding: 2px 8px; border-radius: 10px; font-size: 12px; font-weight: 600; }
.rank-seg .seg-empty { color: #999; font-size: 12px; }
</style>
