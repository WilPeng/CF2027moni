<template>
  <section ref="workspaceRoot" class="round-stack">
    <t-alert v-if="error || readError" theme="error" :message="error || readError" />
    <t-loading v-if="!plan && loading" text="正在读取淘汰工作区…" />
    <template v-if="plan">
      <RoundSections :model-value="workspace" :sections="workspaceSections" label="舞台与淘汰流程"
        @update:model-value="selectWorkspace" />
      <section v-show="workspace === 'rules'" class="round-panel" data-workspace-panel="rules">
        <div class="round-panel-head">
          <div>
            <h2 tabindex="-1">团内淘汰与内投</h2>
            <p>可为多个团各自锁定名额，也可按预先准备的顺序执行全场喜爱度淘汰。</p>
          </div>
          <div class="rule-actions">
            <router-link :to="preparationLink">查看预设淘汰步骤</router-link>
            <t-button v-if="workspaceSections.some(section => section.key === 'control')"
              variant="outline" @click="selectWorkspace('control')">前往舞台控制</t-button>
          </div>
        </div>
        <div v-if="!plan.phase" class="rule-entry">
          <div>
            <strong>开启本轮后可设置赛制和内投</strong>
            <p v-if="editable">开启后会暂停尚未公开的个人喜爱度揭晓，直到确认最终淘汰名单。</p>
            <p v-else>请从「公演 → 淘汰交接」进入本轮舞台控制。</p>
          </div>
          <t-button v-if="editable" theme="primary" :loading="busy" @click="startWorkspace('rules')">开启并设置规则</t-button>
          <router-link v-else :to="handoffLink">前往淘汰交接</router-link>
        </div>
        <div v-else-if="schedule" class="rule-editor">
          <h3>本轮淘汰顺序</h3>
          <ol class="schedule-list">
            <li v-for="(step, index) in schedule.steps" :key="index" :aria-current="index === schedule.cursor ? 'step' : undefined">
              <span>{{ step.kind === 'overall' ? `全场个人喜爱度最低 · ${step.quota} 人` :
                `${step.source === 'matchup' ? `第 ${step.matchNumber} 场 PK · 第 ${step.positions.join('、')} 名` :
                  `${stepSourceLabels[step.source]} ${step.positions.join('、')}`} · 每团 ${step.quota} 人 · ${methods[step.method]}${step.method === 'ballot' ? ' · ' + outcomeLabel(step.outcome) : ''}` }}</span>
              <small v-if="schedule.completed[index]?.skipped">已跳过</small>
              <small v-else-if="schedule.completed[index]">
                已确认
                <template v-if="schedule.completed[index].eliminated.length">
                  · 淘汰 {{ schedule.completed[index].eliminated.map(player => player.playerName).join('、') }}
                </template>
                <template v-if="schedule.completed[index].danger?.length">
                  · 危险 {{ schedule.completed[index].danger?.map(player => player.playerName).join('、') }}
                </template>
              </small>
              <small v-else-if="index === schedule.cursor">{{ schedule.active ? '进行中' : '待开始' }}</small>
            </li>
          </ol>
          <template v-if="editable && plan.phase === 'arranging' && stepPending">
            <template v-if="!schedule.active">
              <p v-if="schedule.matchupSelection === null">请先结算对应的 PK 场次，并检查所选名次。</p>
              <p v-if="schedule.matchupSelection?.fixed.length">按 PK 名次锁定 · {{ selectedTeamNames(schedule.matchupSelection.fixed) }}</p>
              <fieldset v-for="tie in schedule.matchupSelection?.ties" :key="tie.first" :disabled="busy">
                <legend>第 {{ tie.first }} 至 {{ tie.last }} 名同分，请裁定 {{ tie.quota }} 团</legend>
                <label v-for="id in tie.teamIds" :key="id">
                  <input v-model="matchupSelection" type="checkbox" :value="id"
                    :disabled="!matchupSelection.includes(id) && selectedInTie(tie.teamIds) >= tie.quota" />
                  {{ selectedTeamNames([id]) }}
                </label>
              </fieldset>
              <div class="rule-actions">
                <t-button theme="primary" :disabled="busy || stageLive || !matchupStepReady" @click="runStep('beginStep')">开始第 {{ schedule.cursor + 1 }} 步</t-button>
                <t-popconfirm content="确定跳过此步骤？本步不会产生淘汰名单。" @confirm="runStep('skipStep')">
                  <t-button variant="text" :disabled="busy">跳过本步</t-button>
                </t-popconfirm>
              </div>
            </template>
            <template v-else>
              <template v-if="schedule.active.resolution && !schedule.active.stageId">
                <p v-if="schedule.active.resolution.fixed.length">按规则淘汰 · {{ stepNames(schedule.active.resolution.fixed) }}</p>
                <fieldset v-if="schedule.active.resolution.missing" :disabled="busy">
                  <legend>喜爱度并列，请裁定 {{ schedule.active.resolution.missing }} 人</legend>
                  <label v-for="id in schedule.active.resolution.tied" :key="id">
                    <input v-model="overallSelection" type="checkbox" :value="id"
                      :disabled="!overallSelection.includes(id) && overallSelection.length >= schedule.active.resolution.missing" />
                    {{ stepNames([id]) }}
                  </label>
                </fieldset>
                <t-button theme="primary" :disabled="busy || stageLive || overallSelection.length !== schedule.active.resolution.missing"
                  @click="openOverallStage">开启个人喜爱度淘汰舞台</t-button>
              </template>
              <p v-else-if="!stepReady">完成本步所有舞台揭晓后，即可确认本步结果。</p>
              <t-popconfirm v-if="stepReady || schedule.active.applying"
                content="确认本步舞台结果？暂别选手将淘汰，危险选手继续在赛。" @confirm="runStep('completeStep')">
                <t-button theme="primary" :loading="busy" :disabled="!canConfirmResults">确认本步结果</t-button>
              </t-popconfirm>
              <p v-if="stepReady && !canConfirmResults">进入正式淘汰后可确认本步名单。</p>
            </template>
          </template>
        </div>
        <div v-else-if="editable && plan.phase === 'arranging'" class="rule-editor">
          <form class="rule-fields" @submit.prevent="saveRule">
            <label>选团方式
              <select ref="metricField" v-model="metric" :disabled="busy" @change="chooseBottomTeam">
                <option value="selected">指定任意团</option>
                <option value="team_show" :disabled="!plan.bottomTeams.team_show.length">团秀垫底</option>
                <option value="overall" :disabled="!plan.bottomTeams.overall.length">公演总分垫底</option>
              </select>
            </label>
            <label>{{ method === 'ballot' && ballotOutcome === 'danger' ? '每团危险名额' : '每团淘汰名额' }}
              <input v-model.number="quota" type="number" min="1" step="1" :disabled="busy" required />
            </label>
            <label>团内评定方式
              <select v-model="method" :disabled="busy" aria-describedby="ballot-help">
                <option v-for="(label, value) in methods" :key="value" :value="value">{{ label }}</option>
              </select>
            </label>
            <label v-if="method === 'ballot'">内投结果
              <select v-model="ballotOutcome" :disabled="busy">
                <option value="farewell">直接淘汰</option>
                <option value="danger">进入危险名单</option>
              </select>
            </label>
            <fieldset class="rule-team-picker" :disabled="busy">
              <legend>锁定团（可多选）</legend>
              <label v-for="team in bottomTeams" :key="team.teamId">
                <input v-model="editingTeams" type="checkbox" :value="team.teamId" :disabled="teamLocked(team.teamId)" />
                {{ team.name }}
              </label>
            </fieldset>
            <t-button type="submit" theme="primary" :loading="busy" :disabled="!editingTeams.length || editingTeams.some(teamLocked)">
              为所选 {{ editingTeams.length }} 团保存规则
            </t-button>
          </form>
          <p id="ballot-help">选择「团内投票」并保存后，可以为每个团开启内投。</p>
        </div>
        <p v-else-if="plan.phase !== 'arranging'">本轮舞台结果已确认，赛制和内投记录可在此查看。</p>
        <p v-else>进入本轮淘汰环节后可修改团内赛制。</p>

        <article v-for="rule in plan.rules" :key="ruleKey(rule)" :data-team-rule="rule.teamId" class="rule-card">
          <div class="rule-card-head">
            <div>
              <h3 tabindex="-1">{{ rule.teamName }}</h3>
              <p>
                <template v-if="rule.stepIndex !== undefined">第 {{ rule.stepIndex + 1 }} 步 · </template>{{ methods[rule.method] }} ·
                {{ rule.method === 'ballot' ? outcomeLabel(rule.outcome) : '淘汰' }} {{ rule.quota }} 人
              </p>
            </div>
            <t-tag v-if="rule.stageId" theme="success" variant="light">已安排整团上台</t-tag>
            <t-tag v-else-if="rule.method === 'ballot'" variant="light"
              :theme="rule.voteStatus === 'open' ? 'warning' : 'default'">{{ voteStatusLabels[rule.voteStatus] }}</t-tag>
          </div>
          <AdminTeamBallot v-if="rule.method === 'ballot' && rule.voteStatus !== 'pending'" :rule="rule"
            :editable="canEditRule(rule)" :busy="busy" :stage-live="stageLive" :stale="!!readError" @change="change"
            @open="(selected, expectedResult, expectedOutcome) => openTeam(rule, selected, expectedResult, expectedOutcome)" />
          <template v-if="canEditRule(rule)">
            <div class="rule-actions">
              <t-button v-if="rule.method === 'ballot' && rule.voteStatus === 'pending'" theme="primary" :disabled="busy"
                data-open-vote @click="change({ action: 'openVote', teamId: rule.teamId, stepIndex: rule.stepIndex })">开启内投</t-button>
              <t-button v-if="!schedule && rule.voteStatus === 'pending'" variant="text" :disabled="busy"
                @click="editRule(rule)">编辑</t-button>
              <t-popconfirm v-if="!schedule && rule.voteStatus === 'pending'" content="移除这条锁定名额规则？"
                @confirm="change({ action: 'removeRule', teamId: rule.teamId })">
                <t-button theme="danger" variant="text" :disabled="busy">移除</t-button>
              </t-popconfirm>
            </div>
            <details>
              <summary>预排全团揭晓顺序</summary>
              <p>默认先揭晓安全团员，再揭晓{{ rule.outcome === 'danger' ? '危险' : '暂别' }}团员。也可在上台前保存自定顺序。</p>
              <ol class="team-order">
                <li v-for="(id, index) in orderDraft[ruleKey(rule)]" :key="id">
                  <span>{{ names(rule, [id]) }}</span>
                  <t-button size="small" variant="text" :disabled="busy || index === 0"
                    @click="moveTeamMember(ruleKey(rule), index, -1)">上移</t-button>
                  <t-button size="small" variant="text" :disabled="busy || index === rule.members.length - 1"
                    @click="moveTeamMember(ruleKey(rule), index, 1)">下移</t-button>
                </li>
              </ol>
              <div class="rule-actions">
                <t-button size="small" variant="outline" :disabled="busy"
                  @click="change({ action: 'saveOrder', teamId: rule.teamId, stepIndex: rule.stepIndex, order: orderDraft[ruleKey(rule)] })">保存自定顺序</t-button>
                <t-button size="small" variant="text" :disabled="busy || !rule.order?.length"
                  @click="change({ action: 'saveOrder', teamId: rule.teamId, stepIndex: rule.stepIndex, order: [] })">恢复默认顺序</t-button>
              </div>
            </details>
            <template v-if="rule.method !== 'ballot' && rule.resolution">
              <p v-if="rule.resolution.fixed.length">{{ rule.outcome === 'danger' ? '拟进入危险名单' : '按规则淘汰' }} · {{ names(rule, rule.resolution.fixed) }}</p>
              <fieldset v-if="rule.resolution.missing" :disabled="busy">
                <legend>{{ rule.method === 'manual' ? '指定淘汰' :
                  `喜爱度仍相同，裁定${rule.outcome === 'danger' ? '危险' : '淘汰'}` }} {{ rule.resolution.missing }} 人</legend>
                <label v-for="id in rule.resolution.tied" :key="id">
                  <input v-model="selection[ruleKey(rule)]" type="checkbox" :value="id"
                    :disabled="!selection[ruleKey(rule)]?.includes(id) && selection[ruleKey(rule)]?.length >= rule.resolution.missing" />
                  {{ names(rule, [id]) }}
                </label>
              </fieldset>
              <div class="rule-actions">
                <t-popconfirm :content="`让「${rule.teamName}」全团 ${rule.members.length} 人上台？确认后可调整揭晓顺序。`"
                  @confirm="openTeam(rule)">
                  <t-button theme="primary" :disabled="busy || stageLive || (selection[ruleKey(rule)]?.length ?? 0) !== rule.resolution.missing">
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
        <p>可以按预设执行淘汰，也可现场为多个团锁定名额并开启内投。</p>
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
          :reserved-ids="reservedIds" :planned-step="stepPending" :locked-stage-ids="lockedStageIds"
          @update="setReveal" @refresh="refresh" @review-results="selectWorkspace(stepPending ? 'rules' : 'results')" />
      </section>

      <section v-if="plan.phase" v-show="workspace === 'results'" class="round-panel" data-workspace-panel="results">
        <div class="round-panel-head">
          <div>
            <h2 tabindex="-1">{{ plan.phase === 'confirmed' ? '淘汰名单已确认' : '确认淘汰名单' }}</h2>
            <p v-if="plan.phase === 'arranging' && !canConfirmResults">公演期间可继续揭晓舞台。进入正式淘汰后可确认名单和安排 PK。</p>
            <p v-else-if="plan.phase === 'arranging'">舞台结果确认后，暂别选手正式淘汰，危险选手可参加 PK。没有危险选手也可结束本轮淘汰。</p>
            <p v-else-if="plan.phase === 'applying'">舞台结果正在写入。若上次操作中断，可重试确认。</p>
            <p v-else-if="plan.phase === 'pk'">可在现场 PK 处理危险队列，也可直接确认现有淘汰名单，队列剩余选手晋级。</p>
            <p v-else>可以继续本轮个人喜爱度揭晓。</p>
          </div>
          <div class="rule-actions">
            <t-popconfirm v-if="editable && (plan.phase === 'arranging' || plan.phase === 'applying')"
              content="确认舞台结果及管理员指定的危险名单？" @confirm="change({ action: 'apply' })">
              <t-button theme="primary" :loading="busy" :disabled="!canConfirmResults || !!readError || stageLive || stepPending ||
                plan.rules.some(rule => !rule.stageId) || manualDangerDirty || manualDangerInvalid">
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
        <div v-if="plan.phase === 'arranging' && (stageLive || stepPending || plan.rules.some(rule => !rule.stageId))" class="result-blockers">
          <div v-if="stageLive">
            <span>还有一场舞台正在揭晓。</span>
            <t-button variant="text" @click="selectWorkspace('control')">继续现场揭晓</t-button>
          </div>
          <div v-if="stepPending || plan.rules.some(rule => !rule.stageId)">
            <span>{{ stepPending ? '请先完成预设淘汰步骤。' : '还有锁定淘汰名额的团尚未上台。' }}</span>
            <t-button variant="text" @click="selectWorkspace('rules')">前往团内淘汰与内投</t-button>
          </div>
        </div>
        <section v-if="canEditManualDanger || plan.manualDanger.length" class="rule-card">
          <div class="rule-card-head">
            <div>
              <h3>管理员指定危险</h3>
              <p v-if="canEditManualDanger">可跨团勾选选手，包括已在舞台揭晓为安全的选手。保存后，确认舞台结果时一并加入危险队列。</p>
            </div>
            <t-tag variant="light">已保存 {{ plan.manualDanger.length }} 人</t-tag>
          </div>
          <DangerListControls v-if="manualDangerTeams.length" v-model:team="manualDangerTeam" v-model:sort="manualDangerSort"
            :teams="manualDangerTeams" />
          <fieldset v-if="canEditManualDanger && manualDangerRows.length" class="manual-danger-list" :disabled="busy || !!readError">
            <legend>选手</legend>
            <label v-for="{ entry } in manualDangerRows" :key="entry.playerId">
              <input v-model="manualDangerDraft" type="checkbox" :value="entry.playerId"
                :disabled="!manualDangerEligible.has(entry.playerId) && !manualDangerDraft.includes(entry.playerId)" />
              <span>{{ entry.playerName }} <small>{{ entry.teamName || entry.teamId || '未组队' }}</small></span>
              <t-tag v-if="!manualDangerEligible.has(entry.playerId)" theme="warning" variant="light" size="small">资格已变更</t-tag>
            </label>
          </fieldset>
          <ul v-else-if="manualDangerRows.length" class="manual-danger-list">
            <li v-for="{ entry } in manualDangerRows" :key="entry.playerId">
              {{ entry.playerName }} <small>{{ entry.teamName || entry.teamId || '未组队' }}</small>
            </li>
          </ul>
          <p v-else>暂无符合资格的选手。</p>
          <div v-if="canEditManualDanger" class="rule-actions">
            <t-button theme="primary" variant="outline" :loading="busy"
              :disabled="!!readError || !manualDangerDirty || manualDangerInvalid" @click="saveManualDanger">
              保存指定名单（{{ manualDangerDraft.length }} 人）
            </t-button>
            <span v-if="manualDangerInvalid">请取消勾选资格已变更的选手。</span>
            <span v-else-if="manualDangerDirty">请先保存指定名单，再确认舞台结果。</span>
          </div>
        </section>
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
import AdminTeamBallot from './AdminTeamBallot.vue'
import AudienceStageControl from './AudienceStageControl.vue'
import DangerListControls from '../common/DangerListControls.vue'
import RoundSections from '../common/RoundSections.vue'
import { getAudienceReveal, getAudienceVoteRanking } from '../../services/api'
import { getEliminationPlan, runAudienceStage, updateEliminationPlan } from '../../services/audienceStageService'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useDangerList } from '../../composables/useDangerList'
import type { EliminationBallotOutcome, EliminationMethod, EliminationMetric, EliminationPhase, EliminationPlan, EliminationPlanAction, EliminationRule } from '../../types/elimination'
import type { AudienceRevealState, AudienceVoteRankingItem } from '../../types/performance'
import { useRoute } from 'vue-router'

