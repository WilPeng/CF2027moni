// 类型定义
import type { AccountPlayer, LoginAccount, User } from '../types/user'
import type {
  InitialAttributeConfig, InitialAttributeSettings, InitialAttributeStatus, InitialAttributeResult
} from '../types/initialAttributes'
import type { Season, StageType, StageStatus, MatrixCell, MenuItem, ResetSeasonResult, SeasonProgressResponse, RoundUpdateParams, ConcurrentStatusResponse, ConcurrentActionType, ConcurrentReleaseStatusResponse } from '../types/season'
import type { Team, TeamInvite, TeamApplication } from '../types/team'
import { RECRUITMENT_MODES } from '../types/recruitment'
import type { RecruitmentAction, RecruitmentChat, RecruitmentState } from '../types/recruitment'
import type { Song, SongStats, SongAssignment, RoundSong, AddRoundSongRequest, UpdateScoringMethodRequest } from '../types/song'
import type { TrainingCard, TrainingRecord, TrainingConfig, TrainingStats, TrainingDrawResult, AutoCompleteResult, TrainingRecordListResponse, TrainingRecordQuery, TrainingEffect, TrainingPool, TrainingPoolDrawResult, TrainingCardDisplay } from '../types/training'
import type { SafeTeamMark, SafeTeamMarkRequest } from '../types/performance'
import type {
  TeamResult,
  PlayerResult,
  PerformanceConfig,
  PerformanceStats,
  PerformanceHistory,
  CalculatePerformanceResult,
  GenerateAudienceVoteRequest,
  GenerateAudienceVoteResponse,
  AudienceVoteRankingResponse,
  AudienceRevealAction,
  AudienceRevealState,
  AudienceSeatsResponse,
  AudienceVoteDetailResponse,
  TeamAudienceMatrixResponse,
  PerformanceGenerationMode,
  RehearsalFilmResponse,
  RatingMechanism,
  RatingMechanismOverview,
  PlayerTeamRatingRules,
  TeamRatingRules
} from '../types/performance'

import type {
  RankingListResponse,
  EliminationStats,
  EliminationRecord,
  EliminationCandidate,
  ManualEliminateParams,
  ManualEliminateResult,
  RestoreResult,
  EliminationConfig,
  ConfirmDangerParams,
  DangerStatus,
  DangerQueueEntry,
  StartPkParams,
  ProposePkParams,
  EliminationPk,
  ResolvePkResult
} from '../types/elimination'
import type { AccessAuditEntry, OperationLog } from '../types/log'
import type { Round, RoundTeam, RoundTeamMember, TeamSong, PlayerPerformance, TeamPerformance, Elimination as RoundElimination, EliminationCandidate as RoundEliminationCandidate, TrainingRecord as RoundTrainingRecord } from '../types/round'

// mock 兼容层
import {
  initStorage,
  loginByCode,
  getCurrentUser as mockGetCurrentUser,
  logout as mockLogout,
  getSeason as mockGetSeason,
  updateCurrentStage,
  getUsers as mockGetUsers,
  updateUser as mockUpdateUser,
  getTeams as mockGetTeams,
  invitePlayer,
  acceptInvite,
  rejectInvite,
  lockTeam,
  getTeamApplications as mockGetTeamApplications,
  getTeamInvites as mockGetTeamInvites,
  getSongs as mockGetSongs,
  getTrainingCards as mockGetCards,
  batchCreateTrainingCards as mockBatchCreateTrainingCards,
  drawTrainingCard as mockDrawTrainingCard,
  getTrainingRecords as mockGetTrainingRecords,
  getPerformanceResults as mockGetPerfResults,
  getPlayerScores as mockGetPlayerScores,
  getLogs as mockGetLogs,
  addLog as mockAddLog,
  clearUserTrainingRecords as mockClearUserTrainingRecords,
  autoCompleteAll as mockAutoCompleteAll,
  autoCompleteUser as mockAutoCompleteUser,
} from './mockApi'
import { getMockRoundTeams } from '../mock/mockRoundTeams'
import { getMockTeamSongs } from '../mock/mockTeamSongs'
import {
  getTeams as dsGetTeams,
  saveTeams as dsSaveTeams,
  updateTeam as dsUpdateTeam,
  addTeamMember as dsAddTeamMember,
  removeTeamMember as dsRemoveTeamMember,
  getTeamSongs as dsGetTeamSongs,
  saveTeamSongs as dsSaveTeamSongs,
  assignSongToTeam as dsAssignSongToTeam,
  getRoundSongs as dsGetRoundSongs,
  saveRoundSongs as dsSaveRoundSongs,
  batchAddRoundSongs as dsBatchAddRoundSongs,
  clearAllRoundData as dsClearAllRoundData,
  getUsers as dsGetUsers
} from './dataService'

const STATIC_API_BASE: string = ((import.meta as any).env?.VITE_API_BASE || '').replace(/\/$/, '')

// 本地 Mock 仅用于「明确开启」的离线演示环境（VITE_ENABLE_MOCK=true）。
// 默认关闭，避免后端报错时静默返回假数据，造成页面与真实状态不一致。
const ENABLE_MOCK_FALLBACK = String((import.meta as any).env?.VITE_ENABLE_MOCK || '').toLowerCase() === 'true'
if (ENABLE_MOCK_FALLBACK) initStorage()

export const SESSION_EXPIRED_EVENT = 'shengfeng:session-expired'

function getApiBase(): string {
  const base = STATIC_API_BASE || '/api'
  const gameId = sessionStorage.getItem('luck_sim_current_game') || 'shengfeng2027'
  return `${base}/${gameId}`
}

function getToken(): string | null {
  const gameId = sessionStorage.getItem('luck_sim_current_game') || 'shengfeng2027'
  const key = `${gameId}_token`
  return sessionStorage.getItem(key)
}

interface ApiResponse<T> {
  code?: number
  data: T
  message?: string
  success?: boolean
}

function buildHeaders(token: string | null, formData = false): Record<string, string> {
  const headers: Record<string, string> = formData ? {} : { 'Content-Type': 'application/json' }
  if (token) headers['Authorization'] = `Bearer ${token}`
  return headers
}

export function doRequest(path: string, options: RequestInit, responseType: 'blob'): Promise<Blob | null>
export function doRequest<T>(path: string, options?: RequestInit): Promise<T>
export async function doRequest<T>(path: string, options: RequestInit = {}, responseType?: 'blob'): Promise<T | Blob | null> {
  const token = getToken()
  const url = `${getApiBase()}${path}`
  const res = await fetch(url, {
    ...options,
    headers: {
      ...buildHeaders(token, options.body instanceof FormData),
      ...(options.headers || {})
    }
  })
  if (res.status === 401 && token && token === getToken() && !token.startsWith('mock-token-')) {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT))
  }
  if (responseType === 'blob' && res.ok && res.headers.get('Content-Type')?.startsWith('image/')) return res.blob()
  const text = await res.text()
  let json: any = {}
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    throw new Error(`服务器返回了无效响应 (HTTP ${res.status})`)
  }
  if (!res.ok || (json && json.success === false)) {
    const errMsg = json?.error || json?.message || `HTTP ${res.status}`
    const err = new Error(errMsg)
    ;(err as any).status = res.status
    ;(err as any).code = json?.code
    throw err
  }
  if (responseType === 'blob') {
    if (json.data === null) return null
    // Support clients that reach the previous version of the photo endpoint.
    if (/^data:image\/(?:jpeg|png|webp);base64,/.test(json.data?.image ?? '')) {
      return (await fetch(json.data.image, { signal: options.signal })).blob()
    }
    throw new Error('服务器返回了无效图片')
  }
  return json.data !== undefined ? json.data : json
}

async function safeCall<T>(apiCall: () => Promise<T>, mockFallback: () => Promise<T>, name: string): Promise<T> {
  if (ENABLE_MOCK_FALLBACK && getToken()?.startsWith('mock-token-')) return mockFallback()
  try {
    return await apiCall()
  } catch (e: any) {
    // 默认不再静默降级到 Mock：真实接口失败时把错误交给页面处理，
    // 避免「页面显示的数据与服务器不一致」。需要离线演示时设置 VITE_ENABLE_MOCK=true。
    if (!ENABLE_MOCK_FALLBACK || e?.status || getToken()) throw e
    try {
      return await mockFallback()
    } catch (mockErr: any) {
      console.warn(`[API] ${name} 真实请求和 Mock 都失败:`, mockErr.message || mockErr)
      throw e
    }
  }
}

// ================== 通用 ==================

export interface RestartResult {
  newState: {
    currentRound: number
    currentStage: StageType
  }
}

// ================== 认证 ==================

interface LoginResult {
  token: string
  user: User
  account: Pick<User, 'id' | 'name' | 'avatar' | 'role'>
  rememberToken?: string
}

class LoginRequestError extends Error {
  readonly code?: string

  constructor(message: string, code?: string) {
    super(message)
    this.code = code
  }
}

