import { computeRatingFaces, ratingProbs } from './songRating.ts'
import type { Attrs, MainAttr, RatingProbs, SongLike } from './songRating.ts'

export const ratingGrades = ['S', 'A', 'B', 'C', 'D'] as const
export const attributeKeys = ['vocal', 'dance', 'charm'] as const
export const difficultyTargets = {
  entry: { label: '入门', top: [0.18, 0.42], good: [0.58, 0.78], maxD: 0.10 },
  standard: { label: '标准', top: [0.12, 0.30], good: [0.45, 0.65], maxD: 0.15 },
  challenge: { label: '挑战', top: [0.06, 0.23], good: [0.30, 0.52], maxD: 0.22 },
} as const

export type DifficultyTier = keyof typeof difficultyTargets
type Target = (typeof difficultyTargets)[DifficultyTier]

export interface DifficultySettings {
  mainAttribute: MainAttr
  baseVocal: number
  baseDance: number
  difficulty: number
  risk: number
}

function quantile(sorted: readonly number[], fraction: number) {
  const index = (sorted.length - 1) * fraction
  const low = Math.floor(index)
  return sorted[low]! + (sorted[Math.ceil(index)]! - sorted[low]!) * (index - low)
}

export function summarizeAttributes(roster: readonly Attrs[]) {
  if (!roster.length) return []
  return attributeKeys.map(key => {
    const values = roster.map(p => p[key]).sort((a, b) => a - b)
    const min = values[0]!
    const max = values[values.length - 1]!
    return {
      key, values, min, max, range: max - min,
      mean: values.reduce((total, value) => total + value, 0) / values.length,
      q25: quantile(values, 0.25), median: quantile(values, 0.5), q75: quantile(values, 0.75),
    }
  })
}

