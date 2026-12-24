<template>
  <div class="player-concurrent work-view" data-layout="play" data-view="PlayerConcurrentView">
    <header class="view-intro"><div><h1>本轮任务</h1><p>第 {{ currentRound }} 公演 · 并发行动</p></div>
      <t-tag variant="light" theme="primary">{{ completedCount }} / {{ tasks.length }} 已完成</t-tag></header>
    <div class="round-desk">
      <section class="round-panel"><div class="round-panel-head"><h2>可以开始</h2></div>
        <article v-for="task in pending" :key="task.to" class="round-row">
          <div><strong>{{ task.title }}</strong><span class="round-inline-note">{{ task.detail }}</span></div>
          <t-tag theme="primary" variant="light">待完成</t-tag>
          <router-link class="round-inline-link" :to="task.to">进入{{ task.title }}</router-link>
        </article>
        <p v-if="!pending.length">{{ !releaseStatus ? '正在等待本轮行动状态' : completedCount === tasks.length ? '本轮任务已全部完成。' : '目前没有可开始的任务，请等待开放。' }}</p>
      </section>
      <aside class="round-stack">
        <section v-if="waiting.length" class="round-panel"><div class="round-panel-head"><h2>等待开放</h2></div><dl class="round-summary">
          <div v-for="task in waiting" :key="task.to"><dt>{{ task.title }}</dt><dd>{{ releaseStatus ? '未开放' : '状态待更新' }}</dd></div>
        </dl></section>
        <section v-if="completed.length" class="round-panel"><div class="round-panel-head"><h2>已完成</h2></div><dl class="round-summary">
          <div v-for="task in completed" :key="task.to"><dt>{{ task.title }}</dt><dd><router-link class="round-inline-link" :to="task.to">查看</router-link></dd></div>
        </dl></section>
      </aside>
    </div>
    <section v-if="preShowStages.length" class="round-panel">
      <div class="round-panel-head"><h2>我的赛前秀</h2></div>
      <article v-for="stage in preShowStages" :key="stage.id" class="pre-show-task">
        <strong>{{ stage.name || stage.teamName }}</strong>
        <ShowStageGame v-if="stage.gameMode" :round-id="'round-' + currentRound"
          kind="pre_show" :stage-id="stage.id" :mode="stage.gameMode" :open="stage.gameOpen" />
      </article>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useRoute } from 'vue-router'
import { useAuthStore } from '../../stores/authStore'
import { useTeamStore } from '../../stores/teamStore'
import { useSongStore } from '../../stores/songStore'
import ShowStageGame from '../../components/common/ShowStageGame.vue'
import { getPlayerPerformanceStatus, getConcurrentReleaseStatus, getGroupingMode, getTrainingFinishStatus } from '../../services/api'
import { getPlayerShowFormat } from '../../services/showFormatService'
import { getSongBallot } from '../../services/songBallotService'
import type { SongBallot } from '../../services/songBallotService'
import { showLabels } from '../../types/showFormat'
import type { GroupingMode } from '../../services/api'
import type { ConcurrentReleaseStatusResponse } from '../../types/season'
import type { PerformanceGenerationMode } from '../../types/performance'
import type { ScheduledStage } from '../../types/showFormat'
import { playerStagePath } from '../../router/playerStage'
import { RECRUITMENT_OPTIONS } from '../../types/recruitment'

const route = useRoute()
const authStore = useAuthStore()
const teamStore = useTeamStore()
const songStore = useSongStore()

const gamePrefix = computed(() => `/games/${authStore.currentGameId}`)
const currentRound = computed(() => parseInt(route.params.round as string, 10) || 1)
const currentUserId = computed(() => authStore.currentUser?.id || '')
const preShowStages = ref<Array<ScheduledStage & { gameMode: PerformanceGenerationMode }>>([])
const songBallots = ref<SongBallot[]>([])