async function authRequest(path: string, body: object, method = 'POST') {
  const res = await fetch(`${getApiBase()}/auth${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  const json = await res.json()
  if (!res.ok || json.success === false) {
    throw new LoginRequestError(json.error || `请求失败 (HTTP ${res.status})`, json.code)
  }
  return json
}

async function requestLogin(path: string, body: object): Promise<LoginResult> {
  const { token, data: user, account, rememberToken } = await authRequest(path, body)
  if (!token || !user?.id) throw new LoginRequestError('服务器未返回有效的登录会话')
  return { token, user, account: account || user, rememberToken }
}

export async function login(loginCode: string, expectedAccountId?: string, remember = false): Promise<LoginResult> {
  try {
    return await requestLogin('/login', { code: loginCode, expectedAccountId, remember })
  } catch (error) {
    if (error instanceof LoginRequestError) throw error
    const backendError = error instanceof SyntaxError ? '服务器返回了无效的登录响应' : '无法连接后端服务'
    if (!ENABLE_MOCK_FALLBACK) throw new Error(backendError)
    const user = await loginByCode(loginCode, expectedAccountId)
    if (!user) throw new Error(backendError)
    return { token: 'mock-token-' + user.id, user, account: user }
  }
}

export async function loginRememberedAccount(accountId: string, rememberToken: string): Promise<LoginResult | null> {
  try {
    return await requestLogin('/remembered-login', { accountId, rememberToken })
  } catch (error) {
    if (error instanceof LoginRequestError && error.code === 'REMEMBERED_LOGIN_INVALID') return null
    throw error
  }
}

export async function revokeRememberedAccount(rememberToken: string): Promise<void> {
  await authRequest('/remembered-login', { rememberToken }, 'DELETE')
}

export async function getCurrentUser(): Promise<User> {
  return safeCall(
    () => doRequest<User>('/auth/me'),
    async () => (await mockGetCurrentUser()) as User,
    'getCurrentUser'
  )
}

export function getAccountPlayers(): Promise<AccountPlayer[]> {
  return safeCall(
    () => doRequest<AccountPlayer[]>('/auth/players'),
    async () => {
      const user = await mockGetCurrentUser()
      return user ? [user] : []
    },
    'getAccountPlayers'
  )
}

export function switchPlayer(playerId: string): Promise<{ token: string; user: User }> {
  return doRequest('/auth/switch-player', { method: 'POST', body: JSON.stringify({ playerId }) })
}

export function getLoginAccounts(): Promise<LoginAccount[]> {
  return doRequest('/login-accounts')
}

export function saveLoginAccount(account: Omit<LoginAccount, 'id'> & { id?: string; transfer?: boolean }): Promise<LoginAccount> {
  const { id, ...body } = account
  return doRequest(id ? `/login-accounts/${encodeURIComponent(id)}` : '/login-accounts', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(body)
  })
}

export function setPlayerLoginAccount(playerId: string, accountId: string | null, expectedAccountId: string | null): Promise<void> {
  return doRequest(`/login-accounts/players/${encodeURIComponent(playerId)}/owner`, {
    method: 'PUT',
    body: JSON.stringify({ accountId, expectedAccountId })
  })
}

export function deleteLoginAccount(id: string): Promise<void> {
  return doRequest(`/login-accounts/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function logout(): Promise<void> {
  const token = getToken()
  try {
    if (token && !token.startsWith('mock-token-')) await doRequest<void>('/auth/logout', { method: 'POST' })
  } catch {
    // 网络失败也继续清理本地登录态
  }
  if (ENABLE_MOCK_FALLBACK && token?.startsWith('mock-token-')) await mockLogout()
}

// ================== 赛季 ==================

export async function getSeason(): Promise<Season> {
  return safeCall(
    () => doRequest<Season>('/season'),
    mockGetSeason,
    'getSeason'
  )
}

export function getInitialAttributeSettings(): Promise<InitialAttributeSettings> {
  return doRequest('/season/initial-attributes')
}

export function saveInitialAttributeSettings(config: InitialAttributeConfig): Promise<InitialAttributeSettings> {
  return doRequest('/season/initial-attributes', { method: 'PUT', body: JSON.stringify(config) })
}

export function assignInitialAttributes(playerIds: string[], version: string | null): Promise<{
  settings: InitialAttributeSettings
  assigned: number
}> {
  return doRequest('/season/initial-attributes/assign', {
    method: 'POST',
    body: JSON.stringify({ playerIds, version })
  })
}

export function getInitialAttributeStatus(): Promise<InitialAttributeStatus> {
  return doRequest('/season/initial-attributes')
}

export function claimInitialAttributes(version: string): Promise<InitialAttributeResult> {
  return doRequest('/season/initial-attributes/claim', { method: 'POST', body: JSON.stringify({ version }) })
}

export function rerollInitialAttribute(drawId: string, digit: number, used: number): Promise<InitialAttributeResult> {
  return doRequest('/season/initial-attributes/reroll', { method: 'POST', body: JSON.stringify({ drawId, digit, used }) })
}

export function reopenInitialAttributes(playerIds: string[]): Promise<InitialAttributeSettings> {
  return doRequest('/season/initial-attributes/reopen', {
    method: 'POST',
    body: JSON.stringify({ playerIds })
  })
}

export function closeInitialAttributes(): Promise<InitialAttributeSettings> {
  return doRequest('/season/initial-attributes/close', { method: 'POST' })
}

export async function getSeasonProgress(): Promise<SeasonProgressResponse> {
  return safeCall(
    () => doRequest<SeasonProgressResponse>('/season/progress'),
    async () => {
      const season = await mockGetSeason()
      return {
        currentRound: season.currentRound || 1,
        currentStage: season.currentStage || 'preparation',
        matrix: []
      }
    },
    'getSeasonProgress'
  )
}

export async function setStage(round: number, stage: StageType): Promise<{ currentRound: number; currentStage: StageType; matrix: any[] }> {
  return safeCall(
    () => doRequest('/season/set', {
      method: 'POST',
      body: JSON.stringify({ round, stage })
    }),
    async () => {
      const updated = await updateCurrentStage(stage)
      return {
        currentRound: updated.currentRound || round,
        currentStage: stage,
        matrix: []
      }
    },
    'setStage'
  )
}

export async function nextStage(): Promise<{ currentRound: number; currentStage: StageType; matrix: any[] }> {
  return safeCall(
    () => doRequest('/season/next', { method: 'POST' }),
    async () => {
      const data = await getSeason()
      return {
        currentRound: data.currentRound || 1,
        currentStage: data.currentStage || 'preparation',
        matrix: []
      }
    },
    'nextStage'
  )
}

export async function resetSeason(): Promise<ResetSeasonResult> {
  return safeCall(
    () => doRequest<ResetSeasonResult>('/season/reset', { method: 'POST' }),
    async () => {
      throw new Error('Mock not supported for resetSeason')
    },
    'resetSeason'
  )
}

export async function restartSeason(): Promise<RestartResult> {
  return safeCall(
    () => doRequest<RestartResult>('/season/restart', { method: 'POST' }),
    async () => {
      throw new Error('Mock not supported for restartSeason')
    },
    'restartSeason'
  )
}

export async function getSeasonMenu(): Promise<MenuItem[]> {
  return safeCall(
    async () => {
      const res = await doRequest<any>('/season/menu')
      if (Array.isArray(res)) return res
      // 后端返回 { menu: [...] } 结构，统一转为数组
      return (res?.menu || []).map((m: any) => ({
        ...m,
        name: m.name || m.stageName || m.stage
      }))
    },
    async () => [],
    'getSeasonMenu'
  )
}
export const getMenu = getSeasonMenu

export async function updateRound(params: RoundUpdateParams): Promise<void> {
  return safeCall(
    () => doRequest<void>('/season/round', {
      method: 'PUT',
      body: JSON.stringify(params)
    }),
    async () => {},
    'updateRound'
  )
}

export async function getRounds(): Promise<Round[]> {
  return safeCall(
    () => doRequest<Round[]>('/season/rounds'),
    async () => [],
    'getRounds'
  )
}

// 需求6：获取指定轮次的历史公演数据（组队/公演成绩/淘汰记录）
export async function getSeasonHistory(roundId: string): Promise<any> {
  return safeCall(
    () => doRequest(`/season/history?roundId=${roundId}`),
    async () => ({ roundId, teams: [], members: [], teamPerformances: [], playerPerformances: [], eliminations: [] }),
    'getSeasonHistory'
  )
}

export async function updateStage(stage: StageType): Promise<Season> {
  return safeCall(
    () => doRequest<Season>('/season/stage', {
      method: 'PUT',
      body: JSON.stringify({ stage })
    }),
    () => updateCurrentStage(stage),
    'updateStage'
  )
}

// ================== 并发阶段 ==================

// mock 模式下并发释放状态的 localStorage 持久化（真实后端由 Round 文档存储）
const CONCURRENT_RELEASE_KEY = 'luck_sim_concurrent_release'

function readLocalRelease(roundId: string): ConcurrentReleaseStatusResponse {
  return {
    roundId,
    roundIndex: parseInt(roundId.replace(/^round[-_]/, ''), 10) || 1,
    teamReleased: false,
    songReleased: false,
    trainingReleased: false,
    performanceReleased: false
  }
}

function loadAllLocalRelease(): Record<string, ConcurrentReleaseStatusResponse> {
  try {
    return JSON.parse(localStorage.getItem(CONCURRENT_RELEASE_KEY) || '{}')
  } catch {
    return {}
  }
}

function saveLocalRelease(roundId: string, patch: Partial<ConcurrentReleaseStatusResponse>): ConcurrentReleaseStatusResponse {
  const all = loadAllLocalRelease()
  const merged = { ...readLocalRelease(roundId), ...all[roundId], ...patch }
  all[roundId] = merged
  localStorage.setItem(CONCURRENT_RELEASE_KEY, JSON.stringify(all))
  return merged
}

export async function getConcurrentStatus(roundId: string): Promise<ConcurrentStatusResponse> {
  return safeCall(
    () => doRequest<ConcurrentStatusResponse>(`/concurrent/status?roundId=${roundId}`),
    async () => {
      const local = loadAllLocalRelease()[roundId]
      return {
        roundId,
        roundIndex: 1,
        drawsPerPlayer: 3,
        teamReleased: !!local?.teamReleased,
        songReleased: !!local?.songReleased,
        trainingReleased: !!local?.trainingReleased,
        performanceReleased: !!local?.performanceReleased,
        summary: {
          totalTeams: 0,
          teamCompleted: 0,
          songCompleted: 0,
          totalPlayers: 0,
          trainingCompleted: 0,
          performanceDrawn: 0,
          allCompleted: false
        }
      }
    },
    'getConcurrentStatus'
  )
}

export async function getConcurrentReleaseStatus(roundId: string): Promise<ConcurrentReleaseStatusResponse> {
  return safeCall(
    () => doRequest<ConcurrentReleaseStatusResponse>(`/concurrent/release-status?roundId=${roundId}`),
    async () => loadAllLocalRelease()[roundId] || readLocalRelease(roundId),
    'getConcurrentReleaseStatus'
  )
}

// 批量获取所有轮次的并发开放状态（一次请求替代逐轮轮询）
export async function getAllConcurrentReleaseStatus(rounds?: number[]): Promise<Record<string, ConcurrentReleaseStatusResponse>> {
  return safeCall(
    () => {
      const qs = rounds && rounds.length ? `?rounds=${rounds.join(',')}` : ''
      return doRequest<Record<string, ConcurrentReleaseStatusResponse>>(`/concurrent/release-status/batch${qs}`)
    },
    async () => loadAllLocalRelease(),
    'getAllConcurrentReleaseStatus'
  )
}

export async function setConcurrentRelease(
  roundId: string,
  action: ConcurrentActionType,
  released: boolean
): Promise<ConcurrentStatusResponse> {
  return safeCall(
    () => doRequest<ConcurrentStatusResponse>('/concurrent/release', {
      method: 'POST',
      body: JSON.stringify({ roundId, action, released })
    }),
    async () => {
      // mock 降级仅本地调试时可用：真实后端不可达则抛出错误，避免管理员误以为已写入服务器
      const status = await getConcurrentStatus(roundId)
      if (status.roundId) {
        // 尝试写 localStorage（仅 mock 演示）
        const patchKey = `${action}Released` as keyof ConcurrentReleaseStatusResponse
        saveLocalRelease(roundId, { [patchKey]: released } as Partial<ConcurrentReleaseStatusResponse>)
        return getConcurrentStatus(roundId)
      }
      throw new Error('后端不可用，无法开放并发行动')
    },
    'setConcurrentRelease'
  )
}

// ================== 用户 ==================

export interface UserQueryParams {
  keyword?: string
  role?: string
  status?: string
  teamId?: string
  page?: number
  pageSize?: number
}

export interface UserStats {
  total: number
  players: number
  captains: number
  admins: number
  active: number
  danger: number
  eliminated: number
  noTeam: number
}

export interface UserListResponse {
  list: User[]
  total: number
  page: number
  pageSize: number
}

export async function getUsers(params?: UserQueryParams): Promise<UserListResponse> {
  return safeCall(
    async () => {
      const query = new URLSearchParams()
      if (params?.keyword) query.append('keyword', params.keyword)
      if (params?.role) query.append('role', params.role)
      if (params?.status) query.append('status', params.status)
      if (params?.teamId) query.append('teamId', params.teamId)
      if (params?.page) query.append('page', String(params.page))
      if (params?.pageSize) query.append('pageSize', String(params.pageSize))
      const url = `/users${query.toString() ? '?' + query.toString() : ''}`
      return await doRequest<UserListResponse>(url)
    },
    async () => {
      const users = await mockGetUsers()
      const list = users.filter(u => {
        if (params?.keyword && !u.name.includes(params.keyword)) return false
        if (params?.role && u.role !== params.role) return false
        if (params?.status && u.status !== params.status) return false
        return true
      })
      return { list, total: list.length, page: 1, pageSize: list.length || 20 }
    },
    'getUsers'
  )
}

export async function getUserById(id: string): Promise<User> {
  return safeCall(
    () => doRequest<User>(`/users/${id}`),
    async () => {
      const users = dsGetUsers()
      const user = users.find(u => u.id === id)
      if (!user) throw new Error('用户不存在')
      return user
    },
    'getUserById'
  )
}

export async function createUser(userData: Partial<User>): Promise<User> {
  return safeCall(
    () => doRequest<User>('/users', {
      method: 'POST',
      body: JSON.stringify(userData)
    }),
    async () => { throw new Error('Mock not supported for createUser') },
    'createUser'
  )
}

export async function updateUser(userData: Partial<User>): Promise<User> {
  const { id, ...data } = userData
  return safeCall(
    () => doRequest<User>(`/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    }),
    async () => mockUpdateUser(userData as User),
    'updateUser'
  )
}

// 一键随机全部（非管理员）选手属性
export async function randomizePlayerAttributes(min: number, max: number, playerIds?: string[]): Promise<{ count: number }> {
  return doRequest<any>('/users/randomize-attributes', {
    method: 'POST',
    body: JSON.stringify({ min, max, playerIds })
  })
}

export async function deleteUser(id: string): Promise<void> {  return safeCall(
    () => doRequest<void>(`/users/${id}`, { method: 'DELETE' }),
    async () => { throw new Error('Mock not supported for deleteUser') },
    'deleteUser'
  )
}

export async function batchDeleteUsers(userIds: string[]): Promise<void> {
  return safeCall(
    () => doRequest<void>('/users/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ userIds })
    }),
    async () => { throw new Error('Mock not supported for batchDeleteUsers') },
    'batchDeleteUsers'
  )
}

export async function clearNonAdminUsers(): Promise<{ deletedCount: number }> {
  return safeCall(
    () => doRequest<{ deletedCount: number }>('/users/clear-non-admin', {
      method: 'DELETE'
    }),
    async () => { throw new Error('Mock not supported for clearNonAdminUsers') },
    'clearNonAdminUsers'
  )
}

export async function batchCreateUsers(users: Partial<User>[]): Promise<BatchCreateResult> {
  return safeCall(
    () => doRequest<BatchCreateResult>('/users/batch', {
      method: 'POST',
      body: JSON.stringify({ users })
    }),
    async () => { throw new Error('Mock not supported for batchCreateUsers') },
    'batchCreateUsers'
  )
}

export async function updateUserStatus(id: string, status: string): Promise<User> {
  return safeCall(
    () => doRequest<User>(`/users/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status })
    }),
    async () => { throw new Error('Mock not supported for updateUserStatus') },
    'updateUserStatus'
  )
}

export async function getUserStats(): Promise<UserStats> {
  return safeCall(
    () => doRequest<UserStats>('/users/stats'),
    async () => ({
      total: 0, players: 0, captains: 0, admins: 0,
      active: 0, danger: 0, eliminated: 0, noTeam: 0
    }),
    'getUserStats'
  )
}
export const getUserList = getUsers
export interface BatchCreateResult {
  created: User[]
  errors: { index: number; error: string }[]
  successCount: number
  errorCount: number
}

// ================== 头像 ==================

export async function uploadAvatar(userId: string, file: File): Promise<{ avatar: string; user: User }> {
  const token = getToken()
  const formData = new FormData()
  formData.append('avatar', file)
  const res = await fetch(`${getApiBase()}/users/${userId}/avatar`, {
    method: 'POST',
    headers: token ? { 'Authorization': `Bearer ${token}` } : {},
    body: formData
  })
  const text = await res.text()
  let json: any = {}
  try { json = text ? JSON.parse(text) : {} } catch { throw new Error('服务器返回了无效响应') }
  if (!res.ok) throw new Error(json.error || json.message || `HTTP ${res.status}`)
  return json.data || json
}

