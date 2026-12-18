<template>
  <div class="perf-page work-view" data-layout="results" data-view="PlayerPerformanceView">
    <header class="result-hero memphis-playground">
      <div class="hero-title">
        <p>第 {{ currentRound }} 公演</p>
        <h1>公演结果</h1>
        <span class="hero-status" :class="{ 'is-live': resultStatus.live }" role="status">{{ resultStatus.label }}</span>
        <router-link v-if="inPerformance && audienceReveal?.eliminationPhase" class="result-action"
          :to="{ name: 'PlayerElimination', params: { round: currentRound } }">查看内投和我的舞台结果</router-link>
      </div>
      <MemphisOrnaments class="memphis-stage-art" />
      <dl v-if="myShowStanding?.rank != null || myShowSafety || myAudienceRanking" class="hero-figures">
        <div v-if="myShowStanding?.rank != null">
          <dt>我的队伍</dt>
          <dd>第 {{ myShowStanding.rank }} 名<small>{{ myShowStanding.teamName }}</small></dd>
        </div>
        <div v-if="myAudienceRanking">
          <dt>我的喜爱度</dt>
          <dd>第 {{ myAudienceRanking.rank }} 名<small>{{ myAudienceRanking.votes }} 票</small></dd>
        </div>
        <div v-if="myShowSafety">
          <dt>赛程状态</dt>
          <dd>本轮安全</dd>
        </div>
      </dl>
    </header>

    <RoundSections v-model="resultSection" class="result-navigation" :sections="resultSections" label="公演结果分区" />

    <section v-if="resultSection === 'rules'" class="result-content" aria-label="评分机制">
      <PlayerRatingRulesPanel :round-id="roundId" />
    </section>

    <section v-else-if="resultSection === 'personal'" class="result-content personal-content" aria-label="我的舞台">
      <div v-if="showFormat" class="round-panel appearance-panel">
        <div class="round-panel-head"><h2>我的参演舞台</h2></div>
        <div v-if="myScheduledShows.length" class="appearance-grid">
          <article v-for="show in myScheduledShows" :key="show.kind" class="appearance">
            <h3>{{ show.label }}</h3>
            <div v-for="stage in show.stages" :key="stage.id" class="appearance-stage">
              <strong>{{ show.kind === 'pk_show' ? pkStageName(stage) : stage.name || stage.teamName }}</strong>
              <p v-if="scheduleDetails(show.kind, stage)">{{ scheduleDetails(show.kind, stage) }}</p>
              <ShowStageGame v-if="stage.gameMode && stage.gameMode !== 'none'" :round-id="roundId"
                :kind="show.kind" :stage-id="stage.id" :mode="stage.gameMode" :open="stage.gameOpen" />
            </div>
          </article>
        </div>
        <p v-else class="result-note">本轮暂无你的参演安排。</p>
      </div>
      <div v-else-if="phase >= 2 && showFormatReady" class="personal-metrics">
        <section class="round-panel personal-metric">
          <h2>本轮发挥值</h2>
          <template v-if="hasDrawn">
            <strong class="metric-number">{{ drawValue }}</strong>
            <p v-if="perfBucketInfo">{{ perfBucketInfo.range }} · {{ perfBucketInfo.bonusText }}</p>
          </template>
          <router-link v-else-if="phase === 2" class="result-action"
            :to="{ name: 'PlayerPerformanceDraw', params: { round: currentRound } }">前往抽取发挥值</router-link>
          <p v-else>本轮没有抽取记录。</p>
        </section>
        <section class="round-panel personal-metric">
          <h2>个人评级</h2>
          <template v-if="ratingResult">
            <p class="metric-grade"><strong>{{ ratingResult.rating }}</strong> {{ ratingResult.ratingText }}</p>
            <p v-if="ratingResult.songName">《{{ ratingResult.songName }}》</p>
            <p v-if="ratingResult.difficulty">难度 {{ ratingResult.difficulty }} 面骰 · 掷出 {{ ratingResult.roll ?? '—' }}<template v-if="ratingResult.mainAttr"> · 主属性 {{ ratingResult.mainAttr }}</template></p>
            <p v-if="ratingResult.faces">A {{ ratingResult.faces.a }} / B {{ ratingResult.faces.b }} / C {{ ratingResult.faces.c }} / D {{ ratingResult.faces.d ?? 0 }}</p>
          </template>
          <template v-else-if="canViewLegacy">
            <p v-if="ratingError" role="alert">{{ ratingError }}</p>
            <button type="button" class="result-action" :disabled="rolling" @click="doRollRating">{{ rolling ? '掷骰中…' : '掷骰评定个人评级' }}</button>
          </template>
          <p v-else>抽取发挥值后可在这里查看评级。</p>
        </section>
      </div>
      <div v-else class="result-state"><h2>{{ resultStatus.label }}</h2></div>

      <section v-if="scoreBreakdown && phase >= 3 && !showFormat" class="round-panel score-detail-section">
        <div class="round-panel-head"><h2>结算明细</h2></div>
        <dl class="score-detail-list">
          <div v-if="myPerformance?.stageRating"><dt>结算个人评级</dt><dd>{{ myPerformance.stageRating }} · {{ myPerformance.stageRatingText }}</dd></div>
          <div v-if="myPerformance?.ratingRoll != null"><dt>结算骰点</dt><dd>{{ myPerformance.ratingRoll }}</dd></div>
          <div v-if="myPerformance?.ratingMainAttr"><dt>主属性</dt><dd>{{ attributeLabels[myPerformance.ratingMainAttr] || myPerformance.ratingMainAttr }}</dd></div>
          <div v-if="myPerformance?.ratingDifficulty != null"><dt>难度 / 风险值</dt><dd>{{ myPerformance.ratingDifficulty }} 面骰 / {{ myPerformance.ratingRisk }}</dd></div>
          <div v-if="myPerformance?.ratingFaces"><dt>骰面构成</dt><dd>A {{ myPerformance.ratingFaces.a }} / B {{ myPerformance.ratingFaces.b }} / C {{ myPerformance.ratingFaces.c }} / D {{ myPerformance.ratingFaces.d ?? 0 }}</dd></div>
          <div><dt>团队平均分</dt><dd>{{ scoreBreakdown.teamScore }} 分</dd></div>
          <div v-if="scoreBreakdown.yesRate != null"><dt>评审赞成概率</dt><dd>{{ (scoreBreakdown.yesRate * 100).toFixed(1) }}%</dd></div>
          <div><dt>实际赞成票</dt><dd>{{ scoreBreakdown.finalVotes }} 票</dd></div>
        </dl>
      </section>
    </section>

    <section v-else-if="resultSection === 'films'" class="result-content" aria-label="公演小片">
      <RehearsalFilmPanel :round="currentRound" published-only />
    </section>

    <section v-else-if="resultSection === 'audience' && audienceReveal?.started" class="result-content" aria-label="喜爱度结果">
      <div class="round-panel">
        <div class="round-panel-head"><h2>喜爱度结果</h2></div>
        <AudienceRevealBoard :key="roundId" v-model:dismissed-groups="dismissedAudienceGroups" :state="audienceReveal" dismissible />
      </div>
    </section>

    <section v-else-if="resultSection === 'audience-stage'" class="result-content" aria-label="舞台揭晓">
      <RoundSections v-if="audienceStages.length > 1 && viewedAudienceStage"
        :model-value="viewedAudienceStage.id" :sections="audienceStageSections" label="舞台场次"
        @update:model-value="viewedAudienceStageId = $event" />
      <AudienceStageBoard v-if="viewedAudienceStage" :key="roundId" :round-id="roundId"
        :state="viewedAudienceStage" :theme="audienceReveal?.stageTheme" fit-cast />
    </section>

    <section v-else-if="resultSection === 'seats'" class="result-content" aria-label="大众评审席">
      <AudienceReviewerSeats :key="roundId" :seats="seats" :load-detail="loadSeatDetail" />
    </section>

    <div v-else-if="showFormat" class="result-content">
      <template v-if="resultSection === 'overview'">
        <ShowOverallBoard class="result-standings" :key="roundId" :columns="showFormat.standingsColumns" :standings="showFormat.liveStandings.standings"
          :scored="showFormat.liveStandings.scored" :published="showFormat.published" :safe-teams="showFormat.safeTeams" />
        <ShowSafetySummary v-if="showFormat.safeTeams.length" :teams="showFormat.safeTeams" />
        <ShowPkResults :matches="showFormat.matchupResults ?? []" />
      </template>
      <ShowFormatResults v-else-if="activeShowResults.length" :shows="activeShowResults" :ranked-shows="showFormat.liveStandings.rankedShows"
        :live-standings="showFormat.liveStandings.standings" :standings-columns="showFormat.standingsColumns"
        :round-id="roundId" :safe-teams="showFormat.safeTeams" />
      <section v-else class="result-state">
        <h2>{{ activeSectionLabel }}</h2>
        <p>本环节等待揭晓。</p>
      </section>
    </div>

    <div v-else-if="canViewLegacy && showFormatReady" class="result-content">
      <PlayerTeamVotes :results="performanceStore.teamPerformanceResults" :teams="teamStore.teams" :my-team-id="myTeamId" />

      <PlayerTeamAudienceResults v-if="phase >= 3 || matrixTeams.length" :round-id="roundId" :teams="matrixTeams" />
    </div>

    <section v-else class="result-state" :aria-busy="!showFormatReady || phase < 0">
      <h2>{{ resultStatus.label }}</h2>
      <p v-if="phase === 0 && showFormatReady">当前赛程尚未进入本轮公演。</p>
      <p v-else-if="phase === 1 && showFormatReady">等待管理员开启本轮公演。</p>
      <template v-else-if="phase === 2 && showFormatReady">
        <p>你可以先完成本轮发挥值抽取。</p>
        <router-link class="result-action" :to="{ name: 'PlayerPerformanceDraw', params: { round: currentRound } }">前往抽取发挥值</router-link>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import RoundSections from '../../components/common/RoundSections.vue'
