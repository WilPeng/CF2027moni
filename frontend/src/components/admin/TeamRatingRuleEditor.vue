<template>
  <section class="tr-editor" :class="{ 'is-disabled': disabled }">
    <header class="tr-editor-head">
      <div class="tr-editor-copy">
        <h3>规则结构</h3>
        <p>规则从上到下依次判定，第一条满足的规则即为最终团队评级；人数专用规则优先，未配置时沿用通用规则；没有规则命中时按 B（正常）处理。</p>
      </div>
      <div class="tr-scope-block">
        <div class="tr-scope-tabs" role="tablist" aria-label="规则适用范围">
          <button type="button" role="tab" :aria-selected="activeScope === 'default'"
            :class="{ active: activeScope === 'default' }" @click="activeScope = 'default'">
            通用规则
          </button>
          <button v-for="scope in sizeScopes" :key="scope" type="button" role="tab"
            :aria-selected="activeScope === scope" :class="{ active: activeScope === scope, custom: hasScope(scope) }"
            @click="activeScope = scope">
            {{ scope }} 人队
            <span v-if="hasScope(scope)" class="tr-scope-dot" aria-label="已设置专用规则"></span>
          </button>
        </div>
        <div class="tr-scope-manage">
          <template v-if="addingSize">
            <span class="tr-scope-manage-label">新增人数</span>
            <input ref="sizeInput" v-model.number="newSize" type="number" min="1" :max="MAX_TEAM_SIZE" step="1"
              class="tr-scope-size-input" aria-label="要添加的队伍人数" :disabled="disabled"
              @keyup.enter="confirmAddSize" @keyup.esc="cancelAddSize" />
            <button type="button" class="tr-text-btn" :disabled="disabled" @click="confirmAddSize">添加</button>
            <button type="button" class="tr-text-btn" :disabled="disabled" @click="cancelAddSize">取消</button>
          </template>
          <button v-else type="button" class="tr-text-btn" :disabled="disabled" @click="startAddSize">
            ＋ 自定义人数
          </button>
          <span v-if="sizeError" class="tr-scope-error" role="alert">{{ sizeError }}</span>
        </div>
      </div>
    </header>

    <div v-if="activeScope !== 'default'" class="tr-scope-note">
      <template v-if="!hasScope(activeScope)">
        <span>该人数队伍目前沿用「通用规则」。</span>
        <t-button size="small" variant="outline" :disabled="disabled" @click="enableScope">为该人数设置专用规则</t-button>
      </template>
      <template v-else>
        <span>正在编辑 <strong>{{ activeScope }} 人队</strong>专用规则，优先于通用规则。</span>
        <t-button size="small" variant="text" theme="danger" :disabled="disabled" @click="removeScope">改用通用规则</t-button>
      </template>
    </div>

    <div v-if="warnings.length" class="tr-warnings" role="status">
      <p v-for="warning in warnings" :key="warning">⚠ {{ warning }}</p>
    </div>

    <template v-if="activeScope === 'default' || hasScope(activeScope)">
      <div class="tr-rule-list">
        <article v-for="(rule, index) in activeRules" :key="index" class="tr-rule-card"
          :class="{ 'is-fallback': !rule.conditions.length }">
          <header class="tr-rule-head">
            <span class="tr-order">{{ index + 1 }}</span>
            <div class="tr-rule-title">
              <strong>规则 {{ index + 1 }}</strong>
              <span v-if="!rule.conditions.length" class="tr-fallback-tag">兜底</span>
              <span v-else class="tr-rule-sub">{{ rule.combine === 'any' ? '满足任一条件' : '满足全部条件' }}</span>
            </div>
            <div class="tr-rule-actions">
              <button type="button" class="tr-icon-btn" aria-label="上移规则" :disabled="disabled || index === 0"
                @click="moveRule(index, -1)">↑</button>
              <button type="button" class="tr-icon-btn" aria-label="下移规则"
                :disabled="disabled || index === activeRules.length - 1" @click="moveRule(index, 1)">↓</button>
              <button type="button" class="tr-text-btn danger" :disabled="disabled" @click="removeRule(index)">删除</button>
            </div>
          </header>

          <div v-if="rule.conditions.length" class="tr-logic-row">
            <span>判定方式</span>
            <select v-model="rule.combine" :disabled="disabled" aria-label="条件组合方式">
              <option value="all">全部满足（AND）</option>
              <option value="any">满足任一（OR）</option>
            </select>
          </div>

          <div class="tr-condition-list">
            <div v-for="(condition, conditionIndex) in rule.conditions" :key="conditionIndex" class="tr-condition">
              <div class="tr-condition-main">
                <span class="tr-condition-index">{{ conditionIndex + 1 }}</span>
                <select v-model="condition.metric" :disabled="disabled" aria-label="条件指标" class="tr-metric-select">
                  <option v-for="metric in TEAM_RATING_METRIC_OPTIONS" :key="metric.value" :value="metric.value">
                    {{ metric.label }}
                  </option>
                </select>

                <div v-if="condition.metric === 'countRating'" class="tr-rating-picker" role="group"
                  aria-label="计入人数的评级">
                  <button v-for="rating in TEAM_RATING_VALUES" :key="rating" type="button" class="tr-rating-toggle"
                    :class="[`is-${rating}`, { active: condition.ratings.includes(rating) }]" :disabled="disabled"
                    :aria-pressed="condition.ratings.includes(rating)" @click="toggleRating(condition, rating)">
                    {{ rating }}
                  </button>
                </div>

                <select v-model="condition.op" :disabled="disabled" aria-label="比较方式" class="tr-op-select">
                  <option v-for="operator in TEAM_RATING_OPERATORS" :key="operator.value" :value="operator.value">
                    {{ operator.symbol }} {{ operator.label }}
                  </option>
                </select>

                <input v-model.number="condition.value" type="number" class="tr-value-input" aria-label="条件阈值"
                  :disabled="disabled" step="1" />

                <button type="button" class="tr-icon-btn danger" aria-label="删除条件" :disabled="disabled"
                  @click="rule.conditions.splice(conditionIndex, 1)">×</button>
              </div>
              <p class="tr-condition-desc">{{ describeCondition(condition) }}</p>
            </div>
            <p v-if="!rule.conditions.length" class="tr-fallback-hint">
              这是一条无条件兜底规则：前面的规则都不满足时，队伍会直接获得 {{ rule.teamRating }} 评级。
            </p>
          </div>

          <div class="tr-rule-bottom">
            <t-button v-if="rule.conditions.length" size="small" variant="text" :disabled="disabled"
              @click="addCondition(rule)">＋ 添加条件</t-button>
            <div class="tr-result-editor">
              <span>命中后评级</span>
              <div class="tr-result-options" role="group" aria-label="命中的团队评级">
                <button v-for="rating in TEAM_RATING_VALUES" :key="rating" type="button" class="tr-result-btn"
                  :class="[`is-${rating}`, { active: rule.teamRating === rating }]" :disabled="disabled"
                  :aria-pressed="rule.teamRating === rating" @click="rule.teamRating = rating">
                  {{ rating }}
                  <small>{{ TEAM_RATING_TEXT[rating] }}</small>
                </button>
              </div>
            </div>
          </div>

          <p class="tr-rule-summary">{{ describeRule(rule) }}</p>
        </article>
      </div>

      <div class="tr-add-bar">
        <t-button size="small" theme="primary" variant="outline" :disabled="disabled" @click="addRule">
          ＋ 新增规则
        </t-button>
        <t-button size="small" variant="text" :disabled="disabled || hasFallback" @click="appendFallback">
          补充兜底规则
        </t-button>
        <span class="tr-add-hint">建议最后保留一条无条件规则，避免出现「无规则命中」的意外结果。</span>
      </div>
    </template>

    <div v-if="showPreview" class="tr-preview">
      <header class="tr-preview-head">
        <div>
          <h4>规则试算</h4>
          <p>用模拟数据检查规则顺序与条件是否符合预期，不会影响真实结算。</p>
        </div>
        <button type="button" class="tr-text-btn" @click="previewOpen = !previewOpen">
          {{ previewOpen ? '收起试算' : '展开试算' }}
        </button>
      </header>

      <div v-if="previewOpen" class="tr-preview-body">
        <div class="tr-preview-inputs">
          <div class="tr-sim-block">
            <p class="tr-sim-label">模拟成员评级</p>
            <div class="tr-member-chips">
              <span v-for="(rating, index) in sim.memberRatings" :key="index" class="tr-member-chip"
                :class="`is-${rating}`">
                {{ rating }}
                <button type="button" :aria-label="`移除成员 ${index + 1}`" @click="sim.memberRatings.splice(index, 1)">×</button>
              </span>
              <span v-if="!sim.memberRatings.length" class="tr-empty-note">点击右侧评级添加成员</span>
            </div>
            <div class="tr-add-ratings">
              <button v-for="rating in TEAM_RATING_VALUES" :key="rating" type="button"
                :class="`is-${rating}`" @click="sim.memberRatings.push(rating)">＋ {{ rating }}</button>
            </div>
          </div>

          <div class="tr-sim-metrics">
            <label v-for="metric in numericMetrics" :key="metric.key" class="tr-sim-metric">
              <span>{{ metric.label }}</span>
              <input v-model.number="sim[metric.key]" type="number" step="1" />
            </label>
          </div>
        </div>

        <div class="tr-preview-result">
          <div class="tr-preview-rating-wrap">
            <span class="tr-preview-rating" :class="`is-${preview.rating}`">{{ preview.rating }}</span>
            <div>
              <strong>{{ preview.text }}</strong>
              <p>{{ preview.scope === 'default' ? '通用规则' : `${preview.scope} 人队专用规则` }}</p>
            </div>
          </div>
          <div class="tr-preview-reason">
            <p class="tr-preview-hit">
              {{ preview.ruleIndex ? `命中第 ${preview.ruleIndex} 条规则` : '没有命中任何规则' }}
            </p>
            <p>{{ preview.detail }}</p>
            <p v-if="preview.conditions.length" class="tr-preview-conditions">
              <span v-for="item in preview.conditions" :key="`${item.description}-${item.actual}`"
                :class="{ matched: item.matched }">
                {{ item.description }}（实际 {{ item.actual }}）
              </span>
            </p>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import type { TeamRatingCondition, TeamRatingRule, TeamRatingRules, TeamRatingValue } from '../../types/performance'
