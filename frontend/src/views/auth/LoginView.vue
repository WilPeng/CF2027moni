<template>
  <main ref="pointerSurface" class="login-page" data-view="Login">
    <section class="login-visual" data-pointer-light aria-label="乘风2027公演舞台">
      <svg class="login-filter" width="0" height="0" aria-hidden="true" focusable="false">
        <defs>
          <filter id="login-refraction" color-interpolation-filters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency=".018 .025" numOctaves="2" seed="12" result="wave" />
            <feDisplacementMap in="SourceGraphic" in2="wave" scale="15" xChannelSelector="R" yChannelSelector="G" result="bent" />
            <feColorMatrix in="bent" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" />
            <feOffset dx="-2" dy="0" result="red" />
            <feColorMatrix in="bent" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="green" />
            <feColorMatrix in="bent" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" />
            <feOffset dx="2" dy="0" result="blue" />
            <feBlend in="red" in2="green" mode="screen" result="yellow" />
            <feBlend in="yellow" in2="blue" mode="screen" />
          </filter>
        </defs>
      </svg>
      <div class="login-lens" aria-hidden="true"><div class="login-refracted-photo"></div></div>
      <div class="login-aurora" aria-hidden="true"><span></span><span></span><span></span></div>
      <div class="login-trail" data-pointer-trail aria-hidden="true"><i v-for="dot in 24" :key="dot"></i></div>
      <div class="login-brand"><span class="work-mark" aria-hidden="true"><i></i><i></i><i></i></span></div>
      <div class="login-poster">
        <span class="login-poster-line" aria-hidden="true"></span>
        <h1>乘风<span>2027</span></h1>
        <p>运气赛 · 公演舞台</p>
      </div>
    </section>

    <section class="login-work" aria-labelledby="login-title">
      <form class="login-card" @submit.prevent="handleLogin">
        <header class="login-heading">
          <h2 id="login-title">登录赛事</h2>
          <p>输入账户登录码。登录后可在右上角切换参赛身份。</p>
        </header>
        <div v-if="selectedAccount" class="selected-account">
          <span>正在登录 {{ selectedAccount.name }}</span>
          <button type="button" class="account-link" :disabled="isBusy" @click="clearSelection">
            使用其他账号
          </button>
        </div>
        <label class="form-label" for="access-code">登录码</label>
        <t-input id="access-code" ref="codeInput" v-model="loginCode" aria-label="登录码" placeholder="请输入登录码" type="password"
          autocomplete="current-password" :disabled="isBusy" size="large" @enter="handleLogin" />
        <t-checkbox v-model="remember" :disabled="isBusy">在此浏览器记住账号</t-checkbox>
        <t-alert v-if="error" :message="error" theme="error" role="alert" />
        <t-alert v-if="success" :message="success" theme="success" role="status" />
        <t-button class="login-btn" type="submit" theme="primary" size="large" :loading="isLoading" :disabled="isBusy" block>
          {{ isLoading ? "正在登录…" : "进入赛事" }}
        </t-button>
        <section v-for="group in accountGroups" :key="group.id" class="saved-accounts" :aria-labelledby="group.id">
          <h3 :id="group.id">{{ group.title }}</h3>
          <ul class="account-list">
            <li v-for="account in group.accounts" :key="account.id" class="saved-account">
              <button type="button" class="account-login" :disabled="isBusy" @click="handleSavedLogin(account)">
                <t-avatar size="32px" :image="getAvatarUrl(account.avatar)" aria-hidden="true">
                  {{ account.name.slice(0, 1) }}
                </t-avatar>
                <span class="account-name">{{ account.name }}</span>
                <span class="account-action">{{ account.rememberToken ? '快捷登录' : '输入登录码' }}</span>
              </button>
              <button type="button" class="account-link forget-account" :disabled="isBusy"
                :aria-label="`移除 ${account.name}`" @click="handleForget(account)">
                移除
              </button>
            </li>
          </ul>
        </section>
      </form>
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { getAvatarUrl } from '../../services/api'
import { useAuthStore, type RememberedAccount } from '../../stores/authStore'
import { useRouter, useRoute } from 'vue-router'
import { usePointerEffects } from '../../composables/usePointerEffects'