import MemphisOrnaments from '../../components/common/MemphisOrnaments.vue'
import ShowFormatResults from '../../components/common/ShowFormatResults.vue'
import ShowOverallBoard from '../../components/common/ShowOverallBoard.vue'
import { useRevealRefresh } from '../../composables/useRevealRefresh'
import { pkStageName } from '../../utils/pkShow'
import ShowSafetySummary from '../../components/common/ShowSafetySummary.vue'
import ShowPkResults from '../../components/common/ShowPkResults.vue'
import ShowStageGame from '../../components/common/ShowStageGame.vue'
import AudienceRevealBoard from '../../components/common/AudienceRevealBoard.vue'
import AudienceStageBoard from '../../components/common/AudienceStageBoard.vue'
import AudienceReviewerSeats from '../../components/common/AudienceReviewerSeats.vue'
import { getPlayerShowFormat } from '../../services/showFormatService'
import type { PlayerShowFormatState, ScheduledStage, ShowKind } from '../../types/showFormat'
import PlayerRatingRulesPanel from '../../components/player/PlayerRatingRulesPanel.vue'
import PlayerTeamVotes from '../../components/player/PlayerTeamVotes.vue'
import PlayerTeamAudienceResults from '../../components/player/PlayerTeamAudienceResults.vue'
import RehearsalFilmPanel from '../../components/common/RehearsalFilmPanel.vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '../../stores/authStore'
import { useTeamStore } from '../../stores/teamStore'
import { usePerformanceStore } from '../../stores/performanceStore'
import {
  getPlayerPerformanceStatus, getAudienceReveal,
  getPerformanceRoundStatus, getPlayerAudienceSeats,
  getPlayerAudienceSeatDetail, getMyRatingInfo
} from '../../services/api'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useSfRealtimeStore } from '../../stores/sfRealtimeStore'
import { savePlayerStatuses, loadPlayerStatuses } from '../../services/performanceService'
import { rollPerformanceRating } from '../../services/api'
import type { AudienceRevealState, AudienceSeat, PerformanceGenerationMode } from '../../types/performance'

