<template>
  <div class="admin-rating-mechanism work-view" data-layout="catalog" data-view="AdminRatingMechanismView">
    <header class="view-intro">
      <div>
        <h1>评分机制</h1>
        <p>把团队评级规则保存为可复用的机制，并为各轮公演选定机制。支持 JSON 导入导出。</p>
      </div>
      <div class="mechanism-intro-actions">
        <t-button variant="outline" :loading="loading" @click="manualRefresh">刷新</t-button>
        <t-button variant="outline" :disabled="loading || importing" @click="triggerImport">导入 JSON</t-button>
        <t-button variant="outline" :disabled="loading || !mechanisms.length" @click="exportLibrary">导出 JSON</t-button>
        <t-button theme="primary" :disabled="loading" @click="requestCreate">＋ 新建机制</t-button>
      </div>
    </header>

    <input ref="importInput" type="file" accept=".json,application/json" hidden @change="handleImportFile" />

    <div v-if="loading && !initialized" class="mechanism-loading">
      <span class="mechanism-loading-dot"></span>正在读取评分机制…
    </div>

    <template v-else>
      <div class="mechanism-layout">
        <aside class="mechanism-list-panel" aria-label="评分机制库">
          <div class="mechanism-list-head">
            <h2>机制库</h2>
            <span>{{ mechanisms.length }} 套</span>
          </div>

          <button v-if="isCreating" type="button" class="mechanism-item active">
            <span class="mechanism-item-top">
              <strong>{{ draft.name || '未命名机制' }}</strong>
              <span class="mechanism-usage new">新建</span>
            </span>
            <span class="mechanism-item-desc">{{ draft.description || '尚未保存到机制库' }}</span>
            <span class="mechanism-item-meta">{{ ruleMeta(draft.rules) }}</span>
          </button>

          <button v-for="item in mechanisms" :key="item.id" type="button" class="mechanism-item"
            :class="{ active: draft.id === item.id }" @click="requestSelect(item)">
            <span class="mechanism-item-top">
              <strong>{{ item.name }}</strong>
              <span v-if="item.usageCount" class="mechanism-usage">{{ item.usageCount }} 轮使用</span>
            </span>
            <span class="mechanism-item-desc">{{ item.description || '未填写说明' }}</span>
            <span class="mechanism-item-meta">{{ ruleMeta(item.rules) }}</span>
          </button>

          <div v-if="!mechanisms.length && !isCreating" class="mechanism-empty">
            <p>还没有保存的评分机制。</p>
            <t-button size="small" theme="primary" @click="startCreate()">用系统默认规则创建</t-button>
          </div>
        </aside>

        <section class="mechanism-editor-panel" aria-label="评分机制编辑器">
          <header class="mechanism-editor-head">
            <div>
              <h2>{{ isCreating ? '新建评分机制' : (draft.name || '评分机制') }}</h2>
              <p>保存后可在公演工作台直接选用，也可以在下方「公演应用」中批量指定。</p>
            </div>
            <div class="mechanism-editor-actions">
              <t-button variant="outline" :disabled="saving" @click="exportCurrent">导出当前 JSON</t-button>
              <t-button v-if="!isCreating" variant="outline" :disabled="saving" @click="duplicateCurrent">复制为副本</t-button>
              <t-button v-if="!isCreating" variant="outline" theme="danger" :loading="deleting" :disabled="saving"
                @click="confirmDelete">删除</t-button>
            </div>
          </header>

          <div class="mechanism-form">
            <label class="mechanism-field">
              <span>机制名称</span>
              <input v-model.trim="draft.name" maxlength="40" placeholder="例如：标准机制 / 高压机制" :disabled="saving" />
            </label>
            <label class="mechanism-field">
              <span>说明（可选）</span>
              <input v-model.trim="draft.description" maxlength="200" placeholder="简单说明这套规则的倾向与使用场景"
                :disabled="saving" />
            </label>
          </div>

          <TeamRatingRuleEditor :rules="draft.rules" :sizes="editorSizes" :disabled="saving" />

          <footer class="mechanism-editor-footer">
            <span v-if="isCreating" class="mechanism-state is-new">尚未保存</span>
            <span v-else-if="dirty" class="mechanism-state is-dirty">有未保存的修改</span>
            <span v-else class="mechanism-state is-saved">已保存</span>
            <div class="mechanism-footer-actions">
              <t-checkbox v-if="!isCreating" v-model="syncRounds" :disabled="saving">
                保存时同步到未结算的已应用轮次
              </t-checkbox>
              <t-button theme="primary" :loading="saving" :disabled="!canSave" @click="saveMechanism">保存机制</t-button>
            </div>
          </footer>
        </section>
      </div>

      <section class="round-assign-panel" aria-label="公演应用设置">
        <header class="round-assign-head">
          <div>
            <h2>公演应用</h2>
            <p>在公演结算前（包括并发行动阶段）为每一轮选择评分机制，也可以勾选多轮后批量应用。已结算的轮次会自动锁定。</p>
          </div>
          <div class="round-assign-summary">
            <span class="round-assign-current">当前进度：第 {{ overview.currentRound }} 公演</span>
            <span v-if="selectedRoundIds.length" class="round-assign-selected">已选 {{ selectedRoundIds.length }} 轮</span>
            <t-button v-if="pendingRoundChanges.length" size="small" theme="primary" variant="outline"
              :loading="applying" @click="saveAllRoundChanges">
              保存 {{ pendingRoundChanges.length }} 处轮次更改
            </t-button>
          </div>
        </header>

        <div class="round-batch-bar">
          <t-checkbox v-model="allSelected" :indeterminate="partiallySelected" :disabled="!selectableRounds.length">
            全选可修改轮次
          </t-checkbox>
          <span class="round-batch-sep"></span>
          <select v-model="batchMechanismId" class="round-batch-select" aria-label="批量选择的评分机制">
            <option value="__default__">系统默认机制</option>
            <option v-for="item in mechanisms" :key="item.id" :value="item.id">{{ item.name }}</option>
          </select>
          <t-button theme="primary" :loading="applying" :disabled="!selectedRoundIds.length" @click="applyBatch">
            批量应用到所选轮次
          </t-button>
        </div>

        <div class="round-assign-list">
          <article v-for="round in rounds" :key="round.roundId" class="round-assign-row"
            :class="{ locked: round.locked, current: round.status === 'active' }">
            <t-checkbox :checked="selectedRoundIds.includes(round.roundId)" :disabled="round.locked"
              @change="onRoundSelectionChange(round.roundId, $event)"
              :aria-label="`选择第 ${round.index} 公演`" />

            <div class="round-assign-title">
              <strong>第 {{ round.index }} 公演</strong>
              <span class="round-status-pill" :class="round.status">{{ roundStatusLabel(round) }}</span>
              <span v-if="round.custom" class="round-custom-pill">自定义规则</span>
            </div>

            <div class="round-assign-current">
              <span>当前机制</span>
              <strong>{{ round.mechanismName }}</strong>
              <small>{{ ruleMeta(round.rules) }}</small>
            </div>

            <div v-if="round.locked" class="round-locked-note">本轮机制已锁定</div>
            <div v-else class="round-assign-select">
              <select v-model="rowDrafts[round.roundId]" :disabled="applying" :aria-label="`第 ${round.index} 公演采用的评分机制`">
                <option v-if="round.custom" value="__custom__">当前自定义规则（保留）</option>
                <option v-else-if="round.mechanismId && !mechanisms.some(item => item.id === round.mechanismId)"
                  :value="round.mechanismId">{{ round.mechanismName }}（机制已删除）</option>
                <option value="__default__">系统默认机制</option>
                <option v-for="item in mechanisms" :key="item.id" :value="item.id">{{ item.name }}</option>
              </select>
              <t-button size="small" variant="outline" :loading="applying"
                :disabled="applying || rowDrafts[round.roundId] === '__custom__' || rowDrafts[round.roundId] === currentMechanismOption(round)"
                @click="applyRow(round)">应用</t-button>
            </div>
          </article>
        </div>

        <p class="round-assign-hint">
          提示：机制应用后会复制一份规则快照到该轮次。之后修改机制不会自动改变已应用的轮次，除非在保存时勾选「同步」。
        </p>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import TeamRatingRuleEditor from '../../components/admin/TeamRatingRuleEditor.vue'
