<template>
  <div class="draft-board">
    <section class="draft-live" aria-label="轮选进度">
      <ol class="draft-phases" aria-label="当前阶段">
        <li :aria-current="!draft.revealed ? 'step' : undefined">{{ manual ? (allPlayers ? '全员挑战' : '代表挑战') : '等待抽签' }}</li>
        <li :aria-current="draft.turn || (preferencePhase && ballot.status === 'open') ? 'step' : undefined">{{ draft.preferenceMinutes ? '填报意向' : '队伍轮选' }}</li>
        <li :aria-current="ballot.status === 'settled' ? 'step' : undefined">曲目确认</li>
      </ol>
      <div class="draft-live-main">
        <div>
          <h3>{{ headline }}</h3>
          <p v-if="draft.turn">{{ currentPool ? poolName(currentPool) + ' · ' : '' }}第 {{ draft.turn.lap }} 轮 · 第 {{ draft.turn.index + 1 }} / {{ draft.totalTurns }} 席</p>
          <p v-else-if="manual && !draft.revealed">{{ gameRules?.rule }}。{{ timedGame ? '用时越短，排位越前。' : '' }}{{ allPlayers ? '每人每场一次正式机会' : '每队每场一次正式机会' }}</p>
          <p v-else-if="!draft.revealed">所有队伍等概率排位，揭晓后按签位轮流选曲。</p>
        </div>
        <div v-if="ballot.status === 'open' && timed && !ballot.closedEarlyAt" class="draft-countdown">
          <span>{{ preferencePhase ? '填报剩余' : draft.turn ? '本席剩余' : manual ? '挑战剩余' : '距计划揭签' }}</span>
          <strong>{{ timeLeft }}</strong>
        </div>
      </div>
      <div v-if="draft.revealed" class="draft-progress">
        <progress :value="draft.picks.length" :max="draft.totalTurns" aria-label="已分配席位"></progress>
        <span>{{ draft.picks.length }} / {{ draft.totalTurns }} 席已确认</span>
      </div>
    </section>

    <label v-if="draft.challenges" class="draft-challenge-select">
      <span>{{ draft.revealed ? '查看榜单' : '选择排位挑战' }}</span>
      <select :value="challenge.kind" @change="selectedChallenge = ($event.target as HTMLSelectElement).value as BallotKind">
        <option v-for="item in draft.challenges" :key="item.kind" :value="item.kind">
          {{ showLabels[item.kind] }}{{ item.game ? ' · ' + draftGames[item.game].name : '' }}{{ !draft.revealed && item.ownAttempt?.value != null ? '（已交成绩）' : '' }}
        </option>
      </select>
    </label>

    <section v-if="draft.revealed || admin" class="draft-section">
      <header class="draft-section-head">
        <h3>{{ admin && manual ? (draft.revealed ? '队伍排位与意向' : '队伍挑战与意向') : draft.revealed ? '起始选曲顺序' : '队伍准备情况' }}</h3>
        <span v-if="!draft.revealed && manual">{{ scoresLocked }} / {{ challenge.teams.length }} 队已交成绩</span>
        <span v-else-if="draft.revealed && draft.totalTurns > challenge.teams.length">
          {{ (challenge.kind ?? draft.turn?.kind) === 'pk_show' ? '每轮按榜单顺序，每队选一首' : '每队每次选一席' }}
        </span>
        <span v-if="admin && draft.preferenceProgress">{{ submittedTeamCount }} / {{ draft.preferenceProgress.length }} 队已交意向</span>
      </header>
      <ol class="draft-ranks" :class="{ 'draft-ranks-admin': admin && manual }">
        <li v-for="(team, index) in rankedTeams" :key="team.teamId" :class="{ 'rank-active': showingCurrentOrder && draft.turn?.teamId === team.teamId, 'rank-own': draft.ownTeamId === team.teamId }">
          <div class="rank-line">
            <span v-if="draft.revealed" class="rank-number">{{ String(index + 1).padStart(2, '0') }}</span>
            <strong>{{ team.teamName }}</strong>
            <span v-if="draft.ownTeamId === team.teamId" class="team-pill">本队</span>
          </div>
          <div v-if="manual" class="rank-line">
            <small v-if="admin && team.value != null">{{ draft.revealed ? '最终成绩' : '当前成绩' }}</small>
            <span class="rank-value" :class="{ 'rank-scored': team.value != null }">{{ team.value != null ? formatValue(team.value) : team.status }}</span>
          </div>
          <label v-if="admin && challenge.canEditRepresentatives && team.value == null" class="draft-representative">
            <span>出场代表</span>
            <select :value="team.representative?.playerId ?? team.attemptPlayerId ?? ''" :disabled="saving || expired"
              :aria-label="`${team.teamName}出场代表`" @change="changeRepresentative(team, $event)">
              <option value="">队内自行决定</option>
              <option v-for="player in team.members" :key="player.playerId" :value="player.playerId">{{ player.playerName }}</option>
            </select>
          </label>
          <small v-else-if="admin && allPlayers">{{ team.completed }} / {{ team.total }} 人已交成绩</small>
          <small v-else-if="team.playerName">{{ team.playerName }}</small>
          <small v-if="team.preference">{{ team.preference.locked ? '意向已锁定' : team.preference.submitted ? '意向已提交' : '意向未提交' }}</small>
          <details v-if="admin && ((allPlayers && team.members?.length) || team.preference?.submitted)" class="draft-team-details">
            <summary>{{ allPlayers ? (team.preference?.submitted ? '查看队员成绩与意向' : '查看队员成绩') : '查看已提交意向' }}</summary>
            <ul v-if="allPlayers" class="draft-member-results" aria-label="队员成绩">
              <li v-for="player in team.members" :key="player.playerId">
                <span>{{ player.playerName }}</span>
                <small>{{ memberResult(player) }}</small>
              </li>
            </ul>
            <div v-for="pool in team.preference?.pools" :key="pool.id" class="draft-team-choices">
              <strong>{{ pool.name }}</strong>
              <ol aria-label="意向顺序">
                <li v-for="stage in pool.stages" :key="stage.id">{{ stage.label }}</li>
              </ol>
            </div>
          </details>
          <small v-if="showingCurrentOrder && draft.turn?.teamId === team.teamId" class="live-label">{{ draft.pendingPick ? '已选曲' : '正在选曲' }}</small>
        </li>
      </ol>
      <p v-if="manual && !draft.revealed" class="draft-rule">同成绩抽签排序。截止时，未交成绩的队伍在已交队伍之后抽签。</p>
      <t-button v-if="admin && draft.canReveal && !expired" theme="primary" :loading="saving" @click="reveal">
        {{ manual ? '提前结束挑战并揭榜' : '揭晓签位并开始轮选' }}
      </t-button>
      <t-button v-if="admin && preferencePhase && ballot.status === 'open' && !expired"
        theme="primary" :loading="saving" @click="stopPreferences">停止填报并分配</t-button>
    </section>

    <section v-if="!admin && manual && !draft.revealed && draft.ownTeamId" class="draft-section challenge-entry">
      <h3>{{ allPlayers ? '个人正式挑战' : '本队正式挑战' }}</h3>
      <template v-if="challenge.ownProgress">
        <div class="draft-section-head">
          <h4>本队挑战进度</h4>
          <span>{{ challenge.ownProgress.members.filter(player => player.value != null).length }} / {{ challenge.ownProgress.members.length }} 人已交成绩</span>
        </div>
        <ul class="draft-queue">
          <li v-for="player in challenge.ownProgress.members" :key="player.playerId">
            <strong>{{ player.playerName }}</strong>
            <small>{{ memberResult(player) }}</small>
          </li>
        </ul>
        <p class="draft-rule">队伍成绩 =（已提交成绩的平均值 + 本队最佳成绩）÷ 2。数值越高越好的游戏取最高值，数值越低越好的游戏取最低值。<template v-if="challenge.ownProgress.value != null"> 当前队伍成绩 {{ formatValue(challenge.ownProgress.value) }}。</template></p>
      </template>
      <p v-if="challenge.ownRepresentative && challenge.ownAttempt?.value == null">本队出场代表为 {{ challenge.ownRepresentative.playerName }}。</p>
      <p v-if="challenge.ownAttempt?.value != null" class="submission-result">
        <strong>{{ formatValue(challenge.ownAttempt.value) }}</strong><span>{{ allPlayers ? '你的成绩已提交' : challenge.ownAttempt.playerName + '已为本队提交' }}</span>
      </p>
      <SongDraftTimedGame v-else-if="canPlay && (expanded || challenge.resumeAttemptId) && timedGame && ballot.sessionId"
        :key="challenge.kind" :game="timedGame" :round-id="roundId" :session-id="ballot.sessionId"
        :kind="challenge.kind" :resume="challenge.timedAttempt" @refresh="emit('refresh')" />
      <PlayerPerformanceDrawView v-else-if="canPlay && (expanded || challenge.resumeAttemptId) && gameAdapter" :key="challenge.kind" :stage-game="gameAdapter" />
      <template v-else-if="challenge.canStart && !expired">
        <p v-if="!allPlayers && !challenge.ownRepresentative">队内商量好代表后，由代表开始挑战并提交成绩。</p>
        <t-button theme="primary" @click="expanded = true">打开{{ gameRules?.name }}</t-button>
      </template>
      <p v-else-if="expired">挑战已截止，等待揭榜。</p>
      <p v-else-if="challenge.ownAttempt">{{ challenge.ownAttempt.playerName }}已开始，等待成绩。</p>
      <p v-else-if="challenge.ownRepresentative && challenge.ownRepresentative.playerId !== authStore.currentUser?.id">等待本队代表开始挑战。</p>
      <p v-else>剩余时间不足以开始正式挑战。</p>
    </section>

    <section v-if="draft.preferenceMinutes && ballot.status === 'open' && !admin && draft.ownTeamId" class="draft-section">
      <header class="draft-section-head">
        <h3>本队选歌意向</h3>
        <span>{{ expired ? (draft.revealed ? '已截止，等待分配' : '等待揭榜') : preferenceStatus }}</span>
      </header>
      <p class="draft-rule">截止后，系统按选曲顺序优先分配各队仍有空位的最高意向。可用意向用完后，从剩余席位补分。</p>
      <p v-if="!draft.preferenceEligible" class="draft-rule">本队有选手提交挑战成绩后，即可填报选歌意向。</p>
      <template v-else>
        <p v-if="draft.ownPreference?.locked" class="draft-rule">意向已锁定，只有队长可以修改。</p>
        <p v-else class="draft-rule">队员可以修改本队意向，队长可在提交后锁定。</p>
        <div v-if="preferenceConflict" class="draft-preference-actions" role="status">
          <span>本队意向已有更新。</span>
          <t-button size="small" variant="outline" :disabled="saving" @click="syncPreferences">载入最新版</t-button>
        </div>
        <form @submit.prevent="submitPreference">
          <fieldset v-for="pool in ballot.pools" :key="pool.id" class="draft-preference-pool" :disabled="!canEditPreference">
            <legend>{{ poolName(pool) }} · 每队 {{ pool.quota }} 席</legend>
            <label v-for="index in Math.min(pool.limit, pool.stages.length, (preferenceChoices[pool.id]?.length ?? 0) + Number(!!draft.canEditPreference && !expired))"
              :key="index" class="draft-preference-choice">
              <span>第 {{ index }} 意向</span>
              <select :value="preferenceChoices[pool.id]?.[index - 1] ?? ''" @change="setPreference(pool.id, index - 1, $event)">
                <option value="">请选择曲目</option>
                <option v-for="stage in pool.stages" :key="stage.id" :value="stage.id"
                  :disabled="preferenceChoices[pool.id]?.some((id, rank) => id === stage.id && rank !== index - 1)">
                  {{ stageLabel(stage) }}
                </option>
              </select>
            </label>
          </fieldset>
          <div class="draft-preference-actions">
            <t-button v-if="draft.canEditPreference" type="submit" theme="primary" :disabled="!canEditPreference || !preferenceDirty" :loading="saving">
              提交意向
            </t-button>
            <t-button v-if="draft.canLockPreference && draft.ownPreference?.choices.length" type="button" variant="outline"
              :disabled="expired || saving || preferenceDirty || preferenceConflict" @click="togglePreferenceLock">
              {{ draft.ownPreference.locked ? '解锁意向' : '锁定意向' }}
            </t-button>
          </div>
        </form>
      </template>
    </section>

    <section v-if="draft.turn" class="draft-section" aria-label="接下来的选曲轮次">
      <header class="draft-section-head">
        <h3>选曲接力</h3>
        <span v-if="manual">选曲不限时，由管理员推进</span>
        <span v-else>每席 {{ draft.turnMinutes }} 分钟，超时从可用席位中抽取</span>
      </header>
      <ol class="draft-queue">
        <li v-for="turn in [draft.turn, ...draft.nextTurns]" :key="turn.index" :aria-current="turn.index === draft.turn.index ? 'step' : undefined">
          <small>{{ turn.kind ? showLabels[turn.kind] + ' · ' : '' }}第 {{ turn.index + 1 }} 席</small><strong>{{ turn.teamName }}</strong>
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
                {{ pick.teamName }} <small v-if="(pick.selectedByAdmin ? admin : pick.automatic) || pick.rank">{{ pickSource(pick) }}</small>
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
import { createDraftAttemptId, draftGames, formatDraftValue, isTimedDraftGame, saveDraftScore, startDraftGame } from '../../services/songBallotService'
import type { BallotChoice, BallotKind, BallotPool, BallotStage, SongBallot, SongDraft, StageClaim } from '../../services/songBallotService'
import { showLabels } from '../../types/showFormat'
import type { ShowStageGameAdapter } from '../../types/showStageExperience'
import type { Attrs } from '../../utils/songRating'
import { useAuthStore } from '../../stores/authStore'
import BallotSongCards from './BallotSongCards.vue'
import SongDraftTimedGame from './SongDraftTimedGame.vue'

