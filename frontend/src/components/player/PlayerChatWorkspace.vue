<template>
  <section class="chat-workspace" :class="{ 'chat-workspace-full': fullscreen }">
    <header class="workspace-heading">
      <div class="workspace-limit heading-row">
        <div class="heading-mark"><ChatIcon aria-hidden="true" /></div>
        <div class="heading-copy">
          <h1 :id="fullscreen ? 'chat-dialog-heading' : undefined">聊天室</h1>
          <p v-if="automatic && fullscreen" role="status">{{ tab === 'team' ? '队内聊天室' : '全员聊天室' }}有新消息</p>
        </div>
        <div v-if="fullscreen" class="heading-actions">
          <button type="button" class="snooze" @click="$emit('snooze')">
            <TimeIcon aria-hidden="true" /> <span>暂停弹窗 10 分钟</span>
          </button>
          <button type="button" class="close-chat" aria-label="关闭聊天室" autofocus @click="$emit('close')"><CloseIcon /></button>
        </div>
      </div>
    </header>

    <div class="workspace-switcher">
      <div class="workspace-limit switcher-row">
        <div class="room-tabs" role="tablist" aria-label="聊天室" @keydown="navigateTabs">
          <button
            v-for="item in tabs" :id="`${id}-tab-${item.key}`" :key="item.key" type="button" role="tab"
            :aria-selected="tab === item.key" :tabindex="tab === item.key ? 0 : -1" :aria-controls="`${id}-panel-${item.key}`"
            @click="selectTab(item.key)"
          >
            <component :is="item.icon" aria-hidden="true" />
            {{ item.label }}
            <span v-if="item.count" class="room-count" :aria-label="`${item.count} 条未读`">{{ item.count > 99 ? '99+' : item.count }}</span>
          </button>
        </div>
        <label v-if="tab === 'team' && roundOptions.length" class="round-select">
          <CalendarIcon aria-hidden="true" />
          <select aria-label="队内聊天室公演轮次" :value="activeRound" @change="selectRound">
            <option v-for="option in roundOptions" :key="option" :value="option">
              第 {{ option }} 公演{{ option === chat.currentRound.value ? ' · 当前' : '' }}{{ unreadForRound(option) ? ` · ${unreadForRound(option)} 未读` : '' }}
            </option>
          </select>
        </label>
      </div>
    </div>

    <div
      v-for="item in tabs" v-show="tab === item.key" :id="`${id}-panel-${item.key}`" :key="item.key"
      class="workspace-panel" role="tabpanel" :aria-labelledby="`${id}-tab-${item.key}`"
    >
      <PlayerChatThread v-if="tab === item.key && (item.key === 'public' || activeRound)"
        :key="`${chat.identity.value}:${item.key === 'team' ? activeRound : 'public'}`"
        :tab="item.key" :round="activeRound" :active="active" />
      <div v-else-if="tab === item.key" class="workspace-empty">
        <UsergroupIcon aria-hidden="true" />
        <p>公演开始并加入队伍后，即可在这里聊天。</p>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick } from 'vue'
import { CalendarIcon, ChatIcon, CloseIcon, TimeIcon, UsergroupIcon } from 'tdesign-icons-vue-next'
import { type ChatTab, usePlayerChat } from '../../composables/usePlayerChat'
import PlayerChatThread from './PlayerChatThread.vue'

const props = defineProps<{ tab: ChatTab; round: number; active: boolean; fullscreen?: boolean; automatic?: boolean }>()
const emit = defineEmits<{ select: [tab: ChatTab, round: number]; close: []; snooze: [] }>()
const chat = usePlayerChat()
const id = computed(() => props.fullscreen ? 'dialog-chat' : 'page-chat')
const activeRound = computed(() => props.round || chat.currentRound.value)
const tabs = computed(() => [
  { key: 'public' as const, label: '全员聊天室', icon: ChatIcon, count: chat.publicCount.value },
  { key: 'team' as const, label: '队内聊天室', icon: UsergroupIcon, count: chat.teamCount.value }
])
const roundOptions = computed(() => [...new Set([activeRound.value, ...chat.teamRoundOptions.value])]
  .filter(Boolean).sort((a, b) => b - a))

function unreadForRound(round: number) { return chat.countFor({ tab: 'team', round }) }

function selectTab(tab: ChatTab) {
  const round = tab === 'team' && !props.round
    ? roundOptions.value.find(option => unreadForRound(option)) ?? activeRound.value
    : props.round
  emit('select', tab, round)
}

function selectRound(event: Event) { emit('select', 'team', Number((event.target as HTMLSelectElement).value)) }

