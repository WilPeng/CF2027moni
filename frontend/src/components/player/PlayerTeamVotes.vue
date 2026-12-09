<template>
  <section class="round-panel" aria-label="团队得票">
    <div class="round-panel-head"><h2>团队得票</h2></div>
    <div v-if="orderedTeams.length" class="vote-table-wrap">
      <TransitionGroup tag="table" name="vote-order" class="vote-table" aria-label="团队得票排名">
        <colgroup key="columns">
          <col class="rank-column" /><col /><col class="votes-column" /><col class="action-column" />
        </colgroup>
        <thead key="heading">
          <tr><th scope="col">排名</th><th scope="col">队伍与曲目</th><th scope="col">团队得票</th><th scope="col">成员</th></tr>
        </thead>
        <tbody v-for="(team, index) in orderedTeams" :key="team.teamId" :class="{ 'my-team': team.teamId === myTeamId }">
          <tr class="team-row">
            <td><span class="vote-rank" :data-rank="index + 1">{{ index + 1 }}</span></td>
            <th scope="row">
              <strong>{{ team.teamName }}</strong>
              <span class="team-song">{{ team.songName ? '《' + team.songName + '》' : '曲目待定' }}</span>
            </th>
            <td>
              <VoteRevealDigits :votes="team.finalVotes || 0" :reveal="flagsByTeam.get(team.teamId)"
                @digit-settled="pendingDigits.delete(team.teamId + ':' + $event)" />
            </td>
            <td>
              <button type="button" class="member-toggle" :aria-expanded="expandedTeams.has(team.teamId)"
                :aria-label="(expandedTeams.has(team.teamId) ? '收起' : '展开') + team.teamName + '成员'"
                :aria-controls="expandedTeams.has(team.teamId) ? 'vote-members-' + team.teamId : undefined"
                @click="toggleMembers(team.teamId)">
                {{ expandedTeams.has(team.teamId) ? '收起' : '展开' }}
              </button>
            </td>
          </tr>
          <tr v-if="expandedTeams.has(team.teamId)" :id="'vote-members-' + team.teamId" class="member-row">
            <td colspan="4">
              <ul v-if="rostersByTeam.get(team.teamId)?.length" class="vote-members" :aria-label="team.teamName + '成员'">
                <li v-for="member in rostersByTeam.get(team.teamId)" :key="member.id">
                  <span class="member-avatar" aria-hidden="true"><UserAvatar :name="member.name" :avatar="member.avatar ?? undefined" /></span>
                  <span>{{ member.name || '未知选手' }}</span>
                  <small v-if="member.isCaptain">队长</small>
                </li>
              </ul>
              <p v-else class="round-inline-note">暂无成员名单。</p>
            </td>
          </tr>
        </tbody>
      </TransitionGroup>
    </div>
    <p v-else class="round-inline-note">等待公演结算。</p>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import type { TeamPerformanceResult } from '../../types/performance'
import type { RoundTeam } from '../../types/round'
import { compareRevealedTeamVotes, teamVotePositions } from '../../utils/voteRevealTiming'
import UserAvatar from '../common/UserAvatar.vue'
import VoteRevealDigits from '../common/VoteRevealDigits.vue'

const props = defineProps<{ results: TeamPerformanceResult[]; teams: RoundTeam[]; myTeamId: string }>()
const expandedTeams = reactive(new Set<string>())
const pendingDigits = reactive(new Set<string>())
const flagsByTeam = computed(() => new Map(props.results.map(team => [team.teamId, {
  hundreds: !!team.revealHundreds,
  tens: !!team.revealTens,
  units: !!team.revealUnits
}])))
const orderedTeams = computed(() => [...props.results].sort((a, b) => compareRevealedTeamVotes(a, b, pendingDigits)))

// 首次渲染的已揭晓位直接显示，后续新揭晓的位等滚轮停稳再计入名次。
watch(flagsByTeam, (next, previous) => {
  for (const [id, before] of previous) {
    const flags = next.get(id)
    for (const { digit } of teamVotePositions) {
      const key = id + ':' + digit
      if (!flags?.[digit]) pendingDigits.delete(key)
      else if (!before[digit]) pendingDigits.add(key)
    }
  }
})

