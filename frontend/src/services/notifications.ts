import { doRequest } from './api'

export const reminderCategories = [
  { key: 'stage', label: '赛程切换' },
  { key: 'admin', label: '管理员提醒' },
  { key: 'chat', label: '公共聊天室' },
  { key: 'teamChat', label: '队内聊天室' }
] as const

export type ReminderCategory = (typeof reminderCategories)[number]['key']
export type ReminderPreferences = Record<ReminderCategory | 'sound', boolean>
export interface GameNotice {
  id: string
  gameId: string
  category: ReminderCategory
  title: string
  body: string
  path: string
  createdAt: string
}

export const defaultPreferences: ReminderPreferences = {
  stage: true, admin: true, chat: false, teamChat: false, sound: true,
}

export const getNotices = () => doRequest<GameNotice[]>('/notifications')
export const getPushConfig = () => doRequest<{ publicKey: string }>('/notifications/config')

export function updateDevice(subscription: PushSubscription, preferences: ReminderPreferences) {
  return doRequest<boolean>('/notifications/device', {
    method: 'PUT', body: JSON.stringify({ subscription: subscription.toJSON(), preferences }),
  })
}

export function disableDevice(endpoint: string) {
  return doRequest<boolean>('/notifications/device', { method: 'DELETE', body: JSON.stringify({ endpoint }) })
}

export function testDevice(endpoint: string, background: boolean) {
  return doRequest<boolean>('/notifications/test', { method: 'POST', body: JSON.stringify({ endpoint, background }) })
}

export function publishReminder(draft: { title: string; body: string; destination: 'home' | 'chat' }) {
  return doRequest<GameNotice>('/notifications', { method: 'POST', body: JSON.stringify(draft) })
}

export function decodeApplicationKey(key: string) {
  return Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), character => character.charCodeAt(0))
}
