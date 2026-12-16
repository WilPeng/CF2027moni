<template>
  <div class="audience-vote-page work-view" data-layout="results" data-view="AudienceVoteView" :class="{ embedded: props.embedded }">
    <!-- ==================== 未生成投票前：权重预览 ==================== -->
    <t-loading v-if="loadingRound" text="正在读取本轮喜爱度投票…" />
    <template v-else-if="!currentRoundId || !store.audienceVoteGenerated">
      <div v-if="!props.embedded" class="page-header">
        <h1>喜爱度投票</h1>
        <div class="header-actions">
          <t-button theme="primary" :loading="store.audienceVoteLoading" @click="handleGenerate">
            生成大众评审投票
          </t-button>
          <t-button variant="outline" @click="loadPlayers">
            刷新选手列表
          </t-button>
        </div>
      </div>
      <div v-else class="embedded-actions">
        <t-space>
          <t-button theme="primary" size="small" :loading="store.audienceVoteLoading" @click="handleGenerate">
            生成大众评审投票
          </t-button>
          <t-button variant="outline" size="small" @click="loadPlayers">
            刷新
          </t-button>
        </t-space>
      </div>

      <t-card title="选手喜爱度权重预览" class="weight-config-card">
        <template #subtitle>
          <span>生成时按公演结果和服务器配置重新计算权重。</span>
        </template>
        <div class="weight-table-wrapper">
          <table class="weight-table">
            <thead>
              <tr>
                <th class="col-rank">#</th>
                <th class="col-player">选手</th>
                <th class="col-team">队伍</th>
                <th class="col-editable">
                  基础值 (charm×2)
                  <t-tooltip content="选手自身魅力 × 2" placement="top">
                    <t-icon name="info-circle" class="hint-icon" />
                  </t-tooltip>
                </th>
                <th class="col-editable">
                  个人评级加权
                  <t-tooltip content="按个人评级（S/A/B/C/D）取值，可在管理端配置" placement="top">
                    <t-icon name="info-circle" class="hint-icon" />
                  </t-tooltip>
                </th>
                <th class="col-editable">
                  团队评级加权
                  <t-tooltip content="按团队评级取值，可在管理端配置" placement="top">
                    <t-icon name="info-circle" class="hint-icon" />
                  </t-tooltip>
                </th>
                <th class="col-editable">
                  队伍排名加成
                  <t-tooltip content="团队排名越高加成越多（等差递减）" placement="top">
                    <t-icon name="info-circle" class="hint-icon" />
                  </t-tooltip>
                </th>
                <th class="col-editable">
                  队内MVP加成
                  <t-tooltip content="队内表现第一的额外加成" placement="top">
                    <t-icon name="info-circle" class="hint-icon" />
                  </t-tooltip>
                </th>
                <th class="col-total">总权重</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(item, index) in weightForm" :key="item.playerId">
                <td class="col-rank">{{ index + 1 }}</td>
                <td class="col-player">
                  <span class="player-name-cell">{{ item.playerName }}</span>
                </td>
                <td class="col-team">
                  <span class="team-name-cell">{{ item.teamName }}</span>
                </td>
                <td class="col-editable">
                  <span class="weight-static">{{ item.baseContribution }}</span>
                </td>
                <td class="col-editable">
                  <span class="weight-static">× {{ item.personalWeight ?? 1 }}<template v-if="item.stageRating">（{{ item.stageRating }}）</template></span>
                </td>
                <td class="col-editable">
                  <span class="weight-static">× {{ item.teamWeight ?? 1 }}<template v-if="item.teamRating">（{{ item.teamRating }}）</template></span>
                </td>
                <td class="col-editable">
                  <span class="weight-static">{{ item.teamRankBonus }}</span>
                </td>
                <td class="col-editable">
                  <span class="weight-static">{{ item.mvpBonus }}</span>
                </td>
                <td class="col-total">
                  <span class="total-value">{{ item.totalWeight }}</span>
                </td>
              </tr>
            </tbody>
          </table>
          <div v-if="weightForm.length === 0" class="empty-state">
            <t-empty description="暂无选手数据，请先刷新" />
          </div>
        </div>
      </t-card>
    </template>

    <!-- ==================== 已生成投票后：排行榜 / 权重榜 / 评审席 ==================== -->
    <template v-else>
      <div v-if="!props.embedded" class="page-header">
        <h1>{{ released ? '个人喜爱度最终结果' : '大众评审投票结果' }}</h1>
        <div class="header-actions">
          <t-button theme="primary" variant="outline" @click="handleExport">
            导出喜爱度表格
          </t-button>
          <t-button v-if="canEditVotes" theme="danger" variant="outline" :loading="store.audienceVoteLoading" @click="handleGenerate">
            重新生成投票
          </t-button>
          <t-button variant="outline" @click="refreshData">
            刷新
          </t-button>
          <t-button v-if="!revealState?.started" theme="primary" :disabled="!canOpen" @click="openConfirm = true">
            发布喜爱度揭晓
          </t-button>
          <t-button v-else-if="!released" theme="success" :disabled="!canReveal" :loading="releasing" @click="releaseConfirm = true">
            公布全部并完成揭晓
          </t-button>
          <t-tag v-else theme="success" variant="light" size="large">揭晓完成</t-tag>
          <router-link :to="{ name: 'AdminRoundPerformance', params: { round: currentRoundNumber }, query: { tab: 'elimination' } }">
            前往淘汰交接
          </router-link>
        </div>
      </div>
      <div v-else class="embedded-actions">
        <t-space>
          <t-button variant="outline" size="small" @click="handleExport">
            导出表格
          </t-button>
          <t-button v-if="canEditVotes" variant="outline" size="small" :loading="store.audienceVoteLoading" @click="handleGenerate">
            重新生成投票
          </t-button>
          <t-button variant="outline" size="small" @click="refreshData">
            刷新
          </t-button>
          <t-button v-if="!revealState?.started" size="small" theme="primary" :disabled="!canOpen" @click="openConfirm = true">
            发布喜爱度揭晓
          </t-button>
          <t-button v-else-if="!released" size="small" theme="success" :disabled="!canReveal" :loading="releasing" @click="releaseConfirm = true">
            公布全部并完成揭晓
          </t-button>
          <t-tag v-else theme="success" variant="light">揭晓完成</t-tag>
          <t-button v-if="eliminationAllowed" size="small" variant="outline"
            :loading="enteringElimination" @click="emit('enterElimination')">前往舞台控制</t-button>
        </t-space>
      </div>

      <t-alert v-if="eliminationPending" theme="info" message="舞台与淘汰正在进行。确认淘汰名单后，可从当前进度继续揭晓。">
        <template #operation>
          <router-link :to="{ name: 'AdminRoundElimination', params: { round: currentRoundNumber } }">前往淘汰工作区</router-link>
        </template>
      </t-alert>
      <!-- 顶部统计 -->
      <div class="stats-section">
        <div class="stats-grid">
          <div class="stat-card">
            <span class="stat-icon">👥</span>
            <div class="stat-info">
              <span class="stat-label">总评审人数</span>
              <span class="stat-value">{{ store.audienceTotalAudience }}</span>
            </div>
          </div>
          <div class="stat-card">
            <span class="stat-icon">🗳️</span>
            <div class="stat-info">
              <span class="stat-label">总投票数</span>
              <span class="stat-value">{{ revealedTotalVotes ?? '待揭晓' }}</span>
            </div>
          </div>
          <div class="stat-card">
            <span class="stat-icon">✅</span>
            <div class="stat-info">
              <span class="stat-label">已完成评审</span>
              <span class="stat-value">{{ store.audienceTotalAudience }} / 1000</span>
            </div>
          </div>
        </div>
      </div>

      <RoundSections v-model="resultSection" :sections="resultSections" label="大众评审投票分区" />
      <t-card v-if="resultSection === 'rankings'" title="喜爱度排行榜" class="ranking-card">
        <div v-if="store.audienceRankings.length && !released" class="reveal-actions private-preview">
          <t-button size="small" variant="outline" :aria-pressed="privatePreview" @click="privatePreview = !privatePreview">
            {{ privatePreview ? '返回揭晓视图' : '后台预览' }}
          </t-button>
          <t-tag v-if="privatePreview" size="small" theme="warning" variant="light">仅管理员可见</t-tag>
        </div>
        <AudienceRevealBoard v-if="privatePreview && !released" :state="previewState" />
        <template v-else-if="revealState?.started && revealState.rows.length">
          <div v-if="!released" class="reveal-tools">
            <p class="round-inline-note">
              点击名次揭晓选手，点击票数同时揭晓选手和得票。揭晓进度会同步给选手。
            </p>
            <div class="reveal-actions">
            <span aria-live="polite">已选 {{ selectedRanks.length }} 个名次</span>
              <t-button size="small" variant="text" :disabled="!selectedRanks.length || !canReveal" @click="selectedRanks = []">
                清除选择
              </t-button>
              <t-button size="small" variant="outline" :disabled="!canReveal || revealState.rows.length < 3" @click="selectedRanks = [1, 2, 3]">
                选择前三名
              </t-button>
              <t-button size="small" theme="primary" :disabled="!canReveal || selectedRanks.length < 2"
                @click="handleReveal({ action: 'group', ranks: selectedRanks })">
                公布所选入围名单
              </t-button>
            </div>
            <div class="reveal-actions">
              <t-button size="small" variant="outline" :disabled="!canReveal || !selectedRanks.length"
                @click="handleReveal({ action: 'cells', ranks: selectedRanks, fields: ['votes'] })">
                仅公布所选票数
              </t-button>
              <t-button size="small" variant="outline" :disabled="!canReveal || allVotesRevealed"
                @click="handleReveal({ action: 'cells', ranks: 'all', fields: ['votes'] })">
                仅公布全部票数
              </t-button>
              <t-select v-model="selectedTeam" size="small" placeholder="选择要揭晓的团" clearable
                aria-label="选择要揭晓的团" class="reveal-team-select" :disabled="!canReveal">
                <t-option v-for="[id, name] in teamsForReveal" :key="id" :value="id" :label="name" />
              </t-select>
              <t-button size="small" variant="outline" :disabled="!canReveal || !selectedTeam"
                @click="handleReveal({ action: 'team', teamId: selectedTeam })">
                揭晓该团的名次
              </t-button>
            </div>
          </div>
          <AudienceRevealBoard :key="currentRoundId" :state="revealState" :selectable="!released" :aria-busy="revealing">
            <template #select="{ rank }">
              <input v-model="selectedRanks" type="checkbox" :value="rank" :disabled="!canReveal" :aria-label="'选择第 ' + rank + ' 名'" />
            </template>
            <template v-if="!released" #rank="{ row }">
              <t-button v-if="row.playerName === undefined" size="small" variant="outline" :disabled="!canReveal"
                :aria-label="'揭晓第 ' + row.rank + ' 名的选手'" @click="handleReveal({ action: 'rank', rank: row.rank })">
                第 {{ row.rank }} 名
              </t-button>
              <template v-else>第 {{ row.rank }} 名</template>
            </template>
            <template v-if="!released" #cell="{ row, field, label }">
              <template v-if="field === 'votes' && (row.votes === undefined || row.playerName === undefined)">
                <t-button v-if="privateVotesByRank.has(row.rank)" size="small" variant="outline" :disabled="!canReveal"
                  :aria-label="'按票数揭晓第 ' + row.rank + ' 名的选手'"
                  @click="revealByVotes(row.rank)">{{ privateVotesByRank.get(row.rank) }} 票</t-button>
                <span v-else class="round-inline-note">待揭晓</span>
              </template>
              <span v-else-if="row[field] !== undefined">
                {{ row[field] ?? '—' }}<template v-if="field === 'votes'"> 票</template>
              </span>
              <t-button v-else-if="field === 'teamName'" size="small" variant="outline" :disabled="!canReveal"
                :aria-label="'揭晓第 ' + row.rank + ' 名的' + label"
                @click="handleReveal({ action: 'cells', ranks: [row.rank], fields: ['teamName'] })">揭晓</t-button>
              <span v-else class="round-inline-note">待揭晓</span>
            </template>
          </AudienceRevealBoard>
        </template>
        <t-alert v-else-if="revealError" theme="error" :message="revealError" />
        <t-loading v-else-if="!revealState" text="正在读取揭晓进度…" />
        <t-empty v-else description="发布后，选手端将显示待揭晓的名次。" />
      </t-card>
      <div v-else-if="resultSection === 'weights'">
          <t-card title="喜爱度权重榜（只读）" class="weight-card">
            <div class="weight-list">
              <div
                v-for="(item, index) in sortedWeights"
                :key="item.playerId"
                class="weight-item"
              >
                <span class="weight-rank">{{ index + 1 }}</span>
                <div class="weight-info">
                  <span class="player-name">{{ item.playerName }}</span>
                  <span class="team-name">{{ item.teamName }}</span>
                </div>
                <span class="weight-value">{{ item.totalWeight }}</span>
                <t-tooltip :content="getWeightBreakdown(item)" placement="top">
                  <t-icon name="info-circle" class="info-icon" />
                </t-tooltip>
              </div>
            </div>
          </t-card>
      </div>

      <!-- 大众评审席 -->
      <AudienceReviewerSeats v-if="resultSection === 'seats'" :key="currentRoundId"
        :seats="store.audienceSeats" :load-detail="loadSeatDetail" :players="store.audienceRankings"
        :save-votes="canEditVotes ? handleSaveVoteEdit : undefined" :saving="savingSeat" />

      <t-dialog v-model:visible="openConfirm" header="发布喜爱度揭晓"
        :confirm-btn="{ content: '发布', loading: revealing }" @confirm="handleReveal({ action: 'open' })">
        发布后会锁定本轮票数，选手端开始显示待揭晓的名次。
      </t-dialog>
      <t-dialog v-model:visible="releaseConfirm" header="完成喜爱度揭晓"
        :confirm-btn="{ content: '公布全部', loading: releasing }" @confirm="handleRelease">
        选手端将看到完整排行榜，本轮可进入危险名单确认。
      </t-dialog>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import RoundSections from '../../components/common/RoundSections.vue'
