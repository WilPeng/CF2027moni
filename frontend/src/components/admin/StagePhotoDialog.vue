<template>
  <t-button :size="prominent ? 'medium' : 'small'" :theme="prominent ? 'primary' : 'default'"
    :variant="prominent ? 'base' : 'outline'" @click="visible = true">上传舞台图片</t-button>
  <t-dialog v-model:visible="visible" header="团秀舞台图片" width="min(820px, 94vw)" :footer="false"
    :destroy-on-close="true" :close-on-overlay-click="false" :close-btn="!saving" :close-on-esc-keydown="!saving">
    <t-loading v-if="loading" text="读取舞台图片…" size="small" />
    <div v-if="stage" class="stage-photo">
      <h3>{{ stage.teamName }} <template v-if="stage.songName">· 《{{ stage.songName }}》</template></h3>
      <p v-if="stage.reason">{{ stage.reason }}</p>
      <img v-if="previewUrl || stage.photo" class="stage-photo-preview" :src="previewUrl || stage.photo?.image"
        :alt="`${stage.teamName}舞台图片预览`" />
      <form v-if="stage.songId" class="stage-photo-form" @submit.prevent="save">
        <label>
          <strong>{{ stage.photo ? '选择替换图片' : '选择舞台图片' }}</strong>
          <input type="file" accept="image/jpeg,image/png,image/webp" :disabled="saving" @change="selectFile" />
        </label>
        <p>建议使用 16:9 横图，支持 JPG、PNG、WebP，最大 8 MB。</p>
        <div class="stage-photo-actions">
          <t-button variant="outline" :disabled="saving" @click="visible = false">关闭</t-button>
          <t-button type="submit" theme="primary" :disabled="!file" :loading="saving">保存图片</t-button>
        </div>
      </form>
    </div>
    <p v-if="error" role="alert" class="stage-photo-error">{{ error }}
      <t-button v-if="!stage" variant="text" size="small" @click="load">重试</t-button>
    </p>
  </t-dialog>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { getStagePhoto, uploadStagePhoto } from '../../services/stagePhotoService'
import type { StagePhoto } from '../../services/stagePhotoService'

const props = defineProps<{ teamId: string; roundId: string; prominent?: boolean }>()
const emit = defineEmits<{ saved: [] }>()
const visible = ref(false)
const loading = ref(false)
const saving = ref(false)
const stage = ref<StagePhoto>()
const file = ref<File>()
const previewUrl = ref('')
const error = ref('')
let requestId = 0

function clearSelection() {
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = ''
  file.value = undefined
}

async function load() {
  const request = ++requestId
  loading.value = true
  error.value = ''
  try {
    const data = await getStagePhoto(props.teamId, props.roundId)
    if (request === requestId) stage.value = data
  } catch (failure) {
    if (request === requestId) error.value = failure instanceof Error ? failure.message : '读取舞台图片失败。'
  } finally {
    if (request === requestId) loading.value = false
  }
}

function selectFile(event: Event) {
  const input = event.target as HTMLInputElement
  clearSelection()
  error.value = ''
  const selected = input.files?.[0]
  if (!selected) return
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(selected.type) || selected.size > 8 * 1024 * 1024) {
    input.value = ''
    error.value = '请选择 8 MB 以内的 JPG、PNG 或 WebP 图片。'
    return
  }
  file.value = selected
  previewUrl.value = URL.createObjectURL(selected)
}

async function save() {
  if (saving.value || !stage.value?.songId || !file.value) return
  const request = requestId
  saving.value = true
  error.value = ''
  try {
    await uploadStagePhoto(props.teamId, props.roundId, stage.value.songId, file.value)
    if (request !== requestId) return
    emit('saved')
    visible.value = false
    MessagePlugin.success('舞台图片已保存')
  } catch (failure) {
    if (request === requestId) error.value = failure instanceof Error ? failure.message : '保存舞台图片失败。'
  } finally {
    saving.value = false
  }
}

watch(visible, open => {
  requestId++
  stage.value = undefined
  loading.value = false
  clearSelection()
  if (open) void load()
})

onBeforeUnmount(() => {
  requestId++
  clearSelection()
})
</script>

<style scoped>
.stage-photo, .stage-photo-form { display: grid; gap: 12px; }
.stage-photo h3, .stage-photo p { margin: 0; }
.stage-photo-form label { display: grid; gap: 6px; }
.stage-photo-form p { color: var(--ink-muted); font-size: 13px; }
.stage-photo-preview { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: contain; background: var(--surface-muted); border-radius: 6px; }
.stage-photo-actions { display: flex; justify-content: flex-end; gap: 8px; }
.stage-photo-error { color: var(--td-error-color); }
</style>
