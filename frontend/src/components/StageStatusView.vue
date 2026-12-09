<template>
  <section class="stage-status-wrapper" :data-stage-state="status">
    <header v-if="showHeading" class="view-intro stage-intro">
      <div><h1>{{ title || currentStageName }}</h1><p>{{ currentRoundName }}</p></div>
      <t-tag :theme="status === 'completed' ? 'success' : status === 'current' ? 'primary' : 'default'" variant="light">
        {{ status === "completed" ? "历史记录" : status === "current" ? "进行中" : "未开放" }}
      </t-tag>
    </header>
    <section v-if="status === 'future'" class="stage-locked" aria-labelledby="stage-locked-label">
      <span class="stage-locked-icon" aria-hidden="true"><LockOnIcon /></span>
      <h2 id="stage-locked-label">该阶段尚未开放</h2>
      <p>当前赛程 · 第 {{ seasonStore.currentRoundNumber }} 公演 · {{ seasonStore.stageName }}</p>
    </section>
    <slot v-else-if="status === 'completed'" name="completed" />
    <slot v-else name="current" />
  </section>
</template>

<script setup lang="ts">
import { LockOnIcon } from 'tdesign-icons-vue-next'
import { computed } from 'vue'
import { useSeasonStore } from '../stores/seasonStore'
import { STAGE_NAMES } from '../types/season'
import type { StageType, StageStatus } from '../types/season'

const props = withDefaults(defineProps<{
  /** 轮次 */
  round: number
  /** 阶段 */
  stage: StageType
  /** 外部传入的状态（可选，如果不传则自动计算） */
  status?: StageStatus
  title?: string
  showHeading?: boolean
}>(), {
  status: undefined,
  showHeading: true,
})

const seasonStore = useSeasonStore()

// 计算当前页面状态
const pageStatus = computed<StageStatus>(() => {
  if (props.status !== undefined) {
    return props.status
  }
  return seasonStore.getStageStatus(props.round, props.stage)
})

// 使用计算属性
const status = computed(() => pageStatus.value)

// 当前轮次名称
const currentRoundName = computed(() => {
  if (props.round === 1) return '一公'
  if (props.round === 2) return '二公'
  if (props.round === 3) return '三公'
  if (props.round === 4) return '四公'
  return `第${props.round}公`
})

// 当前阶段名称
const currentStageName = computed(() => {
  return STAGE_NAMES[props.stage] || props.stage
})
</script>

<style scoped>
.stage-status-wrapper { min-width: 0; }
.stage-locked { min-height: clamp(220px,40vh,340px); padding: 25px; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); }
.stage-locked h2 { margin: 13px 0 4px; font-size: 1.25rem; color: var(--ink); }
.stage-locked p { margin: 0; color: var(--ink-muted); }
.stage-locked-icon { display: grid; place-items: center; width: 48px; height: 48px; border-radius: 13px; font-size: 25px; color: var(--accent); background: var(--accent-soft); }
</style>
