<template>
  <figure v-if="image" class="rehearsal-stage-photo">
    <img :src="image" :alt="`${teamName}舞台图片`" decoding="async" />
  </figure>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { getRehearsalStagePhoto } from '../../services/stagePhotoService'

const props = defineProps<{ teamId: string; teamName: string; roundId: string; publishedOnly?: boolean; refreshKey?: number }>()
const image = ref('')
let requestId = 0

async function loadPhoto() {
  const request = ++requestId
  try {
    const result = await getRehearsalStagePhoto(props.teamId, props.roundId, props.publishedOnly)
    if (request === requestId) image.value = result?.image || ''
  } catch {
    if (request === requestId) image.value = ''
  }
}

watch(() => [props.roundId, props.teamId, props.publishedOnly], () => {
  image.value = ''
  void loadPhoto()
}, { immediate: true })
watch(() => props.refreshKey, loadPhoto)
useSfRefresh(loadPhoto, path => path.includes(`/teams/${encodeURIComponent(props.teamId)}/stage-photo`) ||
  /\/performance\/(?:reveal-team|restart|show-format)(?:\/|\?|$)/.test(path))
</script>

<style scoped>
.rehearsal-stage-photo { margin: 0 0 14px; }
.rehearsal-stage-photo img {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: contain;
  border-radius: 8px;
  background: var(--surface-muted, #e8eee8);
}
</style>
