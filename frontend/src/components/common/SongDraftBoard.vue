<template>
  <div class="draft-board">
    <section class="draft-live" aria-label="轮选进度">
      <ol class="draft-phases" aria-label="当前阶段">
        <li :aria-current="!draft.order ? 'step' : undefined">{{ draft.game ? '代表挑战' : '等待抽签' }}</li>
        <li :aria-current="draft.turn ? 'step' : undefined">队伍轮选</li>
        <li :aria-current="ballot.status === 'settled' ? 'step' : undefined">曲目确认</li>
      </ol>
      <div class="draft-live-main">
        <div>
          <h3>{{ headline }}</h3>
          <p v-if="draft.turn">第 {{ draft.turn.lap }} 轮 · 第 {{ draft.turn.index + 1 }} / {{ draft.totalTurns }} 席</p>
          <p v-else-if="draft.game && !draft.order">{{ gameRules?.rule }} · 每队一次正式机会</p>
          <p v-else-if="!draft.order">所有队伍等概率排位，揭晓后按签位轮流选曲。</p>
        </div>
        <div v-if="ballot.status === 'open' && timed" class="draft-countdown">
          <span>{{ draft.turn ? '本席剩余' : draft.game ? '挑战剩余' : '距计划揭签' }}</span>
          <strong>{{ timeLeft }}</strong>
        </div>
      </div>
      <div v-if="draft.order" class="draft-progress">
        <progress :value="draft.picks.length" :max="draft.totalTurns" aria-label="已分配席位"></progress>
        <span>{{ draft.picks.length }} / {{ draft.totalTurns }} 席已确认</span>
      </div>
    </section>

    <section v-if="draft.order || admin" class="draft-section" :aria-label="draft.order ? '起始选曲顺序' : '队伍准备情况'">
      <header class="draft-section-head">
        <h3>{{ draft.order ? '起始选曲顺序' : '队伍准备情况' }}</h3>
        <span v-if="!draft.order && draft.game">{{ scoresLocked }} / {{ draft.teams.length }} 队已交成绩</span>
        <span v-else-if="draft.order && draft.totalTurns > draft.teams.length">下一轮反向，同一队每次选一席</span>
      </header>
      <ol class="draft-ranks">
        <li v-for="(team, index) in rankedTeams" :key="team.teamId" :class="{ 'rank-active': draft.turn?.teamId === team.teamId, 'rank-own': draft.ownTeamId === team.teamId }">
          <div class="rank-line">
            <span v-if="draft.order" class="rank-number">{{ String(index + 1).padStart(2, '0') }}</span>
            <strong>{{ team.teamName }}</strong>
            <span v-if="draft.ownTeamId === team.teamId" class="team-pill">本队</span>
          </div>
          <span v-if="draft.game" class="rank-value" :class="{ 'rank-scored': team.value != null }">{{ team.value != null ? formatValue(team.value) : team.status }}</span>
          <label v-if="admin && draft.canEditRepresentatives && team.value == null" class="draft-representative">
            <span>出场代表</span>
            <select :value="team.representative?.playerId ?? team.attemptPlayerId ?? ''" :disabled="saving || expired"
              :aria-label="`${team.teamName}出场代表`" @change="changeRepresentative(team, $event)">
              <option value="">队内自行决定</option>
              <option v-for="player in team.members" :key="player.playerId" :value="player.playerId">{{ player.playerName }}</option>
            </select>
          </label>
          <small v-else-if="team.playerName">{{ team.playerName }}</small>
          <small v-if="draft.turn?.teamId === team.teamId" class="live-label">{{ draft.pendingPick ? '已选曲' : '正在选曲' }}</small>
        </li>
      </ol>
      <p v-if="draft.game && !draft.order" class="draft-rule">同成绩抽签排序。截止时，未交成绩的队伍在已交队伍之后抽签。</p>
      <t-button v-if="admin && draft.canReveal && !expired" theme="primary" :loading="saving" @click="reveal">
        {{ manual ? '提前结束挑战并揭榜' : '揭晓签位并开始轮选' }}
      </t-button>
    </section>

    <section v-if="!admin && draft.game && !draft.order && draft.ownTeamId" class="draft-section challenge-entry">
      <h3>本队正式挑战</h3>
      <p v-if="draft.ownRepresentative && draft.ownAttempt?.value == null">本队出场代表为 {{ draft.ownRepresentative.playerName }}。</p>
      <p v-if="draft.ownAttempt?.value != null" class="submission-result">
        <strong>{{ formatValue(draft.ownAttempt.value) }}</strong><span>{{ draft.ownAttempt.playerName }}已为本队提交</span>
      </p>
      <PlayerPerformanceDrawView v-else-if="canPlay && (expanded || draft.resumeAttemptId) && gameAdapter" :stage-game="gameAdapter" />
      <template v-else-if="draft.canStart && !expired">
        <p v-if="!draft.ownRepresentative">队内商量好代表后，由代表开始挑战并提交成绩。</p>
        <t-button theme="primary" @click="expanded = true">打开{{ gameRules?.name }}</t-button>
      </template>
      <p v-else-if="expired">挑战已截止，等待揭榜。</p>
      <p v-else-if="draft.ownAttempt">{{ draft.ownAttempt.playerName }}已开始，等待成绩。</p>
      <p v-else-if="draft.ownRepresentative && draft.ownRepresentative.playerId !== authStore.currentUser?.id">等待本队代表开始挑战。</p>
      <p v-else>剩余时间不足以开始正式挑战。</p>
    </section>

    <section v-if="draft.turn" class="draft-section" aria-label="接下来的选曲轮次">
      <header class="draft-section-head">
        <h3>选曲接力</h3>
        <span v-if="manual">选曲不限时，由管理员推进</span>
        <span v-else>每席 {{ draft.turnMinutes }} 分钟，超时从可用席位中抽取</span>
      </header>
      <ol class="draft-queue">
        <li v-for="turn in [draft.turn, ...draft.nextTurns]" :key="turn.index" :aria-current="turn.index === draft.turn.index ? 'step' : undefined">
          <small>第 {{ turn.index + 1 }} 席</small><strong>{{ turn.teamName }}</strong>
        </li>
      </ol>
      <fieldset v-if="admin && draft.pickAccess" class="draft-pick-access" :disabled="saving">
        <legend>{{ draft.turn.teamName }} · 本席选曲权限</legend>
        <p>{{ draft.pickAccess.captain ? `队长 ${draft.pickAccess.captain.playerName} 默认可选曲。` : '本队暂无队长。' }}</p>
        <template v-if="draft.pickAccess.members.length">
          <p>勾选可授权队员选曲，权限仅本席有效。</p>
          <div class="draft-pickers">
            <label v-for="member in draft.pickAccess.members" :key="member.playerId">
              <input type="checkbox" :checked="member.allowed" @click.prevent="updatePickAccess(member.playerId, !member.allowed)" />
              {{ member.playerName }}
            </label>
          </div>
        </template>
      </fieldset>
      <p v-if="draft.pendingPick" role="status">
        {{ pickLabel(draft.pendingPick.poolId, draft.pendingPick.stageId) }}，等待管理员确认本席。
      </p>
      <t-button v-if="draft.canAdvance" theme="primary" :variant="draft.pendingPick ? 'base' : 'outline'" :loading="saving" @click="advance">
        {{ draft.pendingPick ? lastTurn ? '确认最后一席并结算' : '确认本席并推进' : lastTurn ? '抽取最后一席并结算' : '抽取本席并推进' }}
      </t-button>
    </section>

    <section class="draft-section" aria-label="曲目席位">
      <header class="draft-section-head">
        <h3>曲目席位</h3>
        <span v-if="draft.canPick && !expired" class="live-label">{{ admin ? '可为当前队伍代选一席' : '你可以为本队选一席' }}</span>
        <span v-else-if="!admin && draft.turn && !draft.pendingPick && manual">由当前队伍的队长或获授权队员选曲</span>
        <span v-else-if="draft.turn && draft.ownTeamId && !draft.pendingPick">轮到本队时可选曲</span>
      </header>
      <BallotSongCards v-for="pool in ballot.pools" :key="pool.id" :pool="pool" :heading="poolName(pool)" :attributes="attributes">
        <template #stage-action="{ stage }">
          <div class="draft-seats">
            <div class="seat-meter" role="img" :aria-label="`已占 ${stagePicks(pool.id, stage.id).length} / ${pool.stageCapacity ?? 1} 席`">
              <span>{{ stagePicks(pool.id, stage.id).length }}/{{ pool.stageCapacity ?? 1 }} 席</span>
              <progress :value="stagePicks(pool.id, stage.id).length" :max="pool.stageCapacity ?? 1"></progress>
            </div>
            <div v-if="stagePicks(pool.id, stage.id).length" class="seat-owners">
              <span v-for="pick in stagePicks(pool.id, stage.id)" :key="pick.id" class="team-pill" :class="{ 'seat-own': pick.teamId === draft.ownTeamId }">
                {{ pick.teamName }} <small v-if="pick.automatic || pick.selectedByAdmin">{{ pickSource(pick) }}</small>
              </span>
            </div>
            <t-button v-if="draft.canPick && !expired && draft.available.some(item => item.poolId === pool.id && item.stageId === stage.id)"
              theme="primary" size="small" :disabled="saving" :aria-label="`${admin ? '代选' : '选曲'}《${stage.songName}》`"
              @click="confirmPick(pool.id, stage.id, stage.songName)">{{ admin ? '管理员代选' : '确认选曲' }}</t-button>
          </div>
        </template>
      </BallotSongCards>
    </section>

    <details v-if="admin && draft.picks.length" class="draft-history">
      <summary>查看选曲记录（{{ draft.picks.length }}）</summary>
      <ol>
        <li v-for="pick in draft.picks" :key="pick.id">
          <strong>{{ pick.teamName }}</strong>
          <span>{{ pickLabel(pick.poolId, pick.stageId) }}</span>
          <span>{{ pickSource(pick) }}</span>
        </li>
      </ol>
    </details>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { DialogPlugin } from 'tdesign-vue-next'
