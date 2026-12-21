<template>
  <div class="admin-preparation work-view" data-layout="flow" data-view="AdminPreparationView">
    <header class="view-intro"><div><h1>预先准备</h1><p>第 {{ currentRound }} 公演</p></div>
      <div class="round-toolbar"><t-button variant="outline" :loading="loading" :disabled="saving" @click="loadData">重新载入</t-button></div>
    </header>
    <RoundSections v-model="section" :sections="sections" label="预先准备" />
    <form v-if="section === 'teams'" class="round-desk" @submit.prevent="handleSave(false)">
      <div class="round-stack">
        <section class="round-panel" aria-labelledby="grouping-heading">
          <div class="round-panel-head"><div><h2 id="grouping-heading">本轮怎么组队</h2><p>选择方式后，选手端将显示对应的组队入口。</p></div></div>
          <fieldset class="grouping-mode-options" :disabled="loading || saving" style="border:0;padding:0;margin:0">
            <label v-for="mode in visibleModes" :key="mode.value" class="grouping-mode-card" :class="{ selected: config.groupingMode === mode.value }">
              <input v-model="config.groupingMode" type="radio" name="grouping-mode" :value="mode.value" />
              <span class="mode-info"><strong>{{ mode.name }}</strong><span class="mode-desc">{{ mode.desc }}</span></span>
            </label>
          </fieldset>
        </section>
        <section class="round-panel" aria-labelledby="capacity-heading">
          <div class="round-panel-head"><div><h2 id="capacity-heading">设置队伍容量</h2><p>各队容量合计需要覆盖本轮可用选手。</p></div>
            <t-button variant="outline" :disabled="!canBalance || loading || saving" @click="balanceCapacity">按人数均分</t-button>
          </div>
          <label class="round-toolbar"><span>队伍数量</span><t-input-number v-model="config.teamCount" aria-label="队伍数量" :min="1" :max="maxTeams" :disabled="loading || saving" @change="handleTeamCountChange" /></label>
          <div class="team-capacity-grid">
            <label v-for="(_,index) in config.teamSizes" :key="index" class="team-capacity-entry">
              <span>{{ getTeamLabel(index) }}</span>
              <input v-model.number="config.teamSizes[index]" type="number" min="1" :max="maxTeamSize" step="1"
                :aria-label="getTeamLabel(index) + '容量'" :disabled="loading || saving" />
            </label>
          </div>
        </section>
      </div>
      <aside class="round-panel" aria-labelledby="prep-review">
        <div class="round-panel-head"><h2 id="prep-review">保存前核对</h2></div>
        <dl class="round-summary">
          <div><dt>组队方式</dt><dd>{{ visibleModes.find(mode => mode.value === config.groupingMode)?.name }}</dd></div>
          <div><dt>可用选手</dt><dd>{{ availablePlayers }} 人</dd></div>
          <div><dt>已配置容量</dt><dd :class="{ 'is-attention': totalMembers !== availablePlayers }">{{ totalMembers }} 人</dd></div>
          <div v-if="totalMembers !== availablePlayers"><dt>人数差额</dt><dd class="is-attention">{{ totalMembers < availablePlayers ? '还缺' : '多出' }} {{ Math.abs(totalMembers - availablePlayers) }} 席</dd></div>
        </dl>
        <div class="round-toolbar" style="margin-top:14px">
          <t-button type="submit" theme="primary" :loading="saving" :disabled="!canSave || loading">保存配置</t-button>
          <t-button variant="text" :disabled="!hasChanges || loading || saving" @click="handleReset">撤销修改</t-button>
          <PreviousLineupDialog v-if="hasSavedTeams && !hasChanges && !saving && !loading" :round="currentRound" />
        </div>
        <details v-if="hasSavedTeams" class="round-disclosure">
          <summary>重建队伍</summary><p>清空本轮已有成员、队长和申请后，再按当前容量创建队伍。</p>
          <div class="round-toolbar"><t-button theme="danger" variant="outline" :disabled="!canSave || loading || saving" @click="confirmRebuild">重建队伍</t-button></div>
        </details>
      </aside>
    </form>
    <div v-else-if="section === 'rules'" class="round-stack">
      <section v-if="format?.shows" class="round-panel">
        <div class="round-panel-head">
          <div>
            <h2>团秀投票与总榜计分</h2>
            <p v-if="teamShow?.enabled">{{ teamScoringSummary }}</p>
            <p v-else>本轮未开启团秀。</p>
          </div>
          <t-button v-if="teamShow?.enabled" variant="outline" @click="viewTeamScoring">
            团秀计分配置
          </t-button>
        </div>
      </section>
      <AdminRoundTeamRatingRules :round-id="'round-' + currentRound" :round-number="currentRound"
        :sizes="savedConfig.teamSizes" />
    </div>
    <EliminationStepEditor v-else-if="section === 'elimination'" :key="currentRound" :round="currentRound" />
    <AdminShowFormat v-else-if="format" :state="format" :round-id="'round-' + currentRound"
      :round-number="currentRound" :team-count="savedConfig.teamCount" :can-settle="false" plan-mode @update="format = $event" />
    <section v-else class="round-panel">
      <p v-if="formatError" role="alert">{{ formatError }}</p>
      <t-loading v-else text="正在读取公演赛制…" />
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, ref, reactive, watch } from 'vue'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import { useRoute } from 'vue-router'
import { useSeasonStore } from '../../stores/seasonStore'
import { usePlayerStore } from '../../stores/playerStore'
import { updateTeamSetup, getRoundTeams, doRequest } from '../../services/api'
import type { GroupingMode } from '../../services/api'
import { RECRUITMENT_OPTIONS } from '../../types/recruitment'
import RoundSections from '../../components/common/RoundSections.vue'
import AdminShowFormat from '../../components/admin/AdminShowFormat.vue'
import PreviousLineupDialog from '../../components/admin/PreviousLineupDialog.vue'
import AdminRoundTeamRatingRules from '../../components/admin/AdminRoundTeamRatingRules.vue'
import EliminationStepEditor from '../../components/admin/EliminationStepEditor.vue'
import { getAdminShowFormat } from '../../services/showFormatService'
import { scoreSourceLabels } from '../../types/showFormat'
import type { AdminShowFormatState } from '../../types/showFormat'

