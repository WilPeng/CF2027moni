import { doRequest } from './api'
import type { RehearsalFilm } from '../types/performance'

type AdminFilmScene = RehearsalFilm['scenes'][number] & {
  source: { id: string; theme: string; conditions: string[] }
}

export type AdminRehearsalFilm = Omit<RehearsalFilm, 'scenes'> & { scenes: AdminFilmScene[] }

export interface AdminRehearsalPreview {
  teamShowEnabled: boolean
  films: AdminRehearsalFilm[]
}

export interface RehearsalLibraryPage {
  categories: { value: string; label: string }[]
  total: number
  libraryTotal: number
  page: number
  pageSize: number
  items: {
    id: string
    categoryLabel: string
    castLabel: string
    theme: string
    text: string
    conditions: string[]
  }[]
}

export function getAdminRehearsalPreview(roundId: string) {
  const query = new URLSearchParams({ roundId })
  return doRequest<AdminRehearsalPreview>(`/performance/rehearsal-films/admin-preview?${query}`)
}

export function getRehearsalLibraryPage(filters: { page: number; keyword: string; category: string; scope: string }) {
  const query = new URLSearchParams({ ...filters, page: String(filters.page) })
  return doRequest<RehearsalLibraryPage>(`/performance/rehearsal-films/library?${query}`)
}
