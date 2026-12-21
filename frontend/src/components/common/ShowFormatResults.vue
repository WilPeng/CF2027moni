<template>
  <section v-for="show in shows" :key="show.kind" class="round-panel show-reveal">
    <div class="round-panel-head show-reveal-head" :class="{ 'show-reveal-live': !showRanks(show) }">
      <div>
        <h2>{{ show.label }}</h2>
        <p v-if="show.scoreSource">{{ scoreSourceLabels[show.scoreSource] }}</p>
      </div>
      <div class="round-toolbar">
        <t-switch v-if="!show.matrixOnly && !showRatings(show)" :model-value="sortsByValue(show)" :label="['得分排序', '名单顺序']"
          aria-label="按当前已揭晓得分实时排序" @change="(value: boolean | string | number) => setSortByValue(show, value)" />
        <template v-if="show.matrixOnly && roundId">
          <t-button v-for="matrix in show.matrixGroups" :key="matrix.stageId ?? matrix.group" size="small" variant="outline"
            @click="activeMatrix = { kind: show.kind, group: matrix.group, stageId: matrix.stageId }">
            {{ matrixLabel(show, matrix) }}
          </t-button>
        </template>
        <template v-else-if="!showRatings(show) && roundId && canOpenMatrix(show)">
          <t-button v-for="matrix in singleChoiceMatrices(show)" :key="matrix.stageId ?? matrix.group" size="small" variant="outline"
            @click="activeMatrix = { kind: show.kind, group: matrix.group, stageId: matrix.stageId }">
            {{ matrix.stageId ? '本场评审矩阵' : matrix.group === '全场' ? '共享评审矩阵' : matrix.group + ' · 共享评审矩阵' }}
          </t-button>
        </template>
        <slot name="show-actions" :kind="show.kind" />
      </div>
    </div>
    <RoundSections v-if="!show.matrixOnly && show.kind === 'team_show'" v-model="teamSection"
      :sections="[{ key: 'ratings', label: '个人评级' }, { key: 'votes', label: isVote(show) ? '团秀票数' : '团秀得分' }]"
      label="团秀揭晓" />
    <RoundSections v-if="!show.matrixOnly && show.kind === 'pk_show' && pkSections.length > 1"
      :model-value="activePkStageId" :sections="pkSections" label="PK 秀舞台揭晓顺序"
      @update:model-value="selectedPkStageId = $event" />
    <TeamShowRatings v-if="!show.matrixOnly && showRatings(show)" :stages="show.stages" :admin="admin" :private-view="privateView"
      :can-reveal="canRevealRatings" :busy="revealBusy" :reveals="ratingReveals"
      @reveal="(stageId, playerId) => $emit('revealRating', stageId, playerId)" />
    <template v-else-if="!show.matrixOnly">
    <p v-if="sortsByValue(show)" class="round-inline-note">按当前已停稳的数位排序，未揭晓的各位按 0 计。</p>
    <div v-if="show.scoreSource === 'choice'" class="round-table-scroll">
      <table class="round-table">
        <thead><tr><th scope="col">组别</th><th scope="col">选手</th><th scope="col">舞台</th><th scope="col">个人票数</th></tr></thead>
        <TransitionGroup tag="tbody" name="score-order">
          <tr v-for="{ stage, member, firstInStage } in visibleCandidates(show)" :key="member.targetId ?? stage.id + ':' + member.playerId">
            <td>{{ stage.group }}</td>
            <td>
              <strong>{{ member.playerName }}</strong>
              <t-tag v-if="safePlayerIds.has(member.playerId)" theme="success" variant="light" size="small">安全</t-tag>
              <div class="round-inline-note">
                <template v-if="show.kind !== 'pk_show'">{{ member.teamName || stage.teamName }} </template>
                <span v-if="showRanks(show) && member.voteRank != null" class="show-rank" :data-rank="member.voteRank">第 {{ member.voteRank }} 名</span>
              </div>
              <small v-if="show.kind !== 'team_show' && showDetails(show) && member.playerScore != null" class="round-inline-note">
                表现 {{ member.playerScore }} 分<template v-if="member.stageRating"> · {{ member.stageRating }} 级</template>
              </small>
            </td>
            <td class="stage-name-cell">
              <strong>{{ stageLabel(show, stage) }}</strong>
              <template v-if="firstInStage">
                <t-tag v-if="show.kind !== 'pk_show' && safeTeamIds.has(stage.teamId)" theme="success" variant="light" size="small">安全团</t-tag>
                <div v-if="showStageSong(show, stage)" class="round-inline-note">{{ stage.songName }}</div>
                <div v-if="showRanks(show)" class="round-inline-note">
                  <div v-if="stage.score != null || stage.rank != null">
                    <template v-if="stage.score != null">舞台合计 {{ stage.score }} 票</template>
                    <template v-if="stage.rank != null">{{ stage.score != null ? ' · ' : '' }}舞台第 {{ stage.rank }} 名</template>
                  </div>
                </div>
                <div v-if="showTeamCredits(show) && countedCredits(show, stage).length" class="round-inline-note">
                  <div v-for="credit in countedCredits(show, stage)" :key="credit.teamId">
                    {{ credit.teamName }}计入总榜 {{ formatWeight(credit.scorePoints + credit.bonusPoints) }}
                    <template v-if="credit.bonusPoints">（名次 +{{ credit.bonusPoints }}）</template>
                  </div>
                </div>
                <ShowStageFilm v-if="stage.film && show.kind !== 'team_show'" :film="stage.film" />
              </template>
            </td>
            <td>
              <ShowScoreDisplay :visibility="revealVisibility(show, member.targetId, member.votes, member.visibility)"
                :value="visibleValue(show, member.targetId, member.votes, member.visibility)" unit="票"
                :full-only="(member.votes ?? 0) >= 1000" :can-reveal="canReveal(show) && Boolean(member.targetId)" :busy="revealBusy"
                @digit-settled="onDigitSettled"
                @reveal="digit => member.targetId && $emit('reveal', show.kind, member.targetId, digit)" />
              <div v-if="admin && privateView && member.voteProbability != null" class="score-explanation">
                投票概率 {{ formatPercentage(member.voteProbability) }}<template v-if="member.voteWeight != null"> · 权重 {{ formatWeight(member.voteWeight) }}</template>
                <small v-if="member.weightBreakdown">属性 {{ formatWeight(member.weightBreakdown.attributes) }} · 发挥 {{ formatWeight(member.weightBreakdown.performance) }} · 小游戏 {{ formatWeight(member.weightBreakdown.game) }}</small>
              </div>
            </td>
          </tr>
        </TransitionGroup>
      </table>
    </div>
    <div v-else class="round-table-scroll">
      <table class="round-table">
        <thead><tr><th scope="col">组别</th><th scope="col">名次</th><th scope="col">舞台</th><th scope="col">参演选手</th>
          <th scope="col">{{ isVote(show) ? '舞台票数' : '舞台分' }}</th>
          <th v-if="showTeamCredits(show)" scope="col">计入总榜</th></tr></thead>
        <TransitionGroup tag="tbody" name="score-order">
          <tr v-for="stage in visibleStages(show)" :key="stage.id">
            <td>{{ stage.group }}</td>
            <td><span v-if="showRanks(show) && stage.rank != null" class="show-rank" :data-rank="stage.rank">{{ stage.rank }}</span><span v-else>—</span></td>
            <td class="stage-name-cell">
              <strong>{{ stageLabel(show, stage) }}</strong>
              <t-tag v-if="show.kind !== 'pk_show' && safeTeamIds.has(stage.teamId)" theme="success" variant="light" size="small">安全团</t-tag>
              <div class="round-inline-note">
                <template v-if="show.kind !== 'pk_show' && stage.teamName">{{ stage.teamName }}<template v-if="stage.songName"> · </template></template>
                <template v-if="showStageSong(show, stage)">{{ stage.songName }}</template>
              </div>
              <t-button v-if="roundId && canOpenMatrix(show) && hasStageMatrix(show, stage.id)" size="small" variant="outline"
                :aria-label="'查看' + stageLabel(show, stage) + '的评审矩阵'"
                @click="activeMatrix = { kind: show.kind, group: stage.group, stageId: stage.id }">评审矩阵</t-button>
              <ShowStageFilm v-if="stage.film && show.kind !== 'team_show'" :film="stage.film" />
            </td>
            <td class="participant-cell">
              <div v-for="member in stage.members" :key="member.playerId" class="participant">
                <div>
                  <strong>{{ member.playerName }}</strong>
                  <small v-if="show.kind !== 'pk_show' && member.teamName && member.teamId !== stage.teamId"> · {{ member.teamName }}</small>
                  <t-tag v-if="safePlayerIds.has(member.playerId)" theme="success" variant="light" size="small">安全</t-tag>
                  <span v-if="showRanks(show) && member.voteRank != null" class="participant-rank show-rank" :data-rank="member.voteRank">第 {{ member.voteRank }} 名</span>
                  <small v-if="show.kind !== 'team_show' && showDetails(show) && member.playerScore != null" class="round-inline-note">
                    · {{ member.playerScore }} 分<template v-if="member.stageRating"> · {{ member.stageRating }} 级</template>
                  </small>
                </div>
              </div>
            </td>
            <td>
              <ShowScoreDisplay :visibility="revealVisibility(show, stage.id, stage.score, stage.visibility)"
                :value="visibleValue(show, stage.id, stage.score, stage.visibility)" :unit="isVote(show) ? '票' : '分'"
                :digits="digitCount(show, stage.score, stage.visibility)" :full-only="isFullOnly(show, stage.score, stage.visibility)"
                :can-reveal="canReveal(show)" :busy="revealBusy"
                @digit-settled="onDigitSettled" @reveal="digit => $emit('reveal', show.kind, stage.id, digit)" />
              <div v-if="admin && privateView && stage.voteProbability != null" class="score-explanation">
                投票概率 {{ formatPercentage(stage.voteProbability) }}<template v-if="stage.voteWeight != null"> · 权重 {{ formatWeight(stage.voteWeight) }}</template>
                <small v-if="stage.approvalBreakdown">
                  舞台平均魅力 {{ formatWeight(stage.approvalBreakdown.avgCharmPerf) }} · 舞台最高 {{ formatWeight(stage.approvalBreakdown.maxCharmPerf) }}
                  · 同组最高 {{ formatWeight(stage.approvalBreakdown.globalMaxCharmPerf) }} · 团队评级系数 {{ formatWeight(stage.approvalBreakdown.teamWeight) }}
                  <template v-if="show.kind === 'team_show' && stage.approvalBreakdown.maxCharmShare != null">
                    · 魅力除数 {{ formatWeight(stage.approvalBreakdown.charmDivisor ?? Math.max(1, stage.approvalBreakdown.globalMaxCharmPerf)) }}
                    · 最高魅力占比 {{ stage.approvalBreakdown.maxCharmShare }}% · 评级后放大 ×{{ (1 + (stage.approvalBreakdown.boostPercent ?? 0) / 100).toFixed(2) }}
                  </template>
                </small>
              </div>
            </td>
            <td v-if="showTeamCredits(show)">
              <div v-if="countedCredits(show, stage).length">
                <div v-for="credit in countedCredits(show, stage)" :key="credit.teamId">
                  <small v-if="credit.teamId !== stage.teamId">{{ credit.teamName }} </small>
                  {{ formatWeight(credit.scorePoints + credit.bonusPoints) }}
                  <small v-if="credit.bonusPoints">（名次 +{{ credit.bonusPoints }}）</small>
                </div>
              </div>
              <span v-else>—</span>
            </td>
          </tr>
        </TransitionGroup>
      </table>
    </div>
    <details v-if="showTeamCredits(show) && showRanks(show) && visibleAwards(show).length" class="award-details">
      <summary>{{ show.awardScope === 'stage' ? '本场队伍名次与奖励' : '队伍名次与奖励' }}</summary>
      <ul class="points-list">
        <li v-for="award in visibleAwards(show)" :key="JSON.stringify([award.stageId, award.teamId])">
          <template v-if="show.awardScope !== 'stage'">{{ award.group }} · </template>
          第 {{ award.rank }} 名 · {{ award.teamName }} · 排名依据 {{ formatWeight(award.score) }}
          <span v-if="award.bonusPoints">+{{ award.bonusPoints }} 分</span>
        </li>
      </ul>
    </details>
    </template>
  </section>
  <ShowVoteMatrix v-if="roundId && activeMatrix" :round-id="roundId" :kind="activeMatrix.kind" :group="activeMatrix.group"
    :stage-id="activeMatrix.stageId" :stages="matrixStages" :show-summary="admin" @close="activeMatrix = null">
    <template v-if="admin" #actions>
      <t-button variant="outline" :disabled="matrixBusy"
        @click="$emit('matrixVisibility', { ...activeMatrix, visible: !matrixVisibleToPlayers })">
        {{ matrixVisibleToPlayers ? '对选手隐藏矩阵' : '向选手开放矩阵' }}
      </t-button>
    </template>
  </ShowVoteMatrix>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { scoreSourceLabels } from '../../types/showFormat'