import AudienceRevealBoard from '../../components/common/AudienceRevealBoard.vue'
import AudienceReviewerSeats from '../../components/common/AudienceReviewerSeats.vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { getAudienceReveal, getAudienceVoteDetail, revealAudienceResults } from '../../services/api'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { usePerformanceStore } from '../../stores/performanceStore'
import { useSeasonStore } from '../../stores/seasonStore'
import { useTeamStore } from '../../stores/teamStore'
import type { AudienceRevealAction, AudienceRevealState, PlayerPopularityWeight } from '../../types/performance'

const props = withDefaults(defineProps<{
  roundId?: string
  embedded?: boolean
  publishAllowed?: boolean
  eliminationAllowed?: boolean
  enteringElimination?: boolean
}>(), { publishAllowed: true })

const emit = defineEmits<{
  (e: 'release'): void
  (e: 'enterElimination'): void
}>()

const store = usePerformanceStore()
const resultSection = ref<'rankings' | 'weights' | 'seats'>('rankings')
const resultSections = [
  { key: 'rankings', label: '喜爱度揭晓' },
  { key: 'weights', label: '权重榜' },
  { key: 'seats', label: '查看评审席' }
] as const
const seasonStore = useSeasonStore()
const teamStore = useTeamStore()

const releasing = ref(false)
const savingSeat = ref(false)

