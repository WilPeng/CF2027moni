<template>
  <t-card :bordered="false">
    <form class="audit-filters" @submit.prevent="applyFilters">
      <t-input
        v-model="filters.keyword"
        aria-label="搜索访问审计"
        placeholder="搜索访客 IP、登录账户、参赛身份或操作"
        :maxlength="120"
        clearable
      />
      <t-select v-model="filters.category" aria-label="分类" :options="categoryOptions" />
      <t-select v-model="filters.result" aria-label="操作结果" :options="resultOptions" />
      <t-button type="submit" :loading="loading">查询</t-button>
    </form>

    <t-alert v-if="error" theme="error" :message="error" />
    <div class="audit-table">
      <t-table :data="entries" :columns="columns" :loading="loading" row-key="id" bordered stripe>
        <template #createdAt="{ row }">
          {{ timeFormat.format(new Date(row.createdAt)) }}
        </template>
        <template #ip="{ row }">
          <button v-if="row.ip" type="button" class="ip-filter" @click="searchIp(row.ip)">{{ row.ip }}</button>
          <span v-else class="audit-detail">未获取</span>
        </template>
        <template #account="{ row }">
          <span>{{ row.accountName || row.accountId || '未登录' }}</span>
          <small v-if="row.accountName && row.accountId" class="audit-detail">{{ row.accountId }}</small>
        </template>
        <template #identity="{ row }">
          <span>{{ row.playerName || '—' }}</span>
          <small v-if="row.role" class="audit-detail">{{ roleNames[row.role] || row.role }}</small>
        </template>
        <template #category="{ row }">
          <t-tag variant="light" size="small">{{ categoryNames[row.category] || '其他操作' }}</t-tag>
        </template>
        <template #operation="{ row }">
          <span>{{ row.operation || methodNames[row.method] || row.method }}</span>
          <small class="audit-detail">{{ row.path }}</small>
        </template>
        <template #status="{ row }">
          <t-tag :theme="row.status < 400 ? 'success' : 'danger'" variant="light" size="small">
            {{ row.status < 400 ? '成功' : `失败 ${row.status}` }}
          </t-tag>
        </template>
        <template #empty>暂无符合条件的访问与操作记录</template>
      </t-table>
    </div>

    <div class="audit-pager">
      <t-pagination
        :current="pagination.page"
        :page-size="pagination.pageSize"
        :total="pagination.total"
        :page-size-options="[10, 20, 50, 100]"
        show-jumper
        @current-change="changePage"
        @page-size-change="changePageSize"
      />
    </div>
  </t-card>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { getAccessAudit } from '../../services/api'
import type { AccessAuditEntry } from '../../types/log'

const categoryNames: Record<string, string> = {
  visit: '页面访问', account: '账户操作', player: '选手管理', season: '赛季进度',
  team: '组队与队长', song: '歌曲', training: '训练', performance: '公演与投票',
  elimination: '淘汰', chat: '聊天', notification: '通知', other: '其他操作'
}
const roleNames: Record<string, string> = { admin: '管理员', captain: '队长', player: '队员' }
const methodNames: Record<string, string> = { POST: '提交操作', PUT: '更新', PATCH: '更新', DELETE: '删除' }
const categoryOptions = [
  { value: '', label: '全部分类' },
  ...Object.entries(categoryNames).map(([value, label]) => ({ value, label }))
]
const resultOptions = [
  { value: '', label: '全部结果' }, { value: 'success', label: '成功' }, { value: 'failure', label: '失败' }
]
const columns = [
  { colKey: 'createdAt', title: '时间', width: 155 },
  { colKey: 'ip', title: '访客 IP', width: 145 },
  { colKey: 'account', title: '登录账户（操作人）', width: 170 },
  { colKey: 'identity', title: '当时使用的身份', width: 132 },
  { colKey: 'category', title: '分类', width: 115 },
  { colKey: 'operation', title: '操作 / 页面', width: 260 },
  { colKey: 'status', title: '结果', width: 96 }
]
const timeFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' })
const filters = reactive({ keyword: '', category: '', result: '' })
const appliedFilters = ref({ ...filters })
const pagination = reactive({ page: 1, pageSize: 20, total: 0 })
const entries = ref<AccessAuditEntry[]>([])
const loading = ref(false)
const error = ref('')

let latestRequest = 0
async function loadEntries() {
  const request = ++latestRequest
  loading.value = true
  error.value = ''
  try {
    const data = await getAccessAudit({ page: pagination.page, pageSize: pagination.pageSize, ...appliedFilters.value })
    if (request !== latestRequest) return
    entries.value = data.list
    pagination.total = data.total
  } catch (cause) {
    if (request !== latestRequest) return
    entries.value = []
    pagination.total = 0
    error.value = cause instanceof Error ? cause.message : '加载访问审计失败'
  } finally {
    if (request === latestRequest) loading.value = false
  }
}

function applyFilters() {
  appliedFilters.value = { ...filters, keyword: filters.keyword.trim() }
  pagination.page = 1
  void loadEntries()
}

function searchIp(ip: string) {
  filters.keyword = ip
  applyFilters()
}

function changePage(page: number) {
  pagination.page = page
  void loadEntries()
}

function changePageSize(size: number) {
  pagination.pageSize = size
  changePage(1)
}

onMounted(loadEntries)
</script>

<style lang="scss" scoped>
.audit-filters {
  display: grid;
  grid-template-columns: minmax(240px, 1fr) 150px 120px auto;
  gap: 12px;
  margin-bottom: 16px;
}

.audit-table {
  overflow-x: auto;
}

.audit-detail {
  display: block;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}

.ip-filter {
  padding: 0;
  border: 0;
  color: var(--td-brand-color);
  background: transparent;
  cursor: pointer;
  text-align: left;
  overflow-wrap: anywhere;
}

.audit-pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}

@media (max-width: 768px) {
  .audit-filters {
    grid-template-columns: repeat(2, minmax(0, 1fr));

    > :first-child {
      grid-column: 1 / -1;
    }
  }

  .audit-pager {
    justify-content: flex-start;
    overflow-x: auto;
  }
}
</style>
