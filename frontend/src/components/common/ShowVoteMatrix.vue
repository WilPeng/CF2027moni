<template>
  <t-dialog :visible="true" :header="title" width="min(1180px, 94vw)" :footer="false"
    :close-on-overlay-click="false" @close="$emit('close')">
    <div v-if="$slots.actions" class="matrix-toolbar"><slot name="actions" /></div>
    <div v-if="failure" class="matrix-error" role="alert">
      <p>{{ failure }}</p>
      <t-button variant="outline" @click="load">重新读取</t-button>
    </div>
    <t-loading v-else-if="!matrix" text="正在读取评审席…" />
    <template v-else>
      <div v-if="showSummary" class="matrix-toolbar">
        <t-tag theme="primary" variant="light">总席位 {{ matrix.total }}</t-tag>
        <span v-if="matrix.abstainRate != null" class="round-inline-note">
          {{ matrix.stageId ? '本场' : '本组' }}弃权概率 {{ percent.format(matrix.abstainRate) }}
        </span>
        <span class="round-inline-note">悬停座位查看评审资料和投票</span>
      </div>
      <ul class="matrix-legend" aria-label="投票对象颜色图例">
        <li v-if="approval">
          <span class="swatch swatch-yes" aria-hidden="true" />
          <span>投票（YES）</span>
          <small v-if="showSummary">{{ approvalVotes }} 人</small>
        </li>
        <template v-else>
          <li v-for="target in matrix.columns" :key="target.id">
            <span class="swatch" :style="{ background: colorsByTarget.get(target.id) }" aria-hidden="true" />
            <span>{{ target.label }}</span>
            <small v-if="target.playerId">{{ target.teamName || stagesById.get(target.stageId)?.teamName }}</small>
          </li>
        </template>
        <li>
          <span class="swatch swatch-empty" aria-hidden="true" />
          <span>{{ emptyVote }}</span>
          <small v-if="showSummary && approval">{{ matrix.total - approvalVotes }} 人</small>
          <small v-else-if="showSummary && matrix.abstentions != null">{{ matrix.abstentions }} 人</small>
        </li>
      </ul>
      <div class="seats-grid" role="group" aria-label="大众评审座位矩阵" @scroll.passive="hideTooltip">
        <button v-for="seat in matrix.rows" :key="seat.seatNumber" :id="seatId(seat)" type="button" class="seat"
          :class="{ 'seat-yes': approval && seat.choices.length }"
          :style="{ backgroundColor: approval ? undefined : colorsByTarget.get(seat.choices[0] ?? '') }"
          :aria-label="seatLabel(seat)" @pointerenter="hoveredSeat = seat" @pointerleave="hideTooltip"
          @focus="showKeyboardTooltip(seat, $event)" @blur="hideTooltip">
          <span class="seat-number">{{ seat.seatNumber }}</span>
          <span class="seat-name">{{ seat.name || '评审' }}</span>
          <span class="seat-occupation">{{ seat.occupation || '—' }}</span>
        </button>
      </div>
      <t-tooltip v-if="hoveredSeat" :key="hoveredSeat.seatNumber" :trigger-element="'#' + seatId(hoveredSeat)"
        :visible="true" placement="top" :z-index="5000" :overlay-style="{ pointerEvents: 'none' }">
        <template #content>
          <div class="matrix-tooltip" role="tooltip">
            <strong>{{ hoveredSeat.seatNumber }} 号评审 · {{ hoveredSeat.name || '未知姓名' }}</strong>
            <div>{{ ageLabel(hoveredSeat) || '年龄未知' }} · {{ hoveredSeat.occupation || '职业未知' }}</div>
            <div class="tooltip-vote">{{ voteLabel(hoveredSeat) }}</div>
          </div>
        </template>
      </t-tooltip>
    </template>
  </t-dialog>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { showLabels } from '../../types/showFormat'
import { pkStageName } from '../../utils/pkShow'
import type { ScheduledStage, ShowKind, ShowVoteMatrix } from '../../types/showFormat'
import { getShowVoteMatrix } from '../../services/showFormatService'

