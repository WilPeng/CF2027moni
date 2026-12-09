<template>
  <section class="round-panel" aria-label="已揭晓的评审投票">
    <div class="round-panel-head"><h2>已揭晓的评审投票</h2></div>
    <RoundSections v-if="sections.length > 1" :model-value="activeTeamId" :sections="sections"
      label="选择队伍" @update:model-value="selectedTeamId = $event" />
    <TeamAudienceMatrix v-if="activeTeamId" :key="activeTeamId" :seats="seats" :open="open"
      :loading="loading" :failed="failed" @toggle="open = !open" @retry="retry++" />
    <p v-else class="round-inline-note">等待揭晓队伍投票。</p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import RoundSections from '../common/RoundSections.vue'
import TeamAudienceMatrix from '../common/TeamAudienceMatrix.vue'
import { getPlayerTeamAudienceMatrix } from '../../services/api'
import type { TeamAudienceMatrixSeat } from '../../types/performance'

const props = defineProps<{ roundId: string; teams: { teamId: string; teamName: string }[] }>()
const selectedTeamId = ref('')
const open = ref(true)
const retry = ref(0)
const seats = ref<TeamAudienceMatrixSeat[]>([])
const loading = ref(false)
const failed = ref(false)
const sections = computed(() => props.teams.map(team => ({ key: team.teamId, label: team.teamName })))
const activeTeamId = computed(() => sections.value.find(team => team.key === selectedTeamId.value)?.key ?? sections.value[0]?.key ?? '')

watch([() => props.roundId, activeTeamId, open, retry], async ([roundId, teamId, isOpen], _, onCleanup) => {
  seats.value = []
  failed.value = false
  loading.value = Boolean(isOpen && teamId)
  if (!isOpen || !teamId) return

  let active = true
  onCleanup(() => { active = false })
  try {
    const result = await getPlayerTeamAudienceMatrix(roundId, teamId)
    if (active) seats.value = result.seats
  } catch {
    if (active) failed.value = true
  } finally {
    if (active) loading.value = false
  }
}, { immediate: true })
</script>
