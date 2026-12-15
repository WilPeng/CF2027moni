<template>
  <section ref="workspaceRoot" class="round-stack">
    <t-alert v-if="error" theme="error" :message="error" />
    <t-loading v-if="!plan && loading" text="正在读取淘汰工作区…" />
    <template v-if="plan">
      <RoundSections :model-value="workspace" :sections="workspaceSections" label="舞台与淘汰流程"
        @update:model-value="selectWorkspace" />
      <section v-show="workspace === 'rules'" class="round-panel" data-workspace-panel="rules">
        <div class="round-panel-head">
          <div>
            <h2 tabindex="-1">团内淘汰与内投</h2>
            <p>按团秀或公演总分锁定垫底团的淘汰名额。已获公演安全资格的选手保留安全资格。</p>
          </div>
          <t-button v-if="workspaceSections.some(section => section.key === 'control')"
            variant="outline" @click="selectWorkspace('control')">前往舞台控制</t-button>
        </div>
        <div v-if="!plan.phase" class="rule-entry">
          <div>
            <strong>开启本轮后可设置赛制和内投</strong>
            <p v-if="editable">开启后会暂停尚未公开的个人喜爱度揭晓，直到确认最终淘汰名单。</p>
            <p v-else>请先完成公演揭晓，再从「公演 → 淘汰交接」进入本轮淘汰。</p>
          </div>
          <t-button v-if="editable" theme="primary" :loading="busy" @click="startWorkspace('rules')">开启并设置规则</t-button>
          <router-link v-else :to="handoffLink">前往淘汰交接</router-link>
        </div>
        <div v-else-if="editable && plan.phase === 'arranging'" class="rule-editor">
          <form class="rule-fields" @submit.prevent="saveRule">
            <label>垫底依据
              <select ref="metricField" v-model="metric" :disabled="busy" @change="chooseBottomTeam">
                <option value="team_show" :disabled="!plan.bottomTeams.team_show.length">团秀得分</option>
                <option value="overall" :disabled="!plan.bottomTeams.overall.length">公演总分</option>
              </select>
            </label>
            <label>锁定团
              <select v-model="editingTeam" :disabled="busy">
                <option value="" disabled>{{ bottomTeams.length ? '请选择垫底团' : '此榜单暂无可用成绩' }}</option>
                <option v-for="team in bottomTeams" :key="team.teamId" :value="team.teamId">{{ team.name }}</option>
              </select>
            </label>
            <label>淘汰名额
              <input v-model.number="quota" type="number" min="1" step="1" :disabled="busy" required />
            </label>
            <label>淘汰方式
              <select v-model="method" :disabled="busy" aria-describedby="ballot-help">
                <option v-for="(label, value) in methods" :key="value" :value="value">{{ label }}</option>
              </select>
            </label>
            <t-button type="submit" theme="primary" :loading="busy" :disabled="!editingTeam || formLocked">
              保存锁定规则
            </t-button>
          </form>
          <p v-if="formLocked">该团已开启内投或已安排上台，规则已锁定。</p>
          <p v-else-if="bottomTeams.length > 1">榜单垫底并列，请选择适用队伍。</p>
          <p id="ballot-help">要让团员投票，请选择「团内投票淘汰」，保存后点「开启内投淘汰」。</p>
        </div>
        <p v-else-if="plan.phase !== 'arranging'">本轮舞台结果已确认，赛制和内投记录可在此查看。</p>
        <p v-else>进入本轮淘汰环节后可修改团内赛制。</p>

        <article v-for="rule in plan.rules" :key="rule.teamId" :data-team-rule="rule.teamId" class="rule-card">
          <div class="rule-card-head">
            <div>
              <h3 tabindex="-1">{{ rule.teamName }}</h3>
              <p>{{ rule.metric === 'team_show' ? '团秀' : '总分' }}垫底 · 锁定 {{ rule.quota }} 个淘汰名额 · {{ methods[rule.method] }}</p>
            </div>
            <t-tag v-if="rule.stageId" theme="success" variant="light">已安排整团上台</t-tag>
            <t-tag v-else-if="rule.method === 'ballot'" variant="light"
              :theme="rule.voteStatus === 'open' ? 'warning' : 'default'">{{ voteStatusLabels[rule.voteStatus] }}</t-tag>
          </div>
          <div v-if="rule.voteStatus === 'closed'" class="rule-tally">
            内投结果 · {{ rule.members.filter(member => member.playerId in rule.counts)
              .map(member => member.playerName + ' ' + rule.counts[member.playerId] + ' 票').join('、') }}
          </div>
          <template v-if="!rule.stageId && editable && plan.phase === 'arranging'">
            <div class="rule-actions">
              <t-button v-if="rule.method === 'ballot' && rule.voteStatus === 'pending'" theme="primary" :disabled="busy"
                data-open-vote @click="change({ action: 'openVote', teamId: rule.teamId })">开启内投淘汰</t-button>
              <template v-if="rule.voteStatus === 'open'">
                <span>已投 {{ rule.submitted }} / {{ rule.voters.length }} 人，团员可在本轮「舞台与淘汰」投票。</span>
                <t-button :disabled="busy || rule.submitted < rule.voters.length"
                  @click="change({ action: 'closeVote', teamId: rule.teamId })">截止并计票</t-button>
              </template>
              <t-button v-if="rule.voteStatus === 'pending'" variant="text" :disabled="busy"
                @click="editRule(rule)">编辑</t-button>
              <t-popconfirm v-if="rule.voteStatus === 'pending'" content="移除这条锁定名额规则？"
                @confirm="change({ action: 'removeRule', teamId: rule.teamId })">
                <t-button theme="danger" variant="text" :disabled="busy">移除</t-button>
              </t-popconfirm>
            </div>
            <details>
              <summary>预排全团揭晓顺序</summary>
              <p>默认先揭晓安全团员，再揭晓暂别团员。也可在上台前保存自定顺序。</p>
              <ol class="team-order">
                <li v-for="(id, index) in orderDraft[rule.teamId]" :key="id">
                  <span>{{ names(rule, [id]) }}</span>
                  <t-button size="small" variant="text" :disabled="busy || index === 0"
                    @click="moveTeamMember(rule.teamId, index, -1)">上移</t-button>
                  <t-button size="small" variant="text" :disabled="busy || index === rule.members.length - 1"
                    @click="moveTeamMember(rule.teamId, index, 1)">下移</t-button>
                </li>
              </ol>
              <div class="rule-actions">
                <t-button size="small" variant="outline" :disabled="busy"
                  @click="change({ action: 'saveOrder', teamId: rule.teamId, order: orderDraft[rule.teamId] })">保存自定顺序</t-button>
                <t-button size="small" variant="text" :disabled="busy || !rule.order?.length"
                  @click="change({ action: 'saveOrder', teamId: rule.teamId, order: [] })">恢复默认顺序</t-button>
              </div>
            </details>
            <template v-if="rule.resolution">
              <p v-if="rule.resolution.fixed.length">按规则淘汰 · {{ names(rule, rule.resolution.fixed) }}</p>
              <fieldset v-if="rule.resolution.missing" :disabled="busy">
                <legend>{{ rule.method === 'manual' ? '指定淘汰' : '喜爱度仍相同，裁定淘汰' }} {{ rule.resolution.missing }} 人</legend>
                <label v-for="id in rule.resolution.tied" :key="id">
                  <input v-model="selection[rule.teamId]" type="checkbox" :value="id"
                    :disabled="!selection[rule.teamId]?.includes(id) && selection[rule.teamId]?.length >= rule.resolution.missing" />
                  {{ names(rule, [id]) }}
                </label>
              </fieldset>
              <div class="rule-actions">
                <t-popconfirm :content="`让「${rule.teamName}」全团 ${rule.members.length} 人上台？确认后可调整揭晓顺序。`"
                  @confirm="openTeam(rule)">
                  <t-button theme="primary" :disabled="busy || stageLive || (selection[rule.teamId]?.length ?? 0) !== rule.resolution.missing">
                    整团上台
                  </t-button>
                </t-popconfirm>
                <span v-if="stageLive">当前舞台揭晓完成后可上台</span>
              </div>
            </template>
          </template>
        </article>
      </section>

      <section v-if="!plan.phase" v-show="workspace === 'control'" class="round-panel" data-workspace-panel="control">
        <h2 tabindex="-1">开启舞台与淘汰</h2>
        <p>可以安排个人上台，也可以先为垫底团锁定淘汰名额并开启内投。</p>
        <div class="rule-actions">
          <t-button v-if="editable" theme="primary" :loading="busy" @click="startWorkspace('control')">开启舞台控制</t-button>
          <router-link v-else :to="handoffLink">前往淘汰交接</router-link>
          <t-button variant="outline" @click="selectWorkspace('rules')">设置团内淘汰与内投</t-button>
        </div>
      </section>
      <section v-if="plan.phase && (plan.phase === 'arranging' || reveal?.stages?.length)" v-show="workspace === 'control'"
        class="round-panel stage-workspace" data-workspace-panel="control">
        <div class="round-panel-head">
          <div>
            <h2 tabindex="-1">舞台控制</h2>
            <p v-if="plan.phase === 'arranging'">团内淘汰规则 {{ plan.rules.length }} 条，内投进行中 {{ openBallotCount }} 团</p>
          </div>
          <t-button variant="outline" @click="selectWorkspace('rules')">团内淘汰与内投</t-button>
        </div>
        <AudienceStageControl :round-id="roundId" :stages="reveal?.stages ?? []" :rankings="rankings"
          :theme="reveal?.stageTheme" :publish-allowed="plan.phase === 'arranging'"
          :released="plan.phase !== 'arranging'" :disabled="!editable || busy"
          :reserved-ids="reservedIds" @update="setReveal" @refresh="refresh" @review-results="selectWorkspace('results')" />
      </section>

      <section v-if="plan.phase" v-show="workspace === 'results'" class="round-panel" data-workspace-panel="results">
        <div class="round-panel-head">
          <div>
            <h2 tabindex="-1">{{ plan.phase === 'confirmed' ? '淘汰名单已确认' : '确认淘汰名单' }}</h2>
            <p v-if="plan.phase === 'arranging'">舞台结果确认后，暂别选手正式淘汰，危险选手可参加 PK。没有危险选手也可结束本轮淘汰。</p>
            <p v-else-if="plan.phase === 'applying'">舞台结果正在写入。若上次操作中断，可重试确认。</p>
            <p v-else-if="plan.phase === 'pk'">可在现场 PK 处理危险队列，也可直接确认现有淘汰名单，队列剩余选手晋级。</p>
            <p v-else>可以继续本轮个人喜爱度揭晓。</p>
          </div>
          <div class="rule-actions">
            <t-popconfirm v-if="editable && (plan.phase === 'arranging' || plan.phase === 'applying')"
              content="将已揭晓的暂别与危险结果写入正式名单？" @confirm="change({ action: 'apply' })">
              <t-button theme="primary" :loading="busy" :disabled="stageLive || plan.rules.some(rule => !rule.stageId)">
                确认舞台结果
              </t-button>
            </t-popconfirm>
            <template v-else-if="plan.phase === 'pk' && editable">
              <t-button v-if="queueSize || pendingPk" variant="outline" @click="emit('openPk')">前往现场 PK</t-button>
              <t-popconfirm :content="queueSize ? `确认淘汰名单？危险队列剩余 ${queueSize} 人将晋级。` : '确认本轮最终淘汰名单？'"
                @confirm="change({ action: 'finish' })">
                <t-button theme="primary" :loading="busy" :disabled="pendingPk">确认淘汰名单</t-button>
              </t-popconfirm>
            </template>
            <router-link v-else-if="plan.phase === 'confirmed'" :to="rankingLink">前往个人喜爱度揭晓</router-link>
          </div>
        </div>
        <div v-if="plan.phase === 'arranging' && (stageLive || plan.rules.some(rule => !rule.stageId))" class="result-blockers">
          <div v-if="stageLive">
            <span>还有一场舞台正在揭晓。</span>
            <t-button variant="text" @click="selectWorkspace('control')">继续现场揭晓</t-button>
          </div>
          <div v-if="plan.rules.some(rule => !rule.stageId)">
            <span>还有锁定淘汰名额的团尚未上台。</span>
            <t-button variant="text" @click="selectWorkspace('rules')">前往团内淘汰与内投</t-button>
          </div>
        </div>
        <p v-if="plan.phase === 'pk' && pendingPk">请先裁定或撤回进行中的 PK。</p>
        <p v-if="(plan.phase === 'pk' || plan.phase === 'confirmed') && eliminatedNames.length">
          本轮淘汰 · {{ eliminatedNames.join('、') }}
        </p>
      </section>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import AudienceStageControl from './AudienceStageControl.vue'
