const { attributes, countDrawsByPlayer } = require('./trainingMutationService')

// These thresholds describe rehearsal changes only. They are never used to calculate stage results.
const change = { clearGain: 5, clearLoss: -3, mixedMagnitude: 2, modestGain: 2 }
const sustainedDrawCount = 3

const signalMeaning = {
  vocal: '声乐是本团抽卡变化最集中的属性，适用加分或减分',
  dance: '舞蹈是本团抽卡变化最集中的属性，适用加分或减分',
  charm: '镜头表现是本团抽卡变化最集中的属性，适用加分或减分',
  routine: '已有生效训练记录，缺少可靠的属性侧重点',
  progress: `至少一次单项增加 ${change.clearGain} 点，且没有明显的加减并存`,
  setback: `至少一次单项减少 ${-change.clearLoss} 点，且没有明显的加减并存`,
  swing: `既有单项增加至少 ${change.mixedMagnitude} 点，也有单项减少至少 ${change.mixedMagnitude} 点`,
  choice: '有已生效的自主特训或属性选择',
  event: '有已生效的事件卡，正负变化均可',
  teamDown: '至少两人且达到团队半数，个人本轮三项训练净变化为负',
  teamStalled: `至少两人且达到团队半数，个人净变化不超过 +${change.modestGain}，已知变化成员人均也不超过 +${change.modestGain}`,
  teamRise: `至少两人且达到团队半数，个人净变化达到 +${change.clearGain}`,
  sustainedPractice: `至少两人且达到团队半数，各有 ${sustainedDrawCount} 条或更多已生效的训练记录`,
  oneStruggling: `全员有可用的训练变化，仅一人净减至少 ${-change.clearLoss} 点，其余每人净增至少 ${change.clearGain} 点`,
  rehearsal: '有生效训练记录，适用各类训练变化',
  standby: '暂无可用的训练记录'
}

const matching = {
  opening: ['rehearsal'],
  vocal: ['vocal'],
  dance: ['dance'],
  charm: ['charm'],
  progress: ['progress'],
  setback: ['setback'],
  swing: ['swing'],
  choice: ['choice'],
  event: ['event'],
  routine: ['routine'],
  teamDown: ['teamDown', 'teamStalled'],
  teamStalled: ['teamStalled'],
  teamRise: ['teamRise'],
  longDayDispute: ['teamDown', 'teamStalled', 'swing', 'sustainedPractice'],
  oneStruggling: ['oneStruggling'],
  heatedDispute: ['teamDown', 'teamStalled', 'swing'],
  backstageDrama: ['rehearsal'],
  ensemble: ['rehearsal'],
  sliceOfLife: ['rehearsal'],
  ready: ['standby'],
  closing: ['rehearsal']
}

function rehearsalSignals(records, memberCount) {
  if (!records.length) return new Set(['standby'])

  const signals = new Set(['rehearsal'])
  const emphasis = Object.fromEntries(attributes.map(key => [key, 0]))
  const netByPlayer = new Map()
  let incompleteNet = false
  let strongestGain = 0
  let strongestLoss = 0

  for (const record of records) {
    if (record.cardType === 'event') signals.add('event')
    if (record.selectedAttribute || record.cardType === 'self_select') signals.add('choice')
    // Older records may only carry fixed effects. Random effects cannot tell us which attribute moved.
    const delta = record.attrDelta ?? record.effect
    const playerId = record.playerId || record.userId
    const hasUnresolvedEffect = !record.attrDelta && Object.entries(record.effect ?? {}).some(([key, amount]) =>
      !attributes.includes(key) && amount != null && amount !== 0
    )
    incompleteNet ||= hasUnresolvedEffect || !attributes.some(key => Number.isFinite(delta?.[key]))
    for (const key of attributes) {
      const amount = delta?.[key]
      if (Number.isFinite(amount)) {
        strongestGain = Math.max(strongestGain, amount)
        strongestLoss = Math.min(strongestLoss, amount)
        emphasis[key] += Math.abs(amount)
        netByPlayer.set(playerId, (netByPlayer.get(playerId) ?? 0) + amount)
      }
      if (record.cardType === key) emphasis[key] += 1
      if (record.selectedAttribute === key) emphasis[key] += 1
    }
  }

  const mainAttribute = attributes.reduce((main, key) => emphasis[key] > emphasis[main] ? key : main)
  signals.add(emphasis[mainAttribute] ? mainAttribute : 'routine')
  if (strongestGain >= change.mixedMagnitude && strongestLoss <= -change.mixedMagnitude) signals.add('swing')
  else if (strongestGain >= change.clearGain) signals.add('progress')
  else if (strongestLoss <= change.clearLoss) signals.add('setback')

  // Missing member data never counts as a decrease or a small improvement.
  const nets = [...netByPlayer.values()]
  const minimum = Math.max(2, Math.ceil(memberCount / 2))
  const clearGains = nets.filter(net => net >= change.clearGain).length
  const sustainedMembers = [...countDrawsByPlayer(records).values()].filter(count => count >= sustainedDrawCount).length
  if (nets.filter(net => net < 0).length >= minimum) signals.add('teamDown')
  if (clearGains >= minimum) signals.add('teamRise')
  if (sustainedMembers >= minimum) signals.add('sustainedPractice')
  if (!incompleteNet && memberCount > 1 && nets.length === memberCount && clearGains === memberCount - 1 &&
      nets.some(net => net <= change.clearLoss)) {
    signals.add('oneStruggling')
  }
  const modestCount = nets.filter(net => net <= change.modestGain).length
  if (modestCount >= minimum && nets.reduce((sum, net) => sum + net, 0) <= change.modestGain * nets.length) {
    signals.add('teamStalled')
  }
  return signals
}

module.exports = { matching, signalMeaning, rehearsalSignals }
