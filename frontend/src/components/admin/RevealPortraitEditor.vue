<template>
  <div class="portrait-editor" :aria-busy="busy">
    <img v-if="photo" :src="photo" alt="当前公示照" />
    <div>
      <strong>公示照</strong>
      <p>用于喜爱度揭晓舞台。建议使用 9:16 竖图，JPG、PNG 或 WebP，最大 8 MB。</p>
      <t-button size="small" variant="outline" :disabled="busy" @click="fileInput?.click()">
        {{ photo ? '更换公示照' : '上传公示照' }}
      </t-button>
      <t-button v-if="photo" size="small" variant="text" theme="danger" :disabled="busy" @click="remove">
        移除
      </t-button>
      <input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp" hidden @change="upload" />
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { getRevealPortrait, removeRevealPortrait, uploadRevealPortrait } from '../../services/audienceStageService'

const props = defineProps<{ playerId: string }>()
const fileInput = ref<HTMLInputElement | null>(null)
const photo = ref('')
const error = ref('')
const busy = ref(false)

async function update(save?: () => Promise<void>) {
  const id = props.playerId
  busy.value = true
  error.value = ''
  try {
    await save?.()
    photo.value = (await getRevealPortrait(id))?.image ?? ''
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '处理公示照失败'
  } finally {
    busy.value = false
  }
}

function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || busy.value) return
  if (file.size > 8 * 1024 * 1024) {
    error.value = '请选择 8 MB 以内的公示照'
    return
  }
  void update(() => uploadRevealPortrait(props.playerId, file))
}

function remove() {
  if (!busy.value) void update(() => removeRevealPortrait(props.playerId))
}

onMounted(() => update())
</script>

<style scoped>
.portrait-editor {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 16px;
}
.portrait-editor img {
  width: 52px;
  aspect-ratio: 9 / 16;
  object-fit: cover;
  border-radius: 4px;
}
.portrait-editor p {
  margin: 4px 0 8px;
  font-size: 13px;
  color: var(--td-text-color-secondary);
}
</style>
