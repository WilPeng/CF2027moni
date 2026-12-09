<template>
  <div class="player-captain work-view" data-layout="play" data-view="PlayerCaptainView">
    <StageStatusView :round="currentRound" stage="captain_vote" :status="stageStatus">
      <template #current>
        <div class="round-desk">
          <section class="round-panel">
            <div class="round-panel-head"><div><h2>候选人</h2><p>最多选择两位选手。</p></div>
              <t-input v-model="candidateSearch" class="round-search" clearable aria-label="搜索候选人" placeholder="搜索候选人" /></div>
            <div class="round-list-cards voting-section">
              <button v-for="candidate in visibleCandidates" :key="candidate.id" type="button" class="candidate-card"
                :class="{ selected: selectedIds.includes(candidate.id) }" :aria-label="candidate.name" :aria-pressed="selectedIds.includes(candidate.id)"
                :disabled="hasVoted || submitting" @click="toggleCandidate(candidate.id)">
                <span class="candidate-avatar"><img v-if="candidate.avatar" :src="getAvatarUrl(candidate.avatar)" alt="" />
                  <span v-else class="avatar-placeholder">{{ candidate.name.charAt(0) }}</span></span>
                <strong class="candidate-name">{{ candidate.name }}</strong>
              </button>
            </div>
            <t-empty v-if="!visibleCandidates.length" description="没有匹配的候选人" />
          </section>
          <aside class="round-panel">
            <div class="round-panel-head"><h2>我的选票</h2><t-tag variant="light">{{ selectedIds.length }} / 2</t-tag></div>
            <dl class="round-summary"><div v-for="id in selectedIds" :key="id"><dt>{{ candidateName(id) }}</dt>
              <dd v-if="!hasVoted"><t-button variant="text" size="small" :disabled="submitting" @click="toggleCandidate(id)">移除</t-button></dd></div></dl>
            <p v-if="hasVoted">选票已提交，结果公布后可查看。</p>
            <p v-else-if="!selectedIds.length">从候选名单选择要投票的选手。</p>
            <t-button v-if="!hasVoted" theme="primary" :disabled="!selectedIds.length" :loading="submitting" @click="submitVote">提交选票</t-button>
          </aside>
        </div>
      </template>
      <template #completed>
        <div class="result-section">
          <div class="result-header">
            <div class="result-icon">👑</div>
            <h2>投票结果</h2>
          </div>

          <div v-if="voteResults?.length" class="results-list">
            <div v-for="item in voteResults" :key="item.playerId" class="result-item">
              <span class="result-rank">{{ item.rank }}</span>
              <span class="result-name">{{ item.playerName }}</span>
              <div class="result-bar">
                <div class="result-bar-fill" :style="{ width: barWidth(item) + '%' }"></div>
              </div>
              <span class="result-votes">{{ item.voteCount }} 票</span>
            </div>
          </div>

          <p v-else class="no-result">
            {{ voteResults === undefined ? '正在加载投票结果…' : voteResults === null ? '投票结果加载失败' : '暂无投票数据' }}
          </p>
        </div>

        <section class="round-panel captain-results" aria-labelledby="captain-results-heading">
          <div class="round-panel-head"><h2 id="captain-results-heading">最终队长名单</h2></div>
          <ul v-if="captainTeams?.length" class="captain-list">
            <li v-for="team in captainTeams" :key="team.id">
              <strong>{{ team.captainName || playerStore.users.find(user => user.id === team.captainId)?.name || team.captainId }}</strong>
              <span>{{ team.name }}</span>
            </li>
          </ul>
          <p v-else-if="captainTeams === undefined">正在加载队长名单…</p>
          <p v-else-if="captainTeams === null">队长名单加载失败，请刷新页面重试。</p>
          <p v-else>本轮暂无已确认的队长。</p>
        </section>
      </template>
    </StageStatusView>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { MessagePlugin } from 'tdesign-vue-next'
import { useSeasonStore } from '../../stores/seasonStore'
import { usePlayerStore } from '../../stores/playerStore'
import { submitCaptainVote, getMyVote, getCaptainResults, getRoundTeams, getAvatarUrl } from '../../services/api'
import { useSfRefresh } from '../../composables/useSfRefresh'
import type { RoundTeam } from '../../types/round'
import StageStatusView from '../../components/StageStatusView.vue'

const route = useRoute()
const seasonStore = useSeasonStore()
const playerStore = usePlayerStore()

