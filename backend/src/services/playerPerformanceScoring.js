const RATING_TEXTS = { S: '超级完美', A: '完美', B: '正常', C: '翻车', D: '超级翻车' }

/**
 * 3.3 个人评级骰面
 * - 骰子面数 = 歌曲难度；点数越大评级越低（1..difficulty 对应 A/B/C/D）
 * - 未达标差值：deficit = max(0,基准vocal-实际vocal) + max(0,基准dance-实际dance)（超额不算）
 *   steps = ceil(deficit / 风险值)，x = steps / 难度
 *   x<=1: C 概率 = x；x>1: C 概率 = max(1/难度, 2-x)，D 概率 = min(1-1/难度, x-1)
 */
function computeRatingFaces(player, song) {
  const attrs = player.attributes || { vocal: 30, dance: 30, charm: 30 }
  const mainAttr = (song.mainAttribute === 'dance' || song.mainAttribute === 'charm') ? song.mainAttribute : 'vocal'
  const d = Math.max(2, Math.round(song.difficulty || 3))
  const risk = Math.max(1, Number(song.risk) || 10)
  const baseVocal = typeof song.baseVocal === 'number' ? song.baseVocal : 30
  const baseDance = typeof song.baseDance === 'number' ? song.baseDance : 30
  const baseMet = (attrs.vocal ?? 0) >= baseVocal && (attrs.dance ?? 0) >= baseDance
  const mainBase = mainAttr === 'dance' ? baseDance : (mainAttr === 'charm' ? Math.round((baseVocal + baseDance) / 2) : baseVocal)
  const excess = (attrs[mainAttr] ?? 0) - mainBase
  const steps = Math.max(0, Math.floor(excess / risk))

  // 未达标差值（只算缺少的部分，超额不计）
  const deficit = Math.max(0, baseVocal - (attrs.vocal ?? 0)) + Math.max(0, baseDance - (attrs.dance ?? 0))
  const deficitSteps = deficit > 0 ? Math.ceil(deficit / risk) : 0

  // 常规（按主属性超出基准的倍数）
  const normalA = Math.min(Math.max(steps - (d - 1), 0), Math.max(0, d - 2))
  const normalAPlusB = Math.min(steps, d - 1)
  const normalB = Math.max(0, normalAPlusB - normalA)
  const normalC = d - normalAPlusB

  // 未达标惩罚：每缺「1 倍风险值」先把最优面降为 C（直至 100% C），
  // 多余的部分再从 C 转为 D（至少保留 1 面 C）。
  // 修正：原实现把 cPenalty 先加到 C 再整体扣除，导致主属性低于基准时
  // 一定范围内的缺项惩罚被抵消（始终 C=100%、D=0），与实际概率不符。
  let a = normalA
  let b = normalB
  let c = normalC
  let dFace = 0
  let rem = deficitSteps
  const demoteA = Math.min(a, rem); a -= demoteA; c += demoteA; rem -= demoteA
  const demoteB = Math.min(b, rem); b -= demoteB; c += demoteB; rem -= demoteB
  if (rem > 0 && c > 1) {
    const conv = Math.min(rem, c - 1)
    c -= conv
    dFace += conv
  }

  return {
    mainAttr, difficulty: d, risk, baseVocal, baseDance, mainBase, baseMet,
    excess, steps, deficit, deficitSteps,
    faces: { a, b, c, d: dFace, total: d },
    attrs
  }
}

/** 3.3 掷骰：点数越大评级越低 */
function rollPlayerRating(player, song, random = Math.random) {
  const f = computeRatingFaces(player, song)
  const face = Math.floor(random() * f.difficulty) + 1
  const { a, b, c } = f.faces
  let rating = 'D'
  if (face <= a) rating = 'A'
  else if (face <= a + b) rating = 'B'
  else if (face <= a + b + c) rating = 'C'
  else rating = 'D'
  if (rating === 'A' && face === 1 && f.deficitSteps === 0 && f.steps >= (2 * f.difficulty - 3)) rating = 'S'
  return { rating, ratingText: RATING_TEXTS[rating], roll: face, ...f }
}

/** 计算机个人分和评级 (带控制台日志) */
function calcPlayerScore(player, song, performanceValue, presetRating, { silent = false } = {}) {
  // ★ BUG 修复: 属性从 player.attributes 中读取，不是 player 顶层 ★
  const rawVocal = player.attributes?.vocal ?? 0
  const rawDance = player.attributes?.dance ?? 0
  const rawCharm = player.attributes?.charm ?? 0

  // 属性分（三项平均）
  const attributeScore = Math.round((rawVocal + rawDance + rawCharm) / 3)

  // 难度系数 difficulty=1→1.0, difficulty=5→0.6
  const difficultyFactor = +(1 - (song.difficulty - 1) * 0.1).toFixed(2)

  // 发挥加成 = 成绩（各玩法口径不同，仅作展示，不计入最终票数）
  const performanceBonus = performanceValue

  // 最终分数 0~120
  const rawScore = attributeScore * difficultyFactor + performanceBonus
  let playerFinalScore = Math.round(rawScore)
  if (playerFinalScore < 0) playerFinalScore = 0
  if (playerFinalScore > 120) playerFinalScore = 120

  let rating
  if (presetRating && presetRating.rating) {
    const faces = presetRating.snapshot || computeRatingFaces(player, song)
    rating = { ...faces, rating: presetRating.rating, ratingText: RATING_TEXTS[presetRating.rating] || presetRating.rating, roll: presetRating.roll ?? null }
  } else {
    rating = rollPlayerRating(player, song)
  }
  const stageRating = rating.rating
  const stageRatingText = rating.ratingText

  if (!silent) {
    console.log('')
    console.log('╔══════════════════════════════════════════════╗')
    console.log(`║  个人评级 · ${player.name || player.playerId || '未知选手'}`)
    console.log(`║  歌曲: ${song.name} | 难度: ${song.difficulty} 面骰 | 风险值: ${rating.risk}`)
    console.log(`║  选手属性: 声乐=${rawVocal} 舞蹈=${rawDance} 魅力=${rawCharm}`)
    console.log(`║  主属性: ${rating.mainAttr} | 基准: ${rating.mainBase} | 超出: ${rating.excess}（${rating.steps}×风险值）`)
    console.log(`║  未达标差值: ${rating.deficit}（${rating.deficitSteps}×风险值）`)
    console.log(`║  骰面: A=${rating.faces.a} B=${rating.faces.b} C=${rating.faces.c} D=${rating.faces.d}`)
    console.log(`║  掷出 ${rating.roll} 点 → 评级: ${stageRating}(${stageRatingText})`)
    console.log('╚══════════════════════════════════════════════╝')
  }

  return {
    playerScore: playerFinalScore, stageRating, stageRatingText, attributeScore, difficultyFactor, performanceBonus,
    ratingFaces: rating.faces, ratingRoll: rating.roll, ratingMainAttr: rating.mainAttr,
    ratingBaseMet: rating.baseMet, ratingSteps: rating.steps, ratingExcess: rating.excess,
    ratingDeficit: rating.deficit, ratingDeficitSteps: rating.deficitSteps,
    ratingMainBase: rating.mainBase, ratingDifficulty: rating.difficulty, ratingRisk: rating.risk
  }
}

module.exports = { RATING_TEXTS, computeRatingFaces, rollPlayerRating, calcPlayerScore }
