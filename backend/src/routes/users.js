const express = require('express')
const router = express.Router()
const User = require('../models/User')
const Team = require('../models/Team')
const { auth, requireAdmin } = require('../middleware/auth')
const { generateId, logAction, sanitizeUser } = require('../utils/helpers')
const multer = require('multer')
const path = require('path')
const fs = require('fs')
const { GAME_ID } = require('../config/game')
const { revokeUserSessions } = require('../services/authSessionService')
const { isManagedLoginCode, hasManagedAccount } = require('../services/loginAccountService')
const { disconnectUser } = require('../socket/session')

const adminUser = user => sanitizeUser(user, { includeLoginCode: true })
const validLoginCode = code => typeof code === 'string' && Boolean(code.trim())
const loginCodeExists = async loginCode => Boolean(
  await User.findOne({ loginCode }) || await isManagedLoginCode(loginCode)
)
const validCredential = (code, role) => validLoginCode(code) || (role !== 'admin' && (code === '' || code === undefined))

async function endUserSessions(req, userIds) {
  for (const userId of userIds) disconnectUser(req.app.get('io'), userId)
  await revokeUserSessions(userIds)
}

// multer 头像上传配置
const avatarDir = path.join(__dirname, '..', '..', 'uploads', 'avatars')
if (!fs.existsSync(avatarDir)) fs.mkdirSync(avatarDir, { recursive: true })

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, avatarDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.png'
    cb(null, `avatar-${Date.now()}-${generateId()}${ext}`)
  }
})

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = /^image\/(png|jpeg|jpg|gif|webp|bmp)$/i
    if (allowed.test(file.mimetype)) return cb(null, true)
    cb(new Error('只能上传图片文件 (jpg/png/gif/webp/bmp)'))
  }
})

router.get('/', auth, async (req, res) => {
  try {
    const { keyword, role, status, teamId, page, pageSize } = req.query

    const filter = {}
    if (typeof keyword === 'string' && keyword) filter.keyword = keyword
    if (typeof role === 'string' && role) filter.role = role
    if (typeof status === 'string' && status) filter.status = status
    if (typeof teamId === 'string' && teamId) filter.teamId = teamId
    if (page) filter.page = page
    if (pageSize) filter.pageSize = pageSize

    const isAdmin = req.user.role === 'admin'
    const result = await User.search(filter, { includeLoginCode: isAdmin })
    const listData = result.list.map(u => isAdmin ? adminUser(u) : sanitizeUser(u))

    res.json({
      success: true,
      data: {
        list: listData,
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
        totalPages: result.totalPages
      }
    })
  } catch (error) {
    console.error('Get users error:', error)
    res.status(500).json({ success: false, error: '获取用户列表失败', code: 'SERVER_ERROR' })
  }
})

router.get('/stats', auth, requireAdmin, async (req, res) => {
  try {
    const stats = await User.stats()
    res.json({ success: true, data: stats })
  } catch (error) {
    console.error('Get user stats error:', error)
    res.status(500).json({ success: false, error: '获取用户统计失败', code: 'SERVER_ERROR' })
  }
})

router.get('/:id', auth, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.params.id })
    if (!user) {
      return res.status(404).json({ success: false, error: '用户不存在', code: 'USER_NOT_FOUND' })
    }
    const userObj = req.user.role === 'admin' ? adminUser(user) : sanitizeUser(user)
    res.json({ success: true, data: userObj })
  } catch (error) {
    console.error('Get user error:', error)
    res.status(500).json({ success: false, error: '获取用户信息失败', code: 'SERVER_ERROR' })
  }
})

router.post('/', auth, requireAdmin, async (req, res) => {
  try {
    const { name, loginCode, role, status, teamId, attributes, trainingCount, avatar } = req.body

    if (!name || !validCredential(loginCode, role)) {
      return res.status(400).json({ success: false, error: '请填写姓名和有效的登录码（参赛身份可留空）', code: 'MISSING_PARAMS' })
    }

    if (loginCode && await loginCodeExists(loginCode)) {
      return res.status(400).json({ success: false, error: '登录码已存在', code: 'LOGIN_CODE_EXISTS' })
    }

    const user = new User({
      id: generateId(),
      gameId: GAME_ID,
      name,
      loginCode,
      role: role || 'player',
      status: status || 'active',
      teamId: teamId || null,
      avatar: avatar || null,
      hasLogin: false,
      attributes: {
        vocal: attributes && attributes.vocal !== undefined ? attributes.vocal : 30,
        dance: attributes && attributes.dance !== undefined ? attributes.dance : 30,
        charm: attributes && attributes.charm !== undefined ? attributes.charm : 30
      },
      trainingCount: trainingCount !== undefined ? trainingCount : 0
    })

    await user.save()

    if (user.teamId) {
      const team = await Team.findOne({ id: user.teamId })
      if (team) {
        if (!team.memberIds.includes(user.id)) {
          team.memberIds.push(user.id)
          await team.save()
        }
      }
    }

    await logAction(req.user.userId, req.user.name, req.user.role, 'create_user', 'user', user.id, `创建用户 ${name}`)

    const userObj = adminUser(user)

    res.status(201).json({ success: true, data: userObj })
  } catch (error) {
    console.error('Create user error:', error)
    res.status(500).json({ success: false, error: '创建用户失败', code: 'SERVER_ERROR' })
  }
})

