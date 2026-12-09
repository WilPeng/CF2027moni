<template>
  <section class="round-panel player-rating-rules" aria-label="本轮评分机制" :aria-busy="loading">
    <header class="round-panel-head">
      <div>
        <h2>本轮评分机制</h2>
        <p v-if="mechanism">团秀团队评级 · {{ mechanism.name }}</p>
      </div>
      <t-tag v-if="mechanism?.locked" theme="success" variant="light">已锁定</t-tag>
    </header>

    <template v-if="mechanism">
      <div class="rule-filter">
        <label>
          适用队伍
          <select v-model="scope">
            <option value="default">通用规则</option>
            <option v-for="size in sizes" :key="size" :value="size">{{ size }} 人队</option>
          </select>
        </label>
        <p>从上往下判断，首条满足的规则生效。没有命中时评为 B。</p>
      </div>
      <ol class="rule-list">
        <li v-for="(rule, index) in rules" :key="index">
          <div class="rule-copy">
            <span v-if="!rule.conditions.length">兜底规则</span>
            <template v-else>
              <span>{{ rule.conditions.map(describeCondition).join(rule.combine === 'any' ? ' 或 ' : ' 且 ') }}</span>
            </template>
          </div>
          <div class="rule-result">
            <strong>{{ rule.teamRating }}</strong>
            <span>{{ TEAM_RATING_TEXT[rule.teamRating] }}</span>
          </div>
        </li>
      </ol>
      <p v-if="failed" role="status">规则暂时无法刷新。<t-button size="small" variant="text" @click="load">重试</t-button></p>
    </template>
    <p v-else-if="loading" role="status">正在读取评分机制…</p>
    <div v-else-if="failed" role="status">
      <p>暂时无法读取本轮评分机制。</p>
      <t-button size="small" variant="outline" @click="load">重试</t-button>
    </div>
    <p v-else>本轮评分机制尚未确认。</p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { getPlayerTeamRatingRules } from '../../services/api'
import type { PlayerTeamRatingRules } from '../../types/performance'
import { describeCondition, ruleListForScope, TEAM_RATING_TEXT } from '../../utils/teamRating'

const props = defineProps<{ roundId: string }>()
const mechanism = ref<PlayerTeamRatingRules | null>(null)
const loading = ref(false)
const failed = ref(false)
const scope = ref('default')
const sizes = computed(() => Object.keys(mechanism.value?.rules ?? {}).filter(key => key !== 'default').sort((a, b) => Number(a) - Number(b)))
const rules = computed(() => ruleListForScope(mechanism.value?.rules, scope.value))
let requestId = 0

async function load() {
  const request = ++requestId
  loading.value = true
  failed.value = false
  try {
    const data = await getPlayerTeamRatingRules(props.roundId)
    if (request !== requestId) return
    mechanism.value = data
    if (scope.value !== 'default' && !sizes.value.includes(scope.value)) scope.value = 'default'
  } catch {
    if (request === requestId) failed.value = true
  } finally {
    if (request === requestId) loading.value = false
  }
}

watch(() => props.roundId, () => {
  mechanism.value = null
  scope.value = 'default'
  void load()
}, { immediate: true })

useSfRefresh(load, /\/performance\/(?:team-rating-rules|rating-mechanisms|restart|settle|show-format)(?:\/|\?|$)/)
</script>

<style scoped>
.rule-filter { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem 1rem; margin-bottom: .85rem; }
.rule-filter label { display: inline-flex; align-items: center; flex-wrap: wrap; gap: .55rem; font-weight: 650; }
.rule-filter select { padding: .38rem .55rem; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); color: var(--ink); font: inherit; }
.rule-filter p { margin: 0; font-size: .86rem; }
.rule-list { margin: 0; padding: 0; list-style: none; counter-reset: rules; border-block-start: 1px solid var(--line); }
.rule-list li { counter-increment: rules; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .75rem; padding: .65rem 0; border-block-end: 1px solid var(--line); }
.rule-list li::before { content: counter(rules); color: var(--ink-muted); font-variant-numeric: tabular-nums; min-width: 1.15rem; }
.rule-copy { overflow-wrap: anywhere; }
.rule-result { display: flex; align-items: center; justify-self: end; gap: .45rem; color: var(--ink-muted); font-size: .85rem; }
.rule-result strong { display: grid; place-items: center; min-width: 1.75rem; min-height: 1.75rem; border-radius: 5px; background: var(--accent-soft); color: var(--accent); font-size: .95rem; }
@media (max-width: 440px) { .rule-result span { display: none; } }
</style>
