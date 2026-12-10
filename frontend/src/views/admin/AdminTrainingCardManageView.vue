<template>
  <div class="admin-card-manage work-view" data-layout="catalog" data-view="AdminTrainingCardManageView">
    <div class="page-header">
      <div>
        <h1>训练卡牌库管理</h1>
        <p>管理全局卡牌库，所有轮次训练均从此库中抽卡</p>
      </div>
      <t-space class="header-actions">
        <t-button variant="outline" @click="triggerImport">
          <template #icon><UploadIcon /></template>
          导入卡牌库
        </t-button>
        <t-button variant="outline" @click="exportCards">
          <template #icon><DownloadIcon /></template>
          导出卡牌库
        </t-button>
        <t-button theme="primary" @click="addCard">
          <template #icon><AddIcon /></template>
          新增卡牌
        </t-button>
      </t-space>
    </div>

    <input ref="importInput" type="file" accept=".json,.csv,application/json,text/csv" hidden @change="handleImportFile" />

    <t-card :bordered="false" :loading="loading" class="cards-card">
      <t-table
        :data="cards"
        :columns="columns"
        row-key="id"
        size="medium"
      >
        <template #type="{ row }">
          <t-tag :theme="typeTheme(row.type)" variant="light" size="small">
            {{ typeLabel(row.type) }}
          </t-tag>
        </template>
        <template #effect="{ row }">
          <div class="effect-list">
            <span v-for="effect in describeTrainingEffect(row.effect)" :key="effect" class="effect-item">{{ effect }}</span>
            <span v-if="!describeTrainingEffect(row.effect).length" class="no-effect">无效果</span>
          </div>
        </template>
        <template #weight="{ row }">
          <span class="weight-value">{{ row.weight }}</span>
        </template>
        <template #enabled="{ row }">
          <t-switch :value="row.enabled !== false" disabled />
        </template>
        <template #action="{ row }">
          <t-space>
            <t-button variant="text" theme="primary" size="small" @click="editCard(row)">编辑</t-button>
            <t-popconfirm content="确定删除该卡牌？" @confirm="doDelete(row.id)">
              <t-button variant="text" theme="danger" size="small">删除</t-button>
            </t-popconfirm>
          </t-space>
        </template>
      </t-table>
    </t-card>

    <TrainingCardEditor v-model:visible="showAddDialog" :card="editingCard" :saving="saving" @save="doSave" />

    <t-dialog
      v-model:visible="importDialogVisible"
      header="导入卡牌库"
      :confirm-btn="{ content: `确认导入（${importPreview?.cards.length ?? 0} 张）`, loading: importing }"
      width="560px"
      @confirm="doImport"
    >
      <div v-if="importPreview" class="import-summary">
        <p>
          已解析 <strong>{{ importPreview.cards.length }}</strong> 张有效卡牌
          <template v-if="importPreview.errors.length">，跳过 <strong>{{ importPreview.errors.length }}</strong> 项</template>。
        </p>
        <ul v-if="importErrorPreview.length" class="import-errors">
          <li v-for="error in importErrorPreview" :key="error">{{ error }}</li>
          <li v-if="importPreview.errors.length > importErrorPreview.length">
            还有 {{ importPreview.errors.length - importErrorPreview.length }} 项未显示…
          </li>
        </ul>
        <t-checkbox v-model="importReplace">覆盖现有卡牌库（先清空当前所有卡牌）</t-checkbox>
        <p v-if="importReplace" class="import-warning">覆盖后现有卡牌将被删除，且无法撤销。</p>
      </div>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { AddIcon, DownloadIcon, UploadIcon } from 'tdesign-icons-vue-next'
import type { TrainingCard } from '../../types/training'
import TrainingCardEditor from '../../components/admin/TrainingCardEditor.vue'
import { attributeOptions, cardTypeOptions, describeTrainingEffect } from '../../utils/trainingEffects'
import { parseCsv } from '../../utils/csv'

type CardInput = Omit<TrainingCard, 'id' | 'icon'>

const cards = ref<TrainingCard[]>([])
const loading = ref(false)
const saving = ref(false)
const showAddDialog = ref(false)
const editingCard = ref<TrainingCard | null>(null)

