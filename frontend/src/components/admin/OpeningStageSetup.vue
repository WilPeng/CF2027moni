<template>
  <section class="setup" aria-labelledby="opening-setup-title">
    <header>
      <div>
        <h2 id="opening-setup-title">初舞台准备</h2>
        <p>{{ config.editable ? '为每位选手设置一个关键词和一张定装照。准备好后，手动开启初舞台。' : '初舞台可在一公开始前开启。' }}</p>
      </div>
    </header>
    <template v-if="config.editable">
      <div class="photo-tools">
        <div>
          <strong>定装照分配</strong>
          <p>先选多张图片，再根据缩略图分配给选手。</p>
        </div>
        <div class="file-tools">
          <span class="photo-count">已分配 {{ photoCount }} / {{ players.length }} 人</span>
          <PlayerPhotoBatchDialog :players="players" photo-label="定装照" prominent :disabled="busy"
            :batch-size="openingPhotoBatchSize" :upload="uploadPhotos" />
        </div>
      </div>
      <div class="setup-tools">
        <div class="file-tools">
          <label class="setup-button" :class="{ disabled: busy }">导入关键词 CSV
            <input type="file" accept=".csv,text/csv" :disabled="busy" @change="importKeywords">
          </label>
          <button type="button" class="setup-button" :disabled="!players.length" @click="downloadTemplate">下载名单模板</button>
        </div>
        <fieldset :disabled="busy">
          <legend>弃权比例</legend>
          <input v-model.number="abstention.min" type="number" min="0" max="80" aria-label="最低弃权百分比">
          <span>% 至</span>
          <input v-model.number="abstention.max" type="number" min="0" max="80" aria-label="最高弃权百分比">
          <span>%</span>
        </fieldset>
      </div>
      <p class="setup-note">模板按选手 ID 对照。也支持「姓名、关键词」两列的 CSV，重名选手请使用名单模板。</p>
      <div class="roster">
        <div v-for="player in players" :key="player.id" class="roster-row">
          <label :for="'opening-keyword-' + player.id">{{ player.name }}</label>
          <input :id="'opening-keyword-' + player.id" v-model="keywords[player.id]" :disabled="busy"
            maxlength="40" type="text" placeholder="输入关键词">
          <span class="photo-state" :class="{ assigned: player.hasPhoto }">{{ player.hasPhoto ? '已分配' : '待分配' }}</span>
          <button v-if="player.hasPhoto" type="button" class="preview" :disabled="busy" @click="showPhoto(player)">查看定装照</button>
        </div>
        <p v-if="!players.length" class="setup-note">添加参赛选手后可设置关键词和定装照。</p>
      </div>
      <p v-if="message" class="setup-message" role="status">{{ message }}</p>
      <p v-if="config.pendingAttributes" class="setup-note">
        还有 {{ config.pendingAttributes }} 位选手的初始属性待锁定。
        <button type="button" class="preview" :disabled="busy" @click="confirmLock = true">锁定初始属性</button>
      </p>
      <footer>
        <small>1,000 位评审按「魅力 × 2 + 声乐 + 舞蹈 + 初舞台得分」的相对权重投票。</small>
        <div class="file-tools">
          <button type="button" class="setup-button" :disabled="busy || !players.length" @click="save">保存关键词和规则</button>
          <button type="button" class="setup-button primary" :disabled="busy || !ready" @click="confirmLaunch = true">开始初舞台</button>
        </div>
      </footer>
      <p v-if="!ready" class="setup-note">开场条件为偶数位选手、初始属性已锁定、关键词已保存、每位选手已分配定装照。</p>
    </template>
    <t-dialog v-model:visible="confirmLaunch" header="开始初舞台"
      body="选手端会开放初舞台，关键词、定装照和投票规则随即锁定。" @confirm="launch" />
    <t-dialog v-model:visible="confirmLock" header="锁定初始属性"
      body="系统会按现有规则结算尚未完成的初始属性，选手将结束领取。" @confirm="lock" />
    <t-dialog v-model:visible="previewOpen" :header="previewName + ' · 定装照'" :footer="false">
      <img v-if="previewImage" class="preview-image" :src="previewImage" :alt="previewName + '的定装照'" decoding="async">
      <p v-else>正在读取定装照…</p>
    </t-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import PlayerPhotoBatchDialog from './PlayerPhotoBatchDialog.vue'
