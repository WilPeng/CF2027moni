<template>
  <nav class="song-planning-tabs" aria-label="本轮舞台准备">
    <router-link :to="{ name: bySong ? 'AdminRoundSongGroup' : 'AdminRoundSong', params: { round } }">选歌管理</router-link>
    <router-link :to="{ name: 'AdminRoundShowLineup', params: { round }, query: bySong ? { grouping: 'song' } : {} }">额外秀选歌</router-link>
    <router-link :to="{ name: 'AdminRoundSongDifficulty', params: { round } }">公演难度校准</router-link>
    <router-link :to="{ name: 'AdminRoundPerformance', params: { round }, query: { tab: 'rehearsal-films' } }">赛前小片与舞台图片</router-link>
  </nav>
</template>

<script setup lang="ts">
defineProps<{ round: number | string; bySong?: boolean }>()
</script>

<style scoped>
.song-planning-tabs { display: flex; flex-wrap: wrap; gap: 20px; border-bottom: 1px solid var(--line); margin-bottom: 16px; }
.song-planning-tabs a { color: var(--ink-muted); text-decoration: none; padding: 9px 3px 11px; border-bottom: 2px solid transparent; font-weight: 600; }
.song-planning-tabs a:hover, .song-planning-tabs a.router-link-exact-active { color: var(--accent); }
.song-planning-tabs a.router-link-exact-active { border-color: var(--accent); }
</style>