import { draftGames, saveDraftScore, startDraftGame } from '../../services/songBallotService'
import type { BallotPool, SongBallot, SongDraft, StageClaim } from '../../services/songBallotService'
import { showLabels } from '../../types/showFormat'
import type { ShowStageGameAdapter } from '../../types/showStageExperience'
import type { Attrs } from '../../utils/songRating'
import { useAuthStore } from '../../stores/authStore'
import BallotSongCards from './BallotSongCards.vue'

const PlayerPerformanceDrawView = defineAsyncComponent(() => import('../../views/player/PlayerPerformanceDrawView.vue'))
const props = defineProps<{
  ballot: SongBallot; draft: SongDraft; roundId: string; now: number; admin?: boolean; saving: boolean; attributes?: Attrs
}>()
const emit = defineEmits<{
  refresh: []; reveal: [sessionId: string]; pick: [sessionId: string, turnIndex: number, poolId: string, stageId: string]
  advance: [sessionId: string, turnIndex: number, expectedPickId: string | null]
  'pick-access': [sessionId: string, turnIndex: number, playerId: string, allowed: boolean]
  representative: [sessionId: string, teamId: string, playerId: string | null, expectedAttemptId: string | null]
}>()
const authStore = useAuthStore()
const expanded = ref(false)
let attemptId: string | undefined
watch(() => props.draft.resumeAttemptId, (current, previous) => {
  if (previous && current !== previous) {
    expanded.value = false
    attemptId = undefined
  }
})
const gameRules = computed(() => props.draft.game && draftGames[props.draft.game])
const manual = computed(() => props.ballot.mode === 'challenge')
const timed = computed(() => !manual.value || !props.draft.order)
const lastTurn = computed(() => props.draft.turn?.index === props.draft.totalTurns - 1)
const secondsLeft = computed(() => Math.max(0, Math.ceil((Date.parse(props.ballot.deadline) - props.now) / 1000)))
const expired = computed(() => timed.value && secondsLeft.value === 0)
const canPlay = computed(() => !expired.value && (props.draft.canStart || !!props.draft.resumeAttemptId))
const timeLeft = computed(() => {
  const seconds = secondsLeft.value
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  return [ ...(hours ? [hours] : []), minutes, seconds % 60 ].map(value => String(value).padStart(2, '0')).join(':')
})
const headline = computed(() => {
  const { turn, ownTeamId } = props.draft
  if (props.ballot.status === 'settled') return '本轮曲目已确认'
  if (props.ballot.status === 'settling') return '正在写入选曲结果'
  if (props.draft.pendingPick) return `${props.draft.pendingPick.teamName}已选曲`
  if (turn) return turn.teamId === ownTeamId ? '轮到本队选曲' : `${turn.teamName}正在选曲`
  return gameRules.value?.name ?? '等候签位揭晓'
})
const scoresLocked = computed(() => props.draft.attempts?.filter(attempt => attempt.value != null).length ?? 0)
const rankedTeams = computed(() => (props.draft.order ?? props.draft.teams.map(team => ({ ...team, value: undefined }))).map(team => {
  const attempt = props.draft.attempts?.find(item => item.teamId === team.teamId)
  return {
    ...team, value: props.draft.order ? team.value : attempt?.value,
    playerName: attempt?.playerName ?? team.representative?.playerName,
    attemptId: attempt?.id,
    attemptPlayerId: attempt?.playerId,
    status: props.draft.order ? '未交成绩 · 抽签' : attempt ? '挑战进行中' : '待出场',
  }
}))

