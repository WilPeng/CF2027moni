<template>
  <SafetyPkEditor v-if="state?.shows" v-model="rules" :teams="state.teams" :sources="sources" :locked-sources="lockedSources"
    :editable="state.matchupsEditable && !state.locked" :busy="busy" :error="error || validation">
    <template #actions>
      <t-button variant="text" :disabled="busy" @click="load">重新载入</t-button>
      <t-button v-if="state.matchupsEditable && !state.locked" theme="primary"
        :loading="saving" :disabled="busy" @click="save">保存对阵</t-button>
    </template>
  </SafetyPkEditor>
  <section v-else class="round-panel">
    <t-loading v-if="loading" text="正在读取 PK 安排…" />
    <template v-else-if="error">
      <p role="alert">{{ error }}</p>
      <t-button variant="outline" @click="load">重新载入</t-button>
    </template>
    <div v-else class="round-toolbar">
      <p class="round-inline-note">保存本轮公演赛制后，可以安排 PK。</p>
      <router-link class="round-inline-link"
        :to="{ name: 'AdminRoundPreparation', params: { round: roundNumber }, query: { tab: 'format' } }">查看公演赛制</router-link>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import SafetyPkEditor from './SafetyPkEditor.vue'
import { getAdminShowFormat, saveShowFormat } from '../../services/showFormatService'
import { matchupError, safetySources } from '../../types/showFormat'
import type { AdminShowFormatState, MatchupSafetyRule, SafetySource } from '../../types/showFormat'

const props = defineProps<{ roundId: string; roundNumber: number }>()
const state = ref<AdminShowFormatState | null>(null)
const rules = ref<MatchupSafetyRule[]>([])
const error = ref('')
const loading = ref(false)
const saving = ref(false)
const busy = computed(() => loading.value || saving.value)
const sources = computed(() => safetySources(state.value?.shows ?? []))
const lockedSources = computed<SafetySource[]>(() => state.value?.result
  ? ['overall', ...state.value.result.shows.map(show => show.kind)]
  : (state.value?.stageResults ?? []).map(show => show.kind))
const validation = computed(() => state.value ? matchupError(rules.value, state.value.teams, sources.value, lockedSources.value) : '')

function update(next: AdminShowFormatState) {
  state.value = next
  rules.value = next.safetyRules.filter(rule => rule.source === 'matchup').map(rule => ({ ...rule, teamIds: [...rule.teamIds] }))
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
    const rankRules = current.safetyRules.filter(rule => rule.source !== 'matchup')
    update(await saveShowFormat(props.roundId, current.revision, current.shows, [...rankRules, ...rules.value]))
    MessagePlugin.success('PK 对阵已保存')
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : '保存对阵失败'
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>
