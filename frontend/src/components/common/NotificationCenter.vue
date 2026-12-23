<template>
  <button
    type="button" class="reminder-button"
    :aria-label="unread ? `消息提醒，${unread} 条未读` : '消息提醒'"
    title="消息提醒"
    aria-haspopup="dialog" @click="open('inbox')"
  >
    <NotificationIcon aria-hidden="true" />
    <span>提醒</span>
    <i v-if="unread" class="reminder-count" aria-hidden="true">{{ unread }}</i>
  </button>

  <dialog ref="dialog" class="reminder-dialog" aria-labelledby="reminder-heading" @click.self="close">
    <section class="reminder-content">
      <header class="reminder-header">
        <h2 id="reminder-heading">消息提醒</h2>
        <button type="button" class="work-icon-button" aria-label="关闭消息提醒" @click="close">
          <CloseIcon aria-hidden="true" />
        </button>
      </header>
      <nav class="reminder-tabs" aria-label="提醒选项">
        <button type="button" :aria-pressed="tab === 'inbox'" @click="selectTab('inbox')">
          最近提醒<span v-if="unread"> · {{ unread }}</span>
        </button>
        <button type="button" :aria-pressed="tab === 'settings'" @click="selectTab('settings')">设备设置</button>
        <button v-if="auth.isAdmin" type="button" :aria-pressed="tab === 'publish'" @click="selectTab('publish')">发布提醒</button>
      </nav>

      <div v-if="tab === 'settings'" class="reminder-settings">
        <div class="reminder-guide">
          <h3>{{ subscription ? '此设备已订阅通知' : '开启此设备的通知' }}</h3>
          <p>当赛程切换或管理员发布提醒时，设备会显示标题和内容。点按通知可打开对应页面。</p>
          <p v-if="support === 'install'" class="reminder-callout">
            iPhone 或 iPad 请使用 iOS 16.4 或以上版本，在 Safari 点「分享」→「添加到主屏幕」。如果看到「作为网页 App 打开」，请开启它，然后从桌面图标进入并登录。
          </p>
          <p v-else-if="support === 'insecure'" class="reminder-callout">请使用网站的 HTTPS 地址开启设备通知。</p>
          <p v-else-if="support === 'unsupported'" class="reminder-callout">请在支持网页通知的浏览器中打开此网站。微信等应用内页面可从菜单选择「在浏览器打开」。</p>
          <template v-else>
            <ol>
              <li>
                <strong>允许网站发送通知</strong>
                <p v-if="permission === 'denied'">{{ siteHelp }}设置后回到这里，再点「开启设备通知」。</p>
                <p v-else-if="permission === 'granted'">站点通知权限已允许。</p>
                <p v-else>点「开启设备通知」，然后在浏览器弹窗中选择「允许」。</p>
              </li>
              <li>
                <strong>检查设备通知设置</strong>
                <p>{{ systemHelp }}</p>
              </li>
              <li>
                <strong>发送测试通知</strong>
                <p>点「测试后台通知」后切到主屏幕或其他应用，约 10 秒后查看横幅和系统通知中心。</p>
              </li>
            </ol>
            <div class="reminder-row">
              <button v-if="!subscription" type="button" class="reminder-primary" :disabled="busy || permission === 'denied' || (!prepared && preparing)" @click="enable">
                {{ preparing && !prepared ? '正在连接提醒服务…' : '开启设备通知' }}
              </button>
              <template v-else>
                <button type="button" class="reminder-primary" :disabled="busy" @click="runTest(true)">测试后台通知</button>
                <button type="button" :disabled="busy" @click="runTest(false)">立即测试</button>
                <button type="button" :disabled="busy" @click="disable">关闭设备通知</button>
              </template>
            </div>
          </template>
        </div>

        <fieldset :disabled="busy">
          <legend>设备通知接收范围</legend>
          <label v-for="category in availableCategories" :key="category.key">
            <span>{{ category.label }}</span>
            <input type="checkbox" :checked="preferences[category.key]" @change="setPreference(category.key, $event)">
          </label>
          <label>
            <span>提示音</span>
            <input type="checkbox" :checked="preferences.sound" @change="setPreference('sound', $event)">
          </label>
        </fieldset>
        <button type="button" class="reminder-preview" :disabled="busy" @click="playSound">试听提示音</button>
      </div>

      <div v-else-if="tab === 'inbox'" class="reminder-inbox">
        <p v-if="inboxError" role="status">{{ inboxError }} <button type="button" @click="loadInbox">重试</button></p>
        <p v-else-if="!entries.length">{{ loadingInbox ? '正在读取提醒…' : '暂无赛程或管理员提醒。' }}</p>
        <ul v-else>
          <li v-for="entry in entries" :key="entry.id">
            <router-link :to="noticePath(entry)" @click="close">
              <strong>{{ entry.title }}</strong>
              <time :datetime="entry.createdAt">{{ formatDate(entry.createdAt) }}</time>
              <span>{{ entry.body }}</span>
            </router-link>
          </li>
        </ul>
      </div>

      <form v-else-if="auth.isAdmin" class="reminder-form" @submit.prevent="publish">
        <p>向选手发送提醒，已开启设备通知的选手可以在网页关闭后收到。</p>
        <label>标题<input v-model.trim="draft.title" maxlength="50" required placeholder="例如：请确认本轮舞台顺序"></label>
        <label>提醒内容<textarea v-model.trim="draft.body" maxlength="250" rows="4" required placeholder="说明需要完成的操作和截止时间"></textarea></label>
        <label>点按通知后打开<select v-model="draft.destination">
          <option value="home">选手工作台</option>
          <option value="chat">公共聊天室</option>
        </select></label>
        <button class="reminder-primary" type="submit" :disabled="busy || !draft.title || !draft.body">发布给选手</button>
      </form>

      <p v-if="error" class="reminder-status reminder-error" role="alert">{{ error }}</p>
      <p v-if="feedback" class="reminder-status" role="status">{{ feedback }}</p>
    </section>
  </dialog>

  <Teleport v-if="!auth.isAdmin && latestUnread" to="#player-notice-slot">
    <aside class="reminder-banner" aria-label="未读赛程与管理员提醒" aria-live="polite">
      <NotificationIcon aria-hidden="true" />
      <router-link :to="noticePath(latestUnread)" @click="readNotice(latestUnread.id)">
        <strong>{{ latestUnread.title }}</strong><span>{{ latestUnread.body }}</span>
      </router-link>
      <button type="button" @click="open('inbox')">全部提醒<span v-if="unread > 1"> {{ unread }}</span></button>
    </aside>
  </Teleport>

  <aside v-if="toast" class="reminder-toast" aria-live="polite">
    <router-link :to="noticePath(toast)" @click="dismissToast">
      <strong>{{ toast.title }}</strong><span>{{ toast.body }}</span>
    </router-link>
    <button type="button" class="work-icon-button" aria-label="关闭这条提醒" @click="dismissToast"><CloseIcon /></button>
  </aside>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { CloseIcon, NotificationIcon } from 'tdesign-icons-vue-next'
