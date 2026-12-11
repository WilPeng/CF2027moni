<template>
  <section class="team-chat" aria-label="队内聊天室">
    <header class="chat-header">
      <span class="chat-header-icon" aria-hidden="true"><ChatIcon /></span>
      <div class="chat-heading">
        <h2>{{ room?.name || '队内聊天室' }}</h2>
        <p v-if="room">{{ teamId ? '管理员只读' : '本队成员和管理员可见' }}</p>
      </div>
    </header>

    <div v-if="error" class="chat-alert" role="status">
      <span>{{ error }}</span>
      <t-button size="small" variant="outline" @click="refresh">重试</t-button>
    </div>
    <div v-if="!room && (!ready || !error)" class="chat-state" role="status">
      <UsergroupIcon v-if="ready && !error && !teamId" aria-hidden="true" />
      <p v-if="!ready">正在读取聊天室…</p>
      <p v-else-if="!error">{{ teamId ? '无法读取这支队伍的聊天室' : '加入队伍后即可开始聊天' }}</p>
    </div>

    <RoundSections v-if="room && !teamId" v-model="activeSection" class="chat-sections" :sections="sections" label="队内工作区" />
    <div v-if="room && !teamId && activeSection !== 'messages'" class="chat-workspace">
      <SongBallotPanel v-if="activeSection === 'decisions'" :key="room.id" :round-id="roundId" in-chat />
      <ShowLineupPanel v-else :key="room.id" :round-id="roundId" mode="cast" team-workspace />
    </div>
    <template v-else-if="room">
      <div class="chat-history">
        <div ref="transcript" class="chat-transcript" aria-label="聊天记录" tabindex="0" @scroll.passive="updateScrollState">
          <div v-if="before || historyError" class="chat-history-tools">
            <t-button v-if="before" size="small" variant="outline" :loading="loadingOlder" @click="loadOlder">
              <template #icon><TimeIcon /></template>
              加载更早消息
            </t-button>
            <p v-if="historyError" class="chat-error" role="status">{{ historyError }}</p>
          </div>
          <div v-if="!messageDays.length" class="chat-state" role="status">
            <ChatIcon aria-hidden="true" />
            <p>{{ teamId ? '这支队伍还没有消息' : '还没有消息，发一条和队友打个招呼吧' }}</p>
          </div>
          <div v-else class="chat-days" role="log" aria-label="队内消息">
            <div v-for="day in messageDays" :key="day.date" class="chat-day">
              <p class="chat-date">{{ day.date }}</p>
              <ol class="chat-groups">
                <li v-for="group in day.groups" :key="group.messages[0]?.id" class="chat-group"
                  :class="{ 'chat-group-mine': !teamId && group.senderId === authStore.currentUser?.id }">
                  <span class="chat-avatar" aria-hidden="true"><UserAvatar :name="group.senderName" /></span>
                  <div class="chat-group-content">
                    <div class="chat-meta">
                      <strong>{{ group.senderName }}</strong>
                      <time :datetime="group.messages[0]?.createdAt">{{ group.time }}</time>
                    </div>
                    <p v-for="message in group.messages" :key="message.id" class="chat-bubble">{{ message.content }}</p>
                  </div>
                </li>
              </ol>
            </div>
          </div>
        </div>
        <t-button v-if="awayFromLatest" class="chat-jump" variant="outline" shape="round" size="small" @click="scrollToBottom">
          <template #icon><ChevronDownIcon /></template>
          回到最新
        </t-button>
      </div>

      <form v-if="!teamId" class="chat-form" @submit.prevent="send">
        <div class="chat-composer">
          <input v-model="draft" type="text" aria-label="消息内容" placeholder="给队友发消息…" :maxlength="maxLength"
            :readonly="sending" enterkeyhint="send" @keydown.enter="handleEnter" />
          <span class="chat-counter">{{ draft.length }} / {{ maxLength }}</span>
          <t-button type="submit" theme="primary" :loading="sending" :disabled="!draft.trim()">
            <span class="chat-send-label">发送 <ArrowRightIcon aria-hidden="true" /></span>
          </t-button>
        </div>
        <p v-if="sendError" class="chat-error" role="status">{{ sendError }}</p>
      </form>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowRightIcon, ChatIcon, ChevronDownIcon, TimeIcon, UsergroupIcon } from 'tdesign-icons-vue-next'
