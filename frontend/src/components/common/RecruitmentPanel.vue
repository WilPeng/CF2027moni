<template>
  <section class="round-panel recruitment" aria-label="本轮组队玩法">
    <header class="recruitment-head">
      <div>
        <h2>{{ option?.name || '组队玩法' }}</h2>
        <p v-if="option">{{ option.desc }}</p>
      </div>
      <span v-if="state" class="recruitment-phase">{{ phaseLabel }}</span>
    </header>

    <p v-if="error" class="recruitment-error" role="alert">{{ error }}</p>
    <t-button v-if="error && !state" variant="outline" @click="load">重新加载</t-button>
    <p v-else-if="!state" role="status">正在加载本轮组队…</p>

    <template v-if="state">
      <p v-if="!state.released && state.phase !== 'completed'" class="recruitment-note">
        {{ admin ? '在当前公演的并发行动开放组队后，即可开始或继续。' : '当前组队尚未开放。' }}
      </p>
      <p v-else-if="!admin && !state.canAct && state.phase !== 'completed'" class="recruitment-note">当前身份仅可查看。</p>

      <template v-if="admin">
        <div v-if="state.phase === 'setup'" class="recruitment-controls">
          <template v-if="state.mode === 'seat_challenge'">
            <p v-if="!state.rankReady">请先发布上一公的个人喜爱度排名。</p>
            <p v-else>先在下方队伍管理中配出至少一支满员队，并留下未组队选手。为每支参与的队伍指定一名非队长守席。</p>
            <label v-for="team in challengeSetupTeams" :key="team.id">
              {{ team.name }}的挑战席
              <select v-model="seats[team.id]" :disabled="saving">
                <option value="">本队不开放挑战席</option>
                <option v-for="person in team.seatCandidates" :key="person.id" :value="person.id">
                  {{ person.name }} · 上一公第 {{ person.rank }} 名
                </option>
              </select>
            </label>
          </template>
          <p v-else-if="state.teams.some(team => !team.captain)">请先在下方为每支队伍指定队长。</p>
          <p v-if="!state.unassignedCount">请留下未组队的选手参与本轮玩法。</p>
          <div><t-button theme="primary" :disabled="!canStart || saving" @click="start">开始组队</t-button></div>
        </div>

        <div v-else-if="state.phase === 'collect' || state.phase === 'offers'" class="recruitment-controls">
          <p v-if="state.mode === 'blind_door'">已提交 {{ state.captainListsSent }} 份开门名单、{{ state.playerChoicesSent }} 份选手意向。</p>
          <p v-else-if="state.mode === 'seat_challenge'">已提交 {{ state.playerChoicesSent }} 份挑战。</p>
          <p v-else-if="state.phase === 'collect'">已有 {{ state.nominationsSent }} 支队伍提交优先邀约。</p>
          <p v-else>已有 {{ state.playerChoicesSent }} 位选手确认意向。</p>
          <t-popconfirm :content="state.mode === 'card_recruitment' && state.phase === 'collect'
            ? '发出后，队长的候选选择将锁定，收到邀约的选手可以开始回应。'
            : '揭晓后，当前选择将锁定，并开放剩余席位补位。'" @confirm="advance">
            <t-button theme="primary" :disabled="!state.canAct || saving">
              {{ state.mode === 'card_recruitment' && state.phase === 'collect' ? '锁定并发出邀约' : '揭晓组队结果' }}
            </t-button>
          </t-popconfirm>
        </div>

        <div v-else-if="state.phase === 'fill'" class="recruitment-controls">
          <p>还有 {{ state.unassignedCount }} 人未入队。</p>
          <t-popconfirm v-if="state.unassignedCount" content="随机分配剩余选手到有空位的队伍，然后结束本轮组队？"
            @confirm="send({ action: 'finish', autoFill: true })">
            <t-button theme="primary" :disabled="!state.canAct || saving">随机补齐并结束</t-button>
          </t-popconfirm>
          <div v-else><t-button theme="primary" :disabled="!state.canAct || saving"
            @click="send({ action: 'finish', autoFill: false })">结束组队</t-button></div>
        </div>
      </template>

      <template v-else>
        <p v-if="state.phase === 'setup' && state.released">等待管理员开始组队。</p>
        <form v-else-if="state.phase === 'collect' && state.mode === 'blind_door' && captainTeam"
          class="recruitment-controls" @submit.prevent="send({ action: 'captain-picks', playerIds: captainPicks })">
          <p>你有 {{ captainVacancies }} 次开门机会。选手的意向会在揭晓时同时匹配。</p>
          <fieldset v-if="captainVacancies" class="recruitment-picks" :disabled="!state.canAct || saving">
            <legend>想邀请的选手</legend>
            <label v-for="person in state.eligiblePlayers" :key="person.id">
              <input v-model="captainPicks" type="checkbox" :value="person.id"
                :disabled="captainPicks.length >= captainVacancies && !captainPicks.includes(person.id)" />
              {{ person.name }}
            </label>
          </fieldset>
          <div v-if="captainVacancies"><t-button type="submit" theme="primary" :disabled="!state.canAct || saving">保存开门名单</t-button></div>
        </form>

        <form v-else-if="state.phase === 'collect' && !state.myTeamId && state.mode !== 'card_recruitment'"
          class="recruitment-controls" @submit.prevent="send({ action: 'pick', teamId: myPick })">
          <p v-if="state.mode === 'seat_challenge'">
            {{ state.myRank ? `你的上一公个人喜爱度排名为第 ${state.myRank} 名。` : '你没有上一公个人喜爱度排名。' }}
            每人可挑战一个排名低于自己的守席选手。落选的挑战者和被替换的守席选手均可补位。
          </p>
          <p v-else>暗选一位队长。队长的开门名单里也有你，才会成功入队。</p>
          <template v-if="selectableTeams.length">
            <label>
              {{ state.mode === 'seat_challenge' ? '挑战目标' : '心仪队长' }}
              <select v-model="myPick" :disabled="!state.canAct || saving">
                <option value="">本轮不提交</option>
                <option v-for="team in selectableTeams" :key="team.id" :value="team.id">
                  {{ state.mode === 'seat_challenge' ? `${team.name} · ${team.challengeSeat?.name}（第 ${team.challengeRank} 名）` : team.captain?.name }}
                </option>
              </select>
            </label>
            <div><t-button type="submit" theme="primary" :disabled="!state.canAct || saving">保存选择</t-button></div>
          </template>
          <p v-else>目前没有可选席位。</p>
        </form>

        <form v-else-if="state.phase === 'collect' && state.mode === 'card_recruitment' && captainTeam"
          class="recruitment-controls" @submit.prevent="send({ action: 'nominate', playerId: myNomination })">
          <div v-if="state.canDrawCard"><t-button theme="primary" :disabled="!state.canAct || saving"
            @click="send({ action: 'draw' })">抽取候选卡</t-button></div>
          <p v-else-if="!state.myCard.length">本队暂无可用候选人。</p>
          <template v-else>
            <label>
              从候选卡选一位选手发出优先邀约
              <select v-model="myNomination" :disabled="!state.canAct || saving">
                <option value="">本轮不发出邀约</option>
                <option v-for="person in state.myCard" :key="person.id" :value="person.id">{{ person.name }}</option>
              </select>
            </label>
            <div><t-button type="submit" theme="primary" :disabled="!state.canAct || saving">保存邀约</t-button></div>
          </template>
        </form>
        <p v-else-if="state.phase === 'collect' && state.mode === 'card_recruitment' && !state.myTeamId">队长正在从候选卡发出邀约。</p>

        <form v-else-if="state.phase === 'offers' && !state.myTeamId && offers.length"
          class="recruitment-controls" @submit.prevent="send({ action: 'accept', teamId: myPick })">
          <label>
            你收到的优先邀约
            <select v-model="myPick" :disabled="!state.canAct || saving">
              <option value="">暂不接受任何邀约</option>
              <option v-for="team in offers" :key="team.id" :value="team.id">{{ team.name }}</option>
            </select>
          </label>
          <div><t-button type="submit" theme="primary" :disabled="!state.canAct || saving">保存回复</t-button></div>
        </form>
        <p v-else-if="state.phase === 'offers' && !state.myTeamId">本轮暂无邀约。揭晓后可参加自由补位。</p>
        <p v-else-if="state.phase === 'offers'">等待收到邀约的选手回复。</p>

        <p v-if="state.myTeamId" class="recruitment-note">
          你的队伍是 <strong>{{ teamName(state.myTeamId) }}</strong>。
          <template v-if="state.phase === 'collect' && state.teams.some(team => team.challengeSeat?.id === auth.currentUser?.id)">
            你当前守席，挑战结果将在截止后揭晓。
          </template>
        </p>
        <p v-else-if="state.phase === 'fill'">可选择一支有空位的队伍加入。</p>
      </template>

      <div v-if="state.phase === 'fill' || state.phase === 'completed'" class="recruitment-results">
        <h3>揭晓结果</h3>
        <ul v-if="state.results.length">
          <li v-for="result in state.results" :key="result.player.id">
            <strong>{{ result.player.name }}</strong>
            {{ result.incumbent ? `挑战成功，接替 ${result.incumbent.name} 加入` : '加入' }}
            {{ teamName(result.teamId) }}
          </li>
        </ul>
        <p v-else>本阶段没有产生新入队结果。</p>
      </div>

      <div v-if="state.teams.length" class="recruitment-teams">
        <article v-for="team in state.teams" :key="team.id" class="recruitment-team">
          <header><h3>{{ team.name }}</h3><span>{{ team.members.length }}/{{ team.capacity }}</span></header>
          <p v-if="team.captain">队长 {{ team.captain.name }}</p>
          <p v-if="team.challengeSeat && state.phase === 'collect'" class="recruitment-note">
            挑战席由 {{ team.challengeSeat.name }} 暂守 · 上一公第 {{ team.challengeRank }} 名
          </p>
          <p v-if="team.members.length">{{ team.members.map(member => member.name).join('、') }}</p>
          <t-popconfirm v-if="!admin && state.phase === 'fill' && !state.myTeamId && team.members.length < team.capacity"
            :content="`确认加入${team.name}？`" @confirm="send({ action: 'join', teamId: team.id })">
            <t-button theme="primary" variant="outline" :disabled="!state.canAct || saving">加入队伍</t-button>
          </t-popconfirm>
        </article>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { getRecruitment, updateRecruitment } from '../../services/api'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useAuthStore } from '../../stores/authStore'