import {
  applyRatingMechanism,
  createRatingMechanism,
  deleteRatingMechanism,
  getRatingMechanisms,
  updateRatingMechanism
} from '../../services/api'
import type {
  RatingMechanism,
  RatingMechanismOverview,
  RatingMechanismRound,
  TeamRatingRules
} from '../../types/performance'
import { cloneRules, countRuleScopes, roundStatusLabel } from '../../utils/teamRating'

const BASE_SIZES = [2, 3, 4, 5]

interface MechanismDraft {
  id: string | null
  name: string
  description: string
  rules: TeamRatingRules
}

const loading = ref(false)
const initialized = ref(false)
const saving = ref(false)
const deleting = ref(false)
const applying = ref(false)
const importing = ref(false)
const syncRounds = ref(false)
const importInput = ref<HTMLInputElement | null>(null)

const mechanisms = ref<RatingMechanism[]>([])
const rounds = ref<RatingMechanismRound[]>([])
const sizes = ref<number[]>([])
const serverDefaults = ref<TeamRatingRules>({ default: [] })
const overview = ref<RatingMechanismOverview>({
  mechanisms: [],
  rounds: [],
  sizes: [],
  defaults: { default: [] },
  currentRound: 1
})

const draft = ref<MechanismDraft>({ id: null, name: '', description: '', rules: { default: [] } })
const baseline = ref('')
const rowDrafts = ref<Record<string, string>>({})
const selectedRoundIds = ref<string[]>([])
const batchMechanismId = ref('__default__')

