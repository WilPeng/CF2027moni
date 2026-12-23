const express = require('express')
const cors = require('cors')
const dotenv = require('dotenv')
const path = require('path')
const fs = require('fs')
const http = require('http')
const { Server } = require('socket.io')
const { initStore, closeStore } = require('./config/db')
const { GAME_ID } = require('./config/game')
const { initSessionIndexes } = require('./services/authSessionService')
const { initLoginAccounts } = require('./services/loginAccountService')
const { migrateLegacyRounds } = require('./services/roundMigration')
const { auditHttpRequest, initAccessAuditIndexes } = require('./services/accessAudit')

const app = express()

const ALLOWED_ORIGINS = [
  'https://luck-stage-simulator.pages.dev',
  'https://cf.wil-bigbrother-game.site'
]

function isAllowedOrigin(origin) {
  return !origin || ALLOWED_ORIGINS.includes(origin) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
}

app.use(cors({
  origin(origin, callback) {
    callback(null, isAllowedOrigin(origin))
  },
  credentials: true
}))
app.use(express.json())

// 确保头像上传目录存在
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads', 'avatars')
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true })
}
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')))

const initData = async () => {
  const User = require('./models/User')
  const Season = require('./models/Season')
  const Song = require('./models/Song')
  const TrainingCard = require('./models/TrainingCard')
  const Team = require('./models/Team')
  const StageEvent = require('./models/StageEvent')

  const { v4: uuidv4 } = require('uuid')
  const generateId = () => uuidv4()
  const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min
  const gameId = GAME_ID

  // ===== 管理员 =====
  const admin = await User.findOne({ role: 'admin' })
  if (!admin) {
    const loginCode = process.env.SF_ADMIN_LOGIN_CODE
    if (!loginCode?.trim()) throw new Error('SF_ADMIN_LOGIN_CODE is required to initialize a new database')
    console.log('Initializing admin user...')
    const newAdmin = new User({
      id: generateId(),
      name: '赛事管理员',
      loginCode,
      role: 'admin',
      status: 'active',
      hasLogin: false,
      attributes: { vocal: 0, dance: 0, charm: 0 },
      trainingCount: 0,
      gameId
    })
    await newAdmin.save()
    console.log('Created admin user')
  }

  // ===== 选手 =====
  const playerCount = await User.countDocuments({ role: { $in: ['player', 'captain'] } })
  if (playerCount === 0 && process.env.NODE_ENV !== 'production' && process.env.SF_SEED_DEMO_PLAYERS === 'true') {
    console.log('Initializing player seed data...')
    const playerNames = [
      { name: '44岚', vocal: 58, dance: 42, charm: 55 },
      { name: '星辰', vocal: 62, dance: 38, charm: 48 },
      { name: '月影', vocal: 45, dance: 55, charm: 60 },
      { name: '晨曦', vocal: 50, dance: 48, charm: 52 },
      { name: '清风', vocal: 42, dance: 60, charm: 45 },
      { name: '暮光', vocal: 55, dance: 50, charm: 42 },
      { name: '繁星', vocal: 48, dance: 45, charm: 58 },
      { name: '云海', vocal: 60, dance: 35, charm: 50 },
      { name: '银辉', vocal: 38, dance: 52, charm: 56 },
      { name: '金焰', vocal: 52, dance: 46, charm: 48 }
    ]
    const users = []
    for (let i = 0; i < 10; i++) {
      const player = playerNames[i]
      const user = new User({
        id: `u${String(i + 1).padStart(3, '0')}`,
        name: player.name,
        loginCode: `CF2027-A${String(i + 1).padStart(3, '0')}`,
        role: 'player',
        status: 'active',
        teamId: null,
        hasLogin: false,
        attributes: {
          vocal: player.vocal,
          dance: player.dance,
          charm: player.charm
        },
        trainingCount: randomInt(0, 3),
        gameId
      })
      users.push(user)
    }
    await User.insertMany(users)
    console.log(`Created ${users.length} players`)
  }

  // ===== Season =====
  const season = await Season.findOne({})
  if (!season) {
    console.log('Initializing season...')
    const newSeason = new Season({
      id: generateId(),
      name: '乘风2027第一季',
      currentStage: 'setup',
      status: 'running',
      teamSetup: null,
      gameId
    })
    await newSeason.save()
    console.log('Created season')
  }

  // ===== 歌曲库 =====
  const songCount = await Song.countDocuments({})
  if (songCount === 0) {
    console.log('Initializing songs...')
    const songs = [
      { id: 's001', name: '逆光飞翔', style: '流行', difficulty: 3, mainAttribute: 'vocal', baseVocal: 35, baseDance: 30, risk: 10, gameId },
      { id: 's002', name: '舞动奇迹', style: '舞曲', difficulty: 4, mainAttribute: 'dance', baseVocal: 25, baseDance: 40, risk: 12, gameId },
      { id: 's003', name: '星光大道', style: '抒情', difficulty: 3, mainAttribute: 'vocal', baseVocal: 40, baseDance: 25, risk: 8, gameId },
      { id: 's004', name: '魅力四射', style: '动感', difficulty: 4, mainAttribute: 'charm', baseVocal: 30, baseDance: 30, risk: 11, gameId },
      { id: 's005', name: '乘风破浪', style: '励志', difficulty: 5, mainAttribute: 'dance', baseVocal: 35, baseDance: 35, risk: 15, gameId },
      { id: 's006', name: '梦想舞台', style: '流行', difficulty: 3, mainAttribute: 'vocal', baseVocal: 30, baseDance: 35, risk: 10, gameId }
    ]
    await Song.insertMany(songs.map(s => new Song(s)))
    console.log(`Created ${songs.length} songs`)
  }

  // ===== 训练卡 =====
  const tcCount = await TrainingCard.countDocuments({})
  if (tcCount === 0) {
    console.log('Initializing training cards...')
    const trainingCards = [
      { id: 'tc001', name: '声乐老师加课', type: 'vocal', description: '声乐老师单独辅导，Vocal大幅提升', effect: { vocal: 5 }, weight: 15, enabled: true, gameId },
      { id: 'tc002', name: '高强度舞蹈课', type: 'dance', description: '魔鬼训练，Dance能力大幅提升', effect: { dance: 5 }, weight: 15, enabled: true, gameId },
      { id: 'tc003', name: '镜头感爆发', type: 'charm', description: '突然开窍，Charm大幅提升', effect: { charm: 5 }, weight: 15, enabled: true, gameId },
      { id: 'tc004', name: '状态稳定', type: 'mixed', description: '状态良好，三项属性均有提升', effect: { vocal: 2, dance: 2, charm: 2 }, weight: 20, enabled: true, gameId },
      { id: 'tc005', name: '摆烂一天', type: 'event', description: '状态不佳，随机一项属性下降', effect: { randomOne: -4 }, weight: 10, enabled: true, gameId },
      { id: 'tc006', name: '黑马时刻', type: 'event', description: '潜力爆发，最低属性大幅提升', effect: { lowest: 6 }, weight: 10, enabled: true, gameId },
      { id: 'tc007', name: '全能特训', type: 'mixed', description: '全面训练，两项属性提升', effect: { randomTwo: 3 }, weight: 10, enabled: true, gameId },
      { id: 'tc008', name: '巅峰突破', type: 'event', description: '突破瓶颈，最高属性大幅提升', effect: { highest: 4 }, weight: 5, enabled: true, gameId },
      { id: 'tc009', name: '轻声吟唱', type: 'vocal', description: '轻声练习，Vocal小幅提升', effect: { vocal: 3 }, weight: 18, enabled: true, gameId },
      { id: 'tc010', name: '舞蹈基础', type: 'dance', description: '基础舞步练习，Dance小幅提升', effect: { dance: 3 }, weight: 18, enabled: true, gameId },
      { id: 'tc011', name: '表情管理', type: 'charm', description: '学习表情管理，Charm小幅提升', effect: { charm: 3 }, weight: 18, enabled: true, gameId },
      { id: 'tc012', name: '综合练习', type: 'mixed', description: '综合能力训练', effect: { vocal: 1, dance: 1, charm: 1 }, weight: 25, enabled: true, gameId },
      { id: 'tc013', name: '超级摆烂', type: 'event', description: '彻底休息，随机两项属性下降', effect: { randomTwo: -3 }, weight: 8, enabled: true, gameId },
      { id: 'tc014', name: '潜力觉醒', type: 'event', description: '潜力觉醒，最低属性中幅提升', effect: { lowest: 4 }, weight: 12, enabled: true, gameId },
      { id: 'tc015', name: '突破极限', type: 'event', description: '突破自身极限，最高属性中幅提升', effect: { highest: 3 }, weight: 10, enabled: true, gameId },
      { id: 'tc017', name: '数字魔方', type: 'event', description: '随机一项属性的十位与个位互换，37 可能变 73，73 也可能变 37', effect: { swapDigits: 1 }, weight: 4, enabled: true, gameId }
    ]
    await TrainingCard.insertMany(trainingCards.map(tc => new TrainingCard(tc)))
    console.log(`Created ${trainingCards.length} training cards`)
  }

  // ===== 舞台事件 =====
  const eventCount = await StageEvent.countDocuments({})
  if (eventCount === 0) {
    console.log('Initializing stage events...')
    const stageEvents = [
      { id: 'evt001', name: '观众沸腾', voteEffect: 87, description: '现场气氛极佳，观众给予了极高认可', gameId },
      { id: 'evt002', name: '全场合唱', voteEffect: 120, description: '全场观众起立合唱，场面震撼人心', gameId },
      { id: 'evt003', name: '舞台事故', voteEffect: -100, description: '演出中出现意外，影响了整体表现', gameId },
      { id: 'evt004', name: '完美配合', voteEffect: 65, description: '队员之间配合默契，舞台效果极佳', gameId },
      { id: 'evt005', name: '灯光故障', voteEffect: -50, description: '灯光系统出现短暂故障，但选手坚持完成演出', gameId },
      { id: 'evt006', name: '即兴发挥', voteEffect: 45, description: '选手临场即兴发挥，给观众带来惊喜', gameId },
      { id: 'evt007', name: '深情演绎', voteEffect: 55, description: '情感投入极深，打动了许多观众', gameId },
      { id: 'evt008', name: '高音爆发', voteEffect: 70, description: '高音部分爆发力十足，全场欢呼', gameId },
      { id: 'evt009', name: '服装失误', voteEffect: -30, description: '服装出现小问题，略微影响了视觉效果', gameId },
      { id: 'evt010', name: '中规中矩', voteEffect: 0, description: '演出平稳进行，没有特别出彩但也没有失误', gameId }
    ]
    await StageEvent.insertMany(stageEvents.map(se => new StageEvent(se)))
    console.log(`Created ${stageEvents.length} stage events`)
  }

  // ===== 迁移：为没有 gameId 的用户补全默认 gameId =====
  const usersWithoutGameId = await User.countDocuments({ gameId: null })
  if (usersWithoutGameId > 0) {
    console.log(`Migrating ${usersWithoutGameId} users without gameId...`)
    await User._collection().updateMany(
      { gameId: null },
      { $set: { gameId } }
    )
    console.log('User gameId migration completed')
  }

  const { migrated, conflicts } = await migrateLegacyRounds()
  if (migrated) console.log(`[Migration] Updated ${migrated} legacy round(s)`)
  if (conflicts) console.warn(`[Migration] Preserved ${conflicts} legacy round(s) with conflicting references`)
}