const currentRoundId = computed(() => props.roundId || seasonStore.currentRoundId || '')
const currentRoundNumber = computed(() => Number(currentRoundId.value.match(/\d+$/)?.[0]) || seasonStore.currentRoundNumber)
const revealState = ref<AudienceRevealState | null>(null)
const loadingRound = ref(true)
const revealError = ref('')
const revealing = ref(false)
const openConfirm = ref(false)
const releaseConfirm = ref(false)
const privatePreview = ref(false)
const selectedRanks = ref<number[]>([])
const selectedTeam = ref('')
const released = computed(() => !!revealState.value?.released)
const eliminationPending = computed(() => !!revealState.value?.eliminationPhase && revealState.value.eliminationPhase !== 'confirmed')
const canEditVotes = computed(() => revealState.value?.started === false && !revealState.value.votesLocked && !revealError.value)
const canOperate = computed(() => !!revealState.value && store.audienceRankings.length > 0 && !revealError.value &&
  !loadingRound.value && !store.audienceVoteLoading && !revealing.value && !releasing.value && !savingSeat.value)
const stageLive = computed(() => {
  const stage = revealState.value?.stage
  return stage && stage.revealedCount < stage.players.length
})
const canPublish = computed(() => canOperate.value && props.publishAllowed && !stageLive.value && !eliminationPending.value)
const canOpen = computed(() => canPublish.value && !revealState.value?.started)
const canReveal = computed(() => canPublish.value && !!revealState.value?.started && !released.value)
const privateVotesByRank = computed(() => new Map(store.audienceRankings.map(row => [row.rank, row.votes])))
const previewState = computed<AudienceRevealState>(() => ({
  started: false, released: false, rows: store.audienceRankings, groups: []
}))
const revealedTotalVotes = computed(() => {
  const rows = revealState.value?.rows
  if (!rows?.length || rows.some(row => row.votes === undefined)) return undefined
  return rows.reduce((total, row) => total + (row.votes ?? 0), 0)
})
const allVotesRevealed = computed(() => revealedTotalVotes.value !== undefined)
const teamsForReveal = computed(() => {
  const teams = new Map<string, string>()
  for (const row of store.audienceRankings) {
    if (row.teamId) teams.set(row.teamId, row.teamName || '未命名团')
  }
  return [...teams].sort((a, b) => a[1].localeCompare(b[1], 'zh-CN'))
})
let revealRequest = 0

