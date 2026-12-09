<template>
  <section class="round-panel overall-board" aria-label="公演总榜">
    <div class="round-panel-head overall-head">
      <div>
        <p v-if="!privateView" class="overall-status" :class="{ 'is-live': !published }">
          {{ published ? '最终排名' : '实时排名' }}
        </p>
        <h2>{{ privateView ? '公演总榜 · 后台预览' : '公演总榜' }}</h2>
      </div>
      <slot />
    </div>
    <div v-if="rows.length" class="round-table-scroll" tabindex="0" aria-label="各秀积分">
      <table class="round-table overall-table">
        <thead>
          <tr>
            <th scope="col">名次</th>
            <th scope="col">队伍</th>
            <th v-for="column in boardColumns" :key="column.key" scope="col">
              {{ column.label }}
              <span v-if="column.stageId !== undefined" class="stage-column-song">
                {{ column.songName ? '《' + column.songName + '》' : '曲目待定' }}
              </span>
            </th>
            <th scope="col" class="overall-total">总积分</th>
          </tr>
        </thead>
        <TransitionGroup tag="tbody" name="overall-order">
          <tr v-for="team in rows" :key="team.teamId" :class="{ 'overall-leader': team.rank === 1 }">
            <td><span :key="team.rank ?? 'pending'" class="overall-rank" :data-rank="team.rank">{{ team.rank ?? '—' }}</span></td>
            <th scope="row">
              {{ team.teamName }}
              <t-tag v-if="safeIds.has(team.teamId)" theme="success" variant="light" size="small">安全</t-tag>
            </th>
            <td v-for="column in boardColumns" :key="column.key">
              <span v-if="team.scores.has(column.key)" :key="team.scores.get(column.key)" class="overall-points">
                {{ formatPoints(team.scores.get(column.key) ?? 0) }}
              </span>
              <span v-else class="overall-pending">—</span>
            </td>
            <td class="overall-total"><strong :key="team.points" class="overall-points">{{ formatter.format(team.points) }}</strong></td>
          </tr>
        </TransitionGroup>
      </table>
    </div>
    <p v-else class="overall-note">等待本轮队伍名单</p>
    <p v-if="rows.length && !scored" class="overall-note">本轮各秀独立排名。</p>
    <p v-else-if="rows.length && !privateView && !published && rows[0].rank === null" class="overall-note">完整分数揭晓后，积分和排名将自动更新。</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { SafeShowTeam, ShowKind, ShowStanding, ShowStandingColumn } from '../../types/showFormat'

const props = defineProps<{
  columns: ShowStandingColumn[]
  standings: ShowStanding[]
  scored: boolean
  published?: boolean
  privateView?: boolean
  safeTeams?: SafeShowTeam[]
}>()
const safeIds = computed(() => new Set(props.safeTeams?.map(team => team.teamId)))
const columnKey = (kind: ShowKind, stageId?: string) => JSON.stringify([kind, stageId])
const boardColumns = computed(() => props.columns.map(column => ({ ...column, key: columnKey(column.kind, column.stageId) })))
const splitShows = computed(() => new Set(props.columns.filter(column => column.stageId !== undefined).map(column => column.kind)))
const rows = computed(() => props.standings.map(team => {
  const scores = new Map<string, number>()
  for (const { kind, stageId, scorePoints, bonusPoints } of team.breakdown) {
    const key = columnKey(kind, splitShows.value.has(kind) ? stageId : undefined)
    scores.set(key, (scores.get(key) ?? 0) + Math.round(scorePoints * 100) + Math.round(bonusPoints * 100))
  }
  return { ...team, scores }
}))
const formatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const formatPoints = (cents: number) => formatter.format(cents / 100)
</script>

<style scoped>
.overall-board.round-panel {
  --board-line: #31415b;
  --board-gold: #ffda84;
  color: #edf3ff;
  background: radial-gradient(ellipse at 85% 0, #263d62, transparent 56%), #121d30;
  border-color: var(--board-line);
  box-shadow: 0 12px 30px #121d3030;
  min-width: 0;
}
.overall-head h2 { color: #f7f9ff; font-size: clamp(1.35rem, 3vw, 2rem); }
.overall-head .overall-status {
  display: flex;
  align-items: center;
  gap: .45rem;
  margin: 0 0 .32rem;
  color: var(--board-gold);
  font-size: .78rem;
  font-weight: 700;
}
.overall-status.is-live::before {
  content: '';
  width: .44rem;
  height: .44rem;
  border-radius: 50%;
  background: currentColor;
  animation: overall-live 2200ms ease-out infinite;
}
.overall-board .round-table-scroll { border: 1px solid var(--board-line); border-radius: 10px; }
.overall-board .overall-table { min-width: max-content; }
.overall-board .overall-table :is(th, td) {
  padding: .6rem clamp(.55rem, 1.4vw, 1rem);
  border-color: var(--board-line);
  white-space: nowrap;
}
.overall-table thead { color: #b7c8e3; background: #10192bb3; font-size: .85rem; }
.stage-column-song { display: block; max-width: 10rem; margin-inline-start: auto; font-size: .72rem; white-space: normal; overflow-wrap: anywhere; }
.overall-table :is(th, td):nth-child(n + 3) { min-width: 4.5rem; text-align: right; }
.overall-table th[scope="row"] { font-weight: 650; }
.overall-table .overall-total { position: sticky; inset-inline-end: 0; background: #253044; color: var(--board-gold); }
.overall-table thead .overall-total { background: #222c3d; }
.overall-leader .overall-total { background: #333642; }
.overall-total strong { font-size: clamp(1.35rem, 3.2vw, 1.85rem); line-height: 1.1; }
.overall-leader { background: linear-gradient(90deg, #ffda8419, transparent 55%); }
.overall-points, .overall-rank { display: inline-block; font-variant-numeric: tabular-nums; animation: overall-land 630ms ease-out both; }
.overall-rank { padding: .16rem .38rem; min-width: 1.8rem; border-radius: 5px; background: #93aed822; text-align: center; }
.overall-rank[data-rank="1"] { background: var(--board-gold); color: #272018; font-weight: 850; }
.overall-pending, .overall-note { color: #b7c8e3; }
.overall-note { margin: .55rem 0 0; font-size: .83rem; }
.overall-order-move { transition: transform 620ms cubic-bezier(.2, .75, .2, 1); }
@keyframes overall-land {
  from { opacity: .45; transform: translateY(3px) scale(.93); text-shadow: 0 0 14px #ffda84; }
  55% { opacity: 1; transform: scale(1.08); }
  to { transform: none; }
}
@keyframes overall-live {
  from { box-shadow: 0 0 0 0 #ffda8477; }
  75%, to { box-shadow: 0 0 0 7px #ffda8400; }
}
@media (prefers-reduced-motion: reduce) {
  .overall-status.is-live::before, .overall-points, .overall-rank { animation: none; }
  .overall-order-move { transition: none; }
}
</style>