const props = defineProps<{
  roundId: string
  editable: boolean
  canConfirmResults: boolean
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
const readError = ref('')
const metric = ref<EliminationMetric>('selected')
const method = ref<EliminationMethod>('popularity')
const ballotOutcome = ref<EliminationBallotOutcome>('farewell')
const quota = ref(1)
const editingTeams = ref<string[]>([])
const overallSelection = ref<string[]>([])
const matchupSelection = ref<string[]>([])
const manualDangerDraft = ref<string[]>([])
const selection = ref<Record<string, string[]>>({})
const orderDraft = ref<Record<string, string[]>>({})
const methods = { popularity: '个人喜爱度最低', ballot: '团内投票', manual: '管理员指定' }
const outcomeLabel = (outcome?: EliminationBallotOutcome) => outcome === 'danger' ? '进入危险名单' : '直接淘汰'
const voteStatusLabels = { pending: '内投待开启', open: '内投进行中', closed: '内投已计票' }
const stepSourceLabels = { slots: '队伍编号', team_show: '团秀倒数分档', overall: '公演总分倒数分档' }
const route = useRoute()
const preparationLink = computed(() => ({ name: 'AdminRoundPreparation',
  params: { round: route.params.round || Number(props.roundId.replace('round-', '')) }, query: { tab: 'elimination' } }))
const bottomTeams = computed(() => {
  const source = metric.value
  const current = plan.value
  return current?.teams.filter(team => source === 'selected' || current.bottomTeams[source].includes(team.teamId)) ?? []
})
const openBallotCount = computed(() => plan.value?.rules.filter(rule => rule.voteStatus === 'open').length ?? 0)
const stageLive = computed(() => !!reveal.value?.stage && reveal.value.stage.revealedCount < reveal.value.stage.players.length)
const canEditManualDanger = computed(() => props.editable && plan.value?.phase === 'arranging')
const manualDangerEligible = computed(() => new Set(plan.value?.manualDangerCandidates.map(player => player.playerId)))
const manualDangerSavedIds = computed(() => plan.value?.manualDanger.map(player => player.playerId) ?? [])
const manualDangerDirty = computed(() => canEditManualDanger.value && (
  manualDangerDraft.value.length !== manualDangerSavedIds.value.length ||
  manualDangerDraft.value.some(id => !manualDangerSavedIds.value.includes(id))
))
const manualDangerInvalid = computed(() => canEditManualDanger.value &&
  manualDangerDraft.value.some(id => !manualDangerEligible.value.has(id)))
const { team: manualDangerTeam, sort: manualDangerSort, teams: manualDangerTeams, rows: manualDangerRows } =
  useDangerList(() => {
    const saved = plan.value?.manualDanger ?? []
    if (!canEditManualDanger.value) return saved
    return [...(plan.value?.manualDangerCandidates ?? []), ...saved.filter(player => !manualDangerEligible.value.has(player.playerId))]
  }, 'team')
const schedule = computed(() => plan.value?.schedule)
const stepPending = computed(() => !!schedule.value && schedule.value.cursor < schedule.value.steps.length)
const matchupStepReady = computed(() => {
  const teams = schedule.value?.matchupSelection
  return teams !== null && (teams?.ties.every(tie => selectedInTie(tie.teamIds) === tie.quota) ?? true)
})
const stepReady = computed(() => {
  const current = schedule.value
  if (!current?.active) return false
  const stages = reveal.value?.stages?.filter(stage => stage.stepIndex === current.cursor) ?? []
  return stages.length === (current.active.teamIds?.length ?? 1) &&
    stages.every(stage => stage.revealedCount === stage.players.length)
})
const lockedStageIds = computed(() => {
  const current = schedule.value
  return reveal.value?.stages?.filter(stage => stage.stepIndex !== undefined && current &&
    (stage.stepIndex < current.cursor || current.active?.applying)).map(stage => stage.id) ?? []
})
const reservedIds = computed(() => plan.value?.rules.filter(rule => rule.stepIndex === schedule.value?.cursor)
  .flatMap(rule => rule.members.map(member => member.playerId)) ?? [])
const workspaceSections = computed<{ key: Workspace; label: string }[]>(() => [
  { key: 'rules', label: '团内淘汰与内投' },
  ...(!plan.value?.phase || plan.value.phase === 'arranging' || reveal.value?.stages?.length
    ? [{ key: 'control' as const, label: '舞台控制' }] : []),
  ...(plan.value?.phase ? [{ key: 'results' as const, label: '淘汰确认' }] : [])
])
let request = 0

const ruleKey = (rule: EliminationRule) => `${rule.stepIndex ?? 'live'}/${rule.teamId}`

function canEditRule(rule: EliminationRule) {
  const current = schedule.value
  return !rule.stageId && props.editable && plan.value?.phase === 'arranging' &&
    (!current || (rule.stepIndex === current.cursor && !current.active?.applying))
}

function teamLocked(teamId: string) {
  const rule = plan.value?.rules.find(item => item.teamId === teamId)
  return !!rule && (rule.voteStatus !== 'pending' || !!rule.stageId)
}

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
    const key = ruleKey(rule)
    updated[key] = (selection.value[key] ?? []).filter(id => rule.resolution?.tied.includes(id))
    const previous = oldRules.find(item => ruleKey(item) === key)
    if (JSON.stringify([previous?.order, previous?.members]) === JSON.stringify([rule.order, rule.members]) && orderDraft.value[key]) {
      orders[key] = orderDraft.value[key]
    } else {
      orders[key] = rule.order?.length ? [...rule.order] : rule.members.map(member => member.playerId)
    }
  }
  if (schedule.value?.cursor !== value.schedule?.cursor) overallSelection.value = []
  if (schedule.value?.cursor !== value.schedule?.cursor ||
      JSON.stringify(schedule.value?.matchupSelection) !== JSON.stringify(value.schedule?.matchupSelection)) {
    matchupSelection.value = []
  }
  const savedIds = value.manualDanger.map(player => player.playerId)
  if (savedIds.length !== manualDangerSavedIds.value.length ||
      savedIds.some((id, index) => id !== manualDangerSavedIds.value[index])) {
    manualDangerDraft.value = savedIds
  }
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
    readError.value = ''
    setPlan(nextPlan)
    reveal.value = nextReveal
  } catch (reason) {
    if (sequence === request) readError.value = reason instanceof Error ? reason.message : '读取淘汰工作区失败'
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
  if (await change({ action: 'start' })) await selectWorkspace(stepPending.value ? 'rules' : next)
}

