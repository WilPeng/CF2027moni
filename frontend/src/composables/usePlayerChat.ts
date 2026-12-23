import { computed, inject, onMounted, onScopeDispose, provide, ref, watch, type InjectionKey } from 'vue'
import { useRoute } from 'vue-router'
import { getChatUnread, type ChatUnread } from '../services/playerChat'
import { useAuthStore } from '../stores/authStore'
import { useSeasonStore } from '../stores/seasonStore'
import { useSfRealtimeStore } from '../stores/sfRealtimeStore'
import { useSfRefresh } from './useSfRefresh'

export type ChatTab = 'public' | 'team'
type Target = { tab: ChatTab; round: number }
const publicKey = 'public'
const teamKey = (round: number) => `team:${round}`
const targetKey = ({ tab, round }: Target) => tab === 'team' ? teamKey(round) : publicKey
const chatContext: InjectionKey<ReturnType<typeof providePlayerChat>> = Symbol('player chat')

export function chatRound(value: unknown) {
  const number = Number(value)
  return typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(number) && number > 0 ? number : 0
}

export function providePlayerChat() {
  const auth = useAuthStore()
  const season = useSeasonStore()
  const realtime = useSfRealtimeStore()
  const route = useRoute()
  const identity = computed(() => auth.isPlayer && auth.currentUser ? `${auth.currentGameId}:${auth.currentUser.id}` : '')
  const currentRound = computed(() => season.season ? season.currentRoundNumber : 0)
  const roundFromRoute = computed(() => route.name === 'PlayerChat' ? chatRound(route.query.round) : 0)
  const popup = ref<(Target & { automatic: boolean }) | null>(null)
  const unread = ref<Record<string, ChatUnread>>({})
  const drafts = ref<Record<string, string>>({})
  const snoozedUntil = ref(0)
  const alerted = new Map<string, string>()
  const rounds = new Set<number>()
  let generation = 0
  let pending = false
  let running = false
  let disposed = false

  const publicCount = computed(() => unread.value[publicKey]?.count ?? 0)
  const teamCount = computed(() => Object.entries(unread.value).reduce((total, [key, state]) =>
    total + (key !== publicKey ? state.count : 0), 0))
  const total = computed(() => publicCount.value + teamCount.value)
  const teamRoundOptions = computed(() => [...new Set([
    ...Array.from({ length: currentRound.value }, (_, index) => index + 1),
    ...Object.keys(unread.value).filter(key => key.startsWith('team:')).map(key => Number(key.slice(5)))
  ])].sort((a, b) => b - a))

  function unreadTarget(onlyNew = false, displayedKey?: string): Target | undefined {
    const candidates = Object.entries(unread.value).filter(([key, state]) =>
      key !== displayedKey && state.count > 0 && state.latestId && (!onlyNew || alerted.get(key) !== state.latestId))
    candidates.sort(([keyA, a], [keyB, b]) => Number(keyA === publicKey) - Number(keyB === publicKey) ||
      (b.latestAt ?? '').localeCompare(a.latestAt ?? ''))
    const key = candidates[0]?.[0]
    if (!key) return
    return key === publicKey ? { tab: 'public', round: currentRound.value } : { tab: 'team', round: Number(key.slice(5)) }
  }

  function open(target = unreadTarget() ?? { tab: 'public', round: currentRound.value }, automatic = false) {
    popup.value = { ...target, automatic }
    // A single popup covers messages that arrived together. The other room keeps its badge.
    for (const [key, state] of Object.entries(unread.value)) {
      if (state.latestId) alerted.set(key, state.latestId)
    }
  }

  function close() { popup.value = null }

  function snooze() {
    snoozedUntil.value = Date.now() + 10 * 60_000
    sessionStorage.setItem(`shengfeng:chat-snooze:${identity.value}`, String(snoozedUntil.value))
    close()
  }

  function maybeOpen() {
    if (popup.value || document.hidden || !document.hasFocus() || Date.now() < snoozedUntil.value) return
    const displayedKey = route.name === 'PlayerChat'
      ? targetKey({ tab: route.query.tab === 'team' ? 'team' : 'public', round: roundFromRoute.value || currentRound.value })
      : undefined
    const target = unreadTarget(true, displayedKey)
    if (target) open(target, true)
  }

  async function refresh() {
    if (disposed || !identity.value) return
    if (running) { pending = true; return }
    running = true
    const requested = generation
    const targets = [...new Set([currentRound.value, roundFromRoute.value, ...rounds])].filter(Boolean)
    const keys = [publicKey, ...targets.map(teamKey)]
    try {
      const results = await Promise.allSettled([getChatUnread(), ...targets.map(round => getChatUnread(round))])
      if (disposed || requested !== generation) return
      const next = { ...unread.value }
      results.forEach((result, index) => {
        const key = keys[index]!
        if (result.status === 'fulfilled') next[key] = result.value
        else if (result.reason?.status === 404 || result.reason?.status === 403) delete next[key]
      })
      unread.value = next
      if (popup.value) {
        for (const [key, state] of Object.entries(next)) if (state.latestId) alerted.set(key, state.latestId)
      }
      maybeOpen()
    } finally {
      running = false
      if (pending) { pending = false; void refresh() }
    }
  }

  function countFor(target: Target) { return unread.value[targetKey(target)]?.count ?? 0 }
  function draftFor(target: Target, teamId: () => string) {
    const key = () => `${targetKey(target)}:${teamId()}`
    return computed({ get: () => drafts.value[key()] ?? '', set: value => { drafts.value[key()] = value } })
  }

  watch(identity, value => {
    generation++
    close()
    alerted.clear()
    rounds.clear()
    unread.value = {}
    drafts.value = {}
    snoozedUntil.value = value ? Number(sessionStorage.getItem(`shengfeng:chat-snooze:${value}`)) || 0 : 0
    void refresh()
  }, { immediate: true, flush: 'sync' })

  watch([currentRound, roundFromRoute], ([active, requested]) => {
    if (active) rounds.add(active)
    if (requested) rounds.add(requested)
    void refresh()
  }, { immediate: true })
  watch(() => popup.value?.round, round => {
    if (!round || round === currentRound.value || rounds.has(round)) return
    rounds.add(round)
    void refresh()
  })
  watch(() => realtime.connected, connected => { if (connected) void refresh() })
  watch(() => realtime.notification, notice => {
    if (!notice || (notice.category !== 'chat' && notice.category !== 'teamChat')) return
    if (notice.category === 'teamChat') {
      const link = new URL(notice.path, window.location.origin)
      const round = chatRound(link.searchParams.get('round') ?? link.pathname.match(/\/round\/(\d+)\//)?.[1])
      if (round) rounds.add(round)
    }
    void refresh()
  })
  useSfRefresh(refresh, /\/(?:chat\/(?:messages|config)|teams\/|season\/)/)

  const baseTitle = '乘风2027'
  watch([total, () => route.fullPath], ([count]) => {
    document.title = count ? `(${count > 99 ? '99+' : count}) ${baseTitle}` : baseTitle
  }, { flush: 'post' })

  let timer: number | undefined
  function refreshVisible() { if (!document.hidden) void refresh() }
  onMounted(() => {
    timer = window.setInterval(refreshVisible, 12_000)
    window.addEventListener('focus', refreshVisible)
    document.addEventListener('visibilitychange', refreshVisible)
  })
  onScopeDispose(() => {
    disposed = true
    window.clearInterval(timer)
    window.removeEventListener('focus', refreshVisible)
    document.removeEventListener('visibilitychange', refreshVisible)
    if (document.title.endsWith(`) ${baseTitle}`)) document.title = baseTitle
  })

  const chat = { identity, currentRound, publicCount, teamCount, teamRoundOptions, total, popup,
    countFor, draftFor, refresh, open, close, snooze }
  provide(chatContext, chat)
  return chat
}

export function usePlayerChat() {
  const chat = inject(chatContext)
  if (!chat) throw new Error('Player chat requires PlayerLayout')
  return chat
}