// ===== POST /api/users/randomize-attributes - 一键随机全部（非管理员）选手属性 =====
router.post('/randomize-attributes', auth, requireAdmin, async (req, res) => {
  try {
    let { min, max, playerIds } = req.body || {}
    min = parseInt(min)
    max = parseInt(max)
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
      return res.status(400).json({ success: false, error: '范围不合法（需 最小值 ≤ 最大值）', code: 'INVALID_RANGE' })
    }
    const query = { role: { $ne: 'admin' } }
    if (Array.isArray(playerIds) && playerIds.length) query.id = { $in: playerIds }
    const users = await User.find(query)
    const rand = () => Math.floor(Math.random() * (max - min + 1)) + min
    let count = 0
    for (const u of users) {
      u.attributes = u.attributes || { vocal: 30, dance: 30, charm: 30 }
      u.attributes.vocal = rand()
      u.attributes.dance = rand()
      u.attributes.charm = rand()
      await u.save()
      count++
    }
    try {
      await logAction(req.user.userId, req.user.name || 'admin', 'admin', 'USER_RANDOMIZE_ATTR', 'user', 'all',
        `一键随机属性：范围 ${min}~${max}，共 ${count} 位选手`)
    } catch (le) { /* ignore */ }
    res.json({ success: true, data: { count, min, max } })
  } catch (e) {
    console.error('Randomize attributes error:', e)
    res.status(500).json({ success: false, error: '随机属性失败', code: 'SERVER_ERROR' })
  }
})

router.post('/batch', auth, requireAdmin, async (req, res) => {
  try {
    const { users } = req.body

    if (!users || !Array.isArray(users) || users.length === 0) {
      return res.status(400).json({ success: false, error: '用户列表不能为空', code: 'MISSING_PARAMS' })
    }

    const created = []
    const errors = []

    for (let i = 0; i < users.length; i++) {
      const userData = users[i]
      try {
        if (!userData?.name || !validCredential(userData.loginCode, userData.role)) {
          errors.push({ index: i, error: '请填写姓名和有效的登录码（参赛身份可留空）' })
          continue
        }

        if (userData.loginCode && await loginCodeExists(userData.loginCode)) {
          errors.push({ index: i, loginCode: userData.loginCode, error: '登录码已存在' })
          continue
        }

        const user = new User({
          id: generateId(),
          gameId: GAME_ID,
          name: userData.name,
          loginCode: userData.loginCode,
          role: userData.role || 'player',
          status: userData.status || 'active',
          teamId: userData.teamId || null,
          hasLogin: false,
          attributes: {
            vocal: userData.attributes && userData.attributes.vocal !== undefined ? userData.attributes.vocal : 30,
            dance: userData.attributes && userData.attributes.dance !== undefined ? userData.attributes.dance : 30,
            charm: userData.attributes && userData.attributes.charm !== undefined ? userData.attributes.charm : 30
          },
          trainingCount: userData.trainingCount !== undefined ? userData.trainingCount : 0
        })

        await user.save()

        if (user.teamId) {
          const team = await Team.findOne({ id: user.teamId })
          if (team) {
            if (!team.memberIds.includes(user.id)) {
              team.memberIds.push(user.id)
              await team.save()
            }
          }
        }

        created.push(user)
      } catch (err) {
        errors.push({ index: i, error: err.message })
      }
    }

    await logAction(req.user.userId, req.user.name, req.user.role, 'batch_create_user', 'user', 'batch', `批量创建 ${created.length} 个用户`)

    res.json({
      success: true,
      data: {
        created: created.map(adminUser),
        errors,
        successCount: created.length,
        errorCount: errors.length
      }
    })
  } catch (error) {
    console.error('Batch create users error:', error)
    res.status(500).json({ success: false, error: '批量创建用户失败', code: 'SERVER_ERROR' })
  }
})

