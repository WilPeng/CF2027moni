<template>
  <div class="admin-stage work-view" data-layout="flow" data-view="AdminStageView">
    <div class="page-head">
      <div>
        <h1>赛程控制</h1>
        <p>查看各轮进度并推进赛程</p>
      </div>
      <div class="page-head-actions">
        <t-button variant="outline" theme="danger" :loading="resetting" @click="handleResetConfirm">
          重新开始
        </t-button>
        <t-button variant="outline" :loading="loading" @click="loadData">刷新</t-button>
      </div>
    </div>
    <t-card class="stage-card" :bordered="false">

      <div class="overview-grid">
        <div class="overview-item">
          <span class="overview-value">{{ currentRoundLabel }}</span>
          <span class="overview-label">当前轮次</span>
        </div>
        <div class="overview-item">
          <span class="overview-value">{{ stageName }}</span>
          <span class="overview-label">当前阶段</span>
        </div>
        <div class="overview-item editable">
          <div v-if="!editingTotalRounds" class="overview-value-with-action">
            <span class="overview-value">{{ totalRounds }}</span>
            <t-button variant="text" size="small" @click="startEditTotalRounds">修改</t-button>
          </div>
          <div v-else class="overview-value-edit">
            <t-input v-model="totalRoundsDraft" type="number" size="small" style="width: 70px" />
            <t-button theme="primary" size="small" :loading="savingTotalRounds" @click="saveTotalRounds">保存</t-button>
            <t-button variant="text" size="small" @click="cancelEditTotalRounds">取消</t-button>
          </div>
          <span class="overview-label">总轮次</span>
        </div>
        <div class="overview-item">
          <span class="overview-value">{{ activePlayerCount }}</span>
          <span class="overview-label">剩余选手</span>
        </div>
      </div>
    </t-card>

    <InitialAttributesEditor ref="initialAttributesEditor" />

    <t-card title="快速操作" :bordered="false" class="stage-card stage-quick">
      <div class="quick-actions">
        <t-button
          theme="primary"
          :disabled="!canGoNextStage || seasonStore.currentStage === 'concurrent'"
          :loading="stageChanging"
          @click="handleNextStage"
        >
          进入下一阶段
        </t-button>
        <t-button
          variant="outline"
          :disabled="!canGoPrevStage"
          :loading="stageChanging"
          @click="handlePrevStage"
        >
          返回上一阶段
        </t-button>
        <t-button
          v-if="seasonStore.currentStage === 'concurrent'"
          theme="warning"
          :loading="stageChanging"
          @click="goToConcurrentCenter"
        >
          前往并发行动中心
        </t-button>
        <t-button
          variant="outline"
          :disabled="!canGoNextRound"
          :loading="stageChanging"
          @click="handleNextRound"
        >
          进入下一轮
        </t-button>
      </div>
      <t-alert theme="info" style="margin-top: 16px">
        <template #message>
          <div>状态机说明：</div>
          <ul style="margin: 8px 0 0 0; padding-left: 20px;">
            <li>管理员只控制 <strong>当前轮次 + 当前阶段</strong></li>
            <li>并发行动阶段：组队、选歌、训练、抽取发挥值可同时进行</li>
            <li>点击矩阵可前进到下一阶段，也可<strong>回退到已完成阶段</strong></li>
            <li>已完成 = 绿色，当前 = 蓝色，未开始 = 灰色</li>
          </ul>
        </template>
      </t-alert>
    </t-card>

    <t-card title="赛程矩阵" :bordered="false" class="stage-card">
      <div class="matrix-container" role="region" aria-label="赛程矩阵" tabindex="0">
        <div class="matrix-table">
          <div class="matrix-header">
            <div class="matrix-cell header-cell">环节</div>
            <div
              v-for="round in totalRounds"
              :key="round"
              class="matrix-cell header-cell"
              :class="{ 'current-round': round === currentRoundNumber }"
            >
              第{{ round }}公演
            </div>
          </div>
          <div
            v-for="stage in stageList"
            :key="stage.type"
            class="matrix-row"
          >
            <div class="matrix-cell stage-name">
              {{ stage.name }}
            </div>
            <button type="button"
              v-for="round in totalRounds"
              :key="`${round}-${stage.type}`"
              class="matrix-cell"
              :class="getCellClass(round, stage.type)"
              @click="handleCellClick(round, stage.type)"
            >
              <span class="cell-status">
                {{ getCellStatus(round, stage.type) }}
              </span>
            </button>
          </div>
        </div>
      </div>
    </t-card>

    <t-dialog
      v-model:visible="resetDialogVisible"
      header="重置赛季"
      theme="warning"
      :close-on-overlay-click="false"
      @closed="resetting = false"
    >
      <t-alert theme="warning" message="重置赛季将清除所有数据，包括选手状态、队伍、训练记录、公演结果等。此操作不可撤销！" />
      <template #footer>
        <t-button theme="default" @click="resetDialogVisible = false">取消</t-button>
        <t-button theme="warning" :loading="resetting" @click="handleReset">
          确认重置
        </t-button>
      </template>
    </t-dialog>

    <t-dialog
      v-model:visible="confirmDialogVisible"
      header="确认切换"
      :close-on-overlay-click="false"
      @closed="stageChanging = false"
    >
      <div class="confirm-content">
        <p>确定要切换到以下位置吗？</p>
        <div class="confirm-info">
          <div class="info-row">
            <span class="info-label">轮次：</span>
            <span class="info-value">第{{ targetRound }}公演</span>
          </div>
          <div class="info-row">
            <span class="info-label">阶段：</span>
            <span class="info-value">{{ getStageName(targetStage) }}</span>
          </div>
        </div>
        <t-alert theme="info" message="系统将自动计算并标记所有已完成、当前和未开始的阶段。" />
      </div>
      <template #footer>
        <t-button theme="default" @click="confirmDialogVisible = false">取消</t-button>
        <t-button theme="primary" :loading="stageChanging" @click="confirmSwitch">
          确认切换
        </t-button>
      </template>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import InitialAttributesEditor from '../../components/admin/InitialAttributesEditor.vue'
