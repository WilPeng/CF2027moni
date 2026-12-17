<template>
  <template v-if="state?.shows">
    <SafetyPkEditor v-model="rules" :teams="state.teams" :locked-sources="lockedSources"
      :editable="state.matchupsEditable && !state.locked" :busy="busy" :dirty="dirty" :error="error || validation">
      <template #actions>
        <t-button variant="text" :disabled="busy" @click="load">重新载入</t-button>
        <t-button v-if="state.matchupsEditable && !state.locked && rules.length" theme="primary"
          :loading="saving" :disabled="busy || !dirty || Boolean(validation)" @click="save">保存对阵</t-button>
      </template>
      <template #plan-link>
        <router-link class="round-inline-link" :to="planRoute">查看公演赛制</router-link>
      </template>
    </SafetyPkEditor>
    <ShowPkResults :matches="results" />
  </template>
  <section v-else class="round-panel">
    <t-loading v-if="loading" text="正在读取 PK 安排…" />
    <template v-else-if="error">
      <p role="alert">{{ error }}</p>
      <t-button variant="outline" @click="load">重新载入</t-button>
    </template>
    <div v-else class="round-toolbar">
      <p class="round-inline-note">保存本轮公演赛制后，可以安排 PK。</p>
      <router-link class="round-inline-link" :to="planRoute">查看公演赛制</router-link>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import SafetyPkEditor from './SafetyPkEditor.vue'
import ShowPkResults from '../common/ShowPkResults.vue'
import { getAdminShowFormat, savePkAssignments } from '../../services/showFormatService'
import { matchupError } from '../../types/showFormat'
import type { AdminShowFormatState, MatchupSafetyRule, SafetySource } from '../../types/showFormat'

const props = defineProps<{ roundId: string; roundNumber: number }>()
const state = ref<AdminShowFormatState | null>(null)
const rules = ref<MatchupSafetyRule[]>([])
const error = ref('')
const loading = ref(false)
const saving = ref(false)
const busy = computed(() => loading.value || saving.value)
const planRoute = computed(() => ({ name: 'AdminRoundPreparation', params: { round: props.roundNumber }, query: { tab: 'format' }, hash: '#pk-safety-plan' }))
const savedRules = computed(() => state.value?.safetyRules.filter(rule => rule.source === 'matchup') ?? [])
const dirty = computed(() => JSON.stringify(rules.value) !== JSON.stringify(savedRules.value))
const results = computed(() => [
  ...(state.value?.result?.matchupResults ?? []),
  ...(state.value?.result?.shows ?? state.value?.stageResults ?? []).flatMap(show => show.matchupResults ?? [])
].sort((a, b) => a.matchNumber - b.matchNumber))
const lockedSources = computed<SafetySource[]>(() => state.value?.result
  ? ['overall', ...state.value.result.shows.map(show => show.kind)]
  : (state.value?.stageResults ?? []).map(show => show.kind))
const validation = computed(() => state.value && dirty.value ? matchupError(rules.value, state.value.teams, lockedSources.value) : '')

function update(next: AdminShowFormatState) {
  state.value = next
  rules.value = savedRules.value.map(rule => ({ ...rule, teamIds: [...rule.teamIds] }))
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    update(await getAdminShowFormat(props.roundId))
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : '读取对阵失败'
  } finally {
    loading.value = false
  }
}

async function save() {
  const current = state.value
  if (!current?.shows || busy.value) return
  if (validation.value) {
    MessagePlugin.error(validation.value)
    return
  }
  saving.value = true
  error.value = ''
  try {
    update(await savePkAssignments(props.roundId, current.revision, rules.value.map(rule => rule.teamIds)))
    MessagePlugin.success('PK 对阵已保存')
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : '保存对阵失败'
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>
