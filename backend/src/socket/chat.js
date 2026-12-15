const { v4: generateId } = require('uuid')
const ChatMessage = require('../models/ChatMessage')
const ChatConfig = require('../models/ChatConfig')
const User = require('../models/User')
const { authenticateSocket } = require('./session')
const { recordAudit } = require('../services/accessAudit')
const { publishNotice, reportNotificationError } = require('../services/notifications')

// 获取聊天室配置（默认开启）
const getChatConfig = async () => {
  const config = await ChatConfig.findOne({ id: 'default' })
  return { enabled: config ? config.enabled !== false : true }
}

const initChatSocket = (io) => {
  io.use(authenticateSocket)

  io.on('connection', async (socket) => {
    const userId = socket.user.userId || socket.user.id
    console.log(`[ChatSocket] User connected: ${userId}`)

    // 发送历史消息（最近 50 条）
    try {
      const config = await getChatConfig()
      socket.emit('chat:config', { enabled: config.enabled })
      let messages = await ChatMessage.find()
      messages.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      const recent = messages.slice(0, 50).reverse()
      const data = recent.map(m => {
        const o = m.toObject ? m.toObject() : m
        delete o._id
        o.senderAvatar = o.senderAvatar ?? null
        o.senderName = o.senderName || '未知用户'
        return o
      })
      socket.emit('chat:history', data)
    } catch (err) {
      console.error('[ChatSocket] Failed to load history:', err)
    }

    // 发送消息
    socket.on('chat:send', async (data, callback) => {
      const identity = socket.auditIdentity
      const content = data?.content
      if (typeof content !== 'string' || !content.trim()) {
        return callback?.({ success: false, error: '消息内容不能为空' })
      }

      try {
        const config = await getChatConfig()
        if (!config.enabled) return callback?.({ success: false, error: '聊天室已关闭发言', code: 'CHAT_DISABLED' })
        const userDoc = await User.findOne({ id: userId })
        const senderName = userDoc?.name || socket.user.name || '未知用户'
        const senderAvatar = userDoc?.avatar ?? null
        const senderRole = socket.user.role || 'player'

        const message = new ChatMessage({
          id: generateId(),
          senderId: userId,
          senderName,
          senderRole,
          senderAvatar,
          content: content.trim(),
          createdAt: new Date().toISOString()
        })
        await message.save()

        const msgData = message.toObject()
        delete msgData._id
        msgData.senderAvatar = msgData.senderAvatar ?? null
        msgData.senderName = msgData.senderName || '未知用户'

        // 广播给所有客户端
        io.emit('chat:message', msgData)
        const { gameId } = socket.user
        void recordAudit(socket.request, gameId, identity, {
          category: 'chat', operation: '发送消息', path: 'chat:send', method: 'SOCKET', status: 200
        })
        void publishNotice(gameId, {
          category: 'chat', title: '聊天室有新消息',
          body: `${senderName}：${message.content.slice(0, 100)}`,
          path: `/games/${gameId}/player/chat`
        }, { senderId: userId }).catch(reportNotificationError)

        callback?.({ success: true, data: msgData })
      } catch (err) {
        console.error('[ChatSocket] Send error:', err)
        callback?.({ success: false, error: '发送失败' })
      }
    })

    // 删除消息
    socket.on('chat:delete', async (data, callback) => {
      const identity = socket.auditIdentity
      const messageId = data?.messageId
      if (typeof messageId !== 'string' || !messageId) {
        return callback?.({ success: false, error: '缺少消息编号' })
      }
      try {
        const message = await ChatMessage.findOne({ id: messageId })

        if (!message) {
          return callback?.({ success: false, error: '消息不存在' })
        }

        const isSender = message.senderId === userId
        const isAdmin = socket.user.role === 'admin'

        if (!isSender && !isAdmin) {
          return callback?.({ success: false, error: '无权限删除此消息' })
        }

        await ChatMessage.deleteMany({ id: messageId })
        io.emit('chat:delete', { messageId })
        void recordAudit(socket.request, socket.user.gameId, identity, {
          category: 'chat', operation: '删除消息', path: 'chat:delete', method: 'SOCKET', status: 200
        })
        callback?.({ success: true })
      } catch (err) {
        console.error('[ChatSocket] Delete error:', err)
        callback?.({ success: false, error: '删除失败' })
      }
    })

    socket.on('disconnect', () => {
      console.log(`[ChatSocket] User disconnected: ${userId}`)
    })
  })

}

module.exports = { initChatSocket }