// 选手自己上传头像（专用接口 /api/player/avatar）
export async function uploadMyAvatar(file: File): Promise<{ avatar: string; userId: string }> {
  const token = getToken()
  const formData = new FormData()
  formData.append('avatar', file)
  const res = await fetch(`${getApiBase()}/player/avatar`, {
    method: 'POST',
    headers: token ? { 'Authorization': `Bearer ${token}` } : {},
    body: formData
  })
  const text = await res.text()
  let json: any = {}
  try { json = text ? JSON.parse(text) : {} } catch { throw new Error('服务器返回了无效响应') }
  if (!res.ok) throw new Error(json.error || json.message || `HTTP ${res.status}`)
  return json.data || json
}

export async function deleteAvatar(userId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/users/${userId}/avatar`, { method: 'DELETE' }),
    async () => { throw new Error('Mock not supported for deleteAvatar') },
    'deleteAvatar'
  )
}

// 选手自己删除头像（专用接口 /api/player/avatar）
export async function deleteMyAvatar(): Promise<void> {
  const token = getToken()
  const res = await fetch(`${getApiBase()}/player/avatar`, {
    method: 'DELETE',
    headers: token ? { 'Authorization': `Bearer ${token}` } : {},
  })
  if (!res.ok) {
    const json = await res.json().catch(() => ({}))
    throw new Error(json.error || json.message || `HTTP ${res.status}`)
  }
}

export function getAvatarUrl(avatar: string | null | undefined): string | undefined {
  if (!avatar) return undefined
  if (avatar.startsWith('http')) return avatar
  // avatar 已经是相对于后端的路径（如 /uploads/avatars/xxx.jpg）
  // 生产环境前端与后端不同域时，需要拼接后端地址
  if (STATIC_API_BASE) {
    const root = STATIC_API_BASE.replace(/\/api$/, '')
    return `${root}${avatar.startsWith('/') ? avatar : `/${avatar}`}`
  }
  return avatar
}

// ================== 队伍 ==================

export async function getRoundTeams(roundId: string): Promise<RoundTeam[]> {
  return safeCall(
    () => doRequest<RoundTeam[]>(`/teams?roundId=${roundId}`),
    async () => dsGetTeams(roundId),
    'getRoundTeams'
  )
}

export async function setupRoundTeams(params: { roundId: string; teamCount: number; teamSizes: number[]; teamNames?: string[]; groupingMode?: string }): Promise<RoundTeam[]> {
  return safeCall(
    () => doRequest<RoundTeam[]>('/teams/setup', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
    async () => {
      const teams: RoundTeam[] = []
      for (let i = 0; i < params.teamCount; i++) {
        teams.push({
          id: `${params.roundId}-team-${i + 1}`,
          roundId: params.roundId,
          name: params.teamNames?.[i] || `第${i + 1}队`,
          maxMembers: params.teamSizes[i] || 4,
          members: [],
          locked: false
        } as unknown as RoundTeam)
      }
      dsSaveTeams(params.roundId, teams)
      return teams
    },
    'setupRoundTeams'
  )
}

export interface FreeTeamSetupOption {
  captainId: string | null
  songId: string | null
}

export async function getFreeTeamSetupSongs(roundId: string) {
  return doRequest<{ songId: string; songName: string; teamId: string | null }[]>(
    `/teams/free/setup-options?roundId=${encodeURIComponent(roundId)}`
  )
}

export async function updateTeamConfig(params: { roundId: string; teamCount: number; teamSizes: number[]; teamNames?: string[]; groupingMode?: string; rebuild?: boolean; freeTeamOptions?: FreeTeamSetupOption[] }): Promise<RoundTeam[]> {
  return safeCall(
    () => doRequest<RoundTeam[]>('/teams/setup', {
      method: 'PUT',
      body: JSON.stringify(params)
    }),
    async () => {
      const teams = dsGetTeams(params.roundId)
      if (teams.length === 0 || params.rebuild) {
        const created: RoundTeam[] = []
        for (let i = 0; i < params.teamCount; i++) {
          created.push({
            id: `${params.roundId}-team-${i + 1}`,
            roundId: params.roundId,
            name: params.teamNames?.[i] || `第${i + 1}队`,
            maxMembers: params.teamSizes[i] || 4,
            members: [],
            locked: false
          } as unknown as RoundTeam)
        }
        dsSaveTeams(params.roundId, created)
        return created
      }
      return teams
    },
    'updateTeamConfig'
  )
}
export const updateTeamSetup = updateTeamConfig

export async function randomAssignTeams(roundId: string): Promise<RoundTeam[]> {
  return safeCall(
    () => doRequest<RoundTeam[]>('/teams/admin/random-assign', {
      method: 'POST',
      body: JSON.stringify({ roundId })
    }),
    async () => {
      // Mock: 从 dataService 读取 teams，分配未分配的玩家
      const teams = dsGetTeams(roundId)
      if (teams.length === 0) return []
      // 尝试从 localStorage 获取未分配的玩家
      const usersKey = 'luck_sim_users'
      const stored = localStorage.getItem(usersKey)
      if (!stored) return teams
      const users = JSON.parse(stored)
      // 找到已经在队伍中的 playerId
      const assignedIds = new Set<string>()
      for (const t of teams) {
        if (t.members) {
          for (const m of t.members) {
            if (m.playerId) assignedIds.add(m.playerId)
          }
        }
        if (t.captainId) assignedIds.add(t.captainId)
      }
      // 找出未分配的玩家
      const unassigned = users.filter((u: any) => u.role === 'player' && u.status === 'active' && !assignedIds.has(u.id))
      if (unassigned.length === 0) return teams
      // 随机分配到各队
      const shuffled = [...unassigned].sort(() => Math.random() - 0.5)
      let idx = 0
      for (const t of teams) {
        const slots = (t.maxMembers || 4) - (t.members?.length || 0)
        for (let i = 0; i < slots && idx < shuffled.length; i++) {
          const player = shuffled[idx++]
          if (!t.members) t.members = []
          t.members.push({
            id: `rtm-${t.id}-${player.id}`,
            roundId,
            teamId: t.id,
            playerId: player.id,
            player: { id: player.id, name: player.name, avatar: player.avatar, attributes: player.attributes || { vocal: 0, dance: 0, charm: 0 } }
          } as unknown as RoundTeamMember)
        }
      }
      dsSaveTeams(roundId, teams)
      return teams
    },
    'randomAssignTeams'
  )
}

export async function manualAssignTeams(roundId: string, assignments: { teamId: string; playerIds: string[] }[]): Promise<RoundTeam[]> {
  return safeCall(
    () => doRequest<RoundTeam[]>('/teams/admin/manual-assign', {
      method: 'POST',
      body: JSON.stringify({ roundId, assignments })
    }),
    async () => {
      // Mock: 处理手动分配
      const teams = dsGetTeams(roundId)
      // 读取所有用户用于获取名称
      let allUsers: any[] = []
      try {
        const stored = localStorage.getItem('luck_sim_users')
        if (stored) allUsers = JSON.parse(stored)
      } catch {}
      // 先清除所有队伍的成员
      for (const t of teams) {
        t.members = []
      }
      // 根据 assignments 重新分配
      for (const a of assignments) {
        const team = teams.find(t => t.id === a.teamId)
        if (!team) continue
        if (!team.members) team.members = []
        for (const pid of a.playerIds) {
          const user = allUsers.find((u: any) => u.id === pid)
          team.members.push({
            id: `rtm-${a.teamId}-${pid}`,
            roundId,
            teamId: a.teamId,
            playerId: pid,
            player: user ? { id: user.id, name: user.name, avatar: user.avatar, attributes: user.attributes || { vocal: 0, dance: 0, charm: 0 } } : { id: pid, name: pid }
          } as unknown as RoundTeamMember)
        }
      }
      dsSaveTeams(roundId, teams)
      return teams
    },
    'manualAssignTeams'
  )
}

export async function setTeamCaptain(
  teamId: string,
  playerId: string,
  assignment?: { roundId: string; expectedCaptainId: string | null }
): Promise<RoundTeam> {
  return safeCall(
    () => doRequest<RoundTeam>(`/teams/${teamId}/captain`, {
      method: 'POST',
      body: JSON.stringify({ playerId, ...assignment })
    }),
    async () => {
      const roundIdMatch = teamId.match(/^(round-\d+)-/)
      const roundId = assignment?.roundId || roundIdMatch?.[1]
      if (!roundId) throw new Error(`Cannot parse roundId from teamId: ${teamId}`)
      if (assignment && playerId) {
        const team = dsGetTeams(roundId).find(item => item.id === teamId)
        if (team && !team.members?.some(member => member.playerId === playerId)) {
          dsAddTeamMember(roundId, teamId, { id: `rtm-${teamId}-${playerId}`, roundId, teamId, playerId })
        }
      }
      const updated = dsUpdateTeam(roundId, teamId, { captainId: playerId || null })
      if (!updated) throw new Error(`Team not found: ${teamId}`)
      return updated
    },
    'setTeamCaptain'
  )
}

export async function getUnassignedPlayers(roundId: string): Promise<User[]> {
  return safeCall(
    () => doRequest<User[]>(`/teams/unassigned/${roundId}`),
    async () => [],
    'getUnassignedPlayers'
  )
}

export async function getRoundTeamStats(roundId: string): Promise<{ totalTeams: number; totalMembers: number; unassignedCount: number; averageMembersPerTeam: number }> {
  return safeCall(
    () => doRequest(`/teams/stats/summary?roundId=${roundId}`),
    async () => ({ totalTeams: 0, totalMembers: 0, unassignedCount: 0, averageMembersPerTeam: 0 }),
    'getRoundTeamStats'
  )
}

export async function addMember(teamId: string, playerId: string, roundId: string): Promise<RoundTeam> {
  return safeCall(
    () => doRequest<RoundTeam>(`/teams/${teamId}/members/add`, {
      method: 'POST',
      body: JSON.stringify({ playerId, roundId })
    }),
    async () => {
      const updated = dsAddTeamMember(roundId, teamId, { id: `rtm-${teamId}-${playerId}`, roundId, teamId, playerId } as any)
      if (!updated) throw new Error(`Team not found: ${teamId}`)
      return dsGetTeams(roundId).find(t => t.id === teamId)!
    },
    'addMember'
  )
}

export async function removeMember(teamId: string, playerId: string, roundId: string): Promise<RoundTeam> {
  return safeCall(
    () => doRequest<RoundTeam>(`/teams/${teamId}/members/remove`, {
      method: 'POST',
      body: JSON.stringify({ playerId, roundId })
    }),
    async () => {
      dsRemoveTeamMember(roundId, teamId, playerId)
      return dsGetTeams(roundId).find(t => t.id === teamId)!
    },
    'removeMember'
  )
}

export async function lockTeamAPI(teamId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/teams/${teamId}/lock`, { method: 'POST' }),
    async () => { throw new Error('Mock not supported for lockTeam') },
    'lockTeam'
  )
}

export async function unlockTeamAPI(teamId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/teams/${teamId}/unlock`, { method: 'POST' }),
    async () => { throw new Error('Mock not supported for unlockTeam') },
    'unlockTeam'
  )
}

export async function updateTeam(teamId: string, data: Partial<RoundTeam>): Promise<RoundTeam> {
  return safeCall(
    () => doRequest<RoundTeam>(`/teams/${teamId}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    }),
    async () => { throw new Error('Mock not supported for updateTeam') },
    'updateTeam'
  )
}

export async function deleteTeamAPI(id: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/teams/${id}`, { method: 'DELETE' }),
    async () => { throw new Error('Mock not supported for deleteTeam') },
    'deleteTeam'
  )
}
export const deleteTeam = deleteTeamAPI

// ================== 队伍邀请/申请 ==================

export async function invitePlayerToTeam(teamId: string, playerId: string, roundId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/teams/${teamId}/invite`, {
      method: 'POST',
      body: JSON.stringify({ playerId, roundId })
    }),
    async () => {},
    'invitePlayerToTeam'
  )
}

export async function applyToTeam(teamId: string, playerId: string, roundId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/teams/${teamId}/apply`, {
      method: 'POST',
      body: JSON.stringify({ playerId, roundId })
    }),
    async () => {},
    'applyToTeam'
  )
}

export async function acceptTeamApplication(teamId: string, playerId: string, roundId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/teams/${teamId}/applications/${playerId}/accept`, {
      method: 'POST',
      body: JSON.stringify({ roundId })
    }),
    async () => {},
    'acceptTeamApplication'
  )
}

export async function rejectTeamApplication(teamId: string, playerId: string, roundId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/teams/${teamId}/applications/${playerId}/reject`, {
      method: 'POST',
      body: JSON.stringify({ roundId })
    }),
    async () => {},
    'rejectTeamApplication'
  )
}

export async function acceptTeamInvite(inviteId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/teams/invites/${inviteId}/accept`, { method: 'POST' }),
    async () => {},
    'acceptTeamInvite'
  )
}

