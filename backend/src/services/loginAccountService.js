const User = require('../models/User')
const { GAME_ID } = require('../config/game')
const { getCollection } = require('../config/db')

const collection = () => getCollection('LoginAccount')
const registryId = `accounts:${GAME_ID}`
const validCode = code => typeof code === 'string' && Boolean(code.trim())
const isGameUser = user => (user.gameId || GAME_ID) === GAME_ID
const isContestant = user => isGameUser(user) && ['player', 'captain'].includes(user.role)

const readRegistry = () => collection().findOne({ _id: registryId })

async function initLoginAccounts() {
  const existing = await readRegistry()
  if (existing) return existing
  const legacy = await collection().find({ gameId: GAME_ID }).toArray()
  const registry = {
    _id: registryId,
    version: 0,
    entries: legacy.map(({ _id: id, name, loginCode, playerIds, revision }) => ({ id, name, loginCode, playerIds, revision }))
  }
  try {
    await collection().insertOne(registry)
    return registry
  } catch (error) {
    if (error.code !== 11000) throw error
    const initialized = await readRegistry()
    if (!initialized) throw error
    return initialized
  }
}

async function readAccounts() {
  return (await readRegistry())?.entries || []
}

// Account metadata and ownership change together, including on standalone MongoDB.
async function saveAccounts(registry, entries) {
  const result = await collection().replaceOne(
    { _id: registryId, version: registry.version },
    { ...registry, version: registry.version + 1, entries }
  )
  return Boolean(result.matchedCount)
}

async function hasManagedAccount(playerId) {
  return (await readAccounts()).some(account => account.id === playerId || account.playerIds.includes(playerId))
}

async function isManagedLoginCode(loginCode) {
  return (await readAccounts()).some(account => account.loginCode === loginCode)
}

function isStandalone(user, entries) {
  return validCode(user.loginCode) && !entries.some(account => account.id === user.id || account.playerIds.includes(user.id))
}

async function findAccountById(id) {
  const entries = await readAccounts()
  const account = entries.find(entry => entry.id === id)
  if (account) return { ...account, role: 'player', shared: true }
  const user = await User.findOne({ id })
  if (!user || !isGameUser(user) || !validCode(user.loginCode)) return null
  return user.role === 'admin' || isStandalone(user, entries) ? user : null
}

async function findAccountByCode(loginCode) {
  const entries = await readAccounts()
  const account = entries.find(entry => entry.loginCode === loginCode)
  if (account) return { ...account, role: 'player', shared: true }
  const user = await User.findOne({ loginCode, gameId: GAME_ID })
    || await User.findOne({ loginCode, gameId: null })
  if (!user) return null
  return user.role === 'admin' || isStandalone(user, entries) ? user : null
}

async function getAccountPlayers(account, playerId) {
  if (!account.shared) return !playerId || playerId === account.id ? [account] : []
  if (playerId && !account.playerIds.includes(playerId)) return []
  const ids = playerId ? [playerId] : account.playerIds
  const players = await User.find({ id: { $in: ids }, role: { $in: ['player', 'captain'] } })
  const byId = new Map(players.filter(isContestant).map(p => [p.id, p]))
  return ids.map(id => byId.get(id)).filter(Boolean)
}

module.exports = {
  initLoginAccounts, readAccounts, saveAccounts, isContestant, isStandalone,
  hasManagedAccount, isManagedLoginCode, findAccountById, findAccountByCode, getAccountPlayers
}
