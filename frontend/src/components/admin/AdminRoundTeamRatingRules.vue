<template>
  <section class="round-panel" aria-label="团秀记分策略">
    <div class="round-panel-head">
      <div>
        <h2>团秀记分策略</h2>
        <p>第 {{ roundNumber }} 公演 · 选择本轮采用的团队评级机制，或按队伍人数自定义规则。</p>
      </div>
      <div class="round-toolbar">
        <t-tag v-if="readOnly" variant="light">本轮规则已锁定</t-tag>
        <t-tag v-else-if="dirty" theme="warning" variant="light">有未保存修改</t-tag>
      </div>
    </div>
    <div class="rule-mechanism-bar">
      <label>
        <span>本轮评分机制</span>
        <select v-model="selectedId" :disabled="readOnly || !ready || busy">
          <option value="__custom__">自定义 / 保留当前规则</option>
          <option value="__default__">系统默认机制</option>
          <option v-if="current?.id && !mechanisms.some(item => item.id === current?.id)" :value="current.id">
            {{ current.name }}（机制已删除）
          </option>
          <option v-for="mechanism in mechanisms" :key="mechanism.id" :value="mechanism.id">{{ mechanism.name }}</option>
        </select>
      </label>
      <t-button v-if="!readOnly" size="small" theme="primary" variant="outline" :loading="applying"
        :disabled="!canApply" @click="applyMechanism">应用机制到本轮</t-button>
      <router-link class="round-inline-link" :to="{ name: 'AdminRatingMechanisms' }">管理评分机制</router-link>
    </div>
    <p v-if="ready" class="round-inline-note">
      当前采用：{{ current?.name || '系统默认机制' }}
      <span v-if="selectedId !== currentKey && selectedId !== '__custom__'">（待应用：{{ selectedName }}）</span>
    </p>
    <TeamRatingRuleEditor v-if="ready" :rules="draft" :sizes="ruleSizes" :disabled="readOnly || busy" />
    <t-loading v-else-if="loading" text="正在读取本轮团秀记分策略…" />
    <t-button v-else variant="outline" @click="load">重试读取规则</t-button>
    <div v-if="ready && !readOnly" class="round-toolbar rule-save-controls">
      <t-button theme="primary" :loading="saving" :disabled="busy || !dirty" @click="save">保存本轮规则</t-button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import TeamRatingRuleEditor from './TeamRatingRuleEditor.vue'
import { applyRatingMechanism, getTeamRatingRules, updateTeamRatingRules } from '../../services/api'
import type { RatingMechanism, TeamRatingRule, TeamRatingRules, TeamRatingValue } from '../../types/performance'

const props = defineProps<{ roundId: string; roundNumber: number; sizes?: number[]; locked?: boolean }>()
const emit = defineEmits<{ status: [ready: boolean, dirty: boolean] }>()
type SavedMechanism = { id: string | null; name: string; custom: boolean }
type LegacyRule = { count?: number; ratings?: TeamRatingValue[]; teamRating?: TeamRatingValue }

const draft = ref<TeamRatingRules>({ default: [] })
const baseline = ref('')
const defaults = ref<TeamRatingRule[]>([])
const mechanisms = ref<RatingMechanism[]>([])
const current = ref<SavedMechanism | null>(null)
const selectedId = ref('__default__')
const locked = ref(false)
const ready = ref(false)
const loading = ref(false)
const saving = ref(false)
const applying = ref(false)
const dirty = computed(() => ready.value && JSON.stringify(draft.value) !== baseline.value)
const busy = computed(() => saving.value || applying.value || loading.value)
const readOnly = computed(() => props.locked || locked.value)
const currentKey = computed(() => current.value?.id ?? (current.value?.custom ? '__custom__' : '__default__'))
const selectedName = computed(() => selectedId.value === '__default__' ? '系统默认机制'
  : mechanisms.value.find(item => item.id === selectedId.value)?.name || '未命名机制')
const canApply = computed(() => ready.value && !busy.value && !readOnly.value && selectedId.value !== '__custom__' &&
  (selectedId.value === '__default__' || mechanisms.value.some(item => item.id === selectedId.value)) &&
  (selectedId.value !== currentKey.value || dirty.value))
