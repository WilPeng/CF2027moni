const { GAME_ID } = require('../config/game')
const { resolveSession } = require('../services/authSessionService')

const sessionRoom = id => `session:${id}`
const userRoom = id => `user:${id}`

function setSocketIdentity(socket, { user, account }) {
  socket.user = user
  socket.auditIdentity = {
    account: { id: account.id, name: account.name },
    player: { id: user.userId, name: user.name, role: user.role }
  }
}

function authenticateSocket(socket, next) {
  const { token, gameId = GAME_ID } = socket.handshake.auth || {}
  if (typeof token !== 'string' || !token) return next(new Error('未提供认证令牌'))

  resolveSession(token, gameId).then(session => {
    setSocketIdentity(socket, session)
    socket.join(sessionRoom(session.sessionId))
    socket.join(userRoom(session.user.userId))

    const expiry = setTimeout(() => socket.disconnect(), Math.max(0, session.expiresAt.getTime() - Date.now()))
    expiry.unref()
    socket.once('disconnect', () => clearTimeout(expiry))

    socket.use((packet, done) => {
      resolveSession(token, gameId).then(current => {
        setSocketIdentity(socket, current)
        done()
      }, () => {
        done(new Error('令牌无效或已过期'))
        socket.disconnect()
      })
    })
    next()
  }, () => next(new Error('令牌无效或已过期')))
}

function disconnectRoom(io, room) {
  if (!io) return
  io.of('/').in(room).disconnectSockets()
  io.of('/game-realtime').in(room).disconnectSockets()
}

function disconnectSession(io, id) {
  disconnectRoom(io, sessionRoom(id))
}

function disconnectUser(io, id) {
  disconnectRoom(io, userRoom(id))
}

module.exports = { authenticateSocket, disconnectSession, disconnectUser }
