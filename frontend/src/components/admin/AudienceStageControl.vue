<template>
  <div class="stage-control">
    <AudienceStageBoard v-if="stage" :state="stage" :round-id="roundId">
      <t-button v-if="nextPlayer" theme="primary" :loading="busy" @click="publishNext">
        公布 {{ nextPlayer.playerName }}
      </t-button>
    </AudienceStageBoard>
    <template v-else-if="!released">
      <p v-if="!publishAllowed">公布公演总榜后即可开启舞台。</p>
      <t-loading v-else-if="loading" text="正在读取上台名单…" />
      <template v-else-if="preview.players.length">
        <AudienceStageBoard :state="preview" :round-id="roundId" preview />
        <div class="stage-config">
          <label for="stage-farewell">暂别舞台选手</label>
          <t-select id="stage-farewell" v-model="farewellIds" multiple clearable filterable
            placeholder="不选则为全员安全" :disabled="busy">
            <t-option v-for="player in players" :key="player.playerId" :value="player.playerId" :label="player.playerName" />
          </t-select>
          <p>从左到右逐位公布，选中的选手排在最后。这里设置的是大屏文案，正式淘汰仍在淘汰工作台处理。</p>
          <t-button theme="primary" :disabled="disabled || busy" @click="confirmOpen = true">开启舞台揭晓</t-button>
          <t-button variant="outline" :disabled="busy" @click="refresh">刷新名单</t-button>
        </div>
      </template>
      <template v-else>
        <p v-if="!error">本轮没有安全团以外的上台选手。</p>
        <t-button v-if="publishAllowed" variant="outline" @click="refresh">刷新名单</t-button>
      </template>
    </template>
    <p v-else>本轮喜爱度已完成揭晓。</p>
    <p v-if="error" class="stage-error" role="alert">{{ error }}</p>

    <t-dialog v-model:visible="confirmOpen" header="开启舞台揭晓"
      :confirm-btn="{ content: '开启舞台', loading: busy, disabled }" @confirm="open">
      <p>开启后，选手会看到 {{ players.length }} 人的舞台阵容。每次公布一位，开场时所有人均显示「待揭晓」。</p>
      <p v-if="farewellIds.length">暂别舞台名单为 {{ farewellNames }}。</p>
      <p v-else>本场所有上台选手将依次公布为「安全」。</p>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AudienceStageBoard from '../common/AudienceStageBoard.vue'
import { getAudienceStagePreview, runAudienceStage } from '../../services/audienceStageService'
import { useSfRefresh } from '../../composables/useSfRefresh'
import type { AudienceRevealState, AudienceStagePlayer, AudienceStageState } from '../../types/performance'

const props = defineProps<{
  roundId: string
  stage?: AudienceStageState
  publishAllowed: boolean
  released: boolean
  disabled: boolean
}>()
const emit = defineEmits<{ update: [state: AudienceRevealState]; refresh: [] }>()
const players = ref<AudienceStagePlayer[]>([])
const farewellIds = ref<string[]>([])
const confirmOpen = ref(false)
const busy = ref(false)
const loading = ref(false)
const error = ref('')
const nextPlayer = computed(() => props.stage?.players[props.stage.revealedCount])
const isFarewell = (player: AudienceStagePlayer) => farewellIds.value.includes(player.playerId)
const farewellNames = computed(() => players.value.filter(isFarewell).map(player => player.playerName).join('、'))
const preview = computed<AudienceStageState>(() => ({
  revealedCount: 0,
  players: players.value.filter(player => !isFarewell(player)).concat(players.value.filter(isFarewell))
}))
let request = 0

async function refresh() {
  const sequence = ++request
  if (props.stage || props.released || !props.publishAllowed) return
  loading.value = true
  error.value = ''
  try {
    const roster = await getAudienceStagePreview(props.roundId)
    if (sequence !== request) return
    players.value = roster
    farewellIds.value = farewellIds.value.filter(id => roster.some(player => player.playerId === id))
  } catch (reason) {
    if (sequence === request) error.value = reason instanceof Error ? reason.message : '读取上台名单失败'
  } finally {
    if (sequence === request) loading.value = false
  }
}

async function run(operation: Parameters<typeof runAudienceStage>[1]) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    emit('update', await runAudienceStage(props.roundId, operation))
    confirmOpen.value = false
  } catch (reason) {
    confirmOpen.value = false
    emit('refresh')
    if (operation.action === 'open') await refresh()
    error.value = reason instanceof Error ? reason.message : '舞台揭晓失败'
  } finally {
    busy.value = false
  }
}

function open() {
  if (props.disabled || props.stage || !players.value.length) return
  void run({
    action: 'open', playerIds: players.value.map(player => player.playerId), farewellIds: farewellIds.value
  })
}

function publishNext() {
  if (props.stage && nextPlayer.value) void run({ action: 'next', index: props.stage.revealedCount })
}

watch(() => props.publishAllowed, refresh, { immediate: true })
useSfRefresh(refresh, /\/(?:audience-vote\/(?:reveal-portrait|generate)|performance\/safe-teams)(?:\/|\?|$)/)
</script>

<style scoped>
.stage-control { display: grid; min-width: 0; gap: 12px; }
.stage-config { max-width: 620px; padding-block: 4px; }
.stage-config label { display: block; margin-bottom: 6px; font-weight: 650; }
.stage-config p { margin: 8px 0 12px; }
.stage-config .t-button + .t-button { margin-inline-start: 8px; }
.stage-error { color: var(--td-error-color); margin: 0; }
</style>
