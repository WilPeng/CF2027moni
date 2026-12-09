<template>
  <details class="stage-film">
    <summary>{{ film.heading }}</summary>
    <div class="film-scenes">
      <p v-for="scene in film.scenes" :key="scene.label">
        <strong>{{ scene.label }}</strong>
        {{ scene.text }}
      </p>
      <small>情节为虚构演绎</small>
    </div>
  </details>
</template>

<script setup lang="ts">
import type { ShowStageFilmData } from '../../types/showStageExperience'

defineProps<{ film: ShowStageFilmData }>()
</script>

<style scoped>
.stage-film {
  padding: 8px 10px;
  margin: 8px 0;
  border: 1px solid var(--td-component-stroke);
  border-radius: var(--td-radius-default);
  background: var(--td-bg-color-container);
}
.stage-film summary {
  cursor: pointer;
  font-weight: 600;
}
.film-scenes p { margin: 8px 0; line-height: 1.65; }
.film-scenes strong { margin-inline-end: 0.6em; }
.film-scenes small { color: var(--td-text-color-secondary); }
</style>