// gameId 中间件：从路由参数提取 gameId 注入到 req
app.use('/api/:gameId', (req, res, next) => {
  if (req.params.gameId !== GAME_ID) {
    return res.status(404).json({ success: false, error: '游戏不存在', code: 'GAME_NOT_FOUND' })
  }
  req.gameId = req.params.gameId
  next()
})

app.use('/api/:gameId', auditHttpRequest)

// ===== 通用游戏全局实时广播：任意 /api/:gameId 写操作成功后推送 sf:update =====
app.use('/api/:gameId', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'OPTIONS') return next()
  if (/^\/login-accounts(\/|$)/.test(req.path)) return next()
  if (/^\/teams\/chat(\/|$)/.test(req.path)) return next()
  if (req.path === '/chat/messages/read') return next()
  if (/^\/notifications(\/|$)/.test(req.path)) return next()
  if (req.path.toLowerCase().replace(/\/+$/, '') === '/logs/page-visit') return next()
  const gameId = req.params.gameId
  const fullPath = req.originalUrl || req.path
  res.on('finish', () => {
    if (res.statusCode < 400) {
      try {
        const { broadcastSfGame } = require('./socket/sfGame')
        broadcastSfGame(gameId, { gameId, path: fullPath, method: req.method })
      } catch (e) { /* ignore */ }
    }
  })
  next()
})

