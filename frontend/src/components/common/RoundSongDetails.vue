<template>
  <div class="round-song-details">
    <strong>{{ song.name }}</strong><span v-if="song.artist"> · {{ song.artist }}</span>
    <p>{{ [song.style, typeLabel, song.difficulty ? `${song.difficulty} 面骰` : null, mainAttribute].filter(Boolean).join(' · ') }}</p>
    <p v-if="song.baseVocal != null || song.baseDance != null || song.risk != null">
      <span v-if="song.baseVocal != null">声乐基准 {{ song.baseVocal }}</span>
      <span v-if="song.baseDance != null">舞蹈基准 {{ song.baseDance }}</span>
      <span v-if="song.risk != null">风险 {{ song.risk }}</span>
    </p>
    <p v-if="showDescription && song.description">{{ song.description }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { Song } from '../../types/song'

const props = defineProps<{ song: Song; showDescription?: boolean }>()
const typeLabels = { team_show: '团秀', team_collab: '合作秀', captain_show: '队长秀', pk_show: 'PK 秀' }
const attributeLabels = { vocal: '主声乐', dance: '主舞蹈', charm: '主魅力' }
const typeLabel = computed(() => typeLabels[props.song.type])
const mainAttribute = computed(() => props.song.mainAttribute ? attributeLabels[props.song.mainAttribute] : null)
</script>

<style scoped>
.round-song-details { min-width: 0; overflow-wrap: anywhere; }
.round-song-details p { display: flex; flex-wrap: wrap; column-gap: 10px; margin: 3px 0 0; color: var(--ink-muted); font-size: .84rem; }
</style>