async function loadPreShow() {
  const round = currentRound.value
  const format = await getPlayerShowFormat('round-' + round).catch(() => undefined)
  if (round !== currentRound.value || format === undefined) return
  const stages = format?.schedule.find(show => show.kind === 'pre_show')?.stages ?? []
  preShowStages.value = stages.flatMap(stage => {
    const gameMode = stage.gameMode
    return gameMode && gameMode !== 'none' ? [{ ...stage, gameMode }] : []
  })
}

const myTeam = computed(() => {
  return teamStore.teams.find(t => t.members?.some(m => m.playerId === currentUserId.value))
})

const hasTeam = computed(() => !!myTeam.value)
const hasSong = computed(() => {
  if (!myTeam.value) return false
  // 按歌分组模式：已入组即已选歌
  if (groupingMode.value === 'song') return true
  return songStore.teamSongs.some(ts => ts.teamId === myTeam.value!.id)
})
const trainingCompleted = ref(false)
const perfValueDrawn = ref(false)
const releaseStatus = ref<ConcurrentReleaseStatusResponse | null>(null)
const isPerformanceReleased = computed(() => !!releaseStatus.value?.performanceReleased)
const groupingMode = ref<GroupingMode>('captain')
const groupingTeamPath = computed(() => playerStagePath(gamePrefix.value, currentRound.value, 'teaming', groupingMode.value))
const recruitmentOption = computed(() => RECRUITMENT_OPTIONS.find(option => option.value === groupingMode.value))
const groupingTitle = computed(() => recruitmentOption.value?.name || ({ song: '按歌分组', captain_choice: '选择意向队长', free: '自由组队', captain_draft: '队长蛇形选人' } as Record<string, string>)[groupingMode.value] || '组队')
const groupingDesc = computed(() => recruitmentOption.value?.desc || ({ song: '选手直接选歌，同歌自动成组', captain_choice: '选择你的意向队长', free: '自行加入队伍，队长可管理成员和锁队', captain_draft: '队长轮流选人' } as Record<string, string>)[groupingMode.value] || '申请入队或管理队伍')
let releaseTimer: number | undefined
let progressTimer: number | undefined