const route = useRoute()
const authStore = useAuthStore()
const teamStore = useTeamStore()
const performanceStore = usePerformanceStore()
const realtime = useSfRealtimeStore()

type ResultSection = 'overview' | 'personal' | 'films' | 'seats' | 'audience' | 'audience-stage' | 'rules' | ShowKind
const resultSection = ref<ResultSection>(route.query.tab === 'audience' ? 'audience' : 'overview')
watch(() => route.query.tab, tab => { if (tab === 'audience') resultSection.value = 'audience' })
const attributeLabels: Record<string, string> = { vocal: '声乐', dance: '舞蹈', charm: '魅力' }
const currentRound = computed(() => Number(route.params.round) || 1)

// 3.3 个人评级掷骰
const ratingResult = ref<any>(null)
const ratingError = ref('')
const rolling = ref(false)
async function doRollRating() {
  if (rolling.value) return
  rolling.value = true
  ratingError.value = ''
  try {
    const res: any = await rollPerformanceRating(`round-${currentRound.value}`)
    ratingResult.value = res
  } catch (e: any) {
    ratingError.value = e?.message || '掷骰失败'
  } finally {
    rolling.value = false
  }
}
const currentUser = computed(() => authStore.currentUser)
const roundId = computed(() => `round-${currentRound.value}`)
const showFormat = ref<PlayerShowFormatState | null>(null)
const resultSections = computed<{ key: ResultSection; label: string }[]>(() => [
  { key: 'overview', label: showFormat.value ? '公演总榜' : '团队结果' },
  ...(showFormat.value?.schedule ?? []).map(show => ({ key: show.kind, label: show.label })),
  { key: 'personal', label: '我的舞台' },
  { key: 'films', label: '公演小片' },
  ...(!showFormat.value && showSeats.value ? [{ key: 'seats' as const, label: '大众评审席' }] : []),
  ...(audienceStages.value.length ? [{ key: 'audience-stage' as const, label: '舞台揭晓' }] : []),
  ...(audienceReveal.value?.rows.length ? [{ key: 'audience' as const, label: '喜爱度结果' }] : []),
  { key: 'rules', label: '评分机制' }
])
const activeSectionLabel = computed(() => resultSections.value.find(section => section.key === resultSection.value)?.label)
const activeShowResults = computed(() => showFormat.value?.shows.filter(show => show.kind === resultSection.value) ?? [])
const myShowSafety = computed(() => showFormat.value?.safeTeams.some(team => team.playerIds.includes(currentUser.value?.id ?? '')))
const showFormatReady = ref(false)
const myScheduledShows = computed(() => showFormat.value?.schedule.filter(show => show.stages.length) ?? [])
const myShowStanding = computed(() => showFormat.value?.liveStandings.standings.find(team => team.teamId === myTeamId.value))