const pointerSurface = ref<HTMLElement | null>(null)
usePointerEffects(pointerSurface)

const authStore = useAuthStore()
const router = useRouter()
const route = useRoute()

const loginCode = ref('')
const codeInput = ref<{ focus: () => void } | null>(null)
const remember = ref(true)
const isLoading = ref(false)
const isRemoving = ref(false)
const isBusy = computed(() => isLoading.value || isRemoving.value || Boolean(success.value))
const error = ref('')
const success = ref('')
const accounts = ref<RememberedAccount[]>([])
const manuallySelected = ref<RememberedAccount | null>(null)
const accountGroups = computed(() => [
  { id: 'saved-accounts-title', title: '历史账号', accounts: accounts.value.filter(account => account.rememberToken) },
  { id: 'unverified-accounts-title', title: '需验证的账号', accounts: accounts.value.filter(account => !account.rememberToken) }
].filter(group => group.accounts.length))
const selectedAccount = manuallySelected

watch(() => authStore.currentGameId, () => {
  accounts.value = authStore.getRememberedAccounts()
  manuallySelected.value = null
  loginCode.value = ''
  error.value = ''
}, { immediate: true })

async function clearSelection() {
  manuallySelected.value = null
  loginCode.value = ''
  error.value = ''
  await nextTick()
  codeInput.value?.focus()
}

async function handleLogin() {
  if (isBusy.value) return
  const trimmed = loginCode.value.trim()
  if (!trimmed) {
    error.value = '请输入登录码'
    codeInput.value?.focus()
    return
  }

  await submitLogin(async () => {
    await authStore.loginUser(trimmed, manuallySelected.value?.id, remember.value)
    return true
  })
}

async function handleSavedLogin(account: RememberedAccount) {
  if (isBusy.value) return
  manuallySelected.value = account
  loginCode.value = ''
  error.value = ''

  if (account.rememberToken) {
    if (await submitLogin(() => authStore.loginSavedAccount(account))) return
    accounts.value = authStore.getRememberedAccounts()
    if (!error.value) error.value = '快捷登录已失效，请重新输入登录码'
  }
  await nextTick()
  codeInput.value?.focus()
}

async function submitLogin(login: () => Promise<boolean>): Promise<boolean> {
  isLoading.value = true
  error.value = ''

  try {
    if (!await login()) return false
    success.value = '登录成功，正在进入...'
    const requested = route.query.redirect
    const redirect = typeof requested === 'string' && requested.startsWith('/games/')
      && router.resolve(requested).name !== 'Login' ? requested : authStore.getDefaultRedirectPath()
    window.location.replace(router.resolve(redirect).href)
    return true
  } catch (err) {
    success.value = ''
    error.value = err instanceof Error ? err.message : '登录失败，请稍后重试'
    return false
  } finally {
    isLoading.value = false
  }
}

async function handleForget(account: RememberedAccount) {
  if (isBusy.value) return
  isRemoving.value = true
  error.value = ''
  try {
    await authStore.forgetAccount(account)
    accounts.value = authStore.getRememberedAccounts()
    if (manuallySelected.value?.id === account.id) manuallySelected.value = null
  } catch (err) {
    error.value = err instanceof Error ? err.message : '移除失败，请稍后重试'
  } finally {
    isRemoving.value = false
  }
}
</script>