async function refreshReveal(roundId: string) {
  const request = ++revealRequest
  try {
    const state = await getAudienceReveal(roundId)
    if (request === revealRequest && currentRoundId.value === roundId) {
      revealState.value = state
      revealError.value = ''
    }
  } catch {
    if (request === revealRequest && currentRoundId.value === roundId) {
      revealError.value = '读取揭晓进度失败，请刷新重试'
    }
  }
}

async function handleReveal(action: AudienceRevealAction) {
  if (action.action === 'open' ? !canOpen.value : !canReveal.value) return
  const roundId = currentRoundId.value
  revealing.value = true
  try {
    const state = await revealAudienceResults(roundId, action)
    if (roundId === currentRoundId.value) {
      revealRequest++
      revealState.value = state
      revealError.value = ''
      if (action.action === 'open') {
        openConfirm.value = false
        privatePreview.value = false
        resultSection.value = 'rankings'
        await store.fetchAudienceVoteRankings(roundId)
        MessagePlugin.success('喜爱度揭晓已发布')
      }
      if (state.released) emit('release')
    }
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '揭晓失败，请重试')
    if (roundId === currentRoundId.value) await refreshReveal(roundId)
  } finally {
    revealing.value = false
  }
}

function revealByVotes(rank: number) {
  const votes = privateVotesByRank.value.get(rank)
  if (votes !== undefined) void handleReveal({ action: 'votes', rank, votes })
}