import { getOpeningPhoto, openingPhotoBatchSize, type OpeningAction, type OpeningDraftPlayer, type OpeningManagement } from '../../services/openingStageService'
import { parseCsv } from '../../utils/csv'

const props = defineProps<{
  config: OpeningManagement
  busy: boolean
  uploadPhotos: (rows: { playerId: string; file: File }[]) => Promise<void>
}>()
const emit = defineEmits<{
  action: [input: OpeningAction]
  lock: []
}>()
const players = computed(() => props.config.players ?? [])
const photoCount = computed(() => players.value.filter(player => player.hasPhoto).length)
const keywords = ref<Record<string, string>>({})
const keywordOrder = ref<string[]>([])
const abstention = ref({ min: 5, max: 15 })
const message = ref('')
const confirmLock = ref(false)
const confirmLaunch = ref(false)
const previewOpen = ref(false)
const previewImage = ref('')
const previewName = ref('')
let previewRequest: AbortController | undefined
const dirty = computed(() =>
  players.value.some(player => keywords.value[player.id] !== player.keyword) ||
  abstention.value.min !== props.config.abstention?.min || abstention.value.max !== props.config.abstention?.max)
const ready = computed(() => players.value.length >= 2 && players.value.length % 2 === 0 &&
  photoCount.value === players.value.length && !props.config.pendingAttributes && !dirty.value &&
  players.value.every(player => player.keyword))

watch(() => props.config, (config, previous) => {
  for (const player of config.players ?? []) {
    const old = previous?.players?.find(row => row.id === player.id)
    if (!old || old.keyword === keywords.value[player.id]) keywords.value[player.id] = player.keyword
  }
  if (!previous || (previous.abstention?.min === abstention.value.min && previous.abstention?.max === abstention.value.max)) {
    abstention.value = { ...config.abstention ?? { min: 5, max: 15 } }
  }
}, { immediate: true })

function getFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  return file
}

function clearPreview() {
  previewRequest?.abort()
  previewRequest = undefined
  if (previewImage.value) URL.revokeObjectURL(previewImage.value)
  previewImage.value = ''
}

watch(previewOpen, open => { if (!open) clearPreview() }, { flush: 'sync' })
onBeforeUnmount(clearPreview)

async function showPhoto(player: OpeningDraftPlayer) {
  clearPreview()
  const request = new AbortController()
  previewRequest = request
  previewName.value = player.name
  previewOpen.value = true
  try {
    const image = await getOpeningPhoto(player.id, request.signal)
    if (request.signal.aborted) return
    if (!image) throw new Error('暂时无法读取这张定装照。')
    previewImage.value = URL.createObjectURL(image)
  } catch (error) {
    if (request.signal.aborted) return
    previewOpen.value = false
    message.value = (error as Error).message
  }
}

