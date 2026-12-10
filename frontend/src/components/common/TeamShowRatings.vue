<template>
  <div class="team-ratings">
    <article v-for="stage in orderedStages" :key="stage.id" class="rating-card">
      <header class="round-panel-head">
        <div>
          <h3>{{ stage.teamName || stage.name }}</h3>
          <p v-if="stage.songName">{{ stage.songName }}</p>
        </div>
        <div class="round-toolbar">
          <t-tag v-if="stage.teamRating && (privateView || !pendingRatings(stage).length)"
            class="rating-landing" :theme="ratingTheme(stage.teamRating)" variant="light">团队评级 {{ stage.teamRating }}</t-tag>
          <t-button v-if="canReveal && pendingRatings(stage).length" size="small" theme="primary"
            :disabled="busy" @click="$emit('reveal', stage.id)">揭晓全员评级</t-button>
        </div>
      </header>
      <ShowStageFilm v-if="stage.film" :film="stage.film" />
      <ul class="rating-members" aria-live="polite">
        <li v-for="member in stage.members" :key="member.playerId">
          <div class="rating-row">
            <strong>{{ member.playerName }}</strong>
            <t-tag v-if="visibleRating(stage, member)" class="rating-landing" :theme="ratingTheme(member.stageRating)" variant="light" size="small">
              {{ member.stageRating }}<template v-if="member.stageRatingText"> · {{ member.stageRatingText }}</template>
            </t-tag>
            <t-button v-else-if="canReveal && hasRating(member)" size="small" variant="outline" :disabled="busy"
              :aria-label="'揭晓' + member.playerName + '的评级'"
              @click="$emit('reveal', stage.id, member.playerId)">揭晓评级</t-button>
            <span v-else class="round-inline-note">{{ hasRating(member) ? '评级待揭晓' : '暂无评级' }}</span>
          </div>
          <details v-if="visibleRating(stage, member) && member.ratingRoll != null" class="round-inline-note">
            <summary>掷出 {{ member.ratingRoll }} 点 · 评级过程</summary>
            <div v-if="member.ratingDifficulty != null">
              {{ ratingAttributes[member.ratingMainAttr ?? ''] || '主属性' }} · {{ member.ratingDifficulty }} 面骰
              · 风险值 {{ member.ratingRisk ?? 0 }} · 主属性基准 {{ member.ratingMainBase ?? 0 }}
              <template v-if="member.ratingExcess"> · 超出基准 {{ member.ratingExcess }}</template>
              <template v-if="member.ratingDeficit"> · 低于基准 {{ member.ratingDeficit }}</template>
            </div>
            <div v-if="member.ratingFaces">
              A 面 {{ member.ratingFaces.a }} · B 面 {{ member.ratingFaces.b }} · C 面 {{ member.ratingFaces.c }} · D 面 {{ member.ratingFaces.d }}
            </div>
          </details>
        </li>
      </ul>
    </article>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ScoredStage, StageMemberResult, StageRatingReveal } from '../../types/showFormat'
import ShowStageFilm from './ShowStageFilm.vue'

const props = defineProps<{
  stages: ScoredStage[]
  admin?: boolean
  privateView?: boolean
  canReveal?: boolean
  busy?: boolean
  reveals?: StageRatingReveal[]
}>()
defineEmits<{ reveal: [stageId: string, playerId?: string] }>()

const published = computed(() => new Map(props.reveals?.map(({ stageId, playerIds }) => [stageId, new Set(playerIds)])))
const orderedStages = computed(() => [...props.stages]
  .sort((left, right) => left.group.localeCompare(right.group, 'zh-CN')
    || (left.name || left.teamName || '').localeCompare(right.name || right.teamName || '', 'zh-CN')
    || left.id.localeCompare(right.id)))
const ratingThemes = { S: 'success', A: 'primary', B: 'default', C: 'warning', D: 'danger' } as const
const ratingAttributes: Record<string, string> = { vocal: '声乐', dance: '舞蹈', charm: '魅力' }

function ratingTheme(rating: string | null) {
  return ratingThemes[rating as keyof typeof ratingThemes] ?? 'default'
}

function hasRating(member: StageMemberResult) {
  return member.ratingAvailable ?? Boolean(member.stageRating)
}

function visibleRating(stage: ScoredStage, member: StageMemberResult) {
  return Boolean(member.stageRating && (!props.admin || props.privateView || published.value.get(stage.id)?.has(member.playerId)))
}

function pendingRatings(stage: ScoredStage) {
  return stage.members.filter(member => hasRating(member) && !visibleRating(stage, member))
}
</script>

<style scoped>
.team-ratings { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 12px; }
.rating-card { border: 1px solid var(--td-component-stroke); border-block-start: 3px solid #d6aa59; border-radius: 8px; padding: 14px; min-width: 0; }
.rating-card h3, .rating-card p { margin: 0; }
.rating-members { list-style: none; padding: 0; margin: 8px 0 0; }
.rating-members li { border-top: 1px solid var(--td-component-stroke); padding: 8px 0; }
.rating-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 28px; }
.rating-members summary { cursor: pointer; margin-top: 4px; }
.rating-landing { animation: rating-land 620ms cubic-bezier(.18, .8, .25, 1) both; }
@keyframes rating-land {
  from { opacity: .35; transform: scale(.85); box-shadow: 0 0 16px #f4ba66; }
  55% { opacity: 1; transform: scale(1.1); }
  to { transform: none; }
}
@media (prefers-reduced-motion: reduce) { .rating-landing { animation: none; } }
</style>