export function parseDifficultySample(input: string): { roster: Attrs[]; invalidLine?: number } {
  const roster: Attrs[] = []
  for (const [index, raw] of input.split(/\r?\n/).entries()) {
    const line = raw.trim()
    if (!line) continue
    const cells = line.split(/[\t,，]/).map(value => value.trim())
    if (cells.length !== 3 || cells.some(value => !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) {
      return { roster: [], invalidLine: index + 1 }
    }
    const [vocal, dance, charm] = cells.map(Number) as [number, number, number]
    roster.push({ vocal, dance, charm })
  }
  return { roster }
}

export function goodProbability(rating: RatingProbs) {
  return rating.S + rating.A + rating.B
}

export function forecastRating(roster: readonly Attrs[], song: SongLike): RatingProbs {
  const totals: RatingProbs = { S: 0, A: 0, B: 0, C: 0, D: 0 }
  for (const player of roster) {
    const result = ratingProbs(computeRatingFaces(player, song))
    for (const grade of ratingGrades) totals[grade] += result[grade]
  }
  if (roster.length) for (const grade of ratingGrades) totals[grade] /= roster.length
  return totals
}

export function forecastChoices(roster: readonly Attrs[], songs: readonly SongLike[]) {
  let covered = 0
  const preferred = songs.map(() => 0)
  const matches = roster.map(player => {
    if (!songs.length) return { index: null, probability: 0, tied: false }
    const chances = songs.map(song => ratingProbs(computeRatingFaces(player, song)))
    const bestGood = Math.max(...chances.map(goodProbability))
    if (isChoiceCovered(bestGood)) covered++
    const leading = chances.map((rating, index) => ({ rating, index }))
      .filter(({ rating }) => Math.abs(goodProbability(rating) - bestGood) < 1e-9)
    const bestTop = Math.max(...leading.map(({ rating }) => rating.S + rating.A))
    const winners = leading.filter(({ rating }) => Math.abs(rating.S + rating.A - bestTop) < 1e-9)
    if (winners.length === 1) preferred[winners[0]!.index]!++
    return { index: winners[0]!.index, probability: bestGood, tied: winners.length > 1 }
  })
  return { covered, preferred, matches }
}

export function isChoiceCovered(probability: number) {
  return probability >= 0.5 - 1e-9
}

export const thresholdGroups = {
  vocal: '只缺 Vocal',
  dance: '只缺 Dance',
  both: '两项都缺',
  met: '双项达标',
} as const

export type ThresholdGroup = keyof typeof thresholdGroups

export function songThresholdGaps(player: Attrs, song: DifficultySettings) {
  const vocal = Math.max(0, song.baseVocal - player.vocal)
  const dance = Math.max(0, song.baseDance - player.dance)
  const group: ThresholdGroup = vocal ? (dance ? 'both' : 'vocal') : (dance ? 'dance' : 'met')
  return { vocal, dance, group }
}

function outside(value: number, [min, max]: readonly [number, number]) {
  return Math.max(0, min - value, value - max)
}

export function targetDistance(rating: RatingProbs, target: Target) {
  return outside(goodProbability(rating), target.good) + outside(rating.S + rating.A, target.top)
    + 2 * Math.max(0, rating.D - target.maxD)
}

function candidateBases(values: number[], charmValues: number[], otherMedian: number, risk: number, difficulty: number) {
  const max = values[values.length - 1]!
  const candidates = new Set([0, Math.ceil(max)])
  // Quantiles retain dense parts of the roster. A bounded grid also checks the gaps and low baselines.
  for (let i = 0; i <= 20; i++) candidates.add(Math.round(max * (i / 20)))
  // Near misses above the highest attribute can still change the dice, especially for Charm songs.
  for (let i = 0; i < Math.min(difficulty, 4); i++) candidates.add(Math.floor(max + risk * i) + 1)
  for (const p of [0.10, 0.25, 0.50, 0.75, 0.90]) {
    const value = quantile(values, p)
    const charmBase = quantile(charmValues, p) - risk * difficulty
    for (const base of [value, value - risk, value - risk * difficulty, 2 * charmBase - otherMedian]) {
      candidates.add(Math.round(Math.min(max, Math.max(0, base))))
    }
  }
  return [...candidates].sort((a, b) => a - b)
}

interface Candidate {
  settings: DifficultySettings
  rating: RatingProbs
  distance: number
  tieBreak: number
}

export function recommendDifficulty(roster: readonly Attrs[], tier: DifficultyTier, difficulty: number, risk: number) {
  const [vocal, dance, charm] = summarizeAttributes(roster)
  if (!vocal || !dance || !charm) return []
  const baselinesV = candidateBases(vocal.values, charm.values, dance.median, risk, difficulty)
  const baselinesD = candidateBases(dance.values, charm.values, vocal.median, risk, difficulty)
  const target = difficultyTargets[tier]
  const distanceFromMiddle = (rating: RatingProbs) => (
    Math.abs(goodProbability(rating) - (target.good[0] + target.good[1]) / 2)
    + Math.abs(rating.S + rating.A - (target.top[0] + target.top[1]) / 2)
  )

  return attributeKeys.map(mainAttribute => {
    const candidates: Candidate[] = []
    // Compare relative demands so Vocal and Dance can have different underlying attribute scales.
    const anchorV = Math.max(0, vocal.median - risk * difficulty)
    const anchorD = Math.max(0, dance.median - risk * difficulty)
    const scaleV = Math.max(vocal.q75 - vocal.q25, risk)
    const scaleD = Math.max(dance.q75 - dance.q25, risk)
    for (const baseVocal of baselinesV) for (const baseDance of baselinesD) {
      const settings = { mainAttribute, baseVocal, baseDance, difficulty, risk }
      const rating = forecastRating(roster, settings)
      const skew = (baseVocal - anchorV) / scaleV - (baseDance - anchorD) / scaleD
      const desiredSkew = mainAttribute === 'vocal' ? 0.6 : mainAttribute === 'dance' ? -0.6 : 0
      const tieBreak = distanceFromMiddle(rating) + Math.min(Math.abs(skew - desiredSkew), 2) * 0.12
      candidates.push({ settings, rating, distance: targetDistance(rating, target), tieBreak })
    }
    candidates.sort((a, b) => a.distance - b.distance || a.tieBreak - b.tieBreak)
    const best = candidates[0]!
    const fits = best.distance < 1e-9
    // Each endpoint moves both thresholds in the same direction from the recommendation.
    const bounds = (direction: 1 | -1) => candidates.filter(candidate => (
      candidate.distance < 1e-9
      && direction * (candidate.settings.baseVocal - best.settings.baseVocal) >= 0
      && direction * (candidate.settings.baseDance - best.settings.baseDance) >= 0
      && candidate.tieBreak <= best.tieBreak + 0.2
    )).sort((a, b) => direction * (goodProbability(a.rating) - goodProbability(b.rating)))[0]?.settings
    return { ...best, fits, easier: fits ? bounds(-1) : undefined, harder: fits ? bounds(1) : undefined }
  })
}
