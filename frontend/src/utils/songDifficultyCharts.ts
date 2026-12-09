import type { EChartsOption } from 'echarts'
import type { Attrs, RatingProbs } from './songRating.ts'
import { attributeKeys, goodProbability, ratingGrades } from './songDifficulty.ts'

export interface DifficultyChartTheme {
  ink: string
  muted: string
  grid: string
  surface: string
  dark: boolean
}

type RatingRow = { name: string; rating: RatingProbs }
const labels = ['Vocal', 'Dance', 'Charm']
const skillColors = (theme: DifficultyChartTheme) => theme.dark ? ['#a69bff', '#58cdd2', '#efad72'] : ['#6b58d4', '#148b98', '#ba6b29']
const ratingColors = (theme: DifficultyChartTheme) => theme.dark
  ? ['#b2a1ff', '#78a3ff', '#55c5bb', '#efad72', '#f6849b']
  : ['#744fbd', '#4b73de', '#269b92', '#db9a52', '#d2637d']

const percent = (value: number) => value * 100
const percentLabel = (value: unknown) => typeof value === 'number' ? value.toFixed(1) + '%' : String(value)
const axis = (theme: DifficultyChartTheme) => ({
  axisLabel: { color: theme.muted },
  axisLine: { lineStyle: { color: theme.grid } },
  axisTick: { show: false },
  splitLine: { lineStyle: { color: theme.grid } },
  nameTextStyle: { color: theme.muted },
})
const legend = (theme: DifficultyChartTheme) => ({ bottom: 1, textStyle: { color: theme.muted }, itemWidth: 10, itemHeight: 8 })
const tooltip = (theme: DifficultyChartTheme) => ({
  renderMode: 'richText' as const, confine: true, backgroundColor: theme.surface, borderColor: theme.grid,
  textStyle: { color: theme.ink },
})
const shortNumber = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format

export function distributionChart(roster: readonly Attrs[], theme: DifficultyChartTheme): EChartsOption {
  if (!roster.length) return {}
  const values = roster.flatMap(player => attributeKeys.map(key => player[key]))
  const min = values.reduce((value, next) => Math.min(value, next), Infinity)
  const max = values.reduce((value, next) => Math.max(value, next), 0)
  const binCount = Math.max(4, Math.min(9, Math.ceil(Math.sqrt(roster.length))))
  const rawStep = Math.max((max - min) / binCount, 1)
  const magnitude = 10 ** Math.floor(Math.log10(rawStep))
  const step = ([1, 2, 2.5, 5, 10].find(factor => factor * magnitude >= rawStep) ?? 10) * magnitude
  const start = Math.floor(min / step) * step
  const bins = Math.floor((max - start) / step) + 1
  const counts = attributeKeys.map(key => {
    const data = Array<number>(bins).fill(0)
    for (const player of roster) data[Math.floor((player[key] - start) / step)]!++
    return data
  })

  return {
    color: skillColors(theme), legend: legend(theme),
    tooltip: { ...tooltip(theme), trigger: 'axis', axisPointer: { type: 'shadow' } },
    grid: { top: 16, right: 12, bottom: 42, left: 10, containLabel: true },
    xAxis: {
      ...axis(theme), type: 'category',
      data: Array.from({ length: bins }, (_, i) => `${start + i * step} ≤ 属性 < ${start + (i + 1) * step}`),
      axisLabel: { ...axis(theme).axisLabel, hideOverlap: true, fontSize: 11, formatter: (_value: string, index: number) => shortNumber(start + index * step) },
    },
    yAxis: { ...axis(theme), type: 'value', minInterval: 1, splitNumber: 4 },
    series: counts.map((data, i) => ({ type: 'bar', name: labels[i], data, barMaxWidth: 17, itemStyle: { borderRadius: [3, 3, 0, 0] } })),
  }
}

export function thresholdImpact(rows: readonly { label: string; count: number }[], active: number, theme: DifficultyChartTheme): EChartsOption {
  const colors = [...skillColors(theme), theme.dark ? '#82dbad' : '#29845e']
  return {
    grid: { top: 12, right: 28, bottom: 20, left: 3, containLabel: true },
    tooltip: { ...tooltip(theme), trigger: 'axis', valueFormatter: value => String(value) + ' 人' },
    xAxis: { ...axis(theme), type: 'value', minInterval: 1, splitNumber: 4 },
    yAxis: { ...axis(theme), type: 'category', inverse: true, data: rows.map(row => row.label) },
    series: [{
      type: 'bar', name: '人数', barMaxWidth: 17,
      label: { show: true, position: 'right', color: theme.ink },
      data: rows.map((row, index) => ({
        value: row.count,
        itemStyle: { color: colors[index], opacity: active < 0 || index === active ? 1 : 0.4, borderRadius: [0, 3, 3, 0] },
      })),
    }],
  }
}

export function ratingComparison(rows: readonly RatingRow[], theme: DifficultyChartTheme): EChartsOption {
  return {
    color: ratingColors(theme), legend: legend(theme),
    grid: { top: 12, right: 15, bottom: 41, left: 6, containLabel: true },
    tooltip: { ...tooltip(theme), trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: percentLabel },
    xAxis: { ...axis(theme), type: 'value', min: 0, max: 100, interval: 25, axisLabel: { color: theme.muted, formatter: '{value}%' } },
    yAxis: { ...axis(theme), type: 'category', inverse: true, data: rows.map(row => row.name), splitLine: { show: false } },
    series: ratingGrades.map(grade => ({
      name: grade, type: 'bar', stack: 'rating', barMaxWidth: 25, data: rows.map(row => percent(row.rating[grade])),
    })),
  }
}

export function poolComparison(rows: readonly RatingRow[], theme: DifficultyChartTheme): EChartsOption {
  const scroll = rows.length > 7
  return {
    color: [skillColors(theme)[1]!, ratingColors(theme)[4]!], legend: legend(theme),
    grid: { top: 12, right: scroll ? 27 : 14, bottom: 41, left: 5, containLabel: true },
    tooltip: { ...tooltip(theme), trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: percentLabel },
    xAxis: { ...axis(theme), type: 'value', min: 0, max: 100, interval: 25, axisLabel: { color: theme.muted, formatter: '{value}%' } },
    yAxis: {
      ...axis(theme), type: 'category', inverse: true, splitLine: { show: false }, data: rows.map(row => row.name),
      axisLabel: { ...axis(theme).axisLabel, width: 94, overflow: 'truncate' },
    },
    dataZoom: scroll ? [{
      type: 'slider', yAxisIndex: 0, startValue: 0, endValue: 6, width: 11, right: 2, showDetail: false,
      borderColor: theme.grid, textStyle: { color: theme.muted },
    }] : [],
    series: [
      { name: 'B 及以上', type: 'bar', barMaxWidth: 12, data: rows.map(row => percent(goodProbability(row.rating))) },
      { name: 'D', type: 'bar', barMaxWidth: 12, data: rows.map(row => percent(row.rating.D)) },
    ],
  }
}