const props = defineProps<{ roundId: string; kind: ShowKind; group: string; stageId?: string; stages: ScheduledStage[]; showSummary?: boolean }>()
defineEmits<{ close: [] }>()
const matrix = ref<ShowVoteMatrix>()
type Seat = ShowVoteMatrix['rows'][number]
const hoveredSeat = ref<Seat | null>(null)
const failure = ref('')
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 })
const seatPrefix = 'show-matrix-' + useId()
const stagesById = computed(() => new Map(props.stages.map(stage => [stage.id, stage])))
const title = computed(() => {
  const stage = props.stageId ? stagesById.value.get(props.stageId) : undefined
  const name = stage ? (props.kind === 'pk_show' ? pkStageName(stage) : stage.name) : props.group
  return [showLabels[props.kind], name, props.stageId ? '评审矩阵' : '共享评审矩阵'].filter(Boolean).join(' · ')
})
const approval = computed(() => matrix.value?.mode === 'approval')
const approvalVotes = computed(() => matrix.value?.columns[0]?.votes ?? 0)
const emptyVote = computed(() => approval.value ? '未投票（NO）' : '弃权')
const targetsById = computed(() => new Map(matrix.value?.columns.map(target => [target.id, target])))
const colorsByTarget = computed(() => {
  const scope = JSON.stringify([matrix.value?.roundId ?? props.roundId, props.kind, props.group, ...(props.stageId ? [props.stageId] : [])])
  const baseHue = colorHash(scope) % 360
  const targets = (matrix.value?.columns ?? []).map(({ id }) => ({ id, order: colorHash(scope + ':' + id) }))
  targets.sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
  return new Map(targets.map(({ id }, index) => {
    const hue = (baseHue + 137.508 * index) % 360
    const lightness = 76 + (Math.floor(index / 12) % 3) * 5
    return [id, `hsl(${hue} 74% ${lightness}%)`]
  }))
})

function colorHash(text: string) {
  let hash = 2166136261
  for (const char of text) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619)
  return hash >>> 0
}

function seatId(seat: Seat) {
  return seatPrefix + '-' + seat.seatNumber
}

function ageLabel(seat: Seat) {
  return Number.isFinite(seat.age) ? seat.age + ' 岁' : ''
}

function voteLabel(seat: Seat) {
  const target = targetsById.value.get(seat.choices[0] ?? '')
  if (!target) return emptyVote.value
  return '投票给 ' + target.label + (approval.value ? '（YES）' : '')
}

function seatLabel(seat: Seat) {
  return [seat.seatNumber + '号评审', seat.name, ageLabel(seat), seat.occupation, voteLabel(seat)].filter(Boolean).join(' · ')
}

function showKeyboardTooltip(seat: Seat, event: FocusEvent) {
  if ((event.currentTarget as HTMLElement).matches(':focus-visible')) hoveredSeat.value = seat
}

function hideTooltip() {
  hoveredSeat.value = null
}

async function load() {
  failure.value = ''
  try {
    matrix.value = await getShowVoteMatrix(props.roundId, props.kind, props.group, props.stageId)
  } catch (error) {
    failure.value = error instanceof Error ? error.message : '评审投票读取失败'
  }
}

onMounted(load)
</script>

<style scoped>
.matrix-toolbar, .matrix-legend { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; }
.matrix-legend { padding: 0; margin: 10px 0 12px; max-height: 120px; overflow: auto; list-style: none; }
.matrix-legend li { display: inline-flex; gap: 5px; align-items: center; font-size: 13px; }
.matrix-legend small { color: var(--td-text-color-secondary); }
.swatch { width: .8rem; height: .8rem; flex-shrink: 0; border: 1px solid var(--td-component-stroke); border-radius: 3px; }
.swatch-empty { background: #fff; }
.swatch-yes, .seat.seat-yes { background: #8bd5a0; }
.seats-grid {
  display: grid;
  grid-template-columns: repeat(20, minmax(0, 1fr));
  align-content: start;
  gap: 4px;
  max-height: min(52vh, 480px);
  overflow: auto;
  padding: 8px;
  background: var(--td-bg-color-secondarycontainer);
  border: 1px solid var(--td-component-stroke);
  border-radius: 8px;
}
.seat {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: center;
  gap: 2px;
  width: 100%;
  min-width: 0;
  min-height: 48px;
  aspect-ratio: 1;
  padding: 3px;
  border: 1px solid var(--td-component-stroke);
  border-radius: 4px;
  background: #fff;
  color: #172033;
  font: inherit;
  cursor: help;
  overflow: hidden;
}
.seat:hover, .seat:focus-visible { outline: 2px solid var(--td-brand-color); outline-offset: -2px; }
.seat span { display: block; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: center; }
.seat-number { font-size: 10px; font-variant-numeric: tabular-nums; color: #35435d; }
.seat-name { font-size: 11px; font-weight: 600; }
.seat-occupation { font-size: 9px; color: #35435d; }
.matrix-tooltip {
  max-width: min(390px, calc(100vw - 16px));
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.tooltip-vote { margin-top: 3px; font-weight: 600; }
.matrix-error { color: var(--td-error-color); }
@media (max-width: 1050px) { .seats-grid { grid-template-columns: repeat(15, minmax(0, 1fr)); } }
@media (max-width: 800px) { .seats-grid { grid-template-columns: repeat(10, minmax(0, 1fr)); } }
@media (max-width: 540px) { .seats-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
</style>