import {
  TEAM_RATING_METRIC_OPTIONS,
  TEAM_RATING_OPERATORS,
  TEAM_RATING_TEXT,
  TEAM_RATING_VALUES,
  describeCondition,
  describeRule,
  evaluateTeamRating
} from '../../utils/teamRating'
import type { TeamRatingContext } from '../../utils/teamRating'

const props = withDefaults(defineProps<{
  rules: TeamRatingRules
  sizes?: number[]
  disabled?: boolean
  showPreview?: boolean
}>(), {
  sizes: () => [],
  disabled: false,
  showPreview: true
})

const MAX_TEAM_SIZE = 20

const activeScope = ref('default')
const previewOpen = ref(true)
const addingSize = ref(false)
const newSize = ref<number | null>(null)
const sizeError = ref('')
const sizeInput = ref<HTMLInputElement | null>(null)
// 本次编辑中手动添加的人数页；保存后人数会随规则一起持久化
const extraScopes = ref<string[]>([])

const sim = reactive<TeamRatingContext>({
  memberRatings: ['A', 'B', 'B'],
  teamScore: 60,
  avgCharm: 50,
  avgPerformance: 5,
  avgVocal: 50,
  avgDance: 50
})

const numericMetrics: { key: Exclude<keyof TeamRatingContext, 'memberRatings'>; label: string }[] = [
  { key: 'teamScore', label: '团队平均得分' },
  { key: 'avgCharm', label: '平均魅力' },
  { key: 'avgPerformance', label: '平均发挥' },
  { key: 'avgVocal', label: '平均声乐' },
  { key: 'avgDance', label: '平均舞蹈' }
]

