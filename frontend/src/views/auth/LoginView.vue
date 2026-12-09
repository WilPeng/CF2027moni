<template>
  <main class="login-page" data-view="Login">
    <section class="login-visual" aria-label="乘风2027公演舞台">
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
.login-visual { position: relative; isolation: isolate; display: flex; flex-direction: column; justify-content: space-between; min-height: 520px; padding: clamp(28px, 5vw, 76px); color: #fff; background: #101d3a; }
.login-visual::before { content: ""; position: absolute; inset: 0; z-index: -1; background: linear-gradient(180deg,#090f26a0 0%,transparent 35%,#09132edb 100%), url("/stage-cover.jpg") 59% center / cover; }
.login-brand { display: flex; align-items: center; gap: 12px; letter-spacing: .02em; }
.login-brand .work-mark { background: #5478f5; }
.login-poster { position: relative; max-width: 650px; }
.login-poster-line { display: block; width: 44px; height: 4px; margin-bottom: 20px; background: #68e4d0; border-radius: 8px; }
.login-poster h1 { margin: 0; font-size: clamp(3.4rem,7vw,6.6rem); line-height: .98; font-weight: 800; letter-spacing: -.065em; }
.login-poster h1 span { display: inline-block; margin-left: .12em; color: #a8c2ff; font-weight: 600; }
.login-poster p { margin: 16px 0 0; font-size: 1.05rem; color: #e0ebff; }
.login-work { display: grid; align-items: center; justify-items: center; padding: clamp(25px,6vw,85px); }
.login-card { width: min(100%, 385px); display: grid; gap: 13px; margin: 0; }
.login-heading { margin: 0 0 15px; }
.login-heading h2 { margin: 0 0 9px; color: var(--ink); font-size: clamp(2rem,4vw,2.7rem); letter-spacing: -.06em; line-height: 1.14; }
.login-heading p { margin: 0; color: var(--ink-muted); line-height: 1.55; }
.form-label { font-size: .92rem; font-weight: 700; }
.login-card :deep(.t-input) { height: 48px; border-radius: 9px; }
.login-btn { min-height: 48px; margin-top: 7px; font-weight: 700; }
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
@media (max-width: 770px) { .login-page { grid-template-columns: minmax(0,1fr); grid-template-rows: minmax(235px,38dvh) 1fr; } .login-visual { min-height: 0; padding: 22px 24px 25px; } .login-poster-line { display: none; } .login-poster h1 { font-size: clamp(2.7rem,10vw,4.4rem); } .login-poster p { margin-top: 9px; font-size: .9375rem; } .login-work { padding: 30px 24px 44px; place-items: start center; } }
</style>