async function saveManualDanger() {
  await change({ action: 'saveManualDanger', playerIds: manualDangerDraft.value, expectedIds: manualDangerSavedIds.value })
}

function chooseBottomTeam() {
  editingTeams.value = bottomTeams.value.length === 1 && !teamLocked(bottomTeams.value[0].teamId)
    ? [bottomTeams.value[0].teamId] : []
}

function editRule(rule: EliminationRule) {
  metric.value = rule.metric === 'slots' || rule.metric === 'matchup' ? 'selected' : rule.metric
  editingTeams.value = [rule.teamId]
  method.value = rule.method
  ballotOutcome.value = rule.outcome ?? 'farewell'
  quota.value = rule.quota
  metricField.value?.focus()
}

async function saveRule() {
  const teamIds = [...editingTeams.value]
  if (!teamIds.length || teamIds.some(teamLocked)) return
  const saved = await change({ action: 'saveRules', teamIds, metric: metric.value, method: method.value, quota: quota.value,
    outcome: method.value === 'ballot' ? ballotOutcome.value : undefined })
  if (!saved) return
  await nextTick()
  const card = [...(workspaceRoot.value?.querySelectorAll<HTMLElement>('[data-team-rule]') ?? [])]
    .find(item => item.dataset.teamRule === teamIds[0])
  const nextControl = card?.querySelector<HTMLElement>('[data-open-vote]') ?? card?.querySelector<HTMLElement>('h3')
  nextControl?.focus()
}

