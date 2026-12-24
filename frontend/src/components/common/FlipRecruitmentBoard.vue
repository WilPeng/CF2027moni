<template>
  <section class="flip-board" aria-label="翻牌选人">
    <header class="flip-hero">
      <div>
        <p class="phase-label">{{ phaseLabel }}</p>
        <h2>翻牌选人</h2>
        <p>先翻先抽。每回合从本队翻出的牌里选一人入队，也可以全不选。</p>
      </div>
      <dl class="flip-stats">
        <div><dt>待入队</dt><dd>{{ state.unassignedCount }}</dd></div>
        <div><dt>每次翻牌上限</dt><dd>{{ flip.cardsPerDraw }}</dd></div>
        <div v-if="admin && state.phase === 'collect'"><dt>队伍已完成</dt><dd>{{ decidedCount }}<small> / {{ participatingCount }}</small></dd></div>
      </dl>
    </header>

    <RoundSections v-model="tab" :sections="sections" label="翻牌选人工作区" />
    <p v-if="error" class="flip-error" role="alert">{{ error }}</p>

    <template v-if="tab === 'live'">
      <section v-if="admin" class="round-panel flip-controls">
        <header>
          <h3>{{ state.phase === 'setup' ? '开场设置' : state.phase === 'collect' ? '回合控制' : '回合结果' }}</h3>
          <p v-if="state.phase === 'setup'">可先到意向矩阵查看或代填意向。组队开放后即可发牌。</p>
          <p v-else-if="state.phase === 'collect'">下方可以代每位队长翻牌、确认入队或放弃。</p>
          <p v-else-if="state.phase === 'completed'">组队已结束，阵容可在名单中查看。</p>
          <p v-else>本回合 {{ state.results.length }} 人入队<span v-if="state.unassignedCount">，还有 {{ state.unassignedCount }} 人待入队</span>。</p>
        </header>
        <p v-if="!state.released && state.phase !== 'completed'" class="flip-note">请在并发行动开放组队后开始或继续翻牌。</p>
        <form v-if="canConfigure" class="flip-actions" @submit.prevent="emit('action', { action: 'set-cards-per-draw', cardsPerDraw: Number(cardCount) })">
          <label class="flip-field">每队一次翻几张
            <input v-model.number="cardCount" type="number" min="1" step="1" :disabled="busy || !canSetCount" />
          </label>
          <t-button v-if="state.phase === 'collect'" type="submit" variant="outline"
            :disabled="!canSetCount || !validCount || busy || Number(cardCount) === flip.cardsPerDraw">保存数量</t-button>
          <t-button v-else theme="primary" :disabled="!state.canAct || !ready || !validCount || busy"
            @click="emit('action', { action: state.phase === 'setup' ? 'start' : 'repeat', cardsPerDraw: Number(cardCount) })">
            {{ state.phase === 'setup' ? (state.unassignedCount ? '开始第 1 回合' : '确认现有阵容') : '开启下一回合' }}
          </t-button>
          <t-button v-if="state.phase === 'setup'" type="submit" variant="outline"
            :disabled="!canSetCount || !validCount || busy || Number(cardCount) === flip.cardsPerDraw">保存数量</t-button>
          <t-button v-if="state.phase === 'setup'" variant="text" @click="emit('manage-roster')">配置队伍与队长</t-button>
        </form>
        <p v-if="state.phase === 'setup' && !ready" class="flip-note">请先为每支队伍指定队长。</p>
        <p v-if="state.phase === 'collect'" class="flip-note">调整张数后，下一个点击翻牌的队长使用新数量。</p>
        <t-button v-if="state.phase === 'review' && !state.unassignedCount" theme="primary"
          :disabled="!state.canAct || busy" @click="emit('action', { action: 'finish', autoFill: false })">结束组队</t-button>
      </section>

      <p v-if="!admin && state.myTeamId" class="round-panel flip-note">你在 <strong>{{ teamName(state.myTeamId) }}</strong>。</p>

      <section v-if="!admin && flip.myIntentions" class="round-panel flip-controls">
        <header><h3>我的入队意向</h3>
          <p>每位队长的初始意向独立抽取，想加入的概率是 2/3。修改即时保存，影响此后翻出的牌。</p>
        </header>
        <p v-if="!captainTeams.length">队长确定后即可设置意向。</p>
        <div v-else class="intention-grid">
          <div v-for="team in captainTeams" :key="team.id" class="intention-card">
            <span class="flip-avatar"><UserAvatar :name="team.captain?.name" :avatar="team.captain?.avatar" /></span>
            <div><strong>{{ team.captain?.name }}</strong><small>{{ team.name }}</small></div>
            <button type="button" class="intention-toggle" :data-willing="flip.myIntentions[team.id]"
              :aria-label="team.name + '入队意向'" :aria-pressed="flip.myIntentions[team.id] === true"
              :disabled="!flip.canEditIntentions || busy"
              @click="setIntention(team.id, !flip.myIntentions[team.id])">{{ intentionLabel(flip.myIntentions[team.id]) }}</button>
          </div>
        </div>
        <t-popconfirm v-if="captainTeams.length && flip.canEditIntentions" content="按 2/3 概率重新随机所有队长的入队意向？"
          @confirm="emit('action', { action: 'randomize-intentions' })">
          <t-button variant="outline" :disabled="busy">随机重设我的意向</t-button>
        </t-popconfirm>
        <p v-if="state.phase === 'collect'" class="flip-note">队长确认选人后，入队结果会立即更新。</p>
      </section>

      <section v-if="flip.hands.length" class="flip-tables" aria-label="队长牌桌">
        <div v-for="hand in flip.hands" :key="state.cycle + ':' + hand.teamId" class="round-panel flip-table">
          <header class="hand-head">
            <div class="table-identity">
              <span class="flip-avatar"><UserAvatar :name="teamById[hand.teamId]?.captain?.name" :avatar="teamById[hand.teamId]?.captain?.avatar" /></span>
              <div><h3>{{ teamName(hand.teamId) }}</h3><p>{{ teamById[hand.teamId]?.captain?.name || '待指定队长' }} · {{ teamById[hand.teamId]?.members.length }}/{{ teamById[hand.teamId]?.capacity }} 人</p></div>
            </div>
            <span class="hand-status" :data-status="hand.status">{{ handLabel(hand) }}</span>
          </header>
          <div v-if="hand.order" class="deal-summary">
            <span>第 {{ hand.order }} 位翻牌</span><strong>{{ hand.cards.length }} 张候选</strong>
          </div>
          <p v-else-if="admin && hand.available !== undefined" class="flip-note">当前候选池 {{ hand.available }} 人</p>

          <div v-if="hand.cards.length" class="card-grid">
            <button v-for="person in hand.cards" :key="person.id" class="candidate-card" type="button"
              :class="{ 'is-picked': person.id === pickedId(hand) }"
              :aria-pressed="person.id === pickedId(hand)"
              :disabled="!hand.canDecide || !state.canAct || busy"
              @click="picks[hand.teamId] = picks[hand.teamId] === person.id ? '' : person.id">
              <span class="flip-avatar"><UserAvatar :name="person.name" :avatar="person.avatar" /></span>
              <strong>{{ person.name }}</strong>
              <small v-if="hand.selectedId === person.id">已入队</small>
              <small v-else-if="hand.canDecide">{{ picks[hand.teamId] === person.id ? '已选中' : '可选择' }}</small>
            </button>
          </div>
          <div v-else-if="hand.canDraw" class="card-backs" aria-hidden="true">
            <span v-for="card in Math.min(flip.cardsPerDraw, 5)" :key="card">✦</span>
          </div>
          <p v-else-if="hand.order" class="flip-note">翻牌时没有符合条件的剩余选手。</p>
          <p v-else-if="!admin" class="flip-note">{{ state.phase === 'setup' ? '等待管理员开始第一回合。' : '本队当前没有可操作的招募席位。' }}</p>

          <div v-if="hand.canDraw || hand.canDecide" class="flip-actions">
            <t-button v-if="hand.canDraw" theme="primary" :disabled="!state.canAct || busy"
              @click="emit('action', { action: 'draw-cards', teamId: hand.teamId })">
              {{ admin ? '代翻牌' : '翻牌' }}（最多 {{ flip.cardsPerDraw }} 张）
            </t-button>
            <template v-else>
              <t-button v-if="hand.cards.length" theme="primary" :disabled="!state.canAct || !picks[hand.teamId] || busy"
                @click="decide(hand, picks[hand.teamId] || '')">{{ admin ? '代确认入队' : '确认入队' }}</t-button>
              <t-popconfirm v-if="hand.cards.length" content="本回合全不选？这批牌到下一回合才会回到候选池。" @confirm="decide(hand, '')">
                <t-button variant="outline" :disabled="!state.canAct || busy">{{ admin ? '代放弃' : '全不选' }}</t-button>
              </t-popconfirm>
              <t-button v-else variant="outline" :disabled="!state.canAct || busy" @click="decide(hand, '')">确认跳过</t-button>
            </template>
          </div>
        </div>
      </section>
    </template>

    <section v-else-if="tab === 'intentions' && admin" class="round-panel flip-controls">
      <header><h3>入队意向矩阵</h3><p>点按单元格可代选手修改意向，已翻出的牌保持抽出时的结果。</p></header>
      <div class="flip-actions">
        <label class="flip-field">搜索选手 <input v-model.trim="search" type="search" placeholder="输入选手姓名" /></label>
        <label class="flip-filter"><input v-model="unassignedOnly" type="checkbox" /> 仅看待入队</label>
      </div>
      <p v-if="!captainTeams.length" class="flip-note">设置队长后会生成入队意向。</p>
      <div v-else class="intention-table">
        <table>
          <thead><tr><th scope="col">选手</th>
            <th v-for="team in captainTeams" :key="team.id" scope="col">{{ team.captain?.name }}<small>{{ team.name }}</small></th>
            <th scope="col">代操作</th>
          </tr></thead>
          <tbody>
            <tr v-for="row in filteredIntentions" :key="row.player.id">
              <th scope="row"><strong>{{ row.player.name }}</strong><small>{{ row.assigned ? '已入队' : '待入队' }}</small></th>
              <td v-for="team in captainTeams" :key="team.id">
                <button type="button" class="intention-toggle" :data-willing="row.teams[team.id]"
                  :aria-label="row.player.name + '对' + team.name + '的入队意向'" :aria-pressed="row.teams[team.id] === true"
                  :disabled="!flip.canEditIntentions || busy"
                  @click="setIntention(team.id, !row.teams[team.id], row.player.id)">{{ intentionLabel(row.teams[team.id]) }}</button>
              </td>
              <td><t-popconfirm :content="'随机重设' + row.player.name + '对所有队长的意向？'"
                @confirm="emit('action', { action: 'randomize-intentions', targetPlayerId: row.player.id })">
                <t-button size="small" variant="outline" :disabled="!flip.canEditIntentions || busy">随机重设</t-button>
              </t-popconfirm></td>
            </tr>
          </tbody>
        </table>
        <p v-if="!filteredIntentions.length" class="flip-note">没有符合筛选条件的选手。</p>
      </div>
    </section>

    <section v-else-if="tab === 'roster'" class="round-panel flip-controls">
      <header><h3>队伍阵容</h3><p>队长确认后立即更新。</p></header>
      <div class="intention-grid">
        <article v-for="team in state.teams" :key="team.id" class="roster-card">
          <div class="hand-head"><h4>{{ team.name }}</h4><small>{{ team.members.length }}/{{ team.capacity }} 人</small></div>
          <progress :max="team.capacity" :value="team.members.length" :aria-label="team.name + '席位占用'" />
          <ul v-if="team.members.length">
            <li v-for="person in team.members" :key="person.id">
              <span class="flip-avatar"><UserAvatar :name="person.name" :avatar="person.avatar" /></span>
              {{ person.name }}<small v-if="person.id === team.captain?.id">队长</small>
            </li>
          </ul>
          <p v-else>等待入队</p>
        </article>
      </div>
      <h3>入队记录</h3>
      <div v-if="state.phase === 'collect' && state.results.length" class="roster-card">
        <h4>第 {{ state.cycle }} 回合 · 进行中</h4>
        <ul><li v-for="result in state.results" :key="result.player.id">{{ result.player.name }} 加入 {{ teamName(result.teamId) }}</li></ul>
      </div>
      <div v-for="entry in [...state.history].reverse()" :key="entry.cycle" class="roster-card">
        <h4>第 {{ entry.cycle }} 回合 · {{ entry.results.length }} 人入队</h4>
        <ul v-if="entry.results.length"><li v-for="result in entry.results" :key="result.player.id">{{ result.player.name }} 加入 {{ teamName(result.teamId) }}</li></ul>
        <p v-else>本回合无人新入队。</p>
      </div>
      <p v-if="!state.history.length && !state.results.length">暂无入队记录。</p>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { FlipHand, FlipRecruitment, RecruitmentAction, RecruitmentState } from '../../types/recruitment'