const PlayerPerformanceDrawView = defineAsyncComponent(() => import('../../views/player/PlayerPerformanceDrawView.vue'))
const props = defineProps<{
  ballot: SongBallot; draft: SongDraft; roundId: string; now: number; admin?: boolean; saving: boolean; attributes?: Attrs
}>()
const emit = defineEmits<{
  refresh: []; reveal: [sessionId: string]; pick: [sessionId: string, turnIndex: number, poolId: string, stageId: string]
  advance: [sessionId: string, turnIndex: number, expectedPickId: string | null]
  'pick-access': [sessionId: string, turnIndex: number, playerId: string, allowed: boolean]
  representative: [sessionId: string, teamId: string, playerId: string | null, expectedAttemptId: string | null, kind?: BallotKind]
  preference: [sessionId: string, revision: number, change: { choices: BallotChoice[] } | { locked: boolean }]
  'stop-preferences': [sessionId: string]
}>()
const authStore = useAuthStore()
const expanded = ref(false)
const selectedChallenge = ref<BallotKind>()
const attemptIds = new Map<BallotKind | undefined, string>()
const challenge = computed(() => {
  const { draft } = props
  if (!draft.challenges) return draft
  return draft.challenges.find(item => item.kind === selectedChallenge.value) ?? draft.challenges[0]!
})
watch(() => props.draft.turn?.kind, kind => {
  if (kind) selectedChallenge.value = kind
}, { immediate: true })
watch([() => challenge.value.kind, () => challenge.value.resumeAttemptId], ([kind, resumeId], [previousKind, previousId]) => {
  if (kind !== previousKind || (previousId && resumeId !== previousId)) {
    expanded.value = false
    if (kind === previousKind) attemptIds.delete(kind)
  }
})
const gameRules = computed(() => challenge.value.game && draftGames[challenge.value.game])
const timedGame = computed(() => {
  const { game } = challenge.value
  return isTimedDraftGame(game) ? game : undefined
})
const manual = computed(() => props.ballot.mode === 'challenge')
const allPlayers = computed(() => props.draft.participation === 'all')
const preferencePhase = computed(() => !!props.draft.preferenceMinutes && props.draft.revealed)
const timed = computed(() => !manual.value || !props.draft.revealed || preferencePhase.value)
const currentPool = computed(() => props.ballot.pools.find(pool => pool.id === props.draft.turn?.poolId))
const showingCurrentOrder = computed(() => !props.draft.challenges || props.draft.turn?.kind === challenge.value.kind)
const lastTurn = computed(() => props.draft.turn?.index === props.draft.totalTurns - 1)
const secondsLeft = computed(() => Math.max(0, Math.ceil((Date.parse(props.ballot.deadline) - props.now) / 1000)))
const expired = computed(() => timed.value && (secondsLeft.value === 0 || !!props.ballot.closedEarlyAt))
const preferenceChoices = ref<Record<string, string[]>>({})
const preferenceDirty = ref(false)
const preferenceRevision = ref(0)
const savedPreference = computed(() => props.draft.ownPreference)
const preferenceConflict = computed(() => preferenceRevision.value !== (savedPreference.value?.revision ?? 0))
const canEditPreference = computed(() => props.draft.canEditPreference && !expired.value && !props.saving && !preferenceConflict.value)
const preferenceStatus = computed(() => !props.draft.preferenceEligible ? '待提交挑战成绩' :
  savedPreference.value?.locked ? '队长已锁定' : savedPreference.value?.choices.length ? '已提交' : '待提交')
