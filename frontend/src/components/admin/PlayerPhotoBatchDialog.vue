<template>
  <t-button :theme="prominent ? 'primary' : 'default'" :variant="prominent ? 'base' : 'outline'"
    :disabled="disabled || !players.length" @click="visible = true">批量上传{{ photoLabel }}</t-button>
  <t-dialog :visible="visible" :header="`批量上传${photoLabel}`" width="min(760px, 94vw)"
    :close-on-overlay-click="false" :close-on-esc-keydown="!saving" :close-btn="!saving"
    :cancel-btn="{ content: '关闭', disabled: saving }"
    :confirm-btn="{ content: readyRows.length ? `保存 ${readyRows.length} 张` : '保存', disabled: !readyRows.length || saving, loading: saving }"
    @update:visible="setVisible" @confirm="save">
    <div class="batch-toolbar">
      <t-button size="small" variant="outline" :disabled="saving" @click="fileInput?.click()">
        {{ rows.length ? '添加图片' : '选择多张图片' }}
      </t-button>
      <input ref="fileInput" type="file" :accept="imageTypes.join(',')" multiple hidden @change="addFiles" />
      <p>{{ imageGuide }}支持 JPG、PNG 和 WebP，每张最大 8 MB。</p>
    </div>
    <p class="batch-help">一次选择多张图片，看预览逐张分配选手，再一起保存。保存会替换该选手原有的{{ photoLabel }}。</p>
    <t-alert v-if="fileErrors.length" theme="warning">
      <template #message>
        <ul class="file-errors">
          <li v-for="(error, index) in fileErrors" :key="index">{{ error }}</li>
        </ul>
      </template>
    </t-alert>
    <ul v-if="rows.length" class="batch-list" :class="{ 'wide-photos': prominent }" aria-label="图片分配">
      <li v-for="row in rows" :key="row.preview" class="batch-row">
        <img :src="row.preview" loading="lazy" decoding="async" alt="" />
        <div class="row-content">
          <strong>{{ row.file.name }}</strong>
          <p v-if="row.saved" class="saved">
            {{ playerOptions.find(option => option.value === row.playerId)?.label ?? row.playerId }} · 已保存
          </p>
          <template v-else>
            <t-select v-model="row.playerId" :disabled="saving" filterable clearable
              :aria-label="`为 ${row.file.name} 选择选手`" placeholder="搜索姓名或选手 ID" @change="row.error = ''">
              <t-option v-for="option in playerOptions" :key="option.value" v-bind="option"
                :disabled="option.value !== row.playerId && assignedIds.has(option.value)" />
            </t-select>
            <p v-if="row.error" class="row-error">{{ row.error }}</p>
          </template>
        </div>
        <t-button v-if="!row.saved" size="small" variant="text" :disabled="saving"
          :aria-label="`移除 ${row.file.name}`" @click="removeRow(row)">移除</t-button>
      </li>
    </ul>
    <p v-if="rows.length" class="batch-summary" role="status">
      已保存 {{ savedCount }} 张 · 待分配 {{ unassignedCount }} 张 · 待保存 {{ readyRows.length }} 张<span v-if="failedCount"> · 失败 {{ failedCount }} 张</span>
      <span v-if="saving"> · 正在保存</span>
    </p>
  </t-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'

interface PhotoUpload {
  file: File
  playerId: string
}

interface PortraitRow extends PhotoUpload {
  preview: string
  saved: boolean
  error: string
}

const props = withDefaults(defineProps<{
  players: { id: string; name: string; keyword?: string; hasPhoto?: boolean }[]
  photoLabel: string
  imageGuide?: string
  prominent?: boolean
  disabled?: boolean
  batchSize?: number
  upload: (rows: PhotoUpload[]) => Promise<void>
}>(), { batchSize: 1, imageGuide: '' })
const imageTypes = ['image/jpeg', 'image/png', 'image/webp']
const visible = ref(false)
const saving = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const rows = ref<PortraitRow[]>([])
const fileErrors = ref<string[]>([])
const playerOptions = computed(() => props.players.map(player => ({
  label: [player.name, player.keyword, player.id, player.hasPhoto ? `已有${props.photoLabel}` : ''].filter(Boolean).join(' · '),
  value: player.id
})).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN')))
const assignedIds = computed(() => new Set(rows.value.map(row => row.playerId).filter(Boolean)))
const readyRows = computed(() => rows.value.filter(row => row.playerId && !row.saved))
const savedCount = computed(() => rows.value.filter(row => row.saved).length)
const unassignedCount = computed(() => rows.value.filter(row => !row.playerId).length)
const failedCount = computed(() => rows.value.filter(row => row.error).length)
let disposed = false

function addFiles(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (saving.value || !files.length) return

  fileErrors.value = []
  for (const file of files) {
    if (!imageTypes.includes(file.type) || !file.size || file.size > 8 * 1024 * 1024) {
      fileErrors.value.push(`${file.name}：请选择 8 MB 以内的有效 JPG、PNG 或 WebP 图片`)
      continue
    }
    rows.value.push({ file, preview: URL.createObjectURL(file), playerId: '', saved: false, error: '' })
  }
}

function removeRow(row: PortraitRow) {
  URL.revokeObjectURL(row.preview)
  rows.value = rows.value.filter(item => item !== row)
}

function setVisible(open: boolean) {
  if (saving.value) return
  visible.value = open
  if (!open) {
    fileErrors.value = []
    for (const row of rows.value.filter(row => row.saved)) removeRow(row)
  }
}

async function save() {
  if (saving.value || !readyRows.value.length) return
  saving.value = true
  try {
    const pending = readyRows.value.slice()
    for (let index = 0; index < pending.length && !disposed; index += props.batchSize) {
      const batch = pending.slice(index, index + props.batchSize)
      for (const row of batch) row.error = ''
      try {
        await props.upload(batch.map(({ playerId, file }) => ({ playerId, file })))
        for (const row of batch) row.saved = true
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : `保存${props.photoLabel}失败`
        for (const row of batch) row.error = message
      }
    }
  } finally {
    saving.value = false
  }
}

onBeforeUnmount(() => {
  disposed = true
  for (const row of rows.value) URL.revokeObjectURL(row.preview)
})
</script>

<style scoped>
.batch-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.batch-toolbar p, .batch-help, .batch-summary, .row-content p { margin: 0; font-size: 13px; }
.batch-toolbar p, .batch-help, .batch-summary { color: var(--td-text-color-secondary); }
.batch-help { margin-block: 8px 12px; }
.file-errors { margin: 0; padding-inline-start: 18px; overflow-wrap: anywhere; }
.batch-list {
  display: grid;
  gap: 8px;
  max-height: min(52vh, 480px);
  overflow-y: auto;
  padding: 0;
  margin: 12px 0;
  list-style: none;
}
.batch-row {
  display: grid;
  grid-template-columns: 58px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--td-component-stroke);
  border-radius: 6px;
}
.batch-row img { display: block; width: 100%; aspect-ratio: 9 / 16; object-fit: contain; border-radius: 4px; background: var(--td-bg-color-secondarycontainer); }
.wide-photos .batch-row { grid-template-columns: clamp(68px, 18vw, 122px) minmax(0, 1fr) auto; }
.wide-photos .batch-row img { aspect-ratio: 16 / 9; }
.row-content { display: grid; min-width: 0; gap: 6px; overflow-wrap: anywhere; }
.saved { color: var(--td-success-color); }
.row-error { color: var(--td-error-color); }
</style>