import RoundSections from './RoundSections.vue'
import UserAvatar from './UserAvatar.vue'

const props = defineProps<{ state: RecruitmentState; flip: FlipRecruitment; admin?: boolean; busy: boolean; error: string }>()
const emit = defineEmits<{ action: [action: RecruitmentAction]; 'manage-roster': [] }>()
type Tab = 'live' | 'intentions' | 'roster'
const tab = ref<Tab>('live')
const sections = computed<{ key: Tab; label: string }[]>(() => [
  { key: 'live', label: props.admin || !props.flip.myIntentions ? '翻牌现场' : '我的意向' },
  ...(props.admin ? [{ key: 'intentions' as const, label: '意向矩阵' }] : []),
  { key: 'roster', label: '阵容与记录' }
])
const search = ref('')
const unassignedOnly = ref(false)
const picks = ref<Record<string, string>>({})
const cardCount = ref<number | string>(props.flip.cardsPerDraw)
watch(() => props.flip.cardsPerDraw, count => { cardCount.value = count })
watch(() => props.state.cycle, () => { picks.value = {} })

const teamById = computed(() => Object.fromEntries(props.state.teams.map(team => [team.id, team])))
const captainTeams = computed(() => props.state.teams.filter(team => team.captain))
const ready = computed(() => props.state.teams.length > 0 && captainTeams.value.length === props.state.teams.length)
const validCount = computed(() => Number.isSafeInteger(Number(cardCount.value)) && Number(cardCount.value) > 0)
const canConfigure = computed(() => ['setup', 'collect'].includes(props.state.phase)
  || (props.state.phase === 'review' && props.state.unassignedCount > 0))