import type { RevealPosition, SafeShowTeam, ScoreReveal, ScoreVisibility, ScoredStage, ShowKind, ShowMatrixKey, ShowMatrixVisibility, ShowResult, ShowStanding, ShowStandingColumn, StageRatingReveal } from '../../types/showFormat'
import { latestPkRevealStage, orderedPkStages, pkStageName } from '../../utils/pkShow'
import { revealReelDuration, revealedVoteSortValue } from '../../utils/voteRevealTiming'
import ShowScoreDisplay from './ShowScoreDisplay.vue'
import ShowStageFilm from './ShowStageFilm.vue'
import ShowVoteMatrix from './ShowVoteMatrix.vue'
import RoundSections from './RoundSections.vue'
import TeamShowRatings from './TeamShowRatings.vue'

const props = defineProps<{
  shows: ShowResult[]
  roundId?: string
  admin?: boolean
  privateView?: boolean
  rankedShows?: ShowKind[]
  liveStandings?: ShowStanding[]
  standingsColumns?: ShowStandingColumn[]
  revealBusy?: boolean
  revealKinds?: ShowKind[]
  opened?: ShowKind[]
  settled?: ShowKind[]
  revealed?: ShowKind[]
  matrixVisibility?: ShowMatrixVisibility[]
  matrixBusy?: boolean
  scoreReveals?: ScoreReveal[]
  ratingReveals?: StageRatingReveal[]
  safeTeams?: SafeShowTeam[]
}>()

