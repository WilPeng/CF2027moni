import { computed, ref, watch } from 'vue'
import type { DangerQueueEntry } from '../types/elimination'

export type DangerListSort = 'original' | 'team' | 'name'

const collator = new Intl.Collator('zh-CN', { numeric: true })
const teamLabel = (entry: DangerQueueEntry) => entry.teamName || entry.teamId || '未组队'

export function useDangerList<T extends DangerQueueEntry>(entries: () => readonly T[], defaultSort: DangerListSort = 'original') {
  const team = ref<string | null>('')
  const sort = ref<DangerListSort>(defaultSort)
  const teams = computed(() => {
    const options = new Map(entries().map(entry => [entry.teamId, teamLabel(entry)]))
    return [...options].sort((a, b) => collator.compare(a[1], b[1]))
  })
  watch(teams, options => {
    if (team.value !== '' && !options.some(([id]) => id === team.value)) team.value = ''
  })

  const rows = computed(() => {
    const visible = entries().map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => team.value === '' || entry.teamId === team.value)
    if (sort.value === 'original') return visible
    return visible.sort((a, b) => {
      if (sort.value === 'team') {
        const byTeam = Number(a.entry.teamId === null) - Number(b.entry.teamId === null) ||
          collator.compare(teamLabel(a.entry), teamLabel(b.entry)) ||
          collator.compare(a.entry.teamId ?? '', b.entry.teamId ?? '')
        if (byTeam) return byTeam
      }
      return collator.compare(a.entry.playerName, b.entry.playerName) || a.index - b.index
    })
  })
  return { team, sort, teams, rows }
}