import { useRoute } from 'vue-router'
import { useAuthStore } from '../../stores/authStore'
import { useSfRealtimeStore } from '../../stores/sfRealtimeStore'
import {
  decodeApplicationKey, defaultPreferences, disableDevice, getNotices, getPushConfig, publishReminder,
  reminderCategories, testDevice, updateDevice, type GameNotice, type ReminderPreferences
} from '../../services/notifications'

const auth = useAuthStore()
const realtime = useSfRealtimeStore()
const route = useRoute()
const dialog = ref<HTMLDialogElement>()
const tab = ref<'inbox' | 'settings' | 'publish'>('settings')
const entries = ref<GameNotice[]>([])
const toast = ref<GameNotice>()
const busy = ref(false)
const preparing = ref(false)
const prepared = shallowRef<{ registration: ServiceWorkerRegistration; publicKey: string }>()
const subscription = shallowRef<PushSubscription>()
const preferences = ref<ReminderPreferences>({ ...defaultPreferences })
const permission = ref<NotificationPermission>('default')
const error = ref('')
const feedback = ref('')
const inboxError = ref('')
const loadingInbox = ref(false)
const lastRead = ref('')
const readIds = ref<string[]>([])
const draft = ref({ title: '', body: '', destination: 'home' as 'home' | 'chat' })
const identity = computed(() => auth.currentUser ? `${auth.currentGameId}:${auth.currentUser.id}` : '')
const storageKey = computed(() => `shengfeng:reminders:${identity.value}`)
const unreadEntries = computed(() => entries.value.filter(entry => entry.createdAt > lastRead.value && !readIds.value.includes(entry.id)))
const unread = computed(() => unreadEntries.value.length)
const latestUnread = computed(() => unreadEntries.value[0])
const availableCategories = computed(() => reminderCategories.filter(item => !auth.isAdmin || item.key === 'chat'))
const audio = new Audio('/notification.wav')
audio.volume = 0.6
audio.preload = 'auto'
let toastTimer: ReturnType<typeof setTimeout> | undefined
let inboxTimer: number | undefined
let alive = true