function changeRepresentative(team: (typeof rankedTeams.value)[number], event: Event) {
  const select = event.target as HTMLSelectElement
  const playerId = select.value || null
  select.value = team.representative?.playerId ?? team.attemptPlayerId ?? ''
  const { sessionId } = props.ballot
  if (!sessionId) return
  const submit = () => emit('representative', sessionId, team.teamId, playerId, team.attemptId ?? null)
  if (!team.attemptPlayerId || team.attemptPlayerId === playerId) {
    submit()
    return
  }
  const dialog = DialogPlugin.confirm({
    header: `调整「${team.teamName}」的出场代表？`,
    body: `${team.playerName}正在挑战。确认后将结束这次未提交的挑战，由新的代表重新开始。`,
    theme: 'warning',
    onConfirm: () => { dialog.destroy(); submit() },
    onClose: () => dialog.destroy(),
  })
}

const gameAdapter = computed<ShowStageGameAdapter | undefined>(() => {
  const { game } = props.draft
  const { sessionId } = props.ballot
  const { roundId } = props
  if (!game || !sessionId) return
  return {
    purpose: 'song-draft',
    mode: game,
    load: async () => ({ mode: game, open: canPlay.value, value: null, score: null }),
    start: async () => {
      attemptId = props.draft.resumeAttemptId ?? attemptId ??
        Array.from(window.crypto.getRandomValues(new Uint8Array(18)), byte => byte.toString(16).padStart(2, '0')).join('')
      await startDraftGame(roundId, sessionId, attemptId)
      emit('refresh')
    },
    save: async (value) => {
      if (!attemptId) throw new Error('请先开始本队的正式挑战')
      const { ballot } = await saveDraftScore(roundId, sessionId, attemptId, value)
      emit('refresh')
      return { mode: game, open: false, value: ballot?.draft?.ownAttempt?.value ?? value, score: null }
    },
  }
})

