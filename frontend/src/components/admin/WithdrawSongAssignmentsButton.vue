<template>
  <t-button theme="danger" variant="outline" :loading="withdrawing" :disabled="disabled" @click="confirmWithdrawal">
    撤回全部分配
  </t-button>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import { withdrawSongAssignments } from '../../services/songBallotService'

const props = defineProps<{ roundId: string; disabled?: boolean }>()
const emit = defineEmits<{ withdrawn: [] }>()
const withdrawing = ref(false)

function confirmWithdrawal() {
  const roundId = props.roundId
  const dialog = DialogPlugin.confirm({
    header: '撤回本轮全部歌曲分配',
    body: '本轮所有已分配的曲目和舞台席位将撤回，候选曲目将保留。已产生分配的选歌决策将清除，可重新开放选歌。',
    theme: 'warning',
    confirmBtn: { content: '撤回全部分配', theme: 'danger' },
    onConfirm: () => {
      dialog.destroy()
      if (roundId === props.roundId) void withdraw(roundId)
    },
    onClose: () => dialog.destroy()
  })
}

async function withdraw(roundId: string) {
  if (withdrawing.value || props.disabled) return
  withdrawing.value = true
  try {
    const { withdrawn } = await withdrawSongAssignments(roundId)
    if (withdrawn) MessagePlugin.success('已撤回本轮全部歌曲分配')
    else MessagePlugin.info('本轮暂无歌曲分配可撤回')
    if (roundId === props.roundId) emit('withdrawn')
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '撤回歌曲分配失败')
  } finally {
    withdrawing.value = false
  }
}
</script>
