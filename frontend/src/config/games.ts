export interface GameConfig {
  id: string
  name: string
  description: string
  icon: string
  loginCodePrefix: string
}

export const GAMES: GameConfig[] = [
  { id: 'shengfeng2027', name: '乘风2027', description: '乘风2027运气赛模拟', icon: '🎤', loginCodePrefix: 'CF2027' },
]

export function getGameById(id: string): GameConfig | undefined {
  return GAMES.find((g) => g.id === id)
}

export const DEFAULT_GAME_ID = 'shengfeng2027'
