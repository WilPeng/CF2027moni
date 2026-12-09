/**
 * 歌曲属性生成工具
 * 用于从歌曲库中随机选取歌曲，并读取该歌曲在歌曲库中的实际属性。
 * 注意：选中歌曲是随机的，但歌曲的各项属性不再随机生成，而是来自歌曲库中的实际数据。
 */

const SONG_TYPES = ['solo', 'duet', 'group', 'team_show']
const SONG_STYLES = ['流行', '摇滚', '民谣', 'R&B', '电子', '舞曲', '抒情', '动感', '励志', '嘻哈', '爵士', '国风']

const TYPE_LABEL = { solo: '独唱', duet: '双人对唱', group: '小组合唱', team_show: '团队公演' }

/**
 * 稳定哈希：同一首歌每次都会得到相同结果（仅用于旧数据的兜底，不引入随机性）
 */
function stableHash(str) {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/**
 * 为缺少字段的旧歌曲数据提供确定性兜底值
 */
function deriveFallback(songInfo) {
  const h = stableHash(`${songInfo.artist || ''}|${songInfo.title || songInfo.name || ''}`)

  const style = songInfo.style || SONG_STYLES[h % SONG_STYLES.length]

  const t = h % 100
  const type = songInfo.type || (t < 45 ? 'team_show' : t < 65 ? 'group' : t < 82 ? 'duet' : 'solo')

  const difficulty = typeof songInfo.difficulty === 'number' ? songInfo.difficulty : 4 + (h % 7)

  const m = (h >>> 3) % 10
  const mainAttribute = songInfo.mainAttribute || (m < 5 ? 'vocal' : m < 8 ? 'dance' : 'charm')

  let baseVocal = typeof songInfo.baseVocal === 'number' ? songInfo.baseVocal : 20 + ((h >>> 7) % 21)
  let baseDance = typeof songInfo.baseDance === 'number' ? songInfo.baseDance : 20 + ((h >>> 13) % 21)
  if (typeof songInfo.baseVocal !== 'number') {
    if (mainAttribute === 'vocal') baseVocal += 8
    else if (mainAttribute === 'charm') baseVocal += 4
    baseVocal = Math.min(50, baseVocal)
  }
  if (typeof songInfo.baseDance !== 'number') {
    if (mainAttribute === 'dance') baseDance += 8
    else if (mainAttribute === 'charm') baseDance += 4
    baseDance = Math.min(50, baseDance)
  }

  const risk = typeof songInfo.risk === 'number' ? songInfo.risk : 5 + ((h >>> 19) % 11)

  return { style, type, difficulty, mainAttribute, baseVocal, baseDance, risk }
}

/**
 * 生成描述文本（依据歌曲实际的歌手、风格、类型）
 */
function generateDescription(songInfo, type, style) {
  const artist = songInfo.artist || '原唱'
  const title = songInfo.title || songInfo.name || ''
  const typeName = TYPE_LABEL[type] || '公演'
  const templates = [
    `${artist}的经典${style}作品《${title}》，${typeName}舞台气势十足`,
    `《${title}》是${artist}的代表作之一，${style}风格浓郁，适合${typeName}`,
    `${artist}演唱的${style}金曲《${title}》，旋律动人，${typeName}效果极佳`,
    `传唱度极高的${style}佳作《${title}》，由${artist}原唱，${typeName}必引爆全场`,
    `${artist}的《${title}》${style}氛围拉满，是${typeName}的绝佳选择`
  ]
  return templates[stableHash(`${artist}|${title}`) % templates.length]
}

/**
 * 基于歌曲库中的实际数据生成完整歌曲对象（不含 id）
 * @param {object} songInfo - 歌曲库中的歌曲信息
 * @returns {object} 完整歌曲对象，包含歌手（artist）
 */
function generateRandomSong(songInfo) {
  const actual = deriveFallback(songInfo)
  return {
    name: songInfo.title || songInfo.name,
    artist: songInfo.artist || '',
    style: actual.style,
    difficulty: actual.difficulty,
    mainAttribute: actual.mainAttribute,
    baseVocal: actual.baseVocal,
    baseDance: actual.baseDance,
    risk: actual.risk,
    type: actual.type,
    description: songInfo.description || generateDescription(songInfo, actual.type, actual.style),
    enabled: true
  }
}

module.exports = {
  generateRandomSong,
  generateDescription,
  stableHash
}