router.put('/:id', auth, requireAdmin, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.params.id })
    if (!user) {
      return res.status(404).json({ success: false, error: '用户不存在', code: 'USER_NOT_FOUND' })
    }

    const { name, loginCode, role, status, teamId, hasLogin, attributes, trainingCount, avatar } = req.body

    if (!validCredential(loginCode ?? user.loginCode, role ?? user.role) || loginCode === null) {
      return res.status(400).json({ success: false, error: '请输入有效的登录码', code: 'INVALID_CODE' })
    }

    if (role === 'admin' && user.role !== 'admin' && await hasManagedAccount(user.id)) {
      return res.status(400).json({ success: false, error: '请先解除该参赛身份的账户关联', code: 'PLAYER_ASSIGNED' })
    }

    if (loginCode && loginCode !== user.loginCode) {
      if (await loginCodeExists(loginCode)) {
        return res.status(400).json({ success: false, error: '登录码已存在', code: 'LOGIN_CODE_EXISTS' })
      }
    }

    const oldTeamId = user.teamId
    const invalidatesSessions = (loginCode !== undefined && loginCode !== user.loginCode) ||
      (role !== undefined && (role === 'admin') !== (user.role === 'admin'))

    if (name !== undefined) user.name = name
    if (loginCode !== undefined) user.loginCode = loginCode
    if (role !== undefined) user.role = role
    if (status !== undefined) user.status = status
    if (teamId !== undefined) user.teamId = teamId
    if (hasLogin !== undefined) user.hasLogin = hasLogin
    if (avatar !== undefined) user.avatar = avatar
    if (attributes !== undefined) {
      if (attributes.vocal !== undefined) user.attributes.vocal = attributes.vocal
      if (attributes.dance !== undefined) user.attributes.dance = attributes.dance
      if (attributes.charm !== undefined) user.attributes.charm = attributes.charm
    }
    if (trainingCount !== undefined) user.trainingCount = trainingCount
    if (invalidatesSessions) user.hasLogin = false

    await user.save()
    if (invalidatesSessions) await endUserSessions(req, [user.id])

    if (teamId !== undefined && teamId !== oldTeamId) {
      if (oldTeamId) {
        const oldTeam = await Team.findOne({ id: oldTeamId })
        if (oldTeam) {
          oldTeam.memberIds = oldTeam.memberIds.filter(id => id !== user.id)
          await oldTeam.save()
        }
      }

      if (teamId) {
        const newTeam = await Team.findOne({ id: teamId })
        if (newTeam) {
          if (!newTeam.memberIds.includes(user.id)) {
            newTeam.memberIds.push(user.id)
            await newTeam.save()
          }
        }
      }
    }

    await logAction(req.user.userId, req.user.name, req.user.role, 'update_user', 'user', user.id, `更新用户 ${user.name} 信息`)

    const userObj = adminUser(user)

    res.json({ success: true, data: userObj })
  } catch (error) {
    console.error('Update user error:', error)
    res.status(500).json({ success: false, error: '更新用户信息失败', code: 'SERVER_ERROR' })
  }
})

// 清除所有非管理员用户（用于导入覆盖模式）
// 注意：必须放在 /:id 路由之前，否则会被 /:id 匹配到导致 USER_NOT_FOUND
router.delete('/clear-non-admin', auth, requireAdmin, async (req, res) => {
  try {
    // 查找所有非管理员用户
    const nonAdminUsers = await User.find({ role: { $ne: 'admin' } })

    // 清理队伍关联
    for (const user of nonAdminUsers) {
      if (user.teamId) {
        const team = await Team.findOne({ id: user.teamId })
        if (team) {
          team.memberIds = team.memberIds.filter(id => id !== user.id)
          if (team.captainId === user.id) {
            team.captainId = team.memberIds.length > 0 ? team.memberIds[0] : null
          }
          await team.save()
        }
      }
    }

    // 删除所有非管理员用户
    await User.deleteMany({ role: { $ne: 'admin' } })
    await endUserSessions(req, nonAdminUsers.map(user => user.id))

    const deletedCount = nonAdminUsers.length
    await logAction(req.user.userId, req.user.name, req.user.role, 'clear_non_admin_users', 'user', 'batch', `清除所有非管理员用户，共 ${deletedCount} 个`)

    res.json({
      success: true,
      data: { deletedCount },
      message: `已清除 ${deletedCount} 个非管理员用户`
    })
  } catch (error) {
    console.error('Clear non-admin users error:', error)
    res.status(500).json({ success: false, error: '清除用户失败', code: 'SERVER_ERROR' })
  }
})

