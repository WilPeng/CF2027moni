<template>
  <section v-if="admin || inChat || page?.ballot || previewPools.length || failure" class="round-panel song-ballot">
    <div class="round-panel-head">
      <div>
        <h2>{{ ballot ? modeNames[ballot.mode] : previewPools.length ? '本轮选歌曲库' : '选歌决策' }}</h2>
        <p v-if="ballot && !ballot.draft">{{ statusText }} · {{ ballot.closedEarlyAt ? '提前截止' : '截止' }} {{ formatTime(ballot.closedEarlyAt || ballot.deadline) }}</p>
      </div>
      <div v-if="admin || failure" class="round-toolbar">
        <WithdrawSongAssignmentsButton v-if="admin" :round-id="roundId" :disabled="loading || saving" @withdrawn="refreshAfterWithdrawal" />
        <t-button variant="outline" :loading="loading" @click="load()">刷新</t-button>
      </div>
    </div>
    <p v-if="failure" role="alert">{{ failure }}</p>
    <BallotSongCards v-for="pool in previewPools" :key="pool.id" :pool="pool" :heading="poolName(pool)" :attributes="playerAttributes" />
    <template v-if="ballot?.draft">
      <p v-if="ballot.error" role="alert">{{ ballot.error }}</p>
      <SongDraftBoard :key="ballot.sessionId" :ballot="ballot" :draft="ballot.draft" :round-id="roundId"
        :now="now" :admin="admin" :saving="saving" :attributes="admin ? undefined : playerAttributes"
        @refresh="load()" @reveal="reveal" @pick="draftPick" @advance="advanceTurn"
        @pick-access="updateDraftPicker" @representative="assignDraftRepresentative"
        @preference="updateDraftPreference" @stop-preferences="stopPreferences" />
      <div v-if="admin && ballot.status !== 'settled'" class="ballot-budget">
        <t-button v-if="ballot.status === 'settling' && ballot.error" variant="outline" :loading="saving" @click="reveal()">重试写入</t-button>
        <t-button v-if="ballot.status === 'open'" theme="danger" variant="outline" :loading="saving" @click="cancel">取消本轮决策</t-button>
      </div>
    </template>
    <template v-else-if="ballot">
      <ul v-if="ballot.mode === 'ranked' && ballot.progress.length" class="ballot-progress" aria-label="提交进度">
        <li v-for="team in ballot.progress" :key="team.teamId">{{ team.name }} {{ team.submitted }}/{{ team.total }} 人已提交</li>
      </ul>
      <p v-if="ballot.error" role="alert">{{ ballot.error }}</p>
      <details v-if="ballot.mode !== 'claim' && ballot.reservedSeats?.length" open>
        <summary>管理员已分配的席位</summary>
        <ul class="ballot-results">
          <li v-for="seat in ballot.reservedSeats" :key="seat.id">{{ seat.teamName }} · {{ poolName(getPool(seat.poolId)) }} · {{ stageName(getPool(seat.poolId), seat.stageId) }}</li>
        </ul>
      </details>
      <p v-if="!admin && ballot.status === 'open' && !deadlineReached && (ballot.voteRevokedAt || ballot.ownPlan?.revokedAt)" role="status">
        管理员已撤销{{ ballot.mode === 'bidding' ? '本队筹码方案' : '你的志愿' }}。可以在截止前重新提交。
      </p>
      <section v-if="admin && ballot.mode !== 'claim'" class="ballot-review" aria-label="各队提交明细">
        <h3>{{ ballot.mode === 'bidding' ? '团队筹码方案' : '选手志愿明细' }}</h3>
        <div class="legacy-team-grid">
        <details v-for="team in ballot.progress" :key="team.teamId" class="legacy-team">
          <summary>
            <strong>{{ team.name }}</strong>
            <span>{{ ballot.mode === 'ranked' ? `${team.submitted}/${team.total} 人提交` : teamPlanStatus(team.teamId) }}</span>
          </summary>
          <progress v-if="ballot.mode === 'ranked'" :value="team.submitted" :max="team.total" :aria-label="`${team.name}的志愿进度`"></progress>
          <template v-if="ballot.mode === 'ranked'">
            <section v-for="vote in ballot.votes?.filter(vote => vote.teamId === team.teamId)" :key="vote.playerId" class="vote-review">
              <div class="review-actions">
                <strong>{{ vote.playerName }}</strong>
                <t-button v-if="canRevoke" type="button" size="small" variant="outline" theme="danger" :disabled="saving"
                  @click="confirmRevoke({ playerId: vote.playerId, submissionId: vote.submissionId }, vote.playerName)">撤销志愿</t-button>
              </div>
              <span v-for="choice in vote.choices" :key="choice.poolId" class="review-choice">
                {{ poolName(getPool(choice.poolId)) }} · {{ choice.stageIds.map(id => stageName(getPool(choice.poolId), id)).join(' → ') }}
              </span>
            </section>
          </template>
          <template v-else>
            <p v-if="teamDice(team.teamId)?.faces">{{ teamDice(team.teamId)?.faces?.join(' + ') }} ＝ {{ teamDice(team.teamId)?.total }} 筹码</p>
            <p v-else-if="ballot.diceCount">等待本队掷骰</p>
          </template>
          <p v-if="ballot.mode === 'bidding' && teamPlan(team.teamId)?.revokedAt">管理员于 {{ formatTime(teamPlan(team.teamId)?.revokedAt) }} 撤销方案。</p>
          <template v-else-if="ballot.mode === 'bidding' && teamPlan(team.teamId)">
            <div class="review-actions">
              <span>{{ teamPlan(team.teamId)?.editorName }}于 {{ formatTime(teamPlan(team.teamId)?.updatedAt) }} 保存</span>
              <t-button v-if="canRevoke" type="button" size="small" variant="outline" theme="danger" :disabled="saving"
                @click="revokeTeamPlan(team.teamId)">撤销筹码方案</t-button>
            </div>
            <ul class="ballot-results">
              <li v-for="bid in teamPlan(team.teamId)?.bids" :key="bid.poolId + ':' + bid.stageId">
                {{ poolName(getPool(bid.poolId)) }} · {{ stageName(getPool(bid.poolId), bid.stageId) }} · {{ bid.points }} 筹码
                <time v-if="bid.submittedAt" :datetime="bid.submittedAt" class="round-inline-note"> · {{ formatTime(bid.submittedAt) }}</time>
              </li>
            </ul>
          </template>
        </details>
        </div>
      </section>
      <div v-if="!admin && ballot.dice?.faces" class="ballot-budget" aria-label="本队掷骰结果">
        <div class="dice-faces"><span v-for="(face, index) in ballot.dice.faces" :key="index" class="dice-face">{{ face }}</span></div>
        <strong>共 {{ ballot.dice.total }} 筹码</strong>
      </div>
      <template v-if="ballot.status === 'settled'">
        <BallotSongCards v-for="pool in ballot.pools" :key="pool.id" :pool="pool" :heading="poolName(pool)">
          <template #stage-action="{ stage }">
            <div class="legacy-owners">
            <span v-for="result in ballot.results?.filter(row => row.poolId === pool.id && row.stageId === stage.id)" :key="result.teamId" class="legacy-result">
              <strong>{{ result.teamName }}</strong>
              <span v-if="result.points != null" class="round-inline-note"> · {{ result.points }} 筹码</span>
              <span v-else-if="result.assigned" class="round-inline-note"> · 管理员分配</span>
              <span v-else-if="result.claimed" class="round-inline-note"> · 抢选成功</span>
              <span v-else-if="result.rank != null" class="round-inline-note"> · 本队第 {{ result.rank }} 志愿</span>
              <span v-else-if="result.rank === null" class="round-inline-note"> · 系统补位</span>
            </span>
            </div>
          </template>
        </BallotSongCards>
      </template>
      <section v-else-if="ballot.mode === 'claim'" aria-label="抢选曲目">
        <p>队长按各秀配额抢选，先确认的队伍获得席位。截止后统一写入分配结果，剩余名额由系统补齐。</p>
        <BallotSongCards v-for="pool in ballot.pools" :key="pool.id" :pool="pool" :heading="poolName(pool)" :attributes="admin ? undefined : playerAttributes">
          <template #stage-action="{ stage }">
            <div class="review-actions">
              <span v-if="stageClaims(pool.id, stage.id).length" class="round-inline-note">
                {{ stageClaims(pool.id, stage.id).map(claim => claim.teamName + (claim.assigned ? '（管理员分配）' : '（已抢选）')).join('、') }}
              </span>
              <t-tag v-if="stageClaims(pool.id, stage.id).some(claim => claim.teamId === ballot?.ownTeamId)" theme="success" variant="light">本队已获席位</t-tag>
              <t-button v-else-if="ballot.canClaim && !deadlineReached && canClaimStage(pool, stage.id)"
                type="button" size="small" theme="primary" :disabled="saving"
                :aria-label="`抢选${stage.songName}`" @click="claim(pool.id, stage.id)">抢选</t-button>
              <template v-if="canRevoke">
                <t-button v-for="picked in stageClaims(pool.id, stage.id).filter(claim => !claim.assigned)" :key="picked.id" type="button" size="small" theme="danger"
                  variant="outline" :disabled="saving"
                  @click="confirmRevoke({ claimId: picked.id }, picked.teamName)">撤销 {{ picked.teamName }} 的席位</t-button>
              </template>
            </div>
          </template>
        </BallotSongCards>
      </section>
      <div v-else-if="!admin && !readonly && ballot.mode === 'bidding' && ballot.canVote && !deadlineReached && ballot.diceCount && !ballot.dice?.faces">
        <p>本队掷 {{ ballot.diceCount }} 个六面骰，点数总和是全队的筹码预算。任一队员都可以代表本队掷骰。</p>
        <t-button theme="primary" :loading="saving" @click="roll">为本队掷骰</t-button>
      </div>
      <form v-else-if="canBid" @submit.prevent="saveBids">
        <p>全队共用一份方案。筹码多的优先。筹码相同时，先提交这一笔的队伍优先。改动筹码数会重新计时，剩余配额自动补齐。</p>
        <div class="ballot-budget">
          <strong>剩余 {{ remaining }} / {{ ballot.budget }} 筹码</strong>
          <span v-if="ballot.ownPlan && !ballot.ownPlan.revokedAt">{{ ballot.ownPlan.editorName }}最后保存于 {{ formatTime(ballot.ownPlan.updatedAt) }}</span>
        </div>
        <p v-if="conflict" role="status">
          {{ ballot.ownPlan?.revokedAt ? '请重新载入后再调整筹码。' : '队友保存了新版方案。' }}
          <t-button type="button" variant="outline" @click="syncBids">载入最新版</t-button>
        </p>
        <BallotSongCards v-for="pool in ballot.pools" :key="pool.id" :pool="pool" :heading="poolName(pool)" :attributes="playerAttributes">
          <template #stage-action="{ stage }">
            <label class="song-bid">
              <span>出价筹码</span>
              <input type="number" min="0" :max="remaining + bidPoints(pool.id, stage.id)" step="1"
                :aria-label="`${stageName(pool, stage.id)}的筹码`" :value="bidPoints(pool.id, stage.id)"
                :disabled="saving || conflict" @input="setBid(pool.id, stage.id, $event)" />
            </label>
          </template>
        </BallotSongCards>
        <t-button type="submit" theme="primary" :disabled="!bidsDirty || conflict || remaining < 0" :loading="saving">保存本队方案</t-button>
      </form>
      <p v-else-if="readonly && ballot.status === 'open' && !deadlineReached">在队内聊天室打开「选歌决策」参与本轮选歌。</p>
      <template v-else-if="!admin && !readonly && ballot.ownBallot.length">
        <section v-for="choice in ballot.ownBallot" :key="choice.poolId" class="ballot-pool">
          <h3>{{ poolName(getPool(choice.poolId)) }}</h3>
          <ol class="ballot-results">
            <li v-for="id in choice.stageIds" :key="id">{{ stageName(getPool(choice.poolId), id) }}</li>
          </ol>
        </section>
      </template>
      <form v-else-if="!readonly && ballot.canVote && !deadlineReached" @submit.prevent="send">
        <p>按喜欢程度填写，可跳过一个秀或分区。提交后锁定，截止时按已收到的志愿分配，未填满的配额由系统补齐。</p>
        <fieldset v-for="pool in ballot.pools" :key="pool.id" class="ballot-pool">
          <legend>{{ poolName(pool) }} · 每队 {{ pool.quota }} 个舞台</legend>
          <label v-for="index in Math.min(pool.limit, pool.stages.length, (draft[pool.id]?.length ?? 0) + 1)" :key="index" class="ballot-field">
            <span>第 {{ index }} 志愿</span>
            <select :value="draft[pool.id]?.[index - 1] ?? ''" :disabled="saving" @change="setChoice(pool.id, index - 1, $event)">
              <option value="">请选择</option>
              <option v-for="stage in pool.stages" :key="stage.id" :value="stage.id"
                :disabled="draft[pool.id]?.some((id, rank) => id === stage.id && rank !== index - 1)">{{ stageOption(stage) }}</option>
            </select>
          </label>
        </fieldset>
        <t-button type="submit" theme="primary" :disabled="!choices.length" :loading="saving">提交本轮志愿</t-button>
      </form>
      <p v-else-if="!admin && ballot.status === 'open' && !deadlineReached">加入本轮队伍后即可提交志愿。</p>
      <div v-if="admin && ballot.status === 'open'" class="ballot-budget">
        <t-button theme="primary" :loading="saving" @click="close">{{ deadlineReached ? '结算选歌' : '提前截止并分配' }}</t-button>
        <t-button theme="danger" variant="outline" :loading="saving" @click="cancel">取消本轮决策</t-button>
      </div>
    </template>
    <form v-else-if="admin && page" class="ballot-setup" @submit.prevent="open">
      <fieldset class="ballot-mode-setup">
        <legend>选歌方式</legend>
        <div class="ballot-mode-grid">
          <label class="ballot-mode-card" :class="{ 'mode-selected': mode === 'challenge' }">
            <input v-model="mode" type="radio" value="challenge" :disabled="!page.canOpen || saving" />
            <span><strong>挑战排位</strong><small>各队派代表玩小游戏，按成绩定选歌顺序。</small></span>
          </label>
          <label class="ballot-mode-card" :class="{ 'mode-selected': mode === 'draw' }">
            <input v-model="mode" type="radio" value="draw" :disabled="!page.canOpen || saving" />
            <span><strong>抽签轮选</strong><small>整场揭晓选歌顺序，所有队伍拥有相同的签位机会。</small></span>
          </label>
        </div>
      </fieldset>
      <p>选择参与决策的秀。赛前秀使用管理员直接指定的曲目。</p>
      <label v-for="option in page.options" :key="option.kind" class="ballot-check">
        <input v-model="kinds" type="checkbox" :value="option.kind" :disabled="!!option.reason || !page.canOpen || saving" />
        {{ showLabels[option.kind] }}<span v-if="option.reason" class="round-inline-note">{{ option.reason }}</span>
      </label>
      <div v-if="mode === 'challenge'" class="ballot-game-setup">
        <label v-if="selectedKinds.length > 1" class="ballot-field"><span>排位方式</span>
          <select v-model="rankingScope" :disabled="!page.canOpen || saving">
            <option value="shared">共用一张榜单</option>
            <option value="per-show">各秀独立排位</option>
          </select>
        </label>
        <template v-if="separateRankings">
          <label v-for="kind in selectedKinds" :key="kind" class="ballot-field"><span>{{ showLabels[kind] }}小游戏</span>
            <select v-model="gamesByKind[kind]" :disabled="!page.canOpen || saving">
              <option v-for="(rules, id) in draftGames" :key="id" :value="id">{{ rules.name }}</option>
            </select>
          </label>
          <p>每个秀分别挑战、出榜，按各自的排名依次选歌。</p>
        </template>
        <template v-else>
          <label class="ballot-field"><span>排位小游戏</span>
            <select v-model="game" :disabled="!page.canOpen || saving">
              <option v-for="(rules, id) in draftGames" :key="id" :value="id">{{ rules.name }}</option>
            </select>
          </label>
          <p>{{ draftGames[game].rule }}，同成绩抽签。</p>
        </template>
      </div>
      <p v-if="!page.canOpen" class="round-inline-note">进入本轮组队或选歌阶段后可开放选歌。</p>
      <label class="ballot-field"><span>{{ mode === 'challenge' ? '挑战截止时间' : '计划揭签时间' }}（本地时间）</span>
        <input v-model="deadline" type="datetime-local" required :disabled="!page.canOpen || saving" />
      </label>
      <label class="ballot-field"><span>{{ mode === 'challenge' ? '揭榜后意向填报时长' : '每席可用时间' }}（分钟）</span>
        <input v-model.number="selectionMinutes" type="number" min="1" max="120" step="1" required :disabled="!page.canOpen || saving" />
      </label>
      <p v-if="mode === 'challenge'" class="round-inline-note">揭榜后，各队可提交并修改意向。填报截止后按排位和意向直接分配。</p>
      <t-button type="submit" theme="primary" :disabled="!page.canOpen || !selectedKinds.length || !deadline || !validSelectionMinutes" :loading="saving">
        {{ mode === 'challenge' ? '开放排位挑战' : '建立抽签场' }}
      </t-button>
    </form>
    <p v-else-if="inChat && !loading && !failure">等待管理员开放本轮选歌决策。</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { DialogPlugin } from 'tdesign-vue-next'
