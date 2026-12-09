<template>
  <div class="chat-room work-view" data-layout="chat" data-view="ChatView">
    <div class="chat-header">
      <h1 class="chat-title">聊天室</h1>
      <div class="chat-actions">
        <t-input
          v-model="searchKeyword"
          placeholder="搜索消息..."
          clearable
          @change="handleSearch"
          style="width: 200px"
        />
        <label v-if="authStore.isAdmin" class="chat-switch">
          <span class="chat-switch-label">{{ chatStore.enabled ? '允许发言' : '已关闭发言' }}</span>
          <t-switch
            :value="chatStore.enabled"
            :loading="chatStore.configLoading"
            @change="handleToggleChat"
          />
        </label>
        <t-button
          v-if="authStore.isAdmin"
          theme="danger"
          variant="outline"
          @click="handleClearAll"
        >
          清空聊天
        </t-button>
      </div>
    </div>

    <div v-if="!chatStore.enabled" class="chat-disabled-banner">
      <t-icon name="lock-on" size="16px" />
      <span>
        {{ authStore.isAdmin ? '已关闭全体成员发言，可随时重新开启' : '管理员已关闭聊天室发言，暂时只能查看历史消息' }}
      </span>
    </div>

    <div class="chat-messages" ref="messagesContainer">
      <!-- 加载更多按钮放在顶部，加载更旧的消息 -->
      <div v-if="chatStore.messages.length < chatStore.total" class="load-more">
        <t-button
          theme="primary"
          variant="outline"
          size="small"
          :loading="chatStore.loading"
          @click="handleLoadMore"
        >
          加载更多历史消息
        </t-button>
      </div>

      <t-loading :loading="chatStore.loading && chatStore.messages.length === 0" text="加载中...">
        <div v-if="chatStore.messages.length === 0" class="empty-state">
          <t-icon name="chat" size="48px" />
          <p>暂无消息</p>
        </div>
        <div v-else class="message-list">
          <div
            v-for="message in reversedMessages"
            :key="message.id"
            class="message-item"
            :class="{ 'is-mine': message.senderId === authStore.currentUser?.id }"
          >
            <div class="message-avatar">
              <t-avatar
                :image="getAvatarUrl(message.senderAvatar)"
                :alt="message.senderName"
                size="40px"
              >
                {{ message.senderName ? message.senderName.charAt(0) : '?' }}
              </t-avatar>
            </div>
            <div class="message-content">
              <div class="message-header">
                <span class="sender-name">{{ message.senderName }}</span>
                <t-tag
                  :theme="message.senderRole === 'admin' ? 'primary' : 'success'"
                  size="small"
                  variant="light"
                >
                  {{ message.senderRole === 'admin' ? '管理员' : '选手' }}
                </t-tag>
                <span class="message-time">{{ formatTime(message.createdAt) }}</span>
              </div>
              <div class="message-text">{{ message.content }}</div>
              <div class="message-actions" v-if="canDelete(message)">
                <t-button
                  theme="danger"
                  variant="text"
                  size="small"
                  @click="handleDelete(message.id)"
                >
                  删除
                </t-button>
              </div>
            </div>
          </div>
        </div>
      </t-loading>
    </div>

    <div class="chat-input-area">
      <t-textarea
        v-model="inputMessage"
        :placeholder="chatStore.enabled ? '输入消息...' : '聊天室已关闭发言，暂时无法发送'"
        :disabled="!chatStore.enabled"
        :autosize="{ minRows: 1, maxRows: 4 }"
        @keydown.enter.exact="handleSend"
      />
      <t-button
        theme="primary"
        :disabled="!chatStore.enabled || !inputMessage.trim()"
        :loading="sending"
        @click="handleSend"
      >
        发送
      </t-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue'
import { useSfRefresh } from '../composables/useSfRefresh'
import { MessagePlugin } from 'tdesign-vue-next'
import { useChatStore } from '../stores/chatStore'
import { useAuthStore } from '../stores/authStore'
import { getAvatarUrl } from '../services/api'
import type { ChatMessage } from '../types/chat'

