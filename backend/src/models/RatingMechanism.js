const BaseModel = require('./BaseModel')

/**
 * 评分机制（团队评级规则预设）
 * rules 结构：
 *   {
 *     default: [{ combine, teamRating, conditions: [{ metric, ratings, op, value }] }],
 *     '2': [...], // 2 人队专用规则，可选
 *     '3': [...]
 *   }
 */
class RatingMechanism extends BaseModel {
  constructor(data) {
    super('RatingMechanism')
    this.id = data?.id || null
    this.name = data?.name || ''
    this.description = data?.description || ''
    this.rules = data?.rules || null
    this.gameId = data?.gameId || null
    this.createdAt = data?.createdAt || new Date().toISOString()
    this.updatedAt = data?.updatedAt || new Date().toISOString()
  }

  toObject() {
    const obj = { ...this }
    delete obj._id
    delete obj.collectionName
    return obj
  }

  save() { return super.save(this) }

  static findOne(query) { return new RatingMechanism().findOne(query) }
  static find(query = {}) { return new RatingMechanism().find(query) }
  static deleteOne(query) { return new RatingMechanism().deleteOne(query) }
  static deleteMany(query = {}) { return new RatingMechanism().deleteMany(query) }
}

module.exports = RatingMechanism
