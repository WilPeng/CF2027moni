import { doRequest } from './api'
import type { TeamChatMessage } from './teamChat'

export interface ChatUnread {
  count: number
  latestId: string | null
  latestAt: string | null
}

interface PublicChatPage {
  messages: TeamChatMessage[]
  before: string | null
  disabled: boolean
}

export function getPublicChatPage(before?: string, keyword?: string) {
  const query = new URLSearchParams({ cursor: before ?? '' })
  if (keyword) query.set('keyword', keyword)
  return doRequest<PublicChatPage>(`/chat/messages?${query}`)
}

export function getChatUnread(round?: number) {
  return doRequest<ChatUnread>(round ? `/teams/chat/unread?roundId=round-${round}` : '/chat/messages/unread')
}

export function markChatRead(messageId: string, team?: { round: number; id: string }) {
  return doRequest<boolean>(team ? `/teams/chat/read?roundId=round-${team.round}` : '/chat/messages/read', {
    method: 'PUT', body: JSON.stringify({ messageId, teamId: team?.id })
  })
}