const submittedChoices = computed(() => props.ballot.pools.flatMap(({ id: poolId }) => {
  const stageIds = preferenceChoices.value[poolId]
  return stageIds?.length ? [{ poolId, stageIds }] : []
}))
watch(() => props.draft.ownTeamId, syncPreferences, { immediate: true })
watch(savedPreference, saved => {
  if (!preferenceDirty.value || JSON.stringify(saved?.choices ?? []) === JSON.stringify(submittedChoices.value)) syncPreferences()
})
const canPlay = computed(() => !expired.value && (challenge.value.canStart || !!challenge.value.resumeAttemptId))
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
  if (preferencePhase.value) return expired.value ? '正在分配曲目' : '队伍意向填报中'
  if (props.draft.pendingPick) return `${props.draft.pendingPick.teamName}已选曲`
  if (turn) return turn.teamId === ownTeamId ? '轮到本队选曲' : `${turn.teamName}正在选曲`
  return gameRules.value?.name ?? '等候签位揭晓'
})
function scoredTeamCount(attempts: typeof challenge.value.attempts) {
  return new Set(attempts?.filter(attempt => attempt.value != null).map(attempt => attempt.teamId)).size
}
const scoresLocked = computed(() => scoredTeamCount(challenge.value.attempts))
const submittedTeamCount = computed(() => props.draft.preferenceProgress?.filter(team => team.submitted).length ?? 0)
const preferencesByTeam = computed(() => {
  const pools = new Map(props.ballot.pools.map(pool => [pool.id, pool]))
  return new Map(props.draft.preferenceProgress?.map(({ teamId, choices, submitted, locked }) => [
    teamId, { submitted, locked, pools: choices.map(({ poolId, stageIds }) => {
      const pool = pools.get(poolId)
      return {
        id: poolId, name: pool ? poolName(pool) : poolId,
        stages: stageIds.map(id => {
          const stage = pool?.stages.find(item => item.id === id)
          return { id, label: stage ? stageLabel(stage) : id }
        }),
      }
    }) },
  ]))
})
const rankedTeams = computed(() => {
  const { order, teams, attempts } = challenge.value
  const teamsById = new Map(teams.map(team => [team.teamId, team]))
  return (order ?? teams).map(entry => {
    const team = { ...teamsById.get(entry.teamId), ...entry }
    const attempt = attempts?.find(item => item.teamId === team.teamId)
    return {
      ...team, value: order || allPlayers.value ? team.value : attempt?.value,
      preference: preferencesByTeam.value.get(team.teamId),
      playerName: allPlayers.value ? undefined : attempt?.playerName ?? team.representative?.playerName,
      attemptId: attempt?.id,
      attemptPlayerId: attempt?.playerId,
      status: order ? '未交成绩 · 抽签' : attempt ? '挑战进行中' : '待出场',
    }
  })
})