export async function rejectTeamInvite(inviteId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/teams/invites/${inviteId}/reject`, { method: 'POST' }),
    async () => {},
    'rejectTeamInvite'
  )
}

export async function getTeamApplications(teamId: string, roundId: string): Promise<{ id: string; playerId: string; playerName: string }[]> {
  return safeCall(
    () => doRequest<{ id: string; playerId: string; playerName: string }[]>(`/teams/${teamId}/applications?roundId=${roundId}`),
    async () => [],
    'getTeamApplications'
  )
}

export async function getPlayerInvites(playerId: string, roundId: string): Promise<{ id: string; captainId: string; captainName: string; teamId: string; teamName: string }[]> {
  return safeCall(
    () => doRequest<{ id: string; captainId: string; captainName: string; teamId: string; teamName: string }[]>(`/teams/invites?playerId=${playerId}&roundId=${roundId}`),
    async () => [],
    'getPlayerInvites'
  )
}

// ================== 分组模式：按歌分组 / 意向队长 ==================

export interface SongGroupOption {
  songId: string
  songName: string
  songType?: RoundSong['songType']
  style: string
  difficulty?: number | null
  risk?: number | null
  baseVocal?: number | null
  baseDance?: number | null
  mainAttribute?: string | null
  index: number
  teamId: string | null
  teamName: string
  memberCount: number
  maxMembers: number
  locked: boolean
  released: boolean
}

export interface SongGroupOptionsResponse {
  roundId: string
  roundIndex: number
  groupingMode: string
  songReleased: boolean
  selectionLocked: boolean
  options: SongGroupOption[]
}

export async function getSongGroupOptions(roundId: string): Promise<SongGroupOptionsResponse> {
  return safeCall(
    () => doRequest<SongGroupOptionsResponse>(`/teams/song-options?roundId=${roundId}`),
    async () => ({ roundId, roundIndex: 1, groupingMode: 'captain', songReleased: false, selectionLocked: false, options: [] }),
    'getSongGroupOptions'
  )
}

export async function selectSongForGroup(roundId: string, songId: string): Promise<{ teamId: string; teamName: string; songId: string; songName: string }> {
  return safeCall(
    () => doRequest<{ teamId: string; teamName: string; songId: string; songName: string }>('/teams/select-song', {
      method: 'POST',
      body: JSON.stringify({ roundId, songId })
    }),
    async () => { throw new Error('Mock not supported for selectSongForGroup') },
    'selectSongForGroup'
  )
}

export async function submitCaptainPreference(roundId: string, preferredCaptainId: string): Promise<{ preferredCaptainId: string; teamId: string }> {
  return safeCall(
    () => doRequest<{ preferredCaptainId: string; teamId: string }>('/teams/preference', {
      method: 'POST',
      body: JSON.stringify({ roundId, preferredCaptainId })
    }),
    async () => { throw new Error('Mock not supported for submitCaptainPreference') },
    'submitCaptainPreference'
  )
}

export async function getMyCaptainPreference(roundId: string): Promise<{ preferredCaptainId: string | null; preferredCaptainName: string | null; teamId: string | null } | null> {
  return safeCall(
    () => doRequest<{ preferredCaptainId: string | null; preferredCaptainName: string | null; teamId: string | null }>(`/teams/my-preference?roundId=${roundId}`),
    async () => null,
    'getMyCaptainPreference'
  )
}

// 获取本轮分组模式（选手/管理员均可读）
export const GROUPING_MODES = ['captain', 'song', 'captain_choice', 'random', 'balanced', 'captain_draft', 'free', ...RECRUITMENT_MODES] as const
export type GroupingMode = typeof GROUPING_MODES[number]
export async function getGroupingMode(roundId: string): Promise<GroupingMode> {  return safeCall(
    () => doRequest<{ groupingMode: string }>(`/teams/grouping-mode?roundId=${roundId}`),
    async () => ({ groupingMode: 'captain' }),
    'getGroupingMode'
  ).then(res => {
    const mode = res?.groupingMode
    return (GROUPING_MODES as readonly string[]).includes(mode) ? mode as GroupingMode : 'captain'
  })
}

export function getRecruitment(roundId: string): Promise<RecruitmentState> {
  return doRequest(`/teams/recruitment?roundId=${encodeURIComponent(roundId)}`)
}

export function updateRecruitment(roundId: string, action: RecruitmentAction): Promise<RecruitmentState> {
  return doRequest('/teams/recruitment', { method: 'POST', body: JSON.stringify({ roundId, ...action }) })
}

export function getRecruitmentChat(roundId: string): Promise<RecruitmentChat> {
  return doRequest(`/teams/recruitment/chat?roundId=${encodeURIComponent(roundId)}`)
}

export function sendRecruitmentMessage(roundId: string, recipientId: string, text: string): Promise<RecruitmentChat> {
  return doRequest('/teams/recruitment/chat', { method: 'POST', body: JSON.stringify({ roundId, recipientId, text }) })
}

// 一键按分组模式自动组队（随机 / 实力均衡 / 队长蛇形）
export async function autoFormTeams(roundId: string, mode: GroupingMode, captainIds?: string[]): Promise<any> {
  return doRequest<any>('/teams/auto-form', {
    method: 'POST',
    body: JSON.stringify({ roundId, mode, captainIds })
  })
}

export interface FreeTeamMember {
  playerId: string
  player?: { name: string; avatar?: string | null }
  awaitingCaptainApproval: boolean
  ratingRolled?: boolean
}

export interface FreeTeam {
  id: string
  name: string
  captainId?: string | null
  presetCaptainId?: string | null
  memberCount: number
  maxMembers: number
  locked: boolean
  lockedByCaptain: boolean
  members: FreeTeamMember[]
}

export type FreeTeamOperation = { action: 'approve' | 'kick'; playerId: string } | { action: 'lock' | 'unlock' }

// 自由组队：队伍列表 / 加入 / 退出 / 队长管理
export async function getFreeTeams(roundId: string | number) {
  return doRequest<{ myTeamId: string | null; selectionLocked: boolean; captainManagementOpen: boolean; teams: FreeTeam[] }>(
    `/teams/free/list?roundId=${encodeURIComponent(String(roundId))}`
  )
}
export async function joinFreeTeam(roundId: string | number, teamId: string) {
  return doRequest<{ teamId: string; awaitingCaptainApproval: boolean }>('/teams/free/join', {
    method: 'POST', body: JSON.stringify({ roundId, teamId })
  })
}
export async function leaveFreeTeam(roundId: string | number): Promise<any> {
  return doRequest<any>('/teams/free/leave', { method: 'POST', body: JSON.stringify({ roundId }) })
}

export async function manageFreeTeam(roundId: string, teamId: string, operation: FreeTeamOperation) {
  return doRequest<{ ratingReset: boolean }>('/teams/free/manage', { method: 'POST', body: JSON.stringify({ roundId, teamId, ...operation }) })
}

// 自由组建：管理员预分配「每首歌 → 第几个团」
export async function assignFreeTeamSongs(roundId: string | number, assignments: Array<{ songId: string; teamId: string }>): Promise<any> {
  return doRequest<any>('/teams/free/assign-songs', { method: 'POST', body: JSON.stringify({ roundId, assignments }) })
}

// 队长蛇形选人（互动选秀）
export async function getCaptainDraft(roundId: string | number): Promise<any> {
  return doRequest<any>(`/teams/draft?roundId=${encodeURIComponent(String(roundId))}`)
}
export async function startCaptainDraft(roundId: string | number, captainIds?: string[]): Promise<any> {
  return doRequest<any>('/teams/draft/start', { method: 'POST', body: JSON.stringify({ roundId, captainIds }) })
}
export async function pickCaptainDraft(roundId: string | number, playerId: string): Promise<any> {
  return doRequest<any>('/teams/draft/pick', { method: 'POST', body: JSON.stringify({ roundId, playerId }) })
}
export async function resetCaptainDraft(roundId: string | number): Promise<any> {
  return doRequest<any>('/teams/draft/reset', { method: 'POST', body: JSON.stringify({ roundId }) })
}

export async function getAllCaptainPreferences(roundId: string): Promise<{ preferences: { playerId: string; playerName: string; preferredCaptainId: string; preferredCaptainName: string; teamId: string }[]; count: number }> {
  return safeCall(
    () => doRequest<{ preferences: { playerId: string; playerName: string; preferredCaptainId: string; preferredCaptainName: string; teamId: string }[]; count: number }>(`/teams/preferences?roundId=${roundId}`),
    async () => ({ preferences: [], count: 0 }),
    'getAllCaptainPreferences'
  )
}

// 管理员逐条/批量分配意向（带容量校验）
export async function assignCaptainPreferences(roundId: string, playerIds: string[]): Promise<{ assignedCount: number; errorCount: number; assigned: any[]; errors: any[] }> {
  return safeCall(
    () => doRequest<{ assignedCount: number; errorCount: number; assigned: any[]; errors: any[] }>('/teams/assign-preferences', {
      method: 'POST',
      body: JSON.stringify({ roundId, playerIds })
    }),
    async () => { throw new Error('Mock not supported for assignCaptainPreferences') },
    'assignCaptainPreferences'
  )
}

export async function matchCaptainPreferences(roundId: string): Promise<{ matchedByPreference: number; randomFill: number; matched: any[]; randomFilled: any[] }> {
  return safeCall(
    () => doRequest<{ matchedByPreference: number; randomFill: number; matched: any[]; randomFilled: any[] }>('/teams/match-preferences', {
      method: 'POST',
      body: JSON.stringify({ roundId })
    }),
    async () => { throw new Error('Mock not supported for matchCaptainPreferences') },
    'matchCaptainPreferences'
  )
}

// ================== 统一分组结果 ==================

export interface GroupTeam {  teamId: string
  teamName: string
  teamIndex: number | null
  maxMembers: number
  captainId: string | null
  captainName: string | null
  songId: string | null
  songName: string | null
  songReleased: boolean
  memberCount: number
  members: { playerId: string; playerName: string }[]
  locked: boolean
}

export interface GroupResult {
  roundId: string
  roundIndex: number
  groupingMode: string
  totalTeams: number
  teams: GroupTeam[]
}

export async function getGroupResult(roundId: string): Promise<GroupResult> {
  return safeCall(
    () => doRequest<GroupResult>(`/teams/group-result?roundId=${roundId}`),
    async () => ({ roundId, roundIndex: 1, groupingMode: 'captain', totalTeams: 0, teams: [] }),
    'getGroupResult'
  )
}

// ================== 队长 ==================

export async function getCurrentCaptains(roundId: string): Promise<{ success: boolean; data: { id: string; playerId: string; playerName: string; playerAvatar: string | null; teamId: string; teamName: string | null }[]; total: number }> {
  return safeCall(
    () => doRequest<{ success: boolean; data: { id: string; playerId: string; playerName: string; playerAvatar: string | null; teamId: string; teamName: string | null }[]; total: number }>(`/captain/current?roundId=${roundId}`),
    async () => ({ success: true, data: [], total: 0 }),
    'getCurrentCaptains'
  )
}

export async function getAvailableCaptainPlayers(roundId: string): Promise<{ success: boolean; data: { id: string; name: string; avatar: string | null; attributes: { vocal: number; dance: number; charm: number }; inTeam: boolean; status: string }[] }> {
  return safeCall(
    () => doRequest<{ success: boolean; data: { id: string; name: string; avatar: string | null; attributes: { vocal: number; dance: number; charm: number }; inTeam: boolean; status: string }[] }>(`/captain/available-players?roundId=${roundId}`),
    async () => ({ success: true, data: [] }),
    'getAvailableCaptainPlayers'
  )
}

export async function assignCaptainAdmin(roundId: string, teamId: string, playerId: string): Promise<any> {
  return safeCall(
    () => doRequest('/captain/admin/assign', {
      method: 'POST',
      body: JSON.stringify({ roundId, teamId, playerId })
    }),
    async () => ({ success: true }),
    'assignCaptainAdmin'
  )
}

// 选手提交投票（支持投 2 票）
export async function submitCaptainVote(roundId: string, voteForPlayerIds: string[]): Promise<void> {
  return safeCall(
    () => doRequest<void>('/captain/vote', {
      method: 'POST',
      body: JSON.stringify({ roundId, voteForPlayerIds })
    }),
    async () => {},
    'submitCaptainVote'
  )
}

// 选手查看本轮是否已投票
export async function getMyVote(roundId: string): Promise<{ hasVoted: boolean; votedFor: string[] }> {
  return safeCall(
    () => doRequest<{ hasVoted: boolean; votedFor: string[] }>(`/captain/my-vote?roundId=${roundId}`),
    async () => ({ hasVoted: false, votedFor: [] }),
    'getMyVote'
  )
}

// 选手/管理员查看得票统计
export async function getCaptainResults(roundId: string): Promise<{ playerId: string; playerName: string; voteCount: number; rank: number }[]> {
  return safeCall(
    () => doRequest<{ playerId: string; playerName: string; voteCount: number; rank: number }[]>(`/captain/results?roundId=${roundId}`),
    async () => [],
    'getCaptainResults'
  )
}

// 管理员查看投票明细
export async function getCaptainVoteDetails(roundId: string): Promise<{ voterId: string; voterName: string; targetId: string; targetName: string; createdAt: string }[]> {
  return safeCall(
    () => doRequest<{ voterId: string; voterName: string; targetId: string; targetName: string; createdAt: string }[]>(`/captain/votes?roundId=${roundId}`),
    async () => [],
    'getCaptainVoteDetails'
  )
}

// ================== 歌曲 ==================

export async function getRoundSongs(roundId: string): Promise<RoundSong[]> {
  return safeCall(
    () => doRequest<RoundSong[]>(`/songs/round/${roundId}`),
    async () => dsGetRoundSongs(roundId) as any,
    'getRoundSongs'
  )
}

export async function addRoundSongs(params: { roundId: string; songs: Array<{ songId: string; songType: string }> }): Promise<RoundSong[]> {
  return safeCall(
    () => doRequest<RoundSong[]>('/songs/round/batch', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
    async () => {
      // Mock: 将歌曲添加到轮次并保存到 dataService
      const existing: any[] = dsGetRoundSongs(params.roundId) as any
      const allSongs = await mockGetSongs()
      for (const s of params.songs) {
        const found = allSongs.find((ms: any) => ms.id === s.songId)
        const rs: any = {
          id: `rs-${params.roundId}-${s.songId}`,
          roundId: params.roundId,
          songId: s.songId,
          songType: s.songType || 'team_show',
          released: false,
          song: found ? { id: found.id, name: found.name, style: found.style, difficulty: found.difficulty } : { id: s.songId, name: s.songId }
        }
        if (!existing.find((e: any) => e.songId === s.songId)) {
          existing.push(rs)
        }
      }
      dsSaveRoundSongs(params.roundId, existing)
      return existing as any
    },
    'addRoundSongs'
  )
}

// 从本轮移除单条歌曲（管理员）
export async function removeRoundSong(roundSongId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/songs/round/${roundSongId}`, { method: 'DELETE' }),
    async () => {},
    'removeRoundSong'
  )
}

