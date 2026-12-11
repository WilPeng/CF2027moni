<template>
  <div class="team-workspace work-view" data-layout="play">
    <RoundSections v-model="section" :sections="sections" label="组队界面" />
    <TeamChatPanel v-if="section === 'chat'" :key="`${authStore.currentUser?.id}:${round}`" :round-id="'round-' + round" :initial-section="chatSection" />
    <router-view v-else />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import RoundSections from '../../components/common/RoundSections.vue'
import TeamChatPanel from '../../components/common/TeamChatPanel.vue'
import { useAuthStore } from '../../stores/authStore'

const route = useRoute()
const authStore = useAuthStore()
const round = computed(() => Number(route.params.round) || 1)
const sections = [
  { key: 'grouping', label: '组队' },
  { key: 'chat', label: '队内聊天室' }
] as const
const section = ref<(typeof sections)[number]['key']>('grouping')
watch(() => route.query.tab, tab => { section.value = tab === 'chat' ? 'chat' : 'grouping' }, { immediate: true })
const chatSection = computed(() => route.query.section === 'decisions' || route.query.section === 'lineup' ? route.query.section : 'messages')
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