const sizeScopes = computed(() => {
  const scopes = new Set<string>()
  for (const size of props.sizes) {
    if (Number.isInteger(size) && size > 0) scopes.add(String(size))
  }
  for (const scope of extraScopes.value) scopes.add(scope)
  for (const scope of Object.keys(props.rules || {})) {
    if (scope !== 'default' && /^[1-9]\d*$/.test(scope)) scopes.add(scope)
  }
  return [...scopes].sort((a, b) => Number(a) - Number(b))
})

function hasScope(scope: string): boolean {
  return Array.isArray(props.rules?.[scope]) && props.rules[scope].length > 0
}

const activeRules = computed<TeamRatingRule[]>(() => {
  if (activeScope.value === 'default') return props.rules?.default || []
  return hasScope(activeScope.value) ? props.rules[activeScope.value] : []
})

const hasFallback = computed(() => activeRules.value.some(rule => !rule.conditions?.length))

const warnings = computed(() => {
  if (activeScope.value !== 'default' && !hasScope(activeScope.value)) return []
  const list = activeRules.value
  const result: string[] = []
  if (!list.length) {
    result.push('当前范围还没有规则，结算时会回落为 B（正常）。')
    return result
  }
  list.forEach((rule, index) => {
    if (rule.conditions.some(condition => condition.metric === 'countRating' && !condition.ratings?.length)) {
      result.push(`规则 ${index + 1} 的「成员评级人数」条件还没有选择评级。`)
    }
  })
  const fallbackIndex = list.findIndex(rule => !rule.conditions?.length)
  if (fallbackIndex >= 0 && fallbackIndex < list.length - 1) {
    result.push(`第 ${fallbackIndex + 1} 条之后的无条件规则不会生效，因为前面已经兜底。`)
  }
  if (list[list.length - 1]?.conditions?.length) {
    result.push('最后一条不是兜底规则；所有条件都不满足时会默认按 B（正常）结算。')
  }
  const seen = new Map<string, number>()
  list.forEach((rule, index) => {
    const key = JSON.stringify(rule)
    if (seen.has(key)) result.push(`规则 ${seen.get(key)} 与规则 ${index + 1} 内容完全相同。`)
    else seen.set(key, index + 1)
  })
  return result
})

