<template>
  <section class="round-panel elimination-editor">
    <div class="round-panel-head">
      <div>
        <h2>淘汰步骤</h2>
        <p>从上到下执行。每步确认结果后，下一步按剩余选手重新计算。已获安全的选手保留安全资格。</p>
      </div>
      <t-button v-if="config?.editable" theme="primary" :loading="saving" :disabled="!canSave" @click="save">保存淘汰步骤</t-button>
    </div>
    <t-alert v-if="error" theme="error" :message="error" />
    <t-loading v-if="loading" text="正在读取淘汰步骤…" />
    <template v-else-if="config">
      <p v-if="!config.editable">本轮已锁定。可在「舞台与淘汰」查看执行进度。</p>
      <p v-if="!draft.length">尚未预设淘汰步骤。可以现场安排团内淘汰与舞台揭晓。</p>
      <ol class="step-list">
        <li v-for="(row, index) in draft" :key="row.key" class="step-card">
          <div class="step-heading">
            <h3>第 {{ index + 1 }} 步 · {{ row.step.kind === 'teams' ? '锁定团内名额' : '全场个人喜爱度淘汰' }}</h3>
            <div v-if="config.editable" class="round-toolbar">
              <t-button size="small" variant="text" :disabled="saving || !index" @click="move(index, -1)">上移</t-button>
              <t-button size="small" variant="text" :disabled="saving || index === draft.length - 1" @click="move(index, 1)">下移</t-button>
              <t-button size="small" variant="text" :disabled="saving" @click="draft.splice(index, 1)">移除</t-button>
            </div>
          </div>
          <fieldset :disabled="saving || !config.editable">
            <div class="step-fields">
              <label>{{ row.step.kind === 'teams' ? (row.step.method === 'ballot' && row.step.outcome === 'danger' ? '每团危险名额' : '每团淘汰名额') : '本步淘汰名额' }}
                <input v-model.number="row.step.quota" type="number" min="1" step="1" />
              </label>
              <template v-if="row.step.kind === 'teams'">
                <label>选择队伍方式
                  <select v-model="row.step.source" @change="changeSource(row.step)">
                    <option value="slots">按队伍编号</option>
                    <option value="team_show">按团秀倒数分档</option>
                    <option value="overall">按公演总分倒数分档</option>
                    <option value="matchup">按 PK 场次名次</option>
                  </select>
                </label>
                <label v-if="row.step.source === 'matchup'">PK 场次
                  <select v-model="row.step.matchNumber" @change="row.step.positions = []">
                    <option :value="undefined" disabled>选择场次</option>
                    <option v-for="match in config.matchups" :key="match.matchNumber" :value="match.matchNumber">
                      第 {{ match.matchNumber }} 场 · {{ matchupSourceLabel(match.compareBy) }} · {{ match.teamCount }} 团
                    </option>
                  </select>
                </label>
                <label>团内评定方式
                  <select v-model="row.step.method">
                    <option value="ballot">团内投票</option>
                    <option value="popularity">团内个人喜爱度最低</option>
                    <option value="manual">管理员指定</option>
                  </select>
                </label>
                <label v-if="row.step.method === 'ballot'">内投结果
                  <select :value="row.step.outcome ?? 'farewell'"
                    @change="row.step.outcome = ($event.target as HTMLSelectElement).value === 'danger' ? 'danger' : undefined">
                    <option value="farewell">直接淘汰</option>
                    <option value="danger">进入危险名单</option>
                  </select>
                </label>
              </template>
            </div>
            <template v-if="row.step.kind === 'teams'">
              <p v-if="row.step.source === 'matchup' && config.matchups.length">按本场成绩从高到低选名次。每个入选团各锁定所设名额，同分跨过所选名次时在执行步骤中裁定。</p>
              <p v-else-if="row.step.source === 'matchup'">
                请先<router-link :to="{ name: 'AdminRoundPreparation', params: { round }, query: { tab: 'format' }, hash: '#pk-safety-plan' }">保存 PK 场次</router-link>。
              </p>
              <p v-else-if="row.step.source !== 'slots'">同分队伍归入同一档。选中一档会锁定该档每个团的名额。</p>
              <div class="step-options" aria-label="适用队伍">
                <label v-for="position in positionCount(row.step)" :key="position">
                  <input v-model="row.step.positions" type="checkbox" :value="position" />
                  {{ row.step.source === 'slots' ? teamLabel(position) : row.step.source === 'matchup' ? `第 ${position} 名` : `倒数第 ${position} 档` }}
                </label>
              </div>
            </template>
            <p v-else>从尚在赛且未获安全的选手中，按本轮个人喜爱度从低到高分配名额。</p>
          </fieldset>
        </li>
      </ol>
      <div v-if="config.editable" class="round-toolbar">
        <t-button variant="outline" :disabled="saving"
          @click="add({ kind: 'teams', source: 'slots', positions: [], method: 'ballot', quota: 1 })">添加团内淘汰步骤</t-button>
        <t-button variant="outline" :disabled="saving"
          @click="add({ kind: 'overall', quota: 1 })">添加全场喜爱度淘汰步骤</t-button>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { getEliminationPreparation, saveEliminationPreparation } from '../../services/audienceStageService'