function changeRepresentative(team: (typeof rankedTeams.value)[number], event: Event) {
  const select = event.target as HTMLSelectElement
  const playerId = select.value || null
  select.value = team.representative?.playerId ?? team.attemptPlayerId ?? ''
  const { sessionId } = props.ballot
  if (!sessionId) return
  const { kind } = challenge.value
  const submit = () => emit('representative', sessionId, team.teamId, playerId, team.attemptId ?? null, kind)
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
  const { game, kind, resumeAttemptId } = challenge.value
  const { sessionId } = props.ballot
  const { roundId } = props
  if (!game || isTimedDraftGame(game) || !sessionId) return
  return {
    purpose: 'song-draft',
    mode: game,
    load: async () => ({ mode: game, open: canPlay.value, value: null, score: null }),
    start: async () => {
      const attemptId = resumeAttemptId ?? attemptIds.get(kind) ?? createDraftAttemptId()
      attemptIds.set(kind, attemptId)
      await startDraftGame(roundId, sessionId, attemptId, kind)
      emit('refresh')
    },
    save: async (value) => {
      const attemptId = attemptIds.get(kind) ?? resumeAttemptId
      if (!attemptId) throw new Error('请先开始本队的正式挑战')
      const { ballot } = await saveDraftScore(roundId, sessionId, attemptId, value, kind)
      emit('refresh')
      const draft = ballot?.draft
      const saved = draft?.challenges ? draft.challenges.find(item => item.kind === kind) : draft
      return { mode: game, open: false, value: saved?.ownAttempt?.value ?? value, score: null }
    },
  }
})