const currentRound = computed(() => parseInt(route.params.round as string) || 1)
const stageStatus = computed(() => seasonStore.getStageStatus(currentRound.value, 'captain_vote'))
const selectedIds = ref<string[]>([])
const hasVoted = ref(false)
const submitting = ref(false)
const candidateSearch = ref('')
const voteResults = ref<Awaited<ReturnType<typeof getCaptainResults>> | null>()
const captainTeams = ref<RoundTeam[] | null>()
const resultsRefresh = ref(0)

const candidates = computed(() => {
  return playerStore.users
    .filter(user => user.role !== 'admin' && user.status !== 'eliminated')
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'zh-CN'))
})

const visibleCandidates = computed(() => candidates.value.filter(c => c.name.includes(candidateSearch.value.trim())))
const candidateName = (id: string) => candidates.value.find(candidate => candidate.id === id)?.name || id

const maxVotes = computed(() => voteResults.value?.[0]?.voteCount || 1)

function barWidth(item: { voteCount: number }): number {
  return (item.voteCount / maxVotes.value) * 100
}

function toggleCandidate(userId: string) {
  if (hasVoted.value || submitting.value) return
  const idx = selectedIds.value.indexOf(userId)
  if (idx >= 0) {
    selectedIds.value.splice(idx, 1)
  } else if (selectedIds.value.length < 2) {
    selectedIds.value.push(userId)
  } else {
    MessagePlugin.warning('最多只能投给 2 位选手')
  }
}

async function submitVote() {
  if (selectedIds.value.length === 0 || hasVoted.value || submitting.value) return
  submitting.value = true
  try {
    const roundId = `round-${currentRound.value}`
    await submitCaptainVote(roundId, selectedIds.value)
    hasVoted.value = true
    MessagePlugin.success('投票成功！')
  } catch (e: any) {
    MessagePlugin.error(e.message || '投票失败')
  } finally {
    submitting.value = false
  }
}

async function loadMyVote() {
  const roundId = `round-${currentRound.value}`
  try {
    const data = await getMyVote(roundId)
    hasVoted.value = data.hasVoted
    selectedIds.value = data.votedFor || []
  } catch (e) {
    hasVoted.value = false
  }
}

watch([currentRound, stageStatus, resultsRefresh], ([round, status], previous, onCleanup) => {
  if (round !== previous?.[0] || status !== previous?.[1]) {
    voteResults.value = undefined
    captainTeams.value = undefined
  }
  if (status !== 'completed') return

  const roundId = `round-${round}`
  let active = true
  onCleanup(() => { active = false })

  getCaptainResults(roundId).then(
    results => { if (active) voteResults.value = results },
    () => { if (active) voteResults.value = null }
  )
  getRoundTeams(roundId).then(
    teams => { if (active) captainTeams.value = teams.filter(team => team.captainId) },
    () => { if (active) captainTeams.value = null }
  )
}, { immediate: true })

useSfRefresh(() => { resultsRefresh.value++ }, /\/(?:teams\/[^/]+\/captain|captain\/(?:admin\/(?:assign|unassign)|votes))(?:\?|$)/)

onMounted(async () => {
  await playerStore.fetchUsers({ pageSize: 1000 })
  await loadMyVote()
})
</script>

<style scoped lang="scss">
.player-captain {
  max-width: 1200px;
  margin: 0 auto;
  padding: 24px;
  color: var(--text-primary);
}