const importInput = ref<HTMLInputElement | null>(null)
const importDialogVisible = ref(false)
const importing = ref(false)
const importReplace = ref(false)
const importPreview = ref<{ cards: CardInput[]; errors: string[] } | null>(null)
const importErrorPreview = computed(() => importPreview.value?.errors.slice(0, 8) ?? [])

const columns = [
  { colKey: 'name', title: '卡牌名称', width: 160 },
  { colKey: 'type', title: '类型', width: 80 },
  { colKey: 'effect', title: '属性效果', width: 260 },
  { colKey: 'weight', title: '权重', width: 80 },
  { colKey: 'enabled', title: '状态', width: 80 },
  { colKey: 'description', title: '描述', width: 200, ellipsis: true },
  { colKey: 'action', title: '操作', width: 120 }
]

function typeTheme(type?: string) {
  const map: Record<string, string> = { vocal: 'warning', dance: 'primary', charm: 'success', mixed: 'default', event: 'danger', self_select: 'warning' }
  return map[type || 'mixed'] || 'default'
}

function typeLabel(type?: string) {
  const map: Record<string, string> = { vocal: '声乐', dance: '舞蹈', charm: '魅力', mixed: '综合', event: '事件', self_select: '自选' }
  return map[type || 'mixed'] || type || '综合'
}

async function loadCards() {
  loading.value = true
  try {
    const { getTrainingCards } = await import('../../services/api')
    const data = await getTrainingCards()
    cards.value = data
  } catch (e: any) {
    MessagePlugin.error('加载卡牌列表失败: ' + e.message)
  } finally {
    loading.value = false
  }
}

function addCard() {
  editingCard.value = null
  showAddDialog.value = true
}

function editCard(card: TrainingCard) {
  editingCard.value = card
  showAddDialog.value = true
}

async function doSave(payload: Omit<TrainingCard, 'id' | 'icon'>) {
  saving.value = true
  try {
    const { createTrainingCard, updateTrainingCard } = await import('../../services/api')
    if (editingCard.value) {
      await updateTrainingCard(editingCard.value.id, payload)
      MessagePlugin.success('卡牌已更新')
    } else {
      await createTrainingCard(payload)
      MessagePlugin.success('卡牌已添加')
    }
    showAddDialog.value = false
    await loadCards()
  } catch (e: any) {
    MessagePlugin.error(e.message || '保存失败')
  } finally {
    saving.value = false
  }
}

async function doDelete(id: string) {
  try {
    const { deleteTrainingCard } = await import('../../services/api')
    await deleteTrainingCard(id)
    MessagePlugin.success('卡牌已删除')
    await loadCards()
  } catch (e: any) {
    MessagePlugin.error(e.message || '删除失败')
  }
}

