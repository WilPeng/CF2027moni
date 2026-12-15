const express = require('express')
const router = express.Router()
const { logAction, sanitizeUser } = require('../utils/helpers')
const { auth } = require('../middleware/auth')
const { findAccountByCode, getAccountPlayers } = require('../services/loginAccountService')
const {
  InvalidSession, createSession, switchSessionPlayer, revokeSession, markLogin, hasActiveSession,
  createRememberedLogin, resolveRememberedLogin, revokeRememberedLogin
} = require('../services/authSessionService')
const { disconnectSession } = require('../socket/session')

async function completeLogin(req, res, account, remember = false) {
  const [user] = await getAccountPlayers(account)
  if (!user) {
    return res.status(403).json({ success: false, error: '此账户暂无可用的参赛身份', code: 'NO_PLAYERS' })
  }
  const token = await createSession(account, user)
  const rememberToken = remember ? await createRememberedLogin(account) : undefined
  await markLogin(user.id, true)
  user.hasLogin = true
  await logAction(user.id, user.name, user.role, 'login', 'user', user.id, `用户 ${user.name} 登录`)
  req.auditIdentity = { account, player: user }
  const profile = { id: account.id, name: account.name, role: account.role, avatar: account.avatar }
  res.set('Cache-Control', 'no-store').json({ success: true, data: sanitizeUser(user), account: profile, token, rememberToken })
}

router.post('/login', async (req, res) => {
  try {
    const { code, username, password, loginCode, remember, expectedAccountId, expectedUserId } = req.body || {}
    const loginInput = code ?? username ?? password ?? loginCode

    if (typeof loginInput !== 'string' || !loginInput.trim()) {
      return res.status(400).json({ success: false, error: '请输入有效的登录码', code: 'INVALID_CODE' })
    }

    const account = await findAccountByCode(loginInput)
    if (!account) {
      return res.status(404).json({ success: false, error: '登录码不存在', code: 'INVALID_CODE' })
    }

    const expectedId = expectedAccountId ?? expectedUserId
    if (expectedId && account.id !== expectedId) {
      return res.status(400).json({ success: false, error: '登录码与所选账号不匹配', code: 'ACCOUNT_MISMATCH' })
    }
    await completeLogin(req, res, account, remember === true)
  } catch (error) {
    console.error('Login error:', error.name)
    res.status(500).json({ success: false, error: '登录失败', code: 'SERVER_ERROR' })
  }
})

router.post('/remembered-login', async (req, res) => {
  try {
    const { rememberToken, accountId, userId } = req.body || {}
    const account = await resolveRememberedLogin(rememberToken, accountId ?? userId, req.gameId)
    if (!account) {
      return res.status(401).json({ success: false, error: '快捷登录已失效，请重新输入登录码', code: 'REMEMBERED_LOGIN_INVALID' })
    }
    await completeLogin(req, res, account)
  } catch (error) {
    console.error('Remembered login error:', error.name)
    res.status(503).json({ success: false, error: '快捷登录失败，请稍后重试', code: 'AUTH_UNAVAILABLE' })
  }
})

router.delete('/remembered-login', async (req, res) => {
  try {
    await revokeRememberedLogin(req.body?.rememberToken)
    res.json({ success: true, data: null })
  } catch (error) {
    console.error('Revoke remembered login error:', error.name)
    res.status(503).json({ success: false, error: '移除失败，请稍后重试', code: 'AUTH_UNAVAILABLE' })
  }
})

router.get('/me', auth, (req, res) => {
  res.set('Cache-Control', 'no-store').json({ success: true, data: sanitizeUser(req.authSession.player) })
})

router.get('/players', auth, async (req, res) => {
  try {
    const players = await getAccountPlayers(req.authSession.account)
    res.set('Cache-Control', 'no-store').json({
      success: true,
      data: players.map(({ id, name, avatar, status }) => ({ id, name, avatar, status }))
    })
  } catch (error) {
    console.error('List account players:', error.name)
    res.status(503).json({ success: false, error: '获取参赛身份失败', code: 'AUTH_UNAVAILABLE' })
  }
})

router.post('/switch-player', auth, async (req, res) => {
  try {
    const { playerId } = req.body || {}
    if (typeof playerId !== 'string' || !playerId) {
      return res.status(400).json({ success: false, error: '请选择参赛身份' })
    }
    const result = await switchSessionPlayer(req.authSession, playerId)
    if (!result) {
      return res.status(403).json({ success: false, error: '此参赛身份不属于当前登录账户', code: 'PLAYER_FORBIDDEN' })
    }
    disconnectSession(req.app.get('io'), req.authSession.sessionId)
    const { player, token } = result
    await logAction(player.id, player.name, player.role, 'switch_player', 'user', player.id, `切换参赛身份为 ${player.name}`)
    req.auditIdentity = { account: req.authSession.account, player }
    res.set('Cache-Control', 'no-store').json({ success: true, data: { user: sanitizeUser(player), token } })
  } catch (error) {
    if (error instanceof InvalidSession) return res.status(401).json({ success: false, error: '会话已失效' })
    console.error('Switch player:', error.name)
    res.status(503).json({ success: false, error: '切换参赛身份失败', code: 'AUTH_UNAVAILABLE' })
  }
})

router.post('/logout', auth, async (req, res) => {
  try {
    const { player: user, sessionId, activePlayerId } = req.authSession
    await revokeSession(sessionId)
    disconnectSession(req.app.get('io'), sessionId)
    await markLogin(activePlayerId, await hasActiveSession(activePlayerId))
    await logAction(user.id, user.name, user.role, 'logout', 'user', user.id, `用户 ${user.name} 登出`)
    res.json({ success: true, data: null })
  } catch (error) {
    console.error('Logout error:', error.name)
    res.status(503).json({ success: false, error: '登出失败，请重试', code: 'AUTH_UNAVAILABLE' })
  }
})

module.exports = router
