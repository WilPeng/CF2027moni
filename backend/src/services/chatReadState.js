const { getCollection } = require('../config/db')

const states = () => getCollection('ChatReadState')
const stateId = (req, room) => JSON.stringify([req.gameId, req.user.userId, room])
const emptyUnread = { count: 0, latestId: null, latestAt: null }

async function getUnread(req, room, collection, scope = {}) {
  const state = await states().findOne({ _id: stateId(req, room) })
  const filter = { ...scope, senderId: { $ne: req.user.userId } }
  if (state) filter._id = { $gt: state.through }
  const latest = await collection.findOne(filter, {
    sort: { _id: -1 }, projection: { id: 1, createdAt: 1 }
  })
  if (!latest) return emptyUnread
  filter._id = { ...filter._id, $lte: latest._id }
  const count = await collection.countDocuments(filter)
  return { count, latestId: latest.id || latest._id.toHexString(), latestAt: latest.createdAt }
}

async function markRead(req, room, through) {
  const filter = { _id: stateId(req, room) }
  const update = { $max: { through } }
  try {
    await states().updateOne(filter, update, { upsert: true })
  } catch (error) {
    if (error.code !== 11000) throw error
    await states().updateOne(filter, update)
  }
}

module.exports = { emptyUnread, getUnread, markRead }
