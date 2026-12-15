export interface OperationLog {
  id: string
  userId: string
  userName: string
  role: string
  actionType: string
  targetType?: string
  targetId?: string
  detail: string
  createdAt: string
}

export interface AccessAuditEntry {
  id: string
  createdAt: string
  ip: string | null
  accountId: string | null
  accountName: string | null
  playerId: string | null
  playerName: string | null
  role: string | null
  category: string
  operation: string | null
  path: string
  method: string
  status: number
}

export type ActionType = 
  | 'login'
  | 'logout'
  | 'initial_luck'
  | 'apply_team'
  | 'invite_player'
  | 'accept_invite'
  | 'reject_invite'
  | 'lock_team'
  | 'select_song'
  | 'training_draw'
  | 'performance_calculate'
  | 'elimination_generate'
  | 'stage_change'