router.delete('/:id', auth, requireAdmin, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.params.id })
    if (!user) {
      return res.status(404).json({ success: false, error: '用户不存在', code: 'USER_NOT_FOUND' })
    }

    if (user.role === 'admin') {
      return res.status(400).json({ success: false, error: '不能删除管理员账户', code: 'CANNOT_DELETE_ADMIN' })
    }

    const teamId = user.teamId

    await User.deleteOne({ id: req.params.id })
    await endUserSessions(req, [user.id])

    if (teamId) {
      const team = await Team.findOne({ id: teamId })
      if (team) {
        team.memberIds = team.memberIds.filter(id => id !== user.id)
        if (team.captainId === user.id) {
          team.captainId = team.memberIds.length > 0 ? team.memberIds[0] : null
        }
        await team.save()
      }
    }

    await logAction(req.user.userId, req.user.name, req.user.role, 'delete_user', 'user', user.id, `删除用户 ${user.name}`)

    res.json({ success: true, data: null, message: '用户删除成功' })
  } catch (error) {
    console.error('Delete user error:', error)
    res.status(500).json({ success: false, error: '删除用户失败', code: 'SERVER_ERROR' })
  }
})

router.post('/batch-delete', auth, requireAdmin, async (req, res) => {
  try {
    const { userIds } = req.body

    if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({ success: false, error: '用户ID列表不能为空', code: 'MISSING_PARAMS' })
    }

    let deletedCount = 0
    const errors = []

    for (const userId of userIds) {
      try {
        const user = await User.findOne({ id: userId })
        if (!user) {
          errors.push({ id: userId, error: '用户不存在' })
          continue
        }

        if (user.role === 'admin') {
          errors.push({ id: userId, error: '不能删除管理员账户' })
          continue
        }

        const teamId = user.teamId
        await User.deleteOne({ id: userId })
        await endUserSessions(req, [user.id])

        if (teamId) {
          const team = await Team.findOne({ id: teamId })
          if (team) {
            team.memberIds = team.memberIds.filter(id => id !== user.id)
            if (team.captainId === user.id) {
              team.captainId = team.memberIds.length > 0 ? team.memberIds[0] : null
            }
            await team.save()
          }
        }

        deletedCount++
      } catch (err) {
        errors.push({ id: userId, error: err.message })
      }
    }

    await logAction(req.user.userId, req.user.name, req.user.role, 'batch_delete_user', 'user', 'batch', `批量删除 ${deletedCount} 个用户`)

    res.json({
      success: true,
      data: {
        deletedCount,
        errorCount: errors.length,
        errors
      }
    })
  } catch (error) {
    console.error('Batch delete users error:', error)
    res.status(500).json({ success: false, error: '批量删除用户失败', code: 'SERVER_ERROR' })
  }
})

router.put('/:id/status', auth, requireAdmin, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.params.id })
    if (!user) {
      return res.status(404).json({ success: false, error: '用户不存在', code: 'USER_NOT_FOUND' })
    }

    const { status } = req.body

    if (!['active', 'danger', 'eliminated'].includes(status)) {
      return res.status(400).json({ success: false, error: '无效的状态值', code: 'INVALID_STATUS' })
    }

    user.status = status
    await user.save()

    await logAction(req.user.userId, req.user.name, req.user.role, 'update_user_status', 'user', user.id, `更新用户 ${user.name} 状态为 ${status}`)

    const userObj = adminUser(user)

    res.json({ success: true, data: userObj })
  } catch (error) {
    console.error('Update user status error:', error)
    res.status(500).json({ success: false, error: '更新用户状态失败', code: 'SERVER_ERROR' })
  }
})

