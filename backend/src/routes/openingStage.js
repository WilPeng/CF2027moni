const express = require('express')
const multer = require('multer')
const { auth, requireAdmin } = require('../middleware/auth')
const { getCurrentSeason } = require('../utils/helpers')
const { MAX_STAGE_IMAGE_BYTES, stageImageData, stageImageType } = require('../services/teamStagePhotos')
const { OpeningStageError, getOpeningStage, mutateOpeningStage, getOpeningPhoto } = require('../services/openingStage')

const router = express.Router()
const maxPhotosPerBatch = 6
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_STAGE_IMAGE_BYTES, files: 1, fields: 0 }
}).single('image')
const uploadBatch = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_STAGE_IMAGE_BYTES, files: maxPhotosPerBatch, fields: 1, fieldSize: 4096 }
}).array('images', maxPhotosPerBatch)

const sendJson = (req, res, data) => res.json({ success: true, data })

function handle(operation, send = sendJson) {
  return async (req, res) => {
    try {
      const season = await getCurrentSeason()
      if (!season) throw new OpeningStageError(404, '赛季尚未创建')
      const data = await operation(season, req)
      res.set('Cache-Control', 'no-store')
      send(req, res, data)
    } catch (error) {
      if (error instanceof OpeningStageError) {
        return res.status(error.status).json({ success: false, code: error.code, error: error.message })
      }
      console.error('Opening stage failed:', error)
      res.status(500).json({ success: false, error: '初舞台操作失败，请重试' })
    }
  }
}

router.get('/', auth, handle((season, req) => getOpeningStage(season, req.user.role === 'admin')))
router.post('/', auth, requireAdmin, handle((season, req) => {
  if (!req.body || req.body.action === 'photos') throw new OpeningStageError(400, '无效的初舞台操作')
  return mutateOpeningStage(season.id, req.body.version ?? null, req.body)
}))
router.get('/photo/:id', auth, handle((season, req) =>
  getOpeningPhoto(season.id, req.params.id, req.user.role === 'admin'), (req, res, data) => {
  if (data && req.query.raw === '1') return res.type(data.mime).send(data.image)
  return sendJson(req, res, data ? stageImageData(data.image) : null)
}))
router.post('/photos', auth, requireAdmin, (req, res, next) => {
  uploadBatch(req, res, error => {
    if (error) return res.status(400).json({ success: false, error: `每批最多上传 ${maxPhotosPerBatch} 张定装照，每张不超过 8 MB` })
    next()
  })
}, handle((season, req) => {
  let playerIds
  try { playerIds = JSON.parse(req.body?.playerIds) } catch { /* Invalid mapping */ }
  if (!Array.isArray(playerIds) || !req.files?.length || playerIds.length !== req.files.length) {
    throw new OpeningStageError(400, '请为每张定装照分配一位选手')
  }
  const assignments = req.files.map((file, index) => {
    if (!stageImageType(file.buffer)) {
      throw new OpeningStageError(400, `第 ${index + 1} 张定装照不是有效的 JPG、PNG 或 WebP 图片`)
    }
    return { playerId: playerIds[index], image: file.buffer }
  })
  return mutateOpeningStage(season.id, req.query.version ?? null, { action: 'photos', assignments })
}))
router.put('/photo/:id', auth, requireAdmin, (req, res, next) => {
  upload(req, res, error => {
    if (error) return res.status(400).json({ success: false, error: '请上传一张不超过 8 MB 的定装照' })
    next()
  })
}, handle((season, req) => {
  const image = req.file?.buffer
  if (!image || !stageImageType(image)) throw new OpeningStageError(400, '请选择有效的 JPG、PNG 或 WebP 图片')
  return mutateOpeningStage(season.id, req.query.version ?? null, {
    action: 'photos', assignments: [{ playerId: req.params.id, image }]
  })
}))

module.exports = router