// 清空本轮歌曲（管理员）
export async function clearRoundSongs(roundId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/songs/round/clear/${roundId}`, { method: 'DELETE' }),
    async () => {},
    'clearRoundSongs'
  )
}

export async function assignTeamSongs(params: { roundId: string; assignments: Array<{ teamId: string; songId: string }> }): Promise<TeamSong[]> {
  return safeCall(
    () => doRequest<TeamSong[]>('/songs/team-songs', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
    async () => {
      // Mock: 处理歌曲分配并保存到 dataService
      const existing = dsGetTeamSongs(params.roundId)
      for (const a of params.assignments) {
        const idx = existing.findIndex(ts => ts.teamId === a.teamId)
        const ts: TeamSong = {
          id: `ts-${params.roundId}-${a.teamId}`,
          roundId: params.roundId,
          teamId: a.teamId,
          songId: a.songId
        } as TeamSong
        if (idx >= 0) {
          existing[idx] = { ...existing[idx], songId: a.songId }
        } else {
          existing.push(ts)
        }
      }
      dsSaveTeamSongs(params.roundId, existing)
      return existing
    },
    'assignTeamSongs'
  )
}

export async function getTeamSongs(roundId: string): Promise<TeamSong[]> {
  return safeCall(
    () => doRequest<TeamSong[]>(`/songs/team-songs?roundId=${roundId}`),
    async () => dsGetTeamSongs(roundId),
    'getTeamSongs'
  )
}

export async function releaseSong(roundId: string, roundSongId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>('/songs/release', {
      method: 'POST',
      body: JSON.stringify({ roundId, roundSongId })
    }),
    async () => {
      // Mock: 标记歌曲为已释放并保存
      const songs: any[] = dsGetRoundSongs(roundId) as any
      const idx = songs.findIndex((s: any) => s.id === roundSongId || s.songId === roundSongId)
      if (idx >= 0) {
        songs[idx] = { ...songs[idx], released: true }
        dsSaveRoundSongs(roundId, songs)
      }
    },
    'releaseSong'
  )
}

export async function claimSong(roundId: string, roundSongId: string, teamId: string): Promise<TeamSong> {
  // 先尝试真实后端，业务错误（409 等）直接抛出，不降级到 mock
  try {
    return await doRequest<TeamSong>('/songs/claim', {
      method: 'POST',
      body: JSON.stringify({ roundId, roundSongId, teamId })
    })
  } catch (e: any) {
    // 网络错误（无后端）时才降级到 mock
    if (ENABLE_MOCK_FALLBACK && getToken()?.startsWith('mock-token-')) {
      // Mock: 先检查是否已被其他队抢走
      const existing = dsGetTeamSongs(roundId)
      if (existing.some(ts => ts.songId === roundSongId)) {
        throw new Error('该歌曲已被其他队伍抢选')
      }
      const ts: TeamSong = {
        id: `ts-${roundId}-${teamId}`,
        roundId,
        teamId,
        songId: roundSongId
      } as TeamSong
      dsAssignSongToTeam(roundId, teamId, roundSongId)
      const songs: any[] = dsGetRoundSongs(roundId) as any
      const idx = songs.findIndex((s: any) => s.id === roundSongId || s.songId === roundSongId)
      if (idx >= 0) {
        songs[idx] = { ...songs[idx], assignedTeamId: teamId, released: false }
        dsSaveRoundSongs(roundId, songs)
      }
      return ts
    }
    // 业务错误（409 等）直接抛出
    throw e
  }
}

export async function getSongs(params?: { round?: number; type?: string; style?: string; keyword?: string; singerGender?: string }): Promise<Song[]> {
  return safeCall(
    async () => {
      const query = new URLSearchParams()
      if (params?.type) query.append('type', params.type)
      if (params?.style) query.append('style', params.style)
      if (params?.keyword) query.append('keyword', params.keyword)
      if (params?.singerGender) query.append('singerGender', params.singerGender)
      const qs = query.toString()
      return await doRequest<Song[]>(`/songs${qs ? '?' + qs : ''}`)
    },
    async () => mockGetSongs(),
    'getSongs'
  )
}

// 歌曲库服务端分页（只返回当前页）
export async function getSongsPaged(params: { page: number; pageSize: number; type?: string; style?: string; keyword?: string; singerGender?: string }): Promise<{ list: Song[]; total: number }> {
  const query = new URLSearchParams()
  query.set('page', String(params.page))
  query.set('pageSize', String(params.pageSize))
  if (params.type) query.append('type', params.type)
  if (params.style) query.append('style', params.style)
  if (params.keyword) query.append('keyword', params.keyword)
  if (params.singerGender) query.append('singerGender', params.singerGender)
  const res = await doRequest<any>(`/songs?${query.toString()}`)
  return { list: res?.list || [], total: res?.total || 0 }
}

export async function getSongById(id: string): Promise<Song> {
  return safeCall(
    () => doRequest<Song>(`/songs/${id}`),
    async () => { throw new Error('Mock not supported') },
    'getSongById'
  )
}

export async function getSongStats(): Promise<SongStats> {
  return safeCall(
    () => doRequest<SongStats>('/songs/stats'),
    async () => { throw new Error('Mock not supported') },
    'getSongStats'
  )
}

export async function createSong(songData: { name: string; artist?: string; type?: string; style?: string; difficulty?: number; mainAttribute?: 'vocal' | 'dance' | 'charm'; baseVocal?: number; baseDance?: number; risk?: number; description?: string; singerGender?: 'male' | 'female' }): Promise<Song> {
  return safeCall(
    () => doRequest<Song>('/songs', {
      method: 'POST',
      body: JSON.stringify(songData)
    }),
    async () => { throw new Error('Mock not supported') },
    'createSong'
  )
}

export async function randomSong(gender?: 'male' | 'female'): Promise<Song> {
  return safeCall(
    () => doRequest<Song>(`/songs/random${gender ? '?gender=' + gender : ''}`),
    async () => { throw new Error('Mock not supported') },
    'randomSong'
  )
}

export async function batchCreateSongs(songs: { name: string; artist?: string; type?: string; style?: string; difficulty?: number; singerGender?: 'male' | 'female' }[]): Promise<Song[]> {
  return safeCall(
    () => doRequest<Song[]>('/songs/batch', {
      method: 'POST',
      body: JSON.stringify({ songs })
    }),
    async () => { throw new Error('Mock not supported') },
    'batchCreateSongs'
  )
}

export async function updateSong(id: string, songData: Partial<Song>): Promise<Song> {
  return safeCall(
    () => doRequest<Song>(`/songs/${id}`, {
      method: 'PUT',
      body: JSON.stringify(songData)
    }),
    async () => { throw new Error('Mock not supported') },
    'updateSong'
  )
}

export async function deleteSong(id: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/songs/${id}`, { method: 'DELETE' }),
    async () => { throw new Error('Mock not supported') },
    'deleteSong'
  )
}

export async function deleteAllSongs(): Promise<{ count: number }> {
  return safeCall(
    () => doRequest<{ count: number }>('/songs/all', { method: 'DELETE' }),
    async () => { throw new Error('Mock not supported') },
    'deleteAllSongs'
  )
}

export async function getSongAssignments(round: number): Promise<SongAssignment[]> {
  return safeCall(
    () => doRequest<SongAssignment[]>(`/songs/assignments/list?round=${round}`),
    async () => [],
    'getSongAssignments'
  )
}

