const { createHash } = require('node:crypto')
const TrainingRecord = require('../models/TrainingRecord')
const { roundIds } = require('./performanceMutation')
const { pendingAttributeChoice } = require('./trainingMutationService')
const { rehearsalSignals } = require('./rehearsalFilmRules')
const { buildRehearsalFilms } = require('./rehearsalFilm')

const filmLabels = { team_show: '团秀', x_show: 'X 秀', pre_show: '赛前秀', pk_show: 'PK 秀', captain_show: '队长秀' }
const footage = {
  captain_show: {
    solo: ['{cast}把队伍排练时留下的开场笔记折好，独自在侧台对了一遍节拍。'],
    group: ['{cast}确认了彼此的进场手势，等舞监叫到场次才放下耳返。'],
    closing: ['镜头从挂着队伍标记的候场椅移向台口，队长秀的前奏响起。']
  },
  pre_show: {
    solo: [
      '{cast}把开场站位用胶带重新标了一次，等场务报完倒计时才离开练习区。',
      '{cast}在候场时单独走了一遍亮相路线，顺手确认了第一束灯落下的位置。',
      '{cast}试了两种开场姿势，最后留下调整动作时最从容的那一版。'
    ],
    group: [
      '{cast}沿着舞台入口走了一遍，重新商量第一拍由谁带队。',
      '{cast}把开场站位图铺在地板上，用各自的水瓶代替站位标记。',
      '{cast}在候场通道试了一次交接，发现拉开半步就能避开镜头盲区。'
    ],
    closing: [
      '导播开始倒计时，镜头停在入口处。开场灯亮起时，整座舞台第一次被照亮。',
      '场务递上进场提示。候场通道的脚步声渐停，前奏随即响起。',
      '开场音乐走到前两拍，舞监给出手势。候场的一侧先亮了起来。'
    ]
  },
  x_show: {
    solo: [
      '{cast}把道具往侧边挪了半步，给想加进去的即兴动作留出位置。',
      '{cast}在镜头前试了两次同一段表演，一次面对正中，一次故意背对镜头。',
      '{cast}和导演重看试拍，挑出一个平时团秀里很少使用的角度。'
    ],
    group: [
      '{cast}交换了原先负责的段落，试着把两种节奏接成一次过门。',
      '{cast}拿排练室的椅子代替舞台道具，一边排走位一边试新点子。',
      '{cast}在最后一次合练中留下了一段空拍，准备上台后用眼神完成衔接。'
    ],
    closing: [
      '导播留下几秒空镜。正式版究竟选了哪个走位，要等第一段音乐响起。',
      '道具已经摆稳，场务退到幕侧，镜头还停在亮起来的标记上。',
      '第一次完整试拍结束。正式开演前，舞台只留下一个轮廓。'
    ]
  },
  pk_show: {
    solo: [
      '{cast}在候场线旁把开头的拍点重新数了一遍，随后摘下耳机。',
      '{cast}在上场口试过一次起势，给之后的停顿保留了一整拍。',
      '{cast}最后一次对着空台确认站位，把注意力放回自己的开场。'
    ],
    group: [
      '{cast}在两条候场线之间做了最后一次确认，由最靠近入口的人给进场手势。',
      '{cast}擅长的段落不同，排练时逐一约好交接点，再各自回到起始站位。',
      '{cast}把最后一遍合练拍下来，围着监视器确认开场节奏是否一致。'
    ],
    closing: [
      '现场屏幕切到本组出场。舞监示意准备，通道里只剩下前奏。',
      '对阵组的提示亮起。舞台正中的灯还没开，身后的侧光先暗了下去。',
      '候场提示音响了两下，镜头沿着舞台标记推进，这一组正式开始。'
    ]
  }
}

const rehearsalFootage = {
  vocal: ['排练回放里，镜头停在一段反复重来的换气处。', '收起乐谱前，参演者把最后一段声音又试了一遍。'],
  dance: ['排练回放里，地板上的站位线被重新贴了一次。', '参演者分别确定每一个落点，再合上音乐走了一次。'],
  charm: ['回放停在镜头转向的一刻，参演者跟着画面重走了一遍。', '参演者在近景和远景之间换了角度，等镜头对准再重新开始。'],
  routine: ['排练回放只留下几段无声的走位和一声重新开始的口令。', '正式开演前，参演者按当天的流程走了最后一遍。']
}

function choose(items, key) {
  return items[createHash('sha256').update(key).digest().readUInt32BE() % items.length]
}

function featuredNames(members) {
  const names = members.map(member => member.playerName?.trim()).filter(Boolean)
  const shown = new Intl.ListFormat('zh-CN').format(names.slice(0, 3))
  return names.length > 3 ? `${shown}等人` : shown || '参演选手'
}

function makeFeatureFilm(kind, stage, records, roundId) {
  const pool = footage[kind]
  if (!pool) return null
  const seed = JSON.stringify([roundId, kind, stage.id, stage.members.map(member => member.playerId)])
  const cast = featuredNames(stage.members)
  const scenes = [{
    label: kind === 'x_show' ? '创意试拍' : '登台准备',
    text: choose(stage.members.length > 1 ? pool.group : pool.solo, seed + ':open').replace('{cast}', () => cast)
  }]

  const participantIds = new Set(stage.members.map(member => member.playerId))
  const applied = records.filter(record => participantIds.has(record.playerId || record.userId) && !pendingAttributeChoice(record))
  if (applied.length) {
    const signals = rehearsalSignals(applied, stage.members.length)
    const theme = ['vocal', 'dance', 'charm'].find(attribute => signals.has(attribute)) || 'routine'
    scenes.push({ label: '排练回放', text: choose(rehearsalFootage[theme], seed + ':rehearse') })
  }
  scenes.push({ label: '候场', text: choose(pool.closing, seed + ':close') })
  return { heading: `${filmLabels[kind]}小片 · ${stage.name}`, scenes }
}

function teamFilms(show, records, roundId) {
  const stages = show.stages.filter(stage => !Object.hasOwn(stage, 'film'))
  if (!stages.length) return new Map()
  const { films } = buildRehearsalFilms({
    roundId,
    teams: stages.map((stage, index) => ({ id: stage.id, name: stage.teamName, index })),
    members: stages.flatMap(stage => stage.members.map(member => ({ playerId: member.playerId, teamId: stage.id }))),
    teamSongs: stages.map(stage => ({ teamId: stage.id, songId: stage.songId })),
    songs: stages.map(stage => ({ id: stage.songId, name: stage.songName })),
    records,
    users: stages.flatMap(stage => stage.members.map(member => ({ id: member.playerId, name: member.playerName })))
  })
  return new Map(films.map(film => [film.teamId, { heading: `团秀小片 · ${film.teamName}`, scenes: film.scenes }]))
}

async function loadShowFilmContext(round) {
  return TrainingRecord.find({ roundId: { $in: roundIds(round) } })
}

function addShowFilms(result, shows, { roundId, records }) {
  const options = new Map(shows.map(show => [show.kind, show]))
  function enrich(show) {
    if (options.get(show.kind)?.filmEnabled === false) return show
    const fromTeamPool = show.kind === 'team_show' ? teamFilms(show, records, roundId) : new Map()
    return {
      ...show,
      stages: show.stages.map(stage => Object.hasOwn(stage, 'film')
        ? stage
        : { ...stage, film: fromTeamPool.get(stage.id) ?? makeFeatureFilm(show.kind, stage, records, roundId) })
    }
  }
  return result.shows ? { ...result, shows: result.shows.map(enrich) } : enrich(result)
}

module.exports = { addShowFilms, loadShowFilmContext }