import { computed, onMounted, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { MessagePlugin } from 'tdesign-vue-next'
import { useSeasonStore } from '../../stores/seasonStore'
import { usePlayerStore } from '../../stores/playerStore'
import { useTeamStore } from '../../stores/teamStore'
import { useSongStore } from '../../stores/songStore'
import { useAuthStore } from '../../stores/authStore'
import { STAGE_ORDER, STAGE_NAMES, getStageName } from '../../types/season'
import type { StageType, StageStatus } from '../../types/season'

const router = useRouter()
const route = useRoute()
const seasonStore = useSeasonStore()
const playerStore = usePlayerStore()
const authStore = useAuthStore()

const loading = ref(false)
const initialAttributesEditor = ref<InstanceType<typeof InitialAttributesEditor> | null>(null)
const stageChanging = ref(false)
const resetting = ref(false)
const resetDialogVisible = ref(false)
const confirmDialogVisible = ref(false)
const targetRound = ref(1)
const targetStage = ref<StageType>('preparation')

// 总轮次编辑
const editingTotalRounds = ref(false)
const totalRoundsDraft = ref('')
const savingTotalRounds = ref(false)

// 计算属性
const currentRoundNumber = computed(() => seasonStore.currentRoundNumber)
const totalRounds = computed(() => seasonStore.totalRounds)
const stageName = computed(() => seasonStore.stageName)
const activePlayerCount = computed(() => seasonStore.season?.activePlayerCount ?? playerStore.users.filter(user => user.role !== 'admin' && user.status !== 'eliminated').length)

const currentRoundLabel = computed(() => {
  if (!seasonStore.hasStartedPerformance) return '未开始'
  return `第${currentRoundNumber.value}公演`
})

const canGoNextStage = computed(() => !!seasonStore.getNextStage())
const canGoNextRound = computed(() => currentRoundNumber.value < totalRounds.value)
// 当前阶段在 STAGE_ORDER 中有前一个阶段时才能返回
const canGoPrevStage = computed(() => {
  const idx = STAGE_ORDER.indexOf(seasonStore.currentStage)
  return idx > 0
})

// 阶段列表
const stageList = computed(() => {
  return STAGE_ORDER.map(type => ({
    type,
    name: STAGE_NAMES[type]
  }))
})

// 获取单元格状态
function getCellStatus(round: number, stage: StageType): string {
  const status = seasonStore.getStageStatus(round, stage)
  const statusMap: Record<StageStatus, string> = {
    'completed': '已完成',
    'current': '当前',
    'future': '未开始'
  }
  return statusMap[status] || '未开始'
}

// 获取单元格样式类
function getCellClass(round: number, stage: StageType): Record<string, boolean> {
  const status = seasonStore.getStageStatus(round, stage)
  return {
    'cell-completed': status === 'completed',
    'cell-current': status === 'current',
    'cell-pending': status === 'future',
    'cell-clickable': true
  }
}

// 点击单元格
function handleCellClick(round: number, stage: StageType) {
  const status = seasonStore.getStageStatus(round, stage)

  if (status === 'current') {
    MessagePlugin.info('这是当前阶段')
    return
  }

  const currentStageIndex = STAGE_ORDER.indexOf(seasonStore.currentStage)
  const targetStageIndex = STAGE_ORDER.indexOf(stage)

  // 同一轮次：允许前进到下一阶段，也允许回退到已完成的阶段
  if (round === currentRoundNumber.value) {
    if (targetStageIndex === currentStageIndex + 1) {
      // 前进到下一阶段
    } else if (status === 'completed' && targetStageIndex < currentStageIndex) {
      // 回退到已完成阶段
      confirmDialogVisible.value = true
      targetRound.value = round
      targetStage.value = stage
      return
    } else {
      MessagePlugin.warning('只能切换到相邻阶段')
      return
    }
  } else if (round === currentRoundNumber.value + 1) {
    // 下一轮次，只能切换到第一个阶段
    if (targetStageIndex !== 0) {
      MessagePlugin.warning('下一轮次只能从第一个阶段开始')
      return
    }
  } else if (round < currentRoundNumber.value) {
    // 回退到已完成的轮次（任意阶段）
    if (status === 'completed') {
      confirmDialogVisible.value = true
      targetRound.value = round
      targetStage.value = stage
      return
    }
    MessagePlugin.warning('仅可回退到已完成的轮次')
    return
  } else {
    MessagePlugin.warning('只能切换到相邻的轮次')
    return
  }

  targetRound.value = round
  targetStage.value = stage
  confirmDialogVisible.value = true
}

// 确认切换
async function confirmSwitch() {
  stageChanging.value = true
  try {
    await seasonStore.setStage(targetRound.value, targetStage.value)
    confirmDialogVisible.value = false
    MessagePlugin.success('阶段已切换')
  } catch (e: any) {
    MessagePlugin.error(e.message || '切换失败')
  } finally {
    stageChanging.value = false
  }
}

// 前往并发行动中心
function goToConcurrentCenter() {
  router.push(`/games/${authStore.currentGameId}/admin/round/${currentRoundNumber.value}/concurrent`)
}

// 进入下一阶段
async function handleNextStage() {
  stageChanging.value = true
  try {
    await seasonStore.nextStage()
    MessagePlugin.success('已进入下一阶段')
  } catch (e: any) {
    MessagePlugin.error(e.message || '切换失败')
  } finally {
    stageChanging.value = false
  }
}

// 返回上一阶段
async function handlePrevStage() {
  const idx = STAGE_ORDER.indexOf(seasonStore.currentStage)
  if (idx <= 0) {
    MessagePlugin.warning('已经是第一个阶段')
    return
  }
  const prevStage = STAGE_ORDER[idx - 1]
  stageChanging.value = true
  try {
    await seasonStore.setStage(currentRoundNumber.value, prevStage)
    MessagePlugin.success(`已返回上一阶段：${STAGE_NAMES[prevStage]}`)
  } catch (e: any) {
    MessagePlugin.error(e.message || '切换失败')
  } finally {
    stageChanging.value = false
  }
}

// 进入下一轮
async function handleNextRound() {
  if (currentRoundNumber.value >= totalRounds.value) {
    MessagePlugin.warning('已经是最后一轮')
    return
  }

  stageChanging.value = true
  try {
    const nextRound = currentRoundNumber.value + 1
    await seasonStore.setStage(nextRound, 'preparation')
    MessagePlugin.success(`已进入第${nextRound}公演`)
  } catch (e: any) {
    MessagePlugin.error(e.message || '切换失败')
  } finally {
    stageChanging.value = false
  }
}

// 编辑总轮次
function startEditTotalRounds() {
  totalRoundsDraft.value = String(totalRounds.value)
  editingTotalRounds.value = true
}

function cancelEditTotalRounds() {
  editingTotalRounds.value = false
}

async function saveTotalRounds() {
  const value = parseInt(totalRoundsDraft.value, 10)
  if (isNaN(value) || value < 1) {
    MessagePlugin.warning('总轮次必须大于等于 1')
    return
  }
  if (value < currentRoundNumber.value) {
    MessagePlugin.warning('总轮次不能小于当前轮次')
    return
  }

  savingTotalRounds.value = true
  try {
    await seasonStore.updateRound({ totalRounds: value })
    MessagePlugin.success(`总轮次已设置为 ${value}`)
    editingTotalRounds.value = false
  } catch (e: any) {
    MessagePlugin.error(e.message || '设置失败')
  } finally {
    savingTotalRounds.value = false
  }
}

// 重置确认
function handleResetConfirm() {
  resetDialogVisible.value = true
}

// 重置赛季
async function handleReset() {
  resetting.value = true
  try {
    await seasonStore.resetSeason()
    // 清空前端内存中的队伍和歌曲缓存，避免显示旧数据
    useTeamStore().clearData()
    useSongStore().clearData()
    resetDialogVisible.value = false
    MessagePlugin.success('赛季已重置，跳转到第一公演')
    resetting.value = false
    // 跳转到第一公演预先准备阶段
    router.push(`/games/${authStore.currentGameId}/admin/round/1/preparation`)
  } catch (e: any) {
    MessagePlugin.error('重置失败: ' + (e.message || '后端接口异常'))
    resetting.value = false
  }
}

// 加载数据
async function loadData() {
  loading.value = true
  try {
    await Promise.all([
      seasonStore.fetchProgress(),
      playerStore.fetchUsers({ pageSize: 1000 }),
      initialAttributesEditor.value?.refresh()
    ])
  } catch (e: any) {
    MessagePlugin.error(e.message || '加载失败')
  } finally {
    loading.value = false
  }
}

onMounted(loadData)
</script>

<style lang="scss" scoped>
.admin-stage {
  min-height: 100%;
  padding: 12px;
  background: var(--bg-primary);
}

.stage-card {
  margin-bottom: 12px;
  border-radius: 14px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.04);
  border: 1px solid var(--card-border);
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;

  h1 {
    margin: 0 0 4px;
    color: var(--text-primary);
    font-size: 22px;
    line-height: 1.25;
  }

  p {
    margin: 0;
    color: var(--text-secondary);
    font-size: 13px;
    line-height: 1.6;
  }
}

