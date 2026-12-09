<template>
  <div class="admin-card-manage work-view" data-layout="catalog" data-view="AdminTrainingCardManageView">
    <div class="page-header">
      <div>
        <h1>训练卡牌库管理</h1>
        <p>管理全局卡牌库，所有轮次训练均从此库中抽卡</p>
      </div>
      <t-button theme="primary" @click="addCard">
        <template #icon><AddIcon /></template>
        新增卡牌
      </t-button>
    </div>

    <t-card :bordered="false" :loading="loading" class="cards-card">
      <t-table
        :data="cards"
        :columns="columns"
        row-key="id"
        size="medium"
      >
        <template #type="{ row }">
          <t-tag :theme="typeTheme(row.type)" variant="light" size="small">
            {{ typeLabel(row.type) }}
          </t-tag>
        </template>
        <template #effect="{ row }">
          <div class="effect-list">
            <span v-for="effect in describeTrainingEffect(row.effect)" :key="effect" class="effect-item">{{ effect }}</span>
            <span v-if="!describeTrainingEffect(row.effect).length" class="no-effect">无效果</span>
          </div>
        </template>
        <template #weight="{ row }">
          <span class="weight-value">{{ row.weight }}</span>
        </template>
        <template #enabled="{ row }">
          <t-switch :value="row.enabled !== false" disabled />
        </template>
        <template #action="{ row }">
          <t-space>
            <t-button variant="text" theme="primary" size="small" @click="editCard(row)">编辑</t-button>
            <t-popconfirm content="确定删除该卡牌？" @confirm="doDelete(row.id)">
              <t-button variant="text" theme="danger" size="small">删除</t-button>
            </t-popconfirm>
          </t-space>
        </template>
      </t-table>
    </t-card>

    <TrainingCardEditor v-model:visible="showAddDialog" :card="editingCard" :saving="saving" @save="doSave" />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { MessagePlugin } from 'tdesign-vue-next'
import { AddIcon } from 'tdesign-icons-vue-next'
import type { TrainingCard } from '../../types/training'
import TrainingCardEditor from '../../components/admin/TrainingCardEditor.vue'
import { describeTrainingEffect } from '../../utils/trainingEffects'

const cards = ref<TrainingCard[]>([])
const loading = ref(false)
const saving = ref(false)
const showAddDialog = ref(false)
const editingCard = ref<TrainingCard | null>(null)

const columns = [
  { colKey: 'name', title: '卡牌名称', width: 160 },
  { colKey: 'type', title: '类型', width: 80 },
  { colKey: 'effect', title: '属性效果', width: 260 },
  { colKey: 'weight', title: '权重', width: 80 },
  { colKey: 'enabled', title: '状态', width: 80 },
  { colKey: 'description', title: '描述', width: 200, ellipsis: true },
  { colKey: 'action', title: '操作', width: 120 }
]

function typeTheme(type?: string) {
  const map: Record<string, string> = { vocal: 'warning', dance: 'primary', charm: 'success', mixed: 'default', event: 'danger', self_select: 'warning' }
  return map[type || 'mixed'] || 'default'
}

function typeLabel(type?: string) {
  const map: Record<string, string> = { vocal: '声乐', dance: '舞蹈', charm: '魅力', mixed: '综合', event: '事件', self_select: '自选' }
  return map[type || 'mixed'] || type || '综合'
}

async function loadCards() {
  loading.value = true
  try {
    const { getTrainingCards } = await import('../../services/api')
    const data = await getTrainingCards()
    cards.value = data
  } catch (e: any) {
    MessagePlugin.error('加载卡牌列表失败: ' + e.message)
  } finally {
    loading.value = false
  }
}

function addCard() {
  editingCard.value = null
  showAddDialog.value = true
}

function editCard(card: TrainingCard) {
  editingCard.value = card
  showAddDialog.value = true
}

async function doSave(payload: Omit<TrainingCard, 'id' | 'icon'>) {
  saving.value = true
  try {
    const { createTrainingCard, updateTrainingCard } = await import('../../services/api')
    if (editingCard.value) {
      await updateTrainingCard(editingCard.value.id, payload)
      MessagePlugin.success('卡牌已更新')
    } else {
      await createTrainingCard(payload)
      MessagePlugin.success('卡牌已添加')
    }
    showAddDialog.value = false
    await loadCards()
  } catch (e: any) {
    MessagePlugin.error(e.message || '保存失败')
  } finally {
    saving.value = false
  }
}

async function doDelete(id: string) {
  try {
    const { deleteTrainingCard } = await import('../../services/api')
    await deleteTrainingCard(id)
    MessagePlugin.success('卡牌已删除')
    await loadCards()
  } catch (e: any) {
    MessagePlugin.error(e.message || '删除失败')
  }
}

onMounted(loadCards)
</script>

<style scoped lang="scss">
.admin-card-manage {
  min-height: 100%;
  padding: 20px;
  background: var(--bg-primary);
  max-width: 1400px;
  margin: 0 auto;
}

.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20px;

  h1 {
    margin: 0 0 4px;
    font-size: 22px;
    color: var(--text-primary);
  }

  p {
    margin: 0;
    color: var(--text-secondary);
    font-size: 13px;
  }
}

.cards-card {
  border-radius: 12px;
}

.effect-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.effect-item {
  font-size: 12px;
  padding: 1px 6px;
  background: var(--hover-bg);
  color: #0052d9;
  border-radius: 4px;
  white-space: nowrap;
}

.no-effect {
  font-size: 12px;
  color: var(--text-tertiary);
}

.weight-value {
  font-weight: 600;
  color: #e67e22;
}

</style>
