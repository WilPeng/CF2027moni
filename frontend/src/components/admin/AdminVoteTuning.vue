<template>
  <section class="round-panel vote-tuning" aria-labelledby="vote-tuning-heading">
    <div class="round-panel-head">
      <div>
        <h2 id="vote-tuning-heading">得票率试算</h2>
        <p>根据已完成的个人掷骰和团队评级试算。保存后，本轮团秀结算将使用这组参数。</p>
      </div>
      <div class="round-toolbar">
        <t-button variant="outline" :disabled="saving || isDefaultTuning" @click="reset">恢复默认</t-button>
        <t-button theme="primary" :loading="saving" :disabled="!dirty || invalidDivisor" @click="save">保存本轮参数</t-button>
      </div>
    </div>

    <p v-if="error" class="round-inline-note" role="alert">{{ error }}</p>
    <fieldset class="tuning-controls" :disabled="saving">
      <div class="tuning-control">
        <div class="control-heading">
          <label for="max-charm-share">队内最高魅力占比</label>
          <output for="max-charm-share">{{ maxCharmShare }}%</output>
        </div>
        <input id="max-charm-share" v-model.number="maxCharmShare" type="range" min="0" max="100"
          :aria-valuetext="`最高魅力 ${maxCharmShare}%，平均魅力 ${100 - maxCharmShare}%`" />
        <div class="control-scale"><span>队内平均 {{ 100 - maxCharmShare }}%</span><span>队内最高 {{ maxCharmShare }}%</span></div>
      </div>
      <div class="tuning-control">
        <div class="control-heading">
          <label for="charm-divisor">Charm 除数</label>
          <output for="charm-divisor">{{ invalidDivisor ? '—' : formatCharm(draft.charmDivisor ?? globalMaxCharm) }}</output>
        </div>
        <input id="charm-divisor" class="divisor-input" type="number" min="1" step="any"
          :value="divisorInput" :placeholder="formatCharm(globalMaxCharm)" :aria-invalid="invalidDivisor"
          aria-describedby="charm-divisor-help" @input="changeDivisor" />
        <div id="charm-divisor-help" class="control-scale">
          {{ invalidDivisor ? '请输入大于或等于 1 的数值。' : `留空时使用全场最高 Charm（${formatCharm(globalMaxCharm)}）。` }}
        </div>
      </div>
      <div class="tuning-control">
        <div class="control-heading">
          <label for="vote-boost-percent">团队评级后放大</label>
          <output for="vote-boost-percent">×{{ (1 + boostPercent / 100).toFixed(2) }}</output>
        </div>
        <input id="vote-boost-percent" v-model.number="boostPercent" type="range" min="0" max="50"
          :aria-valuetext="`上调 ${boostPercent}%`" />
        <div class="control-scale"><span>当前上调 {{ boostPercent }}%</span><span>最多上调 50%</span></div>
      </div>
    </fieldset>

    <div class="chart-heading">
      <div>
        <h3>各队预计得票</h3>
        <p>按 {{ preview.totalAudience }} 位评审估算，投票概率范围为 5%–95%。正式票数由评审模拟产生。</p>
      </div>
      <div class="chart-legend"><span>已保存</span><span>本次试算</span></div>
    </div>
    <div class="vote-chart">
      <article v-for="row in rows" :key="row.teamId" class="vote-row">
        <div class="team-label">
          <strong>{{ row.teamName }}</strong>
          <small>评级 {{ row.teamRating }} · 系数 ×{{ row.teamWeight }}</small>
        </div>
        <div class="vote-comparison">
          <div class="bar-pair" aria-hidden="true">
            <div class="bar-track"><div class="bar saved-bar" :style="{ width: percentage(row.savedRate) }"></div></div>
            <div class="bar-track"><div class="bar preview-bar" :style="{ width: percentage(row.rate) }"></div></div>
          </div>
          <small>已保存 {{ percentage(row.savedRate) }}</small>
        </div>
        <div class="vote-figure">
          <strong>{{ percentage(row.rate) }}</strong>
          <small>约 {{ Math.round(row.rate * preview.totalAudience) }} 票</small>
        </div>
        <div class="vote-change" :class="{ increase: row.delta > 0, decrease: row.delta < 0 }">
          {{ row.delta > 0 ? '+' : '' }}{{ row.delta.toFixed(1) }} 个百分点
        </div>
        <small class="row-breakdown">
          Charm 均值 {{ row.avgCharmPerf.toFixed(1) }} · 最高 {{ row.maxCharmPerf.toFixed(1) }}
          · 除数 {{ formatCharm(row.divisor) }}
          · 基础 {{ percentage(row.charmRate) }} → 评级后 {{ percentage(row.ratedRate) }}
        </small>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { saveVoteTuning, type VoteTuning, type VoteTuningPreview, type VoteTuningTeam } from '../../services/voteTuningService'

