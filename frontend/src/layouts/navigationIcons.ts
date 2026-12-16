import {
  ActivityIcon, CalendarIcon, ChartBarIcon, ChatIcon, DashboardIcon, FlagIcon,
  LayersIcon, MusicIcon, PlayCircleIcon, SettingIcon, TaskIcon, TimeIcon,
  UserCircleIcon, UsergroupIcon, ViewListIcon,
} from 'tdesign-icons-vue-next'

const icons: Record<string, typeof DashboardIcon> = {
  home: DashboardIcon, dashboard: DashboardIcon, profile: UserCircleIcon,
  chat: ChatIcon, history: TimeIcon, logs: TimeIcon, stage: CalendarIcon,
  players: UsergroupIcon, teams: UsergroupIcon, team: UsergroupIcon,
  teaming: UsergroupIcon, 'free-team': UsergroupIcon,
  songs: MusicIcon, song_select: MusicIcon, 'song-selection': MusicIcon, 'song-group': MusicIcon, 'song-difficulty': ChartBarIcon,
  training: LayersIcon, 'training-cards': LayersIcon, 'training-records': ViewListIcon,
  preparation: TaskIcon, concurrent: ActivityIcon, captain: FlagIcon, captain_vote: FlagIcon,
  captain_choice: FlagIcon, 'captain-choice': FlagIcon, 'captain-draft': FlagIcon,
  performance: PlayCircleIcon, 'opening-stage': PlayCircleIcon, performance_draw: ActivityIcon, 'performance-draw': ActivityIcon,
  ranking: ChartBarIcon, 'audience-vote': ChartBarIcon, danger_confirm: FlagIcon, elimination: FlagIcon,
  'rating-mechanisms': SettingIcon,
}

export function navigationIcon(location: string) {
  const key = location.slice(location.lastIndexOf('/') + 1)
  return icons[key] ?? SettingIcon
}