const preview = computed(() => evaluateTeamRating(props.rules, sim, sim.memberRatings.length || 1))

watch(activeScope, scope => {
  const size = Number(scope)
  if (!Number.isInteger(size) || size <= 0) return
  const pool: TeamRatingValue[] = ['A', 'B', 'B', 'C', 'A', 'B', 'S', 'C', 'B', 'D']
  if (sim.memberRatings.length < size) {
    for (let index = sim.memberRatings.length; index < size; index++) {
      sim.memberRatings.push(pool[index % pool.length])
    }
  } else if (sim.memberRatings.length > size) {
    sim.memberRatings.splice(size)
  }
})

// 切换到另一套机制时回到通用规则页，避免停留在上一套机制的人数页
watch(() => props.rules, () => {
  activeScope.value = 'default'
  extraScopes.value = []
  addingSize.value = false
  sizeError.value = ''
})

function ensureDefault(): TeamRatingRule[] {
  if (!Array.isArray(props.rules.default)) props.rules.default = []
  return props.rules.default
}

function currentList(): TeamRatingRule[] {
  if (activeScope.value === 'default') return ensureDefault()
  if (!hasScope(activeScope.value)) {
    props.rules[activeScope.value] = cloneRuleList(ensureDefault())
  }
  return props.rules[activeScope.value]
}

function cloneRuleList(list: TeamRatingRule[]): TeamRatingRule[] {
  return list.map(rule => ({
    combine: rule.combine === 'any' ? 'any' : 'all',
    teamRating: rule.teamRating,
    conditions: (rule.conditions || []).map(condition => ({
      metric: condition.metric,
      ratings: [...(condition.ratings || [])],
      op: condition.op,
      value: Number(condition.value) || 0
    }))
  }))
}

function enableScope() {
  if (activeScope.value === 'default') return
  props.rules[activeScope.value] = cloneRuleList(ensureDefault())
}

function removeScope() {
  if (activeScope.value === 'default') return
  const scope = activeScope.value
  delete props.rules[scope]
  extraScopes.value = extraScopes.value.filter(item => item !== scope)
  activeScope.value = 'default'
}

function startAddSize() {
  if (props.disabled) return
  addingSize.value = true
  sizeError.value = ''
  newSize.value = null
  nextTick(() => sizeInput.value?.focus())
}

function cancelAddSize() {
  addingSize.value = false
  sizeError.value = ''
  newSize.value = null
}

function confirmAddSize() {
  if (props.disabled) return
  const size = Number(newSize.value)
  if (!Number.isInteger(size) || size < 1 || size > MAX_TEAM_SIZE) {
    sizeError.value = `请输入 1-${MAX_TEAM_SIZE} 之间的整数`
    return
  }
  const scope = String(size)
  if (!extraScopes.value.includes(scope)) extraScopes.value.push(scope)
  activeScope.value = scope
  if (!hasScope(scope)) props.rules[scope] = cloneRuleList(ensureDefault())
  addingSize.value = false
  sizeError.value = ''
  newSize.value = null
}

