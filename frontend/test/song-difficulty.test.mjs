import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import {
  difficultyTargets, forecastChoices, forecastRating, goodProbability,
  parseDifficultySample, recommendDifficulty, songThresholdGaps, targetDistance,
} from '../src/utils/songDifficulty.ts'
import { distributionChart, poolComparison, ratingComparison, thresholdImpact } from '../src/utils/songDifficultyCharts.ts'

const require = createRequire(import.meta.url)
const { rollPlayerRating } = require('../../backend/src/services/playerPerformanceScoring.js')

test('planner probabilities match every backend rating face, including Charm and missing thresholds', () => {
  const roster = [
    { vocal: 235, dance: 143, charm: 238 },
    { vocal: 145, dance: 168, charm: 211 },
    { vocal: 0, dance: 0, charm: 0 },
  ]
  for (const mainAttribute of ['vocal', 'dance', 'charm']) {
    const song = { mainAttribute, baseVocal: 140, baseDance: 125, risk: 10, difficulty: 4 }
    const expected = { S: 0, A: 0, B: 0, C: 0, D: 0 }
    for (const attributes of roster) {
      for (let face = 0; face < song.difficulty; face++) {
        const { rating } = rollPlayerRating({ attributes }, song, () => (face + 0.5) / song.difficulty)
        expected[rating]++
      }
    }
    for (const [grade, probability] of Object.entries(forecastRating(roster, song))) {
      assert.ok(Math.abs(probability - expected[grade] / (roster.length * song.difficulty)) < 1e-12)
    }
  }
})

test('recommendations scale with the roster and reported endpoints meet their targets', () => {
  const roster = Array.from({ length: 60 }, (_, i) => ({ vocal: 300 + 5 * i, dance: 620 - 3 * i, charm: 440 + i % 40 }))
  const tiers = ['entry', 'standard', 'challenge'].map(tier => {
    const rows = recommendDifficulty(roster, tier, 4, 10)
    assert.equal(rows.length, 3)
    for (const row of rows) {
      assert.ok(row.fits)
      assert.ok(row.settings.baseVocal > 200 && row.settings.baseDance > 200)
      assert.ok(row.easier.baseVocal <= row.settings.baseVocal && row.easier.baseDance <= row.settings.baseDance)
      assert.ok(row.harder.baseVocal >= row.settings.baseVocal && row.harder.baseDance >= row.settings.baseDance)
      for (const settings of [row.easier, row.settings, row.harder]) {
        assert.ok(targetDistance(forecastRating(roster, settings), difficultyTargets[tier]) < 1e-9)
      }
    }
    return rows.reduce((total, row) => total + goodProbability(row.rating), 0)
  })
  assert.ok(tiers[0] > tiers[1] && tiers[1] > tiers[2])
  assert.deepEqual(recommendDifficulty([], 'standard', 4, 10), [])
  const flat = recommendDifficulty([{ vocal: 0, dance: 0, charm: 0 }], 'standard', 4, 10)
  assert.ok(flat.every(row => !row.fits && !row.easier && !row.harder))
})

test('choice coverage tracks the best song per player and breaks B+ ties on S/A', () => {
  const roster = [
    { vocal: 235, dance: 143, charm: 180 },
    { vocal: 173, dance: 201, charm: 180 },
    { vocal: 1, dance: 1, charm: 1 },
  ]
  const songs = [
    { mainAttribute: 'vocal', baseVocal: 140, baseDance: 125, risk: 10, difficulty: 4 },
    { mainAttribute: 'dance', baseVocal: 125, baseDance: 140, risk: 10, difficulty: 4 },
  ]
  const { covered, preferred, matches } = forecastChoices(roster, songs)
  assert.equal(covered, 2)
  assert.deepEqual(preferred, [1, 1])
  assert.deepEqual(matches.slice(0, 2), [{ index: 0, probability: 0.75, tied: false }, { index: 1, probability: 0.75, tied: false }])
  assert.equal(matches[2].probability, 0)
  const duplicates = forecastChoices(roster, [songs[0], songs[0]])
  assert.equal(duplicates.covered, 2)
  assert.deepEqual(duplicates.preferred, [0, 0])
  assert.ok(duplicates.matches.every(match => match.tied))
  assert.deepEqual(forecastChoices(roster, []).matches[0], { index: null, probability: 0, tied: false })
})

test('custom samples preserve paired attributes and report invalid rows', () => {
  assert.deepEqual(parseDifficultySample('20，50，0\n\n65\t25\t100').roster, [
    { vocal: 20, dance: 50, charm: 0 }, { vocal: 65, dance: 25, charm: 100 },
  ])
  assert.deepEqual(parseDifficultySample('20,50,0\n15,,96'), { roster: [], invalidLine: 2 })
})

test('analysis chart data preserves counts, trial thresholds, and whole rating distributions', () => {
  const theme = { ink: '#162036', muted: '#53617a', grid: '#dce3ef', surface: '#fff', dark: false }
  const roster = [
    { vocal: 0, dance: 250, charm: 150 },
    { vocal: 0, dance: 250, charm: 150 },
    { vocal: 410, dance: 170, charm: 150 },
  ]
  const settings = { mainAttribute: 'vocal', baseVocal: 30, baseDance: 200, difficulty: 4, risk: 10 }
  const histogram = distributionChart(roster, theme)
  assert.ok(histogram.series.every(series => series.data.reduce((total, count) => total + count, 0) === roster.length))
  const gaps = roster.map(player => songThresholdGaps(player, settings))
  assert.deepEqual(gaps.map(gap => gap.group), ['vocal', 'vocal', 'dance'])
  assert.deepEqual(gaps[2], { vocal: 0, dance: 30, group: 'dance' })
  assert.equal(songThresholdGaps({ vocal: 30, dance: 200, charm: 0 }, settings).group, 'met')
  assert.equal(songThresholdGaps({ vocal: 0, dance: 0, charm: 0 }, settings).group, 'both')
  const impact = thresholdImpact([{ label: '只缺 Vocal', count: 2 }, { label: '只缺 Dance', count: 1 }], 1, theme)
  assert.deepEqual(impact.series[0].data.map(point => point.value), [2, 1])
  assert.equal(impact.series[0].data[1].itemStyle.opacity, 1)
  const rows = Array.from({ length: 9 }, (_, i) => ({ name: '曲目 ' + i, rating: forecastRating(roster, settings) }))
  const rating = ratingComparison(rows, theme)
  assert.ok(rows.every((_, index) => Math.abs(rating.series.reduce((total, series) => total + series.data[index], 0) - 100) < 1e-8))
  assert.equal(poolComparison(rows, theme).dataZoom[0].endValue, 6)
})
