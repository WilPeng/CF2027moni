<template>
  <section class="round-panel pk-workspace">
    <header class="round-panel-head">
      <div>
        <h3>PK 对阵</h3>
        <p>按已预设的场次选择参赛团，在对应成绩结算前填齐席位。</p>
      </div>
      <div class="round-toolbar"><slot name="actions" /></div>
    </header>

    <div v-if="!rules.length" class="pk-empty">
      <p>本轮没有预设 PK 场次。</p>
      <slot name="plan-link" />
    </div>
    <template v-else>
      <div class="pk-status">
        <strong>{{ readyMatches }} / {{ rules.length }} 场已排定</strong>
        <p v-if="!editable && lockedSources.length === 0" class="round-inline-note">赛制预设开放期间或队伍安排阶段结束后，对阵为只读。</p>
        <p v-else-if="editable && !availableTeams.length" class="round-inline-note">本轮队伍组建后即可填入对阵。</p>
        <p v-else-if="dirty" class="round-inline-note">有未保存的对阵。</p>
      </div>

      <article v-for="(rule, index) in rules" :key="index" class="pk-match">
        <header class="pk-match-head">
          <div>
            <h4>第 {{ index + 1 }} 场 · {{ matchupSourceLabel(rule.compareBy) }}</h4>
            <p class="round-inline-note">{{ rule.teamIds.length }} 团对战 · {{ rule.safeCount ?? 1 }} 团安全 · {{ rule.dangerCount ?? 0 }} 团危险</p>
          </div>
          <t-tag v-if="lockedSources.includes(rule.compareBy)" variant="light">成绩已结算</t-tag>
          <t-tag v-else-if="isReady(rule)" theme="success" variant="light">席位已填齐</t-tag>
          <t-tag v-else theme="warning" variant="light">待选 {{ rule.teamIds.length - selectedCount(rule) }} 团</t-tag>
        </header>
        <div v-if="editable && availableTeams.length && !lockedSources.includes(rule.compareBy)" class="pk-entrants">
          <label v-for="(teamId, seat) in rule.teamIds" :key="seat">席位 {{ seat + 1 }}
            <select :value="teamId" :disabled="busy" @change="assign(index, seat, $event)">
              <option value="">选择参赛团</option>
              <option v-if="teamId && !availableTeamIds.has(teamId)" :value="teamId" disabled>队伍已移除或暂无团员</option>
              <option v-for="team in availableTeams" :key="team.id" :value="team.id"
                :disabled="team.id !== teamId && rule.teamIds.includes(team.id)">{{ team.name }}</option>
            </select>
          </label>
        </div>
        <ul v-else class="pk-roster" :aria-label="'第 ' + (index + 1) + ' 场参赛团'">
          <li v-for="(teamId, seat) in rule.teamIds" :key="seat">{{ rosterNames.get(teamId) ?? (teamId ? '队伍已移除' : '待选团') }}</li>
        </ul>
      </article>
    </template>
    <p v-if="error" class="pk-error" role="alert">{{ error }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { matchupSourceLabel } from '../../types/showFormat'
import type { MatchupSafetyRule, SafetySource, ShowTeam } from '../../types/showFormat'

const props = defineProps<{
  teams: ShowTeam[]; lockedSources: SafetySource[]; editable: boolean; busy?: boolean; dirty?: boolean; error?: string
}>()
const rules = defineModel<MatchupSafetyRule[]>({ required: true })
const availableTeams = computed(() => props.teams.filter(team => team.players.length))
const availableTeamIds = computed(() => new Set(availableTeams.value.map(team => team.id)))
const rosterNames = computed(() => new Map(props.teams.map(team => [team.id, team.name])))
const readyMatches = computed(() => rules.value.filter(rule => props.lockedSources.includes(rule.compareBy) || isReady(rule)).length)

function selectedCount(rule: MatchupSafetyRule) {
  return rule.teamIds.filter(id => availableTeamIds.value.has(id)).length
}

function isReady(rule: MatchupSafetyRule) {
  return selectedCount(rule) === rule.teamIds.length
}

function assign(index: number, seat: number, event: Event) {
  const selection = (event.target as HTMLSelectElement).value
  rules.value = rules.value.map((rule, position) => position === index ? {
    ...rule, teamIds: rule.teamIds.map((id, currentSeat) => currentSeat === seat ? selection : id)
  } : rule)
}
</script>

<style scoped>
.pk-workspace { display: grid; gap: 12px; }
.pk-workspace .round-panel-head, .pk-workspace p, .pk-match h4 { margin: 0; }
.pk-status, .pk-empty { display: flex; gap: 8px 18px; align-items: baseline; flex-wrap: wrap; padding: 12px; border-radius: 8px; background: var(--td-bg-color-container-hover); }
.pk-match { display: grid; gap: 12px; min-width: 0; padding: 12px; border: 1px solid var(--td-component-stroke); border-radius: 8px; }
.pk-match-head { display: flex; flex-wrap: wrap; gap: 8px 16px; justify-content: space-between; align-items: start; }
.pk-match-head p { margin-top: 4px; }
.pk-entrants { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 160px), 1fr)); gap: 10px; }
.pk-entrants label { display: grid; gap: 5px; min-width: 0; }
.pk-entrants select {
  min-width: 0;
  height: 34px;
  padding-inline: 8px;
  border: 1px solid var(--td-component-border);
  border-radius: var(--td-radius-default);
  color: var(--td-text-color-primary);
  background: var(--td-bg-color-specialcomponent);
}
.pk-roster { display: flex; flex-wrap: wrap; gap: 6px; list-style: none; padding: 0; margin: 0; }
.pk-roster li { padding: 4px 8px; border-radius: 4px; background: var(--td-bg-color-container-hover); }
.pk-error { color: var(--td-error-color); }
</style>