app.use('/api/:gameId/auth', require('./routes/auth'))
app.use('/api/:gameId/season', require('./routes/season'))
app.use('/api/:gameId/opening-stage', require('./routes/openingStage'))
app.use('/api/:gameId/admin', require('./routes/admin'))
app.use('/api/:gameId/users', require('./routes/users'))
app.use('/api/:gameId/login-accounts', require('./routes/loginAccounts'))
app.use('/api/:gameId/teams', require('./routes/teams'))
app.use('/api/:gameId/captain', require('./routes/captain'))
app.use('/api/:gameId/songs', require('./routes/songs'))
app.use('/api/:gameId/training', require('./routes/training'))
app.use('/api/:gameId/performance', require('./routes/performance'))
app.use('/api/:gameId/concurrent', require('./routes/concurrent'))
app.use('/api/:gameId/player', require('./routes/player'))
app.use('/api/:gameId/admin/audience-vote', require('./routes/audienceVote'))
app.use('/api/:gameId/audience-vote', require('./routes/audienceVote'))
app.use('/api/:gameId/elimination', require('./routes/elimination'))
app.use('/api/:gameId/logs', require('./routes/logs'))
app.use('/api/:gameId/chat', require('./routes/chat'))
app.use('/api/:gameId/notifications', require('./routes/notifications'))