function addRule() {
  currentList().push({
    combine: 'all',
    teamRating: 'C',
    conditions: [{ metric: 'countRating', ratings: ['C'], op: '>=', value: 1 }]
  })
}

function appendFallback() {
  const list = currentList()
  if (list.some(rule => !rule.conditions?.length)) return
  list.push({ combine: 'all', teamRating: 'B', conditions: [] })
}

function addCondition(rule: TeamRatingRule) {
  rule.conditions.push({ metric: 'countRating', ratings: ['C'], op: '>=', value: 1 })
}

function removeRule(index: number) {
  currentList().splice(index, 1)
}

function moveRule(index: number, delta: -1 | 1) {
  const list = currentList()
  const target = index + delta
  if (target < 0 || target >= list.length) return
  const [rule] = list.splice(index, 1)
  list.splice(target, 0, rule)
}

function toggleRating(condition: TeamRatingCondition, rating: TeamRatingValue) {
  const index = condition.ratings.indexOf(rating)
  if (index >= 0) condition.ratings.splice(index, 1)
  else condition.ratings.push(rating)
}
</script>

<style lang="scss" scoped>
.tr-editor {
  display: grid;
  gap: 14px;
  min-width: 0;
}

.tr-editor.is-disabled {
  opacity: .82;
}

.tr-editor-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.tr-editor-copy h3 {
  margin: 0;
  font-size: 1rem;
}

.tr-editor-copy p {
  margin: 4px 0 0;
  font-size: .86rem;
  color: var(--ink-muted);
  line-height: 1.55;
}

.tr-scope-block {
  display: grid;
  gap: 6px;
  justify-items: end;
}

.tr-scope-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-muted);
}

.tr-scope-manage {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  min-height: 26px;
}

.tr-scope-manage-label {
  color: var(--ink-faint);
  font-size: .78rem;
}

.tr-scope-size-input {
  width: 68px;
  min-height: 28px;
  padding: 3px 7px;
  border: 1px solid var(--line);
  border-radius: 6px;
  color: var(--ink);
  background: var(--surface);
  font-size: .82rem;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.tr-scope-error {
  color: var(--danger);
  font-size: .78rem;
}

.tr-scope-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 5px 12px;
  border: 0;
  border-radius: 7px;
  color: var(--ink-muted);
  background: transparent;
  font-size: .86rem;
  font-weight: 600;
}

.tr-scope-tabs button:hover {
  color: var(--accent);
  background: var(--surface);
}

.tr-scope-tabs button.active {
  color: var(--accent);
  background: var(--surface);
  box-shadow: 0 1px 4px #15294812;
}

.tr-scope-tabs button.custom:not(.active) {
  color: var(--ink);
}

.tr-scope-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
}

.tr-scope-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px dashed var(--line);
  border-radius: 9px;
  color: var(--ink-muted);
  background: var(--surface-muted);
  font-size: .86rem;
}

.tr-warnings {
  display: grid;
  gap: 5px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, #c98a00 34%, var(--line));
  border-radius: 9px;
  background: color-mix(in srgb, #c98a00 8%, var(--surface));
}

.tr-warnings p {
  margin: 0;
  color: color-mix(in srgb, #a86f00 82%, var(--ink));
  font-size: .84rem;
  line-height: 1.5;
}

.tr-rule-list {
  display: grid;
  gap: 12px;
}

.tr-rule-card {
  display: grid;
  gap: 11px;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--surface);
  box-shadow: 0 1px 0 #15294806;
}

.tr-rule-card.is-fallback {
  border-style: dashed;
  background: color-mix(in srgb, var(--accent-soft) 26%, var(--surface));
}

.tr-rule-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.tr-order {
  display: grid;
  place-items: center;
  flex: 0 0 28px;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  color: var(--accent);
  background: var(--accent-soft);
  font-size: .85rem;
  font-weight: 750;
}

.tr-rule-title {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.tr-rule-title strong {
  font-size: .92rem;
}

.tr-rule-sub {
  color: var(--ink-faint);
  font-size: .8rem;
}

.tr-fallback-tag {
  padding: 1px 7px;
  border-radius: 99px;
  color: var(--accent);
  background: var(--accent-soft);
  font-size: .74rem;
  font-weight: 700;
}

.tr-rule-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.tr-icon-btn {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--ink-muted);
  background: var(--surface);
  font-size: 1rem;
  line-height: 1;
}

.tr-icon-btn:hover:not(:disabled) {
  color: var(--accent);
  border-color: var(--accent);
  background: var(--accent-soft);
}

.tr-icon-btn.danger {
  color: var(--danger);
}

.tr-icon-btn:disabled,
.tr-text-btn:disabled {
  opacity: .38;
  cursor: not-allowed;
}

.tr-text-btn {
  padding: 4px 8px;
  border: 1px solid var(--button-border);
  border-radius: 6px;
  color: var(--accent);
  background: transparent;
  font-size: .82rem;
  font-weight: 650;
}

.tr-text-btn.danger {
  color: var(--danger);
}

.tr-text-btn:hover:enabled {
  border-color: currentColor;
  background: var(--surface-muted);
}

.tr-logic-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--surface-muted);
  color: var(--ink-muted);
  font-size: .82rem;
}

