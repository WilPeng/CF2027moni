<template>
  <section v-if="showOpeningScore || error" class="initial-attributes-panel"
    aria-labelledby="initial-attributes-title">
    <div>
      <h2 id="initial-attributes-title">赛季前 · 初始属性</h2>
      <p v-if="result" role="status">
        {{ result.assignedByAdmin ? '管理员已代抽并锁定你的初始属性。' : result.automatic ? '开赛时，系统已将三项属性的个位各重抽一次并锁定结果。' : '初始属性已锁定。' }}
      </p>
      <template v-else-if="activeDraw">
        <p role="status"><strong>还须重抽 {{ activeDraw.required - activeDraw.used }} 次</strong>（已用 {{ activeDraw.used }} / {{ activeDraw.required }} 次）。用完后自动锁定。</p>
        <p>点数字下方的「重抽」按钮，可以重复重抽同一位。</p>
      </template>
      <p v-else-if="showClaim">
        <template v-if="status?.redraw">
          管理员已重新开放补抽，你可以重新抽取初始属性，抽取结果会覆盖当前属性。
        </template>
        <template v-else>
          {{ isRandom ? '先随机抽出下列三项属性的六位起始数字。' : '抽取下列起始值。' }}
        </template>
        <template v-if="status?.rerolls">须用完 {{ status.rerolls }} 次重抽才会锁定结果。</template>
      </p>
    </div>
    <dl v-if="showOpeningScore" class="attribute-grid">
      <template v-for="(field, index) in initialAttributeFields" :key="field.key">
        <div v-if="showClaim || values || rollingDigits.length" class="attribute">
          <dt>{{ field.label }}</dt>
          <dd v-if="rollingDigits.length || (values && values[field.key] <= 99)" class="digits">
            <div v-for="(place, offset) in digitPlaces" :key="place" class="digit-column">
              <div class="digit" role="img" :aria-label="digitLabel(field.label, field.key, offset, index * 2 + offset)">
                <VoteRevealDigits
                  :key="reelKey"
                  :digits="1"
                  :votes="digitValue(field.key, offset)"
                  :reveal="rollingDigits.includes(index * 2 + offset) && !revealStarts ? hiddenDigit : revealedDigit"
                  :reveal-starts="rollingDigits.includes(index * 2 + offset) ? revealStarts : undefined"
                  aria-hidden="true"
                  @digit-settled="finishRolling(index * 2 + offset)"
                />
              </div>
              <button
                v-if="activeDraw"
                type="button"
                class="digit-reroll"
                :aria-label="`重抽${field.label}${place}`"
                :disabled="busy"
                @click="reroll(index * 2 + offset)"
              >
                重抽
              </button>
            </div>
          </dd>
          <dd v-else>{{ values?.[field.key] ?? displayRange(field.key) }}</dd>
        </div>
      </template>
      <div class="attribute opening-score">
        <dt>初舞台得分</dt>
        <dd v-if="scoreRolling || openingScore != null" class="digit" role="img"
          :aria-label="scoreRolling ? '初舞台得分抽取中' : `初舞台得分 ${openingScore}`">
          <VoteRevealDigits :key="reelKey" :votes="openingScore ?? 0"
            :reveal="scoreRolling && !revealStarts ? undefined : openingRevealed"
            :reveal-starts="openingRevealStarts" aria-hidden="true"
            @digit-settled="finishScoreRolling" />
        </dd>
        <dd v-else>100–300</dd>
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
const scoreRolling = ref(false)
const revealStarts = ref<{ units: number }>()
const reelKey = ref(0)
const digitPlaces = ['十位', '个位']
const hiddenDigit = { units: false }
const revealedDigit = { units: true }
const openingRevealed = { hundreds: true, tens: true, units: true }
let reloadPending = false

const showClaim = computed(() => status.value?.open && !status.value.claim && !status.value.draw)
const activeDraw = computed(() => status.value?.open ? status.value.draw : null)
const result = computed(() => !activeDraw.value && (props.showResult || showLocalResult.value) ? status.value?.claim : null)
const values = computed(() => activeDraw.value?.attributes ?? result.value?.attributes)
const openingScore = computed(() => status.value?.openingStageScore ?? null)
const showOpeningScore = computed(() => Boolean(showClaim.value || activeDraw.value || result.value ||
  rollingDigits.value.length || scoreRolling.value || (props.showResult && openingScore.value != null)))
