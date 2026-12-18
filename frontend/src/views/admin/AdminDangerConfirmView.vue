<template>
  <div class="admin-danger-confirm work-view" data-layout="flow" data-view="AdminDangerConfirmView">
    <header class="view-intro">
        <div>
          <h1>确认危险名单</h1>
          <p>第 {{ roundIndex }} 公演 · 从本场选手中选择进入淘汰环节的危险名单</p>
        </div>
        <div class="round-toolbar">
          <t-tag :theme="dangerStatus?.confirmed ? 'success' : 'warning'" variant="light" size="large">
            {{ dangerStatus?.confirmed ? '危险名单已确认' : '尚未确认危险名单' }}
          </t-tag>
          <t-button variant="outline" :loading="loading" @click="loadData">刷新</t-button>
        </div>
    </header>
    <ShowSafetySummary :teams="dangerStatus?.safeTeams ?? []" />

    <!-- 已确认名单展示 -->
    <t-card v-if="dangerStatus?.confirmed" title="已确认的危险名单" :bordered="false" class="danger-card">
      <div class="confirmed-info">
        <div v-if="isCurrentRound && ['danger_confirm', 'elimination'].includes(seasonStore.currentStage)" class="round-toolbar" style="margin-bottom:12px"><t-button theme="primary" :loading="advancing" @click="enterElimination">进入淘汰工作台</t-button></div>
        <t-alert theme="success" style="margin-bottom: 16px">
          <template #message>
            危险名单共 {{ dangerStatus.playerIds.length }} 人。进入淘汰环节后，将从队首开始进行 {{ dangerStatus.pkSize || 3 }} 人 PK。
          </template>
        </t-alert>
        <DangerListControls v-if="queueTeams.length" v-model:team="queueTeam" v-model:sort="queueSort"
          :teams="queueTeams" original-label="按 PK 顺序" />
        <div class="queue-list">
          <div v-for="{ entry, index: idx } in queueRows" :key="entry.playerId" class="queue-item">
            <span class="queue-order">{{ idx + 1 }}</span>
            <span class="queue-color-dot" :style="{ background: playerColor(entry.playerId) }"></span>
            <span class="queue-name">{{ entry.playerName }}</span>
            <span class="queue-team">{{ entry.teamName || '未组队' }}</span>
            <span class="queue-votes">
              <span class="votes-label">喜爱度</span>
              <span class="votes-value">{{ entry.popularityVotes }}票</span>
            </span>
          </div>
        </div>
      </div>
    </t-card>

    <!-- 选择危险选手 -->
    <div v-else class="round-desk">
      <section class="round-panel">
      <div class="round-panel-head"><div><h2>已发布的喜爱度排行</h2><p>勾选需进入危险名单的选手。</p></div></div>
      <div class="round-list-control"><t-input v-model="dangerSearch" class="round-search" clearable aria-label="搜索选手或队伍" placeholder="搜索选手或队伍" /></div>
      <DangerListControls v-if="rankingTeams.length" v-model:team="rankingTeam" v-model:sort="rankingSort"
        :teams="rankingTeams" original-label="按喜爱度从低到高" />
      <div class="player-list">
        <div
          v-for="player in visibleRankings"
          :key="player.playerId"
          class="player-item"
          :class="{ selected: selectedIds.includes(player.playerId) }"
        >
          <div class="player-color-dot" :style="{ background: playerColor(player.playerId) }"></div>
          <div class="player-rank">
            <span class="rank-num">{{ player.rank }}</span>
            <span class="rank-label">喜爱度排名</span>
          </div>
          <div class="player-info">
            <span class="player-name">{{ player.playerName }}</span>
            <span class="player-team">{{ player.teamName || '未组队' }}</span>
            <t-tag v-if="safeIds.has(player.playerId)" theme="success" variant="light" size="small">安全</t-tag>
          </div>
          <div class="player-votes">
            <span class="votes-value">{{ player.popularityVotes }}</span>
            <span class="votes-label">票</span>
          </div>
          <div class="player-check">
            <t-checkbox :aria-label="'选择' + player.playerName" :checked="selectedIds.includes(player.playerId)"
              :disabled="saving || loading || safeIds.has(player.playerId)" @change="toggleSelect(player.playerId)" />
          </div>
        </div>
      </div>

      <t-empty v-if="visibleRankings.length === 0" :description="rankedPlayers.length ? '没有匹配的选手' : '尚无排行，请先完成公演结算并发布喜爱度'" />
      </section>
      <aside class="round-panel">
        <div class="round-panel-head"><h2>待确认名单</h2><t-tag variant="light">{{ selectedPlayers.length }} 人</t-tag></div>
        <div class="round-toolbar">
          <t-button variant="outline" :disabled="!rankedPlayers.length || loading || saving" @click="selectAllDanger">选择榜单后半</t-button>
          <t-button v-if="selectedIds.length" variant="text" :disabled="saving" @click="selectedIds = []">清空选择</t-button>
        </div>
        <dl v-if="selectedPlayers.length" class="round-summary">
          <div v-for="player in selectedPlayers" :key="player.playerId">
            <dt>{{ player.playerName }} · {{ player.popularityVotes }} 票</dt>
            <dd><t-button variant="text" size="small" :disabled="saving" :aria-label="'移除' + player.playerName" @click="toggleSelect(player.playerId)">移除</t-button></dd>
          </div>
        </dl>
        <p v-else>勾选选手后在这里核对，确认后将生成 PK 队列。</p>
        <t-button theme="primary" :disabled="(!selectedPlayers.length && !allSafe) || loading" :loading="saving" @click="handleConfirm">
          {{ allSafe ? '确认全员安全' : '确认危险名单 (' + selectedPlayers.length + ')' }}
        </t-button>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { MessagePlugin } from 'tdesign-vue-next'