import { getTeamChatMessages, sendTeamChatMessage, type TeamChatMessage, type TeamChatRoom } from '../../services/teamChat'
import { useAuthStore } from '../../stores/authStore'
import UserAvatar from './UserAvatar.vue'
import RoundSections from './RoundSections.vue'
import SongBallotPanel from './SongBallotPanel.vue'
import ShowLineupPanel from './ShowLineupPanel.vue'

interface MessageGroup {
  senderId: string
  senderName: string
  time: string
  messages: TeamChatMessage[]
}

interface MessageDay {
  date: string
  groups: MessageGroup[]
}

type Section = 'messages' | 'decisions' | 'lineup'
const props = defineProps<{ roundId: string; teamId?: string; initialSection?: Section }>()
const sections = [{ key: 'messages', label: '聊天' }, { key: 'decisions', label: '选歌决策' }, { key: 'lineup', label: '参演名单' }] as const
const activeSection = ref<Section>('messages')
watch(() => props.initialSection, section => { activeSection.value = section ?? 'messages' }, { immediate: true })
const authStore = useAuthStore()
const room = ref<TeamChatRoom | null>(null)
const messages = ref<TeamChatMessage[]>([])
const before = ref<string | null>(null)
const transcript = ref<HTMLElement | null>(null)
const awayFromLatest = ref(false)
const ready = ref(false)
const loadingOlder = ref(false)
const sending = ref(false)
const draft = ref('')
const error = ref('')
const historyError = ref('')
const sendError = ref('')
const maxLength = 1000
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long' })
const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const messageDays = computed(() => {
  const days: MessageDay[] = []
  for (const message of messages.value) {
    const sentAt = new Date(message.createdAt)
    const date = dateFormat.format(sentAt)
    const time = timeFormat.format(sentAt)
    let day = days[days.length - 1]
    if (!day || day.date !== date) {
      day = { date, groups: [] }
      days.push(day)
    }
    const previous = day.groups[day.groups.length - 1]
    if (previous?.senderId === message.senderId && previous.senderName === message.senderName && previous.time === time) {
      previous.messages.push(message)
    } else {
      day.groups.push({ senderId: message.senderId, senderName: message.senderName, time, messages: [message] })
    }
  }
  return days
})
let timer: number | undefined
let disposed = false
let refreshing: Promise<void> | null = null

function resetThread() {
  room.value = null
  messages.value = []
  before.value = null
  draft.value = ''
  historyError.value = ''
  sendError.value = ''
  awayFromLatest.value = false
}

function updateScrollState() {
  const list = transcript.value
  awayFromLatest.value = !!list && list.scrollHeight - list.scrollTop - list.clientHeight > 64
}

function scrollToBottom() {
  if (transcript.value) transcript.value.scrollTop = transcript.value.scrollHeight
  updateScrollState()
}

async function loadLatest() {
  try {
    const page = await getTeamChatMessages(props.roundId, props.teamId)
    if (disposed) return
    const changedRoom = page.room?.id !== room.value?.id
    updateScrollState()
    const followLatest = !awayFromLatest.value
    if (changedRoom) resetThread()
    room.value = page.room
    error.value = ''

    const previousLast = messages.value[messages.value.length - 1]
    const nextLast = page.messages[page.messages.length - 1]
    if (previousLast?.id !== nextLast?.id) {
      const firstNewId = page.messages[0]?.id
      if (firstNewId && messages.value.some(message => message.id === firstNewId)) {
        const older = messages.value.filter(message => message.id < firstNewId)
        messages.value = [...older, ...page.messages]
      } else {
        messages.value = page.messages
        before.value = page.before
      }
    }

    await nextTick()
    if (changedRoom || followLatest) scrollToBottom()
    else updateScrollState()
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
    updateScrollState()
  } catch (requestError) {
    if (disposed) return
    historyError.value = requestError instanceof Error ? requestError.message : '读取更早消息失败'
    void refresh()
  } finally {
    loadingOlder.value = false
  }
}

