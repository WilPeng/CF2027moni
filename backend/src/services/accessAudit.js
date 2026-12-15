const { randomUUID } = require('node:crypto')
const { isIP } = require('node:net')
const { getCollection } = require('../config/db')
const { literalSearch } = require('../utils/listQuery')

const auditEntries = () => getCollection('AccessAudit')
const writes = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const accountActions = new Map([
  ['/auth/login', '登录'],
  ['/auth/remembered-login', '快捷登录'],
  ['/auth/logout', '退出登录'],
  ['/auth/switch-player', '切换参赛身份']
])
const apiCategories = new Map([
  ['auth', 'account'], ['login-accounts', 'account'], ['users', 'player'], ['player', 'player'],
  ['season', 'season'], ['concurrent', 'season'], ['progress', 'season'], ['preparation', 'season'],
  ['teams', 'team'], ['team', 'team'], ['captain', 'team'], ['captains', 'team'],
  ['songs', 'song'], ['song', 'song'], ['training', 'training'],
  ['performance', 'performance'], ['audience-vote', 'performance'],
  ['elimination', 'elimination'], ['chat', 'chat'], ['notifications', 'notification']
])
const categories = new Set(['visit', 'other', ...apiCategories.values()])

function normalizeIp(value) {
  const ip = value?.trim().replace(/^::ffff:(?=\d+\.)/i, '')
  return isIP(ip) ? ip.toLowerCase() : null
}

function clientIp(req) {
  const peer = normalizeIp(req.socket.remoteAddress)
  const header = process.env.SF_AUDIT_PROXY_IP_HEADER?.trim().toLowerCase()
  if (!header || (peer !== '127.0.0.1' && peer !== '::1')) return peer
  const value = req.headers[header]
  if (typeof value !== 'string') return peer
  const forwardedIp = header === 'x-forwarded-for' ? value.split(',').at(-1) : value
  return normalizeIp(forwardedIp) || peer
}

async function recordAudit(req, gameId, session, event) {
  const { account, player } = session || {}
  try {
    await auditEntries().insertOne({
      _id: randomUUID(), gameId, ip: clientIp(req), createdAt: new Date().toISOString(),
      accountId: account?.id ?? null, accountName: account?.name ?? null,
      playerId: player?.id ?? null, playerName: player?.name ?? null, role: player?.role ?? null,
      ...event
    })
  } catch (error) {
    console.error('Access audit write failed:', error.name)
  }
}

function auditHttpRequest(req, res, next) {
  const path = req.path.replace(/\/+$/, '').slice(0, 240) || '/'
  const route = path.toLowerCase()
  const { method, gameId } = req
  if (!writes.has(method) || route === '/logs/page-visit') return next()

  const login = method === 'POST' && ['/auth/login', '/auth/remembered-login'].includes(route)
  res.once('finish', () => {
    const session = req.auditIdentity || req.authSession
    if (!session && !login) return

    const [, resource, action, , roundAction] = route.split('/')
    const module = resource === 'admin' ? (action === 'round' ? roundAction : action) : resource
    const category = route.startsWith('/teams/chat') ? 'chat' : apiCategories.get(module) || 'other'
    const operation = route === '/auth/remembered-login' && method === 'DELETE'
      ? '撤销快捷登录' : accountActions.get(route) || null
    void recordAudit(req, gameId, session, { category, operation, path, method, status: res.statusCode })
  })
  next()
}

async function listAccessAudit(gameId, query, { skip, limit }) {
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim().slice(0, 120) : ''
  const ip = normalizeIp(keyword)
  const search = ip ? { ip } : literalSearch(keyword, ['ip', 'accountId', 'accountName', 'playerId', 'playerName', 'path', 'operation'])
  const filter = { gameId, ...search }
  if (categories.has(query.category)) filter.category = query.category
  if (query.result === 'success') filter.status = { $lt: 400 }
  if (query.result === 'failure') filter.status = { $gte: 400 }

  const entries = auditEntries()
  const [rows, total] = await Promise.all([
    entries.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).toArray(),
    entries.countDocuments(filter)
  ])
  return { list: rows.map(({ _id: id, gameId: _, ...entry }) => ({ id, ...entry })), total }
}

async function initAccessAuditIndexes() {
  const entries = auditEntries()
  await entries.createIndex({ gameId: 1, createdAt: -1, _id: -1 })
  await entries.createIndex({ gameId: 1, category: 1, createdAt: -1, _id: -1 })
  await entries.createIndex({ gameId: 1, ip: 1, createdAt: -1, _id: -1 })
}

module.exports = { auditHttpRequest, initAccessAuditIndexes, listAccessAudit, recordAudit }