function scheduleDetails(kind: ShowKind, stage: ScheduledStage) {
  const song = stage.songName ? '《' + stage.songName + '》' : ''
  const group = stage.group === '全场' ? '' : stage.group
  return [song && (kind !== 'pk_show' || pkStageName(stage) !== song) ? song : '', group].filter(Boolean).join(' · ')
}
useRevealRefresh(() => {
  const live = showFormat.value?.liveStandings
  return live?.nextRevealInMs == null ? live?.nextRevealAt : Date.now() + live.nextRevealInMs
}, loadShowFormat)

let showFormatRequest = 0
async function loadShowFormat() {
  const id = roundId.value
  const request = ++showFormatRequest
  try {
    const format = await getPlayerShowFormat(id)
    if (id === roundId.value && request === showFormatRequest) {
      const previous = new Set(showFormat.value?.shows.filter(show => !show.matrixOnly).map(show => show.kind))
      const justOpened = format?.shows.filter(show => !show.matrixOnly && !previous.has(show.kind)).slice(-1)[0]
      if (showFormatReady.value && justOpened && resultSection.value === 'overview') resultSection.value = justOpened.kind
      showFormat.value = format
    }
  } catch (error) {
    if ((error as { status?: number }).status !== 404) console.warn('读取本轮赛制失败', error)
  } finally {
    if (id === roundId.value && request === showFormatRequest) showFormatReady.value = true
  }
}

// ===== 轮次状态 =====
interface RoundStatus { started: boolean; settled: boolean; released: boolean; opened: boolean; seasonStage: string | null; generationMode: PerformanceGenerationMode }
const roundStatus = ref<RoundStatus | null>(null)
const inPerformance = computed(() => roundStatus.value?.seasonStage === 'performance')

const phase = computed(() => {
  if (!roundStatus.value) return -1
  const rs = roundStatus.value
  if (rs.released) return 4 // 释放后→显示评审席
  if (rs.settled) return 3
  if (!rs.opened && rs.seasonStage !== 'performance') return 0
  if (!rs.started) return 1
  return 2
})