.tr-logic-row select,
.tr-condition select,
.tr-condition input {
  min-height: 34px;
  padding: 5px 8px;
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--ink);
  background: var(--surface);
  font-size: .84rem;
}

.tr-logic-row select:focus,
.tr-condition select:focus,
.tr-condition input:focus {
  outline: 2px solid color-mix(in srgb, var(--accent) 35%, transparent);
  outline-offset: 1px;
}

.tr-condition-list {
  display: grid;
  gap: 6px;
}

.tr-condition {
  padding: 9px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface-muted);
}

.tr-condition-main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
}

.tr-condition-index {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  color: var(--ink-faint);
  background: var(--surface);
  font-size: .74rem;
  font-weight: 700;
}

.tr-metric-select {
  min-width: 135px;
}

.tr-op-select {
  min-width: 118px;
}

.tr-value-input {
  width: 76px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.tr-rating-picker {
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
}

.tr-rating-toggle {
  width: 29px;
  height: 27px;
  border: 0;
  border-radius: 5px;
  color: var(--ink-faint);
  background: transparent;
  font-size: .8rem;
  font-weight: 750;
}

.tr-rating-toggle:hover:not(:disabled) {
  background: var(--surface-muted);
}

.tr-rating-toggle.active {
  color: #fff;
  background: var(--accent);
}

.tr-rating-toggle.active.is-S { background: var(--good); }
.tr-rating-toggle.active.is-A { background: var(--accent); }
.tr-rating-toggle.active.is-B { background: #b97800; }
.tr-rating-toggle.active.is-C { background: var(--ink-faint); }
.tr-rating-toggle.active.is-D { background: var(--danger); }

.tr-condition-desc {
  margin: 6px 0 0 29px;
  color: var(--ink-faint);
  font-size: .78rem;
}

.tr-fallback-hint {
  margin: 0;
  padding: 3px 2px;
  color: var(--ink-muted);
  font-size: .82rem;
  line-height: 1.5;
}

.tr-rule-bottom {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
}

.tr-result-editor {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.tr-result-editor > span {
  color: var(--ink-muted);
  font-size: .82rem;
}

.tr-result-options {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.tr-result-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 32px;
  padding: 4px 9px;
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--ink-muted);
  background: var(--surface);
  font-size: .8rem;
  font-weight: 750;
}

.tr-result-btn small {
  font-size: .68rem;
  font-weight: 500;
  opacity: .8;
}

.tr-result-btn:hover:not(:disabled) {
  border-color: var(--accent);
}

.tr-result-btn.active.is-S { color: var(--good); border-color: color-mix(in srgb, var(--good) 55%, var(--line)); background: color-mix(in srgb, var(--good) 10%, var(--surface)); }
.tr-result-btn.active.is-A { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 55%, var(--line)); background: var(--accent-soft); }
.tr-result-btn.active.is-B { color: #9a6400; border-color: #d7a640; background: color-mix(in srgb, #d7a640 13%, var(--surface)); }
.tr-result-btn.active.is-C { color: var(--ink-muted); border-color: var(--ink-faint); background: var(--surface-muted); }
.tr-result-btn.active.is-D { color: var(--danger); border-color: color-mix(in srgb, var(--danger) 55%, var(--line)); background: color-mix(in srgb, var(--danger) 9%, var(--surface)); }

.tr-rule-summary {
  margin: 0;
  padding: 8px 10px;
  border-radius: 7px;
  color: var(--ink-muted);
  background: var(--surface-muted);
  font-size: .8rem;
  line-height: 1.5;
}

.tr-add-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.tr-add-hint {
  color: var(--ink-faint);
  font-size: .78rem;
}

.tr-preview {
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--surface-muted);
  overflow: hidden;
}

.tr-preview-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
}

