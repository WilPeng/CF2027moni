<template>
  <div class="ballot-board">
    <header class="ballot-progress">
      <div>
        <div class="progress-label">
          <strong>{{ rule.submitted }} <span>/ {{ rule.voters.length }}</span></strong>
          <span>团员已提交</span>
          <t-tag :theme="isOpen ? (stale ? 'warning' : 'success') : 'default'" variant="light" size="small">
            {{ isOpen ? (stale ? '更新中断' : '实时更新') : '计票已截止' }}
          </t-tag>
        </div>
        <progress :value="rule.submitted" :max="rule.voters.length || 1" aria-label="团员提交进度" />
        <p v-if="isOpen">{{ outstanding ? `还有 ${outstanding} 人未投` : '全员已投' }} · 截止前可改票</p>
        <p v-else>共计 {{ rule.ballots.length }} 票<template v-if="defaults"> · {{ defaults }} 票由系统补投</template></p>
      </div>
      <div v-if="editable" class="decision-actions">
        <t-popconfirm :key="ballotOutcome" :content="`将「${rule.teamName}」的内投结果改为${nextOutcomeLabel}？已投选票和已保存的名单会保留。`"
          @confirm="emit('change', { ...target, action: 'setBallotOutcome', outcome: nextOutcome })">
          <t-button variant="outline" :disabled="busy || stale">改为{{ nextOutcomeLabel }}</t-button>
        </t-popconfirm>
        <t-popconfirm v-if="isOpen"
          :content="outstanding ? `截止并计票？未投票的 ${outstanding} 位团员将默认投给自己。` : '截止并计票？截止后选手的当前选票将锁定。'"
          @confirm="emit('change', { ...target, action: 'closeVote' })">
          <t-button theme="primary" :disabled="busy">截止并计票</t-button>
        </t-popconfirm>
        <t-popconfirm v-else
          :content="hasOverride ? '重新开放后，选手可改票。系统补票和已保存的管理员名单会清除。' : '重新开放后，选手可改票。系统补票会清除。'"
          @confirm="emit('change', { ...target, action: 'reopenVote' })">
          <t-button variant="outline" :disabled="busy">重新开放投票</t-button>
        </t-popconfirm>
      </div>
    </header>

    <div class="ballot-columns">
      <section class="ballot-section" aria-label="得票分布">
        <h4>得票分布</h4>
        <ol class="tally-list">
          <li v-for="row in ranked" :key="row.playerId">
            <span class="rank">{{ row.rank }}</span>
            <div class="tally-person">
              <div class="tally-label">
                <strong>{{ row.playerName }}</strong>
                <small v-if="!row.eligible">已获安全资格</small>
                <small v-else-if="rule.resolution?.fixed.includes(row.playerId)" class="suggested">计票建议</small>
                <small v-else-if="rule.resolution?.tied.includes(row.playerId)" class="suggested">名额待裁定</small>
              </div>
              <div class="tally-track" aria-hidden="true"><span :style="{ width: row.share + '%' }" /></div>
            </div>
            <span class="votes">{{ row.votes }} <small>票</small></span>
          </li>
        </ol>
      </section>
      <section class="ballot-section" aria-label="逐票明细">
        <h4>逐票明细</h4>
        <div class="ballot-table-wrap">
          <table>
            <thead><tr><th scope="col">投票人</th><th scope="col">投给</th><th scope="col">状态</th></tr></thead>
            <tbody>
              <tr v-for="row in voterRows" :key="row.id">
                <td>{{ row.name }}</td>
                <td :class="{ muted: !row.vote }">{{ row.vote ? memberName(row.vote.targetId) : '—' }}</td>
                <td><span :class="row.vote?.defaulted ? 'default-vote' : row.vote ? 'submitted' : 'muted'">
                  {{ row.vote?.defaulted ? '默认投自己' : row.vote ? '已提交' : '待投' }}
                </span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <section v-if="!isOpen" class="ballot-decision" aria-label="上台名单">
      <div v-if="rule.stageId" class="decision-summary">
        <div>
          <h4>舞台{{ outcome }}名单</h4>
          <strong>{{ memberNames(rule.stageResultIds ?? []) || '—' }}</strong>
        </div>
        <t-tag :theme="hasOverride ? 'warning' : 'default'" variant="light">
          {{ hasOverride ? '管理员调整' : '按计票结果' }}
        </t-tag>
      </div>
      <template v-else>
        <div class="decision-summary">
          <div>
            <h4>计票建议</h4>
            <strong v-if="resolution?.fixed.length">{{ memberNames(resolution.fixed) }}</strong>
            <p v-if="resolution?.missing">按得票及个人喜爱度排序后，仍有 {{ resolution.missing }} 个名额并列。</p>
            <p v-else-if="!resolution">当前数据无法生成计票建议。</p>
          </div>
          <div>
            <h4>拟{{ outcome }}名单</h4>
            <strong v-if="finalIds.length">{{ memberNames(finalIds) }}</strong>
            <p v-else>待确定 {{ rule.quota }} 人</p>
          </div>
          <t-tag v-if="hasOverride" theme="warning" variant="light">管理员调整</t-tag>
        </div>

        <template v-if="editable">
          <fieldset v-if="editing" :disabled="busy">
            <legend>调整{{ outcome }}名单 · 已选 {{ draft.length }} / {{ rule.quota }} 人</legend>
            <div class="person-options">
              <label v-for="row in eligibleRows" :key="row.playerId">
                <input v-if="rule.quota === 1" type="radio" :name="`ballot-override-${rule.stepIndex ?? 'live'}-${rule.teamId}`"
                  :checked="draft.includes(row.playerId)" @change="draft = [row.playerId]" />
                <input v-else v-model="draft" type="checkbox" :value="row.playerId"
                  :disabled="!draft.includes(row.playerId) && draft.length >= rule.quota" />
                <span>{{ row.playerName }} <small>{{ row.votes }} 票</small></span>
              </label>
            </div>
            <div class="decision-actions">
              <t-button variant="outline" :disabled="draft.length !== rule.quota || !draftChanged"
                @click="emit('change', { ...target, action: 'setBallotOverride', playerIds: [...draft] })">保存调整</t-button>
              <t-button variant="text" @click="editing = false">取消</t-button>
            </div>
          </fieldset>
          <template v-else>
            <fieldset v-if="!hasOverride && resolution?.missing" :disabled="busy">
              <legend>从并列选手中裁定 {{ resolution.missing }} 人</legend>
              <div class="person-options">
                <label v-for="id in resolution.tied" :key="id">
                  <input v-model="tieChoice" type="checkbox" :value="id"
                    :disabled="!tieChoice.includes(id) && tieChoice.length >= resolution.missing" />
                  <span>{{ memberName(id) }}</span>
                </label>
              </div>
            </fieldset>
            <div class="decision-actions">
              <t-button variant="outline" :disabled="busy" @click="edit">
                {{ hasOverride ? '修改调整名单' : '手动调整名单' }}
              </t-button>
              <t-button v-if="hasOverride" variant="text" :disabled="busy"
                @click="emit('change', { ...target, action: 'setBallotOverride', playerIds: [] })">恢复计票建议</t-button>
              <t-popconfirm :key="ballotOutcome" :content="`确认整团上台？${outcome}名单为${memberNames(finalIds)}。开台后名单将锁定。`"
                @confirm="emit('open', hasOverride ? [] : [...tieChoice], [...finalIds], ballotOutcome)">
                <t-button theme="primary" :disabled="busy || stageLive || finalIds.length !== rule.quota">确认名单并上台</t-button>
              </t-popconfirm>
            </div>
            <p v-if="stageLive">当前舞台揭晓完成后可上台。</p>
          </template>
        </template>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { EliminationBallotOutcome, EliminationPlanAction, EliminationRule } from '../../types/elimination'

