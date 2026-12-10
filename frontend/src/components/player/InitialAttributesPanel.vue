<template>
  <section v-if="showClaim || activeDraw || result || error || rollingDigits.length" class="initial-attributes-panel"
    aria-labelledby="initial-attributes-title">
    <div>
      <h2 id="initial-attributes-title">赛季前 · 初始属性</h2>
      <p v-if="result" role="status">
        {{ result.automatic ? '开赛时，系统已将三项属性的个位各重抽一次并锁定结果。' : '初始属性已锁定。' }}
      </p>
      <template v-else-if="activeDraw">
        <p role="status">已重抽 {{ activeDraw.used }} / {{ activeDraw.required }} 次，还须重抽 {{ activeDraw.required - activeDraw.used }} 次。</p>
        <p>点击要重抽的一位数字，可以多次选择同一位。用完次数后自动锁定。</p>
      </template>
      <p v-else-if="showClaim">
        <template v-if="status?.redraw">
          管理员已重新开放补抽，你可以重新抽取初始属性，抽取结果会覆盖当前属性。
        </template>
        <template v-else>
          {{ isRandom ? '按下列范围抽取起始值。' : '抽取下列起始值。' }}
        </template>
        <template v-if="status?.rerolls">抽取后须用完 {{ status.rerolls }} 次重抽。</template>
      </p>
    </div>
    <dl v-if="showClaim || values || rollingDigits.length" class="attribute-grid">
      <div v-for="(field, index) in initialAttributeFields" :key="field.key" class="attribute">
        <dt>{{ field.label }}</dt>
        <dd v-if="rollingDigits.length || (values && values[field.key] <= 99)" class="digits">
          <component
            :is="activeDraw || rollingDigits.length ? 'button' : 'span'"
            v-for="(place, offset) in digitPlaces"
            :key="place"
            class="digit"
            :type="activeDraw || rollingDigits.length ? 'button' : undefined"
            :role="activeDraw || rollingDigits.length ? undefined : 'img'"
            :aria-disabled="activeDraw || rollingDigits.length ? busy || !activeDraw : undefined"
            :aria-label="digitLabel(field.label, field.key, offset)"
            @click="reroll(index * 2 + offset)"
          >
            <VoteRevealDigits
              :key="reelKey"
              :digits="1"
              :votes="digitValue(field.key, offset)"
              :reveal="rollingDigits.includes(index * 2 + offset) && !revealStarts ? hiddenDigit : revealedDigit"
              :reveal-starts="rollingDigits.includes(index * 2 + offset) ? revealStarts : undefined"
              aria-hidden="true"
              @digit-settled="finishRolling(index * 2 + offset)"
            />
          </component>
        </dd>
        <dd v-else>{{ values?.[field.key] ?? displayRange(field.key) }}</dd>
      </div>
    </dl>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div v-if="showClaim || error">
      <t-button v-if="showClaim" theme="primary" :loading="requesting || rollingDigits.length > 0"
        :disabled="busy" @click="claim">
        {{ status?.redraw ? '重新抽取初始属性' : '抽取初始属性' }}
      </t-button>
      <t-button v-else-if="error" variant="outline" :loading="loading" @click="load()">重新加载</t-button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import VoteRevealDigits from '../common/VoteRevealDigits.vue'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { claimInitialAttributes, getInitialAttributeStatus, rerollInitialAttribute } from '../../services/api'
import { useAuthStore } from '../../stores/authStore'
import {
  initialAttributeFields, type AttributeRanges, type InitialAttributeResult, type InitialAttributeStatus
} from '../../types/initialAttributes'

const props = defineProps<{ showResult: boolean }>()
const authStore = useAuthStore()
const status = ref<InitialAttributeStatus | null>(null)
const loading = ref(false)
const requesting = ref(false)
const showLocalResult = ref(false)
const error = ref('')
const rollingDigits = ref<number[]>([])
const revealStarts = ref<{ units: number }>()
const reelKey = ref(0)
const digitPlaces = ['十位', '个位']
const hiddenDigit = { units: false }
const revealedDigit = { units: true }
let reloadPending = false

const showClaim = computed(() => status.value?.open && !status.value.claim && !status.value.draw)
const activeDraw = computed(() => status.value?.open ? status.value.draw : null)
const result = computed(() => props.showResult || showLocalResult.value ? status.value?.claim : null)
const values = computed(() => activeDraw.value?.attributes ?? result.value?.attributes)
const isRandom = computed(() => status.value?.mode === 'random')
const busy = computed(() => requesting.value || loading.value || rollingDigits.value.length > 0)

