<template>
  <t-button variant="outline" :disabled="!players.length" @click="visible = true">批量上传公示照</t-button>
  <t-dialog :visible="visible" header="批量上传公示照" width="min(720px, 94vw)"
    :close-on-overlay-click="false" :close-on-esc-keydown="!saving" :close-btn="!saving"
    :cancel-btn="{ content: '关闭', disabled: saving }"
    :confirm-btn="{ content: readyRows.length ? `保存 ${readyRows.length} 张` : '保存', disabled: !readyRows.length || saving, loading: saving }"
    @update:visible="setVisible" @confirm="save">
    <div class="batch-toolbar">
      <t-button size="small" variant="outline" :disabled="saving" @click="fileInput?.click()">
        {{ rows.length ? '添加图片' : '选择多张图片' }}
      </t-button>
      <input ref="fileInput" type="file" :accept="imageTypes.join(',')" multiple hidden @change="addFiles" />
      <p>建议使用 9:16 竖图，支持 JPG、PNG 和 WebP，每张最大 8 MB。</p>
    </div>
    <p class="batch-help">为每张图片选择一位选手。保存会替换该选手原有的公示照。</p>
    <t-alert v-if="fileErrors.length" theme="warning">
      <template #message>
        <ul class="file-errors">
          <li v-for="(error, index) in fileErrors" :key="index">{{ error }}</li>
        </ul>
      </template>
    </t-alert>
    <ul v-if="rows.length" class="batch-list" aria-label="待分配的图片">
      <li v-for="row in rows" :key="row.preview" class="batch-row">
        <img :src="row.preview" alt="" />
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
      已保存 {{ savedCount }} 张 · 待分配 {{ unassignedCount }} 张<span v-if="failedCount"> · 失败 {{ failedCount }} 张</span>
      <span v-if="saving"> · 正在保存</span>
    </p>
  </t-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { uploadRevealPortrait } from '../../services/audienceStageService'
import type { User } from '../../types/user'

interface PortraitRow {
  file: File
  preview: string
  playerId: string
  saved: boolean
  error: string
}

const props = defineProps<{ players: User[] }>()
const imageTypes = ['image/jpeg', 'image/png', 'image/webp']
const visible = ref(false)
const saving = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const rows = ref<PortraitRow[]>([])
const fileErrors = ref<string[]>([])
const playerOptions = computed(() => props.players.map(player => ({
  label: `${player.name} · ${player.id}`,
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
    for (const row of readyRows.value) {
      if (disposed) break
      row.error = ''
      try {
        await uploadRevealPortrait(row.playerId, row.file)
        row.saved = true
      } catch (reason) {
        row.error = reason instanceof Error ? reason.message : '保存公示照失败'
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
.row-content { display: grid; min-width: 0; gap: 6px; overflow-wrap: anywhere; }
.saved { color: var(--td-success-color); }
.row-error { color: var(--td-error-color); }
</style>
