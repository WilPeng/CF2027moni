const { getCollection } = require('../config/db')
const { settledShows } = require('./performanceFormatReveal')

const inFlight = new Map()

function roundIds(round) {
  return [...new Set([round.id, `round-${round.index}`, `round_${round.index}`])]
}

function findShowFormat(round, options) {
  return getCollection('RoundShowFormat').findOne({ _id: round.id }, options)
}

async function teamShowSettled(round) {
  return Boolean(await getCollection('TeamPerformance').findOne({ roundId: { $in: roundIds(round) } })) ||
    settledShows(await findShowFormat(round)).some(show => show.kind === 'team_show')
}

function clearPerformanceRating(filter, { detachTeam = false } = {}) {
  return getCollection('PerformanceValue').updateMany(filter, {
    $unset: {
      rating: '', ratingRoll: '', ratingFaces: '', ratingDifficulty: '',
      ratingMainAttr: '', ratingSnapshot: '', rolledAt: ''
    },
    ...(detachTeam && { $set: { teamId: null } })
  })
}

function canEditShowRules(format, season, roundIndex) {
  return Boolean(!format?.rulesLockedAt && season && (
    season.currentRound < roundIndex ||
    (season.currentRound === roundIndex && season.currentStage === 'preparation')
  ))
}

function canEditShowTeamRatingRules(format, season, roundIndex) {
  if (format?.result) return false
  const currentStage = season?.currentRound === roundIndex ? season.currentStage : null
  // Pre-shows may already be settled during the concurrent stage; team rating rules still apply
  // to the later team show, so the concurrent stage stays editable.
  if (currentStage === 'concurrent') return true
  if (format?.stageResults?.length) return false
  // ballotSeed is set by the full restart, including restarts made before this edit path existed.
  return canEditShowRules(format, season, roundIndex)
    || Boolean(format?.ballotSeed && currentStage === 'performance')
}

function showTeamRatingRules(round, season, format) {
  if (format?.ballotSeed && round?.teamRatingRulesAfterRestart) return round.teamRatingRulesAfterRestart
  if (format?.ruleInputs) return format.ruleInputs.teamRatingRules
  return round?.teamRatingRules ?? season?.teamRatingRules
}

async function lockShowRulesForStage(seasonId, roundIndex, stage) {
  if (!stage || stage === 'preparation') return
  const Round = require('../models/Round')
  const round = await Round.findOne({ seasonId, index: roundIndex })
    ?? await Round.findOne({ seasonId, roundIndex })
  if (!round) return
  await withRoundMutation(round, async () => {
    const format = await findShowFormat(round, { projection: { rulesLockedAt: 1 } })
    if (!format || format.rulesLockedAt) return
    const [currentRound, season] = await Promise.all([
      Round.findOne({ id: round.id }), require('../models/Season').findOne({ id: seasonId })
    ])
    const ruleInputs = {
      teamRatingRules: currentRound?.teamRatingRules ?? season?.teamRatingRules ?? null,
      ratingWeights: season?.ratingWeights ?? null
    }
    await getCollection('RoundShowFormat').updateOne(
      { _id: round.id, rulesLockedAt: null }, { $set: { rulesLockedAt: new Date().toISOString(), ruleInputs } }
    )
  })
}

// Serialize changes to a round so replacement and release cannot interleave.
async function withRoundMutation(round, operation) {
  const previous = inFlight.get(round.id)
  let release
  const pending = new Promise(resolve => { release = resolve })
  inFlight.set(round.id, pending)
  await previous
  try {
    return await operation()
  } finally {
    release()
    if (inFlight.get(round.id) === pending) inFlight.delete(round.id)
  }
}

// Keep existing data recoverable on Mongo deployments without transactions.
async function replaceRoundData(round, collectionNames, operation, filter = {}) {
  const query = { ...filter, roundId: { $in: roundIds(round) } }
  const snapshots = await Promise.all(collectionNames.map(async name => {
    const collection = getCollection(name)
    return { collection, documents: await collection.find(query).toArray() }
  }))
  try {
    return await operation(query)
  } catch (error) {
    try {
      for (const { collection, documents } of snapshots) {
        await collection.deleteMany(query)
        if (documents.length) await collection.insertMany(documents)
      }
    } catch (restoreError) {
      console.error('Restore round data failed:', restoreError)
    }
    throw error
  }
}

module.exports = {
  roundIds, findShowFormat, canEditShowRules, canEditShowTeamRatingRules, showTeamRatingRules,
  lockShowRulesForStage, withRoundMutation, replaceRoundData, teamShowSettled, clearPerformanceRating
}
