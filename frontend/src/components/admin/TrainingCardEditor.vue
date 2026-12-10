<template>
  <t-dialog
    v-model:visible="visible"
    :header="card ? '编辑卡牌' : '新增卡牌'"
    :confirm-btn="{ content: '保存卡牌', loading: saving }"
    :close-on-overlay-click="false"
    width="850px"
    :dialog-style="{ maxWidth: '94vw' }"
    @confirm="submit"
  >
    <div class="editor-grid">
      <t-form layout="vertical" class="editor-form" @submit="submit">
        <div class="basic-fields">
          <t-form-item label="卡牌名称">
            <t-input v-model="form.name" placeholder="如：专精特训" />
          </t-form-item>
          <t-form-item label="卡牌分类">
            <t-select v-model="form.type" :options="cardTypeOptions" />
          </t-form-item>
          <t-form-item label="抽卡权重">
            <t-input-number v-model="form.weight" :min="1" :max="100" />
          </t-form-item>
          <t-form-item label="启用卡牌">
            <t-switch v-model="form.enabled" />
          </t-form-item>
        </div>
        <t-form-item label="卡牌说明">
          <t-textarea v-model="form.description" :rows="2" placeholder="选填，向选手说明卡牌" />
        </t-form-item>

        <section class="effect-panel">
          <h3>自动效果</h3>
          <div v-for="option in activeEffects" :key="option.value" class="effect-line">
            <span>{{ option.label }}</span>
            <t-input-number
              v-model="form.effect[option.value]"
              :aria-label="option.label"
              :min="minValue(option.kind)"
              :step="option.kind === 'factor' ? 0.1 : 1"
              size="small"
            />
            <t-button size="small" variant="text" :aria-label="`移除${option.label}`" @click="delete form.effect[option.value]">
              移除
            </t-button>
          </div>
          <t-select
            v-if="availableEffects.length"
            :value="''"
            :options="availableEffects"
            placeholder="＋ 添加自动效果"
            aria-label="添加自动效果"
            @change="addEffect"
          />
        </section>

        <section class="effect-panel choice-panel">
          <div class="panel-heading">
            <h3>选手抉择</h3>
            <t-button v-if="!choice" variant="outline" size="small" @click="setChoiceMode('add')">添加抉择</t-button>
            <t-button v-else variant="text" size="small" @click="choice = null">移除</t-button>
          </div>
          <template v-if="choice">
            <div class="basic-fields">
              <t-form-item label="抉择效果">
                <t-select :value="choice.mode" :options="choiceModes" @change="setChoiceMode" />
              </t-form-item>
              <t-form-item :label="choice.mode === 'focus' ? '其他两项各转出点数' : choice.mode === 'multiply' ? '倍率' : '增减点数'">
                <t-input-number
                  v-model="choice.value"
                  :min="choice.mode === 'multiply' ? 0.01 : choice.mode === 'focus' ? 1 : undefined"
                  :step="choice.mode === 'multiply' ? 0.1 : 1"
                />
              </t-form-item>
            </div>
            <t-form-item label="候选属性（至少两项）">
              <t-checkbox-group v-model="choice.attributes" :options="attributeOptions" />
            </t-form-item>
            <p class="editor-hint">选手确认属性后，这张卡的全部效果一起结算。</p>
          </template>
        </section>
      </t-form>

      <aside class="card-preview">
        <div class="preview-heading">
          <h3>卡牌预览</h3>
          <t-tag variant="light" size="small">{{ cardTypeOptions.find(option => option.value === form.type)?.label }}</t-tag>
        </div>
        <strong>{{ form.name.trim() || '未命名卡牌' }}</strong>
        <p v-if="form.description">{{ form.description }}</p>
        <ul v-if="preview.length">
          <li v-for="line in preview" :key="line">{{ line }}</li>
        </ul>
        <p v-else>尚未添加效果</p>
      </aside>
    </div>
  </t-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import type { TrainingAttributeChoice, TrainingCard } from '../../types/training'
import { attributeOptions, cardTypeOptions, describeTrainingEffect, effectOptions, readAttributeChoice } from '../../utils/trainingEffects'

type CardInput = Omit<TrainingCard, 'id' | 'icon'>

const props = defineProps<{ card: TrainingCard | null; saving: boolean }>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{ save: [card: CardInput] }>()

const form = ref<CardInput>({ name: '', type: 'mixed', description: '', effect: {}, weight: 10, enabled: true })
const choice = ref<TrainingAttributeChoice | null>(null)
const choiceModes = [
  { value: 'add', label: '自选加减' },
  { value: 'multiply', label: '自选倍率' },
  { value: 'focus', label: '属性转移' }
]

