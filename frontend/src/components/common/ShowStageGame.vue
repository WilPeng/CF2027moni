<template>
  <details class="stage-game" @toggle="opened = true">
    <summary>{{ open === false ? '查看舞台小游戏' : '舞台小游戏' }}</summary>
    <PlayerPerformanceDrawView v-if="opened" :key="JSON.stringify([roundId, kind, stageId, mode])" :stage-game="adapter" />
  </details>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'
import { doRequest } from '../../services/api'
import type { PerformanceGenerationMode } from '../../types/performance'
import type { ShowKind } from '../../types/showFormat'
import type { ShowStageGameAdapter, ShowStageGameState } from '../../types/showStageExperience'

const PlayerPerformanceDrawView = defineAsyncComponent(() => import('../../views/player/PlayerPerformanceDrawView.vue'))
const props = defineProps<{ roundId: string; kind: ShowKind; stageId: string; mode: PerformanceGenerationMode; open?: boolean }>()
const opened = ref(false)
const path = '/performance/show-format/game'

const adapter = computed<ShowStageGameAdapter>(() => {
  const { roundId, kind, stageId, mode } = props
  const query = new URLSearchParams({ roundId, kind, stageId })
  return {
    mode,
    load: () => doRequest<ShowStageGameState>(path + '?' + query),
    save: (value, tier) => doRequest<ShowStageGameState>(path, {
      method: 'POST',
      body: JSON.stringify({ roundId, kind, stageId, mode, value, tier })
    })
  }
})
</script>

<style scoped>
.stage-game { margin-block: 8px; }
.stage-game summary { cursor: pointer; font-weight: 600; }
</style>