.voting-section {
  .voting-info {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 20px;
    background: linear-gradient(135deg, #3860df 0%, #764ba2 100%);
    border-radius: 12px;
    color: white;
    margin-bottom: 16px;

    .info-icon { font-size: 48px; }
    .info-content {
      h3 { font-size: 20px; font-weight: 600; margin-bottom: 4px; }
      p { font-size: 14px; opacity: 0.9; }
    }
  }

  .selected-count {
    text-align: center;
    font-size: 14px;
    color: var(--text-secondary);
    margin-bottom: 16px;
    strong { color: #3860df; font-size: 18px; }
  }

  .candidates-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 16px;
    margin-bottom: 24px;
  }

  .candidate-card {
    position: relative;
    padding: 20px;
    background: var(--hover-bg);
    border: 2px solid var(--border-color);
    border-radius: 12px;
    cursor: pointer;
    transition: all 0.3s;

    &:hover:not(.disabled) {
      transform: translateY(-4px);
      box-shadow: 0 8px 16px rgba(0, 0, 0, 0.3);
    }

    &.selected { border-color: #3860df; background: linear-gradient(135deg, rgba(102, 126, 234, 0.15) 0%, rgba(118, 75, 162, 0.15) 100%); }
    &.disabled { opacity: 0.6; cursor: default; }

    .candidate-avatar {
      width: 80px; height: 80px; margin: 0 auto 12px;
      border-radius: 50%; overflow: hidden;
      img { width: 100%; height: 100%; object-fit: cover; }
      .avatar-placeholder { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg, #3860df 0%, #764ba2 100%); color: white; font-size: 32px; font-weight: 700; }
    }

    .candidate-info { text-align: center;
      .candidate-name { font-size: 16px; font-weight: 600; margin-bottom: 8px; color: var(--text-primary); }
      .candidate-stats { display: flex; justify-content: center; gap: 8px; font-size: 12px; color: var(--text-tertiary);
        .stat { padding: 2px 8px; background: var(--hover-bg); border-radius: 4px; }
      }
    }

    .selected-badge { position: absolute; top: 8px; right: 8px; width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; background: #3860df; color: white; border-radius: 50%; font-size: 14px; font-weight: 700; }
  }

  .voted-notice { text-align: center; padding: 16px; background: rgba(0, 82, 217, 0.15); border-radius: 12px; font-size: 16px; color: #64b5f6; display: flex; align-items: center; justify-content: center; gap: 8px;
    .voted-icon { font-size: 24px; }
  }

  .voting-actions { text-align: center;
    .vote-button { padding: 12px 48px; font-size: 16px; font-weight: 600; color: white; background: linear-gradient(135deg, #3860df 0%, #764ba2 100%); border: none; border-radius: 24px; cursor: pointer; transition: all 0.3s;
      &:hover:not(:disabled) { transform: translateY(-2px); box-shadow: 0 8px 16px rgba(102, 126, 234, 0.3); }
      &:disabled { opacity: 0.5; cursor: not-allowed; }
    }
  }
}

.result-section {
  .result-header { display: flex; align-items: center; gap: 16px; margin-bottom: 24px;
    .result-icon { font-size: 48px; }
    h2 { font-size: 24px; font-weight: 700; color: var(--text-primary); }
  }

  .results-list { display: flex; flex-direction: column; gap: 12px; }

  .result-item { display: flex; align-items: center; gap: 12px; padding: 16px; background: var(--hover-bg); border-radius: 12px;
    .result-rank { font-size: 20px; font-weight: 700; color: var(--text-tertiary); width: 32px; text-align: center; }
    .result-name { font-size: 14px; font-weight: 500; min-width: 100px; }
    .result-bar { flex: 1; height: 12px; background: var(--hover-bg); border-radius: 6px; overflow: hidden;
      .result-bar-fill { height: 100%; background: linear-gradient(90deg, #3860df, #764ba2); border-radius: 6px; transition: width 0.5s; }
    }
    .result-votes { font-size: 14px; font-weight: 600; color: #3860df; min-width: 60px; text-align: right; }
  }

  .no-result { text-align: center; padding: 48px; color: var(--text-tertiary); }
}

.captain-results {
  margin-top: 20px;

  p { margin: 0; }
}

.captain-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr));
  gap: 10px;
  list-style: none;
  padding: 0;
  margin: 0;

  li {
    display: grid;
    gap: 4px;
    padding: 12px 14px;
    border-radius: 8px;
    background: var(--accent-soft);
    overflow-wrap: anywhere;
  }

  strong { color: var(--ink); }
  span { color: var(--ink-muted); font-size: .875rem; }
}

// ===== 移动端适配 =====
@media (max-width: 768px) {
  .player-captain {
    padding: 16px;
  }

  .voting-section {
    .voting-info {
      padding: 14px;
      gap: 12px;

      .info-icon { font-size: 36px; }
      .info-content {
        h3 { font-size: 17px; }
        p { font-size: 13px; }
      }
    }

    .candidates-grid {
      gap: 12px;
    }

    .candidate-card {
      padding: 14px;

      .candidate-avatar {
        width: 64px; height: 64px;
        .avatar-placeholder { font-size: 26px; }
      }

      .candidate-info {
        .candidate-name { font-size: 14px; }
        .candidate-stats { gap: 6px; font-size: 11px; }
      }

      .selected-badge { width: 24px; height: 24px; font-size: 12px; }
    }

    .vote-button {
      padding: 12px 36px;
      font-size: 15px;
    }
  }

  .result-section {
    .result-header {
      gap: 12px;
      .result-icon { font-size: 36px; }
      h2 { font-size: 20px; }
    }

    .result-item {
      padding: 12px;
      gap: 8px;

      .result-rank { font-size: 16px; width: 24px; }
      .result-name { font-size: 13px; min-width: auto; flex-shrink: 1; }
      .result-bar { min-width: 40px; }
      .result-votes { font-size: 12px; min-width: auto; white-space: nowrap; }
    }
  }
}
</style>
