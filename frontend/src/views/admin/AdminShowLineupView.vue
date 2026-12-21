<template>
  <div class="work-view" data-layout="flow">
    <header class="view-intro">
      <div><h1>选歌管理</h1><p>第 {{ round }} 公演</p></div>
      <router-link class="round-inline-link"
        :to="{ name: 'AdminRoundPreparation', params: { round }, query: { tab: 'format' } }">修改选歌与派人策略</router-link>
    </header>
    <SongPlanningTabs :round="round" :by-song="route.query.grouping === 'song'" />
    <SongBallotPanel :round-id="'round-' + round" kind="x_show" admin />
    <SongBallotPanel :round-id="'round-' + round" kind="pk_show" :preceding-kinds="['x_show']" admin />
    <ShowLineupPanel :round-id="'round-' + round" mode="songs" admin>
      <template #links>
        <router-link class="round-inline-link"
          :to="{ name: 'AdminRoundTeam', params: { round }, query: { tab: 'lineup' } }">查看参演名单</router-link>
      </template>
    </ShowLineupPanel>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import SongPlanningTabs from '../../components/admin/SongPlanningTabs.vue'
import ShowLineupPanel from '../../components/common/ShowLineupPanel.vue'
import SongBallotPanel from '../../components/common/SongBallotPanel.vue'

const route = useRoute()
const round = computed(() => Number(route.params.round) || 1)
</script>
