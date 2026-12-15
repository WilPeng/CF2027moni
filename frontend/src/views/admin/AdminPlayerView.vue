<template>
  <div class="admin-players work-view" data-layout="catalog" data-view="AdminPlayerView">
    <header class="management-heading">
      <h1>选手管理</h1>
    </header>

    <t-alert v-if="loadError" theme="error" :message="loadError">
      <template #operation><t-button size="small" variant="text" @click="loadData">重新加载</t-button></template>
    </t-alert>

    <t-tabs :value="activeTab" @change="changeTab">
      <t-tab-panel value="players" label="参赛选手">
        <section v-if="activeTab === 'players'" class="tab-table" aria-label="参赛选手">
          <div class="table-toolbar">
            <t-input v-model="playerSearch" clearable aria-label="搜索选手" placeholder="搜索姓名、选手 ID 或登录账户" />
            <span class="result-count">{{ filteredPlayers.length }} 位选手</span>
            <div class="toolbar-actions">
              <details class="management-tools">
                <summary>更多操作</summary>
                <div class="tools-menu">
                  <button type="button" @click="exportCSV">导出选手 CSV</button>
                  <button type="button" :disabled="importingCsv" @click="triggerImport">导入选手 CSV</button>
                  <button type="button" @click="downloadCsvTemplate">下载选手 CSV 模板</button>
                  <button type="button" @click="triggerAvatarExport">导出头像压缩包</button>
                  <button type="button" @click="triggerAvatarImport">导入头像压缩包</button>
                  <button type="button" @click="showRandomAttrDialog = true">一键随机属性</button>
                  <button type="button" class="danger-text" @click="handleClearNonAdmin">清空参赛选手</button>
                </div>
              </details>
              <RevealPortraitBatchDialog :players="dataReady ? players : []" />
              <t-button theme="primary" @click="openEditDialog()">新增选手</t-button>
            </div>
          </div>
          <div v-if="focusedPlayer" class="focused-record">
            <span>正在查看选手 {{ playersById.get(focusedPlayer)?.name || focusedPlayer }}</span>
            <t-button variant="text" size="small" @click="changeTab('players')">显示全部选手</t-button>
          </div>

          <t-loading :loading="loading">
            <div class="table-frame" tabindex="0" role="region" aria-label="选手数据表">
              <table>
                <caption class="sr-only">参赛选手与个人属性</caption>
                <thead>
                  <tr><th scope="col">选手</th><th scope="col">登录账户</th>
                    <th scope="col" class="number-cell" :aria-sort="ariaSort('vocal')">
                      <button type="button" class="sort-button" @click="toggleSort('vocal')">
                        Vocal <span class="sort-indicator">{{ sortIndicator('vocal') }}</span>
                      </button>
                    </th>
                    <th scope="col" class="number-cell" :aria-sort="ariaSort('dance')">
                      <button type="button" class="sort-button" @click="toggleSort('dance')">
                        Dance <span class="sort-indicator">{{ sortIndicator('dance') }}</span>
                      </button>
                    </th>
                    <th scope="col" class="number-cell" :aria-sort="ariaSort('charm')">
                      <button type="button" class="sort-button" @click="toggleSort('charm')">
                        Charm <span class="sort-indicator">{{ sortIndicator('charm') }}</span>
                      </button>
                    </th>
                    <th scope="col" class="number-cell" :aria-sort="ariaSort('total')">
                      <button type="button" class="sort-button" @click="toggleSort('total')">
                        属性之和 <span class="sort-indicator">{{ sortIndicator('total') }}</span>
                      </button>
                    </th>
                    <th scope="col">操作</th></tr>
                </thead>
                <tbody>
                  <tr v-for="player in pagedPlayers" :key="player.id">
                    <th scope="row">
                      <div class="player-name-cell">
                        <t-avatar size="32px" :image="getAvatarUrl(player.avatar)">{{ player.name.slice(0, 1) }}</t-avatar>
                        <div class="record-label">
                          <strong>{{ player.name }}</strong>
                          <span class="record-id">{{ player.id }}</span>
                        </div>
                      </div>
                    </th>
                    <td>
                      <router-link v-if="owners.get(player.id)" class="record-link" :to="accountLocation(owners.get(player.id)!.id)">
                        {{ owners.get(player.id)!.name }}
                      </router-link>
                      <span v-else class="muted">未绑定</span>
                    </td>
                    <td class="number-cell">{{ player.attributes?.vocal ?? '—' }}</td>
                    <td class="number-cell">{{ player.attributes?.dance ?? '—' }}</td>
                    <td class="number-cell">{{ player.attributes?.charm ?? '—' }}</td>
                    <td class="number-cell total-cell">{{ attributeTotal(player) }}</td>
                    <td><div class="row-actions">
                      <t-button variant="text" theme="primary" size="small" :disabled="!dataReady" @click="openOwnerDialog(player)">改归属</t-button>
                      <t-button variant="text" size="small" @click="openEditDialog(player)">编辑</t-button>
                      <t-popconfirm content="确定删除这位选手？" theme="danger" @confirm="handleDelete(player)">
                        <t-button variant="text" theme="danger" size="small">删除</t-button>
                      </t-popconfirm>
                    </div></td>
                  </tr>
                  <tr v-if="!pagedPlayers.length && !loading">
                    <td class="empty-row" colspan="7"><span>{{ playerSearch || focusedPlayer ? '没有符合条件的选手' : '暂无参赛选手' }}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </t-loading>
          <t-pagination v-if="filteredPlayers.length > 10" class="table-pagination" v-model="playerPage"
            v-model:page-size="playerPageSize" :total="filteredPlayers.length" :page-size-options="[10, 20, 50]" />
        </section>
      </t-tab-panel>

      <t-tab-panel value="accounts" label="登录账户">
        <section v-if="activeTab === 'accounts'" class="tab-table" aria-label="登录账户">
          <div class="table-toolbar">
            <t-input v-model="accountSearch" clearable aria-label="搜索账户" placeholder="搜索账户名或名下的选手" />
            <span class="result-count">{{ filteredAccounts.length }} 个账户</span>
            <div class="toolbar-actions">
              <t-button theme="primary" :disabled="!dataReady" @click="openAccountEditor()">新增账户</t-button>
            </div>
          </div>
          <div v-if="focusedAccount" class="focused-record">
            <span>正在查看账户 {{ accountsById.get(focusedAccount)?.name || focusedAccount }}</span>
            <t-button variant="text" size="small" @click="changeTab('accounts')">显示全部账户</t-button>
          </div>

          <t-loading :loading="loading">
            <div class="table-frame" tabindex="0" role="region" aria-label="账户数据表">
              <table>
                <caption class="sr-only">登录账户与绑定的参赛选手</caption>
                <thead><tr><th scope="col">账户</th><th scope="col">登录码</th>
                  <th scope="col">控制的选手</th><th scope="col">操作</th></tr></thead>
                <tbody>
                  <tr v-for="account in pagedAccounts" :key="account.id">
                    <th scope="row"><strong>{{ account.name }}</strong></th>
                    <td><code>{{ account.loginCode }}</code></td>
                    <td>
                      <div v-if="account.playerIds.length" class="member-links">
                        <router-link v-for="id in account.playerIds" :key="id" class="record-link member-link"
                          :title="id" :to="playerLocation(id)">{{ playersById.get(id)?.name || id }}</router-link>
                      </div>
                      <span v-else class="muted">未绑定选手</span>
                    </td>
                    <td><div class="row-actions">
                      <t-button variant="text" theme="primary" size="small" :disabled="!dataReady" @click="openAccountEditor(account)">
                        编辑账户与选手
                      </t-button>
                      <t-popconfirm v-if="!account.standalone" content="删除账户会解除名下选手的绑定，比赛记录会保留。" theme="danger"
                        @confirm="removeAccount(account)">
                        <t-button variant="text" theme="danger" size="small">删除</t-button>
                      </t-popconfirm>
                    </div></td>
                  </tr>
                  <tr v-if="!pagedAccounts.length && !loading">
                    <td class="empty-row" colspan="4"><span>{{ accountSearch || focusedAccount ? '没有符合条件的账户' : '暂无登录账户' }}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </t-loading>
          <t-pagination v-if="filteredAccounts.length > 10" class="table-pagination" v-model="accountPage"
            v-model:page-size="accountPageSize" :total="filteredAccounts.length" :page-size-options="[10, 20, 50]" />
        </section>
      </t-tab-panel>
    </t-tabs>

    <input ref="importFileInput" type="file" accept=".csv" hidden @change="handleImportFile" />
    <input ref="avatarExportInput" type="file" accept=".zip" hidden @change="importAvatarsFromZip" />

    <t-dialog v-model:visible="showEditDialog" :header="isEditMode ? '编辑选手' : '新增选手'"
      width="min(560px, calc(100vw - 32px))" :close-on-overlay-click="false"
      :confirm-btn="{ content: '保存', loading: savingPlayer }" @confirm="handleSave">
      <t-form label-align="top">
        <div class="avatar-editor">
          <t-avatar size="52px" :image="getAvatarUrl(editFormData.avatar)">{{ editFormData.name.slice(0, 1) }}</t-avatar>
          <t-button size="small" variant="outline" @click="triggerEditFileInput">上传头像</t-button>
          <t-button v-if="editFormData.avatar" size="small" theme="danger" variant="text" @click="handleDeleteEditAvatar">移除</t-button>
          <input ref="editFileInput" type="file" accept="image/jpeg,image/png,image/gif,image/webp" hidden @change="handleEditFileChange" />
        </div>
        <RevealPortraitEditor v-if="showEditDialog && isEditMode" :key="editFormData.id" :player-id="editFormData.id" />
        <t-form-item label="姓名">
          <t-input v-model="editFormData.name" placeholder="输入选手姓名" />
        </t-form-item>
        <t-form-item v-if="!isEditMode" label="独立登录码" help="可留空，创建后可将选手绑定到登录账户。">
          <t-input v-model="editFormData.loginCode" autocomplete="off" />
        </t-form-item>
        <div class="attribute-editors">
          <t-form-item label="Vocal"><t-input-number v-model="editFormData.attributes.vocal" :min="0" :max="999" /></t-form-item>
          <t-form-item label="Dance"><t-input-number v-model="editFormData.attributes.dance" :min="0" :max="999" /></t-form-item>
          <t-form-item label="Charm"><t-input-number v-model="editFormData.attributes.charm" :min="0" :max="999" /></t-form-item>
        </div>
      </t-form>
    </t-dialog>

    <t-dialog v-model:visible="showOwnerDialog" :header="ownerPlayer ? '更改 ' + ownerPlayer.name + ' 的账户归属' : '更改账户归属'"
      width="min(460px, calc(100vw - 32px))" :close-on-overlay-click="false"
      :confirm-btn="{ content: '保存', loading: savingOwner }" @confirm="saveOwner">
      <t-form label-align="top">
        <t-form-item label="登录账户">
          <t-select v-model="ownerSelection" filterable :disabled="savingOwner">
            <t-option :value="NO_ACCOUNT" label="解除当前绑定" />
            <t-option v-for="account in loginAccounts" :key="account.id" :value="account.id" :label="account.name" />
          </t-select>
        </t-form-item>
      </t-form>
      <t-alert v-if="ownerError" theme="error" :message="ownerError" />
    </t-dialog>

    <LoginAccountEditor v-model:visible="showAccountEditor" :account="editingAccount" :players="players"
      :accounts="loginAccounts" @saved="onAccountSaved" />

    <t-dialog v-model:visible="showRandomAttrDialog" header="一键随机属性"
      :confirm-btn="{ content: '开始随机', loading: randomizing }"
      width="min(420px, calc(100vw - 32px))" @confirm="handleRandomizeAttributes">
      <p class="muted">将重新生成所有参赛选手的 Vocal、Dance 和 Charm。</p>
      <t-form label-width="90px">
        <t-form-item label="最小值"><t-input-number v-model="randomAttrMin" :min="0" :max="999" /></t-form-item>
        <t-form-item label="最大值"><t-input-number v-model="randomAttrMax" :min="0" :max="999" /></t-form-item>
      </t-form>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, h, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Checkbox, DialogPlugin, Input, MessagePlugin } from 'tdesign-vue-next'
