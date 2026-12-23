<template>
  <button type="button" class="chat-launcher" aria-haspopup="dialog" :aria-label="label" :title="label" @click="open">
    <ChatIcon aria-hidden="true" /><span class="launcher-label">聊天室</span>
    <span v-if="chat.total.value" class="launcher-count" aria-hidden="true">{{ chat.total.value > 99 ? '99+' : chat.total.value }}</span>
  </button>

  <dialog ref="dialog" class="chat-dialog" aria-labelledby="chat-dialog-heading" @cancel.prevent="chat.close" @close="onClose">
    <PlayerChatWorkspace v-if="chat.popup.value" :tab="chat.popup.value.tab" :round="chat.popup.value.round"
      :active="true" fullscreen :automatic="chat.popup.value.automatic"
      @select="select" @close="chat.close" @snooze="chat.snooze" />
  </dialog>
</template>

<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue'
import { ChatIcon } from 'tdesign-icons-vue-next'
import { useRoute } from 'vue-router'
import { chatRound, type ChatTab, usePlayerChat } from '../../composables/usePlayerChat'
import PlayerChatWorkspace from './PlayerChatWorkspace.vue'

const chat = usePlayerChat()
const route = useRoute()
const dialog = ref<HTMLDialogElement>()
const label = computed(() => chat.total.value ? `打开聊天室，${chat.total.value} 条未读` : '打开聊天室')

function open() {
  if (route.name === 'PlayerChat' && !chat.total.value) {
    chat.open({ tab: route.query.tab === 'team' ? 'team' : 'public', round: chatRound(route.query.round) })
  } else {
    chat.open()
  }
}

function select(tab: ChatTab, round: number) { chat.popup.value = { tab, round, automatic: false } }
function onClose() { if (!dialog.value?.open && chat.popup.value) chat.close() }

function fitViewport() {
  const element = dialog.value
  const viewport = window.visualViewport
  if (!element?.open || !viewport || viewport.scale !== 1) return
  element.style.setProperty('--chat-viewport-height', `${viewport.height}px`)
  element.style.setProperty('--chat-viewport-top', `${viewport.offsetTop}px`)
}

watch(() => !!chat.popup.value, open => {
  const element = dialog.value
  if (open && element && !element.open) {
    element.showModal()
    fitViewport()
  }
  else if (!open && element?.open) element.close()
}, { flush: 'post' })

onMounted(() => {
  window.visualViewport?.addEventListener('resize', fitViewport)
  window.visualViewport?.addEventListener('scroll', fitViewport)
})
onScopeDispose(() => {
  window.visualViewport?.removeEventListener('resize', fitViewport)
  window.visualViewport?.removeEventListener('scroll', fitViewport)
})
</script>

<style scoped>
.chat-launcher {
  position: relative; display: inline-flex; align-items: center; justify-content: center; flex: none;
  gap: 5px; min-height: 44px; min-width: 44px; padding: 0 8px; border: var(--memphis-border);
  background: var(--surface); color: var(--ink); box-shadow: 3px 3px 0 #000; white-space: nowrap; font-size: .81rem;
}
.chat-launcher:hover, .chat-launcher:focus-visible { background: var(--color-electric-blue); color: #141414; }
.chat-launcher .t-icon { font-size: 19px; flex: none; }
.launcher-count { min-width: 19px; border-radius: 12px; padding: 0 3px; background: var(--color-coral); color: #180e21; font-size: .71rem; }
.chat-dialog {
  position: fixed; inset: var(--chat-viewport-top, 0) 0 auto; width: 100%; max-width: none;
  height: 100%; height: var(--chat-viewport-height, 100dvh); max-height: none;
  margin: 0; padding: 0; border: 0; overflow: hidden; background: var(--surface); color: var(--ink);
}
@media (max-width: 740px) {
  .launcher-label { display: none; }
  .launcher-count { position: absolute; top: -6px; right: -6px; border: 1px solid #000; }
}
</style>
