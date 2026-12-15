const { getCollection } = require('../config/db')
const { generateId } = require('../utils/helpers')
const { requireRule } = require('./recruitment')
const { remaining } = require('./recruitmentProgress')

async function recruitmentChat(round, roster, state, actor, released, message) {
  const { players, members, teams } = roster
  const playerId = actor.userId
  requireRule(players.has(playerId) && actor.role !== 'admin', '私聊仅向参赛选手开放。', 403)
  requireRule(state?.mode === round.groupingMode && (state.phase === 'free' || state.freeOpenedAt), '管理员尚未开放自由招募。')
  const occupied = new Set(members.map(member => member.playerId))
  const recruitingCaptains = new Set(teams.filter(team => remaining(team, members) > 0).map(team => team.captainId))
  const available = id => players.has(id) && (!occupied.has(id) || recruitingCaptains.has(id))
  const canSend = released && state.phase === 'free' && available(playerId)
  const collection = getCollection('RoundRecruitmentMessage')
  if (message) {
    const text = typeof message.text === 'string' ? message.text.trim() : ''
    const recipientId = message.recipientId
    requireRule(canSend && available(recipientId) && recipientId !== playerId, '这位选手当前无法参与自由招募私聊。', 403)
    requireRule(text.length > 0 && text.length <= 1000, '请输入 1 至 1000 字的消息。', 400)
    await collection.insertOne({ id: generateId(), roundId: round.id, senderId: playerId, recipientId, text, createdAt: new Date().toISOString() })
  }
  const rows = await collection.find({ roundId: round.id, $or: [{ senderId: playerId }, { recipientId: playerId }] }).toArray()
  rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const peers = new Set(rows.map(row => row.senderId === playerId ? row.recipientId : row.senderId))
  if (canSend) for (const id of players.keys()) if (id !== playerId && available(id)) peers.add(id)
  return {
    peers: [...peers].map(id => ({
      id, name: players.get(id)?.name || '选手', canMessage: canSend && available(id),
      team: teams.find(team => team.captainId === id)?.name
    })),
    messages: rows.map(({ id, senderId, recipientId, text, createdAt }) => ({ id, senderId, recipientId, text, createdAt }))
  }
}

module.exports = { recruitmentChat }