// ===== 卡牌库导出 =====
function exportCards() {
  if (!cards.value.length) {
    MessagePlugin.warning('当前卡牌库为空，暂无可导出的卡牌')
    return
  }
  const payload = {
    type: 'shengfeng-training-cards',
    version: 1,
    exportedAt: new Date().toISOString(),
    cards: cards.value.map(card => ({
      name: card.name,
      type: card.type,
      description: card.description || '',
      effect: card.effect || {},
      weight: card.weight,
      enabled: card.enabled !== false
    }))
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  const dateStr = new Date().toLocaleDateString('zh-CN').replace(/\//g, '-')
  link.href = url
  link.download = `训练卡牌库_${dateStr}.json`
  link.click()
  URL.revokeObjectURL(url)
  MessagePlugin.success(`已导出 ${payload.cards.length} 张卡牌`)
}

// ===== 卡牌库导入 =====
const validCardTypes = new Set(cardTypeOptions.map(option => String(option.value)))
const validAttributes = new Set(attributeOptions.map(option => String(option.value)))

function isValidAttributeChoice(choice: any): boolean {
  if (!choice || typeof choice !== 'object') return false
  const { mode, value, attributes } = choice
  if (!['add', 'multiply', 'focus'].includes(mode)) return false
  if (!Array.isArray(attributes) || attributes.length < 2 || new Set(attributes).size !== attributes.length) return false
  if (!attributes.every(key => validAttributes.has(key))) return false
  if (typeof value !== 'number' || !Number.isFinite(value)) return false
  if (mode === 'multiply') return value > 0 && value !== 1
  if (mode === 'focus') return Number.isInteger(value) && value > 0
  return value !== 0
}

function parseImportedCard(raw: any, index: number): CardInput | string {
  const row = index + 1
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return `第 ${row} 项不是有效的卡牌`
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  if (!name) return `第 ${row} 张卡牌缺少名称`
  const type = raw.type ?? 'mixed'
  if (!validCardTypes.has(type)) return `第 ${row} 张卡牌「${name}」的类型无效`
  const weight = raw.weight === undefined ? 10 : Number(raw.weight)
  if (!Number.isInteger(weight) || weight < 1 || weight > 100) {
    return `第 ${row} 张卡牌「${name}」的抽卡权重须为 1–100 的整数`
  }
  const effect = raw.effect === undefined ? {} : raw.effect
  if (!effect || typeof effect !== 'object' || Array.isArray(effect)) {
    return `第 ${row} 张卡牌「${name}」的效果配置无效`
  }
  if (effect.attributeChoice !== undefined && !isValidAttributeChoice(effect.attributeChoice)) {
    return `第 ${row} 张卡牌「${name}」的选手抉择配置无效`
  }
  return {
    name,
    type: type as TrainingCard['type'],
    description: typeof raw.description === 'string' ? raw.description : '',
    effect: effect as TrainingCard['effect'],
    weight,
    enabled: raw.enabled !== false
  }
}

function triggerImport() {
  importInput.value?.click()
}

// CSV 表格导入：每张卡一行，效果按列填写，留空即不启用该效果
const CARD_CSV_EFFECT_COLUMNS = [
  ['声乐', 'vocal'], ['舞蹈', 'dance'], ['魅力', 'charm'],
  ['随机一项', 'randomOne'], ['随机两项', 'randomTwo'],
  ['最低属性', 'lowest'], ['最高属性', 'highest'],
  ['三项等额', 'teamAll'], ['幸运', 'lucky'], ['均衡', 'balance'],
  ['单项倍率', 'multiply'], ['三项倍率', 'multiplyAll'],
  ['向上取整', 'roundUp'], ['向下取整', 'roundDown'],
  ['十位个位互换', 'swapDigits'], ['三项十位个位互换', 'swapDigitsAll']
] as const

const CARD_CSV_TYPES: Record<string, TrainingCard['type']> = {
  vocal: 'vocal', dance: 'dance', charm: 'charm', mixed: 'mixed', event: 'event', self_select: 'self_select',
  声乐: 'vocal', 舞蹈: 'dance', 魅力: 'charm', 综合: 'mixed', 事件: 'event', 自选: 'self_select', 自主特训: 'self_select'
}

const CARD_CSV_ATTRIBUTES: Record<string, string> = {
  vocal: 'vocal', dance: 'dance', charm: 'charm',
  声乐: 'vocal', 舞蹈: 'dance', 魅力: 'charm'
}

const CARD_CSV_CHOICE_MODES: Record<string, string> = {
  add: 'add', multiply: 'multiply', focus: 'focus',
  加减: 'add', 加: 'add', 倍率: 'multiply', 乘倍率: 'multiply', 转移: 'focus', 属性转移: 'focus'
}

function parseCardCsv(text: string): any[] {
  const rows = parseCsv(text)
  if (rows.length < 2) throw new Error('CSV 文件为空或格式不正确')
  const headers = rows[0].map(header => header.trim())
  if (!headers.includes('卡牌名称')) throw new Error('CSV 缺少「卡牌名称」列')
  const cell = (cols: string[], header: string) => {
    const index = headers.indexOf(header)
    return index >= 0 ? (cols[index] ?? '').trim() : ''
  }
  const items: any[] = []
  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i]
    const effect: Record<string, any> = {}
    for (const [header, key] of CARD_CSV_EFFECT_COLUMNS) {
      const raw = cell(cols, header)
      if (!raw) continue
      const value = Number(raw)
      if (!Number.isFinite(value) || value === 0) continue
      effect[key] = value
    }
    const modeText = cell(cols, '自选模式')
    if (modeText) {
      const attributesText = cell(cols, '自选属性')
      effect.attributeChoice = {
        mode: CARD_CSV_CHOICE_MODES[modeText] || modeText,
        value: Number(cell(cols, '自选数值')),
        attributes: attributesText
          ? attributesText.split(/[、,，|/\s]+/).filter(Boolean).map(key => CARD_CSV_ATTRIBUTES[key] || key)
          : []
      }
    }
    const typeText = cell(cols, '类型')
    const enabledText = cell(cols, '启用').toLowerCase()
    items.push({
      name: cell(cols, '卡牌名称'),
      type: CARD_CSV_TYPES[typeText] || typeText || 'mixed',
      description: cell(cols, '卡牌描述'),
      effect,
      weight: cell(cols, '权重') || undefined,
      enabled: !['否', 'false', '0', '停用', '关闭'].includes(enabledText)
    })
  }
  return items
}

