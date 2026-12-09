import { watch } from 'vue'

export function useRevealRefresh(nextRevealAt: () => number | null | undefined, refresh: () => void | Promise<void>) {
  watch(nextRevealAt, (timestamp, _, onCleanup) => {
    if (timestamp == null) return
    const timer = window.setTimeout(refresh, Math.max(0, timestamp - Date.now()) + 40)
    onCleanup(() => window.clearTimeout(timer))
  }, { immediate: true })
}
