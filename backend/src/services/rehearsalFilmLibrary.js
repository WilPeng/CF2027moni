const copy = require('./rehearsalFilmCopy')

const categoryLabels = {
  longDayDispute: '高压排练',
  oneStruggling: '单人卡关',
  heatedDispute: '排练争执',
  backstageDrama: '后台风波',
  ensemble: '群像剧情',
  sliceOfLife: '团综花絮',
  teamDown: '团队分歧',
  teamStalled: '集体瓶颈',
  teamRise: '集体进展',
  swing: '训练起伏',
  progress: '训练突破',
  setback: '排练磨合',
  choice: '自主特训',
  event: '临场插曲',
  vocal: '声乐',
  dance: '舞蹈',
  charm: '镜头表现',
  routine: '排练日常',
  opening: '开场',
  closing: '候场收尾',
  ready: '候场片段'
}
const categories = Object.entries(categoryLabels).map(([value, label]) => ({ value, label }))
const roleLabels = { member: '队员甲', mate: '队员乙', third: '队员丙', fourth: '队员丁', team: '全员姓名' }
const scopeLabels = {
  0: '无指定队员', 1: '单人', 2: '双人', 3: '三人', 4: '四人', team: '全团'
}

// Interleave story families so a page contains different plots when variants are available.
const themes = new Map()
for (const { value: category, label: categoryLabel } of categories) {
  for (const shot of copy[category]) {
    if (!themes.has(shot.themeId)) themes.set(shot.themeId, [])
    const theme = shot.roles.length ? shot.theme : categoryLabel
    themes.get(shot.themeId).push({
      id: shot.id,
      category,
      categoryLabel,
      scope: String(shot.scope),
      castLabel: scopeLabels[shot.scope],
      theme,
      text: shot.text.replace(/\{(member|mate|third|fourth|team)\}/g, (_, role) => `【${roleLabels[role]}】`),
      conditions: shot.appliesWhen.map(({ description }) => description)
    })
  }
}
const families = [...themes.values()]
const library = []
const variantCount = Math.max(...families.map(family => family.length))
for (let variant = 0; variant < variantCount; variant++) {
  for (const family of families) {
    if (family[variant]) library.push(family[variant])
  }
}

function listRehearsalFilmLibrary(query) {
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim().slice(0, 80).toLowerCase() : ''
  const category = typeof query.category === 'string' && Object.hasOwn(categoryLabels, query.category) ? query.category : ''
  const scope = typeof query.scope === 'string' && Object.hasOwn(scopeLabels, query.scope) ? query.scope : ''
  const matches = library.filter(shot =>
    (!category || category === shot.category) &&
    (!scope || scope === shot.scope) &&
    (!keyword || `${shot.theme} ${shot.text}`.toLowerCase().includes(keyword))
  )
  const pageSize = 10
  const requested = Number(query.page)
  const page = Math.min(Number.isSafeInteger(requested) && requested > 0 ? requested : 1,
    Math.max(1, Math.ceil(matches.length / pageSize)))
  return {
    categories, total: matches.length, libraryTotal: library.length, page, pageSize,
    items: matches.slice((page - 1) * pageSize, page * pageSize)
  }
}

module.exports = { listRehearsalFilmLibrary }
