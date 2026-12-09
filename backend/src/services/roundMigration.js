const { collectionNames, getCollection, runBatch } = require('../config/db')

const references = collectionNames.filter(name => !['Round', 'RoundArchive'].includes(name))

async function migrateLegacyRounds() {
  const rounds = getCollection('Round')
  const legacyRounds = await rounds.find({ index: null, roundIndex: { $type: 'number' } }).toArray()
  let migrated = 0
  let conflicts = 0

  for (const legacy of legacyRounds) {
    const status = await runBatch(async options => {
      const legacyFilter = { _id: legacy._id, index: null }
      const active = await rounds.findOne(legacyFilter, options)
      if (!active) return 'done'

      const existing = await rounds.findOne({ seasonId: active.seasonId, index: active.roundIndex }, options)
      if (!existing) {
        await rounds.updateOne(legacyFilter, { $set: { index: active.roundIndex }, $unset: { roundIndex: '' } }, options)
        return 'migrated'
      }

      const collectionsToMove = []
      for (const name of references) {
        const records = getCollection(name)
        if (!await records.findOne({ roundId: active.id }, options)) continue
        if (await records.findOne({ roundId: existing.id }, options)) return 'conflict'
        collectionsToMove.push(records)
      }

      for (const records of collectionsToMove) {
        await records.updateMany({ roundId: active.id }, { $set: { roundId: existing.id } }, options)
      }
      await rounds.deleteOne(legacyFilter, options)
      return 'migrated'
    })

    if (status === 'migrated') migrated++
    if (status === 'conflict') conflicts++
  }

  return { migrated, conflicts }
}

module.exports = { migrateLegacyRounds }