import RoundSections from '../common/RoundSections.vue'
import { getAudienceReveal, getAudienceVoteRanking } from '../../services/api'
import { getEliminationPlan, runAudienceStage, updateEliminationPlan } from '../../services/audienceStageService'
import { useSfRefresh } from '../../composables/useSfRefresh'
import type { EliminationMethod, EliminationMetric, EliminationPhase, EliminationPlan, EliminationPlanAction, EliminationRule } from '../../types/elimination'
import type { AudienceRevealState, AudienceVoteRankingItem } from '../../types/performance'

const props = defineProps<{
  roundId: string
  editable: boolean
  queueSize: number
  pendingPk: boolean
  eliminatedNames: string[]
  rankingLink: RouteLocationRaw
  handoffLink: RouteLocationRaw
  preferRules?: boolean
}>()
const emit = defineEmits<{ phase: [phase: EliminationPhase | null]; change: []; openPk: [] }>()
type Workspace = 'rules' | 'control' | 'results'
const workspace = ref<Workspace>(props.preferRules ? 'rules' : 'control')
const workspaceRoot = ref<HTMLElement | null>(null)
const metricField = ref<HTMLSelectElement | null>(null)
const plan = ref<EliminationPlan | null>(null)
const reveal = ref<AudienceRevealState | null>(null)
const rankings = ref<AudienceVoteRankingItem[]>([])
const loading = ref(true)
const busy = ref(false)
const error = ref('')
const metric = ref<EliminationMetric>('team_show')
const method = ref<EliminationMethod>('popularity')
const quota = ref(1)
const editingTeam = ref('')
const selection = ref<Record<string, string[]>>({})
const orderDraft = ref<Record<string, string[]>>({})
const methods = { popularity: '个人喜爱度最低', ballot: '团内投票淘汰', manual: '管理员指定' }
const voteStatusLabels = { pending: '内投待开启', open: '内投进行中', closed: '内投已计票' }
const bottomTeams = computed(() => plan.value?.teams.filter(team => plan.value?.bottomTeams[metric.value].includes(team.teamId)) ?? [])
const editTarget = computed(() => plan.value?.rules.find(rule => rule.teamId === editingTeam.value))
const formLocked = computed(() => !!editTarget.value && (editTarget.value.voteStatus !== 'pending' || !!editTarget.value.stageId))
const openBallotCount = computed(() => plan.value?.rules.filter(rule => rule.voteStatus === 'open').length ?? 0)
const stageLive = computed(() => !!reveal.value?.stage && reveal.value.stage.revealedCount < reveal.value.stage.players.length)
const reservedIds = computed(() => plan.value?.rules.flatMap(rule => rule.members.map(member => member.playerId)) ?? [])
const workspaceSections = computed<{ key: Workspace; label: string }[]>(() => [
  { key: 'rules', label: '团内淘汰与内投' },
  ...(!plan.value?.phase || plan.value.phase === 'arranging' || reveal.value?.stages?.length
    ? [{ key: 'control' as const, label: '舞台控制' }] : []),
  ...(plan.value?.phase ? [{ key: 'results' as const, label: '淘汰确认' }] : [])
])
let request = 0

