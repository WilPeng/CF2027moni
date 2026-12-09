import type { PerformanceGenerationMode } from './performance'

export interface ShowStageFilmData {
  heading: string
  scenes: Array<{ label: string; text: string }>
}

export interface ShowStageGameState {
  mode: PerformanceGenerationMode
  open: boolean
  value: number | null
  score: number | null
}

export interface ShowStageGameAdapter {
  mode: PerformanceGenerationMode
  load: () => Promise<ShowStageGameState>
  save: (value: number, tier: string | null) => Promise<ShowStageGameState>
}