function displayRange(key: keyof AttributeRanges) {
  const range = status.value?.ranges[key]
  if (!range) return ''
  return range.min === range.max ? range.min : `${range.min}–${range.max}`
}

function digitValue(key: keyof AttributeRanges, offset: number) {
  const value = values.value?.[key] ?? 0
  return offset === 0 ? Math.floor(value / 10) : value % 10
}

function digitLabel(label: string, key: keyof AttributeRanges, offset: number) {
  const digit = values.value ? digitValue(key, offset) : '抽取中'
  const action = activeDraw.value ? '重抽' : ''
  return `${action}${label}${digitPlaces[offset]} ${digit}`
}

function finishRolling(index: number) {
  rollingDigits.value = rollingDigits.value.filter(digit => digit !== index)
}

function syncAttributes(data: InitialAttributeResult) {
  const player = authStore.currentUser
  const attributes = data.attributes
  if (player && data.claim && attributes && initialAttributeFields.some(({ key }) => player.attributes[key] !== attributes[key])) {
    authStore.updateUser({ ...player, attributes })
  }
}

async function load() {
  if (requesting.value) {
    reloadPending = true
    return
  }
  if (loading.value) return
  const playerId = authStore.currentUser?.id
  loading.value = true
  error.value = ''
  try {
    const data = await getInitialAttributeStatus()
    if (authStore.currentUser?.id !== playerId) return
    status.value = data
    syncAttributes(data)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载初始属性失败'
  } finally {
    loading.value = false
  }
}

async function roll(digits: number[], request: () => Promise<InitialAttributeResult>) {
  const current = status.value
  const playerId = authStore.currentUser?.id
  if (!current || !playerId || busy.value) return

  requesting.value = true
  error.value = ''
  revealStarts.value = undefined
  rollingDigits.value = digits
  let failure = ''
  try {
    const data = await request()
    if (authStore.currentUser?.id !== playerId) return
    showLocalResult.value = true
    status.value = { ...current, ...data }
    syncAttributes(data)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      rollingDigits.value = []
      reelKey.value++
    } else {
      revealStarts.value = { units: Date.now() }
    }
  } catch (e) {
    rollingDigits.value = []
    reelKey.value++
    failure = e instanceof Error ? e.message : '抽取初始属性失败'
    reloadPending = true
  } finally {
    requesting.value = false
    if (reloadPending) {
      reloadPending = false
      await load()
    }
    if (failure) error.value = failure
  }
}

function claim() {
  const version = status.value?.version
  if (!version || !showClaim.value) return
  const digits = initialAttributeFields.flatMap((_, index) => [index * 2, index * 2 + 1])
  return roll(digits, () => claimInitialAttributes(version))
}

function reroll(digit: number) {
  const draw = activeDraw.value
  if (!draw) return
  return roll([digit], () => rerollInitialAttribute(draw.id, digit, draw.used))
}

onMounted(load)
useSfRefresh(load, /\/season\/(?!initial-attributes\/(?:claim|reroll))|\/admin\/progress\/|\/performance\/|\/admin\/concurrent\/publish/)
</script>

<style scoped>
.initial-attributes-panel {
  display: grid;
  gap: 12px;
  margin-bottom: 16px;
  padding: clamp(14px, 3vw, 22px);
  border: 1px solid var(--card-border);
  border-left: 4px solid var(--td-brand-color);
  border-radius: 12px;
  background: var(--card-bg);
}
h2 { margin: 0 0 4px; font-size: 19px; }
p { margin: 0; color: var(--text-secondary); }
.attribute-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; max-width: 380px; margin: 0; }
.attribute { min-width: 0; padding: 6px 2px; text-align: center; border: 1px solid var(--card-border); border-radius: 8px; }
dt { color: var(--text-secondary); font-size: 13px; }
dd { margin: 4px 0 0; font-size: 19px; font-weight: 650; font-variant-numeric: tabular-nums; }
.digits { display: flex; justify-content: center; }
.digit { display: inline-flex; min-width: 0; padding: 2px; border: 0; border-radius: 8px; background: transparent; }
button.digit[aria-disabled="false"] { cursor: pointer; }
button.digit[aria-disabled="false"]:hover, button.digit:focus-visible { outline: 2px solid var(--td-brand-color); outline-offset: -2px; }
.digit :deep(.vote-reveal-digits) { min-width: 0; padding: 0; }
.digit :deep(.digit-slot) { --digit-height: 44px; width: clamp(24px, 8vw, 40px); border-radius: 7px; }
.digit :deep(.digit-num) { font-size: 27px; }
.error { color: var(--td-error-color); }
</style>