const resultStatus = computed(() => {
  if (showFormat.value?.published || (!showFormat.value && phase.value >= 4)) return { label: '最终结果已公布', live: false }
  if (showFormat.value?.shows.length) return { label: '结果揭晓中', live: true }
  if (!showFormatReady.value || (phase.value < 0 && !showFormat.value)) return { label: '正在读取公演状态…', live: false }
  if (showFormat.value) return { label: '等待发布各秀结果', live: false }
  if (phase.value === 0) return { label: '公演尚未开始', live: false }
  if (phase.value === 1) return { label: '公演尚未开启', live: false }
  if (phase.value === 2) return { label: hasDrawn.value ? '等待公演结算' : '发挥值待抽取', live: false }
  return { label: '结算完成 · 等待揭晓', live: false }
})
const canViewLegacy = computed(() => phase.value >= 3 || (phase.value === 2 && hasDrawn.value))

// 释放后显示大众评审席
const showSeats = computed(() => phase.value >= 4 && seatsLoaded.value)

// ===== 抽取状态 =====
const hasDrawn = ref(false)
const drawValue = ref(0)
const perfBucket = ref<number | null>(null)
const perfBonus = ref<number | null>(null)

const PERF_BUCKETS: Record<number, string> = {
  1: '排名前 20%',
  2: '排名 20%–40%',
  3: '排名 40%–60%',
  4: '排名 60%–80%',
  5: '排名后 20%'
}
const perfBucketInfo = computed(() => {
  if (perfBucket.value == null) return null
  const range = PERF_BUCKETS[perfBucket.value]
  if (!range) return null
  const bonus = perfBonus.value ?? 0
  const pct = Math.round(Math.abs(bonus) * 100)
  let bonusText = '本次公演魅力不变'
  if (bonus > 0) bonusText = `本次公演魅力 +${pct}%`
  else if (bonus < 0) bonusText = `本次公演魅力 -${pct}%`
  return { range, bonusText }
})

// ===== 队伍结果 =====
const myTeamId = computed(() => {
  const user = currentUser.value
  if (!user) return ''
  return teamStore.teams.find(team => team.captainId === user.id || team.memberIds?.includes(user.id)
    || team.members?.some(member => member.playerId === user.id))?.id
    ?? teamStore.teams.find(team => team.id === user.teamId)?.id ?? ''
})
const teamResult = computed(() => performanceStore.teamPerformanceResults.find(team => team.teamId === myTeamId.value))

// 当前选手的个人演出数据
const myPerformance = computed(() => {
  if (!teamResult.value) return null
  const perf = teamResult.value.playerPerformances?.find(player => player.playerId === currentUser.value?.id)
  return perf || null
})

// 详细得分拆解（使用后端返回的真实数据）
const scoreBreakdown = computed(() => {
  const team = teamResult.value
  if (!team || !myPerformance.value || !roundStatus.value?.released) return null
  return {
    teamScore: team.teamScore ?? 0,
    finalVotes: team.finalVotes ?? 0,
    yesRate: team.audienceYesRate ?? null
  }
})

// ===== 评审席 =====
const seats = ref<AudienceSeat[]>([])
const seatsLoaded = ref(false)
async function fetchSeats() {
  try {
    const res = await getPlayerAudienceSeats(roundId.value)
    seats.value = res.seats || []
    seatsLoaded.value = true
  } catch {
    seatsLoaded.value = false
  }
}

function loadSeatDetail(seatNumber: number) {
  return getPlayerAudienceSeatDetail(roundId.value, seatNumber)
}

const audienceReveal = ref<AudienceRevealState | null>(null)
const viewedAudienceStageId = ref<string | null>(null)
const audienceStages = computed(() => audienceReveal.value?.eliminationPhase && !inPerformance.value
  ? [] : audienceReveal.value?.stages ?? [])
const audienceStageSections = computed(() => audienceStages.value.map(stage => ({ key: stage.id, label: stage.title })))
const viewedAudienceStage = computed(() => audienceStages.value.find(stage => stage.id === viewedAudienceStageId.value) ??
  audienceStages.value[audienceStages.value.length - 1])