async function selectWorkspace(next: Workspace) {
  if (!workspaceSections.value.some(section => section.key === next)) return
  workspace.value = next
  await nextTick()
  workspaceRoot.value?.querySelector<HTMLElement>(`[data-workspace-panel="${next}"] h2`)?.focus()
}

function setPlan(value: EliminationPlan) {
  const previousPhase = plan.value?.phase
  const oldRules = plan.value?.rules ?? []
  const updated: Record<string, string[]> = {}
  const orders: Record<string, string[]> = {}
  for (const rule of value.rules) {
    updated[rule.teamId] = (selection.value[rule.teamId] ?? []).filter(id => rule.resolution?.tied.includes(id))
    const previous = oldRules.find(item => item.teamId === rule.teamId)
    if (JSON.stringify([previous?.order, previous?.members]) === JSON.stringify([rule.order, rule.members]) && orderDraft.value[rule.teamId]) {
      orders[rule.teamId] = orderDraft.value[rule.teamId]
    } else {
      orders[rule.teamId] = rule.order?.length ? [...rule.order] : rule.members.map(member => member.playerId)
    }
  }
  if (!plan.value && !value.bottomTeams[metric.value].length && value.bottomTeams.overall.length) metric.value = 'overall'
  plan.value = value
  if (previousPhase !== value.phase && value.phase && value.phase !== 'arranging' && (previousPhase || !props.preferRules)) {
    workspace.value = 'results'
  }
  selection.value = updated
  orderDraft.value = orders
  emit('phase', value.phase)
}