function downloadTemplate() {
  const quote = (value: string) => `"${value.replace(/"/g, '""')}"`
  const csv = ['选手ID,姓名,关键词', ...players.value.map(player =>
    [player.id, player.name, keywords.value[player.id] ?? ''].map(quote).join(','))].join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = '初舞台关键词模板.csv'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function importKeywords(event: Event) {
  const file = getFile(event)
  if (!file) return
  try {
    const buffer = await file.arrayBuffer()
    let source: string
    try { source = new TextDecoder('utf-8', { fatal: true }).decode(buffer) }
    catch { source = new TextDecoder('gbk').decode(buffer) }
    const [header, ...rows] = parseCsv(source)
    const columns = header?.map(cell => cell.trim().toLowerCase().replace(/\s+/g, '')) ?? []
    const idColumn = columns.findIndex(cell => ['选手id', 'id', 'playerid'].includes(cell))
    const nameColumn = columns.findIndex(cell => ['姓名', '选手', 'name'].includes(cell))
    const keywordColumn = columns.findIndex(cell => ['关键词', 'keyword'].includes(cell))
    if (keywordColumn < 0 || (idColumn < 0 && nameColumn < 0) || !rows.length) {
      throw new Error('CSV 需要包含「选手ID」或「姓名」列，以及「关键词」列。')
    }
    const imported = new Map<string, string>()
    for (const [index, row] of rows.entries()) {
      const id = row[idColumn]?.trim()
      const name = row[nameColumn]?.trim()
      const keyword = row[keywordColumn]?.trim()
      const matches = players.value.filter(player => id ? player.id === id : player.name === name)
      const player = matches[0]
      if (!player || matches.length !== 1 || imported.has(player.id) || !keyword || [...keyword].length > 40) {
        throw new Error(`CSV 第 ${index + 2} 行有重名、重复选手、未知选手或无效关键词，请检查。`)
      }
      imported.set(player.id, keyword)
    }
    keywords.value = { ...keywords.value, ...Object.fromEntries(imported) }
    keywordOrder.value = [...imported.keys()]
    message.value = `已读入 ${imported.size} 个关键词，请保存关键词和规则。`
  } catch (error) {
    message.value = (error as Error).message
  }
}

function save() {
  const active = new Set(players.value.map(player => player.id))
  const ids = [...new Set([...keywordOrder.value, ...active])].filter(id => active.has(id))
  emit('action', {
    action: 'configure',
    keywords: ids.map(playerId => ({ playerId, keyword: keywords.value[playerId]?.trim() ?? '' })),
    abstention: { ...abstention.value }
  })
  for (const id of ids) keywords.value[id] = keywords.value[id]?.trim() ?? ''
  message.value = ''
}

function launch() {
  confirmLaunch.value = false
  emit('action', { action: 'launch' })
}

function lock() {
  confirmLock.value = false
  emit('lock')
}
</script>

<style scoped>
.setup { display: grid; gap: 14px; padding: clamp(16px, 3vw, 30px); background: #111b26; color: #f0eee4; border: 1px solid #31434a; border-radius: 18px; }
.setup h2, .setup p { margin: 0; }
.setup header, .setup footer, .setup-tools, .file-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.setup header, .setup footer, .setup-tools { justify-content: space-between; }
.setup header p { margin-top: 6px; color: #c1ccca; }
.photo-tools { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 14px; border: 1px solid #6d624a; background: #202b30; border-radius: 10px; }
.photo-tools strong, .photo-count { color: #e8c486; }
.photo-tools p, .photo-state { color: #c1ccca; font-size: .85rem; }
.photo-tools p { margin-top: 3px; }
.photo-state { min-width: 3em; }
.photo-state.assigned { color: #a9e3cb; }
.setup fieldset { display: flex; align-items: center; gap: 6px; margin: 0; padding: 5px 9px 8px; border: 1px solid #54636b; border-radius: 8px; }
.setup fieldset input { width: 4.1em; }
.setup input:is([type='number'], [type='text']) { min-width: 0; background: #08131d; border: 1px solid #54636b; border-radius: 7px; color: #f0eee4; padding: 7px 9px; font: inherit; }
.setup-button, .preview { font: inherit; color: inherit; cursor: pointer; }
.setup-button { position: relative; display: inline-flex; align-items: center; min-height: 38px; border: 1px solid #54636b; border-radius: 8px; background: #202f39; padding: 5px 12px; }
.setup-button:not(:disabled, .disabled):hover { border-color: #e8c486; }
.setup-button input { opacity: 0; width: 1px; height: 1px; position: absolute; }
.setup-button:focus-within { outline: 2px solid #e8c486; outline-offset: 3px; }
.setup-button.primary { background: #ecc889; color: #161911; border-color: #ecc889; font-weight: 750; }
.setup-button:disabled, .setup-button.disabled, .preview:disabled { opacity: .48; cursor: default; }
.preview { background: transparent; padding: 3px 4px; border: 0; color: #e8c486; text-decoration: underline; }
.preview-image { display: block; width: 100%; max-height: 65vh; object-fit: contain; }
.roster { display: grid; gap: 7px; max-height: 425px; overflow: auto; padding: 4px; }
.roster-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 7px 0; border-top: 1px solid #31434a; }
.roster-row > label:first-child { flex-basis: 110px; overflow-wrap: anywhere; }
.roster-row > input { flex: 1; }
.setup-note, .setup small { color: #c1ccca; font-size: .85rem; }
.setup-message { color: #f3d9a8; }
</style>