import { RECRUITMENT_OPTIONS } from '../../types/recruitment'
import type { RecruitmentAction, RecruitmentState } from '../../types/recruitment'

const props = defineProps<{ roundId: string; admin?: boolean }>()
const emit = defineEmits<{ 'roster-change': [] }>()
const auth = useAuthStore()
const state = ref<RecruitmentState>()
const saving = ref(false)
const error = ref('')
const seats = ref<Record<string, string>>({})
const myPick = ref('')
const myNomination = ref('')
const captainPicks = ref<string[]>([])
let request = 0

const option = computed(() => RECRUITMENT_OPTIONS.find(item => item.value === state.value?.mode))
const phaseLabel = computed(() => {
  if (!state.value) return ''
  if (state.value.phase === 'collect') return ({
    blind_door: '暗选中', seat_challenge: '挑战报名中', card_recruitment: '候选卡招募中'
  })[state.value.mode]
  return { setup: '待开始', offers: '等待邀约回复', fill: '自由补位', completed: '组队结束' }[state.value.phase]
})
const captainTeam = computed(() => state.value?.teams.find(team => team.id === state.value?.captainTeamId))
const captainVacancies = computed(() => captainTeam.value ? captainTeam.value.capacity - captainTeam.value.members.length : 0)
const challengeSetupTeams = computed(() => state.value?.teams.filter(team =>
  team.members.length === team.capacity && team.seatCandidates.length) || [])