function moveTeamMember(teamId: string, index: number, delta: number) {
  const order = orderDraft.value[teamId]
  const [playerId] = order.splice(index, 1)
  order.splice(index + delta, 0, playerId)
}

function setReveal(value: AudienceRevealState) {
  reveal.value = value
  void refresh()
}

async function refresh() {
  const sequence = ++request
  try {
    const [nextPlan, nextReveal] = await Promise.all([getEliminationPlan(props.roundId), getAudienceReveal(props.roundId)])
    if (sequence !== request) return
    setPlan(nextPlan)
    reveal.value = nextReveal
  } catch (reason) {
    if (sequence === request) error.value = reason instanceof Error ? reason.message : '读取淘汰工作区失败'
  } finally {
    if (sequence === request) loading.value = false
  }
}

async function change(action: EliminationPlanAction) {
  if (busy.value) return false
  busy.value = true
  error.value = ''
  request += 1
  try {
    setPlan(await updateEliminationPlan(props.roundId, action))
    await refresh()
    emit('change')
    return true
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '淘汰工作区操作失败'
    await refresh()
    return false
  } finally {
    busy.value = false
  }
}

async function startWorkspace(next: 'rules' | 'control') {
  if (await change({ action: 'start' })) await selectWorkspace(next)
}

function chooseBottomTeam() {
  editingTeam.value = bottomTeams.value.length === 1 ? bottomTeams.value[0].teamId : ''
}