const props = defineProps<{ rule: EliminationRule; editable: boolean; busy: boolean; stageLive: boolean; stale: boolean }>()
const emit = defineEmits<{
  change: [action: EliminationPlanAction]
  open: [selected: string[], expectedResult: string[], expectedOutcome: EliminationBallotOutcome]
}>()
const target = computed(() => ({ teamId: props.rule.teamId, stepIndex: props.rule.stepIndex }))
const isOpen = computed(() => props.rule.voteStatus === 'open')
const ballotOutcome = computed(() => props.rule.outcome ?? 'farewell')
const outcome = computed(() => ballotOutcome.value === 'danger' ? '危险' : '淘汰')
const nextOutcome = computed(() => ballotOutcome.value === 'danger' ? 'farewell' : 'danger')
const nextOutcomeLabel = computed(() => nextOutcome.value === 'danger' ? '进入危险名单' : '直接淘汰')
const resolution = computed(() => props.rule.resolution)
const outstanding = computed(() => props.rule.voters.length - props.rule.submitted)
const defaults = computed(() => props.rule.ballots.length - props.rule.submitted)
const names = computed(() => new Map(props.rule.members.map(member => [member.playerId, member.playerName])))
const memberName = (id: string) => names.value.get(id) ?? id
const memberNames = (ids: string[]) => ids.map(memberName).join('、')
const voterRows = computed(() => {
  const votes = new Map(props.rule.ballots.map(vote => [vote.voterId, vote]))
  return props.rule.voters.map(id => ({ id, name: memberName(id), vote: votes.get(id) }))
})
const ranked = computed(() => {
  const { members, counts, candidates, ballots } = props.rule
  const rows = members.map(member => ({
    ...member, votes: counts[member.playerId] ?? 0, eligible: candidates.includes(member.playerId)
  })).sort((left, right) => right.votes - left.votes)
  let rank = 0
  return rows.map((row, index) => {
    if (row.votes !== rows[index - 1]?.votes) rank = index + 1
    return { ...row, rank, share: ballots.length ? row.votes / ballots.length * 100 : 0 }
  })
})
const eligibleRows = computed(() => ranked.value.filter(row => row.eligible))
const override = computed(() => props.rule.ballotOverride ?? [])
const hasOverride = computed(() => override.value.length > 0)
const tieChoice = ref<string[]>([])
const editing = ref(false)
const draft = ref<string[]>([])
const finalIds = computed(() => hasOverride.value ? override.value :
  resolution.value ? [...resolution.value.fixed, ...tieChoice.value] : [])