export async function assignSongToUsers(params: { round: number; songId: string; teamId?: string; playerIds: string[] }): Promise<void> {
  return safeCall(
    () => doRequest<void>('/songs/assignments', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
    async () => {},
    'assignSongToUsers'
  )
}

export async function batchAssignSongAssignments(params: { round: number; assignments: Array<{ songId: string; playerIds: string[] }> }): Promise<void> {
  return safeCall(
    () => doRequest<void>('/songs/assignments/batch', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
    async () => {},
    'batchAssignSongAssignments'
  )
}

// ================== 训练卡牌与训练操作 ==================

export async function getTrainingCards(): Promise<TrainingCard[]> {
  return safeCall(
    () => doRequest<TrainingCard[]>('/training/cards'),
    mockGetCards,
    'getTrainingCards'
  )
}

export async function createTrainingCard(cardData: { name: string; type?: string; description?: string; effect?: any; weight?: number; enabled?: boolean }): Promise<TrainingCard> {
  return safeCall(
    () => doRequest<TrainingCard>('/training/cards', {
      method: 'POST',
      body: JSON.stringify(cardData)
    }),
    async () => { throw new Error('Mock not supported') },
    'createTrainingCard'
  )
}

export async function updateTrainingCard(id: string, cardData: Partial<TrainingCard>): Promise<TrainingCard> {
  return safeCall(
    () => doRequest<TrainingCard>(`/training/cards/${id}`, {
      method: 'PUT',
      body: JSON.stringify(cardData)
    }),
    async () => { throw new Error('Mock not supported') },
    'updateTrainingCard'
  )
}

export async function deleteTrainingCard(id: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/training/cards/${id}`, { method: 'DELETE' }),
    async () => { throw new Error('Mock not supported') },
    'deleteTrainingCard'
  )
}
export async function getTrainingCardById(id: string): Promise<TrainingCard> {
  return safeCall(
    () => doRequest<TrainingCard>(`/training/cards/${id}`),
    async () => { throw new Error('getTrainingCardById mock not supported') },
    'getTrainingCardById'
  )
}
export async function batchCreateTrainingCards(cards: any[], replace = false): Promise<TrainingCard[]> {
  return safeCall(
    () => doRequest<TrainingCard[]>('/training/cards/batch', {
      method: 'POST',
      body: JSON.stringify({ cards, replace })
    }),
    () => mockBatchCreateTrainingCards(cards, replace),
    'batchCreateTrainingCards'
  )
}
export async function resetPresets(): Promise<void> {
  return safeCall(
    () => doRequest<void>('/training/cards/reset', { method: 'POST' }),
    async () => {},
    'resetPresets'
  )
}
export async function resetTrainingCounts(): Promise<void> {
  return safeCall(
    () => doRequest<void>('/training/reset-counts', { method: 'POST' }),
    async () => {},
    'resetTrainingCounts'
  )
}
export async function getUserTrainingRecords(userId: string): Promise<TrainingRecord[]> {
  return safeCall(
    () => doRequest<TrainingRecord[]>(`/training/records/user/${userId}`),
    async () => [],
    'getUserTrainingRecords'
  )
}

export async function getTrainingConfig(): Promise<TrainingConfig> {
  return safeCall(
    () => doRequest<TrainingConfig>('/training/config'),
    async () => ({ drawsPerPlayer: 5, currentRound: 1, totalRounds: 1 }),
    'getTrainingConfig'
  )
}

export async function updateTrainingConfig(config: Partial<TrainingConfig>): Promise<void> {
  return safeCall(
    () => doRequest<void>('/training/config', {
      method: 'PUT',
      body: JSON.stringify(config)
    }),
    async () => {},
    'updateTrainingConfig'
  )
}

export async function drawTrainingCard(userId: string, round?: number): Promise<TrainingDrawResult> {
  return safeCall(
    () => doRequest<TrainingDrawResult>('/training/draw', {
      method: 'POST',
      body: JSON.stringify({ userId, roundId: round !== undefined ? `round-${round}` : undefined })
    }),
    async () => {
      const record = await mockDrawTrainingCard(userId)
      if (round !== undefined) record.round = round
      return { record, user: null } as any
    },
    'drawTrainingCard'
  )
}
export const drawTraining = drawTrainingCard

// ===== 每轮有限卡池（带序号，每张仅可被一人抽中） =====
export async function setupTrainingPool(data: { roundId?: string | number; roundIndex?: number; perPersonDrawCount: number; totalCards?: number; counts?: { cardId: string; count: number }[] }): Promise<any> {
  return doRequest<any>('/training/pool/setup', { method: 'POST', body: JSON.stringify(data) })
}
export async function saveTrainingRoundQuota(roundId: string, drawsPerPlayer: number): Promise<{ roundId: string; drawsPerPlayer: number }> {
  return doRequest('/training/round-quota', { method: 'PUT', body: JSON.stringify({ roundId, drawsPerPlayer }) })
}
export async function saveTrainingCardDisplay(roundId: string, display: TrainingCardDisplay): Promise<TrainingCardDisplay> {
  return doRequest('/training/card-display', { method: 'PUT', body: JSON.stringify({ roundId, ...display }) })
}
export async function getTrainingPool(roundId?: string | number, opts?: { page?: number; pageSize?: number; filter?: 'all' | 'unopened'; sample?: number; seed?: number }): Promise<TrainingPool> {
  const params = new URLSearchParams()
  if (roundId !== undefined) params.set('roundId', String(roundId))
  if (opts?.page) params.set('page', String(opts.page))
  if (opts?.pageSize) params.set('pageSize', String(opts.pageSize))
  if (opts?.filter) params.set('filter', opts.filter)
  if (opts?.sample) params.set('sample', String(opts.sample))
  if (opts?.seed) params.set('seed', String(opts.seed))
  const qs = params.toString() ? `?${params.toString()}` : ''
  return doRequest<TrainingPool>(`/training/pool${qs}`)
}
export async function drawFromPool(data: { roundId?: string | number; slotIndex: number; playerId?: string; userId?: string }): Promise<TrainingPoolDrawResult> {
  return doRequest<TrainingPoolDrawResult>('/training/pool/draw', { method: 'POST', body: JSON.stringify(data) })
}

// ===== 3.3 公演个人评级掷骰（选手点击） =====
export async function rollPerformanceRating(roundId?: string | number): Promise<any> {
  return doRequest<any>('/performance/roll-rating', { method: 'POST', body: JSON.stringify({ roundId }) })
}

// ===== 训练结束确认 =====
export async function finishTraining(roundId?: string | number, finished = true): Promise<{ roundId: any; finished: boolean; finishedAt: string | null }> {
  return doRequest<any>('/training/finish', { method: 'POST', body: JSON.stringify({ roundId, finished }) })
}
export async function getTrainingFinishStatus(roundId?: string | number): Promise<{ roundId: any; finished: boolean; finishedAt: string | null }> {
  const qs = roundId !== undefined ? `?roundId=${encodeURIComponent(String(roundId))}` : ''
  return doRequest<any>(`/training/finish-status${qs}`)
}
export async function getAllTrainingFinishStatus(roundId?: string | number): Promise<{ roundId: any; list: { playerId: string; finished: boolean; finishedAt: string | null }[] }> {
  const qs = roundId !== undefined ? `?roundId=${encodeURIComponent(String(roundId))}` : ''
  return doRequest<any>(`/training/finish-status-all${qs}`)
}
// 管理员修改选手训练结束状态
export async function setTrainingFinishStatus(roundId: string | number, playerId: string, finished: boolean): Promise<any> {
  return doRequest<any>('/training/finish-status/set', { method: 'POST', body: JSON.stringify({ roundId, playerId, finished }) })
}

// ===== 3.3 选手本人公演骰子信息（歌曲/难度/风险/各点数评级）=====
export async function getMyRatingInfo(roundId?: string | number): Promise<any> {
  const query = roundId === undefined ? '' : `?roundId=${encodeURIComponent(roundId)}`
  return doRequest<any>(`/performance/my-rating-info${query}`)
}

// ===== 3.3 管理员查看全部选手掷骰情况 / 代理掷骰 =====
export interface PlayerRatingOverviewRow {
  playerId: string
  playerName: string
  teamId: string | null
  teamName: string
  songName: string
  hasTeam: boolean
  hasSong: boolean
  required: boolean
  rating: string | null
  ratingRoll: number | null
}

export async function getRatingOverview(roundId?: string | number) {
  const qs = roundId !== undefined ? `?roundId=${encodeURIComponent(String(roundId))}` : ''
  return doRequest<{ roundId: string; list: PlayerRatingOverviewRow[]; settled: boolean }>(`/performance/ratings${qs}`)
}
export async function resetPerformanceRating(roundId: string, playerId?: string): Promise<void> {
  await doRequest('/performance/reset-rating', { method: 'POST', body: JSON.stringify({ roundId, playerId }) })
}
export async function adminRollRating(playerId: string, roundId?: string | number, onlyPending?: boolean): Promise<any> {
  return doRequest<any>('/performance/roll-rating-admin', { method: 'POST', body: JSON.stringify({ playerId, roundId, onlyPending }) })
}
export async function adminRollPendingRatings(roundId: string) {
  return doRequest<{ generatedCount: number }>('/performance/roll-rating-admin/batch', {
    method: 'POST', body: JSON.stringify({ roundId })
  })
}

// ===== 3.4 团队评级规则（管理员配置） =====
export async function getTeamRatingRules(roundId?: string): Promise<{
  rules: any
  defaults: any
  locked?: boolean
  mechanism?: { id: string | null; name: string; custom: boolean; appliedAt: string | null } | null
  mechanisms?: RatingMechanism[]
}> {
  return doRequest<any>('/performance/team-rating-rules' + (roundId ? '?roundId=' + encodeURIComponent(roundId) : ''))
}
export async function updateTeamRatingRules(rules: any, roundId?: string): Promise<any> {
  return doRequest<any>('/performance/team-rating-rules', { method: 'PUT', body: JSON.stringify({ rules, roundId }) })
}

// ===== 评分机制库（团队评级规则预设，支持批量应用到公演轮次） =====
export async function getPlayerTeamRatingRules(roundId: string): Promise<PlayerTeamRatingRules | null> {
  return safeCall(
    () => doRequest<PlayerTeamRatingRules | null>(`/performance/player-team-rating-rules?roundId=${encodeURIComponent(roundId)}`),
    async () => null,
    'getPlayerTeamRatingRules'
  )
}

export async function getRatingMechanisms(): Promise<RatingMechanismOverview> {
  return doRequest<RatingMechanismOverview>('/performance/rating-mechanisms')
}

export async function createRatingMechanism(payload: {
  name: string
  description?: string
  rules: TeamRatingRules
}): Promise<RatingMechanism> {
  return doRequest<RatingMechanism>('/performance/rating-mechanisms', {
    method: 'POST',
    body: JSON.stringify(payload)
  })
}

export async function updateRatingMechanism(id: string, payload: {
  name: string
  description?: string
  rules: TeamRatingRules
  syncRounds?: boolean
}): Promise<RatingMechanism & { syncedRounds?: number }> {
  return doRequest<RatingMechanism & { syncedRounds?: number }>(
    `/performance/rating-mechanisms/${encodeURIComponent(id)}`,
    { method: 'PUT', body: JSON.stringify(payload) }
  )
}

export async function deleteRatingMechanism(id: string): Promise<{ id: string; deleted: boolean }> {
  return doRequest<{ id: string; deleted: boolean }>(
    `/performance/rating-mechanisms/${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  )
}

export async function applyRatingMechanism(mechanismId: string | null, roundIds: string[]): Promise<{
  applied: { roundId: string; index: number; mechanismId: string | null; mechanismName: string }[]
  skipped: { roundId: string; index?: number; reason: string }[]
}> {
  return doRequest('/performance/rating-mechanisms/apply', {
    method: 'POST',
    body: JSON.stringify({ mechanismId, roundIds })
  })
}

export async function applySelfSelect(recordId: string, selectedAttr: string): Promise<{ selectedAttr: string; delta: number; attributes: { vocal: number; dance: number; charm: number } }> {
  return safeCall(
    () => doRequest('/training/apply-self-select', {
      method: 'POST',
      body: JSON.stringify({ recordId, selectedAttr })
    }),
    async () => {
      // Mock: 随机一项增加 5 点
      const attr = selectedAttr as 'vocal' | 'dance' | 'charm'
      const key = `luck_sim_training_attrs` as const
      const stored = JSON.parse(localStorage.getItem(key) || '{}')
      if (!stored[attr]) stored[attr] = 50
      stored[attr] += 5
      localStorage.setItem(key, JSON.stringify(stored))
      return { selectedAttr, delta: 5, attributes: stored }
    },
    'applySelfSelect'
  )
}

export async function getTrainingRecords(params?: TrainingRecordQuery): Promise<TrainingRecordListResponse> {
  // GET 请求用 query 参数
  const query = new URLSearchParams()
  if (params?.userId) query.append('userId', params.userId)
  if (params?.round !== undefined) query.append('roundId', `round-${params.round}`)
  if (params?.cardType) query.append('cardType', params.cardType)
  // 将 "YYYY-MM-DD HH:mm:ss" 转为 ISO 字符串（与 DB 中 createdAt 的存储格式一致，保证字符串比较正确）
  if (params?.startDate) query.append('startTime', toIsoTime(params.startDate))
  if (params?.endDate) query.append('endTime', toIsoTime(params.endDate))
  if (params?.page !== undefined) query.append('page', String(params.page))
  // 传一个足够大的 pageSize 以获取全部记录（后端默认 limit=10）
  query.append('pageSize', params?.pageSize ? String(params.pageSize) : '999')
  const qs = query.toString()

  return safeCall(
    () => doRequest<TrainingRecordListResponse>(`/training/records${qs ? '?' + qs : ''}`),
    async () => {
      const records = await mockGetTrainingRecords(params?.userId)
      const filtered = params?.round !== undefined
        ? records.filter(r => r.round === params.round)
        : records
      return { list: filtered, total: filtered.length, page: 1, pageSize: filtered.length, totalPages: 1 }
    },
    'getTrainingRecords'
  )
}

// 把 "YYYY-MM-DD HH:mm:ss"（或 "YYYY-MM-DD"）转为 ISO 字符串
function toIsoTime(input?: string): string {
  if (!input) return ''
  const s = input.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return new Date(`${s}T00:00:00.000Z`).toISOString()
  }
  return new Date(s.replace(' ', 'T') + 'Z').toISOString()
}

export async function deleteTrainingRecord(recordId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/training/records/${recordId}`, { method: 'DELETE' }),
    async () => { throw new Error('Mock not supported for deleteTrainingRecord') },
    'deleteTrainingRecord'
  )
}

export async function batchDeleteTrainingRecords(ids: string[]): Promise<{ deletedCount: number }> {
  return safeCall(
    () => doRequest<{ deletedCount: number }>('/training/records/batch', {
      method: 'DELETE',
      body: JSON.stringify({ ids })
    }),
    async () => { throw new Error('Mock not supported for batchDeleteTrainingRecords') },
    'batchDeleteTrainingRecords'
  )
}

export async function getTrainingStats(round?: number): Promise<TrainingStats> {
  const query = round !== undefined && round > 0 ? `?roundId=round-${round}` : ''
  return safeCall(
    () => doRequest<TrainingStats>(`/training/stats${query}`),
    async () => ({ totalPlayers: 0, totalCards: 0, totalDraws: 0, avgDraws: 0 } as any),
    'getTrainingStats'
  )
}

export async function clearUserTrainingRecords(userId: string, round?: number): Promise<void> {
  const roundStr = round !== undefined ? `round-${round}` : undefined
  return safeCall(
    () => doRequest<void>('/training/clear-user-records', {
      method: 'DELETE',
      body: JSON.stringify({ userId, round: roundStr, roundId: roundStr })
    }),
    async () => mockClearUserTrainingRecords(userId, round),
    'clearUserTrainingRecords'
  )
}

export async function autoCompleteAll(round?: number, batchMode?: 'random' | 'fill'): Promise<AutoCompleteResult> {
  return safeCall(
    () => doRequest<AutoCompleteResult>('/training/auto-complete-all', {
      method: 'POST',
      body: JSON.stringify({ round, batchMode })
    }),
    async () => mockAutoCompleteAll(round) as any,
    'autoCompleteAll'
  )
}

export async function autoCompleteUser(userId: string, round?: number): Promise<any> {
  return safeCall(
    () => doRequest<any>('/training/auto-complete', {
      method: 'POST',
      body: JSON.stringify({ userId, round })
    }),
    async () => mockAutoCompleteUser(userId, round) as any,
    'autoCompleteUser'
  )
}

// ================== 公演 ==================

export async function getPerformanceStarted(round: number): Promise<boolean> {
  return safeCall(
    async () => (await getPerformanceRoundStatus(`round-${round}`)).started,
    async () => (await import('./performanceService')).loadPerformanceStarted(`round-${round}`),
    'getPerformanceStarted'
  )
}

// 获取轮次公演状态（选手端用于判断显示哪个阶段）
export async function getPerformanceRoundStatus(roundId: string): Promise<{
  started: boolean
  settled: boolean
  released: boolean
  opened: boolean
  seasonStage: string | null
  generationMode: PerformanceGenerationMode
}> {
  return safeCall(
    () => doRequest<{
      started: boolean
      settled: boolean
      released: boolean
      opened: boolean
      seasonStage: string | null
      generationMode: PerformanceGenerationMode
    }>(`/performance/round-status?roundId=${roundId}`),
    async () => ({ started: false, settled: false, released: false, opened: false, seasonStage: null, generationMode: 'random' }),
    'getPerformanceRoundStatus'
  )
}

export function getRehearsalFilms(round: number, publishedOnly = false) {
  return doRequest<RehearsalFilmResponse>(`/performance/rehearsal-films?roundIndex=${round}${publishedOnly ? '&published=true' : ''}`)
}

// 管理员打开公演管理页面
export async function openPerformance(roundId: string): Promise<{ opened: boolean; started: boolean; generationMode: PerformanceGenerationMode }> {
  return safeCall(
    () => doRequest<{ opened: boolean; started: boolean; generationMode: PerformanceGenerationMode }>('/performance/open', { method: 'POST', body: JSON.stringify({ roundId }) }),
    async () => ({ opened: true, started: false, generationMode: 'random' }),
    'openPerformance'
  )
}

// 管理员揭晓某个团队（持久化揭晓状态，选手端逐步展示评审矩阵）
export async function revealTeam(roundId: string, teamId: string): Promise<any> {
  return safeCall(
    () => doRequest<any>('/performance/reveal-team', {
      method: 'POST',
      body: JSON.stringify({ roundId, teamId })
    }),
    async () => ({ success: true, data: { teamId } }),
    'revealTeam'
  )
}

// 管理员逐位揭晓队伍票数（hundreds/tens/units）
export async function revealVoteDigit(roundId: string, teamId: string, digit: 'hundreds' | 'tens' | 'units', revealed = true): Promise<any> {
  return doRequest<any>('/performance/reveal-vote-digit', {
    method: 'POST',
    body: JSON.stringify({ roundId, teamId, digit, revealed })
  })
}

// 获取已揭晓的团队列表（选手端据此展示评审矩阵）
type RevealedTeams = { revealedTeamIds: string[]; allRevealed: boolean; revealedCount: number; totalTeams: number; revealOrder?: string[]; matrixTeams: Array<{ teamId: string; teamName: string }> }

export async function getRevealedTeams(roundId: string): Promise<RevealedTeams> {
  return safeCall(
    () => doRequest<RevealedTeams>(`/performance/revealed-teams?roundId=${roundId}`),
    async () => ({ revealedTeamIds: [], allRevealed: false, revealedCount: 0, totalTeams: 0, matrixTeams: [] }),
    'getRevealedTeams'
  )
}

export async function setTeamMatrixVisibility(roundId: string, teamId: string, visible: boolean): Promise<void> {
  await doRequest('/performance/team-matrix-visibility', {
    method: 'POST', body: JSON.stringify({ roundId, teamId, visible })
  })
}

export async function savePerformanceRevealOrder(roundId: string, teamIds: string[]): Promise<{ teamIds: string[] }> {
  return doRequest<{ teamIds: string[] }>('/performance/reveal-order', {
    method: 'POST',
    body: JSON.stringify({ roundId, teamIds })
  })
}

export async function getPerformanceResults(round?: number): Promise<TeamResult[]> {
  return safeCall(
    async () => {
      const query = round !== undefined ? `?round=${round}` : ''
      return await doRequest<TeamResult[]>(`/performance${query}`)
    },
    mockGetPerfResults as any,
    'getPerformanceResults'
  )
}

export async function getPlayerScores(round?: number): Promise<PlayerResult[]> {
  return safeCall(
    async () => {
      const query = round !== undefined ? `?round=${round}` : ''
      return await doRequest<PlayerResult[]>(`/performance/players${query}`)
    },
    mockGetPlayerScores as any,
    'getPlayerScores'
  )
}

export async function getPerformanceStats(): Promise<PerformanceStats> {
  return safeCall(
    () => doRequest<PerformanceStats>('/performance/stats'),
    async () => { throw new Error('Mock not supported') },
    'getPerformanceStats'
  )
}

export async function getPerformanceConfig(): Promise<PerformanceConfig> {
  return safeCall(
    () => doRequest<PerformanceConfig>('/performance/config'),
    async () => ({ baseScore: 100, scoreMultiplier: 2, teamRandomMin: -10, teamRandomMax: 20, playerRandomMin: -5, playerRandomMax: 15, teamRankBonusBase: 0, teamRankBonusMultiplier: 0 }),
    'getPerformanceConfig'
  )
}

export async function updatePerformanceConfig(config: Partial<PerformanceConfig>): Promise<void> {
  return safeCall(
    () => doRequest<void>('/performance/config', {
      method: 'PUT',
      body: JSON.stringify(config)
    }),
    async () => {},
    'updatePerformanceConfig'
  )
}

export async function calculatePerformance(params: { roundId: string; round: number }): Promise<CalculatePerformanceResult> {
  return safeCall(
    () => doRequest<CalculatePerformanceResult>('/performance/calculate', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
    async () => { throw new Error('Mock not supported') },
    'calculatePerformance'
  )
}

export async function restartPerformance(roundId: string, resetPlayerResults: boolean, revision?: number): Promise<void> {
  await doRequest('/performance/restart', {
    method: 'POST',
    body: JSON.stringify({ roundId, resetPlayerResults, revision })
  })
}

export async function getPerformanceHistory(round?: number): Promise<PerformanceHistory[]> {
  return safeCall(
    () => {
      const query = round !== undefined ? `?round=${round}` : ''
      return doRequest<PerformanceHistory[]>(`/performance/history${query}`)
    },
    async () => [],
    'getPerformanceHistory'
  )
}

// ================== 发挥值管理 ==================

export async function playerGeneratePerformance(params: { roundId: string; playerId: string }): Promise<{ performanceValue: number }> {
  return safeCall(
    () => doRequest<{ performanceValue: number }>('/performance/player-generate', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
    async () => {
      // Mock: 随机 -10 ~ 20
      const value = Math.floor(Math.random() * 31) - 10
      return { performanceValue: value }
    },
    'playerGeneratePerformance'
  )
}

// 撤回发挥值：支持单个/批量/全部（不传 playerIds 表示全部）
export async function revokePlayerPerformance(roundId: string, playerIds?: string[]): Promise<{ deletedCount: number }> {
  return safeCall(
    () => doRequest<{ deletedCount: number }>('/performance/player-status', {
      method: 'DELETE',
      body: JSON.stringify({ roundId, playerIds: playerIds || [] })
    }),
    async () => ({ deletedCount: playerIds?.length || 0 }),
    'revokePlayerPerformance'
  )
}

export async function startPerformance(roundId: string, generationMode: PerformanceGenerationMode = 'random'): Promise<void> {
  return safeCall(
    () => doRequest<void>('/performance/start', {
      method: 'POST',
      body: JSON.stringify({ roundId, generationMode })
    }),
    async () => {
      // Mock: 持久化 started 状态，刷新页面后能恢复
      const { savePerformanceStarted } = await import('./performanceService')
      savePerformanceStarted(roundId, true)
    },
    'startPerformance'
  )
}

export async function savePerformancePlayerStatus(
  roundId: string,
  players: { playerId: string; performanceValue: number | null }[],
  onlyMissing = false,
): Promise<{ savedPlayerIds?: string[]; skippedPlayerIds?: string[] }> {
  // 保存必须真实写入后端（否则刷新后 onMounted 查不到已生成，导致可反复抽取）
  return doRequest('/performance/player-status/save', {
    method: 'POST',
    body: JSON.stringify({ roundId, players, onlyMissing })
  })
}

export async function getPlayerPerformanceStatus(roundId: string): Promise<{ started: boolean; generationMode: PerformanceGenerationMode; players: any[] }> {
  return safeCall(
    () => doRequest<{ started: boolean; generationMode: PerformanceGenerationMode; players: any[] }>(`/performance/player-status?roundId=${roundId}`),
    async () => {
      const { loadPlayerStatuses, loadPerformanceStarted } = await import('./performanceService')
      return { started: loadPerformanceStarted(roundId), generationMode: 'random', players: loadPlayerStatuses(roundId) }
    },
    'getPlayerPerformanceStatus'
  )
}

export async function setPerformanceGenerationMode(roundId: string, generationMode: PerformanceGenerationMode): Promise<void> {
  return safeCall(
    () => doRequest<void>('/performance/generation-mode', {
      method: 'POST',
      body: JSON.stringify({ roundId, generationMode })
    }),
    async () => {},
    'setPerformanceGenerationMode'
  )
}



export async function markSafeTeams(params: SafeTeamMarkRequest): Promise<void> {
  return safeCall(
    () => doRequest<void>('/performance/safe-teams', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
    async () => {},
    'markSafeTeams'
  )
}

export async function getSafeTeams(round?: number): Promise<SafeTeamMark[]> {
  return safeCall(
    () => {
      const query = round !== undefined ? `?round=${round}` : ''
      return doRequest<SafeTeamMark[]>(`/performance/safe-teams${query}`)
    },
    async () => [],
    'getSafeTeams'
  )
}

// ================== 大众评审投票 ==================

export async function generateAudienceVote(roundId: string): Promise<GenerateAudienceVoteResponse> {
  return safeCall(
    () => doRequest<GenerateAudienceVoteResponse>('/admin/audience-vote/generate', {
      method: 'POST',
      body: JSON.stringify({ roundId })
    }),
    async () => {
      const sessionId = `session-${Date.now()}`
      const totalAudience = 30
      const totalVotes = 0
      const rankings: any[] = []
      const finalWeights: any[] = []
      const voteKey = `luck_sim_audience_vote_${roundId}`
      localStorage.setItem(voteKey, JSON.stringify({ sessionId, totalAudience, totalVotes, rankings, weights: finalWeights }))
      return { success: true, sessionId, totalAudience, totalVotes, rankings, weights: finalWeights }
    },
    'generateAudienceVote'
  )
}

export async function getAudienceVoteRanking(roundId: string): Promise<AudienceVoteRankingResponse> {
  return safeCall(
    () => doRequest<AudienceVoteRankingResponse>(`/audience-vote/ranking?roundId=${roundId}`),
    async () => {
      const voteKey = `luck_sim_audience_vote_${roundId}`
      const stored = localStorage.getItem(voteKey)
      if (stored) {
        const data = JSON.parse(stored)
        return { success: true, totalVotes: data.totalVotes, totalAudience: data.totalAudience, rankings: data.rankings, weights: data.weights }
      }
      return { success: false, totalVotes: 0, totalAudience: 0, rankings: [], weights: [] }
    },
    'getAudienceVoteRanking'
  )
}

export function getAudienceReveal(roundId: string): Promise<AudienceRevealState> {
  return doRequest<AudienceRevealState>('/audience-vote/reveal?' + new URLSearchParams({ roundId }))
}

export function revealAudienceResults(roundId: string, action: AudienceRevealAction): Promise<AudienceRevealState> {
  return doRequest<AudienceRevealState>('/admin/audience-vote/reveal', {
    method: 'POST',
    body: JSON.stringify({ roundId, ...action })
  })
}

export async function getAudienceSeats(roundId: string): Promise<AudienceSeatsResponse> {
  return safeCall(
    () => doRequest<AudienceSeatsResponse>(`/admin/audience-vote/seats?roundId=${roundId}`),
    async () => ({ success: true, seats: [], totalSeats: 0 }),
    'getAudienceSeats'
  )
}

// 选手端查看评审席（不需要 admin 权限）
export async function getPlayerAudienceSeats(roundId: string): Promise<AudienceSeatsResponse> {
  return safeCall(
    () => doRequest<AudienceSeatsResponse>(`/audience-vote/player-seats?roundId=${roundId}`),
    async () => ({ success: true, seats: [], totalSeats: 0 }),
    'getPlayerAudienceSeats'
  )
}

// 选手端查看单个评审投票详情
export async function getPlayerAudienceSeatDetail(roundId: string, seatNumber: number): Promise<AudienceVoteDetailResponse> {
  return safeCall(
    () => doRequest<AudienceVoteDetailResponse>(`/audience-vote/player-seat/${seatNumber}?roundId=${roundId}`),
    async () => ({ success: true } as any),
    'getPlayerAudienceSeatDetail'
  )
}

export async function getAudienceVoteDetail(roundId: string, seatNumber: number): Promise<AudienceVoteDetailResponse> {
  return safeCall(
    () => doRequest<AudienceVoteDetailResponse>(`/admin/audience-vote/seat/${seatNumber}?roundId=${roundId}`),
    async () => ({ success: true, seat: null!, detail: null! } as any),
    'getAudienceVoteDetail'
  )
}

// 获取某支队伍的大众评审投票矩阵（管理员）
export async function getTeamAudienceMatrix(roundId: string, teamId: string): Promise<TeamAudienceMatrixResponse> {
  return safeCall(
    () => doRequest<TeamAudienceMatrixResponse>(`/admin/audience-vote/team-matrix?roundId=${roundId}&teamId=${teamId}`),
    async () => ({ success: true, totalSeats: 0, yesCount: 0, teamId, seats: [] }),
    'getTeamAudienceMatrix'
  )
}

// 选手端查看某团队的评审投票矩阵（不返回 yesCount 总数，只展示投票情况）
export async function getPlayerTeamAudienceMatrix(roundId: string, teamId: string): Promise<Omit<TeamAudienceMatrixResponse, 'yesCount'>> {
  return safeCall(
    () => doRequest<Omit<TeamAudienceMatrixResponse, 'yesCount'>>(`/audience-vote/player-team-matrix?roundId=${roundId}&teamId=${teamId}`),
    async () => ({ success: true, totalSeats: 0, teamId, seats: [] }),
    'getPlayerTeamAudienceMatrix'
  )
}

export async function saveAudienceVoteDetail(roundId: string, seatNumber: number, playerIds: string[]): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/admin/audience-vote/seat/${seatNumber}`, {
      method: 'PUT',
      body: JSON.stringify({ roundId, playerIds })
    }),
    async () => {},
    'saveAudienceVoteDetail'
  )
}