const agent = navigator.userAgent
const appleMobile = /iPhone|iPad|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const installed = matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone
const android = /Android/i.test(agent)
const support = !window.isSecureContext ? 'insecure'
  : appleMobile && !installed ? 'install'
  : 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator ? 'ready' : 'unsupported'
const siteHelp = appleMobile
  ? '请到系统「设置」→「通知」→「乘风2027」允许通知。'
  : '请打开地址栏旁的网站设置，找到「通知」并选择「允许」。'
const systemHelp = appleMobile
  ? '打开系统「设置」→「通知」→「乘风2027」，开启「允许通知」和「横幅」。如果已开启定时推送摘要，请将本应用设为立即推送。'
  : android
    ? '打开手机「设置」→「应用」→ 当前浏览器 →「通知」，允许通知。在网站通知类别里选择响铃提醒并开启横幅或悬浮通知。'
    : '在系统「设置」→「通知」中允许当前浏览器发送通知，并开启通知横幅。'

function isCurrent(current: string) {
  return alive && Boolean(current) && current === identity.value
}

function saveRead() {
  if (!entries.value[0]) return
  lastRead.value = entries.value[0].createdAt
  localStorage.setItem(`${storageKey.value}:read`, lastRead.value)
}

function readNotice(id: string) {
  readIds.value = [id, ...readIds.value.filter(value => value !== id)].slice(0, 60)
  localStorage.setItem(`${storageKey.value}:read-ids`, JSON.stringify(readIds.value))
}

function selectTab(next: typeof tab.value) {
  tab.value = next
  error.value = ''
  feedback.value = ''
  if (next === 'inbox') {
    saveRead()
    void loadInbox()
  } else if (next === 'settings') {
    void refreshDevice()
  }
}

function open(next: typeof tab.value) {
  selectTab(next)
  if (dialog.value && !dialog.value.open) dialog.value.showModal()
}

function close() { dialog.value?.close() }

function noticePath(notice: GameNotice) {
  if (!auth.isAdmin) return notice.path
  return `/games/${notice.gameId}/admin/${notice.path.endsWith('/chat') ? 'chat' : 'stage'}`
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function playSound() {
  audio.currentTime = 0
  void audio.play().catch(() => undefined)
}

function dismissToast() {
  clearTimeout(toastTimer)
  toast.value = undefined
}

function insertNotice(notice: GameNotice) {
  entries.value = [notice, ...entries.value.filter(item => item.id !== notice.id)]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 30)
  if (dialog.value?.open && tab.value === 'inbox') saveRead()
}

async function loadInbox() {
  const current = identity.value
  if (!current || loadingInbox.value) return
  loadingInbox.value = true
  inboxError.value = ''
  try {
    const notices = await getNotices()
    if (!isCurrent(current)) return
    const merged = new Map([...entries.value, ...notices].map(notice => [notice.id, notice]))
    entries.value = [...merged.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 30)
    if (dialog.value?.open && tab.value === 'inbox') saveRead()
  } catch {
    if (isCurrent(current)) inboxError.value = '暂时无法读取提醒。'
  } finally {
    if (isCurrent(current)) loadingInbox.value = false
  }
}

async function prepare() {
  if (prepared.value) return prepared.value
  const current = identity.value
  const [config, registration] = await Promise.all([
    getPushConfig(),
    navigator.serviceWorker.register('/notification-worker.js')
  ])
  const active = registration.active ? registration : await navigator.serviceWorker.ready
  const setup = { registration: active, publicKey: config.publicKey }
  if (isCurrent(current)) prepared.value = setup
  return setup
}