const safeTeamIds = computed(() => new Set(props.safeTeams?.map(team => team.teamId)))
const safePlayerIds = computed(() => new Set(props.safeTeams?.flatMap(team => team.playerIds)))
const liveCredits = computed(() => {
  const stages = new Map<string, NonNullable<ScoredStage['credits']>>()
  for (const { teamId, teamName, breakdown } of props.liveStandings ?? []) {
    for (const { kind, stageId, scorePoints, bonusPoints } of breakdown) {
      const key = JSON.stringify([kind, stageId])
      const credits = stages.get(key) ?? []
      credits.push({ teamId, teamName, scorePoints, bonusPoints })
      stages.set(key, credits)
    }
  }
  return stages
})

defineEmits<{
  reveal: [kind: ShowKind, targetId: string, digit: RevealPosition]
  revealRating: [stageId: string, playerId?: string]
  matrixVisibility: [matrix: ShowMatrixVisibility]
}>()
const teamSection = ref<'ratings' | 'votes'>('ratings')
const canRevealRatings = computed(() => Boolean(props.admin && !props.privateView &&
  props.revealKinds?.includes('team_show') &&
  (props.opened?.includes('team_show') || props.revealed?.includes('team_show'))))
function showRatings(show: ShowResult) {
  return show.kind === 'team_show' && teamSection.value === 'ratings'
}
const activeMatrix = ref<ShowMatrixKey | null>(null)
const matrixVisibleToPlayers = computed(() => {
  const matrix = activeMatrix.value
  if (!matrix) return false
  const setting = props.matrixVisibility?.find(row => row.kind === matrix.kind && row.group === matrix.group && row.stageId === matrix.stageId)
  return setting?.visible ?? Boolean(props.revealed?.includes(matrix.kind))
})
watch(() => {
  const matrix = activeMatrix.value
  const show = props.shows.find(show => show.kind === matrix?.kind)
  return matrix && show?.matrixGroups?.some(row => row.group === matrix.group && row.stageId === matrix.stageId)
}, available => {
  if (!available) activeMatrix.value = null
})
// 选手端的舞台赞成票默认按已揭晓票数排序；其他环节和环境保持名单顺序。
const sortOverrides = ref<Record<string, boolean>>({})
function sortsByValue(show: ShowResult) {
  const override = sortOverrides.value[show.kind]
  if (override !== undefined) return override
  return !props.admin && show.scoreSource === 'approval'
}
function setSortByValue(show: ShowResult, value: boolean | string | number) {
  sortOverrides.value[show.kind] = Boolean(value)
}
const lastDigitSettledAt = ref(0)
function onDigitSettled() { lastDigitSettledAt.value = Date.now() }
const matrixStages = computed(() => props.shows.find(show => show.kind === activeMatrix.value?.kind)?.stages ?? [])
const selectedPkStageId = ref<string>()
const pkShow = computed(() => props.shows.find(show => show.kind === 'pk_show'))
const pkStages = computed(() => orderedPkStages(pkShow.value?.stages ?? [], props.standingsColumns))
const pkSections = computed(() => pkStages.value.map((stage, index) => ({
  key: stage.id,
  label: '第 ' + (index + 1) + ' 个舞台 · ' + (stage.songName ? '《' + stage.songName + '》' : pkStageName(stage))
})))
const livePkStageId = computed(() => {
  const show = pkShow.value
  if (show && !props.admin && show.fullyRevealed === false) return latestPkRevealStage(show)
})
const activePkStageId = computed(() => {
  const selected = pkStages.value.find(stage => stage.id === selectedPkStageId.value)
  return selected?.id ?? livePkStageId.value ?? pkStages.value[0]?.id ?? ''
})
watch(() => props.roundId, () => {
  activeMatrix.value = null
  teamSection.value = 'ratings'
  selectedPkStageId.value = undefined
  sortOverrides.value = {}
})
watch(livePkStageId, stageId => {
  if (stageId) selectedPkStageId.value = stageId
})

