<template>
  <t-card title="赛季前 · 初始属性领取" :bordered="false" class="initial-attributes-editor">
    <p v-if="settings" class="summary">
      <t-tag :theme="settings.reopened ? 'warning' : isOpen ? 'success' : 'default'" variant="light">
        {{ settings.reopened ? '补抽开放中' : isOpen ? '领取开放中' : settings.editable ? '领取未开放' : '领取已结束' }}
      </t-tag>
      <span>已锁定 {{ settings.claimed }} / {{ settings.total }} 人</span>
      <span v-if="settings.drawing">重抽中 {{ settings.drawing }} 人</span>
      <span v-if="settings.redraw">可补抽 {{ settings.redraw }} 人</span>
    </p>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <p v-if="loading && !draft" role="status">正在加载领取规则…</p>

    <div v-if="draft && settings?.reopened" class="reopen-banner">
      <div>
        <strong>补抽开放中</strong>
        <p>赛前被系统自动锁定的选手现在可以重新抽取；已手动抽取的选手不受影响。结束补抽时，未抽取的选手会自动锁定。</p>
      </div>
      <t-button theme="danger" variant="outline" :loading="closing" @click="handleClose">结束补抽并锁定</t-button>
    </div>

    <form v-if="draft && settings?.editable" class="rules" @submit.prevent="save">
      <label class="open-window">
        <input v-model="draft.enabled" type="checkbox" :disabled="saving" />
        开放选手抽取
      </label>
      <p class="hint">开赛前，选手须用完重抽次数才能锁定属性。离开一公预先准备时，系统会为尚未完成的选手重抽声乐、舞蹈、魅力的个位各一次，并锁定结果。</p>
      <fieldset :disabled="saving">
        <legend>起始值</legend>
        <label><input v-model="draft.mode" type="radio" value="random" /> 按范围抽取</label>
        <label><input v-model="draft.mode" type="radio" value="fixed" /> 使用固定值</label>
      </fieldset>
      <label class="reroll-rule">
        必用重抽次数
        <input v-model.number="draft.rerolls" type="number" min="0" step="1" required :disabled="saving" />
      </label>
      <p class="hint">选手可反复重抽同一位。每次会换成一个不同的数字。新设置从下一次起始值抽取起生效。</p>
      <div class="rule-grid">
        <fieldset v-for="field in initialAttributeFields" :key="field.key" :disabled="saving">
          <legend>{{ field.label }}</legend>
          <label>
            {{ draft.mode === 'fixed' ? '数值' : '下限' }}
            <input v-model.number="draft.ranges[field.key].min" type="number" min="0" max="99" step="1" required />
          </label>
          <label v-if="draft.mode === 'random'">
            上限
            <input v-model.number="draft.ranges[field.key].max" type="number" min="0" max="99" step="1" required />
          </label>
        </fieldset>
      </div>
      <div class="actions">
        <t-button theme="primary" type="submit" :loading="saving" :disabled="loading || !dirty">保存规则</t-button>
        <t-button v-if="dirty && !saving" variant="text" @click="load(true)">重新加载已保存规则</t-button>
      </div>
    </form>
    <t-button v-else-if="error" variant="outline" :loading="loading" @click="load(true)">重试</t-button>
    <div v-else-if="settings" class="closed-state">
      <p>赛程已离开一公预先准备。开赛时由系统自动锁定的选手，可以在这里重新开放补抽。</p>
      <t-button theme="primary" :loading="reopening" @click="handleReopen">
        重新开放补抽{{ settings.redraw ? '（' + settings.redraw + ' 人）' : '' }}
      </t-button>
    </div>
  </t-card>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import { useSfRefresh } from '../../composables/useSfRefresh'
import {
  closeInitialAttributes, getInitialAttributeSettings, reopenInitialAttributes, saveInitialAttributeSettings
} from '../../services/api'
import { initialAttributeFields, type InitialAttributeConfig, type InitialAttributeSettings } from '../../types/initialAttributes'

const settings = ref<InitialAttributeSettings | null>(null)
const draft = ref<InitialAttributeConfig | null>(null)
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const isOpen = computed(() => settings.value?.editable && settings.value.config.enabled)
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(settings.value?.config ?? null))
const reopening = ref(false)
const closing = ref(false)

