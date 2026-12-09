<template>
  <div ref="chartNode" class="difficulty-chart" role="img" :aria-label="label"></div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { init, use } from 'echarts/core'
import type { EChartsType } from 'echarts/core'
import type { EChartsOption } from 'echarts'
import { BarChart } from 'echarts/charts'
import { DataZoomComponent, GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { useAuthStore } from '../../stores/authStore'
import type { DifficultyChartTheme } from '../../utils/songDifficultyCharts'

use([BarChart, DataZoomComponent, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

const props = defineProps<{ label: string; build: (theme: DifficultyChartTheme) => EChartsOption }>()
const emit = defineEmits<{ point: [index: number] }>()
const chartNode = ref<HTMLElement>()
const auth = useAuthStore()
let chart: EChartsType | undefined
let resize: ResizeObserver | undefined

function renderChart() {
  if (!chart || !chartNode.value) return
  const styles = getComputedStyle(chartNode.value)
  const theme = {
    ink: styles.getPropertyValue('--ink').trim(),
    muted: styles.getPropertyValue('--ink-muted').trim(),
    grid: styles.getPropertyValue('--line').trim(),
    surface: styles.getPropertyValue('--surface').trim(),
    dark: auth.theme === 'dark',
  }
  chart.setOption({
    animationDuration: 220,
    textStyle: { fontFamily: 'Segoe UI, Microsoft YaHei UI, PingFang SC, sans-serif', color: theme.ink },
    ...props.build(theme),
  }, { notMerge: true })
}

onMounted(() => {
  if (!chartNode.value) return
  chart = init(chartNode.value)
  chart.on('click', 'series', event => {
    if ('dataIndex' in event && typeof event.dataIndex === 'number') emit('point', event.dataIndex)
  })
  renderChart()
  resize = new ResizeObserver(() => chart?.resize())
  resize.observe(chartNode.value)
})

watch([() => props.build, () => auth.theme], renderChart, { flush: 'post' })
onBeforeUnmount(() => {
  resize?.disconnect()
  chart?.dispose()
})
</script>

<style scoped>
.difficulty-chart { width: 100%; height: 100%; min-width: 0; }
</style>