// 生成前展示系统权重预览。
const ratingWeights = {
  personal: { S: 1, A: 0.9, B: 0.8, C: 0.7, D: 0.6 } as Record<string, number>,
  team: { S: 1, A: 0.9, B: 0.8, C: 0.7, D: 0.6 } as Record<string, number>
}
const weightForm = ref<PlayerPopularityWeight[]>([])

// 加载选手列表并初始化权重表单（使用实际数据推算默认值）
async function loadPlayers() {
  const roundId = currentRoundId.value
  if (!roundId) return

  await teamStore.fetchTeams(roundId)
  if (currentRoundId.value !== roundId) return

  // 尝试获取公演结算结果（含各队伍排名和选手发挥值）
  const teamResults = store.teamPerformanceResults || []

  // 构建队伍排名映射 { teamId → rank }
  const teamRankMap: Record<string, number> = {}
  const totalTeams = teamResults.length
  for (const tr of teamResults) {
    teamRankMap[tr.teamId] = tr.rank || totalTeams
  }

  // 构建选手发挥数据映射 { playerId → { performanceValue, rankInTeam } }
  const perfMap: Record<string, { performanceValue: number; rankInTeam: number }> = {}
  for (const tr of teamResults) {
    if (tr.playerPerformances) {
      for (const p of tr.playerPerformances) {
        perfMap[p.playerId] = { performanceValue: p.performanceValue || 0, rankInTeam: p.rankInTeam || 99 }
      }
    }
  }

  // 计算团队排名加成（与后端算法一致）
  function calcTeamRankBonus(rank: number, total: number): number {
    if (total <= 1) return 0
    return Math.round(30 * (total - rank) / (total - 1))
  }

  const teams = teamStore.teams
  weightForm.value = []

  for (const team of teams) {
    if (!team.members) continue
    const tr = teamResults.find(t => t.teamId === team.id)
    const teamRating = tr?.teamRating || ''
    const memberPerfs = tr?.memberPerformances || tr?.players || []
    for (const member of team.members) {
      if (!member.player) continue

      const charm = member.player.attributes?.charm || 0
      const playerId = member.playerId
      const mp = memberPerfs.find((p: any) => p.playerId === playerId)
      const stageRating = mp?.stageRating || ''

      // 基础值 = 自身charm × 2 × 个人评级加权 × 团队评级加权 + 队伍排名加成 + 队内MVP加成
      const baseContribution = Math.round(charm * 2)
      const personalWeight = ratingWeights.personal[stageRating] ?? 1
      const teamWeight = ratingWeights.team[teamRating] ?? 1
      const teamRank = tr?.rank || teamResults.length
      const teamRankBonus = teamResults.length > 1 ? Math.round(30 * (teamResults.length - teamRank) / (teamResults.length - 1)) : 0
      const mvpBonus = (mp?.rankInTeam === 1) ? 20 : 0
      const totalWeight = Math.max(0, Math.round(baseContribution * personalWeight * teamWeight) + teamRankBonus + mvpBonus)

      weightForm.value.push({
        playerId,
        playerName: member.player.name || member.playerId,
        teamId: team.id,
        teamName: team.name || '',
        stageRating,
        teamRating,
        baseContribution,
        personalWeight,
        teamWeight,
        teamRankBonus,
        mvpBonus,
        totalWeight
      })
    }
  }
}