const ruleSizes = computed(() => [...new Set([2, 3, 4, 5, ...(props.sizes ?? []), ...Object.keys(draft.value).map(Number)]
  .filter(size => Number.isInteger(size) && size > 0))].sort((a, b) => a - b))
let request = 0

function normalizeRule(rule: TeamRatingRule | LegacyRule): TeamRatingRule {
  if ('conditions' in rule && Array.isArray(rule.conditions)) {
    return {
      combine: rule.combine || 'all', teamRating: rule.teamRating || 'B',
      conditions: rule.conditions.map(condition => ({ ...condition, ratings: [...(condition.ratings ?? [])] }))
    }
  }
  const { count, teamRating, ratings } = rule as LegacyRule
  return {
    combine: 'all', teamRating: teamRating || 'B',
    conditions: count && count > 0 ? [{ metric: 'countRating', ratings: [...(ratings ?? [])], op: '>=', value: count }] : []
  }
}

function setSavedRules(raw: Record<string, Array<TeamRatingRule | LegacyRule>> | Array<TeamRatingRule | LegacyRule>) {
  const source = Array.isArray(raw) ? { default: raw } : raw ?? {}
  const rules = Object.fromEntries(Object.entries(source)
    .filter(([, list]) => Array.isArray(list) && list.length > 0)
    .map(([scope, list]) => [scope, list.map(normalizeRule)]))
  rules.default ??= defaults.value.map(normalizeRule)
  draft.value = rules
  baseline.value = JSON.stringify(rules)
}

async function load() {
  const id = ++request
  loading.value = true
  try {
    const data = await getTeamRatingRules(props.roundId)
    if (id !== request) return
    defaults.value = data.defaults ?? []
    mechanisms.value = data.mechanisms ?? []
    current.value = data.mechanism ?? null
    locked.value = Boolean(data.locked)
    selectedId.value = currentKey.value
    setSavedRules(data.rules)
    ready.value = true
  } catch (error) {
    if (id === request) {
      ready.value = false
      MessagePlugin.error(error instanceof Error ? error.message : '读取本轮团秀记分策略失败')
    }
  } finally {
    if (id === request) loading.value = false
  }
}

async function applyMechanism() {
  if (!canApply.value) return
  const roundId = props.roundId
  applying.value = true
  try {
    await applyRatingMechanism(selectedId.value === '__default__' ? null : selectedId.value, [roundId])
    if (roundId === props.roundId) await load()
    MessagePlugin.success('本轮评分机制已应用')
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '应用评分机制失败')
  } finally {
    applying.value = false
  }
}

async function save() {
  if (!ready.value || !dirty.value || busy.value || readOnly.value) return
  const roundId = props.roundId
  saving.value = true
  try {
    const payload = Object.fromEntries(Object.entries(draft.value).map(([scope, rules]) => [scope, rules.map(rule => ({
      combine: rule.combine || 'all',
      teamRating: rule.teamRating || 'B',
      conditions: rule.conditions.map(({ metric, ratings, op, value }) =>
        ({ metric, ratings: metric === 'countRating' ? ratings : [], op, value: Number(value) || 0 }))
    }))]))
    const { rules } = await updateTeamRatingRules(payload, roundId)
    if (roundId === props.roundId) {
      setSavedRules(rules)
      current.value = { id: null, name: '自定义规则', custom: true }
      selectedId.value = currentKey.value
    }
    MessagePlugin.success('本轮团队评级规则已保存')
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '保存规则失败')
  } finally {
    saving.value = false
  }
}

watch(() => props.roundId, () => {
  ready.value = false
  locked.value = false
  void load()
}, { immediate: true })
watch(() => props.locked, value => {
  if (!value && locked.value) void load()
})
watch([ready, dirty], ([isReady, isDirty]) => emit('status', isReady, isDirty), { immediate: true })
</script>

<style scoped>
.rule-mechanism-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin: 12px 0 8px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--surface-muted);
}
.rule-mechanism-bar label { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--ink-muted); }
.rule-mechanism-bar select {
  min-height: 34px;
  min-width: 170px;
  padding: 5px 8px;
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--ink);
  background: var(--surface);
}
.rule-save-controls { margin-top: 12px; }
</style>