async function refreshDevice() {
  if (support !== 'ready' || !identity.value) return
  permission.value = Notification.permission
  if (permission.value !== 'granted') subscription.value = undefined
  if (busy.value || preparing.value) return
  const current = identity.value
  preparing.value = true
  try {
    const { registration } = await prepare()
    if (!isCurrent(current) || busy.value || permission.value !== 'granted' ||
      localStorage.getItem(`${storageKey.value}:enabled`) !== 'yes') return
    const existing = await registration.pushManager.getSubscription()
    if (!isCurrent(current) || busy.value) return
    if (existing && existing.endpoint !== subscription.value?.endpoint) {
      await updateDevice(existing, preferences.value)
    }
    if (isCurrent(current)) subscription.value = existing ?? undefined
  } catch {
    if (isCurrent(current)) error.value = '暂时无法连接设备通知，请稍后重试。'
  } finally {
    if (isCurrent(current)) preparing.value = false
  }
}

async function perform(action: (current: string) => Promise<void>) {
  if (busy.value) return
  const current = identity.value
  if (!current) return
  busy.value = true
  error.value = ''
  feedback.value = ''
  try {
    await action(current)
  } catch (reason) {
    if (!isCurrent(current)) return
    feedback.value = ''
    error.value = reason instanceof DOMException
      ? '浏览器无法完成设备通知设置。请检查站点和系统的通知权限，然后重试。'
      : reason instanceof Error ? reason.message : '操作失败，请重试。'
  } finally {
    if (isCurrent(current)) busy.value = false
  }
}

function enable() {
  void perform(async current => {
    if (preferences.value.sound) playSound()
    permission.value = await Notification.requestPermission()
    if (!isCurrent(current) || permission.value !== 'granted') return
    const { registration, publicKey } = await prepare()
    const applicationServerKey = decodeApplicationKey(publicKey)
    const existing = await registration.pushManager.getSubscription()
    const oldKey = existing?.options.applicationServerKey
    const matchesKey = oldKey && oldKey.byteLength === applicationServerKey.byteLength &&
      new Uint8Array(oldKey).every((byte, index) => byte === applicationServerKey[index])
    if (existing && !matchesKey) await existing.unsubscribe()
    if (!isCurrent(current)) return
    const device = existing && matchesKey ? existing : await registration.pushManager.subscribe({
      userVisibleOnly: true, applicationServerKey,
    })
    if (!isCurrent(current)) return
    await updateDevice(device, preferences.value)
    if (!isCurrent(current)) return
    subscription.value = device
    localStorage.setItem(`${storageKey.value}:enabled`, 'yes')
    feedback.value = '此设备订阅成功。可以测试后台通知，检查系统横幅。'
  })
}

function disable() {
  void perform(async current => {
    const device = subscription.value
    if (!device) return
    // Either removing the server record or revoking the browser endpoint stops delivery.
    const removed = await Promise.allSettled([disableDevice(device.endpoint), device.unsubscribe()])
    if (removed.every(result => result.status === 'rejected')) throw new Error('暂时无法关闭设备通知，请重试。')
    if (!isCurrent(current)) return
    localStorage.removeItem(`${storageKey.value}:enabled`)
    subscription.value = undefined
    feedback.value = '此设备的推送已关闭。'
  })
}

function setPreference(key: keyof ReminderPreferences, event: Event) {
  const input = event.target as HTMLInputElement
  const newPreferences = { ...preferences.value, [key]: input.checked }
  input.checked = preferences.value[key]
  void perform(async current => {
    if (subscription.value) await updateDevice(subscription.value, newPreferences)
    if (!isCurrent(current)) return
    preferences.value = newPreferences
    localStorage.setItem(storageKey.value, JSON.stringify(newPreferences))
  })
}

function runTest(background: boolean) {
  void perform(async current => {
    if (!subscription.value) return
    if (background) feedback.value = '请现在切到主屏幕或其他应用。测试通知将在约 10 秒后发出。'
    await testDevice(subscription.value.endpoint, background)
    if (isCurrent(current)) feedback.value = '测试已发出。请查看系统通知中心或顶部横幅。'
  })
}