import JSZip from 'jszip'
import { saveAs } from 'file-saver'
import {
  batchCreateUsers, clearNonAdminUsers, createUser, deleteAvatar, deleteLoginAccount, deleteUser, getAvatarUrl,
  getLoginAccounts, getUsers, randomizePlayerAttributes, setPlayerLoginAccount, updateUser, uploadAvatar
} from '../../services/api'
import type { LoginAccount, User } from '../../types/user'
import { readPlayerRosterCsv, writePlayerRosterCsv } from '../../utils/playerRosterCsv'
import LoginAccountEditor from '../../components/admin/LoginAccountEditor.vue'
import RevealPortraitBatchDialog from '../../components/admin/RevealPortraitBatchDialog.vue'
import RevealPortraitEditor from '../../components/admin/RevealPortraitEditor.vue'

const route = useRoute()
const router = useRouter()
const activeTab = computed(() => route.query.tab === 'accounts' ? 'accounts' : 'players')
const focusedPlayer = computed(() => typeof route.query.player === 'string' ? route.query.player : '')
const focusedAccount = computed(() => typeof route.query.account === 'string' ? route.query.account : '')
const players = ref<User[]>([])
const loginAccounts = ref<LoginAccount[]>([])
const loading = ref(false)
const loadError = ref('')
const dataReady = computed(() => !loading.value && !loadError.value)
const playerSearch = ref('')
const accountSearch = ref('')
const playerPage = ref(1)
const accountPage = ref(1)
const playerPageSize = ref(20)
const accountPageSize = ref(20)
const playersById = computed(() => new Map(players.value.map(player => [player.id, player])))
const accountsById = computed(() => new Map(loginAccounts.value.map(account => [account.id, account])))
const owners = computed(() => new Map(loginAccounts.value.flatMap(account => account.playerIds.map(id => [id, account] as const))))