<style scoped>
.login-page { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(400px, .85fr); min-height: 100dvh; background: var(--surface); }
.login-visual {
  --stage-photo: linear-gradient(180deg, #090f268c, #11183929 42%, #09132ef0), url("/stage-cover.jpg") 59% center / cover #101d3a;
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 520px;
  padding: clamp(28px, 5vw, 76px);
  color: #fff;
  background: #101d3a;
}
.login-visual::before, .login-lens, .login-refracted-photo, .login-aurora, .login-trail {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.login-visual::before { content: ""; z-index: -4; background: var(--stage-photo); }
.login-filter { position: absolute; pointer-events: none; }
.login-lens, .login-trail { display: none; }
.login-aurora { z-index: -2; overflow: hidden; }
.login-aurora span {
  position: absolute;
  width: 68%;
  height: 48%;
  border-radius: 50%;
  filter: blur(80px);
  opacity: .48;
}
.login-aurora span:nth-child(1) { top: -12%; left: -21%; background: #6b43db; }
.login-aurora span:nth-child(2) { top: 28%; right: -38%; background: #28c6de; }
.login-aurora span:nth-child(3) { bottom: 1%; left: -26%; background: #29c29a; opacity: .3; }
@media (prefers-reduced-motion: no-preference) {
  .login-aurora span { animation: aurora-drift 12s ease-in-out infinite; }
  .login-aurora span:nth-child(2) { animation-delay: -4s; animation-direction: reverse; }
  .login-aurora span:nth-child(3) { animation-delay: -8s; }
}
@keyframes aurora-drift {
  0%, 100% { transform: translate(0, 0) scale(1); }
  50% { transform: translate(24%, -16%) scale(1.23); }
}
@media (any-hover: hover) and (any-pointer: fine) and (prefers-reduced-motion: no-preference) {
  .login-lens {
    display: block;
    z-index: -3;
    mask-image: radial-gradient(104px circle at var(--pointer-x, 50%) var(--pointer-y, 50%), #000 16%, #000b 57%, transparent 100%);
    opacity: 0;
    transition: opacity .32s ease;
  }
  .login-visual[data-pointer-active] .login-lens { opacity: 1; }
  .login-refracted-photo { background: var(--stage-photo); filter: url(#login-refraction); }
  .login-trail { display: block; z-index: -1; }
  .login-trail i {
    position: absolute;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #a4bbff;
    box-shadow: 0 0 9px #8e6ffc;
    translate: -50% -50%;
    opacity: 0;
  }
  .login-trail i:nth-child(even) { background: #b6a2ff; }
}
.login-brand { display: flex; align-items: center; gap: 12px; letter-spacing: .02em; }
.login-brand .work-mark { background: #5478f5; }
.login-poster { position: relative; max-width: 650px; }
.login-poster-line { display: block; width: 44px; height: 4px; margin-bottom: 20px; background: #68e4d0; border-radius: 8px; }
.login-poster h1 { margin: 0; font-size: clamp(3.4rem,7vw,6.6rem); line-height: .98; font-weight: 800; letter-spacing: -.065em; }
.login-poster h1 span { display: inline-block; margin-left: .12em; color: #a8c2ff; font-weight: 600; }
.login-poster p { margin: 16px 0 0; font-size: 1.05rem; color: #e0ebff; }
.login-work {
  --login-base: #edf0f6;
  --login-halo-violet: #c5bafa88;
  --login-halo-teal: #a1e2db8f;
  --login-shadow-light: #ffffffeb;
  --login-shadow-dark: #a2b0c5a6;
  --login-glass-line: #ffffffc9;
  display: grid;
  align-items: center;
  justify-items: center;
  padding: clamp(28px, 5vw, 75px);
  background:
    radial-gradient(circle closest-side at 14% 20%, var(--login-halo-violet) 20%, transparent 100%),
    radial-gradient(circle closest-side at 88% 73%, var(--login-halo-teal) 25%, transparent 100%),
    var(--login-base);
}
:global([theme-mode="dark"] .login-work) {
  --login-base: #172238;
  --login-halo-violet: #7653e15c;
  --login-halo-teal: #268e8d55;
  --login-shadow-light: #3a4b60c9;
  --login-shadow-dark: #080f24c4;
  --login-glass-line: #ffffff3d;
}
.login-card {
  width: min(100%, 440px);
  min-width: 0;
  display: grid;
  gap: 13px;
  margin: 0;
  padding: clamp(19px, 3vw, 34px);
  border: 1px solid var(--login-glass-line);
  border-radius: 22px;
  background: var(--surface);
  box-shadow: 0 20px 48px #101e4520;
}
@supports (backdrop-filter: blur(16px)) {
  .login-card { background: rgba(255, 255, 255, .15); backdrop-filter: blur(16px); }
}
.login-card > * { min-width: 0; }
.login-heading { margin: 0 0 15px; }
.login-heading h2 { margin: 0 0 9px; color: var(--ink); font-size: clamp(2rem,4vw,2.7rem); letter-spacing: -.06em; line-height: 1.14; }
.login-heading p { margin: 0; color: var(--ink-muted); line-height: 1.55; }
.form-label { font-size: .92rem; font-weight: 700; }
.login-card :deep(.t-input) { height: 48px; border-radius: 9px; }
.login-card :deep(.t-input__inner::placeholder) { color: var(--ink-faint); }
.login-btn.t-button {
  min-height: 48px;
  margin-top: 7px;
  border: 1px solid var(--button-border);
  border-radius: 11px;
  color: var(--accent);
  background: var(--login-base);
  font-weight: 750;
  box-shadow: -4px -4px 10px var(--login-shadow-light), 5px 5px 12px var(--login-shadow-dark);
}
.login-btn.t-button:enabled:hover { border-color: var(--accent); color: var(--accent); }
.login-btn.t-button:enabled:active {
  background: var(--login-base);
  box-shadow: inset -3px -3px 7px var(--login-shadow-light), inset 4px 4px 8px var(--login-shadow-dark);
}
.login-btn.t-button:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.login-btn.t-button:is(:disabled, .t-is-loading) { color: var(--ink-muted); box-shadow: none; }
.selected-account { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; color: var(--ink-muted); font-size: .875rem; }
.saved-accounts { margin-top: 9px; padding-top: 16px; border-top: 1px solid var(--line); min-width: 0; }
.saved-accounts h3 { margin: 0 0 10px; color: var(--ink); font-size: .92rem; }
.account-list { display: grid; gap: 7px; max-height: 17rem; overflow: auto; list-style: none; margin: 0; padding: 2px; }
.saved-account { display: flex; align-items: stretch; min-width: 0; border: 1px solid var(--button-border); border-radius: 9px; background: var(--surface-muted); }
.account-login { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 8px; flex: 1; min-width: 0; padding: 7px 8px; border: 0; border-radius: 8px; background: transparent; color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
.account-login:hover:enabled { background: var(--accent-soft); }
.account-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.account-action, .account-link { color: var(--ink-muted); font-size: .8125rem; }
.account-link { border: 1px solid var(--button-border); border-radius: 8px; padding: 4px 8px; background: transparent; cursor: pointer; }
.account-link:hover:enabled { color: var(--accent); border-color: var(--accent); background: var(--accent-soft); }
.forget-account { margin: 4px; white-space: nowrap; }
.account-login:focus-visible, .account-link:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.account-login:disabled, .account-link:disabled { cursor: default; opacity: .65; }
@media (max-width: 770px) {
  .login-page { grid-template-columns: minmax(0,1fr); grid-template-rows: minmax(215px,32dvh) 1fr; }
  .login-visual { min-height: 0; padding: 22px 24px 25px; }
  .login-poster-line { display: none; }
  .login-poster h1 { font-size: clamp(2.7rem,10vw,4.4rem); }
  .login-poster p { margin-top: 9px; font-size: .9375rem; }
  .login-work { padding: 24px 16px 34px; place-items: start center; }
}
</style>
