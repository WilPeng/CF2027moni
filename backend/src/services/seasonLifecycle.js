const { getCollection, runBatch } = require('../config/db')
const { randomUUID } = require('node:crypto')
const { serializePreseasonMutation } = require('./initialAttributes')

const roundCollections = [
  'RoundTeam', 'Team', 'RoundTeamMember', 'RoundSong', 'RoundSongBallot', 'TeamSong', 'TeamStagePhoto', 'TrainingRecord', 'TrainingCardPool',
  'TrainingStatus', 'TeamPerformance', 'PlayerPerformance', 'RoundShowFormat', 'ShowGamePlay', 'AudienceVoteSession', 'AudienceMember',
  'AudienceVote', 'AudienceTeamVote', 'AudienceVoteFinalRanking', 'PerformanceValue', 'PerformanceRoundState',
  'Elimination', 'SafeTeam', 'DangerConfirm', 'EliminationPk', 'TeamInvite', 'TeamApplication',
  'CaptainVote', 'RoundCaptain', 'RoundPreparation', 'RoundDraft', 'RoundRecruitment', 'RoundRecruitmentMessage'
]
const historyCollections = new Set([
  'TeamPerformance', 'PlayerPerformance', 'Elimination', 'RoundTeam', 'RoundTeamMember',
  'PerformanceRoundState', 'AudienceVoteFinalRanking', 'RoundShowFormat'
])
const statNames = {
  RoundTeam: 'teamsDeleted',
  TrainingRecord: 'trainingRecordsDeleted',
  TeamPerformance: 'performanceResultsDeleted',
  PlayerPerformance: 'playerScoresDeleted',
  Elimination: 'eliminationRecordsDeleted',
  TeamInvite: 'invitesDeleted',
  TeamApplication: 'applicationsDeleted',
  ActionLog: 'logsDeleted'
}

class LifecycleBusyError extends Error {}
let lifecycleRunning = false

function roundAliases(round) {
  const index = round.index ?? round.roundIndex
  return index == null ? [round.id] : [round.id, `round-${index}`, `round_${index}`]
}

async function archiveRounds(rounds, options) {
  const archive = getCollection('RoundArchive')
  const archivedAt = new Date().toISOString()
  for (const round of rounds) {
    const [id, ...aliases] = roundAliases(round)
    if (aliases.length) {
      for (const name of historyCollections) {
        await getCollection(name).updateMany({ roundId: { $in: aliases.filter(alias => alias !== id) } }, { $set: { roundId: id } }, options)
      }
    }
    await archive.updateOne({ id }, {
      $setOnInsert: { id, index: round.index ?? round.roundIndex, seasonId: round.seasonId, archivedAt }
    }, { ...options, upsert: true })
  }
}

async function changeSeason(seasonId, { preserveHistory }) {
  if (lifecycleRunning) throw new LifecycleBusyError()
  lifecycleRunning = true
  try {
    return await serializePreseasonMutation(() => runBatch(async options => {
      const stats = {}
      const roundStore = getCollection('Round')
      const rounds = preserveHistory ? await roundStore.find({ seasonId }, options).toArray() : []
      const roundScope = { roundId: { $in: [...new Set(rounds.flatMap(roundAliases))] } }
      const collections = preserveHistory
        ? roundCollections.filter(name => !historyCollections.has(name))
        : [...roundCollections, 'ChatMessage', 'TeamChatMessage', 'ChatReadState', 'ActionLog', 'RoundArchive']

      if (preserveHistory) await archiveRounds(rounds, options)
      for (const name of collections) {
        const { deletedCount } = await getCollection(name).deleteMany(preserveHistory ? roundScope : {}, options)
        if (statNames[name]) stats[statNames[name]] = deletedCount
      }
      await roundStore.deleteMany(preserveHistory ? { seasonId } : {}, options)
      await getCollection('OpeningStage').deleteOne({ _id: seasonId }, options)
      await getCollection('OpeningStagePhoto').deleteMany({ seasonId }, options)

      const updatedAt = new Date().toISOString()
      const { matchedCount } = await getCollection('User').updateMany({ role: { $ne: 'admin' } }, {
        $set: { status: 'active', role: 'player', teamId: null, trainingCount: 0, attributes: { vocal: 30, dance: 30, charm: 30 }, updatedAt },
        $unset: { initialAttributesClaim: '', initialAttributesDraw: '', initialAttributesReopenEligible: '', openingStageScore: '' }
      }, options)
      const newState = { currentRound: 1, currentStage: 'preparation' }
      const seasons = getCollection('Season')
      const season = await seasons.findOne({ id: seasonId }, options)
      const updates = { ...newState, updatedAt }
      if (season?.initialAttributeConfig) {
        updates.initialAttributeConfig = { ...season.initialAttributeConfig, enabled: false, version: randomUUID() }
      }
      await seasons.updateOne({ id: seasonId }, {
        $set: updates,
        $unset: {
          initialAttributesLocked: '', initialAttributesOpened: '', initialAttributeClaimSequence: '',
          initialAttributesReopened: '', initialAttributesReopenedAt: ''
        }
      }, options)

      return {
        newState,
        updatedAt,
        resetStats: { ...stats, usersReset: matchedCount, audienceVoteDataDeleted: !preserveHistory, seasonReset: true }
      }
    }))
  } finally {
    lifecycleRunning = false
  }
}

module.exports = { changeSeason, LifecycleBusyError }