const filteredPlayers = computed(() => {
  if (focusedPlayer.value) return players.value.filter(player => player.id === focusedPlayer.value)
  const term = playerSearch.value.trim().toLowerCase()
  return players.value.filter(player => [player.name, player.id, owners.value.get(player.id)?.name]
    .some(field => field?.toLowerCase().includes(term)))
})
const filteredAccounts = computed(() => {
  if (focusedAccount.value) return loginAccounts.value.filter(account => account.id === focusedAccount.value)
  const term = accountSearch.value.trim().toLowerCase()
  return loginAccounts.value.filter(account => [account.name, ...account.playerIds.flatMap(id => [id, playersById.value.get(id)?.name])]
    .some(field => field?.toLowerCase().includes(term)))
})
type PlayerSortKey = 'vocal' | 'dance' | 'charm' | 'total'
const playerSortKey = ref<PlayerSortKey | null>(null)
const playerSortOrder = ref<'asc' | 'desc'>('desc')
function attributeTotal(player: User): number {
  const attributes = player.attributes
  return (attributes?.vocal ?? 0) + (attributes?.dance ?? 0) + (attributes?.charm ?? 0)
}
function attributeValue(player: User, key: PlayerSortKey): number {
  if (key === 'total') return attributeTotal(player)
  return Number(player.attributes?.[key] ?? 0)
}
const sortedPlayers = computed(() => {
  const key = playerSortKey.value
  if (!key) return filteredPlayers.value
  const direction = playerSortOrder.value === 'asc' ? 1 : -1
  return [...filteredPlayers.value].sort((a, b) => {
    const difference = attributeValue(a, key) - attributeValue(b, key)
    return difference !== 0 ? difference * direction : a.name.localeCompare(b.name, 'zh-CN')
  })
})
function toggleSort(key: PlayerSortKey) {
  if (playerSortKey.value !== key) {
    playerSortKey.value = key
    playerSortOrder.value = 'desc'
    return
  }
  if (playerSortOrder.value === 'desc') {
    playerSortOrder.value = 'asc'
    return
  }
  // 第三次点击恢复默认顺序
  playerSortKey.value = null
  playerSortOrder.value = 'desc'
}
function ariaSort(key: PlayerSortKey): 'ascending' | 'descending' | 'none' {
  if (playerSortKey.value !== key) return 'none'
  return playerSortOrder.value === 'asc' ? 'ascending' : 'descending'
}
function sortIndicator(key: PlayerSortKey): string {
  if (playerSortKey.value !== key) return '↕'
  return playerSortOrder.value === 'asc' ? '↑' : '↓'
}
const pagedPlayers = computed(() => sortedPlayers.value.slice((playerPage.value - 1) * playerPageSize.value, playerPage.value * playerPageSize.value))
const pagedAccounts = computed(() => filteredAccounts.value.slice((accountPage.value - 1) * accountPageSize.value, accountPage.value * accountPageSize.value))
watch([playerSearch, focusedPlayer], () => { playerPage.value = 1 })
watch([playerSortKey, playerSortOrder], () => { playerPage.value = 1 })
watch([accountSearch, focusedAccount], () => { accountPage.value = 1 })
watch([filteredPlayers, playerPageSize], () => {
  playerPage.value = Math.min(playerPage.value, Math.max(1, Math.ceil(filteredPlayers.value.length / playerPageSize.value)))
})
watch([filteredAccounts, accountPageSize], () => {
  accountPage.value = Math.min(accountPage.value, Math.max(1, Math.ceil(filteredAccounts.value.length / accountPageSize.value)))
})

