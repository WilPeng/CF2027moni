<template>
  <t-button theme="danger" variant="outline" :loading="withdrawing" :disabled="disabled" @click="confirmWithdrawal">
    {{ kind ? '撤回本场分配' : '撤回全部分配' }}
  </t-button>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import { withdrawSongAssignments } from '../../services/songBallotService'
import type { BallotKind } from '../../services/songBallotService'
import { showLabels } from '../../types/showFormat'

const props = defineProps<{ roundId: string; disabled?: boolean; kind?: BallotKind; kinds?: BallotKind[]; sessionId?: string }>()
const emit = defineEmits<{ withdrawn: [] }>()
const withdrawing = ref(false)

function confirmWithdrawal() {
  const roundId = props.roundId
  const kind = props.kind
  const sessionId = props.sessionId
  const shows = (props.kinds ?? (kind ? [kind] : [])).map(item => showLabels[item]).join('、')
  const dialog = DialogPlugin.confirm({
    header: kind ? `撤回${shows}歌曲分配` : '撤回本轮全部歌曲分配',
    body: `${kind ? shows : '本轮所有'}已分配的曲目和舞台席位将撤回，候选曲目将保留。已产生分配的选歌决策将清除，可重新开放选歌。`,
    theme: 'warning',
    confirmBtn: { content: kind ? '撤回本场分配' : '撤回全部分配', theme: 'danger' },
    onConfirm: () => {
      dialog.destroy()
      if (roundId === props.roundId) void withdraw(roundId, kind, sessionId)
    },
    onClose: () => dialog.destroy()
  })
}

async function withdraw(roundId: string, kind?: BallotKind, sessionId?: string) {
  if (withdrawing.value || props.disabled) return
  withdrawing.value = true
  try {
    const { withdrawn } = await withdrawSongAssignments(roundId, kind, sessionId)
    if (withdrawn) MessagePlugin.success(kind ? '已撤回本场歌曲分配' : '已撤回本轮全部歌曲分配')
    else MessagePlugin.info(kind ? '本场暂无歌曲分配可撤回' : '本轮暂无歌曲分配可撤回')
    if (roundId === props.roundId) emit('withdrawn')
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '撤回歌曲分配失败')
  } finally {
    withdrawing.value = false
  }
}
</script>
