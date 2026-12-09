const { createHash } = require('node:crypto')

const individualRoles = ['member', 'mate', 'third', 'fourth']
const rolePattern = /\{(member|mate|third|fourth|team)\}/g

function castRequirements(text) {
  const roles = [...new Set([...text.matchAll(rolePattern)].map(match => match[1]))]
  const count = Math.max(0, ...roles.map(role => individualRoles.indexOf(role) + 1))
  const wholeTeam = roles.includes('team')
  return { roles, scope: wholeTeam ? 'team' : count, minimum: wholeTeam ? Math.max(3, count) : count }
}

function buildCast(playerIds, nameById, seed) {
  const names = [...new Set(playerIds.map(id => nameById.get(id)).filter(Boolean))]
  const ordered = names.map(name => ({
    name,
    hash: createHash('sha256').update(`${seed}:cast:${name}`).digest().readUInt32BE(0)
  })).sort((a, b) => a.hash - b.hash || a.name.localeCompare(b.name)).map(entry => entry.name)

  const values = Object.fromEntries(individualRoles.map((role, index) => [role, ordered[index]]))
  values.member ??= '一位队员'
  values.team = ordered.join('、')
  return { values, namedCount: ordered.length, wholeTeam: ordered.length === playerIds.length }
}

function canCast(shot, cast) {
  return shot.minimum <= Math.max(1, cast.namedCount) && (shot.scope !== 'team' || cast.wholeTeam)
}

function renderCast(text, cast) {
  return text.replace(rolePattern, (_, role) => cast.values[role])
}

module.exports = { castRequirements, buildCast, canCast, renderCast }
