<template>
  <div class="round-stack">
    <section class="round-panel">
      <div class="round-panel-head"><h2>各队聊天记录</h2></div>
      <label v-if="rooms.length" class="room-picker">
        <span>选择队伍</span>
        <select v-model="selectedId">
          <option v-for="room in rooms" :key="room.id" :value="room.id">{{ room.name }}</option>
        </select>
      </label>
      <div v-if="error" role="status">
        <p>{{ error }}</p>
        <t-button size="small" variant="outline" @click="loadRooms">重试</t-button>
      </div>
      <p v-else-if="!rooms.length">{{ loading ? '正在读取队伍…' : '本轮暂无队伍' }}</p>
    </section>
    <TeamChatPanel v-if="selectedId" :key="selectedId" :round-id="roundId" :team-id="selectedId" />
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import TeamChatPanel from '../common/TeamChatPanel.vue'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { getTeamChatRooms, type TeamChatRoom } from '../../services/teamChat'

const props = defineProps<{ roundId: string }>()
const rooms = ref<TeamChatRoom[]>([])
const selectedId = ref('')
const loading = ref(false)
const error = ref('')

async function loadRooms() {
  if (loading.value) return
  loading.value = true
  try {
    rooms.value = await getTeamChatRooms(props.roundId)
    if (!rooms.value.some(room => room.id === selectedId.value)) selectedId.value = rooms.value[0]?.id || ''
    error.value = ''
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : '读取队伍失败'
  } finally {
    loading.value = false
  }
}

onMounted(loadRooms)
useSfRefresh(loadRooms, /\/(?:teams|season)\//)
</script>

<style scoped>
.room-picker { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
.room-picker select {
  min-width: min(13rem, 100%);
  max-width: 100%;
  min-height: 38px;
  padding: 6px 10px;
  border: 1px solid var(--button-border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
}
</style>
