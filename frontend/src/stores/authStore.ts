import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { User } from '../types/user'
import { getCurrentUser, login, loginRememberedAccount, revokeRememberedAccount, switchPlayer as apiSwitchPlayer, logout as apiLogout } from '../services/api'
import { DEFAULT_GAME_ID } from '../config/games'

export type RememberedPlayer = Pick<User, 'id' | 'name' | 'avatar'>
export type RememberedAccount = RememberedPlayer & { role?: User['role']; rememberToken?: string }

export const useAuthStore = defineStore('auth', () => {
  const currentUser = ref<User | null>(null)
  const currentGameId = ref<string>(
    sessionStorage.getItem('luck_sim_current_game') || DEFAULT_GAME_ID
  )
  const isLoggedIn = computed(() => !!currentUser.value)
  const isAdmin = computed(() => currentUser.value?.role === 'admin')
  const isPlayer = computed(() => ['player', 'captain'].includes(currentUser.value?.role || ''))
  const isCaptain = computed(() => currentUser.value?.role === 'captain')

  function setCurrentGameId(gameId: string) {
    if (gameId !== currentGameId.value) currentUser.value = null
    currentGameId.value = gameId
    sessionStorage.setItem('luck_sim_current_game', gameId)
  }

  function gameKey(base: string): string {
    return `${currentGameId.value}_${base}`
  }

  // ---- 主题切换（深色/浅色模式） ----
  const THEME_KEY = 'luck_sim_theme'
  const theme = ref<'dark' | 'light'>(
    (localStorage.getItem(THEME_KEY) as 'dark' | 'light') || 'light'
  )

  function applyTheme(t: 'dark' | 'light') {
    theme.value = t
    localStorage.setItem(THEME_KEY, t)
    document.querySelectorAll('.admin-layout, .player-layout').forEach(el => {
      el.setAttribute('data-theme', t)
    })
    // TDesign 暗色主题通过 :root.dark 或 :root[theme-mode='dark'] 控制
    if (t === 'dark') {
      document.documentElement.classList.add('dark')
      document.documentElement.setAttribute('theme-mode', 'dark')
    } else {
      document.documentElement.classList.remove('dark')
      document.documentElement.removeAttribute('theme-mode')
    }
  }

  function toggleTheme() {
    applyTheme(theme.value === 'dark' ? 'light' : 'dark')
  }

  function initTheme() {
    applyTheme(theme.value)
  }

  async function activateSession(token: string, user: User) {
    if (!token || !user?.id) throw new Error('服务器未返回有效的登录会话')
    const key = gameKey('token')
    const currentToken = sessionStorage.getItem(key)
    if (currentToken && currentToken !== token) await apiLogout()
    sessionStorage.setItem(key, token)
    sessionStorage.removeItem(gameKey('user'))
    localStorage.removeItem(key)
    currentUser.value = user
  }

  async function loginUser(code: string, expectedAccountId?: string, remember = true) {
    const { token, user, account, rememberToken } = await login(code, expectedAccountId, remember)
    if (expectedAccountId && account.id !== expectedAccountId) throw new Error('登录码与所选账户不匹配')
    await activateSession(token, user)

    const accounts = getRememberedAccounts()
    const existing = accounts.find(saved => saved.id === account.id)
    if (!remember && !existing) return { token, user }

    const nextToken = remember ? rememberToken || existing?.rememberToken : undefined
    const remaining = accounts.filter(saved => saved.id !== account.id)
    if (remember) remaining.unshift(accountProfile(account, nextToken))
    if (writeRememberedAccounts(remaining) && existing?.rememberToken && existing.rememberToken !== nextToken) {
      await revokeRememberedAccount(existing.rememberToken).catch(() => {})
    }
    return { token, user }
  }

  async function loginSavedAccount(account: RememberedAccount) {
    if (!account.rememberToken) return false
    const result = await loginRememberedAccount(account.id, account.rememberToken)
    if (!result) {
      writeRememberedAccounts(getRememberedAccounts().map(saved =>
        saved.id === account.id && saved.rememberToken === account.rememberToken ? accountProfile(saved) : saved
      ))
      return false
    }

    if (result.account.id !== account.id) throw new Error('快捷登录与所选账户不匹配')
    await activateSession(result.token, result.user)
    // Keep changes made in another tab while the request was in flight.
    const latest = getRememberedAccounts()
    const current = latest.find(saved => saved.id === account.id && saved.rememberToken === account.rememberToken)
    if (current) {
      writeRememberedAccounts([
        accountProfile(result.account, current.rememberToken),
        ...latest.filter(saved => saved.id !== account.id)
      ])
    }
    return true
  }

  async function forgetAccount(account: RememberedAccount) {
    if (account.rememberToken) await revokeRememberedAccount(account.rememberToken)
    const remaining = getRememberedAccounts().filter(saved =>
      saved.id !== account.id || saved.rememberToken !== account.rememberToken
    )
    if (!writeRememberedAccounts(remaining)) throw new Error('无法更新此浏览器的登录记录')
  }

  async function logout(): Promise<void> {
    await apiLogout()
    clearAuth()
  }

  async function restoreSession(): Promise<void> {
    const key = gameKey('token')
    localStorage.removeItem(key)
    sessionStorage.removeItem(gameKey('user'))
    const token = sessionStorage.getItem(key)
    if (!token) return
    try {
      const user = await getCurrentUser()
      if (user?.id && sessionStorage.getItem(key) === token && key === gameKey('token')) setUser(user)
    } catch {
      // A network interruption may be retried using the same session.
    }
  }

  function clearAuth(): void {
    currentUser.value = null
    sessionStorage.removeItem(gameKey('token'))
    sessionStorage.removeItem(gameKey('user'))
    localStorage.removeItem(gameKey('token'))
  }

  function setUser(user: User): void {
    currentUser.value = user
  }

  function accountProfile({ id, name, avatar, role }: RememberedAccount, rememberToken?: string): RememberedAccount {
    return { id, name, avatar, role, rememberToken }
  }

  function writeRememberedAccounts(accounts: RememberedAccount[]): boolean {
    try {
      localStorage.setItem(gameKey('logged_players'), JSON.stringify(accounts))
      return true
    } catch {
      return false
    }
  }

  function getRememberedAccounts(): RememberedAccount[] {
    const key = gameKey('logged_players')
    try {
      const stored = localStorage.getItem(key)
      if (!stored) return []
      const parsed = JSON.parse(stored)
      if (!Array.isArray(parsed)) return []
      const accounts = parsed.filter(account => typeof account?.id === 'string' && typeof account.name === 'string')
        .map(account => accountProfile(account, typeof account.rememberToken === 'string' ? account.rememberToken : undefined))
      if (JSON.stringify(accounts) !== stored) writeRememberedAccounts(accounts)
      return accounts
    } catch {
      return []
    }
  }

  async function switchPlayer(playerId: string): Promise<void> {
    const key = gameKey('token')
    const previous = sessionStorage.getItem(key)
    const { token, user } = await apiSwitchPlayer(playerId)
    if (!token || user?.id !== playerId) throw new Error('服务器未返回有效的参赛身份')
    if (key !== gameKey('token') || previous !== sessionStorage.getItem(key)) {
      throw new Error('登录状态已变化，请重试')
    }
    sessionStorage.setItem(key, token)
    currentUser.value = user
  }

  function updateUser(user: User): void {
    if (currentUser.value && currentUser.value.id === user.id) {
      currentUser.value = user
    }
  }

  function getDefaultRedirectPath(): string {
    const prefix = `/games/${currentGameId.value}`
    if (isAdmin.value) return `${prefix}/admin/dashboard`
    if (isPlayer.value) return `${prefix}/player/home`
    return `${prefix}/login`
  }

  getRememberedAccounts()

  return {
    currentUser, currentGameId, isLoggedIn, isAdmin, isPlayer, isCaptain,
    setCurrentGameId, gameKey,
    login: loginUser, loginUser, logout, restoreSession, clearAuth, setUser,
    updateUser, getDefaultRedirectPath, switchPlayer, getRememberedAccounts, loginSavedAccount, forgetAccount,
    theme, toggleTheme, initTheme
  }
})