async function handleImportFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  target.value = ''
  if (!file) return
  try {
    const text = (await file.text()).replace(/^\uFEFF/, '')
    const trimmed = text.trim()
    if (!trimmed) {
      MessagePlugin.warning('文件内容为空')
      return
    }
    let list: any[] | null
    if (/\.csv$/i.test(file.name) || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
      try {
        list = parseCardCsv(trimmed)
      } catch (err: any) {
        MessagePlugin.error('读取 CSV 失败: ' + (err?.message || '未知错误'))
        return
      }
    } else {
      let parsed: any
      try {
        parsed = JSON.parse(trimmed)
      } catch {
        MessagePlugin.error('文件不是有效的 JSON 或 CSV 格式')
        return
      }
      list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.cards) ? parsed.cards : null
    }
    if (!list) {
      MessagePlugin.error('未找到卡牌数据，请使用本页导出的文件或包含 cards 数组的 JSON')
      return
    }
    if (!list.length) {
      MessagePlugin.warning('文件中没有卡牌')
      return
    }
    if (list.length > 1000) {
      MessagePlugin.warning('单次最多导入 1000 张卡牌')
      return
    }
    const valid: CardInput[] = []
    const errors: string[] = []
    list.forEach((raw: any, index: number) => {
      const result = parseImportedCard(raw, index)
      if (typeof result === 'string') errors.push(result)
      else valid.push(result)
    })
    if (!valid.length) {
      MessagePlugin.error(errors[0] || '没有有效的卡牌数据可导入')
      return
    }
    importPreview.value = { cards: valid, errors }
    importReplace.value = false
    importDialogVisible.value = true
  } catch (e: any) {
    MessagePlugin.error('读取文件失败: ' + (e?.message || '未知错误'))
  }
}

async function doImport() {
  const preview = importPreview.value
  if (!preview?.cards.length || importing.value) return
  importing.value = true
  try {
    const { batchCreateTrainingCards } = await import('../../services/api')
    const created = await batchCreateTrainingCards(preview.cards, importReplace.value)
    MessagePlugin.success(`成功导入 ${created.length} 张卡牌${preview.errors.length ? `，跳过 ${preview.errors.length} 项` : ''}`)
    importDialogVisible.value = false
    importPreview.value = null
    await loadCards()
  } catch (e: any) {
    MessagePlugin.error(e.message || '导入失败')
  } finally {
    importing.value = false
  }
}

onMounted(loadCards)
</script>

<style scoped lang="scss">
.admin-card-manage {
  min-height: 100%;
  padding: 20px;
  background: var(--bg-primary);
  max-width: 1400px;
  margin: 0 auto;
}

.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20px;

  h1 {
    margin: 0 0 4px;
    font-size: 22px;
    color: var(--text-primary);
  }

  p {
    margin: 0;
    color: var(--text-secondary);
    font-size: 13px;
  }
}

.cards-card {
  border-radius: 12px;
}

.header-actions {
  flex-wrap: wrap;
}

.import-summary {
  color: var(--text-primary);

  p {
    margin: 0 0 10px;
  }

  strong {
    color: #0052d9;
  }
}

.import-errors {
  margin: 0 0 12px;
  padding-left: 18px;
  max-height: 160px;
  overflow: auto;
  color: #d54941;
  font-size: 13px;
  line-height: 1.6;
}

.import-warning {
  margin-top: 8px;
  color: #d54941;
  font-size: 13px;
}

.effect-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.effect-item {
  font-size: 12px;
  padding: 1px 6px;
  background: var(--hover-bg);
  color: #0052d9;
  border-radius: 4px;
  white-space: nowrap;
}

.no-effect {
  font-size: 12px;
  color: var(--text-tertiary);
}

.weight-value {
  font-weight: 600;
  color: #e67e22;
}

</style>