const challenges = computed(() => challengeSetupTeams.value.flatMap(team =>
  team.seatCandidates.some(person => person.id === seats.value[team.id])
    ? [{ teamId: team.id, playerId: seats.value[team.id]! }] : []))
const canStart = computed(() => Boolean(state.value?.canAct && state.value.unassignedCount && state.value.teams.length
  && (state.value.mode === 'seat_challenge' ? state.value.rankReady && challenges.value.length
    : state.value.teams.every(team => team.captain))))
const offers = computed(() => state.value?.teams.filter(team => state.value?.offerTeams.includes(team.id)) || [])
const selectableTeams = computed(() => {
  const view = state.value
  if (!view) return []
  if (view.mode === 'blind_door') return view.teams.filter(team => team.captain && team.members.length < team.capacity)
  return view.teams.filter(team => team.challengeSeat && view.myRank && team.challengeRank && view.myRank < team.challengeRank)
})

function teamName(id: string) {
  return state.value?.teams.find(team => team.id === id)?.name || '队伍'
}

function apply(view: RecruitmentState, resetChoices = false) {
  if (resetChoices || !state.value || view.phase !== state.value.phase || view.mode !== state.value.mode) {
    myPick.value = view.myPick
    captainPicks.value = [...view.myCaptainPicks]
    myNomination.value = view.myNomination
  }
  if (view.phase === 'setup' && view.mode === 'seat_challenge') {
    for (const team of view.teams) seats.value[team.id] ??= ''
  }
  state.value = view
  error.value = ''
}

