const { createHash } = require('node:crypto')
const { getCollection } = require('../config/db')

const MAX_STAGE_IMAGE_BYTES = 8 * 1024 * 1024
const collection = () => getCollection('TeamStagePhoto')

function stagePhotoKey(gameId, roundId, teamId, songId, legacyMemberIds) {
  const stage = [gameId, roundId, teamId, songId]
  if (legacyMemberIds) stage.push([...new Set(legacyMemberIds)].sort())
  return createHash('sha256').update(JSON.stringify(stage)).digest('hex')
}

function stageImageType(image) {
  if (image.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png'
  if (image.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg'
  if (image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

function stageImageData(image) {
  const mime = stageImageType(image)
  return mime ? { image: `data:${mime};base64,${image.toString('base64')}`, mime } : null
}

async function getStageImage(gameId, roundId, teamId, songId, memberIds) {
  const projection = { image: 1 }
  const saved = await collection().findOne({ _id: stagePhotoKey(gameId, roundId, teamId, songId) }, { projection }) ||
    await collection().findOne({ _id: stagePhotoKey(gameId, roundId, teamId, songId, memberIds) }, { projection })
  if (!saved?.image) return null
  return stageImageData(Buffer.isBuffer(saved.image) ? saved.image : Buffer.from(saved.image.value()))
}

async function saveStageImage(gameId, roundId, teamId, songId, image) {
  await collection().updateOne({ _id: stagePhotoKey(gameId, roundId, teamId, songId) }, {
    $set: { gameId, roundId, teamId, songId, image, updatedAt: new Date().toISOString() }
  }, { upsert: true })
}

module.exports = { MAX_STAGE_IMAGE_BYTES, stagePhotoKey, stageImageType, stageImageData, getStageImage, saveStageImage }
