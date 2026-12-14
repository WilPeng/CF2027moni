<template>
  <div ref="pointerSurface" class="player-home work-view" data-layout="overview" data-view="PlayerHomeView">
    <section class="stage-masthead player-masthead" data-pointer-light aria-labelledby="home-title">
      <div class="masthead-title">
        <p class="masthead-kicker">第 {{ seasonStore.currentRoundNumber }} 公演</p>
        <h1 id="home-title">{{ currentUser?.name || "选手工作台" }}</h1>
        <p class="masthead-current">{{ seasonStore.stageName }}<span v-if="currentTeam"> · {{ currentTeam.name }}</span></p>
      </div>
      <div class="masthead-task">
        <h2>当前任务</h2>
        <p>{{ currentTask }}</p>
        <div v-if="taskLink" data-pointer-magnet>
          <button type="button" class="masthead-button" @click="goToTask">前往{{ seasonStore.stageName }}</button>
        </div>
      </div>
    </section>

    <div class="grid-container">
      <div data-pointer-tilt>
        <div class="info-card team-card">
          <div class="card-icon">👥</div>
          <div class="card-content">
            <h3>我的队伍</h3>
            <span class="team-name">{{ currentTeam?.name || '尚未组队' }}</span>
            <span class="team-role">{{ isCaptain ? '队长' : '队员' }}</span>
          </div>
        </div>
      </div>

      <div data-pointer-tilt>
        <div class="info-card status-card" :class="currentUser?.status">
          <div class="card-icon">🛡️</div>
          <div class="card-content">
            <h3>当前状态</h3>
            <span class="status-text" :class="currentUser?.status">{{ statusText }}</span>
          </div>
        </div>
      </div>

      <div data-pointer-tilt>
        <div class="info-card training-card">
          <div class="card-icon">💪</div>
          <div class="card-content">
            <h3>剩余训练次数</h3>
            <span class="training-count">{{ remainingTraining }}</span>
            <span class="training-hint">本轮已训练 {{ trainingCount }} 次</span>
          </div>
        </div>
      </div>
    </div>

    <!-- 属性面板 + 当前任务 -->
    <div class="section-row">
      <div class="card attribute-card">
        <div class="card-header">
          <span class="header-icon">📊</span>
          <span class="header-title">属性面板</span>
        </div>
        <div class="attribute-list">
          <div class="attr-row">
            <span class="attr-icon">🎤</span>
            <div class="attr-content">
              <div class="attr-header">
                <span class="attr-name">声乐</span>
                <span class="attr-value">{{ currentUser?.attributes.vocal }}</span>
              </div>
              <div class="attr-bar-track">
                <div class="attr-bar vocal" :style="{ width: `${currentUser?.attributes.vocal}%` }"></div>
              </div>
            </div>
          </div>

          <div class="attr-row">
            <span class="attr-icon">💃</span>
            <div class="attr-content">
              <div class="attr-header">
                <span class="attr-name">舞蹈</span>
                <span class="attr-value">{{ currentUser?.attributes.dance }}</span>
              </div>
              <div class="attr-bar-track">
                <div class="attr-bar dance" :style="{ width: `${currentUser?.attributes.dance}%` }"></div>
              </div>
            </div>
          </div>

          <div class="attr-row">
            <span class="attr-icon">✨</span>
            <div class="attr-content">
              <div class="attr-header">
                <span class="attr-name">魅力</span>
                <span class="attr-value">{{ currentUser?.attributes.charm }}</span>
              </div>
              <div class="attr-bar-track">
                <div class="attr-bar charm" :style="{ width: `${currentUser?.attributes.charm}%` }"></div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 最近操作 -->
      <div class="card recent-card">
        <div class="card-header">
          <span class="header-icon">📜</span>
          <span class="header-title">最近操作</span>
        </div>
        <div class="log-list" v-if="recentLogs.length > 0">
          <div v-for="log in recentLogs" :key="log.id" class="log-item">
            <span class="log-time">{{ log.createdAt }}</span>
            <span class="log-detail">{{ log.detail }}</span>
          </div>
        </div>
        <div class="empty-logs" v-else>
          <p>暂无操作记录</p>
        </div>
    </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '../../stores/authStore'
import { useSeasonStore } from '../../stores/seasonStore'
import { useTeamStore } from '../../stores/teamStore'
import { useLogStore } from '../../stores/logStore'
import { playerStagePath } from '../../router/playerStage'
import { usePointerEffects } from '../../composables/usePointerEffects'

const pointerSurface = ref<HTMLElement | null>(null)
usePointerEffects(pointerSurface)

const authStore = useAuthStore()
const seasonStore = useSeasonStore()
const teamStore = useTeamStore()
const logStore = useLogStore()
const router = useRouter()