const draftChanged = computed(() => draft.value.length !== override.value.length ||
  draft.value.some(id => !override.value.includes(id)))

function edit() {
  draft.value = [...finalIds.value]
  editing.value = true
}

watch(() => JSON.stringify([props.rule.voteStatus, props.rule.stageId, override.value]), () => {
  editing.value = false
  tieChoice.value = []
})
watch(() => JSON.stringify(resolution.value), () => {
  tieChoice.value = tieChoice.value.filter(id => resolution.value?.tied.includes(id)).slice(0, resolution.value?.missing ?? 0)
})
</script>

<style scoped>
.ballot-board { display: grid; gap: 12px; min-width: 0; }
.ballot-progress, .ballot-section, .ballot-decision {
  border: 1px solid var(--td-component-stroke);
  border-radius: 10px;
  padding: 14px 16px;
  min-width: 0;
  background: var(--td-bg-color-container);
}
.ballot-progress { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 24px; }
.ballot-progress > div:first-child { flex: 1 1 240px; max-width: 420px; }
.progress-label { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
.progress-label strong { font-size: 24px; line-height: 1.2; font-variant-numeric: tabular-nums; }
.progress-label strong span { color: var(--td-text-color-secondary); font-size: 16px; }
progress { display: block; width: 100%; height: 7px; margin: 9px 0 6px; accent-color: var(--td-brand-color); }
p { margin: 4px 0 0; color: var(--td-text-color-secondary); font-size: 13px; }
h4 { margin: 0 0 9px; font-size: 14px; }
.ballot-columns { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: start; }
.tally-list { list-style: none; margin: 0; padding: 0; }
.tally-list li { display: grid; grid-template-columns: 2ch minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 7px 0; }
.tally-list li + li { border-top: 1px solid var(--td-component-stroke); }
.tally-label { display: flex; flex-wrap: wrap; align-items: baseline; gap: 3px 8px; margin-bottom: 4px; }
.tally-label strong, td, .decision-summary strong { overflow-wrap: anywhere; }
.rank, .votes { font-variant-numeric: tabular-nums; }
.votes { font-weight: 650; white-space: nowrap; }
.rank, small, .muted { color: var(--td-text-color-secondary); }
.tally-track { height: 4px; background: var(--td-bg-color-secondarycontainer); border-radius: 4px; overflow: hidden; }
.tally-track span { display: block; height: 100%; background: var(--td-brand-color); }
.ballot-table-wrap { max-height: 22rem; overflow: auto; }
table { width: 100%; border-collapse: collapse; text-align: left; font-size: 13px; }
th, td { padding: 7px 8px; border-bottom: 1px solid var(--td-component-stroke); }
th { position: sticky; top: 0; background: var(--td-bg-color-container); color: var(--td-text-color-secondary); }
th:last-child, td:last-child { white-space: nowrap; }
.submitted { color: var(--td-success-color); }
.default-vote { color: var(--td-warning-color); }
.suggested { color: var(--td-brand-color); }
.ballot-decision { display: grid; gap: 12px; background: var(--td-brand-color-light); }
.decision-summary { display: flex; flex-wrap: wrap; align-items: start; gap: 12px 24px; }
.decision-summary > div { flex: 1 1 150px; }
.decision-summary h4 { margin-bottom: 4px; }
.decision-summary strong { font-size: 17px; }
fieldset { margin: 0; padding: 8px 10px 10px; border: 1px solid var(--td-component-stroke); border-radius: 8px; }
legend { padding: 0 5px; font-size: 13px; }
.person-options, .decision-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.person-options label { display: flex; align-items: center; gap: 6px; border-radius: 6px; padding: 5px 8px; background: var(--td-bg-color-container); }
.person-options input { accent-color: var(--td-brand-color); }
fieldset .decision-actions { margin-top: 10px; }
@media (max-width: 720px) {
  .ballot-columns { grid-template-columns: minmax(0, 1fr); }
  .ballot-progress, .ballot-section, .ballot-decision { padding: 12px; }
}
</style>
