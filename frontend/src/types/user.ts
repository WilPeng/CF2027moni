export interface User {
 id: string
 name: string
 loginCode: string
 role: 'player' | 'captain' | 'admin'
 status: 'active' | 'danger' | 'eliminated'
 // @deprecated 使用 team.memberIds 按轮次查找队伍，此字段已废弃
 teamId?: string
 hasLogin: boolean
 avatar?: string | null
 attributes: {
   vocal: number
   dance: number
   charm: number
 }
  trainingCount?: number
  // 临时标记：是否为本轮队长（前端计算，非持久化字段）
  isCurrentRoundCaptain?: boolean
}

export type UserRole = User['role']
export type UserStatus = User['status']

export type AccountPlayer = Pick<User, 'id' | 'name' | 'avatar' | 'status'>

export interface LoginAccount {
  id: string
  name: string
  loginCode: string
  playerIds: string[]
  standalone?: boolean
}
