<template>
  <img v-if="photo" ref="imageEl" :src="photo" alt="" class="stage-portrait" @error="photo = ''" />
  <span v-else class="stage-silhouette" aria-hidden="true"></span>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { getRevealPortrait } from '../../services/audienceStageService'

const props = defineProps<{ playerId: string; version: string | null; roundId: string }>()
const photo = ref('')
const imageEl = ref<HTMLImageElement | null>(null)

async function decodePhoto() {
  await nextTick()
  try {
    await imageEl.value?.decode?.()
  } catch {
    // The visible @error handler will fall back to the silhouette.
  }
}

watch(() => [props.roundId, props.playerId, props.version], async (_, __, onCleanup) => {
  let stale = false
  onCleanup(() => { stale = true })
  if (!props.version) {
    photo.value = ''
    return
  }
  try {
    const saved = await getRevealPortrait(props.playerId, props.roundId)
    if (stale) return
    photo.value = saved?.image ?? ''
    if (photo.value) await decodePhoto()
  } catch {
    if (!stale) photo.value = ''
  }
}, { immediate: true })
</script>

<style scoped>
.stage-portrait {
  position: absolute;
  inset: auto -6% 0;
  width: 112%;
  max-width: none;
  height: 94%;
  object-fit: cover;
  object-position: center 24%;
  mask-image: linear-gradient(180deg, transparent, black 12%, black 70%, transparent);
  filter: saturate(.9);
}
.stage-silhouette {
  position: absolute;
  inset: 20% 10% 0;
  opacity: .43;
  background:
    radial-gradient(ellipse 32% 21% at 50% 25%, #9b82ab 98%, transparent),
    radial-gradient(ellipse 58% 47% at 50% 83%, #35243e 98%, transparent);
  mask-image: linear-gradient(black 68%, transparent);
}
</style>