const sortedWeights = computed<PlayerPopularityWeight[]>(() => {
  return [...store.audienceWeights].sort((a, b) => b.totalWeight - a.totalWeight)
})

function getWeightBreakdown(item: PlayerPopularityWeight): string {
  return [
    `基础值 (charm×2)：${item.baseContribution}`,
    `个人评级加权：×${item.personalWeight ?? 1}${item.stageRating ? ' (' + item.stageRating + ')' : ''}`,
    `团队评级加权：×${item.teamWeight ?? 1}${item.teamRating ? ' (' + item.teamRating + ')' : ''}`,
    `队伍排名加成：+${item.teamRankBonus ?? 0}`,
    `队内MVP加成：+${item.mvpBonus ?? 0}`,
    `总权重：${item.totalWeight}`
  ].join('\n')
}

// 导出个人喜爱度 CSV 表格
function handleExport() {
  const rankings = store.audienceRankings
  if (!rankings || rankings.length === 0) {
    MessagePlugin.warning('暂无喜爱度数据可导出')
    return
  }

  const weightsMap = new Map(store.audienceWeights.map(w => [w.playerId, w]))

  // CSV 表头
  const headers = ['排名', '选手', '队伍', '得票数', '总权重', '基础值(charm×2)', '个人评级加权', '团队评级加权', '队伍排名加成', '队内MVP加成']

  // 构造每一行
  const rows = rankings.map((item) => {
    const w = weightsMap.get(item.playerId)
    return [
      item.rank,
      item.playerName,
      item.teamName,
      item.votes,
      w?.totalWeight ?? item.totalWeight ?? '',
      w?.baseContribution ?? '',
      w?.personalWeight ?? 1,
      w?.teamWeight ?? 1,
      w?.teamRankBonus ?? 0,
      w?.mvpBonus ?? 0
    ].map(v => `"${v}"`).join(',')
  })

  const csvContent = [headers.join(','), ...rows].join('\n')
  const BOM = '\uFEFF' // UTF-8 BOM -> Excel 自动识别中文
  const blob = new Blob([BOM + csvContent], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `个人喜爱度排行_${currentRoundId.value || 'unknown'}.csv`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
  MessagePlugin.success('喜爱度表格已导出')
}

async function handleGenerate() {
  const roundId = currentRoundId.value
  if (!roundId) {
    MessagePlugin.warning('轮次信息加载中，请稍后再试')
    return
  }

  if (store.audienceVoteLoading || revealing.value || releasing.value || savingSeat.value ||
      revealState.value?.started || revealState.value?.votesLocked) return
  const success = await store.generateAudienceVotes(roundId)
  if (success && roundId === currentRoundId.value) {
    MessagePlugin.success('大众评审投票已生成')
    await refreshData()
  }
}

async function refreshData() {
  const roundId = currentRoundId.value
  if (!roundId) return
  await Promise.all([
    store.fetchAudienceVoteRankings(roundId),
    store.fetchAudienceSeats(roundId),
    refreshReveal(roundId)
  ])
}

function loadSeatDetail(seatNumber: number) {
  return getAudienceVoteDetail(currentRoundId.value, seatNumber)
}

async function handleSaveVoteEdit(seatNumber: number, playerIds: string[]): Promise<boolean> {
  const roundId = currentRoundId.value
  if (!roundId || !canEditVotes.value || savingSeat.value) return false
  if (new Set(playerIds).size !== playerIds.length) {
    MessagePlugin.error('同一位评审不能重复投给同一位选手')
    return false
  }
  savingSeat.value = true
  try {
    if (await store.saveAudienceSeatVotes(roundId, seatNumber, playerIds)) {
      if (roundId === currentRoundId.value) await refreshData()
      MessagePlugin.success('评审投票已保存')
      return true
    } else {
      MessagePlugin.error('保存评审投票失败，请重试')
      return false
    }
  } finally {
    savingSeat.value = false
  }
}

async function handleRelease() {
  if (!canReveal.value) return
  const roundId = currentRoundId.value
  releasing.value = true
  try {
    const success = await store.releaseFinalRanking(roundId)
    if (success && roundId === currentRoundId.value) {
      releaseConfirm.value = false
      await refreshReveal(roundId)
      MessagePlugin.success('个人喜爱度最终结果已发布')
      emit('release')
    } else if (!success) {
      MessagePlugin.error('发布失败，请重试')
    }
  } finally {
    releasing.value = false
  }
}

onMounted(async () => {
  if (!props.embedded) {
    await seasonStore.fetchSeason()
    await seasonStore.fetchRounds()
  }
})

watch(currentRoundId, async roundId => {
  loadingRound.value = Boolean(roundId)
  revealState.value = null
  revealError.value = ''
  resultSection.value = 'rankings'
  openConfirm.value = false
  releaseConfirm.value = false
  privatePreview.value = false
  selectedRanks.value = []
  selectedTeam.value = ''
  if (!roundId) return
  await refreshData()
  if (roundId === currentRoundId.value) {
    loadingRound.value = false
    if (!store.audienceVoteGenerated) await loadPlayers()
  }
}, { immediate: true })

useSfRefresh(async () => {
  const roundId = currentRoundId.value
  if (!roundId) return
  const wasStarted = revealState.value?.started
  await refreshReveal(roundId)
  if (currentRoundId.value === roundId && !wasStarted && revealState.value?.started) {
    await store.fetchAudienceVoteRankings(roundId)
  }
}, /\/audience-vote\/(?:reveal|reveal-portrait|release)(?:\/|\?|$)/)
</script>

<style lang="scss" scoped>
.audience-vote-page {
  padding: 16px;
  background: var(--bg-primary);
  min-height: 100%;

  &.embedded {
    padding: 0;
    background: transparent;
  }
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;

  h1 {
    margin: 0;
    font-size: 20px;
    color: var(--text-primary);
  }

  .header-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }
}