function stageLabel(show: ShowResult, stage: ScoredStage) {
  return show.kind === 'pk_show' ? pkStageName(stage) : stage.name
}

function matrixLabel(show: ShowResult, matrix: { group: string; stageId?: string }) {
  const stage = show.stages.find(stage => stage.id === matrix.stageId)
  return (stage ? stageLabel(show, stage) : matrix.group) + ' · 评审矩阵'
}

function showStageSong(show: ShowResult, stage: ScoredStage) {
  return stage.songName && ![stage.songName, '《' + stage.songName + '》'].includes(stageLabel(show, stage))
}

function showTeamCredits(show: ShowResult) {
  return show.kind !== 'pk_show' || props.privateView
}

function visibleAwards(show: ShowResult) {
  const awards = show.teamAwards ?? []
  return show.awardScope === 'stage' ? awards.filter(award => award.stageId === activePkStageId.value) : awards
}

function isVote(show: ShowResult) {
  return show.scoreSource === 'approval' || show.scoreSource === 'stage_choice' || show.scoreSource === 'choice'
}

function digitCount(show: ShowResult, score?: number | null, visibility?: ScoreVisibility) {
  if (show.scoreSource !== 'manual') return 3
  const integerWidth = score != null && Number.isInteger(score) && score >= 1000 ? String(score).length : 3
  return Math.max(integerWidth, visibility && !visibility.complete ? visibility.display.length : 3)
}

