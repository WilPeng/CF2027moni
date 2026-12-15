self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

function getTarget(path) {
  const target = new URL(path, self.location.origin)
  return target.origin === self.location.origin && target.pathname.startsWith('/games/')
    ? target : new URL('/', self.location.origin)
}

self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let notice
    try { notice = event.data?.json() } catch { return }
    if (!notice?.title) return
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    // The active page plays the custom sound. The OS controls audio in the background.
    const pageFocused = notice.category !== 'test' &&
      windows.some(client => client.focused && client.visibilityState === 'visible')
    await self.registration.showNotification(notice.title, {
      body: notice.body,
      icon: '/notification-icon-192.png',
      tag: ['chat', 'teamChat'].includes(notice.category) ? notice.category : notice.id,
      silent: Boolean(notice.silent || pageFocused),
      data: { path: getTarget(notice.path).href }
    })
  })())
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil((async () => {
    const target = getTarget(event.notification.data?.path || '/')
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const exact = windows.find(client => client.url === target.href)
    if (exact) return exact.focus()
    const game = target.pathname.split('/').slice(0, 3).join('/')
    const sameGame = windows.find(client => new URL(client.url).pathname.startsWith(`${game}/`))
    if (sameGame) {
      const navigated = await sameGame.navigate(target.href).catch(() => null)
      if (navigated) return navigated.focus()
    }
    return self.clients.openWindow(target.href)
  })())
})
