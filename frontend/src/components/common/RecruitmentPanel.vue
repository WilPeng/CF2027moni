<template>
  <FlipRecruitmentBoard v-if="state?.flip" :state="state" :flip="state.flip" :admin="admin"
    :busy="saving" :error="error" @action="send" @manage-roster="emit('manage-roster')" />
  <section v-else class="recruitment" :data-mode="state?.mode" aria-label="本轮组队玩法">
    <header class="recruit-hero">
      <div>
        <p v-if="state?.cycle" class="hero-meta">第 {{ state.cycle }} 回合 <span>{{ phaseLabel }}</span></p>
        <h2>{{ option?.name || '组队现场' }}</h2>
        <p v-if="option">{{ option.desc }}</p>
      </div>
      <dl v-if="state" class="hero-metrics">
        <div><dt>待入队</dt><dd>{{ state.unassignedCount }}</dd></div>
        <div><dt>空余席位</dt><dd>{{ vacancies }}</dd></div>
        <div v-if="state.progress"><dt>已回应</dt><dd>{{ respondedCount }}/{{ state.progress.length }}</dd></div>
      </dl>
    </header>

    <p v-if="error" class="recruit-error" role="alert">{{ error }}</p>
    <t-button v-if="error && !state" variant="outline" @click="load">重新加载</t-button>
    <p v-else-if="!state" role="status">正在加载组队现场…</p>
    <template v-if="state">
      <RoundSections v-model="tab" :sections="tabs" label="组队现场" />
      <div v-if="tab === 'stage'" class="recruit-main round-panel">
        <p v-if="!state.released && state.phase !== 'completed'" class="recruit-notice">
          {{ admin ? '在当前公演的并发行动开放组队后，即可开始或继续。' : '当前组队尚未开放。' }}
        </p>
        <p v-else-if="!admin && !state.canAct && state.phase !== 'completed'" class="recruit-notice">当前身份仅可查看。</p>

        <section v-if="state.phase === 'review'" :key="state.cycle" class="recruit-reveal" aria-live="polite">
          <h3>第 {{ state.cycle }} 回合 · {{ state.results.length }} 人入队</h3>
          <div v-if="state.results.length" class="team-grid">
            <article v-for="result in state.results" :key="result.player.id">
              <span class="recruit-avatar"><UserAvatar :name="result.player.name" :avatar="result.player.avatar" /></span>
              <div><strong>{{ result.player.name }} 加入 {{ teamName(result.teamId) }}</strong>
                <small v-if="result.incumbent">接替 {{ result.incumbent.name }} 的挑战席</small>
              </div>
            </article>
          </div>
          <p v-else>本回合没有产生新的匹配。</p>
        </section>

        <template v-if="admin">
          <div v-if="configuring" class="recruit-block">
            <header>
              <h3>{{ state.phase === 'setup' ? '开场设置' : '再开一回合' }}</h3>
              <p v-if="state.phase !== 'setup'">已入队阵容保留，新的选择只在下一回合生效。</p>
            </header>
            <template v-if="state.mode === 'seat_challenge'">
              <p v-if="!state.rankReady">请先发布上一公的个人喜爱度排名。</p>
              <p v-else-if="!challengeTeams.length">请先配出一支有可用守席选手的满员队。</p>
              <p v-else>每支满员队最多指定一名非队长守席。</p>
              <div v-if="challengeTeams.length" class="team-grid">
                <label v-for="team in challengeTeams" :key="team.id">{{ team.name }}
                  <select v-model="seats[team.id]" :disabled="saving">
                    <option value="">本队不开放挑战席</option>
                    <option v-for="person in team.seatCandidates" :key="person.id" :value="person.id">
                      {{ person.name }} · 上一公第 {{ person.rank }} 名
                    </option>
                  </select>
                </label>
              </div>
            </template>
            <template v-else>
              <label v-if="state.mode === 'blind_door'">每位队长本回合的开门次数
                <input v-model.number="doorLimit" type="number" min="1" step="1" :disabled="saving" />
              </label>
              <label v-else>每位队长本回合可抽的卡数
                <input v-model.number="cardLimit" type="number" min="1" step="1" :disabled="saving" />
              </label>
              <p v-if="state.mode === 'blind_door'">可以多选候选人。互选人数超过席位时，按队长提交的顺序入队。</p>
              <p v-else>每张卡最多三人，同一回合每队可发出一份优先邀约。</p>
              <p v-if="state.teams.some(team => !team.captain)">请先在队伍管理中为各队指定队长。</p>
            </template>
            <div class="recruit-actions">
              <t-button theme="primary" :disabled="!canStart || saving" @click="start">
                {{ state.phase === 'setup' ? '开始第 1 回合' : '按当前设置开下一回合' }}
              </t-button>
              <t-button v-if="state.phase !== 'setup'" variant="text" @click="configureNext = false">返回回合选择</t-button>
              <t-button v-else variant="text" @click="emit('manage-roster')">配置队伍与队长</t-button>
            </div>
          </div>

          <div v-else-if="state.phase === 'collect' || state.phase === 'offers'" class="recruit-block">
            <header><h3>{{ phaseLabel }}</h3><p>{{ pendingCount ? `还有 ${pendingCount} 项待回应，可以到提交看板查看名单。` : '本阶段已经没有待回应的项目。' }}</p></header>
            <form v-if="state.mode === 'blind_door'" class="limit-form" @submit.prevent="updateLimit">
              <label>每位队长开门次数 <input v-model.number="doorLimit" type="number" min="1" step="1" :disabled="saving" /></label>
              <t-button type="submit" variant="outline" :disabled="!state.canAct || !validLimit(doorLimit) || saving">更新次数</t-button>
            </form>
            <div class="recruit-actions">
              <t-button variant="outline" @click="tab = 'monitor'">查看提交看板</t-button>
              <t-popconfirm :content="advancePrompt" @confirm="advance">
                <t-button theme="primary" :disabled="!state.canAct || saving">{{ dealingOffers ? '锁定并发出邀约' : '揭晓本回合结果' }}</t-button>
              </t-popconfirm>
            </div>
          </div>

          <div v-else-if="followUp" class="recruit-block">
            <header><h3>{{ state.phase === 'free' ? '自由招募已开放' : '本回合已揭晓' }}</h3>
              <p v-if="state.unassignedCount">还有 {{ state.unassignedCount }} 人待入队。可以再开一轮，或让选手自行联系并加入空缺队伍。</p>
              <p v-else>参赛选手均已入队。</p>
            </header>
            <div class="next-options">
              <button v-if="state.unassignedCount" type="button" :disabled="!state.canAct || saving" @click="configureNext = true">
                <strong>再开一回合</strong><span>重新设置{{ state.mode === 'blind_door' ? '开门次数' : state.mode === 'card_recruitment' ? '抽卡次数' : '挑战席' }}</span>
              </button>
              <button v-if="state.unassignedCount && state.phase === 'review'" type="button" :disabled="!state.canAct || saving"
                @click="send({ action: 'open-free' })"><strong>开放自由招募</strong><span>选手可私聊协商，自助加入有空位的队伍</span></button>
            </div>
            <div class="recruit-actions">
              <t-button variant="outline" @click="tab = 'history'">查看历轮结果</t-button>
              <t-popconfirm v-if="state.unassignedCount" content="把剩余选手随机分到空位，然后结束整个组队环节？"
                @confirm="send({ action: 'finish', autoFill: true })">
                <t-button variant="text" :disabled="!state.canAct || saving">随机补齐并结束</t-button>
              </t-popconfirm>
              <t-button v-else theme="primary" :disabled="!state.canAct || saving"
                @click="send({ action: 'finish', autoFill: false })">结束组队</t-button>
            </div>
          </div>
          <p v-else>本轮组队已结束，可以在历轮结果和队伍阵容查看名单。</p>
        </template>

        <template v-else>
          <div v-if="state.myTeamId" class="recruit-notice">
            你的队伍是 <strong>{{ teamName(state.myTeamId) }}</strong>。
            <template v-if="state.phase === 'collect' && state.teams.some(team => team.challengeSeat?.id === auth.currentUser?.id)">
              你是本回合的守席选手，截止后会统一揭晓。
            </template>
          </div>
          <p v-if="state.phase === 'setup' && state.released">等待管理员开始第一回合。</p>
          <form v-else-if="state.phase === 'collect' && state.mode === 'blind_door' && captainTeam"
            class="recruit-block" @submit.prevent="send({ action: 'captain-picks', playerIds: captainPicks })">
            <header><h3>开门名单</h3>
              <p v-if="state.myDoorLimit">你可选择 {{ state.myDoorLimit }} 人。编号是入队优先顺序，选手的意向会在揭晓时同时匹配。</p>
              <p v-else>你的队伍本回合没有可招募的席位。</p>
            </header>
            <template v-if="state.myDoorLimit">
              <div class="person-grid">
                <button v-for="person in state.eligiblePlayers" :key="person.id" type="button" class="person-card"
                  :aria-pressed="captainPicks.includes(person.id)" :disabled="!state.canAct || saving || (!captainPicks.includes(person.id) && captainPicks.length >= state.myDoorLimit)"
                  @click="toggleCaptainPick(person.id)">
                  <span class="recruit-avatar"><UserAvatar :name="person.name" :avatar="person.avatar" /></span>
                  <strong>{{ person.name }}</strong><span v-if="captainPicks.includes(person.id)" class="pick-order">{{ captainPicks.indexOf(person.id) + 1 }}</span>
                </button>
              </div>
              <div class="recruit-actions">
                <t-button type="submit" theme="primary" :disabled="!state.canAct || saving || captainPicks.length > state.myDoorLimit">
                  {{ captainPicks.length ? '提交开门名单' : '本回合不开门' }}
                </t-button>
                <span v-if="state.captainSubmitted">已提交，可在揭晓前修改</span>
              </div>
            </template>
          </form>

          <form v-else-if="state.phase === 'collect' && state.mode === 'card_recruitment' && captainTeam"
            class="recruit-block" @submit.prevent="send({ action: 'nominate', playerId: myNomination })">
            <header><h3>抽取候选卡</h3><p>已抽 {{ state.myDraws }}/{{ state.cardLimit }} 张。从已揭开的候选人中选一人邀约。</p></header>
            <div class="recruit-actions">
              <t-button v-if="state.canDrawCard" theme="primary" variant="outline" :disabled="!state.canAct || saving"
                @click="send({ action: 'draw', expectedDraws: state.myDraws })">
                {{ state.myDraws ? '再抽一张' : '抽取第一张候选卡' }}
              </t-button>
              <p v-else-if="!state.myCard.length">本队暂无可用候选人。</p>
            </div>
            <div v-if="state.myCard.length" class="person-grid">
              <button v-for="person in state.myCard" :key="person.id" type="button" class="person-card"
                :aria-pressed="myNomination === person.id" :disabled="!state.canAct || saving"
                @click="myNomination = myNomination === person.id ? '' : person.id">
                <span class="recruit-avatar"><UserAvatar :name="person.name" :avatar="person.avatar" /></span><strong>{{ person.name }}</strong>
              </button>
            </div>
            <div v-if="state.canDrawCard || state.myCard.length" class="recruit-actions">
              <t-button type="submit" :theme="myNomination ? 'primary' : 'default'" :disabled="!state.canAct || saving">
                {{ myNomination ? '提交优先邀约' : '本回合不邀约' }}
              </t-button>
              <span v-if="state.captainSubmitted">已提交，可在发出邀约前修改</span>
            </div>
          </form>

          <form v-else-if="playerSelection" class="recruit-block" @submit.prevent="submitPick">
            <header><h3>{{ playerSelection.title }}</h3><p>{{ playerSelection.hint }}</p></header>
            <div v-if="playerSelection.teams.length" class="team-grid">
              <button v-for="team in playerSelection.teams" :key="team.id" type="button" class="team-choice"
                :aria-pressed="myPick === team.id" :disabled="!state.canAct || saving" @click="myPick = myPick === team.id ? '' : team.id">
                <span class="recruit-avatar"><UserAvatar :name="team.captain?.name || team.name" :avatar="team.captain?.avatar" /></span>
                <span><strong>{{ team.name }}</strong><small v-if="state.mode === 'seat_challenge'">{{ team.challengeSeat?.name }}守席 · 上一公第 {{ team.challengeRank }} 名</small>
                  <small v-else-if="team.captain">{{ team.captain.name }}队长</small></span>
              </button>
            </div>
            <div v-if="playerSelection.teams.length" class="recruit-actions">
              <t-button type="submit" :theme="myPick ? 'primary' : 'default'" :disabled="!state.canAct || saving">
                {{ myPick ? playerSelection.submit : playerSelection.pass }}
              </t-button>
              <span v-if="state.mySubmitted">已回应，可在截止前修改</span>
            </div>
            <p v-else>{{ state.phase === 'offers' ? '本回合没有收到邀约。' : '本回合没有可选席位。' }}</p>
          </form>
          <p v-else-if="state.phase === 'collect' && state.mode === 'card_recruitment'">队长正在抽卡和提交邀约。</p>
          <p v-else-if="state.phase === 'offers'">等待收到邀约的选手回复。</p>
          <div v-else-if="followUp" class="recruit-block">
            <h3>{{ state.phase === 'free' ? '自由招募' : '本回合已揭晓' }}</h3>
            <p>{{ state.phase === 'free' ? '可联系其他选手协商，也可以直接从阵容页查看余位。' : '可以先查看揭晓结果，等待管理员开启下一回合或自由招募。' }}</p>
            <div class="recruit-actions">
              <t-button v-if="state.phase === 'free'" theme="primary" @click="tab = 'inbox'">进入私聊</t-button>
              <t-button variant="outline" @click="tab = state.phase === 'free' ? 'teams' : 'history'">
                {{ state.phase === 'free' ? '查看空余席位' : '查看揭晓结果' }}
              </t-button>
            </div>
          </div>
          <p v-else-if="state.phase === 'completed'">本轮组队已结束。</p>
        </template>
      </div>

      <section v-else-if="tab === 'monitor' && admin" class="round-panel recruit-block">
        <header><h3>第 {{ state.cycle }} 回合提交看板</h3><p>选手只可查看自己的选择。这里会实时更新每人的提交与放弃状态。</p></header>
        <div v-if="state.progress" class="monitor-filters">
          <button type="button" :aria-pressed="!pendingOnly" @click="pendingOnly = false">全部 {{ state.progress.length }}</button>
          <button type="button" :aria-pressed="pendingOnly" @click="pendingOnly = true">待回应 {{ pendingCount }}</button>
        </div>
        <div v-if="shownProgress.length" class="recruit-table">
          <table><thead><tr><th>选手</th><th>任务</th><th>状态</th><th>当前选择</th></tr></thead>
            <tbody><tr v-for="row in shownProgress" :key="row.playerId + row.task">
              <td><strong>{{ row.name }}</strong><small v-if="row.team">{{ row.team }}</small></td>
              <td>{{ row.task }}</td><td><span class="submit-status" :data-status="row.status">{{ progressLabel[row.status] }}</span></td>
              <td>{{ row.detail || '—' }}</td>
            </tr></tbody>
          </table>
        </div>
        <p v-else>{{ state.progress ? '这里暂时没有需要显示的提交。' : '当前没有收集中的回合，已锁定的提交可在历轮结果查看。' }}</p>
      </section>

      <section v-else-if="tab === 'teams'" class="round-panel recruit-block">
        <h3>队伍阵容</h3>
        <div class="team-grid">
          <article v-for="team in state.teams" :key="team.id" class="roster-card">
            <header><h4>{{ team.name }}</h4><span>{{ team.members.length }}/{{ team.capacity }}</span></header>
            <progress :max="team.capacity" :value="team.members.length" :aria-label="team.name + '席位占用'" />
            <p v-if="team.captain">队长 {{ team.captain.name }}</p>
            <p v-if="team.challengeSeat && state.phase === 'collect'">守席 {{ team.challengeSeat.name }} · 上一公第 {{ team.challengeRank }} 名</p>
            <ul v-if="team.members.length" class="roster-list">
              <li v-for="person in team.members" :key="person.id">
                <span class="recruit-avatar"><UserAvatar :name="person.name" :avatar="person.avatar" /></span><span>{{ person.name }}</span>
              </li>
            </ul>
            <p v-else>队伍等待组建。</p>
            <p v-if="team.locked">队伍已锁定</p>
            <t-popconfirm v-else-if="!admin && state.phase === 'free' && !state.myTeamId && team.members.length < team.capacity"
              :content="`确认加入${team.name}？`" @confirm="send({ action: 'join', teamId: team.id })">
              <t-button theme="primary" variant="outline" :disabled="!state.canAct || saving">加入队伍</t-button>
            </t-popconfirm>
          </article>
        </div>
      </section>

      <section v-else-if="tab === 'history'" class="round-panel recruit-block">
        <h3>历轮结果</h3>
        <article v-for="entry in [...state.history].reverse()" :key="entry.cycle" class="history-round">
          <h4>第 {{ entry.cycle }} 回合 <span>{{ entry.results.length }} 人匹配入队</span></h4>
          <ul v-if="entry.results.length">
            <li v-for="result in entry.results" :key="result.player.id">
              <strong>{{ result.player.name }}</strong>{{ result.incumbent ? ` 接替 ${result.incumbent.name}，加入 ` : ' 加入 ' }}{{ teamName(result.teamId) }}
            </li>
          </ul>
          <p v-else>本回合没有产生新的匹配。</p>
          <details v-if="admin && entry.progress?.length">
            <summary>查看本回合提交记录</summary>
            <ul><li v-for="row in entry.progress" :key="row.playerId + row.task">
              {{ row.name }} · {{ row.task }} · {{ progressLabel[row.status] }}<template v-if="row.detail"> · {{ row.detail }}</template>
            </li></ul>
          </details>
        </article>
        <p v-if="!state.history.length">第一回合揭晓后会显示结果。</p>
      </section>

      <div v-if="inboxVisited && !admin && state.chatAvailable" v-show="tab === 'inbox'" class="round-panel">
        <RecruitmentInbox :round-id="roundId" />
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { getRecruitment, updateRecruitment } from '../../services/api'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useAuthStore } from '../../stores/authStore'
import { RECRUITMENT_OPTIONS } from '../../types/recruitment'
import type { RecruitmentAction, RecruitmentState } from '../../types/recruitment'
import RoundSections from './RoundSections.vue'
import RecruitmentInbox from './RecruitmentInbox.vue'
import FlipRecruitmentBoard from './FlipRecruitmentBoard.vue'
import UserAvatar from './UserAvatar.vue'

