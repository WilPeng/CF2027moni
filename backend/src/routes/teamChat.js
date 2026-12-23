const express = require('express')
const { Types: { ObjectId } } = require('mongoose')
const { getCollection } = require('../config/db')
const { auth, requireAdmin } = require('../middleware/auth')
const { roundIds } = require('../services/performanceMutation')
const { publishNotice, reportNotificationError } = require('../services/notifications')
const { emptyUnread, getUnread, markRead } = require('../services/chatReadState')

const PAGE_SIZE = 50
const MAX_LENGTH = 1000
const messages = () => getCollection('TeamChatMessage')
const chatScope = (req, team) => ({ gameId: req.gameId, teamKey: team._id })
const roomKey = team => `team:${team._id.toHexString()}`

function initTeamChatIndexes() {
  return messages().createIndex({ gameId: 1, teamKey: 1, _id: -1 })
}

function fail(res, status, code, error) {
  return res.status(status).json({ success: false, code, error })
}

function formatRoom(team) {
  return team ? { id: team.id, name: team.name } : null
}

function formatMessage({ _id, senderId, senderName, content, createdAt }) {
  return { id: _id.toHexString(), senderId, senderName, content, createdAt }
}

async function findPlayerTeam(scope, playerId) {
  const memberships = await getCollection('RoundTeamMember')
    .find({ ...scope, playerId }).sort({ createdAt: -1, _id: -1 }).toArray()
  if (!memberships.length) return null
  const teams = await getCollection('RoundTeam')
    .find({ ...scope, id: { $in: memberships.map(member => member.teamId) } }).toArray()
  const teamsById = new Map(teams.map(team => [team.id, team]))
  return memberships.map(member => teamsById.get(member.teamId)).find(Boolean) || null
}

async function notifyTeammates(gameId, team, scope, round, senderId) {
  const candidates = await getCollection('RoundTeamMember').distinct('playerId', { ...scope, teamId: team.id })
  const recipients = []
  for (const id of candidates) {
    if (id !== senderId && (await findPlayerTeam(scope, id))?._id.equals(team._id)) recipients.push(id)
  }
  if (!recipients.length) return
  await publishNotice(gameId, {
    category: 'teamChat', title: '队内聊天室有新消息',
    body: '打开队内聊天室查看消息。',
    path: `/games/${gameId}/player/chat?tab=team&round=${round.index}`
  }, { recipients })
}