function isFullOnly(show: ShowResult, score: number | null | undefined, visibility?: ScoreVisibility) {
  return score != null && (!Number.isInteger(score) || score < 0 || score >= 10 ** digitCount(show, score, visibility))
}

function showDetails(show: ShowResult) {
  return props.admin ? props.privateView || props.revealed?.includes(show.kind) : show.fullyRevealed !== false
}

function showRanks(show: ShowResult) {
  return showDetails(show) || props.rankedShows?.includes(show.kind)
}

function countedCredits(show: ShowResult, stage: ScoredStage) {
  if (props.liveStandings && !props.privateView) return liveCredits.value.get(JSON.stringify([show.kind, stage.id])) ?? []
  if (!showDetails(show)) return []
  return stage.credits ?? [{ teamId: stage.teamId, teamName: stage.teamName ?? '', scorePoints: stage.scorePoints ?? 0, bonusPoints: stage.bonusPoints ?? 0 }]
}

function canOpenMatrix(show: ShowResult) {
  return !props.admin || props.settled?.includes(show.kind)
}

function singleChoiceMatrices(show: ShowResult) {
  return show.matrixGroups?.filter(matrix =>
    matrix.mode !== 'approval' && (!matrix.stageId || matrix.stageId === activePkStageId.value)) ?? []
}

