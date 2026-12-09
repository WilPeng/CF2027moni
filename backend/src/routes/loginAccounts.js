const express = require('express')
const User = require('../models/User')
const { auth, requireAdmin } = require('../middleware/auth')
const { generateId, logAction } = require('../utils/helpers')
const { initLoginAccounts, readAccounts, saveAccounts, isContestant, isStandalone } = require('../services/loginAccountService')
const { revokeAccountAccess, markLogin, hasActiveSession } = require('../services/authSessionService')
const { disconnectUser } = require('../socket/session')

const router = express.Router()
router.use(auth, requireAdmin)

const profile = ({ id, name, loginCode, playerIds, standalone }) => ({ id, name, loginCode, playerIds, standalone })
const standaloneAccount = user => ({
  id: user.id, name: user.name, loginCode: user.loginCode, playerIds: [user.id], standalone: true
})
const fail = (res, status, error) => res.status(status).json({ success: false, error })
const conflict = res => fail(res, 409, '绑定关系已被修改，请刷新后重试')

async function findStandalone(id, entries) {
  const user = await User.findOne({ id })
  return user && isContestant(user) && isStandalone(user, entries) ? standaloneAccount(user) : null
}

function revise(account, playerIds, changes = {}) {
  const loginCode = changes.loginCode ?? account.loginCode
  const accessChanged = !account.revision || loginCode !== account.loginCode ||
    playerIds.length !== account.playerIds.length || playerIds.some(id => !account.playerIds.includes(id))
  return {
    id: account.id, name: changes.name ?? account.name, loginCode, playerIds,
    revision: accessChanged ? generateId() : account.revision
  }
}

async function publish(req, registry, entries) {
  if (!await saveAccounts(registry, entries)) return false

  const before = registry.entries
  const previousAccountIds = new Set(before.map(account => account.id))
  const previousOwners = new Set(before.flatMap(account => account.playerIds))
  const afterById = new Map(entries.map(account => [account.id, account]))
  const outdated = before.filter(account => afterById.get(account.id)?.revision !== account.revision)
  const newlyManagedIds = new Set(entries
    .flatMap(account => [account.id, ...account.playerIds])
    .filter(id => !previousAccountIds.has(id) && !previousOwners.has(id)))
  const changedPlayers = new Set(outdated.flatMap(account => account.playerIds))
  for (const id of newlyManagedIds) changedPlayers.add(id)

  const legacyPlayers = await User.find({ id: { $in: [...newlyManagedIds] } })
  await Promise.all([
    ...outdated.map(account => revokeAccountAccess({ ...account, shared: true })),
    ...legacyPlayers.map(user => revokeAccountAccess(user))
  ])
  for (const id of changedPlayers) {
    disconnectUser(req.app.get('io'), id)
    await markLogin(id, await hasActiveSession(id))
  }
  return true
}

router.get('/', async (req, res) => {
  try {
    const [entries, users] = await Promise.all([readAccounts(), User.find({ role: { $in: ['player', 'captain'] } })])
    const players = users.filter(isContestant)
    const playerIds = new Set(players.map(player => player.id))
    const managed = entries.map(account => profile({
      ...account, playerIds: account.playerIds.filter(id => playerIds.has(id))
    }))
    const independent = players.filter(user => isStandalone(user, entries)).map(standaloneAccount)
    res.set('Cache-Control', 'no-store').json({ success: true, data: [...managed, ...independent] })
  } catch (error) {
    console.error('List login accounts:', error.name)
    fail(res, 500, '获取登录账户失败')
  }
})

