<template>
  <div class="preparation-page work-view" data-layout="flow" data-view="PlayerPreparationView">
    <div class="page-header">
      <h1>第 {{ round }} 公演 · 预先准备</h1>
      <p class="subtitle">当前阶段由管理员配置本轮规则，选手可提前了解流程并做好准备</p>
    </div>

    <div class="status-banner" :class="stageStatus">
      <span class="banner-icon">{{ stageStatus === 'completed' ? '✅' : '📋' }}</span>
      <div class="banner-text">
        <strong>{{ statusTitle }}</strong>
        <p>{{ statusDesc }}</p>
      </div>

    <div class="round-toolbar" v-if="availableActions.length">
      <button
        v-for="action in availableActions"
        :key="action.path"
        type="button" class="cta-btn"
        @click="router.push(action.path)"
      >
        {{ action.icon }} {{ action.text }}
      </button>
    </div>
    </div>

    <PlayerRatingRulesPanel v-if="stageStatus !== 'future'" class="preparation-rules" :round-id="`round-${round}`" />

    <div class="round-desk">
    <aside class="round-panel info-grid">
      <div class="info-card">
        <span class="card-icon">🎭</span>
        <div>
          <span class="card-label">当前轮次</span>
          <span class="card-value">第 {{ round }} 公演</span>
        </div>
      </div>
      <div class="info-card">
        <span class="card-icon">💪</span>
        <div>
          <span class="card-label">本轮训练次数</span>
          <span class="card-value">{{ trainingDraws }} 次</span>
        </div>
      </div>
      <div class="info-card">
        <span class="card-icon">👥</span>
        <div>
          <span class="card-label">我的队伍</span>
          <span class="card-value">{{ myTeam?.name || '尚未组队' }}</span>
        </div>
      </div>
    </aside>

    <section class="round-panel" style="grid-column:1;grid-row:1">
      <div class="card-title">🚀 本轮流程</div>
      <div class="flow-list">
        <div v-for="(item, index) in flowItems" :key="item.key" class="flow-item" :class="item.status">
          <span class="flow-index">{{ index + 1 }}</span>
          <div class="flow-info">
            <span class="flow-name">{{ item.name }}</span>
            <span class="flow-desc">{{ item.desc }}</span>
          </div>
          <span class="flow-state">{{ item.stateText }}</span>
        </div>
      </div>
    </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '../../stores/authStore'
import { useSeasonStore } from '../../stores/seasonStore'
import { useTeamStore } from '../../stores/teamStore'
import PlayerRatingRulesPanel from '../../components/player/PlayerRatingRulesPanel.vue'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const seasonStore = useSeasonStore()
const teamStore = useTeamStore()

const round = computed(() => Number(route.params.round) || seasonStore.currentRoundNumber || 1)
const stageStatus = computed(() => seasonStore.getStageStatus(round.value, 'preparation'))
const trainingDraws = computed(() => seasonStore.season?.trainingDrawsPerPlayer ?? 5)

const myTeam = computed(() => {
  const playerId = authStore.currentUser?.id
  if (!playerId) return null
  return teamStore.getUserTeams(playerId)[0] || null
})

const statusTitle = computed(() => {
  if (stageStatus.value === 'completed') return '本轮准备已完成'
  if (stageStatus.value === 'current') return '管理员正在配置本轮规则'
  return '本轮准备尚未开始'
})

const statusDesc = computed(() => {
  if (stageStatus.value === 'completed') return '你可以查看下方流程，或前往当前开放的环节继续参与。'
  if (stageStatus.value === 'current') return '队伍结构、歌曲池与训练次数确定后，将依次开放对应环节。'
  return '请等待管理员开启本轮准备。'
})

const prefix = computed(() => `/games/${authStore.currentGameId}/player/round/${round.value}`)

const flowItems = computed(() => {
  const roundNo = round.value
  const stageDefs = [
    { key: 'captain_vote', name: '队长选举', desc: '投票选出本轮队长', path: 'captain' },
    { key: 'teaming', name: '组队', desc: '加入或组建参赛队伍', path: 'team' },
    { key: 'song_select', name: '选歌', desc: '为队伍挑选公演歌曲', path: 'song-selection' },
    { key: 'training', name: '训练', desc: `翻牌提升属性（本轮 ${trainingDraws.value} 次）`, path: 'training' },
    { key: 'performance', name: '公演', desc: '抽取发挥值并结算成绩', path: 'performance' }
  ] as const
  const textMap = { completed: '已完成', current: '进行中', future: '未开始' } as const
  return stageDefs.map(s => {
    const status = seasonStore.getStageStatus(roundNo, s.key as any)
    return { ...s, status, stateText: textMap[status] }
  })
})