const canSetCount = computed(() => props.state.phase === 'setup' ? props.flip.canEditIntentions : props.state.canAct)
const decidedCount = computed(() => props.flip.hands.filter(hand => hand.status === 'selected' || hand.status === 'passed').length)
const participatingCount = computed(() => props.flip.hands.filter(hand => hand.status !== 'inactive').length)
const phaseLabel = computed(() => {
  const { phase, cycle, released } = props.state
  if (phase === 'setup') return '开场准备'
  if (phase === 'completed') return '组队结束'
  if (!released) return `第 ${cycle} 回合 · 暂停`
  return `第 ${cycle} 回合 · ${phase === 'collect' ? '翻牌进行中' : '已结束'}`
})
const filteredIntentions = computed(() => (props.flip.intentions || []).filter(row =>
  (!unassignedOnly.value || !row.assigned) && row.player.name.toLowerCase().includes(search.value.toLowerCase())))

const teamName = (id: string) => teamById.value[id]?.name || '队伍'
const intentionLabel = (value: boolean | undefined) => value === undefined ? '待生成' : value ? '想加入' : '不加入'
const pickedId = (hand: FlipHand) => hand.selectedId || (hand.canDecide ? picks.value[hand.teamId] : undefined)
const handLabel = (hand: FlipHand) => {
  if (props.state.phase === 'setup' && hand.status !== 'inactive') return '待开场'
  if (props.state.phase !== 'collect' && hand.status === 'waiting') return '未翻牌'
  if (props.state.phase !== 'collect' && hand.status === 'drawn') return '未选择'
  return { waiting: '待翻牌', drawn: '待选择', selected: '已选人', passed: '已放弃', inactive: '暂不可招募' }[hand.status]
}

