const express = require('express')
const { randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const { auth, requireAdmin } = require('../middleware/auth')
const {
  notices, devices, getVapid, parseSubscription, parsePreferences, isPushEndpoint, saveDevice,
  deviceFilter, sendToDevice, publishNotice, reportNotificationError
} = require('../services/notifications')

const router = express.Router()
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
}, auth)

const fail = (res, status, error) => res.status(status).json({ success: false, error })
const success = (res, data) => res.json({ success: true, data })

function handle(action) {
  return async (req, res) => {
    try {
      await action(req, res)
    } catch (error) {
      reportNotificationError(error)
      fail(res, 503, '提醒服务暂时不可用，请稍后重试')
    }
  }
}

router.get('/config', handle(async (_req, res) => {
  success(res, { publicKey: (await getVapid()).publicKey })
}))

router.get('/', handle(async (req, res) => {
  const entries = await notices().find({ gameId: req.gameId, expiresAt: { $gt: new Date() } })
    .project({ _id: 0, expiresAt: 0 }).sort({ createdAt: -1, _id: -1 }).limit(30).toArray()
  success(res, entries)
}))

router.put('/device', handle(async (req, res) => {
  const subscription = parseSubscription(req.body?.subscription)
  if (!subscription) return fail(res, 400, '订阅信息无效，当前浏览器的推送通道可能不受支持')
  const saved = await saveDevice(req, subscription, parsePreferences(req.body?.preferences))
  if (!saved) return fail(res, 409, '当前参赛身份已切换，请刷新页面')
  success(res, true)
}))

router.delete('/device', handle(async (req, res) => {
  const endpoint = req.body?.endpoint
  if (!isPushEndpoint(endpoint)) return fail(res, 400, '订阅信息无效')
  await devices().deleteOne(deviceFilter(req, endpoint))
  success(res, true)
}))

router.post('/test', handle(async (req, res) => {
  const { endpoint, background } = req.body || {}
  if (!isPushEndpoint(endpoint)) return fail(res, 400, '订阅信息无效')
  const findDevice = () => devices().findOne(deviceFilter(req, endpoint))
  let device = await findDevice()
  if (!device) return fail(res, 404, '请先在这台设备上开启通知')
  if (background === true) {
    await delay(10000)
    device = await findDevice()
    if (!device) return fail(res, 410, '订阅已关闭或失效，请重新开启设备通知')
  }
  const delivered = await sendToDevice(device, {
    gameId: req.gameId, id: randomUUID(), category: 'test',
    title: '乘风2027 · 测试通知', body: '看到这条通知，就表示这台设备已成功接收提醒。',
    path: `/games/${req.gameId}/${req.user.role === 'admin' ? 'admin/dashboard' : 'player/home'}`
  }, await getVapid())
  if (!delivered) return fail(res, 410, '订阅已失效，请关闭后重新开启设备通知')
  success(res, true)
}))

router.post('/', requireAdmin, handle(async (req, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : ''
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : ''
  const destination = req.body?.destination
  if (!title || title.length > 50 || !body || body.length > 250 ||
    !['home', 'chat'].includes(destination)) {
    return fail(res, 400, '请输入 1 至 50 字的标题、1 至 250 字的内容，并选择打开页面')
  }
  success(res, await publishNotice(req.gameId, {
    category: 'admin', title, body, path: `/games/${req.gameId}/player/${destination}`
  }, { playersOnly: true }))
}))

module.exports = router
