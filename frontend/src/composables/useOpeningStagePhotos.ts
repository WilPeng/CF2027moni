import { onBeforeUnmount, shallowReactive, watch, type ObjectDirective } from 'vue'
import { getOpeningPhoto, type OpeningStage } from '../services/openingStageService'

const matrixRequestLimit = 2
const offscreenCacheSize = 6

export function useOpeningStagePhotos(getStage: () => OpeningStage | null) {
  const images = shallowReactive(new Map<string, string>())
  const visible = new Set<string>()
  const requests = new Map<string, AbortController>()
  const failed = new Set<string>()
  const targets = new WeakMap<Element, string>()
  let revealed = new Set<string>()
  let onStage: string[] = []
  let matrixOpen = true

  function release(id: string) {
    const url = images.get(id)
    if (url) URL.revokeObjectURL(url)
    images.delete(id)
  }

  function syncPhotos() {
    const matrix = matrixOpen ? [...visible].filter(id => revealed.has(id)) : []
    const wanted = new Set([...onStage, ...matrix])
    const offscreen = [...images.keys()].filter(id => !wanted.has(id))
    for (const id of offscreen.slice(0, Math.max(0, offscreen.length - offscreenCacheSize))) release(id)

    let matrixRequests = [...requests.keys()].filter(id => !onStage.includes(id)).length
    for (const id of wanted) {
      if (images.has(id) || requests.has(id) || failed.has(id)) continue
      if (!onStage.includes(id)) {
        if (matrixRequests >= matrixRequestLimit) break
        matrixRequests++
      }
      void loadPhoto(id)
    }
  }

  async function loadPhoto(id: string) {
    const request = new AbortController()
    requests.set(id, request)
    try {
      const image = await getOpeningPhoto(id, request.signal)
      if (request.signal.aborted) return
      if (image) images.set(id, URL.createObjectURL(image))
      else failed.add(id)
    } catch {
      if (!request.signal.aborted) failed.add(id)
    } finally {
      if (requests.get(id) === request) {
        requests.delete(id)
        syncPhotos()
      }
    }
  }

  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    for (const entry of entries) {
      const id = targets.get(entry.target)
      if (!id) continue
      if (entry.isIntersecting) visible.add(id)
      else visible.delete(id)
    }
    syncPhotos()
  })

  const vPhotoCard: ObjectDirective<HTMLElement, string> = {
    mounted(element, { value: id }) {
      targets.set(element, id)
      if (observer) observer.observe(element)
      else visible.add(id)
    },
    beforeUnmount(element, { value: id }) {
      observer?.unobserve(element)
      targets.delete(element)
      visible.delete(id)
    }
  }

  function updateMatrixVisibility(event: Event) {
    matrixOpen = (event.currentTarget as HTMLDetailsElement).open
    syncPhotos()
  }

  watch(getStage, stage => {
    revealed = new Set(stage?.cards?.filter(card => card.name).map(card => card.id))
    onStage = [stage?.active?.left, stage?.active?.right].filter((id): id is string => !!id && revealed.has(id))
    failed.clear()
    for (const [id, request] of requests) {
      if (revealed.has(id)) continue
      requests.delete(id)
      request.abort()
    }
    for (const id of images.keys()) if (!revealed.has(id)) release(id)
    syncPhotos()
  }, { flush: 'post' })

  onBeforeUnmount(() => {
    observer?.disconnect()
    for (const request of requests.values()) request.abort()
    requests.clear()
    for (const id of images.keys()) release(id)
  })

  return { images, vPhotoCard, updateMatrixVisibility }
}