const props = defineProps<{ roundId: string; admin?: boolean }>()
const emit = defineEmits<{ 'roster-change': []; 'manage-roster': [] }>()
const auth = useAuthStore()
const state = ref<RecruitmentState>()
const saving = ref(false)
const error = ref('')
const seats = ref<Record<string, string>>({})
const myPick = ref('')
const myNomination = ref('')
const captainPicks = ref<string[]>([])
const doorLimit = ref<number | string>(2)
const cardLimit = ref<number | string>(1)
const configureNext = ref(false)
const pendingOnly = ref(false)
type Tab = 'stage' | 'monitor' | 'teams' | 'history' | 'inbox'
const tab = ref<Tab>('stage')
const inboxVisited = ref(false)
let request = 0
let refreshPending = false
watch(tab, value => { if (value === 'inbox') inboxVisited.value = true })

const option = computed(() => RECRUITMENT_OPTIONS.find(item => item.value === state.value?.mode))
const phaseLabel = computed(() => {
  const view = state.value
  if (!view) return ''
  if (view.phase === 'collect') return { blind_door: '开门盲选中', seat_challenge: '挑战报名中', card_recruitment: '抽卡招募中', flip_recruitment: '翻牌选人中' }[view.mode]
  return { setup: '待开始', offers: '等待邀约回复', review: '回合已揭晓', free: '自由招募', completed: '组队结束' }[view.phase]
})
const tabs = computed<{ key: Tab; label: string }[]>(() => [
  { key: 'stage', label: '当前回合' },
  ...(props.admin && state.value?.cycle ? [{ key: 'monitor' as const, label: '提交看板' }] : []),
  { key: 'teams', label: '队伍阵容' }, { key: 'history', label: '历轮结果' },
  ...(!props.admin && state.value?.chatAvailable ? [{ key: 'inbox' as const, label: '招募私聊' }] : [])
])
const vacancies = computed(() => state.value?.teams.reduce((sum, team) => team.locked ? sum : sum + Math.max(0, team.capacity - team.members.length), 0) || 0)
const progressLabel = { pending: '未提交', progress: '进行中', submitted: '已提交', passed: '已放弃' }
const pending = (status: string) => status === 'pending' || status === 'progress'
const pendingCount = computed(() => state.value?.progress?.filter(row => pending(row.status)).length || 0)
const respondedCount = computed(() => (state.value?.progress?.length || 0) - pendingCount.value)
const shownProgress = computed(() => state.value?.progress?.filter(row => !pendingOnly.value || pending(row.status)) || [])
const followUp = computed(() => state.value?.phase === 'review' || state.value?.phase === 'free')
const configuring = computed(() => state.value?.phase === 'setup' || (followUp.value && configureNext.value))
const captainTeam = computed(() => state.value?.teams.find(team => team.id === state.value?.captainTeamId))
const challengeTeams = computed(() => state.value?.teams.filter(team => !team.locked && team.members.length === team.capacity && team.seatCandidates.length) || [])
const challenges = computed(() => challengeTeams.value.flatMap(team => {
  const playerId = seats.value[team.id]
  return playerId && team.seatCandidates.some(person => person.id === playerId) ? [{ teamId: team.id, playerId }] : []
}))
const validLimit = (value: string | number) => Number.isSafeInteger(Number(value)) && Number(value) > 0
const canStart = computed(() => Boolean(state.value?.canAct && state.value.unassignedCount && state.value.teams.length
  && (state.value.mode === 'seat_challenge' ? state.value.rankReady && challenges.value.length
    : state.value.teams.every(team => team.captain) && validLimit(state.value.mode === 'blind_door' ? doorLimit.value : cardLimit.value))))