function hasStageMatrix(show: ShowResult, stageId: string) {
  return show.matrixGroups?.some(matrix => matrix.mode === 'approval' && matrix.stageId === stageId)
}

function canReveal(show: ShowResult) {
  return Boolean(props.admin && !props.privateView && props.revealKinds?.includes(show.kind) &&
    props.opened?.includes(show.kind) && !props.revealed?.includes(show.kind))
}

function stagesOnBoard(show: ShowResult) {
  return show.kind === 'pk_show' ? pkStages.value.filter(stage => stage.id === activePkStageId.value) : show.stages
}

function visibleStages(show: ShowResult) {
  const stages = stagesOnBoard(show)
  if (sortsByValue(show)) return [...stages].sort((a, b) =>
    a.group.localeCompare(b.group, 'zh-CN') ||
    rankScore(show, b.id, b.score, b.visibility) - rankScore(show, a.id, a.score, a.visibility) || a.name.localeCompare(b.name, 'zh-CN'))
  if (showDetails(show)) return stages
  if (showRanks(show)) return [...stages].sort((a, b) =>
    a.group.localeCompare(b.group, 'zh-CN') || (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.name.localeCompare(b.name, 'zh-CN'))
  return [...stages].sort((a, b) => a.group.localeCompare(b.group, 'zh-CN') || a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id))
}

function visibleCandidates(show: ShowResult) {
  const rows = stagesOnBoard(show).flatMap(stage => stage.members.map(member => ({ stage, member })))
  rows.sort((a, b) => a.stage.group.localeCompare(b.stage.group, 'zh-CN') ||
    (sortsByValue(show) ? rankScore(show, b.member.targetId, b.member.votes, b.member.visibility)
      - rankScore(show, a.member.targetId, a.member.votes, a.member.visibility)
      : showRanks(show) ? (a.member.voteRank ?? Infinity) - (b.member.voteRank ?? Infinity) : 0) ||
    a.member.playerName.localeCompare(b.member.playerName, 'zh-CN'))
  const listedStages = new Set<string>()
  return rows.map(row => {
    const firstInStage = !listedStages.has(row.stage.id)
    listedStages.add(row.stage.id)
    return { ...row, firstInStage }
  })
}

function rankScore(show: ShowResult, targetId: string | undefined, score: number | null | undefined, server?: ScoreVisibility) {
  if (showDetails(show)) return score ?? 0
  const visibility = revealVisibility(show, targetId, score, server)
  if (!visibility) return 0
  const now = Math.max(Date.now(), lastDigitSettledAt.value)
  if (visibility.complete && score != null && isFullOnly(show, score, visibility)) {
    return Object.values(visibility.startsAt ?? {}).every(start => now >= start + revealReelDuration) ? score : 0
  }
  return revealedVoteSortValue(visibility.display, digitCount(show, score, visibility), visibility.startsAt, now)
}

