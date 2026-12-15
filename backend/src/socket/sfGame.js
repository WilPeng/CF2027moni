/**
 * 通用游戏全局实时通信（乘风2027 等）
 * 命名空间: /game-realtime
 * 任意 /api/:gameId 写操作成功后广播 sf:update，使选手端/管理端无需刷新即可刷新。
 */
const { authenticateSocket } = require('./session')

let sfNamespace = null

function initSfGameSocket(io) {
  sfNamespace = io.of('/game-realtime')

  sfNamespace.use(authenticateSocket)

  sfNamespace.on('connection', (socket) => {
    const userId = socket.user?.userId || socket.user?.id
    const gameId = socket.user.gameId
    if (gameId) socket.join(`sf-${gameId}`)
    if (gameId && userId) socket.join(`sf-${gameId}-user-${userId}`)
    console.log(`[SFGame] connected: ${socket.user?.name || ''} (${userId}) game=${gameId}`)
    socket.on('disconnect', () => {
      console.log(`[SFGame] disconnected: ${socket.user?.name || ''} (${userId})`)
    })
  })

  console.log('[SFGame] Socket.IO namespace /game-realtime initialized')
}

/** 广播给指定游戏（无 gameId 时广播给全部） */
function broadcastSfGame(gameId, payload = {}) {
  if (!sfNamespace) return
  if (gameId) sfNamespace.to(`sf-${gameId}`).emit('sf:update', { gameId, ...payload })
  else sfNamespace.emit('sf:update', payload)
}

function broadcastNotification(notice, { recipients, senderId }) {
  if (!sfNamespace || (recipients && !recipients.length)) return
  const gameRoom = `sf-${notice.gameId}`
  const userRoom = id => `${gameRoom}-user-${id}`
  let room = sfNamespace.to(recipients ? recipients.map(userRoom) : gameRoom)
  if (senderId) room = room.except(userRoom(senderId))
  room.emit('sf:notification', notice)
}

module.exports = { initSfGameSocket, broadcastSfGame, broadcastNotification }
