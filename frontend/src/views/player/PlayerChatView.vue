<template>
  <div class="work-view" data-layout="player-chat">
    <PlayerChatWorkspace :tab="tab" :round="round" :active="!chat.popup.value" @select="select" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PlayerChatWorkspace from '../../components/player/PlayerChatWorkspace.vue'
import { chatRound, type ChatTab, usePlayerChat } from '../../composables/usePlayerChat'

const chat = usePlayerChat()
const route = useRoute()
const router = useRouter()
const tab = computed(() => route.query.tab === 'team' ? 'team' : 'public')
const round = computed(() => chatRound(route.query.round))

function select(tab: ChatTab, round: number) {
  void router.replace({ query: { tab: tab === 'team' ? 'team' : undefined, round: round || undefined } })
}
</script>

<style scoped>
.work-main > .work-view[data-layout="player-chat"] { max-width: 1180px; }
</style>
