import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

test('a focused but hidden browser client does not silence device alerts', async () => {
  const source = await readFile(new URL('../public/notification-worker.js', import.meta.url), 'utf8')
  let push
  let notification
  const client = { focused: true, visibilityState: 'hidden' }
  const self = {
    location: { origin: 'https://example.test' },
    clients: { matchAll: async () => [client] },
    registration: {
      async showNotification(title, options) { notification = { title, ...options } }
    },
    addEventListener(type, handler) { if (type === 'push') push = handler }
  }
  runInNewContext(source, { self, URL })
  const notice = {
    id: 'one', title: '赛程提醒', body: '新阶段已开始',
    path: '/games/demo/player/home', category: 'stage'
  }

  async function send(overrides = {}) {
    let delivery
    push({
      data: { json: () => ({ ...notice, ...overrides }) },
      waitUntil(result) { delivery = result }
    })
    await delivery
    return notification.silent
  }

  assert.equal(await send(), false)
  assert.equal(notification.body, '新阶段已开始')
  assert.equal(await send({ silent: true }), true)
  client.visibilityState = 'visible'
  assert.equal(await send(), true)
  assert.equal(await send({ category: 'test' }), false)
})