function names(rule: EliminationRule, ids: string[]) {
  return ids.map(id => rule.members.find(member => member.playerId === id)?.playerName ?? id).join('、')
}

function stepNames(ids: string[]) {
  return ids.map(id => schedule.value?.active?.members?.find(member => member.playerId === id)?.playerName ?? id).join('、')
}

function selectedTeamNames(ids: string[]) {
  return ids.map(id => plan.value?.teams.find(team => team.teamId === id)?.name ?? id).join('、')
}

function selectedInTie(ids: string[]) {
  return ids.filter(id => matchupSelection.value.includes(id)).length
}

async function runStep(action: 'beginStep' | 'completeStep' | 'skipStep') {
  if (!schedule.value) return
  const stepIndex = schedule.value.cursor
  await change(action === 'beginStep' ? { action, stepIndex, selectedTeamIds: matchupSelection.value } : { action, stepIndex })
}

async function openTeam(rule: EliminationRule, selected = selection.value[ruleKey(rule)] ?? [],
  expectedBallotResult?: string[], expectedBallotOutcome?: EliminationBallotOutcome) {
  await openRuleStage({ action: 'open', ruleTeamId: rule.teamId, stepIndex: rule.stepIndex,
    selected, expectedBallotResult, expectedBallotOutcome })
}