const dismissedAudienceGroups = ref<string[]>([])
const myAudienceRanking = computed(() => {
  const state = audienceReveal.value
  return state?.released ? state.rows.find(row => row.rank === state.myRank) : undefined
})

// ===== 团队排名展开 =====
let revealedTimer: number | undefined
const matrixTeams = ref<Array<{ teamId: string; teamName: string }>>([])
let matrixTeamsRequest = 0

// 评审矩阵在展开对应队伍时加载。
async function loadRevealedTeamsData() {
  const id = roundId.value
  const request = ++matrixTeamsRequest
  try {
    const { getRevealedTeams } = await import('../../services/api')
    const result = await getRevealedTeams(id)
    if (id === roundId.value && request === matrixTeamsRequest) matrixTeams.value = result.matrixTeams
  } catch { /* 保留已读取的队伍 */ }
}

let audienceRequest = 0
async function fetchAudienceReveal() {
  const round = roundId.value
  const request = ++audienceRequest
  try {
    const state = await getAudienceReveal(round)
    if (audienceRequest === request && roundId.value === round) {
      const latestStage = state.stage
      const isNewStage = latestStage?.id !== audienceReveal.value?.stage?.id
      const openAudience = route.query.tab === 'audience' && !audienceReveal.value?.rows.length && state.rows.length
      audienceReveal.value = state
      if (openAudience) resultSection.value = 'audience'
      if (!audienceStages.value.length && resultSection.value === 'audience-stage') resultSection.value = 'overview'
      if (audienceStages.value.length && latestStage && isNewStage && latestStage.revealedCount < latestStage.players.length) {
        viewedAudienceStageId.value = latestStage.id
        resultSection.value = 'audience-stage'
      }
    }
  } catch { /* ignore */ }
}

watch(roundId, () => {
  audienceReveal.value = null
  viewedAudienceStageId.value = null
  dismissedAudienceGroups.value = []
  void fetchAudienceReveal()
})

// ===== 抽取发挥值已迁移至独立页面（performance-draw），此处仅展示结果 =====

async function loadRoundStatus() {
  try {
    roundStatus.value = await getPerformanceRoundStatus(roundId.value)
  } catch {
    roundStatus.value = { started: false, settled: false, released: false, opened: false, seasonStage: null, generationMode: 'random' }
  }
}

async function loadMyRating() {
  try {
    const info = await getMyRatingInfo(roundId.value)
    if (info?.rating) {
      const RT: Record<string, string> = { S: '超级完美', A: '完美', B: '正常', C: '翻车', D: '超级翻车' }
      ratingResult.value = {
        rating: info.rating,
        ratingText: RT[info.rating] || info.rating,
        roll: info.roll ?? null,
        difficulty: info.faces?.difficulty ?? info.song?.difficulty ?? 0,
        faces: info.faces?.faces || { a: 0, b: 0, c: 0, d: 0 },
        mainAttr: info.faces?.mainAttr || info.song?.mainAttribute || '',
        songName: info.song?.name || ''
      }
    }
  } catch { /* ignore */ }
}

watch(resultSections, sections => {
  if (!sections.some(section => section.key === resultSection.value)) resultSection.value = 'overview'
})

useSfRefresh(fetchAudienceReveal, /\/audience-vote\/(?:reveal|reveal-portrait)(?:\/|\?|$)/)
useSfRefresh(loadShowFormat, /\/performance\/show-format(?:\/|\?|$)/, 0)

useSfRefresh(async () => {
  const wasReleased = roundStatus.value?.released
  await Promise.all([
    loadRoundStatus(),
    fetchAudienceReveal(),
    loadMyRating(),
    loadRevealedTeamsData(),
    performanceStore.fetchPlayerPerformanceResults(roundId.value)
  ])
  if (roundStatus.value?.released && !wasReleased) {
    await fetchSeats()
  }
}, /\/(?:performance(?!\/show-format(?:\/|\?|$))|season|audience-vote(?!\/(?:reveal|reveal-portrait)(?:\/|\?|$)))(?:\/|$)/)

