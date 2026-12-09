import type { ScheduledStage, ScoredStage, ShowResult, ShowStandingColumn } from '../types/showFormat'

export function pkStageName(stage: ScheduledStage) {
  if (stage.name && stage.name !== stage.teamName) return stage.name
  return stage.songName ? '《' + stage.songName + '》' : 'PK 舞台'
}

export function orderedPkStages(stages: ScoredStage[], columns: ShowStandingColumn[] = []) {
  const order = new Map(columns.filter(column => column.kind === 'pk_show').map((column, index) => [column.stageId, index]))
  return [...stages].sort((a, b) =>
    (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size) || a.id.localeCompare(b.id))
}

export function latestPkRevealStage(show: ShowResult) {
  let latestStart = 0
  let activeStageId: string | undefined
  for (const stage of show.stages) {
    const scores = show.scoreSource === 'choice' ? stage.members.map(member => member.visibility) : [stage.visibility]
    for (const score of scores) {
      for (const start of Object.values(score?.startsAt ?? {})) {
        if (start > latestStart) {
          latestStart = start
          activeStageId = stage.id
        }
      }
    }
  }
  return activeStageId
}
