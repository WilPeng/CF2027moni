<template>
  <PlayerPhotoBatchDialog :players="players" photo-label="公示照" image-guide="建议使用 9:16 竖图，" :upload="upload" />
</template>

<script setup lang="ts">
import PlayerPhotoBatchDialog from './PlayerPhotoBatchDialog.vue'
import { uploadRevealPortrait } from '../../services/audienceStageService'
import type { User } from '../../types/user'

defineProps<{ players: User[] }>()

async function upload(rows: { playerId: string; file: File }[]) {
  const [row] = rows
  if (row) await uploadRevealPortrait(row.playerId, row.file)
}
</script>