watch(visible, open => {
  if (!open) return
  const card = props.card
  const effect = { ...card?.effect }
  const savedChoice = readAttributeChoice(effect)
  choice.value = savedChoice && { ...savedChoice, attributes: [...savedChoice.attributes] }
  delete effect.attributeChoice
  delete effect.selfSelect
  for (const option of effectOptions) {
    if (!effect[option.value]) delete effect[option.value]
  }
  form.value = {
    name: card?.name || '', type: card?.type || 'mixed', description: card?.description || '',
    effect, weight: card?.weight ?? 10, enabled: card?.enabled !== false
  }
})

const activeEffects = computed(() => effectOptions.filter(option => option.value in form.value.effect))
const availableEffects = computed(() => effectOptions.filter(option => !(option.value in form.value.effect)))
const preview = computed(() => describeTrainingEffect({ ...form.value.effect, attributeChoice: choice.value ?? undefined }))

function minValue(kind: string) {
  if (kind === 'factor') return 0.01
  if (kind === 'round') return 1
  if (kind === 'swap') return 1
  if (kind === 'balance') return -10
  return undefined
}

function addEffect(key: unknown) {
  const option = effectOptions.find(item => item.value === key)
  if (option) form.value.effect[option.value] = option.initial
}

function setChoiceMode(mode: unknown) {
  if (mode !== 'add' && mode !== 'multiply' && mode !== 'focus') return
  choice.value = {
    mode,
    value: mode === 'multiply' ? 1.5 : mode === 'focus' ? 2 : 5,
    attributes: choice.value?.attributes ?? attributeOptions.map(option => option.value)
  }
}

function submit() {
  if (props.saving) return
  const name = form.value.name.trim()
  if (!name) return MessagePlugin.warning('请输入卡牌名称')
  if (!Number.isInteger(form.value.weight) || form.value.weight < 1 || form.value.weight > 100) {
    return MessagePlugin.warning('抽卡权重须为 1–100 的整数')
  }
  if (form.value.type === 'self_select' && !choice.value) return MessagePlugin.warning('请添加选手抉择')
  const effect = { ...form.value.effect }
  for (const option of activeEffects.value) {
    const value = effect[option.value]
    if (typeof value !== 'number' || !Number.isFinite(value) || !value ||
        (option.kind === 'factor' && value <= 0) ||
        (option.kind === 'round' && (!Number.isInteger(value) || value <= 0)) ||
        (option.kind === 'balance' && Math.abs(value) > 10)) {
      return MessagePlugin.warning(`请填写有效的「${option.label}」数值，或移除该效果`)
    }
  }
  if (choice.value) {
    const { mode, value, attributes } = choice.value
    if (attributes.length < 2) return MessagePlugin.warning('请选择至少两项候选属性')
    if (!Number.isFinite(value) || !value || (mode === 'multiply' && (value <= 0 || value === 1)) ||
        (mode === 'focus' && (!Number.isInteger(value) || value <= 0))) {
      return MessagePlugin.warning('请填写有效的抉择数值')
    }
    effect.attributeChoice = { mode, value, attributes: [...attributes] }
  }
  emit('save', { ...form.value, name, effect })
}
</script>

<style scoped lang="scss">
.editor-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(190px, 240px);
  gap: 20px;
  align-items: start;
}

.basic-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 12px; }
.editor-form :deep(.t-form__item) { margin-bottom: 12px; }
.editor-form :deep(.t-input-number) { width: 100%; }
.effect-panel, .card-preview {
  border: 1px solid var(--td-component-stroke);
  border-radius: 12px;
  padding: 14px;
}
.effect-panel { margin-top: 12px; }
h3 { margin: 0 0 10px; font-size: 15px; }
.effect-line { display: grid; grid-template-columns: minmax(0, 1fr) 112px auto; align-items: center; gap: 6px; margin-bottom: 8px; }
.panel-heading, .preview-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
.panel-heading h3, .preview-heading h3 { margin: 0; }
.choice-panel { background: var(--td-brand-color-light); }
.editor-hint, .card-preview p { margin: 6px 0 0; color: var(--td-text-color-secondary); font-size: 13px; overflow-wrap: anywhere; }
.card-preview { background: var(--td-bg-color-container-hover); }
.card-preview strong { font-size: 19px; overflow-wrap: anywhere; }
.card-preview ul { margin: 10px 0 0; padding-left: 18px; font-size: 13px; line-height: 1.6; }
.card-preview li + li { margin-top: 4px; }
@media (max-width: 640px) {
  .editor-grid { grid-template-columns: minmax(0, 1fr); gap: 12px; }
}
</style>
