<template>
  <section v-if="matches.length" class="round-panel">
    <header class="round-panel-head"><h3>PK 对战结果</h3></header>
    <div class="pk-results">
      <article v-for="match in matches" :key="match.matchNumber" class="pk-result">
        <h4>第 {{ match.matchNumber }} 场 · {{ matchupSourceLabel(match.source) }}</h4>
        <ul>
          <li v-for="team in match.teams" :key="team.teamId">
            <strong>{{ team.teamName }}</strong>
            <span class="pk-score">{{ team.score.toLocaleString('zh-CN', { maximumFractionDigits: 4 }) }}</span>
            <t-tag :theme="outcomes[team.outcome].theme" variant="light" size="small">{{ outcomes[team.outcome].label }}</t-tag>
          </li>
        </ul>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { matchupSourceLabel } from '../../types/showFormat'
import type { MatchupResult } from '../../types/showFormat'

defineProps<{ matches: MatchupResult[] }>()
const outcomes = {
  safe: { label: '安全', theme: 'success' },
  danger: { label: '本场危险', theme: 'danger' },
  tied: { label: '同分待定', theme: 'warning' },
  unassigned: { label: '无资格判定', theme: 'default' }
} as const
</script>

<style scoped>
.pk-results { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 12px; }
.pk-result { min-width: 0; border: 1px solid var(--td-component-stroke); border-radius: 8px; padding: 12px; }
.pk-result h4 { margin: 0 0 8px; }
.pk-result ul { margin: 0; padding: 0; list-style: none; }
.pk-result li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 8px; padding-block: 6px; border-top: 1px solid var(--td-component-stroke); }
.pk-result strong { overflow-wrap: anywhere; }
.pk-score { font-variant-numeric: tabular-nums; color: var(--td-text-color-secondary); }
</style>