const dealingOffers = computed(() => state.value?.mode === 'card_recruitment' && state.value.phase === 'collect')
const advancePrompt = computed(() => [
  pendingCount.value ? `还有 ${pendingCount.value} 项待回应。` : '',
  dealingOffers.value ? '发出后，队长的选择将锁定，收到邀约的选手可以回应。' : '揭晓后，本回合的选择将锁定。'
].join(''))

const playerSelection = computed(() => {
  const view = state.value
  if (!view || view.myTeamId) return null
  if (view.phase === 'offers') return { title: '收到的优先邀约', hint: '你可以接受一个邀约，或全部放弃。',
    submit: '接受此队邀约', pass: '放弃本回合邀约', teams: view.teams.filter(team => view.offerTeams.includes(team.id)) }
  if (view.phase !== 'collect' || view.mode === 'card_recruitment') return null
  if (view.mode === 'seat_challenge') return { title: '选择挑战席',
    hint: view.myRank ? `上一公你排名第 ${view.myRank} 名。每回合可以挑战一位排名低于自己的守席选手。` : '你没有上一公的个人喜爱度排名。',
    submit: '提交挑战', pass: '本回合不挑战',
    teams: view.teams.filter(team => !team.locked && view.myRank && team.challengeRank && view.myRank < team.challengeRank) }
  return { title: '敲哪扇门？', hint: '暗选一位队长，只有互选才会入队。', submit: '提交敲门意向', pass: '本回合不敲门',
    teams: view.teams.filter(team => !team.locked && team.captain && team.members.length < team.capacity) }
})

