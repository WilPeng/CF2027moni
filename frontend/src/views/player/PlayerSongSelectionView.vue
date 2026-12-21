<template>
  <div class="work-view" data-layout="play" data-view="PlayerSongSelectionView">
    <header class="view-intro">
      <div><h1>本轮选歌</h1><p>第 {{ round }} 公演</p></div>
      <div class="round-toolbar">
        <router-link class="round-inline-link" :to="{ name: 'PlayerTeam', params: { round }, query: { tab: 'decisions' } }">进入队内选歌决策</router-link>
        <router-link class="round-inline-link" :to="{ name: 'PlayerTeam', params: { round }, query: { tab: 'lineup' } }">查看队内参演名单</router-link>
      </div>
    </header>
    <SongBallotPanel :round-id="roundId" kind="team_show" readonly />
    <SongBallotPanel :round-id="roundId" kind="x_show" :preceding-kinds="['team_show']" readonly />
    <SongBallotPanel :round-id="roundId" kind="pk_show" :preceding-kinds="['team_show', 'x_show']" readonly />
    <section class="round-panel">
      <div class="round-panel-head"><h2>团秀曲目</h2></div>
      <p v-if="!teamSong">本队曲目确认后会显示在这里。</p>
      <div v-else class="round-row">
        <div><strong>{{ song?.name || '已确认曲目' }}</strong><div v-if="song?.style" class="round-inline-note">{{ song.style }}</div></div>
        <span v-if="song?.difficulty != null">难度 {{ song.difficulty }}</span>
        <t-tag theme="success" variant="light">已确认</t-tag>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import SongBallotPanel from '../../components/common/SongBallotPanel.vue'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useAuthStore } from '../../stores/authStore'
import { useSongStore } from '../../stores/songStore'
import { useTeamStore } from '../../stores/teamStore'

const route = useRoute()
const auth = useAuthStore()
const songs = useSongStore()
const teams = useTeamStore()
const round = computed(() => Number(route.params.round) || 1)
const roundId = computed(() => 'round-' + round.value)
const team = computed(() => teams.teams.find(team => team.members?.some(member => member.playerId === auth.currentUser?.id)))
const teamSong = computed(() => team.value && songs.teamSongs.find(item => item.teamId === team.value?.id))
const song = computed(() => teamSong.value?.song ?? songs.roundSongs.find(row => row.songId === teamSong.value?.songId)?.song)

async function refresh() {
  const id = roundId.value
  await Promise.all([teams.fetchTeams(id), songs.fetchTeamSongs(id), songs.fetchRoundSongs(id)])
}
watch(roundId, refresh, { immediate: true })
useSfRefresh(refresh, /\/(?:songs\/|teams\/|performance\/show-format\/song-ballot)/)
</script>
