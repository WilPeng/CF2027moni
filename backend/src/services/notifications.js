const { createHash, randomUUID } = require('node:crypto')
const webPush = require('web-push')
const { getCollection } = require('../config/db')
const { broadcastNotification } = require('../socket/sfGame')

const notices = () => getCollection('GameNotification')
const devices = () => getCollection('NotificationDevice')
const defaults = { stage: true, admin: true, chat: false, teamChat: false, sound: true }
const pushHosts = new Set([
  'fcm.googleapis.com', 'updates.push.services.mozilla.com', 'push.services.mozilla.com',
  'web.push.apple.com', 'wns2-by3p.notify.windows.com'
])
const deviceId = endpoint => createHash('sha256').update(endpoint).digest('hex')

function isPushEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return false
  try {
    const url = new URL(endpoint)
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash &&
      (pushHosts.has(url.hostname) || url.hostname.endsWith('.notify.windows.com') ||
        url.hostname.endsWith('.push.apple.com'))
  } catch {
    return false
  }
}

function parseSubscription(value) {
  const { endpoint, keys } = value || {}
  const validKey = (key, length) => typeof key === 'string' && /^[\w-]+$/.test(key) &&
    Buffer.from(key, 'base64url').length === length
  if (!isPushEndpoint(endpoint) || !validKey(keys?.p256dh, 65) || !validKey(keys?.auth, 16)) return null
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }
}

function parsePreferences(value) {
  return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [
    key, typeof value?.[key] === 'boolean' ? value[key] : fallback
  ]))
}

async function getVapid() {
  const settings = getCollection('NotificationSettings')
  const filter = { _id: 'web-push' }
  let keys = await settings.findOne(filter)
  if (!keys) {
    const generated = webPush.generateVAPIDKeys()
    try {
      keys = await settings.findOneAndUpdate(filter, { $setOnInsert: generated }, {
        upsert: true, returnDocument: 'after'
      })
    } catch (error) {
      if (error.code !== 11000) throw error
      keys = await settings.findOne(filter)
    }
  }
  return {
    subject: process.env.WEB_PUSH_SUBJECT || 'https://cf.wil-bigbrother-game.site',
    publicKey: keys.publicKey,
    privateKey: keys.privateKey
  }
}

async function initNotificationIndexes() {
  await Promise.all([
    notices().createIndex({ gameId: 1, createdAt: -1 }),
    notices().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    devices().createIndex({ gameId: 1, userId: 1 }),
    devices().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  ])
}

async function saveDevice(req, subscription, preferences) {
  const { sessionId, activePlayerId, expiresAt } = req.authSession
  if (req.user.userId !== activePlayerId) return false
  const _id = deviceId(subscription.endpoint)
  const update = {
    gameId: req.gameId, sessionId, userId: req.user.userId, role: req.user.role, expiresAt,
    subscription, preferences, updatedAt: new Date(), revision: randomUUID()
  }
  await devices().updateOne({ _id }, { $set: update }, { upsert: true })
  return true
}

const deviceFilter = (req, endpoint) => ({
  _id: deviceId(endpoint), gameId: req.gameId, sessionId: req.authSession.sessionId,
  userId: req.user.userId, expiresAt: { $gt: new Date() }
})

async function sendToDevice(device, notice, vapidDetails) {
  const session = await getCollection('AuthSession').findOne({
    _id: device.sessionId, expiresAt: { $gt: new Date() },
    $or: [{ activePlayerId: device.userId }, { activePlayerId: { $exists: false }, userId: device.userId }]
  }, { projection: { _id: 1 } })
  const deviceVersion = { _id: device._id, revision: device.revision }
  if (!session) {
    await devices().deleteOne(deviceVersion)
    return false
  }
  if (!await devices().findOne(deviceVersion, { projection: { _id: 1 } })) return false

  const chat = notice.category === 'chat' || notice.category === 'teamChat'
  try {
    await webPush.sendNotification(device.subscription, JSON.stringify({
      ...notice, silent: !device.preferences.sound,
      path: notice.category === 'chat' && device.role === 'admin'
        ? `/games/${notice.gameId}/admin/chat` : notice.path
    }), {
      vapidDetails, timeout: 5000, TTL: chat ? 180 : 3600, urgency: chat ? 'normal' : 'high',
      ...(chat ? { topic: notice.category } : {})
    })
    return true
  } catch (error) {
    if ([404, 410].includes(error.statusCode)) {
      await devices().deleteOne(deviceVersion)
      return false
    }
    throw error
  }
}

function reportNotificationError(error) {
  console.warn('[Notifications] Delivery failed:', error.statusCode || error.code || error.name)
}

async function fanOut(notice, { recipients, senderId, playersOnly = false }) {
  const filter = {
    gameId: notice.gameId, expiresAt: { $gt: new Date() }, [`preferences.${notice.category}`]: true
  }
  if (playersOnly) filter.role = { $in: ['player', 'captain'] }
  if (recipients || senderId) {
    filter.userId = { ...(recipients ? { $in: recipients } : {}), ...(senderId ? { $ne: senderId } : {}) }
  }
  const cursor = devices().find(filter)
  let batch = []
  let vapid
  for await (const device of cursor) {
    vapid ||= await getVapid()
    batch.push(sendToDevice(device, notice, vapid).catch(reportNotificationError))
    if (batch.length >= 12) {
      await Promise.all(batch)
      batch = []
    }
  }
  await Promise.all(batch)
}

async function publishNotice(gameId, payload, audience = {}) {
  const notice = { ...payload, gameId, id: randomUUID(), createdAt: new Date().toISOString() }
  if (notice.category === 'admin' || notice.category === 'stage') {
    await notices().insertOne({ ...notice, expiresAt: new Date(Date.now() + 30 * 86400000) })
  }
  broadcastNotification(notice, audience)
  void fanOut(notice, audience).catch(reportNotificationError)
  return notice
}

function notifyPublicChat(gameId, { senderId, senderName, content }) {
  void publishNotice(gameId, {
    category: 'chat', title: '全员聊天室有新消息',
    body: `${senderName}：${content.slice(0, 100)}`,
    path: `/games/${gameId}/player/chat`
  }, { senderId }).catch(reportNotificationError)
}

function notifyStageChange(gameId, previous, next) {
  if (!previous || (previous.currentRound === next.currentRound && previous.currentStage === next.currentStage)) return
  const { getStageName } = require('../utils/helpers')
  void publishNotice(gameId, {
    category: 'stage', title: '赛程已切换',
    body: `第 ${next.currentRound} 公 · ${getStageName(next.currentStage)}。请前往选手工作台查看当前任务。`,
    path: `/games/${gameId}/player/home`
  }, { playersOnly: true }).catch(reportNotificationError)
}

module.exports = {
  notices, devices, getVapid, initNotificationIndexes, parseSubscription, isPushEndpoint,
  parsePreferences, saveDevice, deviceFilter, sendToDevice, publishNotice, notifyPublicChat, notifyStageChange, reportNotificationError
}
