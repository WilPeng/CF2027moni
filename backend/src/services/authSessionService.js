const { createHash, createHmac, randomBytes, randomUUID } = require('node:crypto')
const jwt = require('jsonwebtoken')
const User = require('../models/User')
const { GAME_ID } = require('../config/game')
const { getCollection } = require('../config/db')
const { findAccountById, getAccountPlayers } = require('./loginAccountService')

const SESSION_SECONDS = 24 * 60 * 60
const REMEMBERED_LOGIN_MS = 30 * SESSION_SECONDS * 1000
const sessions = () => getCollection('AuthSession')
const rememberedLogins = () => getCollection('RememberedLogin')

class InvalidSession extends Error {}

function fingerprint(user) {
  const identity = user.shared ? [user.id, user.loginCode, user.revision] : [user.id, user.loginCode, user.role === 'admin']
  return createHmac('sha256', process.env.JWT_SECRET)
    .update(JSON.stringify(identity))
    .digest('hex')
}

function rememberedLoginId(token) {
  return createHash('sha256').update(token).digest('hex')
}

function isRememberedLoginToken(token) {
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)
}

async function createRememberedLogin(user) {
  const token = randomBytes(32).toString('hex')
  const expiresAt = new Date(Date.now() + REMEMBERED_LOGIN_MS)
  await rememberedLogins().insertOne({
    _id: rememberedLoginId(token), userId: user.id, expiresAt, fingerprint: fingerprint(user)
  })
  return token
}

async function resolveRememberedLogin(token, userId, gameId = GAME_ID) {
  if (!isRememberedLoginToken(token) || typeof userId !== 'string' || gameId !== GAME_ID) return null
  const remembered = await rememberedLogins().findOne({
    _id: rememberedLoginId(token), userId, expiresAt: { $gt: new Date() }
  })
  if (!remembered) return null

  const account = await findAccountById(userId)
  return account && remembered.fingerprint === fingerprint(account) ? account : null
}

async function revokeRememberedLogin(token) {
  if (isRememberedLoginToken(token)) await rememberedLogins().deleteOne({ _id: rememberedLoginId(token) })
}

function signSession(account, session, playerId) {
  return jwt.sign({
    userId: account.id, gameId: GAME_ID, playerId,
    exp: Math.floor(session.expiresAt.getTime() / 1000)
  }, process.env.JWT_SECRET, { jwtid: session._id, algorithm: 'HS256' })
}

async function createSession(account, player) {
  const id = randomUUID()
  const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000)
  const session = { _id: id, userId: account.id, expiresAt, fingerprint: fingerprint(account) }
  if (account.shared) session.activePlayerId = player.id
  await sessions().insertOne(session)
  return signSession(account, session, player.id)
}

async function resolveSession(token, gameId = GAME_ID) {
  let claims
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] })
  } catch {
    throw new InvalidSession()
  }
  if (claims.gameId !== gameId || gameId !== GAME_ID ||
    typeof claims.jti !== 'string' || typeof claims.userId !== 'string') {
    throw new InvalidSession()
  }

  const [session, account] = await Promise.all([
    sessions().findOne({ _id: claims.jti, userId: claims.userId, expiresAt: { $gt: new Date() } }),
    findAccountById(claims.userId)
  ])
  if (!session || !account || session.fingerprint !== fingerprint(account)) {
    throw new InvalidSession()
  }
  const [player] = await getAccountPlayers(account, claims.playerId || claims.userId)
  if (!player) throw new InvalidSession()

  return {
    account,
    player,
    user: { userId: player.id, name: player.name, role: player.role, status: player.status, gameId },
    sessionId: session._id,
    activePlayerId: session.activePlayerId || player.id,
    expiresAt: session.expiresAt
  }
}

async function switchSessionPlayer(authSession, playerId) {
  const { account, sessionId, activePlayerId, expiresAt } = authSession
  const [player] = await getAccountPlayers(account, playerId)
  if (!player) return null
  const session = { _id: sessionId, expiresAt }
  const result = await sessions().updateOne(
    { _id: sessionId, fingerprint: fingerprint(account), expiresAt: { $gt: new Date() } },
    { $set: { activePlayerId: player.id } }
  )
  if (!result.matchedCount) throw new InvalidSession()
  await markLogin(player.id, true)
  player.hasLogin = true
  if (activePlayerId !== player.id) await markLogin(activePlayerId, await hasActiveSession(activePlayerId))
  return { player, token: signSession(account, session, player.id) }
}

async function revokeSession(sessionId) {
  await sessions().deleteOne({ _id: sessionId })
}

async function revokeUserSessions(userIds) {
  if (!userIds.length) return
  const filter = { userId: { $in: userIds } }
  await Promise.all([sessions().deleteMany(filter), rememberedLogins().deleteMany(filter)])
}

async function revokeAccountAccess(account) {
  const filter = { userId: account.id, fingerprint: fingerprint(account) }
  await Promise.all([sessions().deleteMany(filter), rememberedLogins().deleteMany(filter)])
}

async function markLogin(userId, hasLogin) {
  await User._collection().updateOne({ id: userId }, { $set: { hasLogin } })
}

async function hasActiveSession(userId) {
  return Boolean(await sessions().findOne({
    $or: [{ userId }, { activePlayerId: userId }],
    expiresAt: { $gt: new Date() }
  }))
}

async function initSessionIndexes() {
  await sessions().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  await sessions().createIndex({ userId: 1 })
  await sessions().createIndex({ activePlayerId: 1 })
  await rememberedLogins().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  await rememberedLogins().createIndex({ userId: 1 })
}

module.exports = {
  InvalidSession, createSession, resolveSession, switchSessionPlayer, revokeSession, revokeUserSessions,
  revokeAccountAccess, markLogin, hasActiveSession, initSessionIndexes,
  createRememberedLogin, resolveRememberedLogin, revokeRememberedLogin
}