function handleEnter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  if (!event.repeat) void send()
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
.team-chat {
  --chat-inset: clamp(14px, 2.4vw, 26px);
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink);
}
.chat-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px var(--chat-inset);
  border-bottom: 1px solid var(--line);
}
.chat-header-icon {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  flex: 0 0 42px;
  border-radius: 12px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 23px;
}
.chat-heading { min-width: 0; overflow-wrap: anywhere; }
.chat-heading h2 { margin: 0; font-size: 1.15rem; line-height: 1.35; }
.chat-heading p { margin: 3px 0 0; color: var(--ink-muted); font-size: .82rem; }
.chat-alert {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  padding: 8px var(--chat-inset);
  border-bottom: 1px solid var(--line);
  color: var(--danger);
  overflow-wrap: anywhere;
}
.chat-history { position: relative; }
.chat-sections { padding-inline: var(--chat-inset); }
.chat-workspace { padding: 0 var(--chat-inset) var(--chat-inset); }
.chat-workspace > :deep(.round-panel) { margin: 0; }
.chat-transcript {
  height: clamp(13rem, 47vh, 36rem);
  height: clamp(13rem, 47dvh, 36rem);
  display: flex;
  flex-direction: column;
  overflow: auto;
  overflow-anchor: none;
  overscroll-behavior: contain;
  padding: 15px var(--chat-inset) 21px;
  background: var(--surface-muted);
}
.team-chat:not(:has(.chat-form)) .chat-transcript { border-radius: 0 0 var(--radius) var(--radius); }
.chat-transcript:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.chat-history-tools { display: grid; justify-items: center; gap: 8px; padding: 0 0 15px; }
.chat-history-tools .chat-error { margin: 0; text-align: center; }
.chat-state {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 9px;
  min-height: 8rem;
  padding: 20px;
  color: var(--ink-muted);
  text-align: center;
}
.chat-state > .t-icon {
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  color: var(--accent);
  font-size: 25px;
  box-sizing: content-box;
}
.chat-state p { margin: 0; line-height: 1.5; }
.chat-days { margin-top: auto; }
.chat-day + .chat-day { margin-top: 20px; }
.chat-date {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 16px;
  color: var(--ink-muted);
  font-size: .76rem;
}
.chat-date::before, .chat-date::after { content: ''; flex: 1; height: 1px; background: var(--line); }
.chat-groups { display: grid; gap: 15px; list-style: none; margin: 0; padding: 0; }
.chat-group { display: flex; align-items: flex-start; gap: 8px; }
.chat-group-mine { flex-direction: row-reverse; }
.chat-avatar {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex: 0 0 32px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface);
  color: var(--ink-muted);
  font-size: .84rem;
}
.chat-group-mine .chat-avatar { background: var(--accent-soft); color: var(--accent); }
.chat-group-content {
  display: grid;
  justify-items: start;
  gap: 4px;
  min-width: 0;
  max-width: min(78%, 38rem);
}
.chat-group-mine .chat-group-content { justify-items: end; }
.chat-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; overflow-wrap: anywhere; font-size: .82rem; }
.chat-group-mine .chat-meta { justify-content: flex-end; text-align: right; }
.chat-meta time, .chat-counter { color: var(--ink-muted); font-size: .74rem; font-variant-numeric: tabular-nums; }
.chat-bubble {
  max-width: 100%;
  margin: 0;
  padding: 7px 11px;
  border: 1px solid var(--line);
  border-radius: 4px 12px 12px;
  background: var(--surface);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.5;
}
.chat-group-mine .chat-bubble {
  border-color: color-mix(in srgb, var(--accent) 25%, var(--line));
  border-radius: 12px 4px 12px 12px;
  background: var(--accent-soft);
}
.chat-jump {
  position: absolute;
  bottom: 10px;
  right: var(--chat-inset);
  background: var(--surface);
  color: var(--accent);
  box-shadow: 0 3px 10px color-mix(in srgb, var(--ink) 12%, transparent);
}
.chat-form { padding: 12px var(--chat-inset); border-top: 1px solid var(--line); }
.chat-composer {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 9px;
  padding: 5px 6px;
  border: 1px solid var(--button-border);
  border-radius: 11px;
}
.chat-composer:focus-within { border-color: var(--accent); }
.chat-composer input {
  width: 100%;
  min-width: 0;
  min-height: 2.4rem;
  padding: 4px 7px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  outline: none;
  box-sizing: border-box;
}
.chat-counter { white-space: nowrap; }
.chat-send-label { display: inline-flex; align-items: center; gap: 5px; }
.chat-error { color: var(--danger); }
.chat-form .chat-error { margin: 7px 0 0; }
@media (max-width: 640px) {
  .team-chat { --chat-inset: 12px; }
  .chat-header { padding-block: 10px; }
  .chat-header-icon { width: 36px; height: 36px; flex-basis: 36px; font-size: 20px; }
  .chat-transcript { height: clamp(12rem, 42dvh, 26rem); padding-block: 12px 16px; }
  .chat-group-content { max-width: calc(100% - 44px); }
  .chat-form { padding-block: 9px; }
  .chat-composer input { font-size: 1rem; }
  .chat-composer { gap: 5px; }
  .chat-send-label .t-icon { display: none; }
}
</style>
