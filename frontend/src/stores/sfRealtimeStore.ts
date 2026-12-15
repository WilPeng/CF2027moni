import { defineStore } from 'pinia'
import { ref } from 'vue'
import { io, type Socket } from 'socket.io-client'

function getApiRoot(): string {
  const base = ((import.meta as any).env?.VITE_API_BASE || '').replace(/\/$/, '') || ''
  // 相对路径（如 /api）时，socket 连当前站点根
  if (!/^https?:\/\//.test(base)) return ''
  return base.replace(/\/api$/, '')
}
function getGameId(): string {
  return sessionStorage.getItem('luck_sim_current_game') || 'shengfeng2027'
}
function getToken(): string | null {
  const gid = getGameId()
  return sessionStorage.getItem(`${gid}_token`)
}

// 定向实时：仅用于「阶段切换 / 选歌 / 组队 / 公演结果」等场景。
// 采用 websocket-only 传输（避免长轮询开销），限制重连次数，配合各页面的
// useSfRefresh 路径匹配 + 去抖，只有相关页面在相关写入时才刷新。
export const useSfRealtimeStore = defineStore('sfRealtime', () => {
  const tick = ref(0)
  const stageTick = ref(0)
  const seasonTick = ref(0)
  const performanceRestartTick = ref(0)
  const lastPath = ref('')
  const connected = ref(false)
  const notification = ref<import('../services/notifications').GameNotice | null>(null)

  let socket: Socket | null = null
  let connectionToken: string | null = null

  function refreshRestartedPerformance() {
    performanceRestartTick.value++
  }

  function connect() {
    const token = getToken()
    if (socket && token === connectionToken) return
    disconnect()
    if (!token || token.startsWith('mock-token-')) return
    connectionToken = token
    socket = io(`${getApiRoot()}/game-realtime`, {
      auth: { token, gameId: getGameId() },
      transports: ['websocket'],
      reconnectionAttempts: 5,
      reconnectionDelayMax: 8000,
      timeout: 8000
    })
    socket.on('connect', () => { connected.value = true })
    socket.on('disconnect', () => { connected.value = false })
    socket.on('sf:notification', (notice: import('../services/notifications').GameNotice) => {
      if (notice?.gameId === getGameId()) notification.value = notice
    })
    socket.on('sf:update', (data: any) => {
      if (!data || (data.gameId && data.gameId !== getGameId())) return
      const p = data.path || ''
      lastPath.value = p
      tick.value++
      // 仅阶段/轮次相关写操作触发整页重挂载
      if (/\/season(\/|$|\?)/.test(p) && !p.includes('/season/initial-attributes')) {
        stageTick.value++
        seasonTick.value++
      }
      if (/\/performance\/restart(?:$|\?)/.test(p)) refreshRestartedPerformance()
    })
  }

  function disconnect() {
    if (socket) { socket.disconnect(); socket = null }
    connectionToken = null
    connected.value = false
    notification.value = null
  }

  return { tick, stageTick, seasonTick, performanceRestartTick, lastPath, connected, notification, connect, disconnect, refreshRestartedPerformance }
})