async function load() {
  if (saving.value) return
  const sequence = ++request
  try {
    const view = await getRecruitment(props.roundId)
    if (sequence === request) apply(view)
  } catch (issue) {
    if (sequence === request) error.value = issue instanceof Error ? issue.message : '加载组队失败。'
  }
}

async function send(action: RecruitmentAction) {
  if (saving.value) return
  saving.value = true
  request++
  try {
    apply(await updateRecruitment(props.roundId, action), true)
    if (['start', 'advance', 'join', 'finish'].includes(action.action)) emit('roster-change')
    MessagePlugin.success('操作已保存')
  } catch (issue) {
    error.value = issue instanceof Error ? issue.message : '保存组队操作失败。'
  } finally {
    saving.value = false
  }
}

function start() {
  void send({ action: 'start', seats: challenges.value })
}

function advance() {
  const phase = state.value?.phase
  if (phase === 'collect' || phase === 'offers') void send({ action: 'advance', phase })
}

onMounted(load)
useSfRefresh(load, /\/(?:teams|captain|concurrent|season|admin\/progress)\//)
</script>

<style scoped>
.recruitment { margin-block: 14px; display: grid; gap: 16px; }
.recruitment h2, .recruitment h3, .recruitment p { margin: 0; }
.recruitment-head, .recruitment-team header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.recruitment-head p, .recruitment-team p { margin-top: 6px; color: var(--ink-muted); }
.recruitment-phase { flex-shrink: 0; color: var(--accent); background: var(--accent-soft); padding: 4px 9px; border-radius: 6px; }
.recruitment-controls { display: grid; justify-items: start; gap: 10px; }
.recruitment-controls label { display: grid; gap: 6px; }
.recruitment-controls select { max-width: 100%; padding: 7px 10px; border: 1px solid var(--line); border-radius: 6px; color: var(--ink); background: var(--surface); font: inherit; }
.recruitment-picks { display: flex; flex-wrap: wrap; gap: 8px 18px; border: 1px solid var(--line); border-radius: 6px; padding: 8px 12px; margin: 0; }
.recruitment-picks label { display: flex; align-items: center; gap: 6px; }
.recruitment-note { color: var(--ink-muted); }
.recruitment-error { color: var(--td-error-color); }
.recruitment-teams { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 10px; }
.recruitment-team, .recruitment-results { padding: 12px; border: 1px solid var(--line); border-radius: 8px; }
.recruitment-team .t-button { margin-top: 10px; }
.recruitment-team h3, .recruitment-results h3 { font-size: 1rem; }
.recruitment-results ul { margin-block: 6px 0; padding-inline-start: 20px; }
</style>