function setIntention(teamId: string, willing: boolean, targetPlayerId?: string) {
  emit('action', { action: 'set-intention', teamId, willing, targetPlayerId })
}

function decide(hand: FlipHand, playerId: string) {
  emit('action', { action: 'decide-card', teamId: hand.teamId, playerId })
}
</script>

<style scoped>
.flip-board { display: grid; gap: 14px; min-width: 0; margin-block: 14px; --flip-gold: #f2d189; --flip-deep: #162c2a; }
.flip-hero { position: relative; display: flex; justify-content: space-between; align-items: flex-end; flex-wrap: wrap; gap: 24px; padding: clamp(20px, 5vw, 40px); border-radius: 16px; background: radial-gradient(ellipse at 88% 90%, #366654, transparent 75%), linear-gradient(115deg, #132525, #235248); color: #fffaf0; overflow: hidden; }
.flip-hero h2 { font-size: clamp(2rem, 5vw, 3.35rem); line-height: 1.12; color: inherit; margin: 8px 0; }
.flip-hero p { color: #e6eee6; margin: 0; max-width: 37ch; line-height: 1.5; }
.flip-hero .phase-label { display: inline-block; border: 1px solid #f2d1896e; border-radius: 999px; padding: 3px 11px; color: var(--flip-gold); font-weight: 700; font-size: .82rem; }
.flip-stats { display: flex; flex-wrap: wrap; gap: 8px; margin: 0; }
.flip-stats div { padding: 8px 12px; min-width: 62px; border: 1px solid #f2d18954; border-radius: 10px; background: #14292490; }
.flip-stats dt { font-size: .78rem; }
.flip-stats dd { color: var(--flip-gold); font-size: 1.55rem; font-weight: 750; margin: 0; font-variant-numeric: tabular-nums; }
.flip-stats small { font-size: .72em; }
.flip-controls, .flip-table { display: grid; gap: 12px; min-width: 0; align-content: start; }
.flip-controls > .t-button { justify-self: start; }
.flip-board h3, .flip-board h4, .flip-board p { margin: 0; }
.flip-controls header p { margin-top: 6px; color: var(--ink-muted); }
.flip-error { padding: 10px 12px; border: 1px solid var(--td-error-color); border-radius: 8px; color: var(--td-error-color); }
.flip-note { color: var(--ink-muted); }
.flip-actions { display: flex; flex-wrap: wrap; gap: 9px; align-items: center; }
.flip-field, .flip-filter { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.flip-field input { border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; padding: 6px 9px; width: min(100%, 12em); }
.flip-field input[type='number'] { width: 5.5em; }
.flip-tables { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr)); gap: 12px; }
.flip-table { border-top: 3px solid #478775; }
.hand-head, .deal-summary { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.table-identity { display: flex; align-items: center; gap: 9px; min-width: 0; overflow-wrap: anywhere; }
.table-identity p, .deal-summary { color: var(--ink-muted); font-size: .84rem; }
.hand-status { background: var(--surface-muted); border-radius: 999px; padding: 4px 10px; font-size: .8rem; font-weight: 700; }
.hand-status[data-status='drawn'], .hand-status[data-status='waiting'] { color: var(--accent); background: var(--accent-soft); }
.hand-status[data-status='selected'] { background: #dceee0; color: #20553b; }
.card-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 88px), 1fr)); gap: 8px; }
.card-backs { display: flex; flex-wrap: wrap; gap: 8px; }
.card-backs span { display: grid; place-items: center; width: 52px; height: 66px; color: var(--flip-gold); background: repeating-linear-gradient(45deg, #244940, #244940 6px, #2b534a 6px, #2b534a 8px); box-shadow: inset 0 0 0 4px #254940, inset 0 0 0 5px #f2d18984; border-radius: 8px; font-size: 1.4rem; }
.candidate-card { display: grid; justify-items: center; align-content: center; gap: 5px; min-height: 112px; padding: 9px 6px; color: #fffaf0; background: linear-gradient(145deg, #214a40, var(--flip-deep)); border: 1px solid #42715f; border-radius: 10px; font: inherit; text-align: center; overflow-wrap: anywhere; }
.candidate-card:not(:disabled), .intention-toggle:not(:disabled) { cursor: pointer; }
.candidate-card.is-picked, .candidate-card:hover:not(:disabled) { border-color: var(--flip-gold); box-shadow: inset 0 0 0 1px var(--flip-gold); }
.candidate-card small { color: var(--flip-gold); }
.flip-avatar { display: inline-flex; width: 34px; height: 34px; flex: 0 0 34px; border-radius: 50%; overflow: hidden; background: var(--accent-soft); color: var(--accent); }
.candidate-card .flip-avatar { background: #f2d1892c; color: var(--flip-gold); width: 44px; height: 44px; }
.intention-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 235px), 1fr)); gap: 8px; }
.intention-card, .roster-card { padding: 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-muted); }
.intention-card { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.intention-card div { flex: 1; min-width: 54px; overflow-wrap: anywhere; }
.intention-card small, .intention-table small { display: block; color: var(--ink-muted); font-size: .82rem; }
.intention-toggle { border-radius: 99px; border: 1px solid var(--line); background: var(--surface); color: var(--ink); padding: 5px 9px; font: inherit; font-size: .83rem; font-weight: 700; white-space: nowrap; }
.intention-toggle[data-willing='true'] { background: #dceee0; border-color: #9cbeaa; color: #20553b; }
.intention-table { overflow: auto; }
.intention-table table { width: 100%; text-align: left; border-collapse: separate; border-spacing: 0; }
.intention-table th, .intention-table td { min-width: 5rem; border-bottom: 1px solid var(--line); padding: 8px 10px; }
.intention-table tr > :first-child { position: sticky; left: 0; z-index: 1; background: var(--surface); }
.roster-card { display: grid; gap: 8px; align-content: start; }
.roster-card progress { width: 100%; height: 8px; accent-color: #478775; }
.roster-card ul { list-style: none; display: grid; gap: 6px; margin: 0; padding: 0; }
.roster-card li { display: flex; align-items: center; gap: 7px; }
.roster-card small { color: var(--ink-muted); }
@media (prefers-reduced-motion: no-preference) {
  .candidate-card { animation: flip-reveal .38s ease-out both; }
  @keyframes flip-reveal { from { opacity: .35; transform: perspective(350px) rotateY(57deg); } to { opacity: 1; transform: perspective(350px) rotateY(0); } }
}
</style>