function publish() {
  void perform(async current => {
    const reminder = await publishReminder(draft.value)
    if (!isCurrent(current)) return
    insertNotice(reminder)
    draft.value = { title: '', body: '', destination: 'home' }
    feedback.value = '提醒已发布给选手。'
  })
}

function refreshVisible() {
  if (document.visibilityState !== 'visible') return
  if ((dialog.value?.open && tab.value === 'settings') || localStorage.getItem(`${storageKey.value}:enabled`) === 'yes') {
    void refreshDevice()
  }
  void loadInbox()
}

watch(() => realtime.notification, notice => {
  if (!notice || !identity.value) return
  const chat = notice.category === 'chat' || notice.category === 'teamChat'
  if (!chat) insertNotice(notice)
  if ((auth.isAdmin && !chat) || !preferences.value[notice.category] ||
    document.visibilityState !== 'visible' || !document.hasFocus() ||
    (chat && noticePath(notice) === route.fullPath)) return
  if (preferences.value.sound) playSound()
  if (auth.isAdmin && !subscription.value) {
    dismissToast()
    toast.value = notice
    toastTimer = setTimeout(dismissToast, 7000)
  }
})

watch(() => realtime.connected, connected => { if (connected) void loadInbox() })
watch(identity, () => {
  entries.value = []
  prepared.value = undefined
  subscription.value = undefined
  busy.value = false
  preparing.value = false
  loadingInbox.value = false
  error.value = ''
  feedback.value = ''
  dismissToast()
  if (!identity.value) { close(); return }
  lastRead.value = localStorage.getItem(`${storageKey.value}:read`) ?? ''
  readIds.value = []
  preferences.value = { ...defaultPreferences }
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(`${storageKey.value}:read-ids`) || '[]')
    if (Array.isArray(stored)) readIds.value = stored.filter(id => typeof id === 'string').slice(0, 60)
    Object.assign(preferences.value, JSON.parse(localStorage.getItem(storageKey.value) || '{}'))
  } catch { /* use the defaults */ }
  refreshVisible()
}, { immediate: true })

onMounted(() => {
  refreshVisible()
  const guideKey = 'shengfeng:reminder-guide-v1'
  if (auth.isAdmin && identity.value && !localStorage.getItem(guideKey)) {
    localStorage.setItem(guideKey, 'seen')
    open('settings')
  }
  window.addEventListener('focus', refreshVisible)
  document.addEventListener('visibilitychange', refreshVisible)
  inboxTimer = window.setInterval(() => {
    if (!document.hidden) void loadInbox()
  }, 30_000)
})

onUnmounted(() => {
  alive = false
  window.clearInterval(inboxTimer)
  dismissToast()
  audio.pause()
  window.removeEventListener('focus', refreshVisible)
  document.removeEventListener('visibilitychange', refreshVisible)
})
</script>

