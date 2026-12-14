<template>
  <details class="lineup-song" @toggle="expanded = ($event.currentTarget as HTMLDetailsElement).open">
    <summary :aria-label="`查看《${song.name}》歌曲细则`">歌曲细则</summary>
    <div v-if="expanded" class="lineup-song-content">
      <RoundSongDetails :song="song" show-description />
      <SongRatingDetail v-if="attributes" :song="song" :attributes="attributes" hide-song-parameters />
    </div>
  </details>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Song } from '../../types/song'
import { useAuthStore } from '../../stores/authStore'
import RoundSongDetails from './RoundSongDetails.vue'
import SongRatingDetail from './SongRatingDetail.vue'

defineProps<{ song: Song }>()
const expanded = ref(false)
const auth = useAuthStore()
const attributes = computed(() => auth.currentUser?.role === 'admin' ? undefined : auth.currentUser?.attributes)
</script>

<style scoped>
.lineup-song { margin-block: 0.35rem; }
.lineup-song summary { width: fit-content; color: var(--td-brand-color); cursor: pointer; }
.lineup-song-content { box-sizing: border-box; width: min(22rem, 72vw); max-width: 100%; padding: 0.65rem; border: 1px solid var(--line); border-radius: 6px; }
</style>
