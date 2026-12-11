<template>
  <section class="round-panel team-chat" aria-label="队内聊天室">
    <header class="round-panel-head">
      <div>
        <h2>{{ room?.name || '队内聊天室' }}</h2>
        <p v-if="room && !teamId">本队成员和管理员可见。</p>
      </div>
      <t-button v-if="before" size="small" variant="outline" :loading="loadingOlder" @click="loadOlder">
        加载更早消息
      </t-button>
    </header>

    <p v-if="error" class="chat-error" role="status">{{ error }}</p>
    <p v-if="historyError" class="chat-error" role="status">{{ historyError }}</p>
    <p v-if="!ready" role="status">正在读取聊天室…</p>
    <p v-else-if="!room && !error" role="status">加入队伍后即可使用队内聊天室。</p>

    <template v-if="room">
      <div ref="transcript" class="chat-transcript" role="log" aria-label="聊天记录" tabindex="0">
        <p v-if="!messages.length" class="chat-empty">暂无消息</p>
        <ol v-else class="chat-messages">
          <li v-for="message in messages" :key="message.id" class="chat-message"
            :class="{ 'chat-message-mine': !teamId && message.senderId === authStore.currentUser?.id }">
            <div class="chat-meta">
              <strong>{{ message.senderName }}</strong>
              <time :datetime="message.createdAt">{{ formatTime(message.createdAt) }}</time>
            </div>
            <p>{{ message.content }}</p>
          </li>
        </ol>
      </div>

      <form v-if="!teamId" class="chat-form" @submit.prevent="send">
        <textarea v-model="draft" aria-label="消息内容" placeholder="输入队内消息" :maxlength="1000"
          rows="2" :disabled="sending" />
        <t-button type="submit" theme="primary" :loading="sending" :disabled="!draft.trim()">发送</t-button>
        <p v-if="sendError" class="chat-error" role="status">{{ sendError }}</p>
      </form>
    </template>
  </section>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { getTeamChatMessages, sendTeamChatMessage, type TeamChatMessage, type TeamChatRoom } from '../../services/teamChat'
import { useAuthStore } from '../../stores/authStore'

const props = defineProps<{ roundId: string; teamId?: string }>()
const authStore = useAuthStore()
const room = ref<TeamChatRoom | null>(null)
const messages = ref<TeamChatMessage[]>([])
const before = ref<string | null>(null)
const transcript = ref<HTMLElement | null>(null)
const ready = ref(false)
const loadingOlder = ref(false)
const sending = ref(false)
const draft = ref('')
const error = ref('')
const historyError = ref('')
const sendError = ref('')
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
let timer: number | undefined
let disposed = false
let refreshing: Promise<void> | null = null

function formatTime(createdAt: string) {
  return dateFormat.format(new Date(createdAt))
}

function resetThread() {
  room.value = null
  messages.value = []
  before.value = null
  draft.value = ''
  historyError.value = ''
  sendError.value = ''
}

function scrollToBottom() {
  if (transcript.value) transcript.value.scrollTop = transcript.value.scrollHeight
}

async function loadLatest() {
  try {
    const page = await getTeamChatMessages(props.roundId, props.teamId)
    if (disposed) return
    const changedRoom = page.room?.id !== room.value?.id
    const list = transcript.value
    const nearBottom = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 48
    if (changedRoom) resetThread()
    room.value = page.room
    error.value = ''

    const firstNewId = page.messages[0]?.id
    if (firstNewId && messages.value.some(message => message.id === firstNewId)) {
      const older = messages.value.filter(message => message.id < firstNewId)
      messages.value = [...older, ...page.messages]
    } else {
      messages.value = page.messages
      before.value = page.before
    }

    await nextTick()
    if (changedRoom || nearBottom) scrollToBottom()
  } catch (requestError) {
    if (disposed) return
    if (requestError instanceof Error && 'status' in requestError &&
        (requestError.status === 401 || requestError.status === 403 || requestError.status === 404)) resetThread()
    error.value = requestError instanceof Error ? requestError.message : '读取聊天记录失败'
  } finally {
    ready.value = true
  }
}

function refresh() {
  if (!refreshing) refreshing = loadLatest().finally(() => { refreshing = null })
  return refreshing
}

async function loadOlder() {
  if (loadingOlder.value) return
  loadingOlder.value = true
  historyError.value = ''
  try {
    await refreshing
    const team = room.value
    const cursor = before.value
    if (disposed || !team || !cursor) return
    const page = await getTeamChatMessages(props.roundId, team.id, cursor)
    if (disposed || room.value?.id !== team.id || before.value !== cursor) return
    const list = transcript.value
    const height = list?.scrollHeight || 0
    const top = list?.scrollTop || 0
    messages.value = [...page.messages, ...messages.value]
    before.value = page.before
    await nextTick()
    if (list && room.value?.id === team.id) list.scrollTop = top + list.scrollHeight - height
  } catch (requestError) {
    if (disposed) return
    historyError.value = requestError instanceof Error ? requestError.message : '读取更早消息失败'
    void refresh()
  } finally {
    loadingOlder.value = false
  }
}

async function send() {
  const team = room.value
  const content = draft.value.trim()
  if (props.teamId || !team || !content || sending.value) return
  sending.value = true
  sendError.value = ''
  try {
    await sendTeamChatMessage(props.roundId, team.id, content)
    if (disposed || room.value?.id !== team.id) return
    draft.value = ''
    await refreshing
    if (disposed) return
    await refresh()
    if (room.value?.id === team.id) scrollToBottom()
  } catch (requestError) {
    if (disposed || room.value?.id !== team.id) return
    sendError.value = requestError instanceof Error ? requestError.message : '发送失败'
    void refresh()
  } finally {
    sending.value = false
  }
}

function refreshVisible() {
  if (!document.hidden && !loadingOlder.value) void refresh()
}

onMounted(() => {
  void refresh()
  timer = window.setInterval(refreshVisible, 3000)
  document.addEventListener('visibilitychange', refreshVisible)
})

onBeforeUnmount(() => {
  disposed = true
  if (timer !== undefined) window.clearInterval(timer)
  document.removeEventListener('visibilitychange', refreshVisible)
})
</script>

<style scoped>
.chat-transcript {
  height: clamp(14rem, 42vh, 30rem);
  overflow: auto;
  overflow-anchor: none;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface-muted);
}
.chat-empty { text-align: center; }
.chat-messages { display: grid; gap: 12px; list-style: none; margin: 0; padding: 0; }
.chat-message {
  justify-self: start;
  max-width: min(100%, 40rem);
  min-width: 0;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
}
.chat-message-mine { justify-self: end; background: var(--accent-soft); }
.chat-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 10px; overflow-wrap: anywhere; }
.chat-meta time { color: var(--ink-muted); font-size: .75rem; }
.chat-message p { margin: 3px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ink); }
.chat-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px; margin-top: 12px; }
.chat-form textarea {
  box-sizing: border-box;
  flex: 1;
  min-width: 0;
  min-height: 46px;
  padding: 8px 10px;
  resize: vertical;
  border: 1px solid var(--button-border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
}
.chat-form .chat-error { flex-basis: 100%; margin: 0; }
.team-chat .chat-error { color: var(--danger); }
</style>
