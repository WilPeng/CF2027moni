<template>
  <section v-if="teams.length" class="round-panel">
    <div class="round-panel-head"><h2>安全团</h2></div>
    <ul class="safety-list">
      <li v-for="team in teams" :key="team.teamId">
        <t-tag theme="success" variant="light">全员安全</t-tag>
        <strong>{{ team.teamName }}</strong>
        <span v-if="team.reasons.length" class="round-inline-note">{{ team.reasons.map(safetyReasonLabel).join('、') }}</span>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { safetyReasonLabel } from '../../types/showFormat'
import type { SafeShowTeam } from '../../types/showFormat'

defineProps<{ teams: SafeShowTeam[] }>()
</script>

<style scoped>
.safety-list { display: grid; gap: .6rem; padding: 0; margin: 0; list-style: none; }
.safety-list li { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; }
</style>
