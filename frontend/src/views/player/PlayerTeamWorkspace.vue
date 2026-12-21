<template>
  <div class="team-workspace work-view" data-layout="play">
    <RoundSections :model-value="section" :sections="sections" label="队伍工作区" @update:model-value="selectSection" />
    <router-view v-if="section === 'grouping'" />
    <TeamChatPanel v-if="chatVisited" v-show="section === 'chat'" :key="workspaceKey" :round-id="roundId" />
    <template v-if="section === 'decisions'">
      <SongBallotPanel :key="workspaceKey + ':team'" :round-id="roundId" kind="team_show" in-chat />
      <SongBallotPanel :key="workspaceKey + ':x'" :round-id="roundId" kind="x_show" :preceding-kinds="['team_show']" />
      <SongBallotPanel :key="workspaceKey + ':pk'" :round-id="roundId" kind="pk_show" :preceding-kinds="['team_show', 'x_show']" />
    </template>
    <ShowLineupPanel v-else-if="section === 'lineup'" :key="workspaceKey" :round-id="roundId" mode="cast" team-workspace />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import RoundSections from '../../components/common/RoundSections.vue'
import TeamChatPanel from '../../components/common/TeamChatPanel.vue'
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
  return tab === 'chat' || tab === 'decisions' || tab === 'lineup' ? tab : 'grouping'
})
const chatVisited = ref(false)
watch(workspaceKey, () => { chatVisited.value = section.value === 'chat' })
watch(section, value => { if (value === 'chat') chatVisited.value = true }, { immediate: true })

function selectSection(value: Section) {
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