export async function clearAudienceVote(roundId: string): Promise<void> {
  return safeCall(
    () => doRequest<void>('/admin/audience-vote/', {
      method: 'DELETE',
      body: JSON.stringify({ roundId })
    }),
    async () => {
      localStorage.removeItem(`luck_sim_audience_vote_${roundId}`)
    },
    'clearAudienceVote'
  )
}

export async function releaseAudienceVote(roundId: string): Promise<any> {
  return safeCall(
    () => doRequest<any>('/admin/audience-vote/release', {
      method: 'POST',
      body: JSON.stringify({ roundId })
    }),
    async () => {
      const finalKey = `luck_sim_audience_final_${roundId}`
      const vote = JSON.parse(localStorage.getItem(`luck_sim_audience_vote_${roundId}`) || '{}')
      localStorage.setItem(finalKey, JSON.stringify({ rankings: vote.rankings || [], releasedAt: new Date().toISOString() }))
      return { success: true, released: true }
    },
    'releaseAudienceVote'
  )
}

export async function getAudienceFinalRanking(roundId: string): Promise<any> {
  return safeCall(
    () => doRequest<any>(`/audience-vote/final-ranking?roundId=${roundId}`),
    async () => {
      const finalKey = `luck_sim_audience_final_${roundId}`
      const stored = localStorage.getItem(finalKey)
      return stored ? JSON.parse(stored) : { rankings: [] }
    },
    'getAudienceFinalRanking'
  )
}