app.get('/', (req, res) => {
  res.send('乘风2027运气赛 API 服务运行中')
})

app.get('/api', (req, res) => {
  res.json({ success: true, message: '乘风2027运气赛 API 服务运行中', version: '1.0.0' })
})

async function start(port = Number(process.env.PORT || 3033)) {
  if (!process.env.JWT_SECRET?.trim()) throw new Error('JWT_SECRET is required')
  await initStore()
  await initData()
  await initSessionIndexes()
  await initAccessAuditIndexes()
  await require('./routes/teamChat').initTeamChatIndexes()
  await require('./services/notifications').initNotificationIndexes()
  await initLoginAccounts()

  const server = http.createServer(app)
  const io = new Server(server, {
    cors: { origin: (origin, callback) => callback(null, isAllowedOrigin(origin)) },
    allowRequest: (req, callback) => callback(null, isAllowedOrigin(req.headers.origin))
  })
  app.set('io', io)

  require('./socket/chat').initChatSocket(io)
  require('./socket/sfGame').initSfGameSocket(io)

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  require('./services/songBallot').scheduleSongBallots(server, require('./routes/performanceFormat').loadContext)
  return { server, io }
}

if (require.main === module) {
  dotenv.config()
  start().then(({ server, io }) => {
    console.log(`Server running on port ${server.address().port}`)
    const shutdown = async () => {
      await io.close()
      await closeStore()
    }
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, shutdown)
  }).catch(async error => {
    if (error.message === 'JWT_SECRET is required' || error.message === 'MONGODB_URI is required' ||
      error.message === 'SF_ADMIN_LOGIN_CODE is required to initialize a new database') {
      console.error(error.message)
    } else {
      console.error('Failed to start server:', error.code || error.name)
    }
    await closeStore()
    process.exitCode = 1
  })
}

module.exports = { app, start }