function createTeamChatRouter(getRound) {
  const router = express.Router()
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  }, auth)

  function withRound(action) {
    return async (req, res) => {
      try {
        const { roundId } = req.query
        if (typeof roundId !== 'string' || !roundId.trim()) {
          return fail(res, 400, 'ROUND_REQUIRED', '请选择公演轮次')
        }
        const round = await getRound(roundId)
        if (!round) return fail(res, 404, 'ROUND_NOT_FOUND', '轮次不存在')
        await action(req, res, { roundId: { $in: roundIds(round) } }, round)
      } catch (error) {
        console.error('Team chat request failed:', error.name)
        fail(res, 500, 'TEAM_CHAT_ERROR', '队内聊天室暂时不可用，请稍后重试')
      }
    }
  }

  router.get('/rooms', requireAdmin, withRound(async (req, res, scope) => {
    const teams = await getCollection('RoundTeam').find(scope).sort({ index: 1, name: 1 }).toArray()
    res.json({ success: true, data: teams.map(formatRoom) })
  }))

  router.get('/unread', withRound(async (req, res, scope) => {
    if (req.user.role === 'admin') return fail(res, 403, 'TEAM_CHAT_READ_ONLY', '管理员只能查看队内聊天')
    const team = await findPlayerTeam(scope, req.user.userId)
    const unread = team ? await getUnread(req, roomKey(team), messages(), chatScope(req, team)) : emptyUnread
    res.json({ success: true, data: unread })
  }))

  router.put('/read', withRound(async (req, res, scope) => {
    if (req.user.role === 'admin') return fail(res, 403, 'TEAM_CHAT_READ_ONLY', '管理员只能查看队内聊天')
    const { teamId, messageId } = req.body || {}
    if (typeof teamId !== 'string' || !teamId || typeof messageId !== 'string' || !/^[a-f\d]{24}$/i.test(messageId)) {
      return fail(res, 400, 'INVALID_PARAMS', '聊天记录参数无效')
    }
    const team = await findPlayerTeam(scope, req.user.userId)
    if (!team || team.id !== teamId) return fail(res, 403, 'TEAM_CHAT_FORBIDDEN', '你已不在该队伍')
    const message = await messages().findOne({ ...chatScope(req, team), _id: new ObjectId(messageId) }, { projection: { _id: 1 } })
    if (message) await markRead(req, roomKey(team), message._id)
    res.json({ success: true, data: !!message })
  }))

  router.get('/messages', withRound(async (req, res, scope) => {
    const { teamId, before } = req.query
    if ((teamId !== undefined && (typeof teamId !== 'string' || !teamId)) ||
        (before !== undefined && (typeof before !== 'string' || !/^[a-f\d]{24}$/i.test(before) || !teamId))) {
      return fail(res, 400, 'INVALID_PARAMS', '聊天记录参数无效')
    }

    let team
    if (req.user.role === 'admin') {
      if (!teamId) return fail(res, 400, 'TEAM_REQUIRED', '请选择队伍')
      team = await getCollection('RoundTeam').findOne({ ...scope, id: teamId })
      if (!team) return fail(res, 404, 'TEAM_NOT_FOUND', '该轮次没有这支队伍')
    } else {
      team = await findPlayerTeam(scope, req.user.userId)
      if (teamId && team?.id !== teamId) return fail(res, 403, 'TEAM_CHAT_FORBIDDEN', '你已不在该队伍')
    }

    if (!team) return res.json({ success: true, data: { room: null, messages: [], before: null } })
    // The stored team key keeps legacy or recycled public IDs from sharing a transcript.
    const filter = chatScope(req, team)
    if (before) filter._id = { $lt: new ObjectId(before) }
    const results = await messages().find(filter).sort({ _id: -1 }).limit(PAGE_SIZE + 1).toArray()
    const page = results.slice(0, PAGE_SIZE)
    const cursor = results.length > PAGE_SIZE ? page[PAGE_SIZE - 1]._id.toHexString() : null
    res.json({ success: true, data: { room: formatRoom(team), messages: page.reverse().map(formatMessage), before: cursor } })
  }))

  router.post('/messages', withRound(async (req, res, scope, round) => {
    if (req.user.role === 'admin') return fail(res, 403, 'TEAM_CHAT_READ_ONLY', '管理员只能查看队内聊天')
    const { teamId, content } = req.body || {}
    const trimmed = typeof content === 'string' ? content.trim() : ''
    if (typeof teamId !== 'string' || !trimmed || trimmed.length > MAX_LENGTH) {
      return fail(res, 400, 'INVALID_MESSAGE', '请输入 1 至 1000 字的消息')
    }
    const team = await findPlayerTeam(scope, req.user.userId)
    if (!team || team.id !== teamId) return fail(res, 403, 'TEAM_CHAT_FORBIDDEN', '你已不在该队伍')

    const message = {
      gameId: req.gameId,
      teamKey: team._id,
      senderId: req.user.userId,
      senderName: req.user.name || '未知选手',
      content: trimmed,
      createdAt: new Date().toISOString()
    }
    const { insertedId } = await messages().insertOne(message)
    void notifyTeammates(req.gameId, team, scope, round, message.senderId).catch(reportNotificationError)
    res.status(201).json({ success: true, data: formatMessage({ ...message, _id: insertedId }) })
  }))

  return router
}

module.exports = { createTeamChatRouter, initTeamChatIndexes }