async function load(resetDraft = false) {
  if (loading.value || saving.value) return
  loading.value = true
  error.value = ''
  try {
    const data = await getInitialAttributeSettings()
    const keepDraft = !resetDraft && dirty.value && data.editable
    settings.value = data
    if (!keepDraft) draft.value = JSON.parse(JSON.stringify(data.config))
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载领取规则失败'
  } finally {
    loading.value = false
  }
}

async function save() {
  if (!draft.value || saving.value || loading.value) return
  const config = draft.value
  const ranges = Object.fromEntries(initialAttributeFields.map(({ key }) => {
    const { min, max } = config.ranges[key]
    return [key, { min, max: config.mode === 'fixed' ? min : max }]
  })) as InitialAttributeConfig['ranges']
  if (Object.values(ranges).some(({ min, max }) => min > max)) {
    error.value = '各项属性的下限须小于或等于上限'
    return
  }

  saving.value = true
  error.value = ''
  try {
    settings.value = await saveInitialAttributeSettings({ ...config, ranges })
    draft.value = JSON.parse(JSON.stringify(settings.value.config))
    MessagePlugin.success('初始属性规则已保存')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存领取规则失败'
  } finally {
    saving.value = false
  }
}

function handleReopen() {
  const count = settings.value?.redraw ?? 0
  const dialog = DialogPlugin.confirm({
    header: '重新开放初始属性补抽',
    body: `将为赛前被系统自动锁定的 ${count} 位选手重新开放抽取，已手动抽取的选手不受影响。补抽会更新这些选手的属性，可能影响已经进行的训练或结算，确认继续？`,
    theme: 'warning',
    confirmBtn: '重新开放',
    onConfirm: async () => {
      dialog.hide()
      if (reopening.value) return
      reopening.value = true
      error.value = ''
      try {
        settings.value = await reopenInitialAttributes()
        draft.value = JSON.parse(JSON.stringify(settings.value.config))
        MessagePlugin.success('已重新开放初始属性补抽')
      } catch (e) {
        error.value = e instanceof Error ? e.message : '重新开放补抽失败'
      } finally {
        reopening.value = false
      }
    }
  })
}

function handleClose() {
  const dialog = DialogPlugin.confirm({
    header: '结束初始属性补抽',
    body: '结束后会立即锁定初始属性；仍未补抽的选手将由系统自动锁定。确认结束补抽？',
    theme: 'danger',
    confirmBtn: '结束并锁定',
    onConfirm: async () => {
      dialog.hide()
      if (closing.value) return
      closing.value = true
      error.value = ''
      try {
        settings.value = await closeInitialAttributes()
        draft.value = null
        MessagePlugin.success('已结束补抽并锁定属性')
      } catch (e) {
        error.value = e instanceof Error ? e.message : '结束补抽失败'
      } finally {
        closing.value = false
      }
    }
  })
}

onMounted(() => load())
useSfRefresh(() => load(), /\/season\/|\/admin\/progress\/|\/performance\/|\/admin\/concurrent\/publish|\/users(?:\/|$)/)
defineExpose({ refresh: load })
</script>

<style scoped>
.initial-attributes-editor { margin-bottom: 16px; }
.summary, .actions, .rules fieldset { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.summary { margin: 0 0 16px; }
.rules { display: grid; gap: 12px; }
.reopen-banner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 16px; padding: 12px; border: 1px solid #ffe7ba; border-radius: 8px; background: #fff7e6; }
.reopen-banner strong { color: #ad6800; }
.reopen-banner p { margin: 4px 0 0; color: var(--text-secondary); }
.closed-state { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
.closed-state p { margin: 0; color: var(--text-secondary); }
.rules fieldset { min-width: 0; margin: 0; padding: 8px 10px 10px; border: 1px solid var(--card-border); border-radius: 8px; }
.rules label { display: inline-flex; gap: 6px; align-items: center; }
.rule-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(195px, 1fr)); gap: 10px; }
.rule-grid input, .reroll-rule input { width: 72px; padding: 5px 6px; border: 1px solid var(--card-border); border-radius: 5px; background: var(--card-bg); color: inherit; }
.hint { margin: 0; color: var(--text-secondary); }
.error { color: var(--td-error-color); }
</style>
