const mongoose = require('mongoose')

// 新架构（Round-based）集合列表
const COLLECTIONS = [
  'User',            // 选手/管理员（永久）
  'LoginAccount',    // 可控制多个参赛身份的登录账户
  'AuthSession',     // 登录会话（到期自动清除）
  'RememberedLogin', // 快捷登录凭据（到期自动清除）
  'Season',          // 赛季（一个）
  'OpeningStage',    // 赛季初舞台 1V1 PK
  'OpeningStagePhoto', // 初舞台定装照
  'Round',           // 轮次（一公/二公/...）
  'RoundArchive',    // 重开后可查询的历史轮次索引
  'RoundTeam',       // 轮次内的队伍（替代 Team）
  'RoundTeamMember', // 轮次内的成员关系（核心 Player × Round）
  'CaptainVote',     // 队长投票
  'RoundCaptain',    // 管理员指定队长
  'RoundDraft',      // 队长蛇形选人（互动选秀状态）
  'RoundRecruitment', // 开门盲选、挑战席与候选卡招募
  'RoundRecruitmentMessage', // 自由招募的一对一私聊
  'Song',            // 歌曲库（永久）
  'RoundSong',       // 轮次选歌曲（本轮歌曲清单）
  'RoundSongBallot', // 本轮全员志愿与舞台分配结果
  'TeamSong',        // 队伍选择歌曲（替代 SongAssignment + SongSelection）
  'TeamStagePhoto',  // 各轮次团秀舞台图片
  'PlayerRevealPortrait', // 选手公示照（跨轮次）
  'TrainingCard',    // 训练卡（永久）
  'TrainingRecord',  // 训练记录（每轮）
  'TrainingCardPool', // 每轮抽卡卡池（有限、带序号、每张仅可被一人抽中）
  'TrainingStatus',  // 选手本轮训练结束状态（确认后可投掷公演骰子）
  'TeamPerformance', // 队伍公演结果（每轮）
  'RoundShowFormat',  // 多秀赛制和舞台结算快照
  'ShowGamePlay', // 选手在单个舞台的玩法结果
  'PlayerPerformance', // 选手个人公演结果（每轮）
  'AudienceVoteSession', // 大众评审投票场次
  'AudienceMember',  // 大众评审成员
  'AudienceVote',    // 大众评审投票明细
  'AudienceTeamVote', // 大众评审对舞台（团队）的 yes/no 投票
  'AudienceVoteFinalRanking', // 大众评审最终排名（管理员释放后保存）
  'PerformanceValue',// 选手公演发挥值
  'Elimination',     // 淘汰记录（每轮）
  'DangerConfirm',   // 危险名单（淘汰环节前确认）
  'EliminationPk',   // PK 淘汰记录（3人PK）
  'ChatMessage',     // 聊天消息
  'TeamChatMessage', // 轮次队伍内的聊天消息
  'ChatReadState',   // 选手在各个聊天室的已读进度
  'ChatConfig',      // 聊天室配置
  'GameNotification',
  'NotificationDevice',
  'NotificationSettings',
  'OperationLog',    // 操作日志
  'ActionLog',       // 操作日志实际集合
  'AccessAudit',     // 访问与账户操作审计
  'StageEvent',      // 舞台事件
  'SafeTeam',        // 安全团标记
  'TeamInvite',      // 队伍邀请
  'TeamApplication', // 队伍申请
  'RoundPreparation', // 轮次预先准备
  'PerformanceRoundState', // 公演轮次状态（公演是否开启、已揭晓队伍等）
  'RatingMechanism', // 评分机制预设（团队评级规则库）
  'Team'            // 队伍（每轮独立组队，存储阵型和队长）
]

let connected = false

const initStore = async () => {
  const mongoUri = process.env.MONGODB_URI

  if (!mongoUri) {
    throw new Error('MONGODB_URI is required')
  }

  if (connected) return mongoose.connection

  await mongoose.connect(mongoUri, {
    serverSelectionTimeoutMS: 5000
  })
  connected = true
  console.log(`Connected to MongoDB: ${mongoose.connection.name}`)

  return mongoose.connection
}

const getCollection = (collectionName) => {
  if (!COLLECTIONS.includes(collectionName)) {
    throw new Error(`Unknown collection: ${collectionName}`)
  }

  if (!mongoose.connection.db) {
    throw new Error('Database is not connected. Call initStore() before using models.')
  }

  return mongoose.connection.db.collection(collectionName)
}

const saveStore = async () => {}

async function runBatch(callback) {
  const server = await mongoose.connection.db.command({ hello: 1 })
  if (!server.setName && server.msg !== 'isdbgrid') return callback({})

  const session = mongoose.connection.getClient().startSession()
  try {
    return await session.withTransaction(() => callback({ session }))
  } finally {
    await session.endSession()
  }
}

const closeStore = async () => {
  if (connected) {
    await mongoose.connection.close()
    connected = false
  }
}

module.exports = {
  initStore,
  saveStore,
  closeStore,
  getCollection,
  runBatch,
  collectionNames: COLLECTIONS
}
