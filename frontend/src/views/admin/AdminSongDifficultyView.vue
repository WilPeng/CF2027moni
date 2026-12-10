<template>
  <div class="work-view song-difficulty-view" data-layout="results">
    <SongPlanningTabs :round="round" :by-song="bySong" />
    <SongDifficultyPlanner :key="round" :round="round" :songs="songs" :library-songs="librarySongs" :member-ids="memberIds"
      :teams="roundTeams" :round-loading="loading" :round-notice="notice" @refresh="loadRound" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import SongDifficultyPlanner from '../../components/admin/SongDifficultyPlanner.vue'
import SongPlanningTabs from '../../components/admin/SongPlanningTabs.vue'
import { getGroupingMode, getRoundSongs, getRoundTeams, getSongs, getSongGroupOptions } from '../../services/api'
import type { SongLike } from '../../utils/songRating'

const route = useRoute()
const round = computed(() => Number(route.params.round) || 1)
const bySong = ref(false)
const songs = ref<Array<SongLike & { id: string; name: string; libraryId: string }>>([])
const librarySongs = ref<Array<SongLike & { id: string; name: string; libraryId: string; artist?: string }>>([])
const memberIds = ref<string[]>([])
const roundTeams = ref<Array<{ id: string; name: string; memberIds: string[] }>>([])
const loading = ref(false)
const notice = ref('')
let request = 0

async function loadLibrary() {
  const all = await getSongs()
  return all
    .filter(song => song.difficulty != null)
    .map(song => ({ ...song, id: song.id, name: song.name, libraryId: song.id, artist: song.artist || '' }))
}

async function loadPool(roundId: string) {
  const grouped = await getGroupingMode(roundId) === 'song'
  if (grouped) {
    const { options } = await getSongGroupOptions(roundId)
    const pool = options.filter(song => song.difficulty != null).map(song => ({
      ...song, id: song.songId, name: song.songName, libraryId: song.songId,
    }))
    return { grouped, pool, missing: options.length - pool.length }
  }
  const rows = await getRoundSongs(roundId)
  const pool = rows.flatMap(row => row.song ? [{ ...row.song, id: row.id, libraryId: row.songId }] : [])
  return { grouped, pool, missing: rows.length - pool.length }
}

async function loadRound() {
  const current = ++request
  const id = 'round-' + round.value
  loading.value = true
  const [pool, teams, library] = await Promise.allSettled([loadPool(id), getRoundTeams(id), loadLibrary()])
  if (current !== request) return

  const messages = []
  if (pool.status === 'fulfilled') {
    bySong.value = pool.value.grouped
    songs.value = pool.value.pool
    if (pool.value.missing) messages.push('有 ' + pool.value.missing + ' 首曲目缺少评分参数，未纳入对照。')
  } else {
    messages.push(songs.value.length ? '曲目更新失败，当前显示上次读取的本轮曲目。' : '未能读取本轮曲目，可以刷新重试。')
  }
  if (teams.status === 'fulfilled') {
    roundTeams.value = teams.value.map(team => ({
      id: team.id,
      name: team.name,
      memberIds: team.members?.length ? team.members.map(member => member.playerId) : team.memberIds || []
    }))
    memberIds.value = roundTeams.value.flatMap(team => team.memberIds)
  } else {
    messages.push('未能更新本轮已组队名单。')
  }
  if (library.status === 'fulfilled') {
    librarySongs.value = library.value
  } else {
    messages.push(librarySongs.value.length ? '歌曲库更新失败，当前仍使用上次读取的歌曲库。' : '未能读取歌曲库，暂时只能选择本轮已有曲目。')
  }
  notice.value = messages.join(' ')
  loading.value = false
}

watch(round, () => {
  bySong.value = false
  songs.value = []
  librarySongs.value = []
  memberIds.value = []
  roundTeams.value = []
  notice.value = ''
  void loadRound()
}, { immediate: true })
</script>