import type { EliminationPreparation, EliminationStep } from '../../types/elimination'
import { matchupSourceLabel } from '../../types/showFormat'

const props = defineProps<{ round: number }>()
const config = ref<EliminationPreparation | null>(null)
const draft = ref<{ key: number; step: EliminationStep }[]>([])
const loading = ref(false)
const saving = ref(false)
const error = ref('')
let key = 0
type TeamStep = Extract<EliminationStep, { kind: 'teams' }>
const steps = computed(() => draft.value.map(({ step }) => {
  if (step.kind === 'overall') return step
  const { kind, source, matchNumber, positions, method, quota, outcome } = step
  return { kind, source, ...(source === 'matchup' && { matchNumber }),
    positions: [...positions].sort((a, b) => a - b), method, quota,
    ...(method === 'ballot' && outcome === 'danger' && { outcome }) }
}))
const canSave = computed(() => config.value?.editable && JSON.stringify(steps.value) !== JSON.stringify(config.value.steps) &&
  steps.value.every(step => Number.isSafeInteger(step.quota) && step.quota >= 1 &&
    (step.kind === 'overall' || step.positions.length && step.positions.every(position => position <= positionCount(step)))))

function positionCount(step: TeamStep) {
  if (step.source === 'matchup') {
    return config.value?.matchups.find(match => match.matchNumber === step.matchNumber)?.teamCount ?? 0
  }
  return config.value?.teamCount ?? 0
}

function changeSource(step: TeamStep) {
  step.positions = []
  step.matchNumber = step.source === 'matchup' ? config.value?.matchups[0]?.matchNumber : undefined
}

function apply(value: EliminationPreparation) {
  config.value = value
  draft.value = value.steps.map(step => ({ key: key++, step: step.kind === 'teams'
    ? { ...step, positions: [...step.positions] } : { ...step } }))
}

function add(step: EliminationStep) {
  draft.value.push({ key: key++, step })
}

function move(index: number, offset: number) {
  const [row] = draft.value.splice(index, 1)
  draft.value.splice(index + offset, 0, row)
}

function teamLabel(position: number) {
  const team = config.value?.teams.find(item => item.index === position)
  return team?.name ? `第 ${position} 队 · ${team.name}` : `第 ${position} 队`
}

async function save() {
  if (!canSave.value || saving.value) return
  const target = props.round
  saving.value = true
  error.value = ''
  try {
    const result = await saveEliminationPreparation(target, steps.value)
    if (target === props.round) apply(result)
    MessagePlugin.success('淘汰步骤已保存')
  } catch (reason) {
    if (target === props.round) error.value = reason instanceof Error ? reason.message : '保存淘汰步骤失败'
  } finally { saving.value = false }
}

watch(() => props.round, async round => {
  loading.value = true
  config.value = null
  error.value = ''
  try {
    const value = await getEliminationPreparation(round)
    if (props.round === round) apply(value)
  } catch (reason) {
    if (props.round === round) error.value = reason instanceof Error ? reason.message : '读取淘汰步骤失败'
  } finally {
    if (props.round === round) loading.value = false
  }
}, { immediate: true })
</script>

<style scoped>
.elimination-editor, .step-list { display: grid; gap: 12px; }
.step-list { list-style: none; padding: 0; margin: 0; }
.step-card { padding: 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface-muted); }
.step-heading, .step-fields, .step-options { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.step-heading { justify-content: space-between; }
.step-heading h3 { margin: 0; }
.step-fields label { display: grid; gap: 4px; }
fieldset { margin: 8px 0 0; min-width: 0; padding: 0; border: 0; }
input[type='number'], select { min-height: 34px; padding: 4px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); color: inherit; }
input[type='number'] { width: 82px; }
.step-options { margin-top: 8px; }
.step-options label { padding: 4px; }
</style>
