<template>
  <div class="danger-list-controls">
    <label>
      筛选团
      <select v-model="team">
        <option value="">全部团</option>
        <option v-for="[id, name] in teams" :key="id ?? '__unassigned'" :value="id">{{ name }}</option>
      </select>
    </label>
    <label>
      排序
      <select v-model="sort">
        <option v-if="originalLabel" value="original">{{ originalLabel }}</option>
        <option value="team">按团</option>
        <option value="name">按姓名</option>
      </select>
    </label>
  </div>
</template>

<script setup lang="ts">
import type { DangerListSort } from '../../composables/useDangerList'

defineProps<{ teams: [string | null, string][]; originalLabel?: string }>()
const team = defineModel<string | null>('team', { required: true })
const sort = defineModel<DangerListSort>('sort', { required: true })
</script>

<style scoped>
.danger-list-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  margin: 8px 0;
}
.danger-list-controls label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}
.danger-list-controls select {
  max-width: 13rem;
  min-height: 32px;
  padding: 4px 8px;
  border: 1px solid var(--td-component-border);
  border-radius: 6px;
  color: inherit;
  background: var(--td-bg-color-container);
}
</style>