import { showLabels } from '../../types/showFormat'
import { advanceDraftTurn, cancelSongBallot, claimSongStage, closeSongBallot, draftGames, getSongBallot, openSongBallot, pickDraftSong, revokeSongSubmission, rollTeamDice, saveDraftPreference, saveTeamPlan, setDraftPicker, setDraftRepresentative, stopDraftPreferences, submitSongBallot } from '../../services/songBallotService'
import type { BallotChoice, BallotKind, BallotMode, BallotPool, BallotStage, DraftGame, RevokedSubmission, StageBid } from '../../services/songBallotService'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useAuthStore } from '../../stores/authStore'
import WithdrawSongAssignmentsButton from '../admin/WithdrawSongAssignmentsButton.vue'
import BallotSongCards from './BallotSongCards.vue'
import SongDraftBoard from './SongDraftBoard.vue'

const props = defineProps<{ roundId: string; admin?: boolean; readonly?: boolean; inChat?: boolean }>()
const emit = defineEmits<{ managed: [kinds: BallotKind[]]; withdrawn: [] }>()
const auth = useAuthStore()
const playerAttributes = computed(() => auth.currentUser?.attributes)
const page = ref<Awaited<ReturnType<typeof getSongBallot>> | null>(null)
const ballot = computed(() => page.value?.ballot)
const loading = ref(false)
const saving = ref(false)
const failure = ref('')
const kinds = ref<BallotKind[]>([])
const deadline = ref('')
const modeNames: Record<BallotMode, string> = { ranked: '个人志愿选歌', bidding: '团队筹码选歌', claim: '队长抢选', challenge: '挑战排位选歌', draw: '抽签轮选' }
const mode = ref<'challenge' | 'draw'>('challenge')
const game = ref<DraftGame>('math')
const rankingScope = ref<'shared' | 'per-show'>('shared')
const gamesByKind = ref<Record<BallotKind, DraftGame>>({ team_show: 'math', x_show: 'math', pk_show: 'math' })
const selectionMinutes = ref(5)
const validSelectionMinutes = computed(() => Number.isInteger(selectionMinutes.value) && selectionMinutes.value >= 1 && selectionMinutes.value <= 120)
const draft = ref<Record<string, string[]>>({})
const bids = ref<StageBid[]>([])
const bidsDirty = ref(false)
const bidRevision = ref(0)
const remaining = computed(() => (ballot.value?.budget ?? 0) - bids.value.reduce((sum, bid) => sum + bid.points, 0))
const conflict = computed(() => bidsDirty.value && bidRevision.value !== (ballot.value?.ownPlan?.revision ?? 0))
const choices = computed(() => Object.entries(draft.value).filter(([, stageIds]) => stageIds.length)
  .map(([poolId, stageIds]) => ({ poolId, stageIds })))