const pendingScores = computed(() => new Map((props.scoreReveals ?? []).map(item => [JSON.stringify([item.kind, item.targetId]), item])))

function revealVisibility(show: ShowResult, targetId: string | undefined, value: number | null | undefined, fromServer?: ScoreVisibility) {
  if (!props.admin) return fromServer
  if (showDetails(show)) return undefined
  const reveal = pendingScores.value.get(JSON.stringify([show.kind, targetId]))
  const size = digitCount(show, value)
  const digits = (reveal?.digits ?? []).filter(digit => digit < size)
  const formatted = isFullOnly(show, value) ? '•'.repeat(size) : String(value ?? 0).padStart(size, '0')
  const display = formatted.split('').map((character, index) => digits.some(position => position === size - index - 1) ? character : '•').join('')
  return { display, digits, complete: Boolean(reveal?.full || digits.length === size), startsAt: reveal?.startsAt }
}

function visibleValue(show: ShowResult, targetId: string | undefined, value: number | null | undefined, fromServer?: ScoreVisibility) {
  return showDetails(show) || revealVisibility(show, targetId, value, fromServer)?.complete ? value : null
}

function formatPercentage(value: number) {
  return new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 }).format(value)
}

function formatWeight(value: number) {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value)
}
</script>

<style scoped>
.show-reveal {
  --reveal-accent: #ffd682;
  min-width: 0;
  overflow: hidden;
}
.show-reveal .show-reveal-head {
  position: relative;
  padding: .8rem 1rem 1rem;
  border-radius: 10px;
  background: linear-gradient(110deg, #121c30, #263d62);
  overflow: hidden;
}
.show-reveal-head h2 { color: #f7f9ff; }
.show-reveal-head p { color: #c1d0e9; }
.show-reveal-head .round-toolbar { position: relative; z-index: 1; }
.show-reveal-head::after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--reveal-accent), transparent);
  pointer-events: none;
}
.show-reveal-live::after { animation: reveal-sweep 3200ms ease-in-out infinite; }
.show-reveal .round-table thead { background: var(--td-bg-color-container-hover); }
.show-reveal .round-table tbody tr:hover { background: var(--td-bg-color-container-hover); }
.show-rank {
  display: inline-block;
  padding: .12rem .45rem;
  border-radius: 5px;
  background: #e4ecfb;
  color: #213758;
  font-variant-numeric: tabular-nums;
  font-weight: 750;
  animation: rank-land 620ms cubic-bezier(.15, .8, .25, 1) both;
}
.show-rank[data-rank="1"] { background: var(--reveal-accent); color: #271a10; }
.points-list {
  margin: 0;
  padding-inline-start: 1.1rem;
}
.points-list span {
  margin-inline-start: 0.4rem;
}
.stage-name-cell { min-width: 10rem; }
.participant-cell { min-width: 12rem; }
.participant + .participant { border-top: 1px solid var(--td-component-stroke); margin-top: 7px; padding-top: 7px; }
.participant-rank, .score-explanation { color: var(--td-text-color-secondary); font-size: .82rem; }
.participant-rank { margin-inline-start: .45rem; }
.score-explanation small { display: block; font-size: inherit; }
.award-details { margin-top: 12px; }
.award-details summary { cursor: pointer; }
.score-order-move { transition: transform 600ms cubic-bezier(.2, .75, .2, 1); }
@keyframes reveal-sweep {
  from { transform: translateX(-65%); opacity: .25; }
  50% { opacity: 1; }
  to { transform: translateX(65%); opacity: .25; }
}
@keyframes rank-land {
  from { opacity: .25; transform: translateY(6px) scale(.8); box-shadow: 0 0 15px var(--reveal-accent); }
  60% { transform: translateY(0) scale(1.1); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .score-order-move { transition: none; }
  .show-reveal-live::after, .show-rank { animation: none; }
}
</style>