onMounted(async () => {
  const uid = currentUser.value?.id
  if (!uid) return
  const formatPromise = loadShowFormat()
  void fetchAudienceReveal()

  // 1. 获取轮次状态
  try {
    const status = await getPerformanceRoundStatus(roundId.value)
    roundStatus.value = status
  } catch {
    roundStatus.value = { started: false, settled: false, released: false, opened: false, seasonStage: null, generationMode: 'random' }
  }

  // 2. 恢复 localStorage 发挥值
  try {
    const saved = loadPlayerStatuses(roundId.value).find((p: any) => p.playerId === uid)
    if (saved?.generated && saved?.performanceValue !== null) {
      hasDrawn.value = true
      drawValue.value = saved.performanceValue
    }
  } catch { /* ignore */ }

  // 3. 从后端检查发挥值
  try {
    const status = await getPlayerPerformanceStatus(roundId.value)
    if (roundStatus.value && roundStatus.value.started !== status.started) {
      roundStatus.value.started = status.started
    }
    const myStatus = (status.players || []).find((p: any) => p.playerId === uid || (p as any).player_id === uid)
    if (myStatus?.generated && myStatus?.performanceValue !== null) {
      hasDrawn.value = true
      drawValue.value = myStatus.performanceValue
      perfBucket.value = myStatus.perfBucket ?? null
      perfBonus.value = myStatus.perfBonus ?? null
    } else {
      // ★ 后端显示未生成 → 覆盖 localStorage 的旧数据 ★
      hasDrawn.value = false
      drawValue.value = 0
      perfBucket.value = null
      perfBonus.value = null
      // 清理 localStorage 中该选手的旧数据
      const statuses = loadPlayerStatuses(roundId.value)
      const filtered = statuses.filter((s: any) => s.playerId !== uid)
      savePlayerStatuses(roundId.value, filtered)
    }
    // 3.3 恢复已投掷的个人评级（选手只能投一次）
    if (myStatus?.rating && !ratingResult.value) {
      const RT: Record<string, string> = { S: '超级完美', A: '完美', B: '正常', C: '翻车', D: '超级翻车' }
      ratingResult.value = {
        rating: myStatus.rating,
        ratingText: RT[myStatus.rating] || myStatus.rating,
        roll: myStatus.ratingRoll,
        difficulty: myStatus.ratingFaces?.difficulty || 0,
        faces: myStatus.ratingFaces || { a: 0, b: 0, c: 0 },
        mainAttr: myStatus.ratingMainAttr,
        songName: '',
        alreadyRolled: true
      }
    }
  } catch { /* ignore */ }

  // 4. 加载队伍和结果数据
  await Promise.all([
    teamStore.fetchTeams(roundId.value),
    performanceStore.fetchPlayerPerformanceResults(String(currentRound.value))
  ])

  // 5. 根据当前阶段预加载数据
  const rs = roundStatus.value
  if (rs?.released) {
    await fetchSeats()
  }

  // 读取向选手开放的队伍评审矩阵。
  await loadRevealedTeamsData()
  // 3.3 加载本人公演骰子信息（歌曲/难度/各点数评级，补全展示）
  await loadMyRating()
  // 轮询刷新：管理员揭晓新队伍后选手端自动更新
  await formatPromise
  revealedTimer = window.setInterval(() => {
    if (document.hidden) return
    void loadShowFormat()
    void fetchAudienceReveal()
    if (!showFormat.value) {
      void loadRevealedTeamsData()
      if (!realtime.connected && canViewLegacy.value && !performanceStore.loading) {
        void performanceStore.fetchPlayerPerformanceResults(roundId.value)
      }
    }
  }, 8000)
})

onBeforeUnmount(() => {
  if (revealedTimer) window.clearInterval(revealedTimer)
})
</script>

<style scoped>
.perf-page {
  --result-gap: clamp(14px, 2.2vw, 25px);
  display: grid;
  align-content: start;
  gap: var(--result-gap);
  min-width: 0;
  color: var(--ink);
}