const route = useRoute()
const seasonStore = useSeasonStore()
const playerStore = usePlayerStore()

const currentRound = computed(() => parseInt(route.params.round as string) || seasonStore.currentRoundNumber)
const saving = ref(false)
const loading = ref(false)
const hasSavedTeams = ref(false)
const loadedRound = ref<number | null>(null)
let loadSequence = 0
const sections = [
  { key: 'teams', label: '组队与容量' },
  { key: 'format', label: '公演赛制' },
  { key: 'rules', label: '团秀记分策略' },
  { key: 'elimination', label: '淘汰步骤' }
] as const
const section = ref<(typeof sections)[number]['key']>('teams')
const format = ref<AdminShowFormatState | null>(null)
const formatError = ref('')
watch(() => route.query.tab, tab => {
  if (tab === 'format' || tab === 'rules' || tab === 'elimination') section.value = tab
}, { immediate: true })
const teamShow = computed(() => format.value?.shows?.find(show => show.kind === 'team_show'))
const teamScoringSummary = computed(() => {
  const show = teamShow.value
  if (!show) return ''
  const bonuses = (show.rankBonuses ?? [show.winnerBonus]).flatMap((points, index) =>
    points > 0 ? ['第 ' + (index + 1) + ' 名 +' + points + ' 分'] : [])
  return [scoreSourceLabels[show.scoreSource], show.includeScore
    ? '原始成绩按 ' + (show.scoreMultiplier ?? 1) + ' 倍计入总榜' : '原始成绩单独展示', ...bonuses].join(' · ')
})

async function viewTeamScoring() {
  section.value = 'format'
  await nextTick()
  document.getElementById('team-show-scoring')?.scrollIntoView({ block: 'start' })
}

// 配置数据
const config = reactive({
  teamCount: 5,
  teamSizes: [6, 6, 6, 6, 6] as number[],
  groupingMode: 'captain' as GroupingMode
})

// 组队模式
const groupingModes = [
  { value: 'captain', icon: '👑', name: '队长选歌组队', desc: '队长选举 → 队员申请/邀请入队 → 队长选歌' },
  { value: 'captain_choice', icon: '🤝', name: '意向队长分组', desc: '先选队长，选手选意向队长，按匹配分组' },
  { value: 'random', icon: '🎲', name: '随机分组', desc: '管理员一键将全部存活选手随机分入各队' },
  { value: 'balanced', icon: '⚖️', name: '实力均衡分组', desc: '按属性综合分蛇形分配，各队实力尽量均衡' },
  { value: 'captain_draft', icon: '🐍', name: '队长蛇形选人', desc: '队长由系统按实力选出（或管理员指定），蛇形轮流选人' },
  { value: 'free', icon: '🙋', name: '自由组队', desc: '可先组队再选歌。首位入队者成为队长，可移除队员和锁定队伍。' },
  ...RECRUITMENT_OPTIONS
]

