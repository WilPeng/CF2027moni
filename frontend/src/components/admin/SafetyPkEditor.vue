<template>
  <section class="round-panel">
    <div class="round-panel-head">
      <div>
        <h3>PK 安全资格</h3>
        <p>每场可选公演总分或某个秀的成绩。唯一最高分的队伍全员安全，并列最高时该场没有胜队。</p>
      </div>
      <div class="round-toolbar">
        <template v-if="editable && availableSources.length">
          <t-button variant="outline" :disabled="busy || rules.length >= 200" @click="add(2)">添加双队 PK</t-button>
          <t-button variant="outline" :disabled="busy || rules.length >= 200" @click="add(3)">添加三队 PK</t-button>
        </template>
        <slot name="actions" />
      </div>
    </div>
    <p v-if="!rules.length" class="round-inline-note">尚未安排 PK。可按其他安全规则进行本轮结算。</p>
    <p v-else-if="editable && pendingMatches" class="round-inline-note">
      还有 {{ pendingMatches }} 场待选队。可以先保存安排，在比较依据对应的成绩结算前补齐。
    </p>
    <fieldset v-for="(rule, index) in rules" :key="index" class="pk-match" :disabled="busy || !canEdit(rule)">
      <legend>第 {{ index + 1 }} 场 · {{ rule.teamIds.length }} 队 PK</legend>
      <div class="round-toolbar">
        <label>比较依据
          <select :value="rule.compareBy" @change="changeSource(index, $event)">
            <option v-if="!availableSources.includes(rule.compareBy)" :value="rule.compareBy" disabled>
              {{ matchupSourceLabel(rule.compareBy) }}
            </option>
            <option v-for="source in availableSources" :key="source" :value="source">{{ matchupSourceLabel(source) }}</option>
          </select>
        </label>
        <label v-if="canEdit(rule)">参赛队伍数
          <input type="number" min="2" max="200" step="1" :value="rule.teamIds.length"
            @change="resize(index, rule.teamIds, $event)" />
        </label>
        <t-button v-if="canEdit(rule)" variant="text" theme="danger" @click="rules = rules.filter((_, position) => position !== index)">移除对阵</t-button>
        <span v-else-if="lockedSources.includes(rule.compareBy)" class="round-inline-note">成绩已结算</span>
      </div>
      <div class="pk-entrants">
        <label v-for="(teamId, seat) in rule.teamIds" :key="seat">队伍 {{ seat + 1 }}
          <select :value="teamId" @change="assign(index, rule.teamIds, seat, $event)">
            <option value="">待选队</option>
            <option v-if="teamId && !teamIds.has(teamId)" :value="teamId" disabled>队伍已移除</option>
            <option v-for="team in teams" :key="team.id" :value="team.id"
              :disabled="team.id !== teamId && rule.teamIds.includes(team.id)">{{ team.name }}</option>
          </select>
        </label>
      </div>
    </fieldset>
    <p v-if="error" class="pk-error" role="alert">{{ error }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { matchupSourceLabel } from '../../types/showFormat'
import type { MatchupSafetyRule, SafetySource, ShowTeam } from '../../types/showFormat'

const props = defineProps<{
  teams: ShowTeam[]; sources: SafetySource[]; lockedSources: SafetySource[]; editable: boolean; busy?: boolean; error?: string
}>()
const rules = defineModel<MatchupSafetyRule[]>({ required: true })
const availableSources = computed(() => props.sources.filter(source => !props.lockedSources.includes(source)))
const teamIds = computed(() => new Set(props.teams.map(team => team.id)))
const pendingMatches = computed(() => rules.value.filter(rule => rule.teamIds.some(id => !teamIds.value.has(id))).length)

function canEdit(rule: MatchupSafetyRule) {
  return props.editable && !props.lockedSources.includes(rule.compareBy)
}

function add(size: number) {
  const compareBy = availableSources.value.includes('team_show') ? 'team_show' : availableSources.value[0]
  if (compareBy) rules.value = [...rules.value, { source: 'matchup', compareBy, teamIds: Array<string>(size).fill('') }]
}

function update(index: number, changes: Partial<MatchupSafetyRule>) {
  rules.value = rules.value.map((rule, position) => position === index ? { ...rule, ...changes } : rule)
}

function changeSource(index: number, event: Event) {
  const value = (event.target as HTMLSelectElement).value
  const compareBy = availableSources.value.find(source => source === value)
  if (compareBy) update(index, { compareBy })
}

function resize(index: number, teamIds: string[], event: Event) {
  const input = event.target as HTMLInputElement
  const size = input.valueAsNumber
  if (!Number.isInteger(size) || size < 2 || size > 200) {
    input.value = String(teamIds.length)
    return
  }
  update(index, { teamIds: Array.from({ length: size }, (_, seat) => teamIds[seat] ?? '') })
}

function assign(index: number, teamIds: string[], seat: number, event: Event) {
  const selection = (event.target as HTMLSelectElement).value
  update(index, { teamIds: teamIds.map((id, position) => position === seat ? selection : id) })
}
</script>

<style scoped>
.pk-match {
  min-width: 0;
  margin: 0 0 12px;
  padding: 12px;
  border: 1px solid var(--td-component-stroke);
  border-radius: var(--td-radius-default);
}
.pk-entrants {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr));
  gap: 12px;
}
.pk-match .round-toolbar { margin-bottom: 12px; }
.pk-entrants label { display: grid; gap: 5px; }
.pk-match select, .pk-match input {
  min-width: 0;
  height: 34px;
  padding-inline: 8px;
  border: 1px solid var(--td-component-border);
  border-radius: var(--td-radius-default);
  color: var(--td-text-color-primary);
  background: var(--td-bg-color-specialcomponent);
}
.pk-match input { width: 75px; margin-inline-start: 8px; }
.pk-error { color: var(--td-error-color); }
</style>
