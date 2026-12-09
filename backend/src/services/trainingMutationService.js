function makeMutationQueue() {
  let previous = Promise.resolve()
  return task => {
    const next = previous.then(task)
    previous = next.catch(() => {})
    return next
  }
}

const queueTrainingMutation = makeMutationQueue()

function roundScope(round, suppliedId) {
  return [...new Set([
    round?.id, suppliedId,
    round?.index ? `round-${round.index}` : null,
    round?.index ? `round_${round.index}` : null
  ].filter(Boolean))]
}

function playerRecordsFilter(roundIds, playerId) {
  return { roundId: { $in: roundIds }, $or: [{ playerId }, { userId: playerId }] }
}

function countDrawsByPlayer(records) {
  const counts = new Map()
  for (const record of records) {
    const id = record.playerId || record.userId
    counts.set(id, (counts.get(id) || 0) + 1)
  }
  return counts
}

function poolSlotFilter(record, roundIds) {
  if (!Number.isInteger(record.cardIndex) || record.cardIndex < 1) return null
  return {
    roundId: { $in: roundIds },
    index: record.cardIndex,
    cardId: record.cardId,
    drawnBy: record.playerId || record.userId
  }
}

const attributes = ['vocal', 'dance', 'charm']

function validDrawCount(value) {
  return Number.isInteger(value) && value >= 1 && value <= 9999
}

function roundDrawLimit(round, pool, season) {
  return [round?.trainingDrawsPerPlayer, pool?.perPersonDrawCount, season?.trainingDrawsPerPlayer]
    .find(validDrawCount) ?? 3
}

function validAttributeChoice(choice) {
  if (!choice || !Array.isArray(choice.attributes) ||
      choice.attributes.length < 2 || new Set(choice.attributes).size !== choice.attributes.length ||
      !choice.attributes.every(key => attributes.includes(key))) return false
  const { mode, value } = choice
  if (mode === 'multiply') return Number.isFinite(value) && value > 0 && value !== 1
  if (mode === 'add') return Number.isFinite(value) && value !== 0
  return mode === 'focus' && Number.isSafeInteger(2 * value) && Number.isInteger(value) && value > 0
}

function attributeChoice(effect) {
  if (validAttributeChoice(effect?.attributeChoice)) return effect.attributeChoice
  if (Number.isFinite(effect?.selfSelect) && effect.selfSelect !== 0) {
    return { mode: 'add', value: effect.selfSelect, attributes }
  }
  return null
}

function selfSelectChoice(record) {
  if (record.selectedAttribute) return record.selectedAttribute
  if (record.effect?.attributeChoice) return null
  return attributes.find(key => record.attrDelta?.[key]) || null
}

function pendingAttributeChoice(record) {
  const choice = attributeChoice(record?.effect)
  return choice && !selfSelectChoice(record) ? choice : null
}

function choiceDelta(choice, selected, current) {
  const { mode, value } = choice
  if (mode === 'focus') {
    return Object.fromEntries(attributes.map(key => [key, key === selected ? 2 * value : -value]))
  }
  return { [selected]: mode === 'multiply' ? Math.round((current[selected] ?? 0) * (value - 1)) : value }
}

module.exports = {
  queueTrainingMutation, roundScope, playerRecordsFilter, countDrawsByPlayer, poolSlotFilter, attributes,
  validDrawCount, roundDrawLimit, validAttributeChoice, attributeChoice, selfSelectChoice, pendingAttributeChoice, choiceDelta
}
