<template>
  <div class="team-workspace work-view" data-layout="play">
    <RoundSections :model-value="section" :sections="sections" label="队伍工作区" @update:model-value="selectSection" />
    <router-view v-if="section === 'grouping'" />
    <template v-if="section === 'decisions'">
      <SongBallotPanel :key="workspaceKey + ':team'" :round-id="roundId" kind="team_show" in-chat />
      <SongBallotPanel :key="workspaceKey + ':x'" :round-id="roundId" kind="x_show" :preceding-kinds="['team_show']" />
      <SongBallotPanel :key="workspaceKey + ':pk'" :round-id="roundId" kind="pk_show" :preceding-kinds="['team_show', 'x_show']" />
    </template>
    <ShowLineupPanel v-else-if="section === 'lineup'" :key="workspaceKey" :round-id="roundId" mode="cast" team-workspace />
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import RoundSections from '../../components/common/RoundSections.vue'
import SongBallotPanel from '../../components/common/SongBallotPanel.vue'
import ShowLineupPanel from '../../components/common/ShowLineupPanel.vue'
import { useAuthStore } from '../../stores/authStore'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const round = computed(() => Number(route.params.round) || 1)
const roundId = computed(() => 'round-' + round.value)
const workspaceKey = computed(() => `${authStore.currentUser?.id}:${round.value}`)
const sections = [
  { key: 'grouping', label: '组队' },
  { key: 'chat', label: '队内聊天室' },
  { key: 'decisions', label: '选歌决策' },
  { key: 'lineup', label: '参演名单' }
] as const
type Section = (typeof sections)[number]['key']
const section = computed<Section>(() => {
  const { tab, section: oldSection } = route.query
  if (tab === 'chat' && (oldSection === 'decisions' || oldSection === 'lineup')) return oldSection
  return tab === 'decisions' || tab === 'lineup' ? tab : 'grouping'
})
const chatLocation = computed(() => ({ name: 'PlayerChat', query: { tab: 'team', round: round.value } }))

watch(() => route.query, ({ tab, section }) => {
  if (tab === 'chat' && section !== 'decisions' && section !== 'lineup' && route.params.round) {
    void router.replace(chatLocation.value)
  }
}, { immediate: true })

function selectSection(value: Section) {
  if (value === 'chat') {
    void router.push(chatLocation.value)
    return
  }
  const query = { ...route.query }
  delete query.section
  if (value === 'grouping') delete query.tab
  else query.tab = value
  void router.replace({ query })
}
</script>

<style scoped>
.team-workspace > :deep(.work-view[data-layout]) {
  width: 100%;
  min-height: 0;
  margin: 0;
  padding: 0;
  background: transparent;
}
</style>