.tr-preview-head h4 {
  margin: 0;
  font-size: .92rem;
}

.tr-preview-head p {
  margin: 3px 0 0;
  color: var(--ink-muted);
  font-size: .8rem;
}

.tr-preview-body {
  display: grid;
  gap: 12px;
  padding: 0 14px 14px;
}

.tr-preview-inputs {
  display: grid;
  gap: 10px;
}

.tr-sim-block {
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--surface);
}

.tr-sim-label {
  margin: 0 0 7px;
  color: var(--ink-muted);
  font-size: .8rem;
  font-weight: 650;
}

.tr-member-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  min-height: 28px;
  align-items: center;
}

.tr-member-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px 5px 3px 8px;
  border-radius: 99px;
  color: #fff;
  font-size: .78rem;
  font-weight: 750;
}

.tr-member-chip.is-S { background: var(--good); }
.tr-member-chip.is-A { background: var(--accent); }
.tr-member-chip.is-B { background: #b97800; }
.tr-member-chip.is-C { background: var(--ink-faint); }
.tr-member-chip.is-D { background: var(--danger); }

.tr-member-chip button {
  display: grid;
  place-items: center;
  width: 17px;
  height: 17px;
  border: 0;
  border-radius: 50%;
  color: inherit;
  background: #ffffff2e;
  font-size: .8rem;
  line-height: 1;
}

.tr-empty-note {
  color: var(--ink-faint);
  font-size: .78rem;
}

.tr-add-ratings {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 7px;
}

.tr-add-ratings button {
  min-height: 27px;
  padding: 3px 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  color: var(--ink-muted);
  background: var(--surface);
  font-size: .76rem;
  font-weight: 650;
}

.tr-add-ratings button:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.tr-sim-metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 7px;
}

.tr-sim-metric {
  display: grid;
  gap: 4px;
  color: var(--ink-muted);
  font-size: .76rem;
}

.tr-sim-metric input {
  width: 100%;
  min-height: 32px;
  padding: 5px 8px;
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--ink);
  background: var(--surface);
  font-variant-numeric: tabular-nums;
}

.tr-preview-result {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 11px 12px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--surface);
}

.tr-preview-rating-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 160px;
}

.tr-preview-rating {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  border-radius: 11px;
  color: #fff;
  font-size: 1.2rem;
  font-weight: 800;
}

.tr-preview-rating.is-S { background: var(--good); }
.tr-preview-rating.is-A { background: var(--accent); }
.tr-preview-rating.is-B { background: #b97800; }
.tr-preview-rating.is-C { background: var(--ink-faint); }
.tr-preview-rating.is-D { background: var(--danger); }

.tr-preview-rating-wrap strong {
  display: block;
  font-size: .92rem;
}

.tr-preview-rating-wrap p {
  margin: 2px 0 0;
  color: var(--ink-muted);
  font-size: .78rem;
}

.tr-preview-reason {
  flex: 1;
  min-width: 200px;
}

.tr-preview-reason p {
  margin: 0;
  color: var(--ink-muted);
  font-size: .79rem;
  line-height: 1.5;
}

.tr-preview-reason .tr-preview-hit {
  color: var(--ink);
  font-weight: 700;
}

.tr-preview-conditions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 5px !important;
}

.tr-preview-conditions span {
  padding: 2px 7px;
  border-radius: 99px;
  color: var(--ink-faint);
  background: var(--surface-muted);
  font-size: .73rem;
}

.tr-preview-conditions span.matched {
  color: var(--good);
  background: color-mix(in srgb, var(--good) 11%, var(--surface));
}

@media (max-width: 640px) {
  .tr-editor-head,
  .tr-rule-bottom {
    align-items: stretch;
  }

  .tr-rule-head {
    align-items: flex-start;
  }

  .tr-rule-actions {
    margin-left: auto;
  }

  .tr-result-editor {
    align-items: flex-start;
    flex-direction: column;
  }

  .tr-result-btn small {
    display: none;
  }
}
</style>