function teamName(id: string) {
  return state.value?.teams.find(team => team.id === id)?.name || '队伍'
}

function apply(view: RecruitmentState, resetChoices = false) {
  const old = state.value
  const changed = !old || old.phase !== view.phase || old.cycle !== view.cycle || old.mode !== view.mode
  if (resetChoices || changed) {
    myPick.value = view.myPick
    captainPicks.value = [...view.myCaptainPicks]
    myNomination.value = view.myNomination
  }
  if (changed || old?.doorLimit !== view.doorLimit) doorLimit.value = view.doorLimit ?? 2
  if (changed) {
    cardLimit.value = view.cardLimit
    configureNext.value = false
    seats.value = Object.fromEntries(view.teams.map(team => [
      team.id, team.seatCandidates.find(person => person.id === team.challengeSeat?.id)?.id || ''
    ]))
  }
  state.value = view
  if (!tabs.value.some(item => item.key === tab.value)) tab.value = 'stage'
  error.value = ''
}

function toggleCaptainPick(id: string) {
  if (captainPicks.value.includes(id)) captainPicks.value = captainPicks.value.filter(playerId => playerId !== id)
  else captainPicks.value = [...captainPicks.value, id]
}

async function load() {
  if (saving.value) {
    refreshPending = true
    return
  }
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
    const before = state.value?.phase
    const cycle = state.value?.cycle
    const view = await updateRecruitment(props.roundId, { ...action, ...(cycle || state.value?.flip ? { cycle } : {}) })
    apply(view, action.action !== 'draw')
    if (['start', 'repeat', 'advance', 'join', 'finish', 'decide-card'].includes(action.action)) emit('roster-change')
    if (before !== view.phase) tab.value = 'stage'
    MessagePlugin.success('操作已保存')
  } catch (issue) {
    error.value = issue instanceof Error ? issue.message : '保存组队操作失败。'
  } finally {
    saving.value = false
    if (refreshPending) {
      refreshPending = false
      void load()
    }
  }
}