import { useEliminationStore } from '../../stores/eliminationStore'
import { useSeasonStore } from '../../stores/seasonStore'
import { getAudienceFinalRanking } from '../../services/api'
import type { AudienceVoteRankingItem } from '../../types/performance'
import ShowSafetySummary from '../../components/common/ShowSafetySummary.vue'
import DangerListControls from '../../components/common/DangerListControls.vue'
import { useDangerList } from '../../composables/useDangerList'

const route = useRoute()
const router = useRouter()
const seasonStore = useSeasonStore()
const store = useEliminationStore()
const publishedRankings = ref<AudienceVoteRankingItem[]>([])

const loading = ref(false)
const saving = ref(false)
const advancing = ref(false)
const dangerSearch = ref('')
const selectedIds = ref<string[]>([])

const roundIndex = computed(() => {
  const val = route.params.round as string
  const n = parseInt(val, 10)
  return isNaN(n) ? 1 : n
})

const dangerStatus = computed(() => store.dangerStatus)
const safeIds = computed(() => new Set(dangerStatus.value?.safeTeams?.flatMap(team => team.playerIds)))
const isCurrentRound = computed(() => seasonStore.currentRoundNumber === roundIndex.value)

// 候选选手：按喜爱度排名升序（低排名优先 = 危险）
const rankedPlayers = computed(() => {
  return publishedRankings.value.map((r, idx) => ({
    playerId: r.playerId,
    playerName: r.playerName || r.playerId,
    teamId: r.teamId || null,
    teamName: r.teamName || null,
    popularityVotes: r.votes || 0,
    rank: r.rank ?? idx + 1
  }))
})

const orderedRankings = computed(() => [...rankedPlayers.value].sort((a, b) => b.rank - a.rank))
const selectedPlayers = computed(() => orderedRankings.value.filter(player => selectedIds.value.includes(player.playerId) && !safeIds.value.has(player.playerId)))
const allSafe = computed(() => rankedPlayers.value.length > 0 && rankedPlayers.value.every(player => safeIds.value.has(player.playerId)))
const { team: queueTeam, sort: queueSort, teams: queueTeams, rows: queueRows } =
  useDangerList(() => dangerStatus.value?.queue ?? [])
const { team: rankingTeam, sort: rankingSort, teams: rankingTeams, rows: rankingRows } =
  useDangerList(() => orderedRankings.value)
const visibleRankings = computed(() => {
  const query = dangerSearch.value.trim().toLocaleLowerCase()
  return rankingRows.value.map(({ entry }) => entry).filter(player =>
    !query || (player.playerName + (player.teamName || '')).toLocaleLowerCase().includes(query))
})

async function enterElimination() {
  if (!isCurrentRound.value || !dangerStatus.value?.confirmed || advancing.value ||
    !['danger_confirm', 'elimination'].includes(seasonStore.currentStage)) return
  advancing.value = true
  try {
    if (seasonStore.currentStage === 'danger_confirm') await seasonStore.setStage(roundIndex.value, 'elimination')
    await router.push({ name: 'AdminRoundElimination', params: { round: roundIndex.value } })
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '进入淘汰工作台失败')
  } finally { advancing.value = false }
}

// 危险区选手固定色板（与选手端/后端一致）
const COLOR_PALETTE = ['#e74c3c', '#f39c12', '#27ae60', '#2980b9', '#8e44ad', '#16a085', '#c0392b', '#d35400', '#2c3e50', '#7f8c8d']

// 为选手取颜色：优先后端分配的固定颜色（确认后），否则按喜爱度排名稳定分配
function playerColor(playerId: string): string {
  const colors = store.dangerStatus?.colors
  if (colors && colors[playerId]) return colors[playerId]
  const idx = rankedPlayers.value.findIndex(p => p.playerId === playerId)
  return COLOR_PALETTE[(idx >= 0 ? idx : 0) % COLOR_PALETTE.length]
}

