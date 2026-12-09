const express = require('express')
const multer = require('multer')
const { MAX_STAGE_IMAGE_BYTES, stageImageData, getStageImage, saveStageImage } = require('../services/teamStagePhotos')
const { readStagePhotoCast } = require('../services/stagePhotoRoster')

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_STAGE_IMAGE_BYTES, files: 1, fields: 1, fieldSize: 256 }
}).single('image')

function fail(res, status, error, code) {
  return res.status(status).json({ success: false, error, code })
}

function createStagePhotoRouter(getRound) {
  const router = express.Router({ mergeParams: true })

  function withStage(action) {
    return async (req, res) => {
      try {
        res.set('Cache-Control', 'no-store')
        if (typeof req.query.roundId !== 'string' || !req.query.roundId) {
          return fail(res, 400, '缺少轮次。', 'ROUND_REQUIRED')
        }
        const round = await getRound(req.query.roundId)
        const stage = round && await readStagePhotoCast(round, req.params.teamId)
        if (!stage) return fail(res, 404, '当前轮次没有这支队伍。', 'TEAM_NOT_FOUND')
        await action(req, res, round, stage)
      } catch (error) {
        console.error('Stage image request failed:', error.name)
        fail(res, 500, '处理舞台图片失败，请稍后重试。', 'STAGE_PHOTO_ERROR')
      }
    }
  }

  router.get('/', withStage(async (req, res, round, stage) => {
    const { team, song, songType, memberIds } = stage
    const canUpload = songType === 'team_show'
    const photo = canUpload ? await getStageImage(req.gameId, round.id, team.id, song.id, memberIds) : null
    return res.json({ success: true, data: {
      teamName: team.name,
      songName: song?.name || null,
      songId: canUpload ? song.id : null,
      photo,
      reason: !song ? '请先为队伍确定团秀曲目。' : canUpload ? null : '舞台图片适用于团秀。'
    } })
  }))

  router.put('/', (req, res, next) => {
    upload(req, res, error => {
      if (error) return fail(res, 400, '请上传一张不超过 8 MB 的图片。', 'INVALID_STAGE_IMAGE')
      next()
    })
  }, withStage(async (req, res, round, stage) => {
    if (stage.songType !== 'team_show') {
      return fail(res, 409, '请先为队伍确定团秀曲目。', 'STAGE_NOT_READY')
    }
    if (req.body?.songId !== stage.song.id) {
      return fail(res, 409, '队伍曲目已变化，请重新打开舞台图片。', 'STAGE_CHANGED')
    }
    const photo = req.file && stageImageData(req.file.buffer)
    if (!photo) return fail(res, 400, '请选择有效的 JPG、PNG 或 WebP 图片。', 'INVALID_STAGE_IMAGE')
    await saveStageImage(req.gameId, round.id, stage.team.id, stage.song.id, req.file.buffer)
    res.json({ success: true, data: photo })
  }))

  return router
}

module.exports = { createStagePhotoRouter }
