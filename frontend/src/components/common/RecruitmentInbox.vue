<template>
  <section class="recruit-inbox" aria-label="自由招募私聊">
    <p v-if="error" role="alert" class="inbox-error">{{ error }}</p>
    <p v-if="!inbox" role="status">{{ error ? '可刷新后重试。' : '正在加载私聊…' }}</p>
    <p v-else-if="!inbox.peers.length">当前没有可联系的选手。</p>
    <div v-else class="inbox-layout">
      <nav class="inbox-peers" aria-label="私聊联系人">
        <button v-for="peer in inbox.peers" :key="peer.id" type="button" :aria-pressed="peer.id === activeId"
          @click="activeId = peer.id">
          <strong>{{ peer.name }}</strong>
          <small v-if="peer.team">{{ peer.team }}队长</small>
        </button>
      </nav>
      <div v-if="contact" class="inbox-thread">
        <h3>{{ contact.name }}</h3>
        <div ref="transcript" class="inbox-transcript" role="log" aria-label="私聊消息">
          <p v-if="!messages.length" class="inbox-empty">可以先聊聊想合作的方向。</p>
          <article v-for="message in messages" :key="message.id" :class="{ 'is-own': message.senderId === myId }">
            <small>{{ message.senderId === myId ? '我' : contact.name }} · {{ clock(message.createdAt) }}</small>
            <p>{{ message.text }}</p>
          </article>
        </div>
        <form v-if="contact.canMessage" class="inbox-compose" @submit.prevent="send">
          <label class="sr-only" for="recruit-inbox-text">私聊消息</label>
          <textarea id="recruit-inbox-text" v-model="draft" rows="2" maxlength="1000" placeholder="输入私聊消息" />
          <t-button theme="primary" type="submit" :disabled="sending || !draft.trim()">发送</t-button>
        </form>
        <p v-else class="inbox-empty">可以查看之前的对话。</p>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { getRecruitmentChat, sendRecruitmentMessage } from '../../services/api'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useAuthStore } from '../../stores/authStore'
import type { RecruitmentChat } from '../../types/recruitment'

const props = defineProps<{ roundId: string }>()
const auth = useAuthStore()
const myId = computed(() => auth.currentUser?.id)
const inbox = ref<RecruitmentChat>()
const activeId = ref('')
const drafts = ref<Record<string, string>>({})
const draft = computed({
  get: () => drafts.value[activeId.value] || '',
  set: (value: string) => { drafts.value[activeId.value] = value }
})
const sending = ref(false)
const error = ref('')
const transcript = ref<HTMLElement>()
const contact = computed(() => inbox.value?.peers.find(peer => peer.id === activeId.value))
const messages = computed(() => inbox.value?.messages.filter(message =>
  message.senderId === activeId.value || message.recipientId === activeId.value) || [])
let version = 0

const time = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
function clock(value: string) {
  return time.format(new Date(value))
}

function install(value: RecruitmentChat) {
  inbox.value = value
  if (!value.peers.some(peer => peer.id === activeId.value)) activeId.value = value.peers[0]?.id || ''
  error.value = ''
}

async function load() {
  const iteration = ++version
  try {
    const value = await getRecruitmentChat(props.roundId)
    if (iteration === version) install(value)
  } catch (issue) {
    if (iteration === version) error.value = issue instanceof Error ? issue.message : '加载私聊失败。'
  }
}

async function send() {
  if (!contact.value?.canMessage || !draft.value.trim() || sending.value) return
  sending.value = true
  const recipient = activeId.value
  const text = draft.value
  try {
    const value = await sendRecruitmentMessage(props.roundId, recipient, text)
    if (drafts.value[recipient] === text) delete drafts.value[recipient]
    version++
    install(value)
  } catch (issue) {
    error.value = issue instanceof Error ? issue.message : '发送失败。'
  } finally {
    sending.value = false
  }
}

watch([activeId, () => messages.value[messages.value.length - 1]?.id], async () => {
  await nextTick()
  if (transcript.value) transcript.value.scrollTop = transcript.value.scrollHeight
})
onMounted(load)
useSfRefresh(load, /\/teams\/recruitment|\/concurrent\/release/)
</script>

<style scoped>
.inbox-layout { display: grid; grid-template-columns: minmax(140px, 1fr) minmax(0, 3fr); gap: 12px; }
.inbox-peers { display: grid; align-content: start; gap: 5px; max-height: 490px; overflow: auto; }
.inbox-peers button { display: grid; gap: 3px; text-align: left; padding: 9px 11px; border: 1px solid var(--line); border-radius: 9px; background: var(--surface); color: var(--ink); cursor: pointer; }
.inbox-peers button[aria-pressed='true'] { background: var(--accent-soft); border-color: var(--accent); }
.inbox-thread { min-width: 0; border: 1px solid var(--line); border-radius: 12px; padding: 14px; background: var(--surface-muted); }
.inbox-thread h3, .inbox-thread p { margin: 0; }
.inbox-transcript { display: flex; flex-direction: column; gap: 10px; height: min(45vh, 360px); min-height: 150px; overflow: auto; margin: 12px 0; }
.inbox-transcript article { align-self: flex-start; max-width: 85%; }
.inbox-transcript article.is-own { align-self: flex-end; text-align: right; }
.inbox-transcript article p { padding: 7px 10px; border-radius: 9px; background: var(--surface); text-align: left; overflow-wrap: anywhere; white-space: pre-wrap; }
.inbox-transcript article.is-own p { background: var(--accent-soft); }
.inbox-empty, .inbox-transcript small, .inbox-peers small { color: var(--ink-muted); }
.inbox-compose { display: flex; align-items: flex-end; gap: 7px; }
.inbox-compose textarea { flex: 1; min-width: 0; padding: 8px; resize: vertical; font: inherit; color: var(--ink); background: var(--surface); border: 1px solid var(--line); border-radius: 8px; }
.inbox-error { color: var(--td-error-color); }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); }
@media (max-width: 600px) {
  .inbox-layout { grid-template-columns: minmax(0, 1fr); }
  .inbox-peers { display: flex; max-height: initial; }
  .inbox-peers button { flex-shrink: 0; }
}
</style>
