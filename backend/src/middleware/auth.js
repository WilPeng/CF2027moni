const { InvalidSession, resolveSession } = require('../services/authSessionService')

const auth = async (req, res, next) => {
  try {
    const authHeader = req.header('Authorization')
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, error: '未提供认证令牌', code: 'NO_TOKEN' })
    }

    req.authSession = await resolveSession(authHeader.slice('Bearer '.length), req.gameId)
    req.user = req.authSession.user
  } catch (error) {
    if (error instanceof InvalidSession) {
      return res.status(401).json({ success: false, error: '令牌无效或已过期', code: 'INVALID_TOKEN' })
    }
    console.error('Session lookup failed:', error.name)
    return res.status(503).json({ success: false, error: '登录服务暂时不可用', code: 'AUTH_UNAVAILABLE' })
  }
  next()
}

const requireAdmin = (req, res, next) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ success: false, error: '需要管理员权限', code: 'FORBIDDEN' })
  }
  next()
}

module.exports = { auth, requireAdmin }