const isCreating = computed(() => draft.value.id === null)

const editorSizes = computed(() => {
  const values = new Set<number>(BASE_SIZES)
  for (const size of sizes.value) values.add(size)
  for (const round of rounds.value) {
    for (const scope of Object.keys(round.rules || {})) {
      if (scope !== 'default') values.add(Number(scope))
    }
  }
  for (const scope of Object.keys(draft.value.rules || {})) {
    if (scope !== 'default') values.add(Number(scope))
  }
  return [...values].filter(size => Number.isInteger(size) && size > 0).sort((a, b) => a - b)
})

const selectableRounds = computed(() => rounds.value.filter(round => !round.locked))

const pendingRoundChanges = computed(() => rounds.value.filter(round => {
  const selected = rowDrafts.value[round.roundId]
  return !round.locked && selected !== '__custom__' && selected !== currentMechanismOption(round)
}))

const allSelected = computed({
  get: () => selectableRounds.value.length > 0
    && selectableRounds.value.every(round => selectedRoundIds.value.includes(round.roundId)),
  set: (checked: boolean) => {
    selectedRoundIds.value = checked ? selectableRounds.value.map(round => round.roundId) : []
  }
})

const partiallySelected = computed(() => selectedRoundIds.value.length > 0 && !allSelected.value)

const dirty = computed(() => initialized.value && serializeDraft(draft.value) !== baseline.value)

const canSave = computed(() => Boolean(
  draft.value.name.trim()
  && Array.isArray(draft.value.rules?.default)
  && draft.value.rules.default.length > 0
))

function serializeDraft(value: MechanismDraft): string {
  return JSON.stringify({ name: value.name, description: value.description, rules: value.rules })
}

type MechanismPayload = { name: string; description: string; rules: TeamRatingRules }

function fileNameSafe(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, '_').trim() || '评分机制'
}