const availableActions = computed(() => {
  const actions: { path: string; icon: string; text: string }[] = []
  if (seasonStore.getStageStatus(round.value, 'captain_vote') !== 'future') {
    actions.push({ path: `${prefix.value}/captain`, icon: '👑', text: '前往队长选举' })
  }
  const released = seasonStore.getReleasedConcurrentActions(round.value)
  if (released.length > 0) {
    actions.push({ path: `${prefix.value}/concurrent`, icon: '⚡', text: '前往并发行动' })
  }
  if (seasonStore.getStageStatus(round.value, 'performance') === 'current') {
    actions.push({ path: `${prefix.value}/performance`, icon: '🌟', text: '查看公演' })
  }
  return actions
})

onMounted(async () => {
  if (!seasonStore.season) {
    await seasonStore.fetchProgress().catch(() => {})
  }
  seasonStore.fetchAllConcurrentRelease().catch(() => {})
  teamStore.fetchTeams(`round-${round.value}`).catch(() => {})
})
</script>

<style lang="scss" scoped>
.preparation-rules { margin-bottom: 16px; }

.preparation-page {
  max-width: 900px;
  margin: 0 auto;
  padding: 8px;
  color: var(--text-primary);
}

.page-header {
  margin-bottom: 16px;

  h1 {
    margin: 0 0 6px;
    font-size: 22px;
    font-weight: 800;
  }

  .subtitle {
    margin: 0;
    color: var(--text-tertiary);
    font-size: 13px;
  }
}

.status-banner {
  display: flex;
  gap: 14px;
  align-items: center;
  padding: 16px 18px;
  border-radius: 14px;
  margin-bottom: 16px;
  border: 1px solid var(--card-border);
  background: var(--card-bg);

  &.current {
    border-color: rgba(108, 92, 231, 0.35);
    background: rgba(108, 92, 231, 0.08);
  }

  &.completed {
    border-color: rgba(0, 168, 112, 0.3);
    background: rgba(0, 168, 112, 0.08);
  }

  .banner-icon {
    font-size: 28px;
  }

  strong {
    font-size: 15px;
  }

  p {
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--text-secondary);
  }
}

.info-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}

.info-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  background: var(--card-bg);
  border: 1px solid var(--card-border);
  border-radius: 14px;

  .card-icon {
    font-size: 22px;
  }

  div {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .card-label {
    font-size: 11px;
    color: var(--text-tertiary);
  }

  .card-value {
    font-size: 15px;
    font-weight: 600;
  }
}

.card {
  background: var(--card-bg);
  border: 1px solid var(--card-border);
  border-radius: 14px;
  padding: 16px 18px;
  margin-bottom: 16px;
}

.card-title {
  font-weight: 700;
  margin-bottom: 12px;
}

.flow-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.flow-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--hover-bg);

  &.current {
    box-shadow: inset 0 0 0 1px rgba(108, 92, 231, 0.35);
  }

  &.future {
    opacity: 0.55;
  }
}

.flow-index {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
  background: var(--bg-primary);
  flex-shrink: 0;
}

.flow-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;

  .flow-name {
    font-size: 14px;
    font-weight: 600;
  }

  .flow-desc {
    font-size: 12px;
    color: var(--text-tertiary);
  }
}

.flow-state {
  font-size: 12px;
  color: var(--text-tertiary);
  flex-shrink: 0;
}

.cta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.cta-btn {
  padding: 10px 18px;
  border-radius: 10px;
  border: none;
  cursor: pointer;
  font-size: 14px;
  font-weight: 600;
  color: #fff;
  background: linear-gradient(135deg, #3860df, #88a6fa);
  transition: transform 0.15s, box-shadow 0.15s;

  &:hover {
    transform: translateY(-1px);
    box-shadow: 0 6px 16px rgba(108, 92, 231, 0.35);
  }
}
</style>
