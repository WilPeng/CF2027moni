<template>
  <section class="round-panel pk-plan">
    <header class="round-panel-head">
      <div>
        <h3>PK 安全资格 · 赛制预设</h3>
        <p>设置每场对战的参赛团数、计分依据及安全与危险名额。组队后在「PK 对阵」指定参赛团。</p>
      </div>
      <t-button v-if="editable" variant="outline" :disabled="busy || !sources.length || plans.length >= 200" @click="add">添加场次</t-button>
      <t-tag v-else variant="light">赛制已锁定</t-tag>
    </header>

    <div v-if="plans.length" class="pk-totals" aria-label="PK 名额合计">
      <div><strong>{{ plans.length }}</strong><span>场对战</span></div>
      <div><strong>{{ total('teamCount') }}</strong><span>参赛团席位</span></div>
      <div class="safe"><strong>{{ total('safeCount') }}</strong><span>安全名额</span></div>
      <div class="danger"><strong>{{ total('dangerCount') }}</strong><span>危险名额</span></div>
    </div>
    <p v-else class="pk-empty">本轮没有预设 PK 场次。<template v-if="editable && !sources.length">开启竞演环节后可添加。</template></p>

    <fieldset v-for="(plan, index) in plans" :key="index" class="pk-plan-row"
      :disabled="!editable || busy || lockedSources.includes(plan.compareBy)">
      <legend>第 {{ index + 1 }} 场</legend>
      <div class="pk-fields">
        <label>比较依据
          <select :value="plan.compareBy" @change="setSource(index, $event)">
            <option v-if="!sources.includes(plan.compareBy)" :value="plan.compareBy" disabled>
              {{ matchupSourceLabel(plan.compareBy) }}（{{ lockedSources.includes(plan.compareBy) ? '已结算' : '已关闭' }}）
            </option>
            <option v-for="source in sources" :key="source" :value="source">{{ matchupSourceLabel(source) }}</option>
          </select>
        </label>
        <label>参赛团数
          <input type="number" min="2" max="200" step="1" :value="plan.teamCount" @input="setNumber(index, 'teamCount', $event)" />
        </label>
        <label>安全名额
          <input type="number" min="0" max="200" step="1" :value="plan.safeCount" @input="setNumber(index, 'safeCount', $event)" />
        </label>
        <label>危险名额
          <input type="number" min="0" max="200" step="1" :value="plan.dangerCount" @input="setNumber(index, 'dangerCount', $event)" />
        </label>
        <t-button v-if="editable" variant="text" theme="danger" :aria-label="'移除第 ' + (index + 1) + ' 场 PK'"
          :disabled="plans.slice(index).some(row => lockedSources.includes(row.compareBy))"
          @click="plans = plans.filter((_, position) => position !== index)">移除</t-button>
      </div>
      <p v-if="unallocated(plan) > 0" class="round-inline-note">另有 {{ unallocated(plan) }} 团不划分安全或危险。</p>
    </fieldset>

    <p v-if="error" class="pk-error" role="alert">{{ error }}</p>
    <footer class="pk-plan-footer round-toolbar">
      <p v-if="plans.length" class="round-inline-note">由高分向下分安全名额，低分向上分危险名额。同分跨过名额线的团显示待定。</p>
      <slot />
    </footer>
  </section>
</template>

<script setup lang="ts">
import { matchupSourceLabel } from '../../types/showFormat'
import type { MatchupPlan, SafetySource } from '../../types/showFormat'

const props = defineProps<{ sources: SafetySource[]; lockedSources: SafetySource[]; editable: boolean; busy: boolean; error?: string }>()
const plans = defineModel<MatchupPlan[]>({ required: true })
type PlanNumber = 'teamCount' | 'safeCount' | 'dangerCount'

function total(field: PlanNumber) {
  return plans.value.reduce((sum, plan) => sum + (Number.isInteger(plan[field]) ? plan[field] : 0), 0)
}

function add() {
  const compareBy = props.sources.includes('team_show') ? 'team_show' : props.sources[0]
  if (compareBy) plans.value = [...plans.value, { compareBy, teamCount: 2, safeCount: 1, dangerCount: 1 }]
}

function unallocated(plan: MatchupPlan) {
  return plan.teamCount - plan.safeCount - plan.dangerCount
}

function update(index: number, patch: Partial<MatchupPlan>) {
  plans.value = plans.value.map((plan, position) => position === index ? { ...plan, ...patch } : plan)
}

function setNumber(index: number, field: PlanNumber, event: Event) {
  update(index, { [field]: (event.target as HTMLInputElement).valueAsNumber })
}

function setSource(index: number, event: Event) {
  const selected = (event.target as HTMLSelectElement).value
  const compareBy = props.sources.find(source => source === selected)
  if (compareBy) update(index, { compareBy })
}
</script>

<style scoped>
.pk-plan { display: grid; gap: 14px; }
.pk-plan .round-panel-head, .pk-plan p { margin: 0; }
.pk-totals {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  overflow: hidden;
  border: 1px solid var(--td-component-stroke);
  border-radius: 8px;
  background: var(--td-component-stroke);
}
.pk-totals div { display: grid; gap: 4px; padding: 12px 16px; background: var(--td-bg-color-container); }
.pk-totals strong { font-size: 1.4rem; line-height: 1.2; font-variant-numeric: tabular-nums; }
.pk-totals span { color: var(--td-text-color-secondary); }
.pk-totals .safe strong { color: var(--td-success-color); }
.pk-totals .danger strong, .pk-error { color: var(--td-error-color); }
.pk-empty { padding: 16px; border-radius: 8px; background: var(--td-bg-color-container-hover); }
.pk-plan-row { min-width: 0; margin: 0; padding: 12px; border: 1px solid var(--td-component-stroke); border-radius: 8px; }
.pk-plan-row legend { padding-inline: 5px; font-weight: 600; }
.pk-plan-row p { margin-top: 8px; }
.pk-fields { display: grid; grid-template-columns: minmax(130px, 2fr) repeat(3, minmax(75px, 1fr)) auto; align-items: end; gap: 10px; }
.pk-fields label { display: grid; gap: 6px; min-width: 0; }
.pk-fields input, .pk-fields select {
  min-width: 0;
  height: 34px;
  padding-inline: 8px;
  border: 1px solid var(--td-component-border);
  border-radius: var(--td-radius-default);
  color: var(--td-text-color-primary);
  background: var(--td-bg-color-specialcomponent);
}
.pk-plan-footer { justify-content: space-between; }
@media (max-width: 620px) {
  .pk-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pk-fields label:first-child { grid-column: 1 / -1; }
  .pk-fields button { justify-self: end; }
  .pk-totals { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