const openingRevealStarts = computed(() => {
  const start = revealStarts.value?.units
  return scoreRolling.value && start !== undefined ? { hundreds: start, tens: start, units: start } : undefined
})
const isRandom = computed(() => status.value?.mode === 'random')
const busy = computed(() => requesting.value || loading.value || rollingDigits.value.length > 0 || scoreRolling.value)

function displayRange(key: keyof AttributeRanges) {
  const range = status.value?.ranges[key]
  if (!range) return ''
  return range.min === range.max ? range.min : `${range.min}–${range.max}`
}

function digitValue(key: keyof AttributeRanges, offset: number) {
  const value = values.value?.[key] ?? 0
  return offset === 0 ? Math.floor(value / 10) : value % 10
}

function digitLabel(label: string, key: keyof AttributeRanges, offset: number, index: number) {
  const digit = rollingDigits.value.includes(index) ? '抽取中' : digitValue(key, offset)
  return `${label}${digitPlaces[offset]} ${digit}`
}

function finishRolling(index: number) {
  rollingDigits.value = rollingDigits.value.filter(digit => digit !== index)
}

function finishScoreRolling(digit: string) {
  if (digit === 'units') scoreRolling.value = false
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

async function roll(digits: number[], request: () => Promise<InitialAttributeResult>, drawScore = false) {
  const current = status.value
  const playerId = authStore.currentUser?.id
  if (!current || !playerId || busy.value) return

  requesting.value = true
  error.value = ''
  revealStarts.value = undefined
  rollingDigits.value = digits
  scoreRolling.value = drawScore
  let failure = ''
  try {
    const data = await request()
    if (authStore.currentUser?.id !== playerId) return
    showLocalResult.value = true
    status.value = { ...current, ...data }
    if (data.openingStageScore == null && scoreRolling.value) scoreRolling.value = false
    syncAttributes(data)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      rollingDigits.value = []
      scoreRolling.value = false
      reelKey.value++
    } else {
      revealStarts.value = { units: Date.now() }
    }
  } catch (e) {
    rollingDigits.value = []
    scoreRolling.value = false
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
  return roll(digits, () => claimInitialAttributes(version), openingScore.value == null)
}

function reroll(digit: number) {
  const draw = activeDraw.value
  if (!draw) return
  return roll([digit], () => rerollInitialAttribute(draw.id, digit, draw.used))
}

onMounted(load)
useSfRefresh(load, /\/season\/(?!initial-attributes\/(?:claim|reroll))|\/opening-stage$|\/admin\/progress\/|\/performance\/|\/admin\/concurrent\/publish/)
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
.attribute-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 112px), 1fr)); gap: 6px; max-width: 548px; margin: 0; }
.attribute { min-width: 0; padding: 6px 2px; text-align: center; border: 1px solid var(--card-border); border-radius: 8px; }
.opening-score { border-color: var(--td-brand-color); }
.opening-score :deep(.digit-slot) { width: clamp(24px, 6vw, 33px); }
.opening-score :deep(.digit-num) { font-size: 24px; }
dt { color: var(--text-secondary); font-size: 13px; }
dd { margin: 4px 0 0; font-size: 19px; font-weight: 650; font-variant-numeric: tabular-nums; }
.digits { display: flex; justify-content: center; gap: 4px; }
.digit-column { display: grid; min-width: 0; justify-items: center; gap: 4px; }
.digit { display: inline-flex; }
.digit-reroll {
  width: 100%;
  min-height: 36px;
  padding: 2px 3px;
  border: 1px solid var(--td-brand-color);
  border-radius: 6px;
  background: var(--td-brand-color-light);
  color: var(--td-brand-color);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}
.digit-reroll:enabled:hover { background: var(--td-brand-color); color: var(--td-text-color-anti); }
.digit-reroll:focus-visible { outline: 2px solid var(--td-brand-color); outline-offset: 2px; }
.digit-reroll:disabled { opacity: 0.55; cursor: default; }
.digit :deep(.vote-reveal-digits) { min-width: 0; padding: 0; }
.digit :deep(.digit-slot) { --digit-height: 44px; width: clamp(24px, 8vw, 40px); border-radius: 7px; }
.digit :deep(.digit-num) { font-size: 27px; }
.error { color: var(--td-error-color); }
</style>