.result-hero {
  isolation: isolate;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(86px, .42fr) minmax(0, .9fr);
  align-items: center;
  gap: 24px;
  min-height: clamp(190px, 24vw, 300px);
  padding: clamp(23px, 4vw, 48px);
  border: var(--memphis-border);
  box-shadow: var(--memphis-shadow);
  color: #000;
  background: var(--color-bubblegum);
}
.hero-title > p { display: inline-block; margin: 0 0 12px; padding: 3px 8px; border: var(--memphis-border); background: var(--color-honey); font-size: 14px; letter-spacing: .06em; }
.hero-title h1 { margin: 0 0 14px; color: #000; font-size: clamp(32px, 5vw, 60px); line-height: 1; font-weight: 900; letter-spacing: -.02em; }
.hero-status { display: inline-flex; align-items: center; gap: .42rem; color: #000; font-size: 14px; }
.hero-status::before { content: ''; width: 10px; aspect-ratio: 1; border: 2px solid #000; border-radius: 50%; background: var(--color-honey); }
.hero-status.is-live::before { background: var(--color-mint); }
.hero-figures { display: flex; flex-wrap: wrap; gap: 12px; margin: 0; }
.hero-figures > div { min-width: 88px; padding: 8px 12px; border: var(--memphis-border); box-shadow: 4px 4px 0 #000; background: var(--color-electric-blue); }
.hero-figures dt, .hero-figures small { color: #000; font-size: .82rem; }
.hero-figures dd { margin: 4px 0 0; font-size: clamp(18px, 2.25vw, 24px); font-weight: 900; font-variant-numeric: tabular-nums; }
.hero-figures dd small { display: block; }

.result-navigation.round-nav {
  flex-wrap: wrap;
  gap: 2px 12px;
  padding: 0 .45rem;
  margin: 0;
  border: 0;
  border-bottom: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
}
.result-navigation :deep(button) {
  padding: .68rem .7rem;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--ink-muted);
}
.result-navigation :deep(button[aria-pressed='true']) { color: var(--accent); background: transparent; border-bottom-color: var(--accent); }
.result-navigation :deep(button:focus-visible) { outline: 2px solid var(--accent); outline-offset: -2px; }
.result-content { display: grid; align-content: start; gap: var(--result-gap); min-width: 0; }
.result-content > * { min-width: 0; }
.result-content :deep(.rehearsal-film) { margin: 0; }
.result-content :deep(.show-reveal) { padding: clamp(14px, 2.5vw, 28px); }
.result-note { margin: .4rem 0 0; color: var(--ink-muted); }
.result-state {
  padding: clamp(24px, 5vw, 56px) clamp(18px, 4vw, 40px);
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
}
.result-state h2 { margin: 0; font-size: clamp(1.2rem, 2vw, 1.65rem); }
.result-state p { margin: .5rem 0 0; color: var(--ink-muted); }
.result-action {
  display: inline-flex;
  width: fit-content;
  max-width: 100%;
  margin-top: .8rem;
  padding: .5rem .85rem;
  border: 1px solid transparent;
  border-radius: 7px;
  background: var(--accent-soft);
  color: var(--accent);
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}
.result-action:disabled { opacity: .7; cursor: wait; }

.appearance-grid, .personal-metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 225px), 1fr));
  gap: 12px;
}
.appearance { padding: 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-muted); }
.appearance h3 { margin: 0 0 .55rem; font-size: .85rem; font-weight: 700; color: var(--accent); }
.appearance-stage + .appearance-stage { margin-top: .7rem; padding-top: .7rem; border-top: 1px solid var(--line); }
.appearance-stage p { margin: .25rem 0; font-size: .88rem; }
.metric-number, .metric-grade strong { color: var(--accent); font-size: clamp(1.7rem, 3.8vw, 2.5rem); font-variant-numeric: tabular-nums; }
.metric-grade { margin: .15rem 0; }
.personal-metric p { margin-block: .4rem 0; }
.score-detail-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr)); gap: .6rem; margin: 0; }
.score-detail-list > div { padding: .65rem .75rem; background: var(--surface-muted); border-radius: 7px; }
.score-detail-list dt { color: var(--ink-muted); font-size: .85rem; }
.score-detail-list dd { margin: .22rem 0 0; font-weight: 700; }

@media (max-width: 650px) {
  .result-hero { grid-template-columns: minmax(0, 1fr) minmax(86px, .44fr); gap: 16px; }
  .hero-figures { grid-column: 1 / -1; gap: 8px; }
  .hero-figures > div { flex: 1 1 auto; min-width: 88px; }
  .result-navigation.round-nav { gap: 2px 5px; padding: 0; }
  .result-navigation :deep(button) { padding-inline: .5rem; font-size: .82rem; }
}
</style>
