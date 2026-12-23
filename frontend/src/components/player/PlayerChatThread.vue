<template>
  <div class="chat-thread">
    <div v-if="(tab === 'team' && room) || tab === 'public'" class="thread-toolbar">
      <div class="thread-limit toolbar-row">
        <template v-if="tab === 'team'">
          <strong>{{ room?.name }}</strong><span>本队成员和管理员可见</span>
        </template>
        <label v-else class="chat-search">
          <SearchIcon aria-hidden="true" />
          <input v-model="search" type="search" aria-label="搜索全员消息" placeholder="搜索全员消息" />
          <button v-if="search" type="button" aria-label="清除搜索" @click="search = ''"><CloseIcon /></button>
        </label>
      </div>
    </div>

    <div v-if="error" class="thread-alert" role="status">
      <span>{{ error }}</span><button type="button" @click="refresh">重试</button>
    </div>
    <p v-else-if="tab === 'public' && disabled" class="thread-notice">全员聊天室已关闭发言，仍可查看历史消息。</p>

    <div class="history-frame">
      <div ref="transcript" class="thread-history" tabindex="0" aria-label="聊天记录" @scroll.passive="onScroll">
        <div class="thread-limit history-content">
          <div v-if="before || olderError" class="history-tools">
            <button v-if="before" type="button" :disabled="loadingOlder" @click="loadOlder">
              <TimeIcon aria-hidden="true" /> {{ loadingOlder ? '正在加载…' : '加载更早消息' }}
            </button>
            <span v-if="olderError" class="inline-error" role="status">{{ olderError }}</span>
          </div>
          <div v-if="!messages.length" class="thread-empty" role="status">
            <span class="empty-icon"><component :is="tab === 'team' ? UsergroupIcon : ChatIcon" aria-hidden="true" /></span>
            <strong>{{ emptyText }}</strong>
            <p v-if="!error && !keyword && canSend">{{ tab === 'team' ? '可以在这里和队友商量选歌、出场安排和参演名单。' : '发条消息，和大家打个招呼。' }}</p>
          </div>
          <div v-else class="thread-days" role="log" aria-label="消息">
            <section v-for="day in days" :key="day.date" class="thread-day">
              <h2 class="thread-date">{{ day.date }}</h2>
              <ol class="thread-groups">
                <li v-for="group in day.groups" :key="group.first.id" class="message-group" :class="{ 'message-mine': isMine(group.first) }">
                  <span class="sender-avatar" aria-hidden="true"><UserAvatar :name="group.first.senderName" :avatar="group.first.senderAvatar ?? undefined" /></span>
                  <div class="group-content">
                    <div class="message-byline">
                      <strong>{{ isMine(group.first) ? '我' : group.first.senderName }}</strong>
                      <span v-if="group.first.senderRole === 'admin'" class="sender-role">管理员</span>
                      <time :datetime="group.first.createdAt">{{ group.time }}</time>
                    </div>
                    <div v-for="message in group.messages" :key="message.id" class="message-row">
                      <p class="message-bubble">{{ message.content }}</p>
                      <button v-if="tab === 'public' && isMine(message)" type="button" class="delete-message"
                        :disabled="deleting === message.id" :aria-label="`删除消息：${message.content.slice(0, 30)}`"
                        @click="removeMessage(message.id)">删除</button>
                    </div>
                  </div>
                </li>
              </ol>
            </section>
          </div>
        </div>
      </div>
      <div v-if="away" class="thread-limit jump-position">
        <button type="button" class="jump-latest" @click="scrollToLatest">
          <ChevronDownIcon aria-hidden="true" /> 回到最新<span v-if="unread"> · {{ unread }} 条未读</span>
        </button>
      </div>
    </div>

    <footer v-if="canSend || actionError" class="composer-footer">
      <div class="thread-limit">
        <form v-if="canSend" class="composer" @submit.prevent="send">
          <textarea v-model="draft" rows="1" aria-label="消息内容" enterkeyhint="send" :readonly="sending"
            :maxlength="tab === 'team' ? 1000 : undefined" :placeholder="tab === 'team' ? '给队友发消息…' : '给全员发消息…'"
            @keydown.enter="handleEnter" />
          <button type="submit" :disabled="sending || !draft.trim()">
            {{ sending ? '发送中…' : '发送' }} <ArrowRightIcon aria-hidden="true" />
          </button>
        </form>
        <p v-if="actionError" class="inline-error" role="status">{{ actionError }}</p>
        <div v-else-if="canSend" class="composer-hints">
          <span>Enter 发送 · Shift + Enter 换行</span>
          <span v-if="tab === 'team' && draft.length >= 900">{{ draft.length }} / 1000</span>
        </div>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onScopeDispose, ref, watch } from 'vue'
