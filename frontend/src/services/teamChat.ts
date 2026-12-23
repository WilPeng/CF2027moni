import { doRequest } from './api'

export interface TeamChatRoom {
  id: string
  name: string
}

export interface TeamChatMessage {
  id: string
  senderId: string
  senderName: string
  content: string
  createdAt: string
  senderAvatar?: string | null
  senderRole?: string
}

export interface TeamChatPage {
  room: TeamChatRoom | null
  messages: TeamChatMessage[]
  before: string | null
}

export function getTeamChatRooms(roundId: string) {
  return doRequest<TeamChatRoom[]>(`/teams/chat/rooms?${new URLSearchParams({ roundId })}`)
}

export function getTeamChatMessages(roundId: string, teamId?: string, before?: string) {
  const query = new URLSearchParams({ roundId })
  if (teamId) query.set('teamId', teamId)
  if (before) query.set('before', before)
  return doRequest<TeamChatPage>(`/teams/chat/messages?${query}`)
}

export function sendTeamChatMessage(roundId: string, teamId: string, content: string) {
  return doRequest<TeamChatMessage>(`/teams/chat/messages?${new URLSearchParams({ roundId })}`, {
    method: 'POST',
    body: JSON.stringify({ teamId, content })
  })
}
