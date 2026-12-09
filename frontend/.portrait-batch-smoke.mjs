import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const profile = await mkdtemp(join(tmpdir(), 'portrait-batch-browser-'))
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-networking',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'
], { windowsHide: true, stdio: 'ignore' })
let ws
async function until(get, description, ms = 15000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const result = await get()
    if (result) return result
    await delay(80)
  }
  throw new Error(description)
}

try {
  const port = await until(async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0], 'Chrome did not launch')
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })
  let nextId = 0
  const pending = new Map()
  const uncaught = []
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.method === 'Runtime.exceptionThrown') {
      uncaught.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text)
    }
    if (!pending.has(message.id)) return
    const { resolve, reject } = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) reject(message.error)
    else resolve(message.result)
  })
  function cdp(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++nextId
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async function run(expression) {
    const reply = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || expression)
    return reply.result.value
  }
  await cdp('Page.enable')
  await cdp('Runtime.enable')
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `(${function setup() {
    sessionStorage.setItem('shengfeng2027_token', 'portrait-batch-test-token')
    const originalFetch = window.fetch
    const contestant = (id, name, role = 'player') => ({ id, name, role, attributes: { vocal: 10, dance: 10, charm: 10 } })
    const players = [contestant('p-a', '月白'), contestant('p-b', '青羽', 'captain'), contestant('p-c', '明兰')]
    window.uploads = []
    window.fetch = async (input, options) => {
      const { pathname } = new URL(input, location.href)
      const base = '/api/shengfeng2027'
      if (!pathname.startsWith(base)) return originalFetch(input, options)
      const json = (data, status = 200) => Response.json(data, { status })
      const path = pathname.slice(base.length)
      if (path === '/auth/me') return json({ data: contestant('admin', '管理员', 'admin') })
      if (path === '/users') return json({ data: { list: players, page: 1, total: players.length, pageSize: 1000 } })
      if (path === '/login-accounts') return json({ data: [] })
      if (path.startsWith('/audience-vote/reveal-portrait/') && options.method === 'PUT') {
        const id = path.split('/').at(-1)
        const file = options.body.get('image')
        window.uploads.push([id, file.name, options.headers.Authorization])
        if (id === 'p-b' && window.uploads.filter(([id]) => id === 'p-b').length === 1) {
          return json({ success: false, error: '暂时无法保存' }, 500)
        }
        return json({ success: true })
      }
      return json({ data: null })
    }
    window.byText = (selector, label) => [...document.querySelectorAll(selector)].find(el =>
      el.getClientRects().length && el.textContent.trim() === label)
    window.addTestFiles = () => {
      const transfer = new DataTransfer()
      const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2cAAAAASUVORK5CYII='), c => c.charCodeAt(0))
      for (const name of ['一.png', '二.png', '三.png']) transfer.items.add(new File([bytes], name, { type: 'image/png' }))
      transfer.items.add(new File(['no'], '无效.gif', { type: 'image/gif' }))
      const input = document.querySelector('input[type=file][multiple]')
      input.files = transfer.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }
    window.searchPlayer = (index, query) => {
      const input = document.querySelectorAll('.batch-row .t-select input')[index]
      input.click()
      input.value = query
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }})()` })
  const wait = (expression, description) => until(() => run(expression), description)
  const hasText = (selector, label) => `Boolean(byText(${JSON.stringify(selector)}, ${JSON.stringify(label)}))`
  const clickText = (selector, label) => run(`byText(${JSON.stringify(selector)}, ${JSON.stringify(label)}).click()`)
  await cdp('Page.navigate', { url: 'http://127.0.0.1:5183/games/shengfeng2027/admin/players' })
  await wait(`Boolean(byText('button', '批量上传公示照')?.matches(':enabled'))`, 'Missing batch entry')
  await clickText('button', '批量上传公示照')
  await wait(`Boolean(document.querySelector('input[type=file][multiple]'))`, 'Missing file input')
  await run('addTestFiles()')
  await wait(`document.querySelectorAll('.batch-row img').length === 3 && document.querySelector('.file-errors')?.textContent.includes('无效.gif')`, 'Files did not produce previews and validation')
  assert.equal(await run(`byText('.t-dialog button', '保存').disabled`), true)
  await run(`searchPlayer(0, '月白')`)
  await wait(hasText('.t-select-option', '月白 · p-a'), 'Name filtering did not find the first player')
  await clickText('.t-select-option', '月白 · p-a')
  await run(`searchPlayer(1, 'p-a')`)
  await wait(`byText('.t-select-option', '月白 · p-a')?.classList.contains('t-is-disabled')`, 'Duplicate selection is available')
  await run(`searchPlayer(1, 'p-b')`)
  await wait(hasText('.t-select-option', '青羽 · p-b'), 'ID filtering did not find the captain')
  await clickText('.t-select-option', '青羽 · p-b')
  await clickText('.t-dialog button', '保存 2 张')
  await wait(`document.querySelector('.batch-summary')?.textContent.includes('已保存 1 张 · 待分配 1 张 · 失败 1 张')`, 'Partial save status missing')
  assert.equal(await run(`document.querySelector('.row-error')?.textContent`), '暂时无法保存')
  await clickText('.t-dialog button', '保存 1 张')
  await wait(`document.querySelector('.batch-summary')?.textContent.includes('已保存 2 张 · 待分配 1 张')`, 'Retry did not complete')
  assert.deepEqual(await run('uploads'), [
    ['p-a', '一.png', 'Bearer portrait-batch-test-token'],
    ['p-b', '二.png', 'Bearer portrait-batch-test-token'],
    ['p-b', '二.png', 'Bearer portrait-batch-test-token']
  ])
  await clickText('.t-dialog button', '关闭')
  await wait(`!document.querySelector('.t-dialog__ctx.t-is-visible')`, 'Close did not hide the dialog')
  await clickText('button', '批量上传公示照')
  assert.deepEqual(await run(`[...document.querySelectorAll('.batch-row strong')].map(el => el.textContent)`), ['三.png'])
  await clickText('.batch-row button', '移除')
  await wait(`!document.querySelector('.batch-row')`, 'Remove did not clear the remaining image')
  assert.deepEqual(uncaught, [])
  console.log('Browser smoke passed: multiple previews, validation, name and ID assignment, duplicate prevention, partial save and retry, close/reopen, removal.')
} finally {
  ws?.close()
  chrome.kill()
  await delay(500)
  await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
}