import { ArrowRightIcon, ChatIcon, ChevronDownIcon, CloseIcon, SearchIcon, TimeIcon, UsergroupIcon } from 'tdesign-icons-vue-next'
import { type ChatTab, usePlayerChat } from '../../composables/usePlayerChat'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { deleteChatMessage, sendChatMessage } from '../../services/api'
import { getPublicChatPage, markChatRead } from '../../services/playerChat'
import { getTeamChatMessages, sendTeamChatMessage, type TeamChatMessage, type TeamChatRoom } from '../../services/teamChat'
import { useAuthStore } from '../../stores/authStore'
import { useSfRealtimeStore } from '../../stores/sfRealtimeStore'
import UserAvatar from '../common/UserAvatar.vue'

const props = defineProps<{ tab: ChatTab; round: number; active: boolean }>()
const auth = useAuthStore()
const realtime = useSfRealtimeStore()
const chat = usePlayerChat()
const identity = chat.identity.value
const target = { tab: props.tab, round: props.round }
const roundId = `round-${props.round}`
const unread = computed(() => chat.countFor(target))
const room = ref<TeamChatRoom | null>(null)
const messages = ref<TeamChatMessage[]>([])
const before = ref<string | null>(null)
const ready = ref(false)
const disabled = ref(false)
const error = ref('')
const olderError = ref('')
const actionError = ref('')
const search = ref('')
const keyword = ref('')
const sending = ref(false)
const deleting = ref('')
const loadingOlder = ref(false)
const transcript = ref<HTMLElement>()
const away = ref(false)
const draft = chat.draftFor(target, () => room.value?.id ?? '')
let disposed = false
let revision = 0
let reading = false
let marked = ''
let request: Promise<void> | undefined
let refreshQueued = false
let searchTimer: number | undefined
let pollTimer: number | undefined

const canSend = computed(() => ready.value && (props.tab === 'team' ? !!room.value : !disabled.value))
const emptyText = computed(() => {
  if (error.value) return '暂时无法读取聊天记录'
  if (!ready.value) return '正在读取聊天记录…'
  if (props.tab === 'team' && !room.value) return '加入本轮队伍后，即可在这里聊天'
  return keyword.value ? '没有找到匹配的消息' : '还没有消息'
})
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long' })
const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
interface Group { first: TeamChatMessage; time: string; messages: TeamChatMessage[] }
const days = computed(() => {
  const result: { date: string; groups: Group[] }[] = []
  for (const message of messages.value) {
    const sentAt = new Date(message.createdAt)
    const date = dateFormat.format(sentAt)
    const time = timeFormat.format(sentAt)
    let day = result[result.length - 1]
    if (!day || day.date !== date) {
      day = { date, groups: [] }
      result.push(day)
    }
    const previous = day.groups[day.groups.length - 1]
    if (previous?.first.senderId === message.senderId && previous.time === time) previous.messages.push(message)
    else day.groups.push({ first: message, time, messages: [message] })
  }
  return result
})

function isMine(message: TeamChatMessage) { return message.senderId === auth.currentUser?.id }
function isCurrent() { return !disposed && identity === chat.identity.value }
function isVisible() { return isCurrent() && props.active && !document.hidden }
function messageOf(reason: unknown, fallback: string) { return reason instanceof Error ? reason.message : fallback }