const savedConfig = ref({ ...config, teamSizes: [...config.teamSizes] })
const visibleModes = computed(() => config.groupingMode === 'song' || savedConfig.value.groupingMode === 'song'
  ? [{ value: 'song', name: '按歌分组', desc: '按队伍曲目组织分组。' }, ...groupingModes]
  : groupingModes)
const hasChanges = computed(() => JSON.stringify(config) !== JSON.stringify(savedConfig.value))

// 可用选手数量（排除管理员和已淘汰的选手）
const availablePlayers = computed(() => {
  return playerStore.users.filter(u => u.role !== 'admin' && u.status !== 'eliminated').length
})

// 总人数 / 队伍数量上限
const maxTeamSize = 20
// 队伍数量不设固定上限，最多每队 1 人，即不超过可用选手数
const maxTeams = computed(() => Math.max(1, availablePlayers.value))
const totalMembers = computed(() => config.teamSizes.reduce((sum, size) => sum + (Number(size) || 0), 0))

// 是否可保存（仅需队伍结构与人数匹配）
const canSave = computed(() => {
  return loadedRound.value === currentRound.value && totalMembers.value === availablePlayers.value &&
    Number.isInteger(config.teamCount) && config.teamCount >= 1 && config.teamCount <= maxTeams.value &&
    config.teamSizes.length === config.teamCount && config.teamSizes.every(size => Number.isInteger(size) && size >= 1 && size <= maxTeamSize)
})

const canBalance = computed(() => Number.isInteger(config.teamCount) && config.teamCount > 0 &&
  availablePlayers.value >= config.teamCount && availablePlayers.value <= config.teamCount * maxTeamSize)

function balanceCapacity() {
  if (!canBalance.value) return
  const base = Math.floor(availablePlayers.value / config.teamCount)
  const remainder = availablePlayers.value % config.teamCount
  config.teamSizes = Array.from({ length: config.teamCount }, (_, index) => base + Number(index < remainder))
}

// 获取队伍标签
function getTeamLabel(index: number): string {
  const labels = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
  return labels[index] ? `第${labels[index]}队` : `队伍 ${index + 1}`
}

// 队伍数量变化
function handleTeamCountChange(value: number) {
  if (!Number.isInteger(value) || value < 1 || value > maxTeams.value) return
  const oldCount = config.teamSizes.length
  if (value > oldCount) {
    for (let i = oldCount; i < value; i++) {
      config.teamSizes.push(4)
    }
  } else if (value < oldCount) {
    config.teamSizes.splice(value)
  }
}

// 保存配置（只保存队伍结构与分组模式；选曲在选歌页面进行）
async function handleSave(rebuild: boolean, round = currentRound.value) {
  if (saving.value || loading.value || !canSave.value || round !== currentRound.value) return
  saving.value = true
  try {
    await updateTeamSetup({
      roundId: `round-${round}`,
      teamCount: config.teamCount,
      teamSizes: [...config.teamSizes],
      groupingMode: config.groupingMode,
      rebuild
    })
    if (round === currentRound.value) {
      hasSavedTeams.value = true
      savedConfig.value = { ...config, teamSizes: [...config.teamSizes] }
      await loadFormat(round, loadSequence)
    }
    MessagePlugin.success(rebuild ? '队伍已重建' : '配置已保存')
  } catch (e: any) {
    MessagePlugin.error(e.message || '保存失败')
  } finally {
    saving.value = false
  }
}

function confirmRebuild() {
  const round = currentRound.value
  const dialog = DialogPlugin.confirm({
    header: `重建第 ${round} 公演的队伍`,
    body: '此操作会清空本轮的队伍成员、队长和入队申请，再按当前配置创建空队。确定继续？',
    theme: 'warning',
    onConfirm: () => {
      dialog.destroy()
      void handleSave(true, round)
    },
    onCancel: () => dialog.destroy()
  })
}

// 重置
function handleReset() {
  Object.assign(config, savedConfig.value, { teamSizes: [...savedConfig.value.teamSizes] })
}

