<template>
  <div class="work-view song-difficulty-view" data-layout="results">
    <SongPlanningTabs :round="round" :by-song="bySong" />
    <SongDifficultyPlanner :key="round" :round="round" :songs="songs" :member-ids="memberIds"
      :round-loading="loading" :round-notice="notice" @refresh="loadRound" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import SongDifficultyPlanner from '../../components/admin/SongDifficultyPlanner.vue'
import SongPlanningTabs from '../../components/admin/SongPlanningTabs.vue'
import { getGroupingMode, getRoundSongs, getRoundTeams, getSongGroupOptions } from '../../services/api'
import type { SongLike } from '../../utils/songRating'

const route = useRoute()
const round = computed(() => Number(route.params.round) || 1)
const bySong = ref(false)
const songs = ref<Array<SongLike & { id: string; name: string; libraryId: string }>>([])
const memberIds = ref<string[]>([])
const loading = ref(false)
const notice = ref('')
let request = 0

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
  const [pool, teams] = await Promise.allSettled([loadPool(id), getRoundTeams(id)])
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
    memberIds.value = teams.value.flatMap(team => team.members?.length ? team.members.map(member => member.playerId) : team.memberIds || [])
  } else {
    messages.push('未能更新本轮已组队名单。')
  }
  notice.value = messages.join(' ')
  loading.value = false
}

watch(round, () => {
  bySong.value = false
  songs.value = []
  memberIds.value = []
  notice.value = ''
  void loadRound()
}, { immediate: true })
</script>
