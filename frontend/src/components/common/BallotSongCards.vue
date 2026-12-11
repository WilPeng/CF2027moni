<template>
  <section class="song-pool">
    <h3>{{ heading }}<small v-if="pool.quota > 0">每队 {{ pool.quota }} 个舞台</small></h3>
    <div class="song-grid">
      <article v-for="stage in pool.stages" :key="stage.id" class="song-card">
        <div class="song-card-top">
          <div>
            <h4>{{ stage.songName }}</h4>
            <p v-if="stage.name !== stage.songName" class="round-inline-note">{{ stage.name }}</p>
          </div>
          <t-button v-if="attributes || stage.description" type="button" size="small" variant="outline"
            :aria-label="`${stage.songName}的歌曲细则`" :aria-expanded="expandedStage === stage.id"
            @click="expandedStage = expandedStage === stage.id ? null : stage.id">
            {{ expandedStage === stage.id ? '收起细则' : '歌曲细则' }}
          </t-button>
        </div>
        <p v-if="stage.artist || stage.style" class="round-inline-note">{{ [stage.artist, stage.style].filter(Boolean).join(' · ') }}</p>
        <dl class="song-metrics">
          <div v-if="stage.difficulty != null"><dt>难度</dt><dd>{{ stage.difficulty }} 面骰</dd></div>
          <div v-if="stage.mainAttribute"><dt>主属性</dt><dd>{{ attributesByName[stage.mainAttribute] }}</dd></div>
          <div v-if="stage.baseVocal != null"><dt>声乐基准</dt><dd>{{ stage.baseVocal }}</dd></div>
          <div v-if="stage.baseDance != null"><dt>舞蹈基准</dt><dd>{{ stage.baseDance }}</dd></div>
          <div v-if="stage.risk != null"><dt>风险值</dt><dd>{{ stage.risk }}</dd></div>
        </dl>
        <slot name="stage-action" :stage="stage" />
        <template v-if="expandedStage === stage.id">
          <p v-if="stage.description" class="song-description">{{ stage.description }}</p>
          <SongRatingDetail v-if="attributes" :song="stage" :attributes="attributes" />
        </template>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { BallotPool } from '../../services/songBallotService'
import type { Attrs } from '../../utils/songRating'
import SongRatingDetail from './SongRatingDetail.vue'

defineProps<{ pool: BallotPool; heading: string; attributes?: Attrs }>()
const expandedStage = ref<string | null>(null)
const attributesByName = { vocal: '声乐', dance: '舞蹈', charm: '魅力' }
</script>

<style scoped>
.song-pool { margin-block: 0.75rem 1rem; }
.song-pool h3, .song-card h4 { margin: 0; font-size: 1rem; }
.song-pool h3 small { margin-inline-start: 0.5rem; color: var(--ink-muted); font-weight: normal; }
.song-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 0.6rem; margin-top: 0.5rem; }
.song-card { min-width: 0; overflow-wrap: anywhere; border: 1px solid var(--line); border-radius: 8px; padding: 0.75rem; background: var(--surface); }
.song-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 0.5rem; }
.song-card-top > div { min-width: 0; }
.song-card p { margin: 0.3rem 0 0; }
.song-metrics { display: flex; flex-wrap: wrap; gap: 0.45rem 0.9rem; margin: 0.5rem 0 0; }
.song-metrics div { display: grid; gap: 0.15rem; }
.song-metrics dt { color: var(--ink-muted); font-size: 0.78rem; }
.song-metrics dd { margin: 0; font-weight: 600; }
.song-description { padding-top: 0.45rem; white-space: pre-wrap; }
</style>