function formatValue(value: number) {
  return formatDraftValue(value, challenge.value.game)
}
function memberResult({ value, started }: { value: number | null; started: boolean }) {
  if (value != null) return formatValue(value)
  if (!started) return '未开始'
  return props.draft.revealed || expired.value ? '未交成绩' : '挑战中'
}
function poolName(pool: BallotPool) {
  return showLabels[pool.kind] + (pool.number ? ` · 分区 ${pool.number}` : '')
}
function stageLabel(stage: BallotStage) {
  return stage.name === stage.songName ? stage.songName : stage.name + ' · ' + stage.songName
}
function stagePicks(poolId: string, stageId: string) {
  return props.draft.picks.filter(pick => pick.poolId === poolId && pick.stageId === stageId)
}
function pickLabel(poolId: string, stageId: string) {
  const pool = props.ballot.pools.find(item => item.id === poolId)
  return pool && `${poolName(pool)} · ${pool.stages.find(stage => stage.id === stageId)?.songName ?? ''}`
}
function pickSource(pick: StageClaim) {
  if (pick.rank) return `第 ${pick.rank} 意向`
  if (preferencePhase.value && pick.automatic) return '剩余席位补分'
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
  const missing = props.draft.challenges?.reduce((total, item) =>
    total + item.teams.length - scoredTeamCount(item.attempts), 0)
    ?? challenge.value.teams.length - scoresLocked.value
  const next = props.draft.preferenceMinutes ? `揭榜后，已提交挑战成绩的队伍还有 ${props.draft.preferenceMinutes} 分钟可填报意向。` : '揭榜后开始不限时选曲。'
  const dialog = DialogPlugin.confirm({
    header: '提前结束挑战并揭榜？',
    body: (missing ? `还有 ${missing} 份队伍成绩未提交。各榜单中，未交成绩的队伍排在已交队伍之后抽签。` : '按已提交的成绩揭榜。') + next,
    onConfirm: () => { dialog.destroy(); emit('reveal', sessionId) },
    onClose: () => dialog.destroy(),
  })
}
function syncPreferences() {
  preferenceChoices.value = Object.fromEntries((savedPreference.value?.choices ?? []).map(({ poolId, stageIds }) => [poolId, [...stageIds]]))
  preferenceRevision.value = savedPreference.value?.revision ?? 0
  preferenceDirty.value = false
}
function setPreference(poolId: string, index: number, event: Event) {
  const id = (event.target as HTMLSelectElement).value
  const values = [...(preferenceChoices.value[poolId] ?? [])]
  if (id) values[index] = id
  else values.splice(index, 1)
  preferenceChoices.value[poolId] = values
  preferenceDirty.value = JSON.stringify(submittedChoices.value) !== JSON.stringify(savedPreference.value?.choices ?? [])
}
function submitPreference() {
  const { sessionId } = props.ballot
  if (sessionId && canEditPreference.value && preferenceDirty.value) {
    emit('preference', sessionId, preferenceRevision.value, { choices: submittedChoices.value })
  }
}
function togglePreferenceLock() {
  const { sessionId } = props.ballot
  const saved = savedPreference.value
  if (sessionId && saved && !preferenceConflict.value && !preferenceDirty.value) {
    emit('preference', sessionId, preferenceRevision.value, { locked: !saved.locked })
  }
}
function stopPreferences() {
  const { sessionId } = props.ballot
  if (!sessionId) return
  const dialog = DialogPlugin.confirm({
    header: '停止填报并分配曲目？',
    body: '系统将按挑战排位和各队已提交的意向立即分配曲目。',
    onConfirm: () => { dialog.destroy(); emit('stop-preferences', sessionId) },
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
.draft-challenge-select { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.draft-challenge-select select { max-width: 100%; }
.draft-section-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: .3rem .75rem; margin-bottom: .65rem; }
.draft-section-head > span, .draft-rule { color: var(--ink-muted); font-size: .83rem; }
.draft-ranks { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: .45rem; }
.draft-ranks-admin { grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); }
.draft-ranks > li, .draft-queue li { display: grid; gap: .24rem; align-content: start; padding: .65rem; border: 1px solid var(--line); border-radius: 9px; background: var(--surface); overflow-wrap: anywhere; }
.draft-ranks li.rank-active, .draft-queue li[aria-current] { border-color: #9272ed; box-shadow: inset 0 3px #9272ed; }
.draft-ranks li.rank-own { border-style: dashed; }
.draft-representative { display: grid; gap: .25rem; font-size: .83rem; }
.draft-representative select { min-width: 0; width: 100%; }
.rank-line { display: flex; flex-wrap: wrap; align-items: center; gap: .36rem; }
.rank-number { font-weight: 700; font-variant-numeric: tabular-nums; text-align: center; min-width: 1.8rem; color: #352165; background: #e9dfff; border-radius: 6px; padding: .18rem; }
.rank-value { font-size: .85rem; color: var(--ink-muted); }
.rank-scored { font-size: 1.2rem; font-weight: 700; color: inherit; }
.rank-line strong, .draft-queue strong { line-height: 1.2; }
.draft-team-details { margin-top: .2rem; font-size: .85rem; }
.draft-team-details summary { cursor: pointer; color: var(--td-brand-color); }
.draft-member-results { list-style: none; margin: .45rem 0 0; padding: 0; }
.draft-member-results li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .25rem .5rem; padding-block: .2rem; }
.draft-team-choices { margin-top: .5rem; }
.draft-team-choices ol { list-style: decimal; margin: .2rem 0 0; padding-inline-start: 1.35rem; }
.draft-team-choices li { padding-block: .1rem; }
.live-label { color: var(--td-brand-color) !important; font-weight: 700; }
.draft-section > .t-button { margin-top: .6rem; }
.draft-preference-pool { border: 1px solid var(--line); border-radius: 9px; min-inline-size: 0; margin: .65rem 0; padding: .5rem .65rem; }
.draft-preference-choice, .draft-preference-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem .75rem; }
.draft-preference-choice { margin: .35rem 0; }
.draft-preference-choice select { max-width: 100%; padding: .3rem; }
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