function downloadMechanismJson(items: MechanismPayload[], fileName: string) {
  const payload = {
    type: 'shengfeng-rating-mechanisms',
    version: 1,
    exportedAt: new Date().toISOString(),
    mechanisms: items.map(item => ({
      name: item.name,
      description: item.description || '',
      rules: cloneRules(item.rules)
    }))
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  const date = new Date().toLocaleDateString('zh-CN').replace(/\//g, '-')
  link.href = url
  link.download = `${fileNameSafe(fileName)}_${date}.json`
  link.click()
  URL.revokeObjectURL(url)
}

function exportLibrary() {
  if (!mechanisms.value.length) {
    MessagePlugin.warning('机制库为空，暂无可导出的评分机制')
    return
  }
  downloadMechanismJson(
    mechanisms.value.map(item => ({ name: item.name, description: item.description || '', rules: item.rules })),
    '评分机制库'
  )
  MessagePlugin.success(`已导出 ${mechanisms.value.length} 套评分机制`)
}

function exportCurrent() {
  downloadMechanismJson([{
    name: draft.value.name.trim() || '未命名评分机制',
    description: draft.value.description,
    rules: draft.value.rules
  }], draft.value.name.trim() || '评分机制')
}

function parseImportedMechanism(raw: unknown, index: number): MechanismPayload | string {
  const label = `第 ${index + 1} 套机制`
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return `${label}不是有效的对象`
  const source = raw as Record<string, unknown>
  const name = typeof source.name === 'string' ? source.name.trim() : ''
  if (!name) return `${label}缺少名称`
  if (name.length > 40) return `${label}名称不能超过 40 个字符`
  const description = typeof source.description === 'string' ? source.description.trim().slice(0, 200) : ''
  if (!source.rules || typeof source.rules !== 'object' || Array.isArray(source.rules)) {
    return `${label}缺少有效的规则`
  }
  const rawRules = source.rules as Record<string, unknown>
  if (!Array.isArray(rawRules.default) || !rawRules.default.length) {
    return `${label}至少需要一条通用规则`
  }
  for (const [scope, list] of Object.entries(rawRules)) {
    if (scope !== 'default' && (!/^\d+$/.test(scope) || Number(scope) < 1)) {
      return `${label}的人数范围「${scope}」无效`
    }
    if (!Array.isArray(list)) return `${label}的「${scope}」规则必须为数组`
  }
  return { name, description, rules: rawRules as TeamRatingRules }
}

function uniqueMechanismName(name: string, used: Set<string>): string {
  const base = name.trim().slice(0, 40) || '导入的评分机制'
  let candidate = base
  let suffix = 1
  while (used.has(candidate.toLowerCase())) {
    suffix++
    const label = suffix === 2 ? '（导入）' : `（导入 ${suffix}）`
    candidate = `${base.slice(0, 40 - label.length)}${label}`
  }
  used.add(candidate.toLowerCase())
  return candidate
}

function triggerImport() {
  importInput.value?.click()
}

async function importMechanisms(items: MechanismPayload[], skipped: number) {
  importing.value = true
  const used = new Set(mechanisms.value.map(item => item.name.trim().toLowerCase()))
  const created: RatingMechanism[] = []
  const failures: string[] = []
  try {
    for (const item of items) {
      try {
        const mechanism = await createRatingMechanism({
          name: uniqueMechanismName(item.name, used),
          description: item.description,
          rules: item.rules
        })
        created.push(mechanism)
      } catch (error) {
        failures.push(`${item.name}：${error instanceof Error ? error.message : '导入失败'}`)
      }
    }
  } finally {
    importing.value = false
  }
  if (created.length) {
    MessagePlugin.success(`已导入 ${created.length} 套评分机制${skipped ? `，跳过 ${skipped} 项` : ''}`)
    await fetchAndApply(created[created.length - 1].id)
  }
  if (failures.length) {
    MessagePlugin.warning(`部分机制导入失败：${failures.slice(0, 3).join('；')}${failures.length > 3 ? '…' : ''}`)
  }
}

async function handleImportFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  target.value = ''
  if (!file) return
  try {
    const text = (await file.text()).replace(/^\uFEFF/, '')
    if (!text.trim()) {
      MessagePlugin.warning('文件内容为空')
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      MessagePlugin.error('文件不是有效的 JSON 格式')
      return
    }
    const root = parsed as Record<string, unknown> | unknown[]
    const list = Array.isArray(root) ? root
      : Array.isArray((root as Record<string, unknown>)?.mechanisms) ? (root as { mechanisms: unknown[] }).mechanisms
        : root && typeof root === 'object' && ('rules' in root || 'name' in root) ? [root]
          : null
    if (!list) {
      MessagePlugin.error('未找到评分机制数据，请使用本页导出的文件或包含 mechanisms 数组的 JSON')
      return
    }
    if (!list.length) {
      MessagePlugin.warning('文件中没有评分机制')
      return
    }
    if (list.length > 100) {
      MessagePlugin.warning('单次最多导入 100 套评分机制')
      return
    }
    const valid: MechanismPayload[] = []
    const errors: string[] = []
    list.forEach((raw, index) => {
      const result = parseImportedMechanism(raw, index)
      if (typeof result === 'string') errors.push(result)
      else valid.push(result)
    })
    if (!valid.length) {
      MessagePlugin.error(errors[0] || '没有有效的评分机制可导入')
      return
    }
    const dialog = DialogPlugin.confirm({
      header: '导入评分机制',
      body: `将导入 ${valid.length} 套评分机制到机制库${errors.length ? `，跳过 ${errors.length} 项无效数据` : ''}。同名机制会自动加上「导入」后缀。`,
      confirmBtn: '确认导入',
      onConfirm: async () => {
        dialog.destroy()
        try {
          await importMechanisms(valid, errors.length)
        } catch (error) {
          MessagePlugin.error(`导入评分机制失败：${error instanceof Error ? error.message : '未知错误'}`)
        }
      }
    })
  } catch (error) {
    MessagePlugin.error(`读取文件失败：${error instanceof Error ? error.message : '未知错误'}`)
  }
}

function currentMechanismOption(round: RatingMechanismRound): string {
  if (round.mechanismId) return round.mechanismId
  return round.custom ? '__custom__' : '__default__'
}

function ruleMeta(rules: TeamRatingRules): string {
  const { total, scopes } = countRuleScopes(rules)
  const sizeScopes = scopes.filter(scope => scope !== 'default').map(scope => `${scope}人`)
  return `${total} 条规则${sizeScopes.length ? ` · ${sizeScopes.join(' / ')}专用` : ''}`
}

function loadMechanism(mechanism: RatingMechanism) {
  draft.value = {
    id: mechanism.id,
    name: mechanism.name,
    description: mechanism.description || '',
    rules: cloneRules(mechanism.rules)
  }
  baseline.value = serializeDraft(draft.value)
  syncRounds.value = false
}

function startCreate(seed?: { name?: string; description?: string; rules?: TeamRatingRules }) {
  const rules = cloneRules(seed?.rules || serverDefaults.value)
  if (!Array.isArray(rules.default) || !rules.default.length) {
    rules.default = cloneRules(serverDefaults.value).default || []
  }
  draft.value = {
    id: null,
    name: seed?.name || '新评分机制',
    description: seed?.description || '',
    rules
  }
  baseline.value = serializeDraft(draft.value)
  syncRounds.value = false
}

function applyOverview(data: RatingMechanismOverview, selectId?: string) {
  mechanisms.value = data.mechanisms || []
  rounds.value = data.rounds || []
  sizes.value = data.sizes || []
  serverDefaults.value = data.defaults || { default: [] }
  overview.value = {
    ...data,
    mechanisms: mechanisms.value,
    rounds: rounds.value,
    sizes: sizes.value,
    defaults: serverDefaults.value
  }

  const nextRowDrafts: Record<string, string> = {}
  for (const round of rounds.value) nextRowDrafts[round.roundId] = currentMechanismOption(round)
  rowDrafts.value = nextRowDrafts
  selectedRoundIds.value = selectedRoundIds.value.filter(id =>
    rounds.value.some(round => round.roundId === id && !round.locked)
  )

  const targetId = selectId || (initialized.value ? draft.value.id : null)
  const target = targetId ? mechanisms.value.find(item => item.id === targetId) : null
  if (target) {
    loadMechanism(target)
  } else if (!initialized.value || (!isCreating.value && mechanisms.value.length)) {
    if (mechanisms.value.length) loadMechanism(mechanisms.value[0])
    else startCreate()
  } else if (!mechanisms.value.length && !isCreating.value) {
    startCreate()
  }
  initialized.value = true
}

async function fetchAndApply(selectId?: string) {
  const data = await getRatingMechanisms()
  applyOverview(data, selectId)
}

async function refresh(selectId?: string) {
  if (loading.value) return
  loading.value = true
  try {
    await fetchAndApply(selectId)
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '读取评分机制失败')
  } finally {
    loading.value = false
  }
}