function formatValue(value: number) {
  return `${value.toLocaleString('zh-CN')} ${gameRules.value?.unit ?? ''}`
}
function poolName(pool: BallotPool) {
  return showLabels[pool.kind] + (pool.number ? ` · 分区 ${pool.number}` : '')
}
function stagePicks(poolId: string, stageId: string) {
  return props.draft.picks.filter(pick => pick.poolId === poolId && pick.stageId === stageId)
}
function pickLabel(poolId: string, stageId: string) {
  const pool = props.ballot.pools.find(item => item.id === poolId)
  return pool && `${poolName(pool)} · ${pool.stages.find(stage => stage.id === stageId)?.songName ?? ''}`
}
function pickSource(pick: StageClaim) {
  if (pick.automatic) return pick.selectedByAdmin ? '管理员抽取' : '超时抽取'
  return pick.selectedByAdmin ? '管理员代选' : '队伍确认'
}
function reveal() {
  const { sessionId } = props.ballot
  if (!sessionId) return
  if (!manual.value) {
    emit('reveal', sessionId)
    return
  }
  const missing = props.draft.teams.length - scoresLocked.value
  const dialog = DialogPlugin.confirm({
    header: '提前结束挑战并揭榜？',
    body: missing ? `还有 ${missing} 队未提交成绩，将排在已交成绩的队伍之后抽签。揭榜后开始不限时选曲。` : '按已提交的成绩揭榜，开始不限时选曲。',
    onConfirm: () => { dialog.destroy(); emit('reveal', sessionId) },
    onClose: () => dialog.destroy(),
  })
}
function confirmPick(poolId: string, stageId: string, title: string) {
  const turn = props.draft.turn
  const { sessionId } = props.ballot
  if (!turn || !sessionId) return
  const dialog = DialogPlugin.confirm({
    header: props.admin ? `为「${turn.teamName}」代选《${title}》` : `确认选曲《${title}》`,
    body: manual.value ? '选曲后锁定这一席，由管理员确认并推进。' : '确认后锁定这一席，选曲顺序将交给下一队。',
    onConfirm: () => { dialog.destroy(); emit('pick', sessionId, turn.index, poolId, stageId) },
    onClose: () => dialog.destroy(),
  })
}
function updatePickAccess(playerId: string, allowed: boolean) {
  const { turn } = props.draft
  const { sessionId } = props.ballot
  if (turn && sessionId) emit('pick-access', sessionId, turn.index, playerId, allowed)
}
function advance() {
  const { turn, pendingPick } = props.draft
  const { sessionId } = props.ballot
  if (!turn || !sessionId) return
  if (pendingPick) {
    emit('advance', sessionId, turn.index, pendingPick.id)
    return
  }
  const dialog = DialogPlugin.confirm({
    header: `为「${turn.teamName}」抽取本席？`,
    body: lastTurn.value ? '将从可用曲目中抽取一席，并结算本轮选曲。' : '将从可用曲目中抽取一席，并切换到下一顺位。',
    onConfirm: () => { dialog.destroy(); emit('advance', sessionId, turn.index, null) },
    onClose: () => dialog.destroy(),
  })
}
</script>

