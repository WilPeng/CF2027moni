<template>
  <div class="rehearsal-scenes">
    <article v-for="scene in scenes" :key="scene.source.id">
      <h4>{{ scene.label }}</h4>
      <p>{{ scene.text }}</p>
      <details v-if="showSource">
        <summary>查看素材与匹配依据</summary>
        <p v-if="scene.source.theme">{{ scene.source.theme }}</p>
        <ul><li v-for="condition in scene.source.conditions" :key="condition">{{ condition }}</li></ul>
      </details>
    </article>
  </div>
</template>

<script setup lang="ts">
import type { AdminRehearsalFilm } from '../../services/adminRehearsalFilmService'

defineProps<{ scenes: AdminRehearsalFilm['scenes']; showSource?: boolean }>()
</script>

<style scoped>
.rehearsal-scenes article {
  margin-top: 12px;
  padding: 10px 0 10px 14px;
  border-left: 2px solid var(--td-border-level-2-color);
}
.rehearsal-scenes h4 { margin: 0; }
.rehearsal-scenes article > p { margin: 6px 0 8px; max-width: 76ch; line-height: 1.8; overflow-wrap: anywhere; }
.rehearsal-scenes details { font-size: 13px; color: var(--td-text-color-secondary); }
.rehearsal-scenes summary { cursor: pointer; width: fit-content; }
.rehearsal-scenes details p, .rehearsal-scenes ul { margin: 6px 0 0; }
.rehearsal-scenes ul { padding-left: 1.2em; }
</style>