const selectedKinds = computed(() => kinds.value.filter(kind => page.value?.options?.some(option => option.kind === kind && !option.reason)))
const separateRankings = computed(() => selectedKinds.value.length > 1 && rankingScope.value === 'per-show')
const now = ref(Date.now())
const deadlineReached = computed(() => !!ballot.value?.closedEarlyAt || now.value >= Date.parse(ballot.value?.deadline ?? ''))
const canRevoke = computed(() => props.admin && ballot.value?.status === 'open' && !deadlineReached.value)
const canBid = computed(() => !props.admin && !props.readonly && ballot.value?.mode === 'bidding' && ballot.value.canVote &&
  !deadlineReached.value && (!ballot.value.diceCount || !!ballot.value.dice?.faces))
const previewPools = computed(() => props.admin || canBid.value || ballot.value?.draft || ballot.value?.mode === 'claim' || ballot.value?.status === 'settled' ? [] :
  ballot.value?.pools ?? page.value?.previewPools ?? [])
const statusText = computed(() => {
  if (ballot.value?.status === 'settled') return '已揭晓'
  if (ballot.value?.status === 'settling' || deadlineReached.value) return '已截止，等待分配'
  if (ballot.value?.mode === 'claim') return '抢选开放中'
  if (ballot.value?.mode === 'bidding') return '筹码分配中'
  return ballot.value?.ownBallot.length ? '已提交志愿' : '志愿收集中'
})
let currentRequest = 0

