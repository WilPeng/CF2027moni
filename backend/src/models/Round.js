const BaseModel = require('./BaseModel')

/**
 * 轮次（核心：Season → Round1/Round2/Round3 ...）
 * 字段: id / seasonId / index / stage / createdAt / updatedAt
 * 预先准备配置: teamCount / teamSizes / songPoolIds / trainingTimesAllowed / eliminationCount / dangerLineRatio
 * stage: setup → preparation → captain_vote → concurrent → performance → elimination
 */
class Round extends BaseModel {
  constructor(data) {
    super('Round')
    this.seasonId = null
    this.index = null
    this.stage = 'preparation'
    this.gameId = null
    this.createdAt = new Date().toISOString()
    this.updatedAt = new Date().toISOString()
    this.teamCount = 5
    this.teamSizes = []
    this.songPoolIds = []
    this.trainingTimesAllowed = 5
    this.trainingDrawsPerPlayer = null
    this.trainingCardDisplay = null
    this.eliminationCount = 5
    this.dangerLineRatio = 0.2
    // 分组模式: captain(现有: 队长选举+申请/邀请) | song(选手选歌同歌成组) | captain_choice(选手选意向队长匹配)
    this.groupingMode = 'captain'
    // 并发阶段释放开关：控制各子行动是否对选手/队长开放
    this.teamReleased = false
    this.songReleased = false
    this.trainingReleased = false
    this.performanceReleased = false
    // 本轮采用的评分机制（公演前选择；已结算的轮次保留快照，不受机制后续修改影响）
    this.ratingMechanismId = null
    this.ratingMechanismName = ''
    this.ratingMechanismAppliedAt = null
    // 本轮团队评级规则快照（默认/按人数）
    this.teamRatingRules = null
    this.teamRatingRulesAfterRestart = null
    if (data) Object.assign(this, data)
  }

  toObject() {
    const obj = { ...this }
    delete obj._id
    delete obj.collectionName
    return obj
  }

  save() {
    return super.save(this)
  }

  static findOne(query) {
    const model = new Round()
    return model.findOne(query)
  }

  static find(query = {}) {
    const model = new Round()
    return model.find(query)
  }

  static deleteMany(query = {}) {
    const model = new Round()
    return model.deleteMany(query)
  }

  static countDocuments(query = {}) {
    const model = new Round()
    return model.countDocuments(query)
  }

  static insertMany(items) {
    const model = new Round()
    return model.insertMany(items.map(i => new Round(i)))
  }
}

module.exports = Round