<style scoped>
.draft-board { --draft-accent: #6951cd; display: grid; gap: .9rem; }
.draft-live { border-radius: 14px; padding: clamp(1rem, 3vw, 1.65rem); background: linear-gradient(118deg, #1d173e, #392567 68%, #302555); color: #fff; }
.draft-phases, .draft-ranks, .draft-queue { list-style: none; padding: 0; margin: 0; }
.draft-phases { display: flex; flex-wrap: wrap; gap: .4rem; }
.draft-phases li { border-radius: 99px; padding: .2rem .65rem; font-size: .79rem; color: #e6d9fc; background: #ffffff19; }
.draft-phases li[aria-current] { color: #221548; background: #e4d7ff; font-weight: 700; }
.draft-live-main { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: .8rem; margin-top: 1.15rem; }
.draft-live-main h3 { margin: 0; font-size: clamp(1.35rem, 4vw, 2rem); line-height: 1.2; }
.draft-live-main p { color: #e6d9fc; margin: .35rem 0 0; }
.draft-countdown { display: grid; justify-items: end; color: #e6d9fc; }
.draft-countdown strong { color: #fff; font-size: 1.6rem; line-height: 1.1; font-variant-numeric: tabular-nums; }
.draft-progress { display: flex; align-items: center; gap: .75rem; margin-top: 1rem; color: #e6d9fc; font-size: .83rem; }
progress { display: block; width: 100%; height: .55rem; min-width: 1rem; accent-color: var(--draft-accent); }
.draft-progress progress { flex: 1; accent-color: #c3a9ff; }
.draft-section { border: 1px solid var(--line); border-radius: 12px; padding: .85rem; min-width: 0; }
.draft-section h3 { font-size: 1rem; margin: 0; }
.draft-section-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: .3rem .75rem; margin-bottom: .65rem; }
.draft-section-head > span, .draft-rule { color: var(--ink-muted); font-size: .83rem; }
.draft-ranks { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: .45rem; }
.draft-ranks li, .draft-queue li { display: grid; gap: .24rem; align-content: start; padding: .65rem; border: 1px solid var(--line); border-radius: 9px; background: var(--surface); overflow-wrap: anywhere; }
.draft-ranks li.rank-active, .draft-queue li[aria-current] { border-color: #9272ed; box-shadow: inset 0 3px #9272ed; }
.draft-ranks li.rank-own { border-style: dashed; }
.draft-representative { display: grid; gap: .25rem; font-size: .83rem; }
.draft-representative select { min-width: 0; width: 100%; }
.rank-line { display: flex; flex-wrap: wrap; align-items: center; gap: .36rem; }
.rank-number { font-weight: 700; font-variant-numeric: tabular-nums; text-align: center; min-width: 1.8rem; color: #352165; background: #e9dfff; border-radius: 6px; padding: .18rem; }
.rank-value { font-size: .85rem; color: var(--ink-muted); }
.rank-scored { font-size: 1.2rem; font-weight: 700; color: inherit; }
.rank-line strong, .draft-queue strong { line-height: 1.2; }
.live-label { color: var(--td-brand-color) !important; font-weight: 700; }
.draft-section > .t-button { margin-top: .6rem; }
.draft-queue { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 6.5rem), 1fr)); gap: .4rem; }
.draft-queue li small, .draft-ranks li small { color: var(--ink-muted); }
.draft-pick-access { margin: .8rem 0 0; min-inline-size: 0; border: 1px solid var(--line); border-radius: 9px; padding: .65rem; }
.draft-pick-access legend { font-weight: 650; }
.draft-pick-access p { margin: 0 0 .3rem; font-size: .85rem; color: var(--ink-muted); }
.draft-pickers { display: flex; flex-wrap: wrap; gap: .35rem .85rem; }
.draft-pickers label { display: flex; align-items: center; gap: .3rem; overflow-wrap: anywhere; }
.draft-pickers input { accent-color: var(--td-brand-color); }
.submission-result { display: flex; flex-wrap: wrap; gap: .5rem; align-items: baseline; }
.submission-result strong { font-size: 1.35rem; }
.draft-seats { display: grid; gap: .45rem; padding-top: .5rem; margin-top: .55rem; border-top: 1px solid var(--line); }
.draft-seats > .t-button { justify-self: start; }
.seat-meter, .seat-owners { display: flex; align-items: center; gap: .35rem .5rem; }
.seat-meter { font-size: .78rem; color: var(--ink-muted); }
.seat-meter progress { flex: 1; }
.seat-owners { flex-wrap: wrap; }
.team-pill { display: inline-flex; align-items: center; flex-wrap: wrap; gap: .3rem; padding: .16rem .44rem; border-radius: 6px; background: #e9dfff; color: #352165; font-size: .78rem; font-weight: 650; }
.team-pill.seat-own { background: #d3f0e2; color: #145640; }
.draft-history { margin-bottom: .25rem; padding: .65rem .85rem; border: 1px solid var(--line); border-radius: 9px; }
.draft-history summary { cursor: pointer; font-weight: 600; }
.draft-history ol { margin: .5rem 0 0; padding-inline-start: 1.4rem; }
.draft-history li { padding-block: .22rem; }
.draft-history li span { margin-inline-start: .5rem; }
</style>