async function openOverallStage() {
  if (schedule.value) await openRuleStage({ action: 'open', overallStep: true,
    stepIndex: schedule.value.cursor, selected: overallSelection.value })
}

async function openRuleStage(operation: Parameters<typeof runAudienceStage>[2]) {
  if (busy.value || stageLive.value) return
  busy.value = true
  error.value = ''
  request += 1
  try {
    const stageId = `stage-${(reveal.value?.stages?.length ?? 0) + 1}`
    setReveal(await runAudienceStage(props.roundId, stageId, operation))
    await selectWorkspace('control')
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '开启淘汰舞台失败'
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
  metric.value = 'selected'
  method.value = 'popularity'
  ballotOutcome.value = 'farewell'
  editingTeams.value = []
  manualDangerDraft.value = []
  manualDangerTeam.value = ''
  manualDangerSort.value = 'team'
  quota.value = 1
  loading.value = true
  error.value = ''
  readError.value = ''
  await refresh()
  const result = await getAudienceVoteRanking(roundId).catch(() => null)
  if (roundId === props.roundId) rankings.value = result?.rankings ?? []
}, { immediate: true })
watch(bottomTeams, teams => {
  editingTeams.value = editingTeams.value.filter(id => teams.some(team => team.teamId === id) && !teamLocked(id))
})
watch(() => props.preferRules, prefer => { if (prefer) void selectWorkspace('rules') })
useSfRefresh(async () => { if (!busy.value) await refresh() }, /\/(?:audience-vote\/reveal|elimination)(?:\/|\?|$)/)
watch(openBallotCount, (count, _, onCleanup) => {
  if (!count) return
  const timer = window.setInterval(() => { if (!busy.value && !document.hidden) void refresh() }, 12_000)
  onCleanup(() => window.clearInterval(timer))
})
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
.rule-fields input[type='number'], .rule-fields select {
  min-height: 32px;
  padding: 4px 8px;
  border: 1px solid var(--td-component-border);
  border-radius: 6px;
  color: inherit;
  background: var(--td-bg-color-container);
}
.rule-fields input[type='number'] { width: 82px; }
.rule-fields .rule-team-picker { flex-basis: 100%; }
.rule-fields .rule-team-picker label { display: flex; align-items: center; }
.schedule-list { margin: 8px 0 12px; padding-left: 25px; }
.schedule-list li { padding: 5px 7px; }
.schedule-list li[aria-current='step'] { background: var(--td-brand-color-light); border-radius: 6px; }
.schedule-list small { display: block; color: var(--ink-muted); }
.rule-card { display: grid; gap: 8px; padding: 14px 0; border-top: 1px solid var(--td-component-stroke); }
.team-order { padding-left: 24px; }
.team-order li span { display: inline-block; min-width: 100px; }
.manual-danger-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
  gap: 8px 14px;
  max-height: 330px;
  overflow: auto;
  padding: 8px 12px;
}
.manual-danger-list label { display: flex; align-items: center; gap: 7px; }
.manual-danger-list small { color: var(--ink-muted); margin-inline-start: 4px; }
summary { cursor: pointer; }
fieldset { margin: 0; border: 1px solid var(--td-component-stroke); border-radius: 6px; }
</style>