const props = defineProps<{ preview: VoteTuningPreview; roundId: string }>()
const emit = defineEmits<{ saved: [preview: VoteTuningPreview] }>()
const maxCharmShare = ref(props.preview.tuning.maxCharmShare)
const boostPercent = ref(props.preview.tuning.boostPercent)
const divisorInput = ref(props.preview.tuning.charmDivisor?.toString() ?? '')
const badDivisorInput = ref(false)
const saving = ref(false)
const error = ref('')
const globalMaxCharm = computed(() => Math.max(1, ...props.preview.teams.map(team => team.globalMaxCharmPerf)))
const charmDivisor = computed(() => divisorInput.value === '' ? null : Number(divisorInput.value))
const invalidDivisor = computed(() => badDivisorInput.value || (charmDivisor.value !== null &&
  (!Number.isFinite(charmDivisor.value) || charmDivisor.value < 1)))
const draft = computed<VoteTuning>(() => ({
  maxCharmShare: maxCharmShare.value,
  charmDivisor: invalidDivisor.value ? props.preview.tuning.charmDivisor : charmDivisor.value,
  boostPercent: boostPercent.value
}))
const isDefaultTuning = computed(() => maxCharmShare.value === 50 && boostPercent.value === 0 &&
  divisorInput.value === '' && !badDivisorInput.value)
const dirty = computed(() => !matchesSavedTuning(props.preview.tuning))

function matchesSavedTuning(tuning: VoteTuning) {
  return maxCharmShare.value === tuning.maxCharmShare && boostPercent.value === tuning.boostPercent &&
    !invalidDivisor.value && charmDivisor.value === (tuning.charmDivisor ?? null)
}

watch(() => props.preview.tuning, (current, previous) => {
  if (matchesSavedTuning(previous)) {
    maxCharmShare.value = current.maxCharmShare
    boostPercent.value = current.boostPercent
    divisorInput.value = current.charmDivisor?.toString() ?? ''
  }
})

function changeDivisor(event: Event) {
  const input = event.target as HTMLInputElement
  divisorInput.value = input.value
  badDivisorInput.value = input.validity.badInput
}

function reset() {
  maxCharmShare.value = 50
  boostPercent.value = 0
  divisorInput.value = ''
  badDivisorInput.value = false
}

function clampRate(value: number) {
  return Math.max(0.05, Math.min(0.95, value))
}

function teamRates(team: VoteTuningTeam, tuning: VoteTuning) {
  const weightedCharm = (team.avgCharmPerf * (100 - tuning.maxCharmShare) + team.maxCharmPerf * tuning.maxCharmShare) / 100
  const divisor = tuning.charmDivisor ?? Math.max(1, team.globalMaxCharmPerf)
  const charmRate = weightedCharm / divisor
  const ratedRate = charmRate * team.teamWeight
  const boostedRate = ratedRate * (1 + tuning.boostPercent / 100)
  return { divisor, charmRate, ratedRate, rate: clampRate(clampRate(boostedRate) + team.eventVotes / props.preview.totalAudience) }
}

