<template>
  <main class="login-page" data-view="Login">
    <section class="login-visual memphis-playground" aria-label="乘风2027公演舞台">
      <MemphisOrnaments class="memphis-poster-art" />
      <div class="login-poster">
        <p>运气赛 · 公演舞台</p>
        <h1>乘风<span>2027</span></h1>
      </div>
    </section>

    <section class="login-work" aria-labelledby="login-title">
      <form class="login-card memphis-playground" @submit.prevent="handleLogin">
        <MemphisOrnaments class="memphis-card-art" />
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
          <span v-if="!isLoading" aria-hidden="true">↗</span>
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
import MemphisOrnaments from '../../components/common/MemphisOrnaments.vue'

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
.login-page {
  display: grid;
  grid-template-columns: minmax(0, 1.18fr) minmax(0, .92fr);
  align-items: start;
  gap: clamp(32px, 5vw, 72px);
  width: min(100%, var(--page-max-width));
  min-height: 100dvh;
  margin: 0 auto;
  padding: clamp(32px, 7vw, 96px) clamp(24px, 4vw, 48px) 48px;
}
.login-visual {
  position: relative;
  isolation: isolate;
  display: grid;
  align-items: center;
  min-height: clamp(470px, 62vh, 640px);
  padding: clamp(32px, 6vw, 72px) clamp(20px, 5vw, 56px);
  border: var(--memphis-border);
  background: var(--color-electric-blue);
  box-shadow: var(--memphis-shadow);
}
.login-poster { position: relative; z-index: 1; width: max-content; max-width: 100%; }
.login-poster p {
  width: max-content;
  max-width: 100%;
  margin: 0 0 14px;
  padding: 8px 12px;
  border: var(--memphis-border);
  background: var(--color-mint);
  color: #000;
  letter-spacing: .06em;
}
.login-poster h1 {
  display: grid;
  justify-items: start;
  margin: 0;
  color: #000;
  font-size: clamp(58px, 8.2vw, 110px);
  line-height: 1;
  font-weight: 900;
  letter-spacing: -.02em;
}
.login-poster h1 span {
  display: block;
  margin: 4px 0 0 clamp(0px, 3vw, 36px);
  padding: 2px 12px 6px;
  border: var(--memphis-border);
  background: var(--color-honey);
  box-shadow: var(--memphis-shadow);
  transform: rotate(-3deg);
}
.login-visual:hover h1 span { background: var(--color-coral); }
.login-work { min-width: 0; margin-top: clamp(32px, 8vw, 108px); }
.login-card {
  position: relative;
  display: grid;
  gap: 16px;
  padding: clamp(20px, 3vw, 32px);
  border: var(--memphis-border);
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--memphis-shadow);
}
.login-card > * { min-width: 0; }
.login-heading { margin-bottom: 4px; }
.login-heading h2 {
  margin: 0 0 12px;
  color: var(--ink);
  font-size: clamp(32px, 4vw, 44px);
  line-height: 1;
  font-weight: 900;
  letter-spacing: -.02em;
}
.login-heading p { max-width: 29ch; margin: 0; color: var(--ink-muted); line-height: 1.5; }
.form-label { font-weight: 700; }
.login-card :deep(.t-input) { min-height: 48px; }
.login-btn.t-button { min-height: 48px; }
.login-btn span { margin-inline-start: 10px; }
.selected-account { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.saved-accounts { padding-top: 16px; border-top: var(--memphis-border); }
.saved-accounts h3 { margin: 0 0 12px; }
.account-list { display: grid; gap: 8px; max-height: 17rem; overflow: auto; list-style: none; margin: 0; padding: 2px; }
.saved-account { display: flex; align-items: stretch; min-width: 0; border: var(--memphis-border); background: var(--surface-muted); }
.account-login { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 8px; flex: 1; min-width: 0; padding: 6px; border: 0; background: transparent; color: var(--ink); text-align: left; }
.account-login:hover:enabled { color: #000; background: var(--color-electric-blue); }
.account-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.account-action, .account-link { font-size: .85rem; }
.account-link { border: var(--memphis-border); padding: 4px 8px; color: #000; background: var(--color-honey); }
.account-link:hover:enabled { background: var(--color-electric-blue); }
.forget-account { margin: 4px; white-space: nowrap; }
.account-login:focus-visible, .account-link:focus-visible { outline-offset: -2px; }
.account-login:disabled, .account-link:disabled { cursor: default; opacity: .65; }

@media (max-width: 770px) {
  .login-page { grid-template-columns: minmax(0, 1fr); gap: 36px; align-content: start; padding: 24px 24px 48px; }
  .login-visual { min-height: 256px; padding: 24px; }
  .login-poster h1 { font-size: clamp(52px, 11vw, 76px); }
  .login-work { margin-top: 0; }
}
@media (max-width: 380px) {
  .login-page { padding-inline: 16px 22px; }
  .login-visual, .login-card { padding-inline: 16px; }
  .account-action { display: none; }
}
</style>