// ================== 淘汰 ==================

export async function getEliminationStats(round?: number): Promise<EliminationStats> {
  return safeCall(
    () => {
      const query = round !== undefined ? `?round=${round}` : ''
      return doRequest<EliminationStats>(`/elimination/stats${query}`)
    },
    async () => ({ totalPlayers: 0, eliminatedCount: 0, activeCount: 0, eliminationRate: 0, currentRound: 1, eliminatedList: [] }),
    'getEliminationStats'
  )
}

export async function getEliminationRecords(round?: number): Promise<EliminationRecord[]> {
  return safeCall(
    () => {
      const query = round !== undefined ? `?round=${round}` : ''
      return doRequest<EliminationRecord[]>(`/elimination${query}`)
    },
    async () => [],
    'getEliminationRecords'
  )
}

export async function getEliminationHistory(): Promise<EliminationRecord[]> {
  return safeCall(
    () => doRequest<EliminationRecord[]>('/elimination/history'),
    async () => [],
    'getEliminationHistory'
  )
}

export async function getRanking(round?: number): Promise<RankingListResponse> {
  return safeCall(
    () => {
      const query = round !== undefined ? `?round=${round}` : ''
      return doRequest<RankingListResponse>(`/elimination/ranking${query}`)
    },
    async () => ({ rankings: [] }),
    'getRanking'
  )
}

export async function getEliminationCandidates(round?: number): Promise<EliminationCandidate[]> {
  return safeCall(
    () => {
      const query = round !== undefined ? `?round=${round}` : ''
      return doRequest<EliminationCandidate[]>(`/elimination/candidates${query}`)
    },
    async () => [],
    'getEliminationCandidates'
  )
}

export async function manualEliminate(params: ManualEliminateParams): Promise<ManualEliminateResult> {
  return safeCall(
    () => doRequest<ManualEliminateResult>('/elimination/manual', {
      method: 'POST',
      body: JSON.stringify({ playerIds: params.userIds, reason: params.reason, round: params.round })
    }),
    async () => ({ round: params.round || 1, eliminatedList: [], eliminatedCount: 0, failedList: [], failedCount: 0 }),
    'manualEliminate'
  )
}

export async function restorePlayer(userId: string): Promise<RestoreResult> {
  return safeCall(
    () => doRequest<RestoreResult>(`/elimination/restore/${userId}`, { method: 'POST' }),
    async () => ({ userId, name: '', status: 'active' }),
    'restorePlayer'
  )
}

// ================== 危险名单与 PK 淘汰 ==================

export async function confirmDangerList(params: ConfirmDangerParams): Promise<{ roundIndex: number; confirmedPlayerIds: string[]; queue: DangerQueueEntry[] }> {
  return safeCall(
    () => doRequest('/elimination/danger/confirm', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
    async () => ({ roundIndex: params.round, confirmedPlayerIds: params.playerIds, queue: [] }),
    'confirmDangerList'
  )
}

export async function getDangerStatus(round?: number): Promise<DangerStatus> {
  return safeCall(
    () => {
      const query = round !== undefined ? `?round=${round}` : ''
      return doRequest<DangerStatus>(`/elimination/danger${query}`)
    },
    async () => ({ roundIndex: round || 1, confirmed: false, playerIds: [], queue: [] }),
    'getDangerStatus'
  )
}

export async function getPkQueue(round?: number): Promise<DangerQueueEntry[]> {
  return safeCall(
    () => {
      const query = round !== undefined ? `?round=${round}` : ''
      return doRequest<DangerQueueEntry[]>(`/elimination/pk/queue${query}`)
    },
    async () => [],
    'getPkQueue'
  )
}

export async function proposePk(params: ProposePkParams): Promise<EliminationPk> {
  return safeCall(
    () => doRequest<EliminationPk>('/elimination/pk/propose', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
    async () => { throw new Error('PK 申请仅在连接后端时可用') },
    'proposePk'
  )
}

export async function startPk(params: StartPkParams): Promise<EliminationPk> {
  return safeCall(
    () => doRequest<EliminationPk>('/elimination/pk/start', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
    async () => ({ id: '', roundId: '', roundIndex: params.round, pkIndex: 1, attribute: params.attribute || null, challengerId: params.challengerId || '', players: [], queueBefore: [], queueAfter: [], status: 'voting', createdAt: '', updatedAt: '' }),
    'startPk'
  )
}

export async function generatePkVotes(pkId: string): Promise<EliminationPk> {
  return safeCall(
    () => doRequest<EliminationPk>(`/elimination/pk/${pkId}/vote`, { method: 'POST' }),
    async () => { throw new Error('PK 投票仅在连接后端时可用') },
    'generatePkVotes'
  )
}

// 逐位揭晓 PK 得票（百/十/个）
export async function revealPkVoteDigit(pkId: string, playerId: string, digit: 'hundreds' | 'tens' | 'units', revealed = true): Promise<any> {
  return doRequest<any>('/elimination/pk/reveal-digit', {
    method: 'POST',
    body: JSON.stringify({ pkId, playerId, digit, revealed })
  })
}

// 撤回（删除）一场 PK
export async function revokePk(pkId: string): Promise<any> {
  return doRequest<any>(`/elimination/pk/${pkId}/revoke`, { method: 'POST' })
}

// 手动调整危险名单顺序
export async function reorderDangerList(round: number, orderedPlayerIds: string[]): Promise<any> {
  return doRequest<any>('/elimination/danger/reorder', { method: 'POST', body: JSON.stringify({ round, orderedPlayerIds }) })
}

// 调整每场 PK 人数（2~10）
export async function setPkSize(round: number, pkSize: number): Promise<DangerStatus> {
  return doRequest<DangerStatus>('/elimination/danger/pk-size', { method: 'POST', body: JSON.stringify({ round, pkSize }) })
}

export async function getPkDetail(pkId: string): Promise<EliminationPk> {  return safeCall(
    () => doRequest<EliminationPk>(`/elimination/pk/${pkId}`),
    async () => { throw new Error('PK 详情仅在连接后端时可用') },
    'getPkDetail'
  )
}

export async function getPkHistory(round?: number): Promise<EliminationPk[]> {
  return safeCall(
    () => {
      const query = round !== undefined ? `?round=${round}` : ''
      return doRequest<EliminationPk[]>(`/elimination/pk/history${query}`)
    },
    async () => [],
    'getPkHistory'
  )
}

export async function resolvePk(pkId: string, decisions: Record<string, 'safe' | 'pending' | 'eliminated'>): Promise<ResolvePkResult> {
  return safeCall(
    () => doRequest<ResolvePkResult>(`/elimination/pk/${pkId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ decisions })
    }),
    async () => { throw new Error('PK 裁定仅在连接后端时可用') },
    'resolvePk'
  )
}

export async function stopElimination(round: number): Promise<{ roundIndex: number; stopped: boolean; message: string }> {
  return safeCall(
    () => doRequest('/elimination/stop', {
      method: 'POST',
      body: JSON.stringify({ round })
    }),
    async () => ({ roundIndex: round, stopped: true, message: '淘汰环节已结束' }),
    'stopElimination'
  )
}

// ================== 日志 ==================

export async function getLogs(): Promise<OperationLog[]> {
  return safeCall(
    () => doRequest<OperationLog[]>('/logs'),
    mockGetLogs,
    'getLogs'
  )
}

// 操作日志服务端分页（只返回当前页）
export async function getLogsPaged(params: { page: number; pageSize: number; keyword?: string }): Promise<{ list: OperationLog[]; total: number }> {
  const query = new URLSearchParams()
  query.set('page', String(params.page))
  query.set('pageSize', String(params.pageSize))
  if (params.keyword) query.set('keyword', params.keyword)
  const res = await doRequest<any>(`/logs?${query.toString()}`)
  return { list: res?.list || [], total: res?.total || 0 }
}

export function getAccessAudit(params: { page: number; pageSize: number; keyword: string; category: string; result: string }) {
  const query = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) })
  if (params.keyword) query.set('keyword', params.keyword)
  if (params.category) query.set('category', params.category)
  if (params.result) query.set('result', params.result)
  return doRequest<{ list: AccessAuditEntry[]; total: number }>(`/logs/access?${query}`)
}

export async function recordPageVisit(path: string) {
  if (getToken()?.startsWith('mock-token-')) return
  await doRequest('/logs/page-visit', {
    method: 'POST', body: JSON.stringify({ path: path.replace(/\/+$/, '') }), keepalive: true
  })
}

export async function addLogAPI(log: Omit<OperationLog, 'id' | 'createdAt'>): Promise<void> {
  return safeCall(
    async () => {
      await doRequest<void>('/logs', { method: 'POST', body: JSON.stringify(log) })
    },
    async () => { mockAddLog(log) },
    'addLog'
  )
}

// ================== 聊天 ==================

export async function getChatMessages(params?: { page?: number; pageSize?: number; keyword?: string }): Promise<{ list: any[]; total: number; page: number; pageSize: number; disabled?: boolean }> {
  return safeCall(
    async () => {
      const query = new URLSearchParams()
      if (params?.page) query.append('page', String(params.page))
      if (params?.pageSize) query.append('pageSize', String(params.pageSize))
      if (params?.keyword) query.append('keyword', params.keyword)
      const qs = query.toString()
      const res = await doRequest<any>(`/chat/messages${qs ? '?' + qs : ''}`)
      return {
        list: res?.list || [],
        total: res?.total || 0,
        page: res?.page || params?.page || 1,
        pageSize: res?.pageSize || params?.pageSize || 50,
        disabled: Boolean(res?.disabled)
      }
    },
    async () => ({ list: [], total: 0, page: 1, pageSize: params?.pageSize || 50, disabled: false }),
    'getChatMessages'
  )
}

export async function getChatConfig(): Promise<{ enabled: boolean }> {
  return safeCall(
    async () => {
      const res = await doRequest<any>('/chat/config')
      return { enabled: res?.enabled !== false }
    },
    async () => ({ enabled: true }),
    'getChatConfig'
  )
}

export async function updateChatConfig(enabled: boolean): Promise<{ enabled: boolean }> {
  return safeCall(
    async () => {
      const res = await doRequest<any>('/chat/config', {
        method: 'PUT',
        body: JSON.stringify({ enabled })
      })
      return { enabled: res?.enabled !== false }
    },
    async () => ({ enabled }),
    'updateChatConfig'
  )
}

export async function sendChatMessage(content: string): Promise<any> {
  return safeCall(
    () => doRequest('/chat/messages', { method: 'POST', body: JSON.stringify({ content }) }),
    async () => ({ id: 'mock-' + Date.now(), content, createdAt: new Date().toISOString() }),
    'sendChatMessage'
  )
}

export async function deleteChatMessage(id: string): Promise<void> {
  return safeCall(
    () => doRequest<void>(`/chat/messages/${id}`, { method: 'DELETE' }),
    async () => {},
    'deleteChatMessage'
  )
}

export async function clearChatMessages(): Promise<void> {
  return safeCall(
    () => doRequest<void>('/chat/messages', { method: 'DELETE' }),
    async () => {},
    'clearChatMessages'
  )
}

export async function getUnreadChatCount(since?: string): Promise<number> {
  return safeCall(
    async () => {
      const qs = since ? `?since=${encodeURIComponent(since)}` : ''
      const res = await doRequest<any>(`/chat/messages/unread-count${qs}`)
      return Number(res?.count ?? res ?? 0)
    },
    async () => 0,
    'getUnreadChatCount'
  )
}
