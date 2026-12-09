import { doRequest } from './api'

export interface StageImage {
  image: string
  mime: string
}

export interface StagePhoto {
  teamName: string
  songName: string | null
  songId: string | null
  reason: string | null
  photo: StageImage | null
}

function stagePhotoPath(teamId: string, roundId: string) {
  return `/teams/${encodeURIComponent(teamId)}/stage-photo?${new URLSearchParams({ roundId })}`
}

export function getStagePhoto(teamId: string, roundId: string) {
  return doRequest<StagePhoto>(stagePhotoPath(teamId, roundId))
}

export function uploadStagePhoto(teamId: string, roundId: string, songId: string, file: File) {
  const form = new FormData()
  form.append('image', file)
  form.append('songId', songId)
  return doRequest<StageImage>(stagePhotoPath(teamId, roundId), { method: 'PUT', body: form })
}

export function getRehearsalStagePhoto(teamId: string, roundId: string, publishedOnly?: boolean) {
  const query = new URLSearchParams({ roundId })
  if (publishedOnly) query.set('published', 'true')
  return doRequest<StageImage | null>(`/performance/rehearsal-films/stage-photo/${encodeURIComponent(teamId)}?${query}`)
}
