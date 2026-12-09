<template>
  <div class="audience-board">
    <div v-if="visibleGroups.length" class="audience-groups" aria-live="polite">
      <section v-for="group in visibleGroups" :key="group.ranks.join(',')" class="audience-group">
        <div class="audience-group-heading">
          <h3>{{ groupTitle(group.ranks) }}入围名单</h3>
          <button v-if="dismissible" type="button" class="dismiss-group"
            :aria-label="'关闭' + groupTitle(group.ranks) + '入围名单'" @click="dismissedGroups = [...dismissedGroups, group.ranks.join(',')]">×</button>
        </div>
        <p>名单按姓名排列</p>
        <ul>
          <li v-for="(name, index) in group.names" :key="index">{{ name }}</li>
        </ul>
      </section>
    </div>

    <div class="round-table-scroll">
      <table class="round-table audience-table" aria-label="喜爱度排行榜">
        <thead>
          <tr>
            <th v-if="selectable" scope="col">选择</th>
            <th scope="col">排名</th>
            <th v-for="column in columns" :key="column.field" scope="col">{{ column.label }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in state.rows" :key="row.rank" :class="{ 'audience-leader': row.rank === 1 && row.playerName !== undefined }">
            <td v-if="selectable"><slot name="select" :rank="row.rank" /></td>
            <th scope="row"><span class="audience-rank" :data-rank="row.rank"><slot name="rank" :row="row">第 {{ row.rank }} 名</slot></span></th>
            <td v-for="column in columns" :key="column.field">
              <span :key="row[column.field] !== undefined ? 'revealed' : 'pending'" :class="{ 'audience-landing': row[column.field] !== undefined }">
              <slot name="cell" :row="row" :field="column.field" :label="column.label">
                <span v-if="row[column.field] !== undefined" class="audience-revealed">
                  {{ row[column.field] ?? '—' }}<template v-if="column.field === 'votes'"> 票</template>
                </span>
                <span v-else class="audience-hidden">待揭晓</span>
              </slot>
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { AudienceRevealField, AudienceRevealState } from '../../types/performance'

const props = defineProps<{ state: AudienceRevealState; selectable?: boolean; dismissible?: boolean }>()
const dismissedGroups = defineModel<string[]>('dismissedGroups', { default: () => [] })
const visibleGroups = computed(() => props.dismissible
  ? props.state.groups.filter(group => !dismissedGroups.value.includes(group.ranks.join(',')))
  : props.state.groups)

const columns: { field: AudienceRevealField; label: string }[] = [
  { field: 'playerName', label: '选手姓名' },
  { field: 'teamName', label: '团' },
  { field: 'votes', label: '票数' }
]

function groupTitle(ranks: number[]) {
  if (ranks.every((rank, index) => rank === index + 1)) return '前 ' + ranks.length + ' 名'
  return '第 ' + ranks.join('、') + ' 名'
}
</script>

<style scoped>
.audience-board, .audience-groups {
  display: grid;
  gap: 12px;
}

.audience-group {
  padding: 14px 16px;
  border: 1px solid var(--td-component-stroke, #dce1ea);
  border-inline-start: 4px solid #ffd682;
  border-radius: 8px;
  background: linear-gradient(110deg, #121c30, #263d62);
  color: #f7f9ff;
  animation: audience-reveal 670ms cubic-bezier(.15, .8, .25, 1) both;
}

.audience-group h3, .audience-group p, .audience-group ul {
  margin: 0;
}

.audience-group-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: .75rem; }
.dismiss-group { flex: 0 0 30px; width: 30px; height: 30px; padding: 0; border: 1px solid #d5e0f387; border-radius: 6px; background: transparent; color: inherit; font: 1.3rem/1 sans-serif; cursor: pointer; }
.dismiss-group:hover { background: #d5e0f329; }

.audience-group p {
  margin-block: 4px 10px;
  color: #c1d0e9;
}

.audience-group ul {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 0;
  list-style: none;
}

.audience-group li {
  border-radius: 6px;
  background: #e7eefb;
  color: #1d2c49;
  padding: 5px 12px;
  font-weight: 600;
}

.audience-table th, .audience-table td {
  white-space: nowrap;
}

.audience-table tbody th {
  font-variant-numeric: tabular-nums;
}

.audience-table thead {
  background: #182743;
  color: #eef4ff;
}
.audience-rank { display: inline-block; font-weight: 750; }
.audience-leader { background: #ffd68222; }
.audience-leader .audience-rank { color: #3a2914; padding: .2rem .5rem; border-radius: 5px; background: #ffd682; }
.audience-landing {
  display: inline-block;
  animation: audience-reveal 660ms cubic-bezier(.15, .8, .25, 1) both;
}

.audience-revealed {
  display: inline-block;
  font-weight: 600;
}

.audience-hidden {
  color: var(--td-text-color-secondary, #555);
}

@keyframes audience-reveal {
  from { opacity: 0; transform: translateY(8px) scale(.93); text-shadow: 0 0 14px #f4ba66; }
  60% { transform: translateY(0) scale(1.05); }
  to { opacity: 1; transform: translateY(0); }
}

@media (prefers-reduced-motion: reduce) {
  .audience-group, .audience-landing { animation: none; }
}
</style>