function confirmDiscard(onDiscard: () => void) {
  if (!dirty.value) {
    onDiscard()
    return
  }
  const dialog = DialogPlugin.confirm({
    header: '放弃未保存的修改？',
    body: '当前评分机制有尚未保存的修改，切换后将丢失。',
    confirmBtn: '放弃修改',
    onConfirm: () => {
      dialog.destroy()
      onDiscard()
    },
    onClose: () => dialog.destroy()
  })
}

function requestSelect(mechanism: RatingMechanism) {
  if (draft.value.id === mechanism.id) return
  confirmDiscard(() => loadMechanism(mechanism))
}

function requestCreate() {
  confirmDiscard(() => startCreate())
}

function duplicateCurrent() {
  startCreate({
    name: `${draft.value.name || '评分机制'} 副本`,
    description: draft.value.description,
    rules: draft.value.rules
  })
}

async function saveMechanism() {
  if (saving.value || !canSave.value) return
  if (!isCreating.value && !dirty.value) return
  saving.value = true
  try {
    const payload = {
      name: draft.value.name.trim(),
      description: draft.value.description.trim(),
      rules: cloneRules(draft.value.rules)
    }
    if (isCreating.value) {
      const created = await createRatingMechanism(payload)
      MessagePlugin.success(`评分机制「${created.name}」已创建`)
      await fetchAndApply(created.id)
      baseline.value = serializeDraft(draft.value)
    } else {
      const updated = await updateRatingMechanism(draft.value.id!, { ...payload, syncRounds: syncRounds.value })
      MessagePlugin.success(updated.syncedRounds
        ? `已保存，并同步到 ${updated.syncedRounds} 个未结算轮次`
        : '评分机制已保存')
      await fetchAndApply(draft.value.id!)
      baseline.value = serializeDraft(draft.value)
    }
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '保存评分机制失败')
  } finally {
    saving.value = false
  }
}