function changeTab(tab: string | number) {
  if (tab === 'players') playerSearch.value = ''
  else accountSearch.value = ''
  void router.push({ query: tab === 'accounts' ? { tab } : {} })
}

function playerLocation(id: string) {
  return { query: { player: id } }
}

function accountLocation(id: string) {
  return { query: { tab: 'accounts', account: id } }
}

async function fetchRoster() {
  const first = await getUsers({ page: 1, pageSize: 1000 })
  const roster = [...first.list]
  for (let page = 2; page <= Math.ceil(first.total / first.pageSize); page++) {
    roster.push(...(await getUsers({ page, pageSize: first.pageSize })).list)
  }
  return roster
}

let loadRequest = 0
async function loadData() {
  const request = ++loadRequest
  loading.value = true
  loadError.value = ''
  try {
    const [roster, accounts] = await Promise.all([fetchRoster(), getLoginAccounts()])
    if (request !== loadRequest) return
    players.value = roster.filter(user => user.role === 'player' || user.role === 'captain')
    loginAccounts.value = [...accounts].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  } catch (reason) {
    if (request === loadRequest) loadError.value = reason instanceof Error ? reason.message : '加载选手管理失败'
  } finally {
    if (request === loadRequest) loading.value = false
  }
}

const showAccountEditor = ref(false)
const editingAccount = ref<LoginAccount | null>(null)
function openAccountEditor(account?: LoginAccount) {
  editingAccount.value = account ?? null
  showAccountEditor.value = true
}

async function onAccountSaved() {
  MessagePlugin.success('账户和选手归属已保存')
  await loadData()
}

async function removeAccount(account: LoginAccount) {
  try {
    await deleteLoginAccount(account.id)
    if (focusedAccount.value === account.id) changeTab('accounts')
    MessagePlugin.success('登录账户已删除')
    await loadData()
  } catch (reason) {
    MessagePlugin.error(reason instanceof Error ? reason.message : '删除账户失败')
  }
}

const NO_ACCOUNT = '__unassigned__'
const showOwnerDialog = ref(false)
const ownerPlayer = ref<User | null>(null)
const ownerSelection = ref(NO_ACCOUNT)
const previousOwner = ref<string | null>(null)
const savingOwner = ref(false)
const ownerError = ref('')

function openOwnerDialog(player: User) {
  ownerPlayer.value = player
  previousOwner.value = owners.value.get(player.id)?.id ?? null
  ownerSelection.value = previousOwner.value ?? NO_ACCOUNT
  ownerError.value = ''
  showOwnerDialog.value = true
}

