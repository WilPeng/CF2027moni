const express = require('express')
const { auth } = require('../middleware/auth')
const { findShowFormat, withRoundMutation } = require('../services/performanceMutation')
const { formatError, showEntries } = require('../services/performanceFormat')
const { SHOW_GAME_MODES, getShowGame, writeShowGame } = require('../services/showStageGame')

function createShowGameRouter(resolveRound, loadContext) {
  const router = express.Router()

  async function loadStage(round, { kind, stageId }, playerId) {
    const format = await findShowFormat(round)
    const show = format?.shows.find(show => show.kind === kind && show.enabled)
    if (!show || !SHOW_GAME_MODES.includes(show.gameMode)) throw formatError('该舞台未配置玩法', 404)

    const { season, ...context } = await loadContext(round)
    const settled = format.result?.shows.find(result => result.kind === kind)
      ?? format.stageResults?.find(result => result.kind === kind)
    const entry = settled
      ? settled.stages.find(stage => stage.id === stageId)
      : showEntries(show, context).find(entry => entry.id === stageId)
    const playerIds = settled ? entry?.members.map(member => member.playerId) : entry?.playerIds
    if (!playerIds?.includes(playerId)) throw formatError('你未被安排参加这个舞台', 403)

    const stage = season?.currentStage
    const open = !settled && season?.currentRound === round.index &&
      (stage === 'performance' || (kind === 'pre_show' && stage === 'concurrent'))
    return { scope: { roundId: round.id, kind, stageId, playerId, mode: show.gameMode }, open }
  }

  async function respond(req, res, handler) {
    try {
      const round = await resolveRound(req)
      if (!round) throw formatError('轮次不存在', 404)
      const data = await handler(round)
      return res.json({ success: true, data })
    } catch (error) {
      if (!error.status) console.error('Show stage game error:', error)
      return res.status(error.status || 500).json({ success: false, error: error.status ? error.message : '舞台玩法操作失败' })
    }
  }

  router.get('/', auth, (req, res) => respond(req, res, async round => {
    const { scope, open } = await loadStage(round, req.query, req.user.userId)
    const saved = await getShowGame(scope)
    return { mode: scope.mode, open, value: saved?.value ?? null, score: saved?.score ?? null }
  }))

  router.post('/', auth, (req, res) => respond(req, res, round => withRoundMutation(round, async () => {
    const { scope, open } = await loadStage(round, req.body, req.user.userId)
    if (req.body.mode !== scope.mode) throw formatError('玩法已更新，请刷新后再试', 409)
    const saved = await getShowGame(scope)
    if (saved) return { ...saved, open }
    if (!open) throw formatError('这个舞台现在无法提交玩法成绩', 409)
    return { ...await writeShowGame(scope, req.body), open }
  })))

  return router
}

module.exports = { createShowGameRouter }