// 加载数据
async function loadData() {
  const round = currentRound.value
  const sequence = ++loadSequence
  loading.value = true
  loadedRound.value = null
  hasSavedTeams.value = false
  format.value = null
  formatError.value = ''
  try {
    const [prep, teams] = await Promise.all([
      doRequest<{ groupingMode: typeof config.groupingMode }>(`/admin/round/${round}/preparation`),
      getRoundTeams(`round-${round}`),
      seasonStore.fetchProgress(),
      playerStore.fetchUsers({ pageSize: 1000 })
    ])
    if (sequence !== loadSequence || round !== currentRound.value) return
    loadedRound.value = round
    config.groupingMode = prep?.groupingMode || 'captain'
    hasSavedTeams.value = teams.length > 0
    if (hasSavedTeams.value) {
      config.teamCount = teams.length
      config.teamSizes = teams.map(t => t.maxMembers || t.memberIds?.length || 6)
    } else {
      config.teamCount = 5
      config.teamSizes = [6, 6, 6, 6, 6]
    }
    savedConfig.value = { ...config, teamSizes: [...config.teamSizes] }
    await loadFormat(round, sequence)
  } catch (e: any) {
    if (sequence === loadSequence) formatError.value = e.message || '读取公演赛制失败'
    if (sequence === loadSequence) MessagePlugin.error(e.message || '加载队伍配置失败')
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}

async function loadFormat(round: number, sequence: number) {
  try {
    const state = await getAdminShowFormat('round-' + round)
    if (sequence === loadSequence) {
      format.value = state
      formatError.value = ''
    }
  } catch (error) {
    if (sequence === loadSequence) {
      format.value = null
      formatError.value = error instanceof Error ? error.message : '读取公演赛制失败'
    }
  }
}

onMounted(loadData)

// 切换轮次时重新加载配置
watch(currentRound, () => {
  loadData()
})
</script>

<style lang="scss" scoped>
.admin-preparation {
  max-width: 1800px;
  margin: 0 auto;
  padding: 8px 4px;
  min-height: 100%;
  width: 100%;
}

.stage-card {
  border-radius: 14px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.04);
  border: 1px solid var(--card-border);
}

.page-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 12px;

  h1 {
    margin: 0 0 4px;
    font-size: 22px;
    font-weight: 700;
  }

  p {
    margin: 0;
    color: var(--text-secondary);
    font-size: 13px;
  }
}

.page-head-actions {
  display: flex;
  gap: 8px;
}

.config-section {
  padding: 8px 0;
}

.config-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}

.config-label {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-primary);
}

// 组队模式选择
.grouping-mode-section {
  margin-bottom: 8px;
}

.grouping-mode-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr));
  gap: 10px;
}

.grouping-mode-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  background: var(--bg-primary);
  border: 2px solid var(--border-color);
  border-radius: 12px;
  cursor: pointer;
  transition: all 0.2s;

  &:hover {
    border-color: rgba(102, 126, 234, 0.5);
    transform: translateY(-2px);
  }

  &.selected {
    border-color: #3860df;
    background: rgba(102, 126, 234, 0.08);
    box-shadow: 0 4px 12px rgba(102, 126, 234, 0.15);
  }

  .mode-icon {
    font-size: 28px;
  }

  .mode-info {
    display: flex;
    flex-direction: column;
    gap: 2px;

    .mode-name {
      font-size: 15px;
      font-weight: 700;
      color: var(--text-primary);
    }

    .mode-desc {
      font-size: 12px;
      color: var(--text-secondary);
      line-height: 1.4;
    }
  }
}

// 队伍结构：响应式多列，宽屏自动增多，窄屏回单列
.team-structure {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
  margin-bottom: 16px;
}

.team-size-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  background: var(--bg-primary);
  border-radius: 10px;
  border: 1px solid var(--border-color);

  .team-label {
    font-size: 14px;
    color: var(--text-primary);
    font-weight: 500;
  }

  :deep(.t-input-number) {
    width: 90px;
  }
}

.config-summary {
  display: flex;
  gap: 32px;
  padding-top: 16px;
  border-top: 1px solid var(--border-color);
  flex-wrap: wrap;
}

.summary-item {
  display: flex;
  flex-direction: column;
  gap: 4px;

  .summary-label {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .summary-value {
    font-size: 16px;
    font-weight: 600;
    color: var(--text-primary);
  }
}

.config-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;

  :deep(.t-input-number) {
    width: 120px;
  }
}

.actions-bar {
  margin-top: 24px;
  display: flex;
  gap: 12px;
  justify-content: center;
}

@media (max-width: 768px) {
  .t-col {
    margin-bottom: 16px;
  }

  .page-head {
    flex-direction: column;
    gap: 12px;
  }

  .config-summary {
    gap: 20px;
  }

  .actions-bar {
    flex-direction: column;
    align-items: stretch;

    :deep(.t-button) {
      width: 100%;
    }
  }
}

@media (max-width: 480px) {
  .admin-preparation {
    padding: 4px 0;
  }

  .config-header {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
