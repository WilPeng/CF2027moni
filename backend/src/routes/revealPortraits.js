const express = require('express')
const multer = require('multer')
const { randomUUID } = require('node:crypto')
const { auth, requireAdmin } = require('../middleware/auth')
const { getCollection } = require('../config/db')
const AudienceVoteSession = require('../models/AudienceVoteSession')
const User = require('../models/User')
const { roundIds } = require('../services/performanceMutation')
const { portraitKey, readAudienceStages } = require('../services/audienceStage')
const { MAX_STAGE_IMAGE_BYTES, stageImageData, stageImageType } = require('../services/teamStagePhotos')

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_STAGE_IMAGE_BYTES, files: 1, fields: 0 }
}).single('image')

function createRevealPortraitRouter(resolveRound) {
  const router = express.Router()
  const portraits = () => getCollection('PlayerRevealPortrait')
  const key = req => portraitKey(req.gameId, req.params.playerId)

  router.get('/:playerId', auth, async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store')
      if (req.user.role !== 'admin') {
        const round = await resolveRound(req)
        const session = round && await AudienceVoteSession.findOne({ roundId: { $in: roundIds(round) } })
        if (!readAudienceStages(session?.reveal).some(stage =>
          (stage.ruleTeamId ? stage.players : stage.players.slice(0, stage.revealedCount))
            .some(player => player.playerId === req.params.playerId))) {
          return res.json({ success: true, data: null })
        }
      }
      const saved = await portraits().findOne({ _id: key(req) })
      if (!saved) return res.json({ success: true, data: null })
      const image = Buffer.isBuffer(saved.image) ? saved.image : Buffer.from(saved.image.value())
      return res.json({ success: true, data: stageImageData(image) })
    } catch (error) {
      console.error('Read reveal portrait failed:', error.name)
      res.status(500).json({ success: false, error: '读取公示照失败' })
    }
  })

  router.put('/:playerId', auth, requireAdmin, (req, res, next) => {
    upload(req, res, error => {
      if (error) return res.status(400).json({ success: false, error: '请上传一张不超过 8 MB 的公示照' })
      next()
    })
  }, async (req, res) => {
    try {
      const image = req.file?.buffer
      if (!image || !stageImageType(image)) {
        return res.status(400).json({ success: false, error: '请选择有效的 JPG、PNG 或 WebP 图片' })
      }
      const { playerId } = req.params
      if (!await User.findOne({ id: playerId, gameId: req.gameId, role: { $in: ['player', 'captain'] } })) {
        return res.status(404).json({ success: false, error: '选手不存在' })
      }
      await portraits().updateOne({ _id: key(req) }, {
        $set: { gameId: req.gameId, playerId, image, version: randomUUID() }
      }, { upsert: true })
      return res.json({ success: true })
    } catch (error) {
      console.error('Upload reveal portrait failed:', error.name)
      res.status(500).json({ success: false, error: '保存公示照失败' })
    }
  })

  router.delete('/:playerId', auth, requireAdmin, async (req, res) => {
    try {
      await portraits().deleteOne({ _id: key(req) })
      res.json({ success: true })
    } catch (error) {
      console.error('Remove reveal portrait failed:', error.name)
      res.status(500).json({ success: false, error: '移除公示照失败' })
    }
  })

  return router
}

module.exports = { createRevealPortraitRouter }