function poolName(pool?: BallotPool) {
  return pool ? showLabels[pool.kind] + (pool.number ? ` · 分区 ${pool.number}` : '') : ''
}
function getPool(id: string) { return ballot.value?.pools.find(pool => pool.id === id) }
function teamPlan(id: string) { return ballot.value?.teamPlans?.find(plan => plan.teamId === id) }
function teamPlanStatus(id: string) {
  const plan = teamPlan(id)
  if (plan?.revokedAt) return '已撤销'
  return plan ? '已有方案' : '待保存'
}
function teamDice(id: string) { return ballot.value?.diceRolls?.find(roll => roll.teamId === id) }
function stageClaims(poolId: string, stageId: string) {
  return ballot.value?.claims?.filter(claim => claim.poolId === poolId && claim.stageId === stageId) ?? []
}
function canClaimStage(pool: BallotPool, stageId: string) {
  const ownCount = ballot.value?.claims?.filter(claim => claim.poolId === pool.id && claim.teamId === ballot.value?.ownTeamId).length ?? 0
  return ownCount < pool.quota && stageClaims(pool.id, stageId).length < (pool.stageCapacity ?? 1)
}
function formatTime(value?: string) { return value ? new Date(value).toLocaleString('zh-CN') : '' }
function stageName(pool: BallotPool | undefined, id: string) {
  const stage = pool?.stages.find(stage => stage.id === id)
  if (!stage) return id
  return stage.name === stage.songName ? stage.songName : `${stage.name} · ${stage.songName}`
}
const attributeLabel = { vocal: '声乐', dance: '舞蹈', charm: '魅力' }
function stageOption(stage: BallotStage) {
  const title = stage.name === stage.songName ? stage.name : `${stage.name} · ${stage.songName}`
  return [title, stageDetails(stage)].filter(Boolean).join(' · ')
}
function stageDetails(stage: BallotStage) {
  return [stage.style, stage.mainAttribute && attributeLabel[stage.mainAttribute],
    stage.difficulty != null && `难度 ${stage.difficulty}`, stage.risk != null && `风险 ${stage.risk}`].filter(Boolean).join(' · ')
}
function bidPoints(poolId: string, stageId: string) {
  return bids.value.find(bid => bid.poolId === poolId && bid.stageId === stageId)?.points ?? 0
}
function setBid(poolId: string, stageId: string, event: Event) {
  const input = event.target as HTMLInputElement
  const original = bidPoints(poolId, stageId)
  const points = Math.max(0, Math.min(remaining.value + original, Math.trunc(Number(input.value) || 0)))
  if (input.value && Number(input.value) !== points) input.value = String(points)
  if (points === original) return
  const next = bids.value.filter(bid => bid.poolId !== poolId || bid.stageId !== stageId)
  if (points) next.push({ poolId, stageId, points })
  bids.value = next
  bidsDirty.value = true
}
function syncBids() {
  bids.value = ballot.value?.ownPlan?.bids.map(bid => ({ ...bid })) ?? []
  bidRevision.value = ballot.value?.ownPlan?.revision ?? 0
  bidsDirty.value = false
}
function setChoice(poolId: string, index: number, event: Event) {
  const id = (event.target as HTMLSelectElement).value
  const values = [...(draft.value[poolId] ?? [])]
  if (id) values[index] = id
  else values.splice(index, 1)
  draft.value[poolId] = values
}
function update(data: Awaited<ReturnType<typeof getSongBallot>>, saved = false) {
  const previous = ballot.value?.sessionId ?? ballot.value?.deadline
  const previousReopenToken = ballot.value?.reopenToken
  page.value = data
  const changed = previous !== (data.ballot?.sessionId ?? data.ballot?.deadline)
  if (changed || (data.ballot?.reopenToken && previousReopenToken !== data.ballot.reopenToken)) draft.value = {}
  if (changed || saved || !bidsDirty.value) syncBids()
  emit('managed', data.ballot?.kinds ?? [])
}
async function load(keepFailure = false) {
  if (saving.value) return
  const request = ++currentRequest
  loading.value = true
  try {
    const data = await getSongBallot(props.roundId, !props.admin)
    if (request === currentRequest) {
      update(data)
      if (!keepFailure) failure.value = ''
    }
  } catch (error) {
    if (request === currentRequest) failure.value = error instanceof Error ? error.message : '读取志愿失败'
  } finally {
    if (request === currentRequest) loading.value = false
  }
}
async function write(action: () => ReturnType<typeof getSongBallot>) {
  if (saving.value) return
  saving.value = true
  failure.value = ''
  const request = ++currentRequest
  loading.value = false
  try {
    const data = await action()
    if (request === currentRequest) update(data, true)
  } catch (error) {
    if (request === currentRequest) failure.value = error instanceof Error ? error.message : '志愿操作失败'
  } finally {
    saving.value = false
    if (request !== currentRequest) void load()
    else if (failure.value) void load(true)
  }
}
function refreshAfterWithdrawal() {
  void load()
  emit('withdrawn')
}
function open() {
  const games = separateRankings.value ? Object.fromEntries(selectedKinds.value.map(kind => [kind, gamesByKind.value[kind]])) : game.value
  void write(() => openSongBallot(props.roundId, selectedKinds.value, new Date(deadline.value).toISOString(), mode.value, games, selectionMinutes.value))
}
function reveal(sessionId?: string) {
  if (sessionId && sessionId !== ballot.value?.sessionId) return
  void write(() => closeSongBallot(props.roundId))
}
function draftPick(sessionId: string, turnIndex: number, poolId: string, stageId: string) {
  if (sessionId === ballot.value?.sessionId) void write(() => pickDraftSong(props.roundId, sessionId, turnIndex, poolId, stageId))
}
function updateDraftPicker(sessionId: string, turnIndex: number, playerId: string, allowed: boolean) {
  if (sessionId === ballot.value?.sessionId) void write(() => setDraftPicker(props.roundId, sessionId, turnIndex, playerId, allowed))
}
function advanceTurn(sessionId: string, turnIndex: number, expectedPickId: string | null) {
  if (sessionId === ballot.value?.sessionId) void write(() => advanceDraftTurn(props.roundId, sessionId, turnIndex, expectedPickId))
}
function assignDraftRepresentative(sessionId: string, teamId: string, playerId: string | null, expectedAttemptId: string | null, kind?: BallotKind) {
  if (sessionId !== ballot.value?.sessionId) return
  void write(() => setDraftRepresentative(props.roundId, sessionId, teamId, playerId, expectedAttemptId, kind))
}
function updateDraftPreference(sessionId: string, revision: number, change: { choices: BallotChoice[] } | { locked: boolean }) {
  if (sessionId === ballot.value?.sessionId) void write(() => saveDraftPreference(props.roundId, sessionId, revision, change))
}
function stopPreferences(sessionId: string) {
  if (sessionId === ballot.value?.sessionId) void write(() => stopDraftPreferences(props.roundId, sessionId))
}
function send() {
  void write(() => submitSongBallot(props.roundId, choices.value, ballot.value?.reopenToken))
}
function claim(poolId: string, stageId: string) {
  const sessionId = ballot.value?.sessionId
  if (sessionId) void write(() => claimSongStage(props.roundId, sessionId, poolId, stageId))
}
function revokeTeamPlan(teamId: string) {
  const plan = teamPlan(teamId)
  if (plan) confirmRevoke({ teamId, revision: plan.revision }, plan.teamName)
}
function confirmRevoke(target: RevokedSubmission, name: string) {
  const roundId = props.roundId
  const sessionId = ballot.value?.sessionId
  const teamPlan = 'teamId' in target
  const stageClaim = 'claimId' in target
  const dialog = DialogPlugin.confirm({
    header: stageClaim ? '撤销抢选席位' : teamPlan ? '撤销筹码方案' : '撤销选手志愿',
    body: stageClaim ? `撤销「${name}」的席位后，其他队伍也可抢选。` : teamPlan
      ? `撤销「${name}」的出价。该队保留掷骰结果，重新出价时按新的提交顺序结算。` : `撤销「${name}」的志愿。该选手可在截止前重新提交。`,
    theme: 'warning',
    onConfirm: () => { dialog.destroy(); if (roundId === props.roundId) void write(() => revokeSongSubmission(roundId, sessionId, target)) },
    onClose: () => dialog.destroy()
  })
}
function saveBids() {
  const sessionId = ballot.value?.sessionId
  if (sessionId) void write(() => saveTeamPlan(props.roundId, sessionId, bidRevision.value, bids.value))
}
function roll() {
  const sessionId = ballot.value?.sessionId
  if (sessionId) void write(() => rollTeamDice(props.roundId, sessionId))
}
function close() {
  const roundId = props.roundId
  const dialog = DialogPlugin.confirm({ header: '结束选歌决策', body: '系统将锁定已保存的方案，立即按各队配额分配曲目和舞台。尚未参与的队伍也会获得剩余名额。',
    onConfirm: () => { dialog.destroy(); if (roundId === props.roundId) void write(() => closeSongBallot(roundId)) },
    onClose: () => dialog.destroy() })
}
function cancel() {
  const roundId = props.roundId
  const dialog = DialogPlugin.confirm({ header: '取消本轮决策', body: '本轮已保存的选歌记录会被清除。', theme: 'warning',
    onConfirm: () => {
      dialog.destroy()
      if (roundId === props.roundId) void write(() => cancelSongBallot(roundId))
    }, onClose: () => dialog.destroy() })
}
watch(() => props.roundId, () => {
  currentRequest++
  update({ ballot: null })
  deadline.value = ''
  kinds.value = []
  void load()
}, { immediate: true })
useSfRefresh(() => load(), /\/(?:songs|teams|season|concurrent)(?:\/|\?|$)|\/performance\/show-format(?:\?|$|\/(?:lineup|song-ballot)(?:\/|\?|$))/)
let lastDeadlineRefresh = 0
const timer = window.setInterval(() => {
  now.value = Date.now()
  if (ballot.value && ballot.value.status !== 'settled' && deadlineReached.value &&
      !(ballot.value.mode === 'challenge' && ballot.value.status === 'open' && ballot.value.draft?.revealed && !ballot.value.draft.preferenceMinutes) &&
      !loading.value && now.value - lastDeadlineRefresh >= 4000) {
    lastDeadlineRefresh = now.value
    void load()
  }
}, 1000)
onScopeDispose(() => window.clearInterval(timer))
</script>

