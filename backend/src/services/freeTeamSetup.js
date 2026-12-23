const { getCollection } = require('../config/db')
const RoundSong = require('../models/RoundSong')
const RoundTeamMember = require('../models/RoundTeamMember')
const Song = require('../models/Song')
const TeamSong = require('../models/TeamSong')
const User = require('../models/User')
const { generateId } = require('../utils/helpers')
const { roundIds, findShowFormat } = require('./performanceMutation')
const { RATING_TEXTS } = require('./playerPerformanceScoring')
const { findRoundSong, resolveSongType } = require('./roundSongTypes')
const { assertSongBallotAllows } = require('./songBallot')

async function loadTeamSongs(round) {
  const scope = { roundId: { $in: roundIds(round) } }
  const [rows, assignments] = await Promise.all([RoundSong.find(scope), TeamSong.find(scope)])
  const ids = [...new Set([...(round.songPoolIds || []), ...rows.map(row => row.songId), ...assignments.map(row => row.songId)])]
  const songs = new Map((await Song.find({ id: { $in: ids } })).map(song => [song.id, song]))
  const teamBySong = new Map(assignments.map(row => [row.songId, row.teamId]))
  return ids.filter(id => songs.has(id) && resolveSongType(findRoundSong(rows, round.id, id), songs.get(id)) === 'team_show')
    .map(songId => ({
      songId,
      songName: songs.get(songId).name,
      teamId: teamBySong.get(songId) || findRoundSong(rows, round.id, songId)?.assignedTeamId || null
    }))
}

async function planFreeTeamSetup({ round, teams, existingTeams, members, removed, rebuild, options }) {
  const conflict = (error, status = 409) => ({ error, status })
  if (!Array.isArray(options) || options.length !== teams.length || options.some(option =>
    !option || ![option.captainId, option.songId].every(value => value === null || (typeof value === 'string' && value)))) {
    return conflict('请为每支队伍提交有效的队长和曲目配置', 400)
  }
  const captainIds = options.map(option => option.captainId).filter(Boolean)
  const songIds = options.map(option => option.songId).filter(Boolean)
  if (new Set(captainIds).size !== captainIds.length) return conflict('一位选手只能担任一支队伍的队长')
  if (new Set(songIds).size !== songIds.length) return conflict('一首曲目只能预分配给一支队伍')

  const players = new Map((await User.find({ id: { $in: captainIds }, role: { $ne: 'admin' }, status: { $ne: 'eliminated' } }))
    .map(player => [player.id, player]))
  const roster = rebuild ? [] : [...members]
  const captains = new Map()
  const newMembers = []
  for (const [index, team] of teams.entries()) {
    const preset = options[index].captainId
    if (!preset) {
      if (team.presetCaptainId) captains.set(team.id, { presetCaptainId: null })
      continue
    }
    const existing = roster.find(member => member.playerId === preset && member.teamId === team.id)
    if (team.presetCaptainId === preset && team.captainId === preset && existing && !existing.awaitingCaptainApproval) continue
    const user = players.get(preset)
    if (!user) return conflict(`${team.name}的指定队长当前不可用`)
    if (team.locked && !rebuild) return conflict(`请先解锁${team.name}，再调整指定队长`)
    if (roster.some(member => member.playerId === preset && member.teamId !== team.id) ||
      (!rebuild && existingTeams.some(other => other.id !== team.id && other.captainId === preset))) {
      return conflict(`${user.name}已在其他队伍，请先调整归属`)
    }
    if (!existing && roster.filter(member => member.teamId === team.id).length >= team.maxMembers) {
      return conflict(`${team.name}没有空位，无法加入指定队长`)
    }
    if (!existing) {
      const membership = { id: generateId(), roundId: team.roundId, roundIndex: round.index, teamId: team.id, playerId: preset }
      newMembers.push(membership)
      roster.push(membership)
    }
    captains.set(team.id, { captainId: preset, presetCaptainId: preset, name: `${user.name}团` })
  }

  const songs = await loadTeamSongs(round)
  const currentSongByTeam = new Map(songs.filter(song => song.teamId).map(song => [song.teamId, song.songId]))
  const validSongIds = new Set(songs.map(song => song.songId))
  if (songIds.some(id => !validSongIds.has(id))) return conflict('预分配曲目必须来自本轮团秀曲库')
  const songChanges = new Map()
  for (const [index, team] of teams.entries()) {
    const songId = options[index].songId
    if (songId !== (currentSongByTeam.get(team.id) || null)) songChanges.set(team.id, songId)
  }
  const nextTeamIds = new Set(teams.map(team => team.id))
  for (const team of removed) {
    if (!nextTeamIds.has(team.id) && currentSongByTeam.has(team.id)) songChanges.set(team.id, null)
  }
  const scope = { roundId: { $in: roundIds(round) } }
  if (songChanges.size || rebuild) {
    const affectedPlayers = members.filter(member => rebuild || songChanges.has(member.teamId)).map(member => member.playerId)
    const [format, savedRating, settled] = await Promise.all([
      findShowFormat(round),
      getCollection('PerformanceValue').findOne({ ...scope, rating: { $in: Object.keys(RATING_TEXTS) },
        $or: [{ teamId: { $in: [...songChanges.keys()] } }, { playerId: { $in: affectedPlayers } }] }),
      getCollection('TeamPerformance').findOne(scope)
    ])
    if (format?.result || format?.stageResults?.some(result => result.kind === 'team_show') || settled) {
      return conflict('本轮团秀已结算，无法更改曲目或重建名单')
    }
    if (savedRating) return conflict('受影响的队伍已有公演掷骰结果，请先重置相关结果')
    try {
      await assertSongBallotAllows(round, ['team_show'])
    } catch (error) {
      if (error.status) return conflict(error.message, error.status)
      throw error
    }
  }
  return { captains, newMembers, members: roster, songChanges }
}

async function saveFreeTeamSetup(round, plan, adminId) {
  const scope = { roundId: { $in: roundIds(round) } }
  await RoundTeamMember.insertMany(plan.newMembers)
  for (const [teamId, captain] of plan.captains) {
    if (captain.captainId) {
      await getCollection('RoundTeamMember').updateOne({ ...scope, teamId, playerId: captain.captainId },
        { $unset: { awaitingCaptainApproval: '' } })
    }
  }
  if (!plan.songChanges.size) return
  const teamIds = [...plan.songChanges.keys()]
  const now = new Date().toISOString()
  await TeamSong.deleteMany({ ...scope, teamId: { $in: teamIds } })
  await getCollection('RoundSong').updateMany({ ...scope, assignedTeamId: { $in: teamIds } },
    { $set: { assignedTeamId: null, updatedAt: now } })
  for (const [teamId, songId] of plan.songChanges) {
    if (!songId) continue
    await getCollection('RoundSong').updateMany({ ...scope, songId }, { $set: { assignedTeamId: teamId, updatedAt: now } })
    await new TeamSong({ id: generateId(), roundId: round.id, roundIndex: round.index, teamId, songId, assignedBy: adminId }).save()
  }
}

module.exports = { loadTeamSongs, planFreeTeamSetup, saveFreeTeamSetup }