async function acknowledge() {
  const latest = messages.value[messages.value.length - 1]
  const team = room.value
  if (!isVisible() || !document.hasFocus() || away.value || search.value.trim() || keyword.value || error.value ||
      reading || !latest || latest.id === marked || (props.tab === 'team' && !team)) return
  reading = true
  try {
    const saved = await markChatRead(latest.id, team ? { round: props.round, id: team.id } : undefined)
    if (isCurrent() && saved) {
      marked = latest.id
      void chat.refresh()
    }
  } catch { /* Retry when the room next refreshes. */ }
  finally { reading = false }
}

function updateScrollState() {
  const list = transcript.value
  away.value = !!list && list.scrollHeight - list.scrollTop - list.clientHeight > 48
}

function onScroll() {
  updateScrollState()
  void acknowledge()
}

function scrollToLatest() {
  if (transcript.value) transcript.value.scrollTop = transcript.value.scrollHeight
  onScroll()
}

async function fetchPage(cursor?: string) {
  if (props.tab === 'team') {
    const page = await getTeamChatMessages(roundId, cursor ? room.value?.id : undefined, cursor)
    return { ...page, disabled: false }
  }
  const page = await getPublicChatPage(cursor, keyword.value)
  return { ...page, room: null }
}

async function loadLatest() {
  const currentRevision = revision
  try {
    const page = await fetchPage()
    if (!isCurrent() || revision !== currentRevision) return
    const roomChanged = page.room?.id !== room.value?.id
    const followLatest = !away.value || roomChanged
    const overlap = !roomChanged && page.before ? messages.value.findIndex(message => message.id === page.messages[0]?.id) : -1
    messages.value = overlap > 0 ? [...messages.value.slice(0, overlap), ...page.messages] : page.messages
    if (overlap <= 0) before.value = page.before
    room.value = page.room
    disabled.value = page.disabled
    ready.value = true
    error.value = ''
    await nextTick()
    if (followLatest) scrollToLatest()
    else onScroll()
  } catch (reason) {
    if (!isCurrent() || revision !== currentRevision) return
    if (props.tab === 'team' && reason instanceof Error && 'status' in reason && [401, 403, 404].includes(Number(reason.status))) {
      messages.value = []
      room.value = null
      before.value = null
    }
    ready.value = true
    error.value = messageOf(reason, '读取聊天记录失败')
  }
}

function refresh() {
  if (!isVisible()) return
  if (request || loadingOlder.value) { refreshQueued = true; return }
  refreshQueued = false
  request = loadLatest().finally(() => {
    request = undefined
    if (refreshQueued) void refresh()
  })
  return request
}

async function loadOlder() {
  const cursor = before.value
  if (loadingOlder.value || !cursor) return
  const currentRevision = revision
  loadingOlder.value = true
  olderError.value = ''
  try {
    await request
    if (!isCurrent() || before.value !== cursor || currentRevision !== revision) return
    const page = await fetchPage(cursor)
    if (!isCurrent() || page.room?.id !== room.value?.id || currentRevision !== revision) return
    const list = transcript.value
    const height = list?.scrollHeight ?? 0
    const top = list?.scrollTop ?? 0
    const ids = new Set(messages.value.map(message => message.id))
    messages.value = [...page.messages.filter(message => !ids.has(message.id)), ...messages.value]
    before.value = page.before
    await nextTick()
    if (list) list.scrollTop = top + list.scrollHeight - height
    onScroll()
  } catch (reason) {
    if (isCurrent()) olderError.value = messageOf(reason, '读取更早消息失败')
  } finally {
    loadingOlder.value = false
    if (refreshQueued || olderError.value) void refresh()
  }
}