const currentUser = computed(() => authStore.currentUser)
const currentTeam = computed(() => {
  const playerId = currentUser.value?.id
  if (!playerId) return null
  // 以本轮队伍成员关系为准（User.teamId 是旧字段，可能未同步）
  return teamStore.getUserTeams(playerId)[0]
    || teamStore.getTeamById(currentUser.value?.teamId || '')
    || null
})
const isCaptain = computed(() => {
  const uid = currentUser.value?.id
  return !!uid && (currentTeam.value?.captainId === uid || authStore.isCaptain)
})
const trainingCount = computed(() => currentUser.value?.trainingCount || 0)
const trainingLimit = computed(() => seasonStore.season?.trainingDrawsPerPlayer ?? 5)
const remainingTraining = computed(() => Math.max(0, trainingLimit.value - trainingCount.value))

const statusText = computed(() => {
  switch (currentUser.value?.status) {
    case 'active': return '安全'
    case 'danger': return '危险'
    case 'eliminated': return '已淘汰'
    default: return '未知'
  }
})

const currentTask = computed(() => {
  switch (seasonStore.season?.currentStage) {
    case 'preparation': return '查看本轮准备情况'
    case 'captain_vote': return '前往队长选举页面'
    case 'concurrent': return '组队、选歌、训练可同时进行，请前往并发行动中心'
    case 'teaming': return '请前往组队页面申请入队或邀请队员'
    case 'song_select': return '请查看歌曲池并选择公演歌曲'
    case 'training': return `你还有 ${remainingTraining.value} 次训练机会，请前往训练页面完成翻牌`
    case 'performance_draw': return '前往抽取本轮发挥成绩'
    case 'performance': return '公演即将开始，请做好准备'
    case 'danger_confirm': return '等待管理员确认危险名单'
    case 'elimination': return '查看淘汰结果'
    default: return '当前阶段暂无任务'
  }
})

const recentLogs = computed(() => {
  if (!currentUser.value) return []
  return logStore.getLogsByUserId(currentUser.value.id).slice(0, 5)
})

function goToTask() {
  if (taskLink.value) router.push(taskLink.value)
}

const taskLink = computed(() => {
  const stage = seasonStore.season?.currentStage
  if (!stage) return ''
  if (currentUser.value?.status === 'eliminated' &&
      !['preparation', 'performance', 'danger_confirm', 'elimination'].includes(stage)) return ''
  const round = seasonStore.currentRoundNumber
  const mode = seasonStore.concurrentRelease[`round-${round}`]?.groupingMode
  return playerStagePath(`/games/${authStore.currentGameId}`, round, stage, mode)
})

onMounted(async () => {
  // 先确保赛季/当前轮次就绪，队伍与日志可并行加载
  if (!seasonStore.season) {
    await seasonStore.fetchProgress()
  }
  await Promise.all([
    teamStore.fetchTeams(),
    logStore.fetchLogs()
  ])
})
</script>

<style lang="scss" scoped>
.player-home {
color: var(--text-primary);
}