async function navigateTabs(event: KeyboardEvent) {
  const target = event.key === 'Home' ? 'public' : event.key === 'End' ? 'team'
    : ['ArrowLeft', 'ArrowRight'].includes(event.key) ? (props.tab === 'public' ? 'team' : 'public') : null
  if (!target) return
  event.preventDefault()
  selectTab(target)
  await nextTick()
  document.getElementById(`${id.value}-tab-${target}`)?.focus()
}
</script>

<style scoped>
.chat-workspace {
  --chat-inset: clamp(14px, 3.2vw, 36px);
  --chat-width: 930px;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: clamp(480px, 76dvh, 880px);
  overflow: hidden;
  border: 3px solid var(--line);
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--depth);
}
.chat-workspace-full { height: 100%; border: 0; box-shadow: none; }
.workspace-limit { width: min(100%, var(--chat-width)); margin-inline: auto; padding-inline: var(--chat-inset); }
.workspace-heading { background: #422180; color: #fffaf0; border-bottom: 3px solid var(--line); }
.heading-row { display: flex; align-items: center; gap: clamp(8px, 2vw, 16px); min-height: 76px; padding-block: 10px; }
.chat-workspace-full .heading-row { padding-top: max(10px, env(safe-area-inset-top)); }
.heading-mark {
  flex: 0 0 42px; height: 42px; display: grid; place-items: center; border: 2px solid #000;
  background: var(--color-honey); color: #171021; box-shadow: 3px 3px 0 #000; font-size: 25px;
}
.heading-copy { min-width: 0; }
.heading-copy h1 { margin: 0; font-size: clamp(1.3rem, 3.1vw, 1.8rem); line-height: 1.18; letter-spacing: .04em; }
.heading-copy p { margin: 3px 0 0; color: #f0dbff; font-size: .79rem; }
.heading-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; }
.heading-actions button { min-height: 40px; padding: 5px 9px; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.snooze { border: 1px solid #e7d8ff; background: transparent; color: #fffaf0; font-size: .75rem; }
.close-chat { width: 40px; border: 2px solid #000; background: #fffaf0; color: #1d1036; font-size: 20px; box-shadow: 2px 2px 0 #000; }
.heading-actions button:hover { background: var(--color-honey); color: #1d1036; }
.heading-actions button:focus-visible { outline-color: var(--color-electric-blue); }
.workspace-switcher { border-bottom: 1px solid var(--line); background: var(--surface); }
.switcher-row { display: flex; align-items: center; gap: 8px 18px; padding-block: 9px; }
.room-tabs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
.room-tabs button {
  display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 43px;
  border: 2px solid transparent; padding: 4px 11px; background: transparent; color: var(--ink-muted); white-space: nowrap;
}
.room-tabs button > .t-icon { font-size: 19px; flex: none; }
.room-tabs button:hover { background: var(--surface-muted); }
.room-tabs button[aria-selected="true"] { border-color: var(--line); background: var(--accent-soft); color: var(--ink); box-shadow: 2px 2px 0 var(--line); }
.room-count { padding: 0 6px; border-radius: 12px; background: var(--color-honey); color: #1d1036; font-size: .72rem; }
.round-select { display: flex; align-items: center; gap: 6px; min-width: 0; margin-left: auto; color: var(--ink-muted); }
.round-select select { min-width: 0; max-width: 100%; min-height: 38px; border: 1px solid var(--line); background: var(--surface); color: var(--ink); padding: 3px 5px; }
.workspace-panel { min-height: 0; flex: 1; }
.workspace-empty { height: 100%; display: grid; align-content: center; justify-items: center; padding: 16px; background: var(--surface-muted); color: var(--ink-muted); text-align: center; }
.workspace-empty .t-icon { color: var(--accent); font-size: 34px; }
@media (max-width: 610px) {
  .chat-workspace:not(.chat-workspace-full) { height: clamp(470px, calc(100dvh - 130px), 790px); }
  .heading-row { min-height: 62px; }
  .heading-mark { flex-basis: 35px; height: 35px; font-size: 21px; }
  .switcher-row { flex-wrap: wrap; }
  .room-tabs { width: 100%; }
  .room-tabs button { padding-inline: 5px; font-size: .84rem; }
  .round-select { margin-left: 0; font-size: .78rem; }
  .round-select select { min-height: 32px; }
}
@media (max-width: 360px) {
  .heading-actions { gap: 5px; }
  .heading-actions button { padding-inline: 5px; }
  .snooze .t-icon { display: none; }
}
</style>