<style scoped>
.reminder-button {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  gap: 5px;
  padding: 0 9px;
  border: var(--memphis-border);
  border-radius: 0;
  background: var(--surface);
  color: var(--ink);
  box-shadow: 3px 3px 0 #000;
  font: inherit;
  font-size: .8125rem;
  font-weight: 800;
  white-space: nowrap;
  cursor: pointer;
}
.reminder-button .t-icon { flex: none; font-size: 19px; }
.reminder-button:hover, .reminder-button:focus-visible { color: #141414; background: var(--color-electric-blue); }
.reminder-count { position: absolute; top: -6px; right: -6px; min-width: 17px; padding: 0 3px; border: 1px solid #000; border-radius: 12px; background: var(--color-honey); color: #141414; font: inherit; font-size: .68rem; }
.reminder-banner {
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 8px;
  padding: 5px var(--space); border-bottom: 2px solid #000; background: var(--color-honey); color: #211533;
}
.reminder-banner > .t-icon { font-size: 19px; }
.reminder-banner a { display: flex; align-items: baseline; gap: 6px 12px; min-width: 0; text-decoration: none; }
.reminder-banner a strong, .reminder-banner a span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.reminder-banner a strong { flex-shrink: 0; max-width: 65%; }
.reminder-banner a span { font-size: .8rem; font-weight: 500; }
.reminder-banner a:hover strong { text-decoration: underline; }
.reminder-banner button { min-height: 34px; padding: 3px 7px; border: 1px solid #000; white-space: nowrap; background: #fffaf0; color: #211533; font-size: .75rem; }
.reminder-banner button:hover { background: var(--color-electric-blue); }
.reminder-dialog {
  width: min(475px, calc(100vw - 24px));
  max-height: calc(100dvh - 24px);
  margin: max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) auto auto;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 15px 52px #17131a38;
}
.reminder-dialog::backdrop { background: #19152566; }
.reminder-content { padding: clamp(14px, 4vw, 23px); }
.reminder-header, .reminder-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.reminder-header { justify-content: space-between; }
.reminder-header h2, .reminder-guide h3 { margin: 0; }
.reminder-header h2 { font-size: 1.24rem; }
.reminder-guide h3 { font-size: 1rem; }
.reminder-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0 16px; }
.reminder-content button:not(.work-icon-button) {
  padding: 7px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  color: inherit;
  background: transparent;
  cursor: pointer;
  font: inherit;
  font-size: .85rem;
  min-height: 36px;
}
.reminder-content button:not(.work-icon-button):hover,
.reminder-tabs button[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); }
.reminder-content button.reminder-primary { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); font-weight: 700; }
.reminder-content button:disabled { opacity: .55; cursor: default; }
.reminder-guide { padding: 12px; border: 1px solid var(--line); border-radius: 12px; }
.reminder-guide p, .reminder-form p, .reminder-inbox p { margin: 5px 0 9px; color: var(--ink-muted); font-size: .86rem; line-height: 1.5; }
.reminder-guide ol { padding-left: 1.25rem; margin-block: 10px; font-size: .9rem; }
.reminder-guide li p { margin: 2px 0 7px; }
.reminder-guide .reminder-callout { padding: 8px; background: var(--accent-soft); color: var(--ink); border-radius: 7px; }
.reminder-settings fieldset { margin: 12px 0 8px; padding: 0 10px; border: 1px solid var(--line); border-radius: 10px; }
.reminder-settings legend { padding: 0 4px; font-size: .84rem; font-weight: 700; }
.reminder-settings label { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 34px; font-size: .87rem; cursor: pointer; }
.reminder-settings label + label { border-top: 1px solid var(--line); }
.reminder-settings input { width: 16px; height: 16px; accent-color: var(--accent); }
.reminder-form { display: grid; gap: 11px; }
.reminder-form label { display: grid; gap: 4px; font-size: .86rem; font-weight: 700; }
.reminder-form input, .reminder-form select, .reminder-form textarea {
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 1rem;
}
.reminder-form textarea { resize: vertical; }
.reminder-inbox ul { margin: 0; padding: 0; list-style: none; }
.reminder-inbox li + li { border-top: 1px solid var(--line); }
.reminder-inbox a { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 8px; padding: 10px 0; color: inherit; text-decoration: none; }
.reminder-inbox a:hover strong { color: var(--accent); }
.reminder-inbox a span, .reminder-toast a span { white-space: pre-line; overflow-wrap: anywhere; font-size: .88rem; }
.reminder-inbox a span { grid-column: 1 / -1; }
.reminder-inbox time { color: var(--ink-muted); font-size: .75rem; }
.reminder-status { margin: 10px 0 0; color: var(--ink); font-size: .9rem; }
.reminder-error { color: var(--danger, #a12342); }
.reminder-toast {
  position: fixed;
  z-index: 20;
  inset: auto max(12px, env(safe-area-inset-right)) max(14px, env(safe-area-inset-bottom)) auto;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: min(370px, calc(100vw - 24px));
  padding: 12px;
  border: 1px solid var(--accent);
  border-radius: 12px;
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 8px 24px #19152530;
}
.reminder-toast a { display: grid; gap: 4px; min-width: 0; flex: 1; text-decoration: none; color: inherit; overflow-wrap: anywhere; }
@media (max-width: 720px) {
  .reminder-button { width: 44px; padding-inline: 4px; }
  .reminder-button > span { display: none; }
  .reminder-banner a { display: grid; gap: 0; }
  .reminder-banner a strong { max-width: 100%; }
}
</style>