function editRule(rule: EliminationRule) {
  metric.value = rule.metric
  editingTeam.value = rule.teamId
  method.value = rule.method
  quota.value = rule.quota
  metricField.value?.focus()
}

async function saveRule() {
  const teamId = editingTeam.value
  if (!teamId || formLocked.value) return
  const saved = await change({ action: 'saveRule', teamId, metric: metric.value, method: method.value, quota: quota.value })
  if (!saved) return
  await nextTick()
  const card = [...(workspaceRoot.value?.querySelectorAll<HTMLElement>('[data-team-rule]') ?? [])]
    .find(item => item.dataset.teamRule === teamId)
  const nextControl = card?.querySelector<HTMLElement>('[data-open-vote]') ?? card?.querySelector<HTMLElement>('h3')
  nextControl?.focus()
}

function names(rule: EliminationRule, ids: string[]) {
  return ids.map(id => rule.members.find(member => member.playerId === id)?.playerName ?? id).join('、')
}

async function openTeam(rule: EliminationRule) {
  if (busy.value || stageLive.value) return
  busy.value = true
  error.value = ''
  request += 1
  try {
    const stageId = `stage-${(reveal.value?.stages?.length ?? 0) + 1}`
    setReveal(await runAudienceStage(props.roundId, stageId, {
      action: 'open', ruleTeamId: rule.teamId, selected: selection.value[rule.teamId] ?? []
    }))
    await selectWorkspace('control')
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '开启整团舞台失败'
    await refresh()
  } finally {
    busy.value = false
  }
}

watch(() => props.roundId, async roundId => {
  workspace.value = props.preferRules ? 'rules' : 'control'
  plan.value = null
  reveal.value = null
  rankings.value = []
  metric.value = 'team_show'
  method.value = 'popularity'
  editingTeam.value = ''
  quota.value = 1
  loading.value = true
  error.value = ''
  await refresh()
  const result = await getAudienceVoteRanking(roundId).catch(() => null)
  if (roundId === props.roundId) rankings.value = result?.rankings ?? []
}, { immediate: true })
watch(bottomTeams, teams => {
  if (!teams.some(team => team.teamId === editingTeam.value)) chooseBottomTeam()
})
watch(() => props.preferRules, prefer => { if (prefer) void selectWorkspace('rules') })
useSfRefresh(async () => { if (!busy.value) await refresh() }, /\/(?:audience-vote\/reveal|elimination)(?:\/|\?|$)/)
</script>

<style scoped>
h2, h3 { margin: 0 0 8px; }
p { margin: 6px 0; }
.stage-workspace { display: grid; gap: 12px; }
.stage-workspace h2 { margin: 0; }
.stage-workspace .round-panel-head { margin: 0; }
.rule-entry, .rule-editor { padding: 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface-muted); }
.rule-entry, .rule-card-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.result-blockers { padding: 8px 10px; border-radius: 8px; background: var(--surface-muted); }
.result-blockers > div { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.rule-fields, .rule-actions, fieldset { display: flex; flex-wrap: wrap; align-items: end; gap: 12px; }
.rule-fields { margin-bottom: 8px; }
.rule-fields label { display: grid; gap: 5px; font-size: 13px; }
.rule-fields input, .rule-fields select {
  min-height: 32px;
  padding: 4px 8px;
  border: 1px solid var(--td-component-border);
  border-radius: 6px;
  color: inherit;
  background: var(--td-bg-color-container);
}
.rule-fields input { width: 82px; }
.rule-card { display: grid; gap: 8px; padding: 14px 0; border-top: 1px solid var(--td-component-stroke); }
.rule-tally { color: var(--td-text-color-secondary); }
.team-order { padding-left: 24px; }
.team-order li span { display: inline-block; min-width: 100px; }
summary { cursor: pointer; }
fieldset { margin: 0; border: 1px solid var(--td-component-stroke); border-radius: 6px; }
</style>