async function saveOwner() {
  if (!ownerPlayer.value || savingOwner.value) return
  const accountId = ownerSelection.value === NO_ACCOUNT ? null : ownerSelection.value
  if (accountId === previousOwner.value) {
    showOwnerDialog.value = false
    return
  }
  savingOwner.value = true
  ownerError.value = ''
  try {
    await setPlayerLoginAccount(ownerPlayer.value.id, accountId, previousOwner.value)
    showOwnerDialog.value = false
    MessagePlugin.success('选手账户归属已更新')
    await loadData()
  } catch (reason) {
    ownerError.value = reason instanceof Error ? reason.message : '更新归属失败'
  } finally {
    savingOwner.value = false
  }
}

const showEditDialog = ref(false)
const savingPlayer = ref(false)
const isEditMode = computed(() => Boolean(editFormData.id))
const editFormData = reactive({
  id: '', name: '', loginCode: '', avatar: null as string | null,
  attributes: { vocal: 30, dance: 30, charm: 30 }
})
const editFileInput = ref<HTMLInputElement | null>(null)
const importFileInput = ref<HTMLInputElement | null>(null)
const importingCsv = ref(false)
const avatarExportInput = ref<HTMLInputElement | null>(null)
const pendingAvatar = ref<File | null>(null)

function openEditDialog(player?: User) {
  editFormData.id = player?.id ?? ''
  editFormData.name = player?.name ?? ''
  editFormData.loginCode = ''
  editFormData.avatar = player?.avatar ?? null
  editFormData.attributes = {
    vocal: player?.attributes?.vocal ?? 30,
    dance: player?.attributes?.dance ?? 30,
    charm: player?.attributes?.charm ?? 30
  }
  pendingAvatar.value = null
  showEditDialog.value = true
}

function triggerEditFileInput() {
  editFileInput.value?.click()
}

async function handleEditFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
    MessagePlugin.error('请选择 5 MB 以内的 JPG、PNG、GIF 或 WebP 图片')
    return
  }
  try {
    if (editFormData.id) {
      editFormData.avatar = (await uploadAvatar(editFormData.id, file)).avatar
      await loadData()
    } else {
      pendingAvatar.value = file
      const reader = new FileReader()
      reader.onload = () => {
        if (pendingAvatar.value === file && typeof reader.result === 'string') editFormData.avatar = reader.result
      }
      reader.readAsDataURL(file)
    }
  } catch (reason) {
    MessagePlugin.error(reason instanceof Error ? reason.message : '上传头像失败')
  }
}

async function handleDeleteEditAvatar() {
  try {
    if (editFormData.id) {
      await deleteAvatar(editFormData.id)
      await loadData()
    }
    pendingAvatar.value = null
    editFormData.avatar = null
  } catch (reason) {
    MessagePlugin.error(reason instanceof Error ? reason.message : '移除头像失败')
  }
}

async function handleSave() {
  if (savingPlayer.value) return
  const name = editFormData.name.trim()
  if (!name) {
    MessagePlugin.error('请输入选手姓名')
    return
  }
  savingPlayer.value = true
  try {
    const data = { name, attributes: editFormData.attributes }
    if (editFormData.id) {
      await updateUser({ id: editFormData.id, ...data })
    } else {
      const player = await createUser({ ...data, loginCode: editFormData.loginCode.trim() })
      if (pendingAvatar.value) {
        try {
          await uploadAvatar(player.id, pendingAvatar.value)
        } catch {
          MessagePlugin.warning('选手已创建，头像上传失败')
        }
      }
    }
    showEditDialog.value = false
    MessagePlugin.success('选手资料已保存')
    await loadData()
  } catch (reason) {
    MessagePlugin.error(reason instanceof Error ? reason.message : '保存选手失败')
  } finally {
    savingPlayer.value = false
  }
}

async function handleDelete(player: User) {
  try {
    await deleteUser(player.id)
    if (focusedPlayer.value === player.id) changeTab('players')
    MessagePlugin.success('选手已删除')
    await loadData()
  } catch (reason) {
    MessagePlugin.error(reason instanceof Error ? reason.message : '删除选手失败')
  }
}

const showRandomAttrDialog = ref(false)
const randomAttrMin = ref(30)
const randomAttrMax = ref(80)
const randomizing = ref(false)

async function handleRandomizeAttributes() {
  const min = Number(randomAttrMin.value)
  const max = Number(randomAttrMax.value)
  if (randomizing.value) return
  if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
    MessagePlugin.error('最小值须小于或等于最大值')
    return
  }
  randomizing.value = true
  try {
    const result = await randomizePlayerAttributes(min, max)
    MessagePlugin.success('已随机更新 ' + result.count + ' 位选手的属性')
    showRandomAttrDialog.value = false
    await loadData()
  } catch (reason) {
    MessagePlugin.error(reason instanceof Error ? reason.message : '随机属性失败')
  } finally {
    randomizing.value = false
  }
}

