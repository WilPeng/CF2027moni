<template>
  <div class="app-container" :data-theme="theme" :class="{ 'dark': theme === 'dark' }">
    <ConfigProvider>
      <div>
        <router-view />
      </div>
    </ConfigProvider>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ConfigProvider } from 'tdesign-vue-next'
import { useAuthStore } from './stores/authStore'

const authStore = useAuthStore()
const theme = computed(() => authStore.theme)

// 尽早应用主题，避免页面闪烁
authStore.initTheme()
</script>