const rows = computed(() => props.preview.teams.map(team => {
  const { rate: savedRate } = teamRates(team, props.preview.tuning)
  const rates = teamRates(team, draft.value)
  return { ...team, savedRate, ...rates, delta: Math.round((rates.rate - savedRate) * 1000) / 10 }
}))

function percentage(value: number) {
  return `${(value * 100).toFixed(1)}%`
}

function formatCharm(value: number) {
  return Number(value.toFixed(2)).toString()
}

async function save() {
  if (saving.value || !dirty.value || invalidDivisor.value) return
  saving.value = true
  error.value = ''
  try {
    emit('saved', await saveVoteTuning(props.roundId, draft.value))
    MessagePlugin.success('已保存本轮得票率参数')
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : '保存本轮参数失败'
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.vote-tuning { --preview-accent: var(--td-brand-color, #2859d6); }
.tuning-controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 12px; border: 0; padding: 0; margin: 0 0 24px; min-inline-size: 0; }
.tuning-control { border: 1px solid var(--td-component-stroke, #ddd); border-radius: 12px; padding: 16px; }
.control-heading, .control-scale, .chart-heading { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.control-heading label { font-weight: 600; }
.control-heading output { color: var(--preview-accent); font-size: 24px; font-weight: 700; font-variant-numeric: tabular-nums; }
.tuning-control input { display: block; width: 100%; margin: 12px 0 6px; accent-color: var(--preview-accent); }
.divisor-input { box-sizing: border-box; padding: 5px 8px; border: 1px solid var(--td-component-stroke, #ddd); border-radius: 6px; color: inherit; background: var(--td-bg-color-container, #fff); font: inherit; }
.divisor-input[aria-invalid="true"] { border-color: var(--td-error-color, #ba2626); }
.control-scale, .chart-heading p, .vote-row small { color: var(--td-text-color-secondary, #555); font-size: 13px; }
.chart-heading { flex-wrap: wrap; margin-bottom: 12px; }
.chart-heading h3, .chart-heading p { margin: 0; }
.chart-heading h3 { margin-bottom: 4px; }
.chart-legend { display: flex; gap: 16px; font-size: 13px; }
.chart-legend span { display: inline-flex; gap: 6px; align-items: center; }
.chart-legend span::before { content: ''; width: 12px; height: 6px; border-radius: 3px; background: var(--td-text-color-placeholder, #999); }
.chart-legend span + span::before { background: var(--preview-accent); }
.vote-row { display: grid; grid-template-columns: minmax(100px, 1fr) minmax(120px, 3fr) minmax(74px, .7fr) minmax(100px, auto); align-items: center; gap: 6px 16px; padding: 14px 0; border-top: 1px solid var(--td-component-stroke, #ddd); }
.team-label, .vote-figure { display: grid; gap: 2px; min-width: 0; }
.team-label strong { overflow-wrap: anywhere; }
.vote-figure strong { font-size: 21px; font-variant-numeric: tabular-nums; }
.vote-change { text-align: right; font-size: 13px; white-space: nowrap; font-variant-numeric: tabular-nums; color: var(--td-text-color-secondary, #555); }
.increase { color: var(--td-success-color, #087752); }
.decrease { color: var(--td-error-color, #ba2626); }
.row-breakdown { grid-column: 2 / -1; }
.bar-pair { display: grid; gap: 4px; margin-bottom: 3px; }
.bar-track { height: 7px; border-radius: 4px; background: var(--td-bg-color-component, #eee); overflow: hidden; }
.bar { height: 100%; border-radius: inherit; }
.saved-bar { background: var(--td-text-color-placeholder, #999); }
.preview-bar { background: var(--preview-accent); }
@media (max-width: 640px) {
  .vote-row { grid-template-columns: minmax(0, 1fr) auto; gap: 7px 10px; }
  .vote-figure { text-align: right; }
  .vote-comparison { grid-row: 2; }
  .row-breakdown { grid-column: 1 / -1; }
}
</style>