function start() {
  if (!state.value || !canStart.value) return
  void send({
    action: state.value.phase === 'setup' ? 'start' : 'repeat', seats: challenges.value,
    ...(state.value.mode === 'blind_door' ? { doorLimit: Number(doorLimit.value) } : {}),
    ...(state.value.mode === 'card_recruitment' ? { cardLimit: Number(cardLimit.value) } : {})
  })
}

function updateLimit() {
  void send({ action: 'set-door-limit', doorLimit: Number(doorLimit.value) })
}

function submitPick() {
  void send({ action: state.value?.phase === 'offers' ? 'accept' : 'pick', teamId: myPick.value })
}

function advance() {
  const phase = state.value?.phase
  if (phase === 'collect' || phase === 'offers') void send({ action: 'advance', phase })
}

onMounted(load)
useSfRefresh(load, /\/(?:teams\/(?!recruitment\/chat)|captain\/|concurrent\/|season\/|admin\/progress\/)/)
</script>

<style scoped>
.recruitment { --show-accent: #ffd58a; --show-color: #3a2455; display: grid; gap: 13px; margin-block: 14px; }
.recruitment[data-mode='card_recruitment'] { --show-accent: #a7f1df; --show-color: #164b51; }
.recruitment[data-mode='seat_challenge'] { --show-accent: #ffc0af; --show-color: #662d3b; }
.recruit-hero { position: relative; display: flex; align-items: flex-end; justify-content: space-between; gap: 18px; padding: clamp(18px, 4vw, 36px); border-radius: 16px; overflow: hidden; color: #fff; background: radial-gradient(ellipse at 75% -45%, var(--show-color), transparent 70%), linear-gradient(120deg, #121528, var(--show-color)); }
.recruit-hero h2 { font-size: clamp(1.65rem, 3.8vw, 2.65rem); line-height: 1.15; margin: 8px 0; color: #fff; }
.recruit-hero p { margin: 0; max-width: 40ch; line-height: 1.5; color: #faf2fa; }
.recruit-hero .hero-meta { color: var(--show-accent); font-weight: 720; }
.hero-meta span { margin-inline-start: 10px; border: 1px solid #ffffff70; border-radius: 999px; padding: 3px 8px; font-size: .79rem; color: #fff; }
.hero-metrics { display: flex; gap: 7px; margin: 0; flex-wrap: wrap; }
.hero-metrics div { min-width: 66px; padding: 8px 10px; border: 1px solid #ffffff43; background: #080a2642; border-radius: 9px; }
.hero-metrics dt { font-size: .75rem; white-space: nowrap; }
.hero-metrics dd { margin: 1px 0 0; font-size: 1.28rem; font-weight: 750; color: var(--show-accent); }
.recruit-main, .recruit-block { min-width: 0; display: grid; gap: 13px; }
.recruit-block h3, .recruit-block h4, .recruitment p { margin: 0; }
.recruit-block header p { margin-top: 5px; color: var(--ink-muted); }
.recruit-notice { padding: 9px 12px; background: var(--surface-muted); border-radius: 8px; }
.recruit-reveal { display: grid; gap: 10px; padding: 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--accent-soft); }
.recruit-reveal h3 { margin: 0; font-size: 1rem; }
.recruit-reveal article { display: flex; gap: 8px; align-items: center; padding: 9px; border-radius: 8px; background: var(--surface); }
.recruit-reveal small { display: block; color: var(--ink-muted); }
@media (prefers-reduced-motion: no-preference) {
  .recruit-reveal article { animation: reveal-member .28s ease-out both; }
  @keyframes reveal-member { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
}
.recruit-error { color: var(--td-error-color); }
.recruit-actions, .limit-form, .monitor-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.recruit-actions span { color: var(--ink-muted); font-size: .85rem; }
.recruit-block label { display: grid; justify-items: start; gap: 5px; }
.recruit-block input, .recruit-block select { font: inherit; max-width: 100%; padding: 7px 10px; background: var(--surface); color: var(--ink); border: 1px solid var(--line); border-radius: 7px; }
.recruit-block input { width: 110px; }
.limit-form { align-items: end; }
.team-grid, .next-options, .person-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 205px), 1fr)); gap: 8px; }
.person-grid { grid-template-columns: repeat(auto-fill, minmax(min(100%, 134px), 1fr)); }
.team-choice, .person-card, .next-options button, .monitor-filters button { text-align: left; background: var(--surface); color: var(--ink); border: 1px solid var(--line); border-radius: 9px; padding: 10px; cursor: pointer; font: inherit; }
.team-choice, .person-card { display: flex; align-items: center; gap: 8px; }
.team-choice[aria-pressed='true'], .person-card[aria-pressed='true'], .monitor-filters button[aria-pressed='true'] { background: var(--accent-soft); border-color: var(--accent); }
.next-options button { display: grid; gap: 5px; padding: 13px; }
.next-options button:hover:not(:disabled), .team-choice:hover:not(:disabled), .person-card:hover:not(:disabled) { border-color: var(--accent); }
.team-choice small, .next-options span, .recruit-table td small { display: block; color: var(--ink-muted); }
.recruitment button:disabled { opacity: .63; cursor: default; }
.recruit-avatar { display: block; flex: 0 0 30px; width: 30px; height: 30px; border-radius: 50%; overflow: hidden; color: var(--accent); background: var(--accent-soft); }
.pick-order { margin-left: auto; font-size: .81rem; font-weight: 750; color: var(--accent); }
.recruit-table { overflow: auto; }
.recruit-table table { width: 100%; border-collapse: collapse; text-align: left; }
.recruit-table th, .recruit-table td { min-width: 5em; padding: 9px 8px; border-bottom: 1px solid var(--line); }
.submit-status { display: inline-block; white-space: nowrap; border-radius: 999px; padding: 3px 7px; background: var(--surface-muted); }
.submit-status[data-status='submitted'] { color: var(--td-success-color); }
.submit-status[data-status='progress'] { color: var(--td-warning-color); }
.roster-card, .history-round { display: grid; align-content: start; gap: 8px; padding: 13px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-muted); }
.roster-card header, .history-round h4 { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.roster-card header span, .history-round h4 span { font-size: .84rem; color: var(--ink-muted); }
.roster-card progress { width: 100%; height: 7px; accent-color: var(--accent); }
.roster-list { display: grid; gap: 5px; list-style: none; margin: 0; padding: 0; }
.roster-list li { display: flex; align-items: center; gap: 6px; }
.roster-card .t-button { justify-self: start; }
.history-round ul { margin: 0; padding-left: 1.2em; }
.history-round summary { cursor: pointer; color: var(--ink-muted); }
@media (max-width: 620px) {
  .recruit-hero { align-items: flex-start; flex-direction: column; }
  .recruit-table th, .recruit-table td { min-width: auto; padding: 7px 5px; }
}
</style>