const rostersByTeam = computed(() => new Map(props.teams.map(team => [team.id, (team.members ?? [])
  .map(member => ({
    id: member.playerId,
    name: member.player?.name,
    avatar: member.player?.avatar,
    isCaptain: member.playerId === team.captainId
  }))
  .sort((a, b) => Number(b.isCaptain) - Number(a.isCaptain) || (a.name || '').localeCompare(b.name || '', 'zh-CN'))
])))

function toggleMembers(teamId: string) {
  if (expandedTeams.has(teamId)) expandedTeams.delete(teamId)
  else expandedTeams.add(teamId)
}
</script>

<style scoped>
.vote-table-wrap { overflow: auto; border: 1px solid var(--line); border-radius: 10px; }
.vote-table { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; }
.rank-column { width: 4.2rem; }
.votes-column { width: 12rem; }
.action-column { width: 5.2rem; }
.vote-table th, .vote-table td { padding: .55rem .65rem; border-bottom: 1px solid var(--line); text-align: center; vertical-align: middle; }
.vote-table thead th { background: var(--surface-muted); color: var(--ink-muted); font-size: .82rem; font-weight: 650; }
.vote-table thead th:nth-child(2), .vote-table th[scope='row'], .vote-table .member-row td { text-align: left; }
.vote-table th[scope='row'] { background: transparent; color: var(--ink); overflow-wrap: anywhere; }
.vote-table tbody:last-child tr:last-child > * { border-bottom: 0; }
.my-team .team-row { background: var(--accent-soft); }
.team-song { display: block; margin-top: .15rem; color: var(--ink-muted); font-size: .84rem; font-weight: 500; }
.vote-rank { display: inline-grid; place-items: center; min-width: 1.8rem; height: 1.8rem; border-radius: 6px; background: var(--surface-muted); color: var(--ink); font-weight: 750; font-variant-numeric: tabular-nums; }
.vote-rank[data-rank='1'] { background: #ffe3a2; color: #4a2d04; }
.vote-rank[data-rank='2'] { background: #dfe7f3; color: #293d59; }
.vote-rank[data-rank='3'] { background: #f0d7c6; color: #59351d; }
.member-toggle { border: 1px solid var(--line); border-radius: 7px; padding: .37rem .55rem; background: var(--surface); color: var(--accent); font: inherit; font-size: .82rem; font-weight: 650; cursor: pointer; white-space: nowrap; }
.member-toggle[aria-expanded='true'], .member-toggle:hover { background: var(--accent-soft); }
.vote-table .member-row td { padding: .65rem .85rem; background: var(--surface-muted); }
.member-row p { margin: 0; }
.vote-members { display: flex; flex-wrap: wrap; gap: .45rem .8rem; margin: 0; padding: 0; list-style: none; }
.vote-members li { display: inline-flex; align-items: center; gap: .35rem; max-width: 100%; font-size: .85rem; overflow-wrap: anywhere; }
.member-avatar { width: 25px; height: 25px; flex: 0 0 25px; border-radius: 50%; background: var(--accent-soft); color: var(--accent); }
.vote-members small { color: var(--ink-muted); white-space: nowrap; }
.vote-order-move { transition: transform 450ms cubic-bezier(.2, .75, .2, 1); }

@media (max-width: 600px) {
  .rank-column { width: 2.45rem; }
  .votes-column { width: 6.4rem; }
  .action-column { width: 3.25rem; }
  .vote-table th, .vote-table td { padding-inline: .27rem; }
  .vote-table :deep(.vote-reveal-digits) { gap: 3px; padding: 3px; }
  .vote-table :deep(.digit-slot) { --digit-height: 36px; width: 25px; border-radius: 6px; }
  .vote-table :deep(.digit-num) { font-size: 23px; }
  .vote-table :deep(.digit-num.wide-digit) { font-size: 17px; }
  .member-toggle { padding-inline: .32rem; }
}
@media (prefers-reduced-motion: reduce) { .vote-order-move { transition: none; } }
</style>