const chatStore = useChatStore()
const authStore = useAuthStore()

const messagesContainer = ref<HTMLElement | null>(null)
const inputMessage = ref('')
const searchKeyword = ref('')
const sending = ref(false)
let pollTimer: ReturnType<typeof setInterval> | null = null

// 反转消息列表，让最新的消息在底部
const reversedMessages = computed(() => {
  return [...chatStore.messages].reverse()
})

// 头像 URL 由 services/api 的 getAvatarUrl 统一处理（跟随当前后端地址）

// 格式化时间
function formatTime(dateString: string): string {
  const date = new Date(dateString)
  const now = new Date()
  const diff = now.getTime() - date.getTime()
  const minutes = Math.floor(diff / 60000)
  const hours = Math.floor(diff / 3600000)
  const days = Math.floor(diff / 86400000)

  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes}分钟前`
  if (hours < 24) return `${hours}小时前`
  if (days < 7) return `${days}天前`

  return date.toLocaleDateString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

// 判断是否可以删除消息
function canDelete(message: ChatMessage): boolean {
  // 管理员可以删除任意消息
  if (authStore.isAdmin) return true
  // 选手只能删除自己的消息
  return message.senderId === authStore.currentUser?.id
}

// 发送消息
async function handleSend(e?: KeyboardEvent) {
  // 如果是回车键且按下了 Shift，则不发送（换行）
  if (e && e.shiftKey) return
  if (e) e.preventDefault()

  if (!chatStore.enabled) {
    MessagePlugin.warning('聊天室已关闭发言')
    return
  }

  const content = inputMessage.value.trim()
  if (!content) return

  sending.value = true
  try {
    const result = await chatStore.sendMessage(content)
    if (result.success) {
      inputMessage.value = ''
      MessagePlugin.success('发送成功')
      scrollToBottom()
    } else {
      MessagePlugin.error(result.error || '发送失败')
    }
  } catch (error) {
    MessagePlugin.error('发送失败')
  } finally {
    sending.value = false
  }
}

// 管理员切换聊天室发言开关
async function handleToggleChat(value: boolean) {
  const ok = await chatStore.setEnabled(value)
  if (ok) {
    MessagePlugin.success(value ? '已开启聊天室发言' : '已关闭聊天室发言')
  } else {
    MessagePlugin.error('操作失败，请重试')
  }
}

// 删除消息
async function handleDelete(messageId: string) {
  try {
    const success = await chatStore.deleteMessage(messageId)
    if (success) {
      MessagePlugin.success('删除成功')
    } else {
      MessagePlugin.error('删除失败')
    }
  } catch (error) {
    MessagePlugin.error('删除失败')
  }
}

// 清空所有消息
async function handleClearAll() {
  if (await chatStore.clearAllMessages()) {
    MessagePlugin.success('已清空所有消息')
  } else {
    MessagePlugin.error('清空失败')
  }
}

// 搜索消息
function handleSearch() {
  chatStore.fetchMessages(1, 50, searchKeyword.value)
}

// 加载更多
async function handleLoadMore() {
  await chatStore.loadMore(searchKeyword.value)
}

// 滚动到底部
function scrollToBottom() {
  void nextTick(() => {
    const container = messagesContainer.value
    if (container) container.scrollTop = container.scrollHeight
  })
}

// 轮询检查新消息
let polling = false
let disposed = false

async function pollUnread() {
  if (disposed || polling || document.hidden || searchKeyword.value.trim()) return
  polling = true
  try {
    await chatStore.fetchConfig()
    await chatStore.checkUnread()
    if (!disposed && chatStore.unreadCount > 0) {
      await chatStore.fetchMessages(1, 50, searchKeyword.value)
      chatStore.resetUnread()
      scrollToBottom()
    }
  } finally {
    polling = false
  }
}

function startPolling() {
  pollTimer = setInterval(pollUnread, 10000)
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

// websocket：任意写操作（发送消息、开关发言等）后立即刷新消息列表和配置
useSfRefresh(async () => {
  await Promise.all([
    chatStore.fetchMessages(1, 50, searchKeyword.value),
    chatStore.fetchConfig()
  ])
  scrollToBottom()
}, '/chat')

onMounted(async () => {
  await Promise.all([
    chatStore.fetchMessages(1, 50, searchKeyword.value),
    chatStore.fetchConfig()
  ])
  if (disposed) return
  scrollToBottom()
  startPolling()
  document.addEventListener('visibilitychange', pollUnread)
})

onUnmounted(() => {
  disposed = true
  stopPolling()
  document.removeEventListener('visibilitychange', pollUnread)
})
</script>

<style lang="scss" scoped>
.chat-room {
  display: flex;
  flex-direction: column;
  height: calc(100vh - 120px);
  background: var(--surface);
  border-radius: 12px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
  overflow: hidden;
}

.chat-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid #e5e7eb;
  background: linear-gradient(135deg, #3860df 0%, #764ba2 100%);
  color: #fff;

  .chat-title {
    margin: 0;
    font-size: 18px;
    font-weight: 600;
  }

  .chat-actions {
    display: flex;
    gap: 12px;
    align-items: center;

    :deep(.t-input) {
      background: rgba(255, 255, 255, 0.9);
    }
  }

  .chat-switch {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 4px;
    color: #fff;
    font-size: 13px;
    white-space: nowrap;
    cursor: pointer;

    .chat-switch-label {
      opacity: 0.92;
    }
  }
}

.chat-disabled-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 20px;
  background: #fff7e6;
  border-bottom: 1px solid #ffe7ba;
  color: #ad6800;
  font-size: 13px;
}

.chat-messages {
  flex: 1;
  overflow-y: auto;
  padding: 20px;

  .load-more {
    text-align: center;
    margin-bottom: 16px;
  }
  background: #f9fafb;

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: #9ca3af;

    p {
      margin-top: 12px;
      font-size: 14px;
    }
  }

  .message-list {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .message-item {
    display: flex;
    gap: 12px;
    animation: fadeIn 0.3s ease-in;

    &.is-mine {
      flex-direction: row-reverse;

      .message-content {
        align-items: flex-end;

        .message-text {
          background: linear-gradient(135deg, #3860df 0%, #764ba2 100%);
          color: #fff;
          border-radius: 12px 0 12px 12px;
        }

        .message-header {
          flex-direction: row-reverse;
        }
      }
    }

    .message-avatar {
      flex-shrink: 0;
    }

    .message-content {
      display: flex;
      flex-direction: column;
      gap: 4px;
      max-width: 60%;

      .message-header {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 13px;

        .sender-name {
          font-weight: 600;
          color: var(--ink);
        }

        .message-time {
          color: #9ca3af;
          font-size: 12px;
        }
      }

      .message-text {
        padding: 10px 14px;
        background: var(--surface);
        border-radius: 0 12px 12px 12px;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
        word-break: break-word;
        white-space: pre-wrap;
        line-height: 1.5;
      }

      .message-actions {
        display: flex;
        gap: 8px;
      }
    }
  }

  .load-more {
    display: flex;
    justify-content: center;
    margin-top: 16px;
  }
}

.chat-input-area {
  display: flex;
  gap: 12px;
  padding: 16px 20px;
  border-top: 1px solid #e5e7eb;
  background: var(--surface);

  :deep(.t-textarea) {
    flex: 1;
  }

  .t-button {
    align-self: flex-end;
  }
}

@keyframes fadeIn {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

// 移动端适配
@media (max-width: 768px) {
  .chat-header {
    flex-direction: column;
    gap: 12px;
    align-items: flex-start;

    .chat-actions {
      width: 100%;
      flex-direction: column;

      :deep(.t-input) {
        width: 100% !important;
      }
    }
  }

  .message-item {
    .message-content {
      max-width: 75% !important;
    }
  }
}
</style>