// websocket：并发行动开放/关闭、组队、选歌等实时刷新
useSfRefresh(() => {
  loadReleaseStatus()
  loadGroupingMode()
  refreshProgress()
  void loadPreShow()
}, /\/(?:concurrent|teams|songs|training|performance)\//)

onMounted(() => {
  loadGroupingMode()
  refreshProgress()
  loadReleaseStatus()
  void loadPreShow()
  releaseTimer = window.setInterval(() => { if (!document.hidden) loadReleaseStatus() }, 8000)
  // 轮询刷新发挥值状态：抽取后回到本页能自动更新
  progressTimer = window.setInterval(() => { if (!document.hidden) refreshProgress() }, 8000)
})

onBeforeUnmount(() => {
  if (releaseTimer) window.clearInterval(releaseTimer)
  if (progressTimer) window.clearInterval(progressTimer)
})

const base = computed(() => gamePrefix.value + '/player/round/' + currentRound.value)
const tasks = computed(() => {
  const state = releaseStatus.value
  const groupingDone = hasTeam.value && (!recruitmentOption.value || state?.recruitmentComplete === true)
  const items = [
    { title: groupingTitle.value, detail: groupingDesc.value, to: groupingTeamPath.value, done: groupingDone,
      open: state?.teamReleased || groupingMode.value === 'flip_recruitment' || (groupingMode.value === 'song' && state?.songReleased) },
    { title: '训练', detail: '抽卡提升属性，完成后确认训练', to: base.value + '/training', done: trainingCompleted.value, open: state?.trainingReleased },
    { title: '抽取发挥值', detail: '完成本轮小游戏并保存成绩', to: base.value + '/performance-draw', done: perfValueDrawn.value, open: state?.performanceReleased },
  ]
  if (groupingMode.value !== 'song' && !songBallots.value.some(ballot => ballot.kinds.includes('team_show'))) {
    items.splice(1, 0, { title: '团秀曲目', detail: '查看本队确定的曲目', to: base.value + '/song-selection',
      done: hasSong.value, open: state?.songReleased })
  }
  for (const [index, ballot] of songBallots.value.entries()) {
    const showTitle = ballot.kinds.map(kind => showLabels[kind]).join('、')
    const claimMode = ballot.mode === 'claim'
    const claimComplete = claimMode && ballot.pools.every(pool => (ballot.claims ?? [])
      .filter(claim => claim.poolId === pool.id && claim.teamId === ballot.ownTeamId).length >= pool.quota)
    if (ballot.draft) {
      const { draft } = ballot
      const fillingPreferences = draft.preferenceMinutes && draft.revealed && ballot.status === 'open'
      items.splice(index + 1, 0, {
        title: showTitle + (ballot.mode === 'challenge' ? '挑战排位选歌' : '抽签轮选'),
        detail: ballot.status === 'settled' ? '查看分配曲目' :
          fillingPreferences ? (draft.ownPreference?.choices.length ? '本队已提交意向，查看当前方案' : '为本队提交选歌意向') :
          draft.pendingPick ? `${draft.pendingPick.teamName}已选曲，等待管理员确认` :
          draft.turn ? (draft.canPick ? '轮到本队选曲' : `当前轮到${draft.turn.teamName}`) :
          ballot.mode === 'challenge' ? '完成排位挑战并查看成绩' : '查看签位和队伍选曲顺序',
        to: base.value + '/song-selection',
        done: ballot.status === 'settled',
        open: ballot.status === 'open',
      })
    } else items.splice(index + 1, 0, { title: showTitle + (claimMode ? '队长抢选' : '选歌决策'),
      detail: claimMode ? '队长抢选曲目，队员可查看进度' : ballot.mode === 'bidding' ? '全队共同分配筹码' : '填写个人志愿',
      to: claimMode ? base.value + '/song-selection' : `${groupingTeamPath.value}?tab=decisions`,
      done: ballot.status === 'settled' || claimComplete || ballot.ownBallot.length > 0 || Boolean(ballot.ownPlan && !ballot.ownPlan.revokedAt),
      open: claimMode ? ballot.status === 'open' : ballot.canVote })
  }
  return items
})
const pending = computed(() => tasks.value.filter(task => !task.done && task.open))
const waiting = computed(() => tasks.value.filter(task => !task.done && !task.open))
const completed = computed(() => tasks.value.filter(task => task.done))
const completedCount = computed(() => completed.value.length)
let fetchingProgress = false

async function refreshProgress() {
  if (fetchingProgress) return
  fetchingProgress = true
  const roundId = 'round-' + currentRound.value
  try {
    await Promise.allSettled([teamStore.fetchTeams(roundId), songStore.fetchTeamSongs(roundId), checkPerfValueDrawn(),
      getTrainingFinishStatus(roundId).then(result => { trainingCompleted.value = result.finished }),
      getSongBallot(roundId).then(({ ballots, ballot }) => {
        if (roundId === 'round-' + currentRound.value) songBallots.value = ballots ?? (ballot ? [ballot] : [])
      })])
  } finally { fetchingProgress = false }
}

async function loadReleaseStatus() {
  try {
    releaseStatus.value = await getConcurrentReleaseStatus(`round-${currentRound.value}`)
  } catch {
    releaseStatus.value = null
  }
}

async function loadGroupingMode() {
  try {
    groupingMode.value = await getGroupingMode(`round-${currentRound.value}`)
  } catch (e) {
    groupingMode.value = 'captain'
  }
}

async function checkPerfValueDrawn() {
  try {
    const uid = authStore.currentUser?.id
    if (!uid) return
    const status = await getPlayerPerformanceStatus(`round-${currentRound.value}`)
    const me = status?.players?.find(p => p.playerId === uid)
    perfValueDrawn.value = !!me?.generated
  } catch {
    perfValueDrawn.value = false
  }
}
</script>