.page-head-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.overview-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin-top: 16px;
}

.overview-item {
  min-width: 0;
  padding: 12px;
  border-radius: 8px;
  background: var(--bg-primary);

  &.editable {
    .overview-value-with-action {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .overview-value-edit {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
  }
}

.overview-value {
  display: block;
  color: #0052d9;
  font-size: 18px;
  font-weight: 700;
  overflow-wrap: anywhere;
}

.overview-label {
  display: block;
  margin-top: 4px;
  color: var(--text-secondary);
  font-size: 12px;
}

.matrix-container {
  overflow-x: auto;
  padding: 8px 0;
}

.matrix-table {
  display: inline-block;
  min-width: 100%;
}

.matrix-header {
  display: flex;
  background: var(--bg-primary);
  border-radius: 8px 8px 0 0;
  font-weight: 600;
}

.matrix-row {
  display: flex;
  border-bottom: 1px solid var(--border-color);

  &:last-child {
    border-bottom: none;
  }
}

.matrix-cell {
  flex: 1;
  min-width: 120px;
  padding: 12px 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-right: 1px solid var(--border-color);

  &:last-child {
    border-right: none;
  }

  &.header-cell {
    background: var(--bg-primary);
    color: var(--text-primary);
    font-size: 14px;

    &.current-round {
      background: #0052d9;
      color: #fff;
    }
  }

  &.stage-name {
    background: var(--table-header-bg);
    color: var(--text-primary);
    font-weight: 500;
    justify-content: flex-start;
    min-width: 140px;
  }

  &.cell-clickable {
    cursor: pointer;
    transition: all 0.2s;

    &:hover {
      background: var(--hover-bg);
    }
  }

  &.cell-completed {
    background: #f0fbf6;
    color: #00a870;
  }

  &.cell-current {
    background: #e6f7ff;
    color: #0052d9;
    font-weight: 600;
    position: relative;

    &::before {
      content: '';
      position: absolute;
      top: 50%;
      left: 8px;
      transform: translateY(-50%);
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #0052d9;
      animation: pulse 2s infinite;
    }
  }

  &.cell-pending {
    background: var(--card-bg);
    color: var(--text-tertiary);
  }
}

.cell-status {
  font-size: 13px;
}

@keyframes pulse {
  0%, 100% {
    opacity: 1;
  }
  50% {
    opacity: 0.3;
  }
}

.quick-actions {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}

.confirm-content {
  p {
    margin: 0 0 16px;
    color: var(--text-primary);
    font-size: 14px;
  }
}

.confirm-info {
  background: var(--bg-primary);
  border-radius: 8px;
  padding: 16px;
  margin-bottom: 16px;
}

.info-row {
  display: flex;
  justify-content: space-between;
  padding: 8px 0;

  &:not(:last-child) {
    border-bottom: 1px solid var(--border-color);
  }
}

.info-label {
  color: var(--text-secondary);
  font-size: 14px;
}

.info-value {
  color: var(--text-primary);
  font-weight: 600;
  font-size: 14px;
}

@media (min-width: 768px) {
  .admin-stage {
    padding: 24px;
  }

  .stage-card {
    max-width: 1200px;
  }
}

@media (max-width: 640px) {
  .page-head {
    flex-direction: column;
  }

  .overview-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .matrix-cell {
    min-width: 100px;
    padding: 10px 12px;

    &.stage-name {
      min-width: 120px;
    }
  }

  .quick-actions {
    flex-direction: column;

    .t-button {
      width: 100%;
    }
  }
}
</style>
