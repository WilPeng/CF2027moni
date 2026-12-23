import { createRouter, createWebHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'
import { useAuthStore } from '../stores/authStore'
import { DEFAULT_GAME_ID, getGameById } from '../config/games'
import { recordPageVisit } from '../services/api'

const routes: RouteRecordRaw[] = [
  // ===== 登录页 =====
  {
    path: '/games/:gameId/login',
    name: 'Login',
    component: () => import('../views/auth/LoginView.vue')
  },
  // ===== 乘风2027 选手端 =====
  {
    path: '/games/shengfeng2027/player',
    name: 'Player',
    redirect: () => '/games/shengfeng2027/player/home',
    meta: { requiresPlayer: true, gameId: 'shengfeng2027' },
    component: () => import('../layouts/PlayerLayout.vue'),
    children: [
      { path: 'home', name: 'PlayerHome', component: () => import('../views/player/PlayerHomeView.vue') },
      { path: 'opening-stage', name: 'PlayerOpeningStage', component: () => import('../views/OpeningStageView.vue') },
      { path: 'profile', name: 'PlayerProfile', component: () => import('../views/player/PlayerProfileView.vue') },
      { path: 'chat', name: 'PlayerChat', component: () => import('../views/player/PlayerChatView.vue') },
      { path: 'history', name: 'PlayerHistory', component: () => import('../views/player/PlayerHistoryView.vue') },
      { path: 'round/:round/preparation', name: 'PlayerPreparation', component: () => import('../views/player/PlayerPreparationView.vue') },
      { path: 'round/:round/captain', name: 'PlayerCaptain', component: () => import('../views/player/PlayerCaptainView.vue') },
      { path: 'round/:round/concurrent', name: 'PlayerConcurrent', component: () => import('../views/player/PlayerConcurrentView.vue') },
      { path: 'round/:round/performance-draw', name: 'PlayerPerformanceDraw', component: () => import('../views/player/PlayerPerformanceDrawView.vue') },
      {
        path: 'round/:round',
        component: () => import('../views/player/PlayerTeamWorkspace.vue'),
        children: [
          { path: 'team', name: 'PlayerTeam', component: () => import('../views/player/PlayerTeamView.vue') },
          { path: 'free-team', name: 'PlayerFreeTeam', component: () => import('../views/player/PlayerFreeTeamView.vue') },
          { path: 'song-group', name: 'PlayerSongGroup', component: () => import('../views/player/PlayerSongGroupView.vue') },
          { path: 'captain-choice', name: 'PlayerCaptainChoice', component: () => import('../views/player/PlayerCaptainChoiceView.vue') },
          { path: 'captain-draft', name: 'PlayerCaptainDraft', component: () => import('../views/player/PlayerCaptainDraftView.vue') },
          { path: 'recruitment', name: 'PlayerRecruitment', component: () => import('../views/player/PlayerRecruitmentView.vue') }
        ]
      },
      { path: 'round/:round/song-selection', name: 'PlayerSongSelection', component: () => import('../views/player/PlayerSongSelectionView.vue') },
      { path: 'round/:round/training', name: 'PlayerTraining', component: () => import('../views/player/PlayerTrainingView.vue') },
      { path: 'round/:round/performance', name: 'PlayerPerformance', component: () => import('../views/player/PlayerPerformanceView.vue') },
      { path: 'round/:round/elimination', name: 'PlayerElimination', component: () => import('../views/player/PlayerEliminationView.vue') }
    ]
  },
  // ===== 乘风2027 管理端 =====
  {
    path: '/games/shengfeng2027/admin',
    name: 'Admin',
    redirect: () => '/games/shengfeng2027/admin/dashboard',
    meta: { requiresAdmin: true, gameId: 'shengfeng2027' },
    component: () => import('../layouts/AdminLayout.vue'),
    children: [
      { path: 'dashboard', name: 'AdminDashboard', component: () => import('../views/admin/AdminDashboardView.vue') },
      { path: 'opening-stage', name: 'AdminOpeningStage', component: () => import('../views/OpeningStageView.vue'), props: { admin: true } },
      { path: 'players', name: 'AdminPlayers', component: () => import('../views/admin/AdminPlayerView.vue') },
      { path: 'stage', name: 'AdminStage', component: () => import('../views/admin/AdminStageView.vue') },
      { path: 'performance-rounds', redirect: { name: 'AdminStage' } },
      { path: 'teams', name: 'AdminTeams', component: () => import('../views/admin/AdminTeamView.vue') },
      { path: 'rating-mechanisms', name: 'AdminRatingMechanisms', component: () => import('../views/admin/AdminRatingMechanismView.vue') },
      { path: 'songs', name: 'AdminSongs', component: () => import('../views/admin/AdminSongManageView.vue') },
      { path: 'training-cards', name: 'AdminTrainingCards', component: () => import('../views/admin/AdminTrainingCardManageView.vue') },
      { path: 'training-records', name: 'AdminTrainingRecords', component: () => import('../views/admin/AdminTrainingRecordView.vue') },
      { path: 'performance', name: 'AdminPerformance', component: () => import('../views/admin/AdminPerformanceView.vue') },
      { path: 'audience-vote', name: 'AdminAudienceVote', component: () => import('../views/admin/AudienceVoteView.vue') },
      { path: 'elimination', name: 'AdminElimination', component: () => import('../views/admin/AdminEliminationView.vue') },
      { path: 'ranking', name: 'AdminRanking', component: () => import('../views/admin/AdminRankingView.vue') },
      { path: 'logs', name: 'AdminLogs', component: () => import('../views/admin/AdminLogView.vue') },
      { path: 'chat', name: 'AdminChat', component: () => import('../views/ChatView.vue') },
      { path: 'round/:round/preparation', name: 'AdminRoundPreparation', component: () => import('../views/admin/AdminPreparationView.vue') },
      { path: 'round/:round/captain_vote', name: 'AdminRoundCaptain', component: () => import('../views/admin/AdminCaptainView.vue') },
      { path: 'round/:round/concurrent', name: 'AdminRoundConcurrent', component: () => import('../views/admin/AdminConcurrentView.vue') },
      { path: 'round/:round/teaming', name: 'AdminRoundTeam', component: () => import('../views/admin/AdminTeamView.vue') },
      { path: 'round/:round/song-group', name: 'AdminRoundSongGroup', component: () => import('../views/admin/AdminSongGroupView.vue') },
      { path: 'round/:round/captain-choice', name: 'AdminRoundCaptainChoice', component: () => import('../views/admin/AdminCaptainChoiceView.vue') },
      { path: 'round/:round/song_select', name: 'AdminRoundSong', component: () => import('../views/admin/AdminSongView.vue') },
      { path: 'round/:round/show-lineup', name: 'AdminRoundShowLineup', component: () => import('../views/admin/AdminShowLineupView.vue') },
      { path: 'round/:round/song-difficulty', name: 'AdminRoundSongDifficulty', component: () => import('../views/admin/AdminSongDifficultyView.vue') },
      { path: 'round/:round/training', name: 'AdminRoundTraining', component: () => import('../views/admin/AdminTrainingCardView.vue') },
      { path: 'round/:round/performance_draw', name: 'AdminRoundPerformanceDraw', component: () => import('../views/admin/AdminPerformanceDrawView.vue') },
      { path: 'round/:round/performance', name: 'AdminRoundPerformance', component: () => import('../views/admin/AdminPerformanceView.vue') },
      { path: 'round/:round/danger_confirm', name: 'AdminRoundDangerConfirm', component: () => import('../views/admin/AdminDangerConfirmView.vue') },
      { path: 'round/:round/elimination', name: 'AdminRoundElimination', component: () => import('../views/admin/AdminEliminationView.vue') }
    ]
  },
  // ===== 默认重定向 =====
  {
    path: '/',
    redirect: `/games/${DEFAULT_GAME_ID}/login`
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: `/games/${DEFAULT_GAME_ID}/login`
  }
]

const router = createRouter({
  history: createWebHistory(),
  routes
})

router.beforeEach(async (to) => {
  const authStore = useAuthStore()
  const gameId = String(to.meta.gameId || to.params.gameId || DEFAULT_GAME_ID)
  if (!getGameById(gameId)) return { name: 'Login', params: { gameId: DEFAULT_GAME_ID } }

  if (gameId !== authStore.currentGameId) {
    authStore.setCurrentGameId(gameId)
  }

  // 登录页直接放行
  if (to.name === 'Login') return true

  if (!authStore.isLoggedIn) {
    await authStore.restoreSession()
  }

  // 未登录 → 跳登录页
  if (!authStore.isLoggedIn) {
    return { name: 'Login', params: { gameId }, query: { redirect: to.fullPath } }
  }

  if (to.meta.requiresAdmin) {
    if (authStore.isAdmin) return true
    return authStore.getDefaultRedirectPath()
  } else if (to.meta.requiresPlayer) {
    if (authStore.isPlayer) return true
    return authStore.getDefaultRedirectPath()
  }

  return true
})

// ===== 浏览器标题与图标 =====
export function applyGamePageMeta(_gameId: string | undefined, stageName?: string) {
  const base = '乘风2027'
  document.title = stageName ? `${base} · ${stageName}` : base
}

router.afterEach((to, from, failure) => {
  applyGamePageMeta('shengfeng2027')
  if (!failure && to.name && to.path !== from.path) {
    void recordPageVisit(to.path).catch(() => undefined)
  }
})

export default router