// ===== 导入导出 =====
function exportCSV() {
  // 弹出文件名输入框
  const defaultName = `选手数据_${new Date().toLocaleDateString('zh-CN').replace(/\//g, '-')}`
  const inputRef = { value: defaultName }
  const dialog = DialogPlugin({
    header: '导出选手 CSV',
    body: () => h('div', { style: 'padding: 8px 0' }, [
      h('p', { style: 'margin: 0 0 12px 0; color: var(--text-secondary); font-size: 14px' }, '请输入导出文件名：'),
      h(Input, {
        modelValue: inputRef.value,
        'onUpdate:modelValue': (v: string) => { inputRef.value = v },
        placeholder: '输入文件名',
        clearable: true,
        style: 'width: 100%'
      })
    ]),
    confirmBtn: '确认导出',
    cancelBtn: '取消',
    onConfirm: async () => {
      dialog.hide()
      const fileName = inputRef.value.trim() || defaultName

      const loading = MessagePlugin.loading('正在获取全部选手数据...')
      try {
        const [roster, accounts] = await Promise.all([fetchRoster(), getLoginAccounts()])
        const contestants = roster.filter(user => user.role === 'player' || user.role === 'captain')
        saveAs(new Blob([writePlayerRosterCsv(contestants, accounts)], { type: 'text/csv;charset=utf-8' }), `${fileName}.csv`)
        MessagePlugin.success(`已导出 ${contestants.length} 位选手`)
      } catch (reason) {
        MessagePlugin.error(reason instanceof Error ? reason.message : '导出选手失败')
      } finally {
        MessagePlugin.close(loading)
      }
    },
    onCancel: () => { dialog.hide() }
  })
}

function downloadCsvTemplate() {
  saveAs(new Blob([writePlayerRosterCsv()], { type: 'text/csv;charset=utf-8' }), '选手名单模板.csv')
}

function triggerImport() {
  importFileInput.value?.click()
}

function csvIssues(errors: string[]) {
  return h('ul', { style: 'max-height: 200px; overflow: auto' }, errors.map(error => h('li', error)))
}

async function handleImportFile(e: Event) {
  const target = e.target as HTMLInputElement
  const file = target.files?.[0]
  target.value = ''
  if (!file || importingCsv.value) return

  importingCsv.value = true
  try {
    const [buffer, accounts] = await Promise.all([file.arrayBuffer(), getLoginAccounts()])
    let source: string
    try {
      source = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
    } catch {
      source = new TextDecoder('gbk').decode(buffer)
    }
    const { entries, errors } = readPlayerRosterCsv(source, accounts)

    if (!entries.length) {
      DialogPlugin.alert({ header: '没有有效的选手数据可导入', body: () => csvIssues(errors) })
      return
    }

    const overwriteMode = ref(false)
    const overwriteBlocked = errors.length > 0 || entries.some(entry => entry.account?.standalone)
    const confirmDlg = DialogPlugin.confirm({
      header: '确认导入',
      body: () => h('div', { style: 'padding: 8px 0' }, [
        h('p', `将新增 ${entries.length} 位选手${errors.length ? `，跳过 ${errors.length} 条记录` : ''}。`),
        errors.length ? csvIssues(errors) : null,
        overwriteBlocked
          ? h('p', '覆盖导入要求所有记录有效，且账户归属仅引用现有的非独立登录账户。')
          : h(Checkbox, {
            modelValue: overwriteMode.value,
            'onUpdate:modelValue': (v: boolean) => { overwriteMode.value = v }
          }, () => '覆盖名单，删除并重建全部选手')
      ]),
      confirmBtn: '确认导入',
      onConfirm: async () => {
        if (importingCsv.value) return
        importingCsv.value = true
        confirmDlg.hide()
        const progress = MessagePlugin.loading(overwriteMode.value ? '正在覆盖选手名单…' : '正在导入选手…')
        try {
          if (overwriteMode.value) {
            const [roster, currentAccounts] = await Promise.all([fetchRoster(), getLoginAccounts()])
            const managedAccounts = currentAccounts.filter(account => !account.standalone)
            const managedIds = new Set(managedAccounts.map(account => account.id))
            const reservedCodes = new Set([
              ...managedAccounts.map(account => account.loginCode),
              ...roster.filter(user => user.role === 'admin').map(user => user.loginCode)
            ])
            for (const { record, player, account } of entries) {
              if (account && !managedIds.has(account.id)) throw new Error(`第 ${record} 条选手记录的登录账户已变更，请重新导入`)
              if (player.loginCode && reservedCodes.has(player.loginCode)) {
                throw new Error(`第 ${record} 条选手记录的独立登录码已被现有账户使用`)
              }
            }
            await clearNonAdminUsers()
          }

          const result = await batchCreateUsers(entries.map(entry => entry.player))
          const failed = new Map(result.errors.map(error => [error.index, error.error]))
          const issues: string[] = []
          let createdIndex = 0
          for (const [index, entry] of entries.entries()) {
            if (failed.has(index)) {
              issues.push(`第 ${entry.record} 条选手记录创建失败：${failed.get(index)}`)
              continue
            }
            const player = result.created[createdIndex++]
            if (entry.account) {
              try {
                await setPlayerLoginAccount(player.id, entry.account.id, null)
              } catch (reason) {
                issues.push(`第 ${entry.record} 条记录的选手已创建，账户绑定失败：${reason instanceof Error ? reason.message : '未知错误'}`)
              }
            }
          }
          if (issues.length) {
            DialogPlugin.alert({ header: `已创建 ${result.successCount} 位选手，${issues.length} 条记录需处理`, body: () => csvIssues(issues) })
          } else {
            MessagePlugin.success(`已导入 ${result.successCount} 位选手`)
          }
        } catch (reason) {
          MessagePlugin.error(reason instanceof Error ? reason.message : '导入失败')
        } finally {
          MessagePlugin.close(progress)
          await loadData()
          importingCsv.value = false
        }
      }
    })
  } catch (reason) {
    MessagePlugin.error(reason instanceof Error ? reason.message : '读取 CSV 文件失败')
  } finally {
    importingCsv.value = false
  }
}