<style scoped>
.song-ballot { margin-block: 0 1rem; }
.ballot-pool { border: 1px solid var(--td-component-stroke); border-radius: 8px; padding: 0.75rem; margin: 0 0 0.75rem; }
.ballot-pool h3, .ballot-pool legend { margin: 0; font-size: 1rem; font-weight: 600; }
.ballot-field, .ballot-check { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-block: 0.6rem; }
.ballot-field select, .ballot-field input { border: 1px solid var(--td-component-stroke); border-radius: 4px; background: var(--td-bg-color-container); color: inherit; padding: 0.4rem; max-width: 100%; }
.ballot-progress, .ballot-results { margin: 0.5rem 0 0; padding-inline-start: 1.4rem; }
.ballot-progress { margin-bottom: 0.75rem; }
.ballot-review { margin-block: 0.75rem; }
.ballot-review details { padding-block: 0.45rem; border-bottom: 1px solid var(--td-component-stroke); }
.ballot-review summary { cursor: pointer; }
.legacy-team-grid, .ballot-mode-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: .55rem; }
.ballot-review details.legacy-team { border: 1px solid var(--line); border-radius: 9px; padding: .65rem; }
.legacy-team summary span { display: block; color: var(--ink-muted); margin: .25rem 0 .24rem; }
.legacy-team progress { width: 100%; accent-color: var(--td-brand-color); }
.legacy-owners { display: flex; flex-wrap: wrap; gap: .4rem; margin-top: .5rem; }
.legacy-result { background: var(--td-brand-color-light); border-radius: 6px; padding: .2rem .4rem; }
.ballot-mode-setup { border: 0; padding: 0; margin: 0; min-inline-size: 0; }
.ballot-mode-setup legend { font-weight: 650; margin-bottom: .45rem; }
.ballot-mode-card { display: flex; align-items: flex-start; gap: .55rem; padding: .8rem; border-radius: 10px; border: 1px solid var(--line); cursor: pointer; }
.ballot-mode-card.mode-selected { border-color: var(--td-brand-color); background: var(--td-brand-color-light); }
.ballot-mode-card strong, .ballot-mode-card small { display: block; }
.ballot-mode-card small, .ballot-game-setup p { color: var(--ink-muted); }
.ballot-mode-card input { margin-top: .25rem; accent-color: var(--td-brand-color); }
.ballot-game-setup p { margin: 0; font-size: .85rem; }
.review-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-block: 0.5rem; }
.vote-review { padding-bottom: 0.5rem; }
.review-choice { display: block; color: var(--td-text-color-secondary); }
.ballot-budget { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem 1rem; margin-block: 0.75rem; }
.song-bid { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-top: 0.6rem; }
.song-bid input { width: 4.5rem; padding: 0.3rem; background: var(--td-bg-color-container); color: inherit; border: 1px solid var(--td-component-stroke); border-radius: 4px; }
.dice-faces { display: flex; flex-wrap: wrap; gap: 0.35rem; }
.dice-face { display: grid; place-items: center; width: 2rem; height: 2rem; border: 1px solid var(--td-component-stroke); border-radius: 6px; font-variant-numeric: tabular-nums; }
</style>
