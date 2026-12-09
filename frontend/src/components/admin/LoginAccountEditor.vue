<template>
  <t-dialog :visible="visible" :header="account ? '编辑登录账户' : '新增登录账户'"
    width="min(560px, calc(100vw - 32px))" :close-on-overlay-click="false"
    :confirm-btn="{ content: '保存', loading: saving }" @confirm="save" @update:visible="setVisible">
    <t-form label-align="top">
      <t-form-item label="账户名称">
        <t-input v-model="name" placeholder="输入实际玩家的名称" :disabled="saving" />
      </t-form-item>
      <t-form-item label="登录码">
        <t-input v-model="loginCode" autocomplete="off" :disabled="saving" />
      </t-form-item>
      <t-form-item label="控制的参赛选手" help="登录时默认进入名单中的第一个参赛身份。">
        <t-select v-model="playerIds" multiple filterable placeholder="搜索姓名或选手 ID" :disabled="saving">
          <t-option v-for="player in players" :key="player.id" :value="player.id" :label="playerLabel(player)" />
        </t-select>
      </t-form-item>
    </t-form>
    <t-alert v-if="transferred.length" theme="warning"
      :message="`保存后，这些选手将转入本账户：${transferred.join('、')}`" />
    <t-alert v-if="error" theme="error" :message="error" />
  </t-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { saveLoginAccount } from '../../services/api'
import type { LoginAccount, User } from '../../types/user'

const props = defineProps<{
  visible: boolean
  account: LoginAccount | null
  players: User[]
  accounts: LoginAccount[]
}>()
const emit = defineEmits<{ 'update:visible': [visible: boolean]; saved: [account: LoginAccount] }>()
const name = ref('')
const loginCode = ref('')
const playerIds = ref<string[]>([])
const saving = ref(false)
const error = ref('')

const names = computed(() => new Map(props.players.map(player => [player.id, player.name])))
const owners = computed(() => new Map(props.accounts.flatMap(account => account.playerIds.map(id => [id, account] as const))))
const transferred = computed(() => playerIds.value.flatMap(id => {
  const owner = owners.value.get(id)
  return owner && owner.id !== props.account?.id ? [`${names.value.get(id) || id}（${owner.name}）`] : []
}))

watch(() => props.visible, visible => {
  if (!visible) return
  name.value = props.account?.name || ''
  loginCode.value = props.account?.loginCode || ''
  playerIds.value = [...(props.account?.playerIds || [])]
  error.value = ''
})

function playerLabel(player: User) {
  return `${player.name} · ${player.id}`
}

function setVisible(visible: boolean) {
  if (!saving.value) emit('update:visible', visible)
}

async function save() {
  if (saving.value) return
  error.value = ''
  if (!name.value.trim() || !loginCode.value.trim()) {
    error.value = '请填写账户名称和登录码'
    return
  }
  saving.value = true
  try {
    const account = await saveLoginAccount({
      id: props.account?.id, name: name.value.trim(), loginCode: loginCode.value.trim(),
      playerIds: playerIds.value, transfer: true
    })
    emit('saved', account)
    emit('update:visible', false)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : '保存账户失败'
  } finally {
    saving.value = false
  }
}
</script>
