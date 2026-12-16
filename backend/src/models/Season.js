const BaseModel = require('./BaseModel')
const { isDeepStrictEqual } = require('node:util')
const { getCollection, runBatch } = require('../config/db')
const { GAME_ID } = require('../config/game')
const { isPreseason, serializePreseasonMutation, settleIncompleteInitialAttributes } = require('../services/initialAttributes')
const { guardOpeningStageProgress } = require('../services/openingStage')

/**
 * 赛季（整个游戏只有一个赛季）
 * 核心状态字段：
 *   - currentRound: 当前第几公演（1 = 一公，2 = 二公，...）
 *   - currentStage: 当前阶段（PREPARATION | CAPTAIN_VOTE | TEAMING | SONG_SELECT | TRAINING | REHEARSAL | PERFORMANCE | ELIMINATION）
 *
 * 全部数据按 roundId 隔离，历史数据保留，不做"完成标记"。
 */
class Season extends BaseModel {
  #savedDocument = null

  constructor(data) {
    super('Season')
    this.id = data?.id || null
    this.name = data?.name || '乘风2027'
    this.gameId = data?.gameId || null
    this.currentRound = data?.currentRound ?? 1
    this.currentStage = data?.currentStage || 'preparation'
    this.totalRounds = data?.totalRounds ?? 3
    // 训练配置
    this.trainingDrawsPerPlayer = data?.trainingDrawsPerPlayer ?? 3
    // 公演评分配置
    this.baseScore = data?.baseScore ?? 100
    this.scoreMultiplier = data?.scoreMultiplier ?? 1
    this.randomMin = data?.randomMin ?? 0
    this.randomMax = data?.randomMax ?? 10
    this.teamRankBonusBase = data?.teamRankBonusBase ?? 0
    this.teamRankBonusMultiplier = data?.teamRankBonusMultiplier ?? 1
    this.teamRandomMin = data?.teamRandomMin ?? -5
    this.teamRandomMax = data?.teamRandomMax ?? 15
    // 3.4 团队评级规则（按人数或默认）：[{count, ratings, teamRating}] 或 { '2': [...], default: [...] }
    this.teamRatingRules = data?.teamRatingRules ?? null
    // 3.5/3.6 评级加权（S/A/B/C/D）
    this.ratingWeights = data?.ratingWeights ?? {
      personal: { S: 1, A: 0.9, B: 0.8, C: 0.7, D: 0.6 },
      team: { S: 1, A: 0.9, B: 0.8, C: 0.7, D: 0.6 }
    }
    // 3.5 发挥值排名加成（前20%..末20%）
    this.performanceBonus = data?.performanceBonus ?? { p1: 0.2, p2: 0.1, p3: 0, p4: -0.1, p5: -0.2 }
    // 聊天配置
    this.chatEnabled = data?.chatEnabled ?? true
    this.createdAt = data?.createdAt || new Date().toISOString()
    this.updatedAt = data?.updatedAt || new Date().toISOString()
  }

  toObject() {
    const obj = { ...this }
    delete obj._id
    delete obj.collectionName
    return obj
  }

  _hydrate(document) {
    const season = super._hydrate(document)
    if (season) season.#savedDocument = structuredClone(season.toObject())
    return season
  }

  save() {
    return serializePreseasonMutation(async () => {
      if (!this.#savedDocument) {
        await super.save(this)
      } else {
        const updates = Object.fromEntries(Object.entries(this.toObject()).filter(
          ([key, value]) => !isDeepStrictEqual(value, this.#savedDocument[key])
        ))
        const progressChanged = 'currentRound' in updates || 'currentStage' in updates
        this.updatedAt = new Date().toISOString()
        updates.updatedAt = this.updatedAt
        const collection = this._getCollection()
        const filter = { id: this.id }
        let previousProgress
        if (progressChanged && (!isPreseason(this) || !isPreseason(this.#savedDocument))) {
          previousProgress = await runBatch(async options => {
            const current = await collection.findOne(filter, options)
            if (isPreseason(current) && !isPreseason(this)) await guardOpeningStageProgress(this.id, options)
            if (isPreseason(current) && !current.initialAttributesLocked) {
              await settleIncompleteInitialAttributes(current, options)
            }
            if (current.initialAttributesReopened) {
              await getCollection('User').updateMany({ initialAttributesReopenEligible: true }, {
                $unset: { initialAttributesReopenEligible: '', initialAttributesDraw: '' }
              }, options)
            }
            return collection.findOneAndUpdate(filter, {
              $set: { ...updates, initialAttributesLocked: true, initialAttributesReopened: false }
            }, options)
          })
        } else if (progressChanged) {
          previousProgress = await collection.findOneAndUpdate(filter, { $set: updates })
        } else {
          await collection.updateOne(filter, { $set: updates })
        }
        if (previousProgress) {
          const { notifyStageChange } = require('../services/notifications')
          notifyStageChange(this.gameId || GAME_ID, previousProgress, { ...previousProgress, ...updates })
        }
      }
      this.#savedDocument = structuredClone(this.toObject())
      return this
    })
  }

  static findOne(query) { return new Season().findOne(query) }
  static find(query = {}) { return new Season().find(query) }
  static deleteMany(query = {}) { return new Season().deleteMany(query) }
}

module.exports = Season