function confirmDelete() {
  if (!draft.value.id) return
  const dialog = DialogPlugin.confirm({
    header: '删除评分机制',
    body: `确定删除「${draft.value.name}」？已应用的轮次会保留规则快照，不受影响。`,
    theme: 'danger',
    confirmBtn: '删除',
    onConfirm: async () => {
      dialog.destroy()
      deleting.value = true
      try {
        await deleteRatingMechanism(draft.value.id!)
        MessagePlugin.success('评分机制已删除')
        await fetchAndApply()
      } catch (error) {
        MessagePlugin.error(error instanceof Error ? error.message : '删除评分机制失败')
      } finally {
        deleting.value = false
      }
    }
  })
}

function onRoundSelectionChange(roundId: string, checked: unknown) {
  const selected = new Set(selectedRoundIds.value)
  if (Boolean(checked)) selected.add(roundId)
  else selected.delete(roundId)
  selectedRoundIds.value = [...selected]
}

function applyErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

async function applyRow(round: RatingMechanismRound) {
  if (round.locked || applying.value) return
  applying.value = true
  try {
    const selected = rowDrafts.value[round.roundId] || '__default__'
    if (selected === '__custom__') return
    const result = await applyRatingMechanism(selected === '__default__' ? null : selected, [round.roundId])
    if (result.skipped?.length) {
      MessagePlugin.warning(`第 ${round.index} 公演已结算，机制未修改`)
    } else {
      MessagePlugin.success(`第 ${round.index} 公演已改用「${result.applied[0]?.mechanismName || '系统默认'}」`)
    }
    await fetchAndApply(draft.value.id || undefined)
  } catch (error) {
    MessagePlugin.error(applyErrorMessage(error, '应用评分机制失败'))
  } finally {
    applying.value = false
  }
}

async function saveAllRoundChanges() {
  const changes = pendingRoundChanges.value
  if (applying.value || !changes.length) return
  applying.value = true
  try {
    const groups = new Map<string, string[]>()
    for (const round of changes) {
      const selected = rowDrafts.value[round.roundId] || '__default__'
      if (selected === '__custom__') continue
      if (!groups.has(selected)) groups.set(selected, [])
      groups.get(selected)!.push(round.roundId)
    }

    let appliedCount = 0
    let skippedCount = 0
    for (const [selected, roundIds] of groups) {
      const result = await applyRatingMechanism(selected === '__default__' ? null : selected, roundIds)
      appliedCount += result.applied.length
      skippedCount += result.skipped?.length || 0
    }

    MessagePlugin.success(`已更新 ${appliedCount} 个公演轮次的评分机制`)
    if (skippedCount) MessagePlugin.warning(`${skippedCount} 个轮次已结算，已自动跳过`)
    await fetchAndApply(draft.value.id || undefined)
  } catch (error) {
    MessagePlugin.error(applyErrorMessage(error, '保存轮次评分机制失败'))
  } finally {
    applying.value = false
  }
}

async function applyBatch() {
  if (applying.value || !selectedRoundIds.value.length) return
  applying.value = true
  try {
    const selected = batchMechanismId.value || '__default__'
    const result = await applyRatingMechanism(
      selected === '__default__' ? null : selected,
      [...selectedRoundIds.value]
    )
    const label = selected === '__default__'
      ? '系统默认机制'
      : (mechanisms.value.find(item => item.id === selected)?.name || '评分机制')
    MessagePlugin.success(`已将「${label}」应用到 ${result.applied.length} 个公演轮次`)
    if (result.skipped?.length) {
      MessagePlugin.warning(`${result.skipped.length} 个轮次已结算，已自动跳过`)
    }
    selectedRoundIds.value = []
    await fetchAndApply(draft.value.id || undefined)
  } catch (error) {
    MessagePlugin.error(applyErrorMessage(error, '批量应用评分机制失败'))
  } finally {
    applying.value = false
  }
}