function toggleSelect(playerId: string) {
  if (safeIds.value.has(playerId)) return
  const idx = selectedIds.value.indexOf(playerId)
  if (idx >= 0) {
    selectedIds.value.splice(idx, 1)
  } else {
    selectedIds.value.push(playerId)
  }
}

// 全选后 50%（危险区）
function selectAllDanger() {
  const sorted = [...rankedPlayers.value].sort((a,b) => a.rank - b.rank)
  const dangerIds = sorted.slice(Math.floor(sorted.length / 2)).map(p => p.playerId).filter(id => !safeIds.value.has(id))
  const merged = [...new Set([...selectedIds.value, ...dangerIds])]
  selectedIds.value = merged
  MessagePlugin.info(`已选中 ${dangerIds.length} 名危险区选手`)
}

async function handleConfirm() {
  if (saving.value || loading.value) return
  const playerIds = selectedPlayers.value.map(player => player.playerId)
  if (playerIds.length === 0 && !allSafe.value) {
    MessagePlugin.warning('请至少选择一名选手')
    return
  }
  saving.value = true
  try {
    await store.doConfirmDanger({ round: roundIndex.value, playerIds })
    MessagePlugin.success('危险名单已确认')
    await loadData()
  } catch (e: any) {
    MessagePlugin.error(e.message || '确认失败')
  } finally {
    saving.value = false
  }
}

async function loadData() {
  const round = roundIndex.value
  loading.value = true
  try {
    const [, ranking] = await Promise.all([
      store.fetchDangerStatus(round),
      getAudienceFinalRanking(`round-${round}`)
    ])
    if (round === roundIndex.value) publishedRankings.value = ranking.released ? ranking.rankings : []
  } catch (e: any) {
    MessagePlugin.error(e.message || '加载数据失败')
  } finally {
    loading.value = false
  }
}

onMounted(loadData)
</script>

<style lang="scss" scoped>
.admin-danger-confirm {
  min-height: 100%;
  padding: 12px;
  background: var(--bg-primary);
  max-width: 1000px;
  margin: 0 auto;
}

.danger-card {
  margin-bottom: 12px;
  border-radius: 8px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;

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
}

.page-head-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
  align-items: center;
}

.confirmed-info {
  .queue-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .queue-item {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    background: var(--bg-primary);
    border-radius: 8px;
    border: 1px solid var(--border-color);

    .queue-order {
      width: 24px;
      height: 24px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 50%;
      background: #ff6b6b;
      color: #fff;
      font-size: 13px;
      font-weight: 700;
      flex-shrink: 0;
    }

    .queue-color-dot {
      width: 14px;
      height: 14px;
      border-radius: 50%;
      flex-shrink: 0;
      border: 2px solid #fff;
      box-shadow: 0 0 4px rgba(0, 0, 0, 0.2);
    }

    .queue-name {
      font-size: 14px;
      font-weight: 600;
      flex: 1;
    }

    .queue-team {
      font-size: 12px;
      color: var(--text-secondary);
    }

    .queue-votes {
      display: flex;
      flex-direction: column;
      align-items: flex-end;

      .votes-label {
        font-size: 11px;
        color: var(--text-tertiary);
      }

      .votes-value {
        font-size: 14px;
        font-weight: 600;
        color: #ff6b6b;
      }
    }
  }
}

.selection-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;

  .selection-hint {
    font-size: 13px;
    color: var(--text-secondary);

    strong {
      color: #ff6b6b;
      font-size: 16px;
    }
  }

  .selection-actions {
    display: flex;
    gap: 8px;
  }
}

.player-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.player-item {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 16px;
  background: var(--bg-primary);
  border-radius: 10px;
  border: 1px solid var(--border-color);
  cursor: pointer;
  transition: all 0.2s;

  &:hover {
    border-color: #0052d9;
  }

  &.selected {
    background: rgba(255, 107, 107, 0.08);
    border-color: #ff6b6b;
  }

  .player-color-dot {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    flex-shrink: 0;
    border: 2px solid #fff;
    box-shadow: 0 0 4px rgba(0, 0, 0, 0.2);
  }
}

.player-rank {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 56px;
  flex-shrink: 0;

  .rank-num {
    font-size: 20px;
    font-weight: 800;
    color: #ff6b6b;
  }

  .rank-label {
    font-size: 10px;
    color: var(--text-tertiary);
  }
}

.player-info {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;

  .player-name {
    font-size: 15px;
    font-weight: 600;
  }

  .player-team {
    font-size: 12px;
    color: var(--text-secondary);
  }
}

.player-votes {
  display: flex;
  align-items: baseline;
  gap: 2px;

  .votes-value {
    font-size: 16px;
    font-weight: 700;
    color: var(--text-primary);
  }

  .votes-label {
    font-size: 12px;
    color: var(--text-tertiary);
  }
}

.player-check {
  flex-shrink: 0;
}
</style>
