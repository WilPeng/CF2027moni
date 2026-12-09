import { onScopeDispose, watch } from 'vue'
import { useSfRealtimeStore } from '../stores/sfRealtimeStore'

/**
 * 订阅全局实时广播：任意与当前页面相关的写操作成功后触发回调（用于免刷新刷新）。
 *
 * @param fn 回调
 * @param matcher 可选：仅当被写入的接口路径匹配时才触发。支持字符串（includes）、正则、或函数。
 * @param delay 去抖毫秒数（默认 350ms），避免连续写入导致密集刷新。
 */
export function useSfRefresh(
  fn: () => void | Promise<void>,
  matcher?: string | RegExp | ((path: string) => boolean),
  delay = 350
) {
  const store = useSfRealtimeStore()

  const test = (path: string): boolean => {
    if (!matcher) return true
    if (typeof matcher === 'string') return matcher.split('|').some(part => part && path.includes(part))
    if (matcher instanceof RegExp) {
      matcher.lastIndex = 0
      return matcher.test(path)
    }
    return matcher(path)
  }

  let timer: number | undefined
  let loading = false
  let pending = false
  let disposed = false

  function schedule() {
    if (disposed || timer !== undefined || loading) return
    timer = window.setTimeout(async () => {
      timer = undefined
      pending = false
      loading = true
      try {
        await fn()
      } catch (error) {
        console.warn('实时刷新失败', error)
      } finally {
        loading = false
        if (pending) schedule()
      }
    }, delay)
  }

  watch(() => store.tick, () => {
    if (!test(store.lastPath || '')) return
    pending = true
    schedule()
  }, { flush: 'sync' })

  onScopeDispose(() => {
    disposed = true
    if (timer !== undefined) window.clearTimeout(timer)
  })
}