function manualRefresh() {
  confirmDiscard(() => { void refresh() })
}

onMounted(() => { void refresh() })

onBeforeRouteLeave((_to, _from, next) => {
  if (!dirty.value) {
    next()
    return
  }
  let settled = false
  const finish = (leave: boolean) => {
    if (settled) return
    settled = true
    next(leave)
  }
  const dialog = DialogPlugin.confirm({
    header: '离开评分机制页面？',
    body: '当前评分机制有尚未保存的修改，离开后将丢失。',
    confirmBtn: '放弃修改并离开',
    onConfirm: () => {
      dialog.destroy()
      finish(true)
    },
    onCancel: () => {
      dialog.destroy()
      finish(false)
    },
    onClose: () => {
      dialog.destroy()
      finish(false)
    }
  })
})
</script>

<style lang="scss" scoped>
.admin-rating-mechanism {
  display: grid;
  gap: 18px;
}

.mechanism-intro-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.mechanism-loading {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 28px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  color: var(--ink-muted);
  background: var(--surface);
}

.mechanism-loading-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
  animation: mechanism-pulse 1.1s ease-in-out infinite;
}

@keyframes mechanism-pulse {
  0%, 100% { opacity: .35; transform: scale(.8); }
  50% { opacity: 1; transform: scale(1); }
}

.mechanism-layout {
  display: grid;
  grid-template-columns: minmax(220px, 280px) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.mechanism-list-panel,
.mechanism-editor-panel,
.round-assign-panel {
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: var(--depth);
}

.mechanism-list-panel {
  display: grid;
  gap: 7px;
  padding: 13px;
  position: sticky;
  top: 0;
  max-height: calc(100vh - 130px);
  overflow: auto;
  scrollbar-width: thin;
}

.mechanism-list-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 1px 3px 7px;
}

.mechanism-list-head h2 {
  margin: 0;
  font-size: 1rem;
}

.mechanism-list-head span {
  color: var(--ink-faint);
  font-size: .78rem;
}

.mechanism-item {
  display: grid;
  gap: 4px;
  width: 100%;
  padding: 10px;
  border: 1px solid transparent;
  border-radius: 9px;
  color: var(--ink);
  background: transparent;
  text-align: left;
}

.mechanism-item:hover {
  background: var(--surface-muted);
}

.mechanism-item.active {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--line));
  background: var(--accent-soft);
}

.mechanism-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mechanism-item-top strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: .9rem;
}

.mechanism-usage {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 99px;
  color: var(--good);
  background: color-mix(in srgb, var(--good) 11%, var(--surface));
  font-size: .7rem;
  font-weight: 700;
}

.mechanism-usage.new {
  color: var(--accent);
  background: var(--surface);
}

.mechanism-item-desc {
  overflow: hidden;
  color: var(--ink-muted);
  font-size: .78rem;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mechanism-item-meta {
  color: var(--ink-faint);
  font-size: .72rem;
}

.mechanism-empty {
  display: grid;
  gap: 10px;
  justify-items: start;
  padding: 14px 10px;
  color: var(--ink-muted);
  font-size: .84rem;
}

.mechanism-empty p {
  margin: 0;
}

.mechanism-editor-panel {
  display: grid;
  gap: 15px;
  padding: clamp(14px, 2vw, 22px);
}

.mechanism-editor-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 13px;
  border-bottom: 1px solid var(--line);
}

.mechanism-editor-head h2 {
  margin: 0;
  font-size: 1.12rem;
}

.mechanism-editor-head p {
  margin: 4px 0 0;
  color: var(--ink-muted);
  font-size: .85rem;
  line-height: 1.5;
}

.mechanism-editor-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.mechanism-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr);
  gap: 10px;
}

.mechanism-field {
  display: grid;
  gap: 5px;
  color: var(--ink-muted);
  font-size: .82rem;
  font-weight: 600;
}

.mechanism-field input {
  width: 100%;
  min-height: 38px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  color: var(--ink);
  background: var(--surface);
  font-size: .9rem;
  font-weight: 400;
}

.mechanism-field input:focus {
  outline: 2px solid color-mix(in srgb, var(--accent) 35%, transparent);
  outline-offset: 1px;
}

.mechanism-editor-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 13px;
  border-top: 1px solid var(--line);
}

