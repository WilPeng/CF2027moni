<template>
  <div class="team-chat-workspace" :class="{ 'has-rooms': rooms.length }">
    <section class="room-directory" aria-label="队伍列表">
      <header class="room-directory-heading">
        <UsergroupIcon aria-hidden="true" />
        <h2>聊天队伍</h2>
        <span v-if="rooms.length">{{ rooms.length }} 支</span>
      </header>
      <nav v-if="rooms.length" class="room-list" aria-label="切换队伍">
        <button v-for="room in rooms" :key="room.id" type="button" class="room-option"
          :aria-pressed="room.id === selectedId" @click="selectedId = room.id">
          <ChatIcon aria-hidden="true" />
          <span>{{ room.name }}</span>
        </button>
      </nav>
      <label v-if="rooms.length" class="room-picker">
        <span>选择队伍</span>
        <select v-model="selectedId">
          <option v-for="room in rooms" :key="room.id" :value="room.id">{{ room.name }}</option>
        </select>
      </label>
      <div v-if="error" class="room-state" role="status">
        <p>{{ error }}</p>
        <t-button size="small" variant="outline" @click="loadRooms">重试</t-button>
      </div>
      <p v-else-if="!rooms.length" class="room-state" role="status">{{ loading ? '正在读取队伍…' : '本轮暂无队伍' }}</p>
    </section>
    <TeamChatPanel v-if="selectedId" :key="selectedId" :round-id="roundId" :team-id="selectedId" />
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ChatIcon, UsergroupIcon } from 'tdesign-icons-vue-next'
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
.team-chat-workspace { display: grid; align-items: start; gap: 12px; }
.team-chat-workspace.has-rooms { grid-template-columns: minmax(155px, 216px) minmax(0, 1fr); }
.room-directory {
  min-width: 0;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
}
.room-directory-heading { display: flex; align-items: center; gap: 8px; padding: 5px 5px 10px; }
.room-directory-heading > .t-icon { color: var(--accent); font-size: 19px; }
.room-directory-heading h2 { margin: 0; font-size: .95rem; }
.room-directory-heading span { margin-inline-start: auto; color: var(--ink-muted); font-size: .75rem; white-space: nowrap; }
.room-list {
  display: grid;
  gap: 4px;
  max-height: min(52dvh, 30rem);
  overflow: auto;
  padding: 2px;
}
.room-option {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 7px 8px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: .9rem;
  text-align: start;
  overflow-wrap: anywhere;
}
.room-option:hover { background: var(--surface-muted); }
.room-option[aria-pressed="true"] { border-color: var(--button-border); background: var(--accent-soft); color: var(--accent); font-weight: 700; }
.room-option .t-icon { color: var(--accent); }
.room-option:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.room-state { margin: 5px; color: var(--ink-muted); overflow-wrap: anywhere; }
.room-picker { display: none; }
.room-picker select {
  min-width: 0;
  max-width: 100%;
  min-height: 38px;
  padding: 6px 10px;
  border: 1px solid var(--button-border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
}
@media (max-width: 850px) {
  .team-chat-workspace.has-rooms { grid-template-columns: minmax(0, 1fr); }
  .has-rooms .room-directory-heading, .room-list { display: none; }
  .room-picker { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 10px; font-size: .9rem; }
}
</style>
