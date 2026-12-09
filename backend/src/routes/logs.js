const express = require('express')
const router = express.Router()
const OperationLog = require('../models/OperationLog')
const { auth } = require('../middleware/auth')
const { generateId } = require('../utils/helpers')
const { literalSearch, readPagination } = require('../utils/listQuery')

// 获取操作日志：管理员可查看全部（支持 userId/keyword/分页），选手只能查看自己的日志
router.get('/', auth, async (req, res) => {
  try {
    const { keyword } = req.query
    const isAdmin = req.user.role === 'admin'
    // 非管理员强制只看自己的记录，避免权限越界与无意义数据
    const userId = isAdmin && typeof req.query.userId === 'string' ? req.query.userId : req.user.userId
    const filter = literalSearch(keyword, ['userName', 'detail', 'actionType'])
    if (!isAdmin || typeof req.query.userId === 'string' && userId) filter.userId = userId

    const paging = readPagination({ page: req.query.page ?? 1, pageSize: req.query.pageSize })
    const result = await new OperationLog().findPaginated(filter, {
      sort: { createdAt: -1, _id: -1 },
      skip: paging?.skip ?? 0,
      limit: paging?.limit ?? 200,
    })
    const list = result.data.map(log => log.toObject())
    if (paging) {
      return res.json({ success: true, data: { list, total: result.total, page: paging.page, pageSize: paging.limit } })
    }
    res.json({ success: true, data: list })
  } catch (error) {
    console.error('Get logs error:', error)
    res.status(500).json({ success: false, error: '获取日志失败', code: 'SERVER_ERROR' })
  }
})

router.post('/', auth, async (req, res) => {
  try {
    const { actionType, targetType, targetId, detail } = req.body

    const log = new OperationLog({
      id: generateId(),
      userId: req.user.userId,
      userName: req.user.name || 'Unknown',
      role: req.user.role,
      actionType,
      targetType,
      targetId,
      detail,
      createdAt: new Date().toISOString()
    })
    await log.save()

    const logObj = log.toObject()
    delete logObj._id

    res.json({ success: true, data: logObj })
  } catch (error) {
    console.error('Create log error:', error)
    res.status(500).json({ success: false, error: '创建日志失败', code: 'SERVER_ERROR' })
  }
})

module.exports = router