.welcome-section {
  margin-bottom: 18px;
  padding: 4px 0;

  h1 {
    font-size: 24px;
    font-weight: 800;
    margin: 0 0 6px 0;
    background: linear-gradient(135deg, #3860df, #88a6fa, #ff6b6b);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    background-clip: text;
  }

  .player-name {
    color: var(--text-primary);
    -webkit-text-fill-color: var(--text-primary);
  }

  .season-info {
    color: var(--text-tertiary);
    margin: 0;
    font-size: 13px;
  }
}

/* ── 4 个状态卡片（移动端单列） ── */
.grid-container {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
  margin-bottom: 16px;
}

.info-card {
  background: var(--card-bg);
  border-radius: 14px;
  padding: 16px 18px;
  display: flex;
  align-items: center;
  gap: 14px;
  border: 1px solid var(--card-border);
  border-left: 4px solid transparent;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.04);
  &.stage-card { border-left-color: #88a6fa; }
  &.team-card { border-left-color: #4ecdc4; }
  &.status-card {
    &.active { border-left-color: #27ae60; }
    &.danger { border-left-color: #f39c12; }
    &.eliminated { border-left-color: #e74c3c; }
  }
  &.training-card { border-left-color: #ff6b6b; }
}

.card-icon {
  font-size: 28px;
  flex-shrink: 0;
  width: 52px;
  height: 52px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--hover-bg);
  border-radius: 14px;
}

.card-content {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-width: 0;

  h3 {
    margin: 0;
    color: var(--text-tertiary);
    font-size: 11px;
    font-weight: 500;
  }
}

.stage-tag {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 600;
  background: linear-gradient(135deg, #88a6fa, #3860df);
  color: var(--text-primary);

  &.training { background: linear-gradient(135deg, #ff6b6b, #ee5a24); }
  &.team { background: linear-gradient(135deg, #4ecdc4, #44a08d); }
  &.song { background: linear-gradient(135deg, #ffd700, #ff6b6b); }
  &.performance { background: linear-gradient(135deg, #ff6b6b, #ee5a24); }
  &.elimination { background: linear-gradient(135deg, #e74c3c, #c0392b); }
}

.team-name {
  color: var(--text-primary);
  font-weight: 600;
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.team-role {
  display: inline-block;
  padding: 2px 6px;
  background: var(--progress-bg);
  border-radius: 6px;
  font-size: 10px;
  color: var(--text-secondary);
}

.status-text {
  color: var(--text-primary);
  font-weight: 600;
  font-size: 14px;
  &.active { color: #2ecc71; }
  &.danger { color: #f39c12; }
  &.eliminated { color: #e74c3c; }
}

.training-count {
  color: var(--text-primary);
  font-weight: 700;
  font-size: 22px;
  line-height: 1.1;
}

.training-hint {
  color: var(--text-tertiary);
  font-size: 11px;
}

/* ── section-row（属性面板 + 任务卡片） ── */
.section-row {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
  margin-bottom: 16px;
}

.card {
  background: var(--card-bg);
  border-radius: 14px;
  padding: 18px;
  border: 1px solid var(--card-border);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.04);
  transition: all 0.25s;

  &:hover {
    box-shadow: 0 6px 18px rgba(108, 92, 231, 0.1);
  }
}

.card-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 14px;

  .header-icon {
    font-size: 18px;
    width: 32px;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--hover-bg);
    border-radius: 8px;
  }

  .header-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--text-primary);
  }
}

/* ── 属性进度条 ── */
.attribute-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.attr-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.attr-icon { font-size: 18px; }

.attr-content { flex: 1; min-width: 0; }

.attr-header {
  display: flex;
  justify-content: space-between;
  margin-bottom: 4px;

  .attr-name { color: var(--text-secondary); font-size: 12px; }
  .attr-value { color: var(--text-primary); font-weight: 600; font-size: 12px; }
}

.attr-bar-track {
  height: 5px;
  background: var(--progress-bg);
  border-radius: 3px;
  overflow: hidden;
}

.attr-bar {
  height: 100%;
  border-radius: 3px;
  transition: width 0.5s ease;

  &.vocal { background: linear-gradient(90deg, #ff6b6b, #ee5a24); }
  &.dance { background: linear-gradient(90deg, #4ecdc4, #44a08d); }
  &.charm { background: linear-gradient(90deg, #88a6fa, #3860df); }
}

/* ── 任务卡片 ── */
.task-body {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 14px;
}

.task-icon { font-size: 28px; }

.task-info { flex: 1; min-width: 0; }

.task-stage {
  color: var(--text-tertiary);
  font-size: 12px;
  margin: 0 0 6px 0;
}

.task-desc {
  color: var(--text-primary);
  font-size: 13px;
  margin: 0;
  line-height: 1.5;
}

.task-btn {
  width: 100%;
  padding: 10px;
  background: linear-gradient(135deg, #88a6fa, #3860df);
  border: none;
  border-radius: 8px;
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;

  &:hover {
    transform: translateY(-2px);
    box-shadow: 0 4px 15px rgba(108, 92, 231, 0.4);
  }
}

/* ── 最近操作 ── */
.recent-card {
  margin-top: 4px;
}

.log-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.log-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border-color);

  &:last-child {
    border-bottom: none;
    padding-bottom: 0;
  }
}

.log-time {
  color: var(--text-muted);
  font-size: 11px;
}

.log-detail {
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.4;
}

.empty-logs {
  text-align: center;
  padding: 16px;
  color: var(--text-muted);
  font-size: 12px;
}

/* ── 桌面端 (>= 769px) ── */
@media (min-width: 769px) {
  .welcome-section {
    margin-bottom: 24px;

    h1 { font-size: 28px; margin-bottom: 8px; }
    .season-info { font-size: 13px; }
  }

  .grid-container {
    grid-template-columns: repeat(4, 1fr);
    gap: 16px;
    margin-bottom: 20px;
  }

  .info-card {
    padding: 20px;
    gap: 16px;
    border-radius: 16px;
    border-left-width: 4px;
  }

  .card-icon { font-size: 30px; }

  .card-content h3 { font-size: 12px; }

  .stage-tag {
    padding: 4px 12px;
    border-radius: 12px;
    font-size: 13px;
  }

  .team-name { font-size: 16px; }

  .team-role {
    padding: 2px 8px;
    border-radius: 8px;
    font-size: 11px;
  }

  .training-count { font-size: 24px; }

  .training-hint { font-size: 12px; }

  .section-row {
    grid-template-columns: 1fr 1fr;
    gap: 16px;
    margin-bottom: 20px;
  }

  .card {
    padding: 24px;
    border-radius: 16px;
  }

  .card-header {
    margin-bottom: 20px;
    .header-icon { font-size: 20px; }
    .header-title { font-size: 16px; }
  }

  .attribute-list { gap: 16px; }
  .attr-row { gap: 12px; }
  .attr-icon { font-size: 20px; }
  .attr-header {
    .attr-name { font-size: 13px; }
    .attr-value { font-size: 14px; }
  }
  .attr-bar-track { height: 6px; }

  .task-body { margin-bottom: 20px; }
  .task-icon { font-size: 36px; }
  .task-stage { font-size: 13px; margin-bottom: 8px; }
  .task-desc { font-size: 14px; }

  .task-btn {
    padding: 10px 24px;
    border-radius: 10px;
  }

  .log-list { gap: 12px; }
  .log-item {
    flex-direction: row;
    gap: 16px;
    padding-bottom: 12px;
  }
  .log-time { font-size: 12px; white-space: nowrap; }
  .log-detail { font-size: 13px; }
}
</style>