async function handleClearNonAdmin() {
  const confirmDlg = DialogPlugin.confirm({
    header: '确认清空',
    body: '确定要删除所有非管理员玩家吗？此操作不可恢复！',
    confirmBtn: '确认清空',
    theme: 'danger',
    onConfirm: async () => {
      confirmDlg.hide()
      try {
        const loading = MessagePlugin.loading('正在清空所有玩家...')
        const result = await clearNonAdminUsers()
        MessagePlugin.close(loading)
        MessagePlugin.success(`已清空 ${result.deletedCount} 个非管理员玩家`)
        await loadData()
      } catch (err: any) {
        MessagePlugin.error(err.message || '清空失败')
      }
    }
  })
}

// ===== 头像批量导出/导入 =====

async function exportAvatarsToZip() {
  try {
    const loading = MessagePlugin.loading('正在获取所有选手数据...')
    const allUsers = (await fetchRoster()).filter(user => user.role !== 'admin')
    MessagePlugin.close(loading)
    
    const usersWithAvatar = allUsers.filter((u: any) => u.avatar)
    if (usersWithAvatar.length === 0) {
      MessagePlugin.warning('没有带头像的选手')
      return
    }

    const zip = new JSZip()
    let successCount = 0
    let failCount = 0

    for (const user of usersWithAvatar) {
      try {
        const avatarUrl = getAvatarUrl(user.avatar)
        if (!avatarUrl) continue

        const response = await fetch(avatarUrl)
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const blob = await response.blob()
        
        const ext = (user.avatar || '').split('.').pop() || 'jpg'
        const fileName = `${user.loginCode ? `${user.loginCode}_${user.name}` : user.id}.${ext}`
        zip.file(fileName, blob)
        successCount++
      } catch (e) {
        failCount++
        console.warn(`Failed to fetch avatar for ${user.name}:`, e)
      }
    }

    if (successCount === 0) {
      MessagePlugin.error('没有成功获取任何头像')
      return
    }

    const loading2 = MessagePlugin.loading('正在生成 ZIP 文件...')
    const content = await zip.generateAsync({ type: 'blob' })
    MessagePlugin.close(loading2)

    const dateStr = new Date().toLocaleDateString('zh-CN').replace(/\//g, '-')
    saveAs(content, `avatars_${dateStr}.zip`)
    
    MessagePlugin.success(`导出完成：成功 ${successCount} 个${failCount ? `，失败 ${failCount} 个` : ''}`)
  } catch (err: any) {
    MessagePlugin.error('导出失败: ' + (err.message || '未知错误'))
  }
}

async function importAvatarsFromZip(e: Event) {
  const target = e.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return

  if (!file.name.endsWith('.zip')) {
    MessagePlugin.error('请上传 .zip 格式文件')
    target.value = ''
    return
  }

  try {
    const loading = MessagePlugin.loading('正在读取 ZIP 文件...')
    const zip = await JSZip.loadAsync(file)
    MessagePlugin.close(loading)

    const files = Object.keys(zip.files).filter(name => !zip.files[name].dir)
    if (files.length === 0) {
      MessagePlugin.warning('ZIP 文件为空')
      target.value = ''
      return
    }

    // 获取所有选手建立映射
    const allUsers = (await fetchRoster()).filter(user => user.role !== 'admin')
    const userByLoginCode = new Map(allUsers.filter(u => u.loginCode).map(u => [u.loginCode, u]))
    const userById = new Map(allUsers.map((u: any) => [u.id, u]))

    let successCount = 0
    let failCount = 0
    const errors: string[] = []

    const loading2 = MessagePlugin.loading(`正在上传 ${files.length} 个头像...`)
    for (const fileName of files) {
      const zipEntry = zip.files[fileName]
      if (!zipEntry || zipEntry.dir) continue

      try {
        // 从文件名解析 loginCode 或 userId
        // 格式: loginCode_name.ext 或 userId.ext
        const baseName = fileName.substring(0, fileName.lastIndexOf('.'))
        let user: any = null

        // 尝试按 loginCode 匹配（下划线前部分）
        const loginCodeFromFile = baseName.split('_')[0]
        if (userById.has(baseName)) {
          user = userById.get(baseName)
        } else if (userByLoginCode.has(loginCodeFromFile)) {
          user = userByLoginCode.get(loginCodeFromFile)
        } else {
          // 尝试模糊匹配
          const possibleUser = allUsers.find((u: any) => 
            u.name === baseName || 
            u.loginCode === baseName ||
            (u.loginCode && baseName.includes(u.loginCode))
          )
          if (possibleUser) user = possibleUser
        }

        if (!user) {
          errors.push(`${fileName}: 未找到匹配的选手`)
          failCount++
          continue
        }

        const blob = await zipEntry.async('blob')
        const newFile = new File([blob], fileName, { type: blob.type || 'image/jpeg' })
        
        await uploadAvatar(user.id, newFile)
        successCount++
      } catch (e: any) {
        failCount++
        errors.push(`${fileName}: ${e.message || '上传失败'}`)
      }
    }
    MessagePlugin.close(loading2)

    await loadData()
    
    let msg = `导入完成：成功 ${successCount} 个${failCount ? `，失败 ${failCount} 个` : ''}`
    if (failCount > 0) {
      msg += '\n失败详情：' + errors.slice(0, 5).join('; ') + (errors.length > 5 ? '...' : '')
    }
    MessagePlugin[failCount > 0 ? 'warning' : 'success'](msg)
  } catch (err: any) {
    MessagePlugin.error('导入失败: ' + (err.message || '未知错误'))
  } finally {
    target.value = ''
  }
}

function triggerAvatarExport() {
  exportAvatarsToZip()
}

function triggerAvatarImport() {
  avatarExportInput.value?.click()
}

onMounted(loadData)
</script>

<style scoped>
.admin-players { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.management-heading h1 { margin: 0; color: var(--ink); font-size: clamp(1.65rem, 2.7vw, 2.45rem); letter-spacing: -.045em; }
.admin-players :deep(.t-tabs) { background: transparent; }
.tab-table { padding: 14px 0 0; }
.table-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin: 0 0 14px; }
.table-toolbar > .t-input__wrap { width: min(100%, 340px); }
.result-count, .muted, .record-id { color: var(--td-text-color-secondary); }
.result-count { font-size: 13px; white-space: nowrap; }
.toolbar-actions { margin-inline-start: auto; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.management-tools { position: relative; }
.management-tools summary { cursor: pointer; border: 1px solid var(--button-border); border-radius: 6px; padding: 6px 10px; white-space: nowrap; }
.tools-menu { position: absolute; z-index: 4; top: calc(100% + 6px); right: 0; display: grid; gap: 4px; min-width: max-content; padding: 5px; background: var(--td-bg-color-container); color: var(--td-text-color-primary); border: 1px solid var(--td-component-stroke); border-radius: 8px; box-shadow: var(--td-shadow-2); }
.tools-menu button { text-align: left; padding: 8px 10px; border: 1px solid var(--button-border); border-radius: 4px; background: transparent; color: inherit; cursor: pointer; }
.tools-menu button:hover { border-color: var(--accent); background: var(--td-bg-color-container-hover); }
.tools-menu .danger-text { color: var(--td-error-color); }
.focused-record { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 6px 12px; margin: 0 0 12px; border-radius: 6px; background: var(--td-brand-color-light); color: var(--td-text-color-primary); font-size: 13px; }
.table-frame { max-width: 100%; overflow-x: auto; border: 1px solid var(--td-component-stroke); border-radius: 10px; background: var(--td-bg-color-container); }
table { width: 100%; min-width: 760px; border-collapse: collapse; text-align: left; color: var(--td-text-color-primary); }
thead { background: var(--td-bg-color-secondarycontainer); color: var(--td-text-color-secondary); }
th, td { padding: 12px 14px; border-bottom: 1px solid var(--td-component-stroke); font-size: 14px; }
tbody tr:last-child > * { border-bottom: 0; }
tbody tr:hover { background: var(--td-bg-color-container-hover); }
.number-cell { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.sort-button { display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: none; color: inherit; font: inherit; font-weight: 600; cursor: pointer; }
.sort-button:hover { color: var(--td-brand-color); }
.sort-indicator { width: 1em; color: var(--td-text-color-placeholder); font-size: 11px; }
th[aria-sort='ascending'] .sort-indicator, th[aria-sort='descending'] .sort-indicator { color: var(--td-brand-color); }
.total-cell { font-weight: 600; }
.player-name-cell, .avatar-editor { display: flex; align-items: center; gap: 10px; }
.record-label { display: grid; gap: 2px; min-width: 0; }
.record-id { font-size: 11px; font-weight: 400; overflow-wrap: anywhere; max-width: 250px; }
.record-link { color: var(--td-brand-color); text-underline-offset: 3px; }
.record-link:hover, .record-link:focus-visible { text-decoration: underline; }
.member-links, .row-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.member-links { gap: 6px; }
.member-link { border-radius: 4px; padding: 2px 6px; background: var(--td-brand-color-light); }
.empty-row { text-align: center; color: var(--td-text-color-secondary); padding: 36px 12px; }
.table-pagination { margin-top: 12px; }
.avatar-editor { margin-bottom: 16px; }
.attribute-editors { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.attribute-editors :deep(.t-input-number) { width: 100%; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (max-width: 600px) {
  .toolbar-actions { margin-inline-start: 0; }
  .table-toolbar > .t-input__wrap { width: 100%; }
  .tools-menu { left: 0; right: auto; }
  .attribute-editors { grid-template-columns: minmax(0, 1fr); }
  .empty-row { text-align: left; }
  .empty-row span { position: sticky; left: 12px; }
}
</style>