function handleEnter(event: KeyboardEvent) {
  if (event.shiftKey || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  if (!event.repeat) void send()
}

function applySearch(value: string) {
  if (value === keyword.value) return
  keyword.value = value
  revision++
  messages.value = []
  before.value = null
  away.value = false
  olderError.value = ''
  void refresh()
}

async function send() {
  const content = draft.value.trim()
  const team = room.value
  if (!canSend.value || !isVisible() || !content || sending.value) return
  sending.value = true
  actionError.value = ''
  try {
    if (props.tab === 'public') await sendChatMessage(content)
    else if (team) await sendTeamChatMessage(roundId, team.id, content)
    if (!isCurrent() || team?.id !== room.value?.id) return
    draft.value = ''
    search.value = ''
    applySearch('')
    away.value = false
    await refresh()
    scrollToLatest()
  } catch (reason) {
    if (isCurrent()) actionError.value = messageOf(reason, '发送失败，请重试')
    void refresh()
  } finally {
    sending.value = false
  }
}

async function removeMessage(id: string) {
  if (deleting.value || !isVisible()) return
  deleting.value = id
  actionError.value = ''
  try {
    await deleteChatMessage(id)
    messages.value = messages.value.filter(message => message.id !== id)
    void refresh()
  } catch (reason) {
    actionError.value = messageOf(reason, '删除失败，请重试')
  } finally { deleting.value = '' }
}

watch(search, value => {
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => applySearch(value.trim()), 240)
})
watch(() => props.active, active => { if (active) void refresh() })
watch(unread, () => { void refresh() })
watch(() => realtime.notification, notice => {
  if (notice?.category === (props.tab === 'public' ? 'chat' : 'teamChat')) void refresh()
})
useSfRefresh(() => {
  if (props.tab === 'public') {
    const id = realtime.lastPath.match(/\/chat\/messages\/([^/?]+)\/?$/)?.[1]
    if (id && id !== 'read') messages.value = messages.value.filter(message => message.id !== id)
  }
  return refresh()
}, props.tab === 'public' ? '/chat' : /\/(?:teams|season)\//)

onMounted(() => {
  void refresh()
  pollTimer = window.setInterval(refresh, 8000)
  window.addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', refresh)
})
onScopeDispose(() => {
  disposed = true
  window.clearTimeout(searchTimer)
  window.clearInterval(pollTimer)
  window.removeEventListener('focus', refresh)
  document.removeEventListener('visibilitychange', refresh)
})
</script>

<style scoped>
.chat-thread { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.thread-limit { width: min(100%, var(--chat-width)); margin-inline: auto; padding-inline: var(--chat-inset); }
.thread-toolbar { border-bottom: 1px solid color-mix(in srgb, var(--ink) 24%, transparent); }
.toolbar-row { min-height: 46px; display: flex; align-items: center; flex-wrap: wrap; gap: 2px 10px; padding-block: 5px; }
.toolbar-row strong { overflow-wrap: anywhere; }
.toolbar-row > span { color: var(--ink-muted); font-size: .75rem; }
.chat-search { display: flex; align-items: center; gap: 8px; width: min(100%, 300px); border: 1px solid var(--line); padding-left: 9px; background: var(--canvas); }
.chat-search input { width: 100%; min-width: 0; min-height: 32px; border: 0; background: transparent; color: var(--ink); font-size: .85rem; }
.chat-search input::-webkit-search-cancel-button { display: none; }
.chat-search button { border: 0; min-width: 34px; min-height: 32px; background: transparent; color: var(--ink); }
.thread-notice, .thread-alert { margin: 0; padding: 6px var(--chat-inset); text-align: center; background: var(--accent-soft); font-size: .8rem; }
.thread-alert { color: var(--danger); }
.thread-alert button { margin-left: 7px; color: inherit; background: var(--surface); border: 1px solid currentColor; }
.history-frame { flex: 1; min-height: 0; position: relative; }
.thread-history { height: 100%; overflow: auto; overflow-anchor: none; overscroll-behavior: contain; background: var(--canvas); scrollbar-gutter: stable; }
.thread-history:focus-visible { outline-offset: -3px; }
.history-content { min-height: 100%; display: flex; flex-direction: column; padding-block: 13px 20px; }
.history-tools { display: grid; justify-items: center; gap: 6px; margin-bottom: 12px; }
.history-tools button, .jump-latest { display: inline-flex; gap: 6px; align-items: center; min-height: 34px; padding: 3px 9px; border: 1px solid var(--line); background: var(--surface); color: var(--ink); font-size: .79rem; }
.thread-empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 14px; text-align: center; }
.empty-icon { display: grid; place-items: center; width: 48px; height: 48px; margin-bottom: 3px; border: 2px solid var(--line); background: var(--accent-soft); color: var(--accent); font-size: 25px; box-shadow: 3px 3px 0 var(--line); }
.thread-empty p { margin: 0; color: var(--ink-muted); font-size: .83rem; }
.thread-days { margin-top: auto; }
.thread-day + .thread-day { margin-top: 21px; }
.thread-date { display: flex; align-items: center; gap: 10px; margin: 0 0 16px; color: var(--ink-muted); font-size: .75rem; }
.thread-date::before, .thread-date::after { content: ''; flex: 1; border-top: 1px solid color-mix(in srgb, var(--ink) 22%, transparent); }
.thread-groups { list-style: none; display: grid; gap: 15px; margin: 0; padding: 0; }
.message-group { display: flex; align-items: flex-start; gap: 9px; }
.message-mine { flex-direction: row-reverse; }
.sender-avatar { flex: 0 0 33px; height: 33px; display: grid; place-items: center; overflow: hidden; border: 1px solid var(--line); border-radius: 50%; background: var(--surface-muted); }
.message-mine .sender-avatar { background: var(--color-honey); color: #201331; }
.group-content { display: grid; gap: 4px; justify-items: start; min-width: 0; max-width: min(calc(100% - 45px), 38rem); }
.message-mine .group-content { justify-items: end; }
.message-byline { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 6px; overflow-wrap: anywhere; line-height: 1.3; font-size: .79rem; }
.message-mine .message-byline { justify-content: flex-end; }
.message-byline time { color: var(--ink-faint); font-size: .72rem; }
.sender-role { padding-inline: 5px; background: var(--color-honey); color: #201331; font-size: .67rem; }
.message-row { min-width: 0; max-width: 100%; }
.message-mine .message-row { display: flex; flex-direction: row-reverse; align-items: center; gap: 4px; }
.message-bubble { min-width: 0; margin: 0; border: 1px solid var(--line); border-radius: 2px 12px 12px; padding: 6px 10px; background: var(--surface); font-weight: 500; white-space: pre-wrap; overflow-wrap: anywhere; }
.message-mine .message-bubble { border-radius: 12px 2px 12px 12px; background: var(--accent-soft); }
.delete-message { flex: none; margin: 0; padding: 5px 3px; border: 0; background: transparent; color: var(--ink-muted); font-size: .68rem; }
.delete-message:hover, .delete-message:focus-visible { color: var(--danger); text-decoration: underline; }
.jump-position { position: absolute; inset: auto 0 10px; display: flex; justify-content: flex-end; pointer-events: none; }
.jump-latest { pointer-events: auto; border: 2px solid var(--line); box-shadow: 2px 2px 0 var(--line); }
.composer-footer { border-top: 2px solid var(--line); padding-block: 9px max(9px, env(safe-area-inset-bottom)); background: var(--surface); }
.composer { display: flex; gap: 9px; align-items: flex-end; }
.composer textarea { flex: 1; width: 100%; min-width: 0; min-height: 44px; max-height: 104px; padding: 9px; field-sizing: content; resize: none; border: 2px solid var(--line); background: var(--canvas); color: var(--ink); font-size: 1rem; font-weight: 500; }
.composer button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: none; min-height: 44px; border: 2px solid #000; padding: 6px 13px; background: var(--color-honey); color: #201331; box-shadow: 2px 2px 0 #000; }
.composer button:hover:not(:disabled), .history-tools button:hover, .jump-latest:hover { background: var(--color-electric-blue); color: #201331; }
.composer button:disabled { opacity: .58; cursor: default; }
.composer-hints { display: flex; justify-content: space-between; gap: 6px; min-height: 18px; margin-top: 5px; color: var(--ink-faint); font-size: .7rem; }
.inline-error { margin: 5px 0 0; color: var(--danger); font-size: .78rem; }
@media (pointer: coarse) {
  .composer-hints > span:first-child { display: none; }
  .composer-hints:not(:has(span:nth-child(2))) { display: none; }
  .delete-message { min-height: 40px; }
}
</style>