// 选手上传自己的头像（无需管理员权限，登录即可）
router.post('/me/avatar', auth, upload.single('avatar'), async (req, res) => {
  try {
    const user = await User.findOne({ id: req.user.userId })
    if (!user) {
      return res.status(404).json({ success: false, error: '用户不存在', code: 'USER_NOT_FOUND' })
    }

    if (!req.file) {
      return res.status(400).json({ success: false, error: '未上传图片文件', code: 'MISSING_FILE' })
    }

    const oldAvatar = user.avatar
    const avatarUrl = `/uploads/avatars/${req.file.filename}`
    user.avatar = avatarUrl
    await user.save()

    // 清理旧的头像文件
    if (oldAvatar && oldAvatar.startsWith('/uploads/avatars/')) {
      const oldPath = path.join(__dirname, '..', '..', oldAvatar)
      if (fs.existsSync(oldPath)) fs.unlink(oldPath, () => {})
    }

    await logAction(req.user.userId, req.user.name, req.user.role, 'upload_avatar', 'user', user.id, `用户 ${user.name} 上传头像`)

    res.json({
      success: true,
      data: {
        avatar: avatarUrl,
        userId: user.id
      }
    })
  } catch (error) {
    console.error('Upload avatar error:', error)
    if (error.message && error.message.includes('只能上传图片')) {
      return res.status(400).json({ success: false, error: error.message, code: 'INVALID_FILE_TYPE' })
    }
    res.status(500).json({ success: false, error: '上传头像失败', code: 'SERVER_ERROR' })
  }
})

// 选手删除自己的头像（无需管理员权限，登录即可）
router.delete('/me/avatar', auth, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.user.userId })
    if (!user) {
      return res.status(404).json({ success: false, error: '用户不存在', code: 'USER_NOT_FOUND' })
    }

    if (!user.avatar) {
      return res.json({ success: true, data: null, message: '该用户无头像' })
    }

    const oldAvatar = user.avatar
    user.avatar = null
    await user.save()

    if (oldAvatar && oldAvatar.startsWith('/uploads/avatars/')) {
      const oldPath = path.join(__dirname, '..', '..', oldAvatar)
      if (fs.existsSync(oldPath)) fs.unlink(oldPath, () => {})
    }

    await logAction(req.user.userId, req.user.name, req.user.role, 'delete_avatar', 'user', user.id, `用户 ${user.name} 删除头像`)

    res.json({ success: true, data: null, message: '头像删除成功' })
  } catch (error) {
    console.error('Delete avatar error:', error)
    res.status(500).json({ success: false, error: '删除头像失败', code: 'SERVER_ERROR' })
  }
})

// 管理员头像上传接口（保留，供管理员使用）
router.post('/:id/avatar', auth, requireAdmin, upload.single('avatar'), async (req, res) => {
  try {
    const user = await User.findOne({ id: req.params.id })
    if (!user) {
      return res.status(404).json({ success: false, error: '用户不存在', code: 'USER_NOT_FOUND' })
    }

    if (!req.file) {
      return res.status(400).json({ success: false, error: '未上传图片文件', code: 'MISSING_FILE' })
    }

    const oldAvatar = user.avatar
    const avatarUrl = `/uploads/avatars/${req.file.filename}`
    user.avatar = avatarUrl
    await user.save()

    // 清理旧的头像文件
    if (oldAvatar && oldAvatar.startsWith('/uploads/avatars/')) {
      const oldPath = path.join(__dirname, '..', '..', oldAvatar)
      if (fs.existsSync(oldPath)) fs.unlink(oldPath, () => {})
    }

    await logAction(req.user.userId, req.user.name, req.user.role, 'upload_avatar', 'user', user.id, `用户 ${user.name} 上传头像`)

    res.json({
      success: true,
      data: {
        avatar: avatarUrl,
        userId: user.id,
        user: adminUser(user)
      }
    })
  } catch (error) {
    console.error('Upload avatar error:', error)
    if (error.message && error.message.includes('只能上传图片')) {
      return res.status(400).json({ success: false, error: error.message, code: 'INVALID_FILE_TYPE' })
    }
    res.status(500).json({ success: false, error: '上传头像失败', code: 'SERVER_ERROR' })
  }
})

// 删除用户头像
router.delete('/:id/avatar', auth, requireAdmin, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.params.id })
    if (!user) {
      return res.status(404).json({ success: false, error: '用户不存在', code: 'USER_NOT_FOUND' })
    }

    if (!user.avatar) {
      return res.json({ success: true, data: null, message: '该用户无头像' })
    }

    const oldAvatar = user.avatar
    user.avatar = null
    await user.save()

    if (oldAvatar && oldAvatar.startsWith('/uploads/avatars/')) {
      const oldPath = path.join(__dirname, '..', '..', oldAvatar)
      if (fs.existsSync(oldPath)) fs.unlink(oldPath, () => {})
    }

    await logAction(req.user.userId, req.user.name, req.user.role, 'delete_avatar', 'user', user.id, `删除用户 ${user.name} 头像`)

    res.json({ success: true, data: null, message: '头像删除成功' })
  } catch (error) {
    console.error('Delete avatar error:', error)
    res.status(500).json({ success: false, error: '删除头像失败', code: 'SERVER_ERROR' })
  }
})

module.exports = router