async function save(req, res) {
  try {
    const { name, loginCode, playerIds, transfer } = req.body || {}
    if (typeof name !== 'string' || !name.trim() || typeof loginCode !== 'string' || !loginCode.trim() ||
      !Array.isArray(playerIds) || playerIds.some(id => typeof id !== 'string' || !id)) {
      return fail(res, 400, '请填写账户名称和登录码，并核对参赛身份')
    }

    const ids = [...new Set(playerIds)]
    const players = await User.find({ id: { $in: ids }, role: { $in: ['player', 'captain'] } })
    if (players.filter(isContestant).length !== ids.length) {
      return fail(res, 400, '所选名单包含无效的参赛身份')
    }

    const registry = await initLoginAccounts()
    const { entries } = registry
    const id = req.params.id || generateId()
    const previous = entries.find(entry => entry.id === id) || (req.params.id && await findStandalone(id, entries))
    if (req.params.id && !previous) return fail(res, 404, '登录账户不存在')
    const code = loginCode.trim()
    const existing = await User.findOne({ loginCode: code })
    if ((existing && existing.id !== id) || entries.some(entry => entry.id !== id && entry.loginCode === code)) {
      return fail(res, 409, '登录码已被使用，请换一个登录码')
    }
    const selected = new Set(ids)
    const otherAccounts = entries.filter(entry => entry.id !== id)
    if (transfer !== true && otherAccounts.some(entry => entry.playerIds.some(playerId => selected.has(playerId)))) {
      return fail(res, 409, '有选手已绑定其他账户，请确认转移')
    }
    const account = revise(previous || { id, playerIds: [] }, ids, { name: name.trim(), loginCode: code })
    const moved = otherAccounts.map(entry => revise(entry, entry.playerIds.filter(playerId => !selected.has(playerId))))
    const independent = transfer === true ? players.filter(player => player.id !== id && isStandalone(player, entries))
      .map(player => revise(standaloneAccount(player), [])) : []
    if (!await publish(req, registry, [...moved, ...independent, account])) return conflict(res)
    await logAction(req.user.userId, req.user.name, req.user.role, previous ? 'update_login_account' : 'create_login_account',
      'login_account', id, `保存登录账户 ${account.name}（${ids.length} 个参赛身份）`)
    res.set('Cache-Control', 'no-store').status(previous ? 200 : 201).json({ success: true, data: profile(account) })
  } catch (error) {
    console.error('Save login account:', error.name)
    fail(res, 500, '保存登录账户失败')
  }
}

router.post('/', save)
router.put('/:id', save)

router.put('/players/:playerId/owner', async (req, res) => {
  try {
    const { accountId, expectedAccountId } = req.body || {}
    if (accountId !== null && (typeof accountId !== 'string' || !accountId)) {
      return fail(res, 400, '请选择登录账户')
    }
    const { playerId } = req.params
    const player = await User.findOne({ id: playerId })
    if (!player || !isContestant(player)) return fail(res, 404, '参赛选手不存在')
    const registry = await initLoginAccounts()
    const { entries } = registry
    const current = entries.find(entry => entry.playerIds.includes(playerId)) ||
      (isStandalone(player, entries) ? standaloneAccount(player) : null)
    if (expectedAccountId !== undefined && expectedAccountId !== (current?.id ?? null)) return conflict(res)
    if (accountId === (current?.id ?? null)) return res.json({ success: true, data: null })
    const target = accountId && (entries.find(entry => entry.id === accountId) || await findStandalone(accountId, entries))
    if (accountId && !target) return fail(res, 404, '登录账户不存在')

    const next = entries.filter(entry => entry.id !== target?.id)
      .map(entry => revise(entry, entry.playerIds.filter(id => id !== playerId)))
    if (target) {
      next.push(revise(target, [...target.playerIds, playerId]))
    }
    if (current?.standalone) {
      next.push(revise(current, []))
    } else if (!target && player.loginCode?.trim() && !entries.some(entry => entry.id === player.id)) {
      next.push(revise(standaloneAccount(player), []))
    }
    if (!await publish(req, registry, next)) return conflict(res)
    await logAction(req.user.userId, req.user.name, req.user.role, 'assign_login_account',
      'user', playerId, `${player.name}：${target ? `归属 ${target.name}` : '解除账户绑定'}`)
    res.json({ success: true, data: null })
  } catch (error) {
    console.error('Assign login account:', error.name)
    fail(res, 500, '更新选手归属失败')
  }
})

router.delete('/:id', async (req, res) => {
  try {
    const registry = await initLoginAccounts()
    const account = registry.entries.find(entry => entry.id === req.params.id)
    if (!account) return fail(res, 404, '登录账户不存在')
    if (!await publish(req, registry, registry.entries.filter(entry => entry.id !== account.id))) return conflict(res)
    await logAction(req.user.userId, req.user.name, req.user.role, 'delete_login_account',
      'login_account', account.id, `删除登录账户 ${account.name}`)
    res.json({ success: true, data: null })
  } catch (error) {
    console.error('Delete login account:', error.name)
    fail(res, 500, '删除登录账户失败')
  }
})

module.exports = router