.mechanism-footer-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.mechanism-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: .8rem;
  font-weight: 650;
}

.mechanism-state::before {
  content: '';
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}

.mechanism-state.is-new { color: var(--accent); }
.mechanism-state.is-dirty { color: #a86f00; }
.mechanism-state.is-saved { color: var(--good); }

.round-assign-panel {
  display: grid;
  gap: 13px;
  padding: clamp(14px, 2vw, 22px);
}

.round-assign-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.round-assign-head h2 {
  margin: 0;
  font-size: 1.12rem;
}

.round-assign-head p {
  margin: 4px 0 0;
  max-width: 720px;
  color: var(--ink-muted);
  font-size: .85rem;
  line-height: 1.5;
}

.round-assign-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.round-assign-current,
.round-assign-selected {
  display: inline-flex;
  align-items: center;
  min-height: 30px;
  padding: 4px 9px;
  border-radius: 7px;
  color: var(--ink-muted);
  background: var(--surface-muted);
  font-size: .78rem;
  font-weight: 650;
}

.round-assign-selected {
  color: var(--accent);
  background: var(--accent-soft);
}

.round-batch-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 9px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--surface-muted);
}

.round-batch-sep {
  width: 1px;
  height: 20px;
  background: var(--line);
}

.round-batch-select,
.round-assign-select select {
  min-height: 34px;
  padding: 5px 8px;
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--ink);
  background: var(--surface);
  font-size: .84rem;
}

.round-batch-select {
  min-width: 170px;
}

.round-assign-list {
  display: grid;
  gap: 8px;
}

.round-assign-row {
  display: grid;
  grid-template-columns: auto minmax(150px, .9fr) minmax(180px, 1.1fr) minmax(230px, 1.2fr);
  align-items: center;
  gap: 12px;
  padding: 11px 12px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--surface);
}

.round-assign-row.current {
  border-color: color-mix(in srgb, var(--accent) 34%, var(--line));
  background: color-mix(in srgb, var(--accent-soft) 26%, var(--surface));
}

.round-assign-row.locked {
  background: var(--surface-muted);
}

.round-assign-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.round-assign-title strong {
  font-size: .9rem;
}

.round-status-pill,
.round-custom-pill {
  padding: 1px 7px;
  border-radius: 99px;
  color: var(--ink-muted);
  background: var(--surface-muted);
  font-size: .7rem;
  font-weight: 700;
}

.round-status-pill.active { color: var(--accent); background: var(--accent-soft); }
.round-status-pill.completed { color: var(--good); background: color-mix(in srgb, var(--good) 10%, var(--surface)); }
.round-custom-pill { color: #9a6400; background: color-mix(in srgb, #d7a640 14%, var(--surface)); }

.round-assign-current {
  display: grid;
  gap: 2px;
  min-width: 0;
  background: transparent;
  padding: 0;
}

.round-assign-current span {
  color: var(--ink-faint);
  font-size: .7rem;
}

.round-assign-current strong {
  overflow: hidden;
  font-size: .86rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.round-assign-current small {
  color: var(--ink-faint);
  font-size: .72rem;
}

.round-assign-select {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
}

.round-assign-select select {
  flex: 1;
  min-width: 120px;
}

.round-locked-note {
  justify-self: start;
  color: var(--ink-faint);
  font-size: .8rem;
}

.round-assign-hint {
  margin: 0;
  padding: 9px 11px;
  border-radius: 8px;
  color: var(--ink-muted);
  background: var(--surface-muted);
  font-size: .8rem;
  line-height: 1.5;
}

@media (max-width: 1000px) {
  .mechanism-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .mechanism-list-panel {
    position: static;
    max-height: none;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 200px), 1fr));
  }

  .mechanism-list-head,
  .mechanism-empty {
    grid-column: 1 / -1;
  }

  .round-assign-row {
    grid-template-columns: auto minmax(0, 1fr);
  }

  .round-assign-current,
  .round-assign-select,
  .round-locked-note {
    grid-column: 2;
  }
}

@media (max-width: 640px) {
  .mechanism-form {
    grid-template-columns: minmax(0, 1fr);
  }

  .round-assign-row {
    grid-template-columns: auto minmax(0, 1fr);
    gap: 8px;
  }

  .round-batch-sep {
    display: none;
  }

  .round-batch-select {
    flex: 1;
    min-width: 0;
  }
}
</style>