.embedded-actions {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 12px;

  :deep(.t-space) {
    flex-wrap: wrap;
    justify-content: flex-end;
  }
}

// ====== 权重配置表格 ======
.weight-config-card {
  margin-bottom: 16px;
  border-radius: 12px;

  :deep(.t-card__header) {
    font-weight: 600;
  }
}

.weight-table-wrapper {
  overflow-x: auto;
}

.weight-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  min-width: 900px;

  th, td {
    padding: 10px 8px;
    text-align: center;
    border-bottom: 1px solid var(--border-color);
  }

  thead th {
    background: var(--table-header-bg);
    font-weight: 600;
    color: var(--text-primary);
    white-space: nowrap;
    position: sticky;
    top: 0;
    z-index: 1;
  }

  tbody tr:hover {
    background: var(--bg-primary);
  }

  .col-rank { width: 40px; }
  .col-player { text-align: left; min-width: 100px; }
  .col-team { text-align: left; min-width: 100px; }
  .col-editable { min-width: 110px; }
  .col-total { min-width: 70px; }

  .player-name-cell {
    font-weight: 600;
    color: var(--text-primary);
  }

  .team-name-cell {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .weight-input {
    width: 80px;
    margin: 0 auto;
  }

  .weight-static {
    display: inline-block;
    font-size: 13px;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .total-value {
    font-weight: 700;
    color: #e34d59;
    font-size: 15px;
  }

  .hint-icon {
    color: var(--text-tertiary);
    font-size: 12px;
    vertical-align: middle;
    margin-left: 2px;
    cursor: help;
  }
}

// ====== 统计卡片 ======
.stats-section {
  margin-bottom: 16px;
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;

  @media (min-width: 768px) {
    grid-template-columns: repeat(3, 1fr);
  }
}

.stat-card {
  background: var(--card-bg);
  border-radius: 12px;
  padding: 16px;
  display: flex;
  align-items: center;
  gap: 12px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);

  .stat-icon {
    font-size: 28px;
  }

  .stat-info {
    display: flex;
    flex-direction: column;
    gap: 4px;

    .stat-label {
      font-size: 13px;
      color: var(--text-secondary);
    }

    .stat-value {
      font-size: 20px;
      font-weight: 700;
      color: var(--text-primary);
    }
  }
}

// ====== 排行榜 / 权重榜 ======
.ranking-card,
.weight-card {
  margin-bottom: 16px;
  border-radius: 12px;

  :deep(.t-card__header) {
    font-weight: 600;
  }
}

.empty-state {
  padding: 32px 0;
}

.reveal-tools {
  display: grid;
  gap: 8px;
  margin-bottom: 16px;
}

.reveal-tools p {
  margin: 0;
}

.private-preview {
  margin-bottom: 12px;
}

.reveal-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.reveal-team-select {
  width: min(100%, 220px);
}

.weight-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 500px;
  overflow-y: auto;
}

.weight-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--table-hover-bg);
  transition: background 0.2s;

  &:hover {
    background: var(--progress-bg);
  }

  .weight-rank {
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    background: #e5e7eb;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-primary);
    flex-shrink: 0;
  }

  .weight-info {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;

    .player-name {
      font-size: 14px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .team-name {
      font-size: 12px;
      color: var(--text-tertiary);
    }
  }

  .weight-value {
    font-size: 15px;
    font-weight: 700;
    color: #e67e22;
    flex-shrink: 0;
  }
}

.info-icon {
  color: var(--text-tertiary);
  cursor: pointer;
  flex-shrink: 0;
}

</style>
