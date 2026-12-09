<template>
  <details v-if="film" class="rehearsal-film" open>
    <summary class="film-heading">
      <span class="film-heading-text">
        <strong>{{ publishedOnly ? '公演小片' : '登台前的小片' }}</strong>
        <span>{{ film.teamName }}<template v-if="film.songName"> · 《{{ film.songName }}》</template></span>
      </span>
    </summary>
    <div class="film-content">
      <RoundSections v-if="publishedOnly && films.length > 1" v-model="selectedTeamId" :sections="filmTabs" label="选择队伍小片" />
      <div v-else-if="films.length > 1" class="film-controls">
        <label>
          <span>选择队伍</span>
          <select v-model="selectedTeamId">
            <option v-for="item in films" :key="item.teamId" :value="item.teamId">
              {{ item.teamName }}{{ item.teamId === myTeamId ? '（我的队伍）' : '' }}
            </option>
          </select>
        </label>
      </div>
      <RehearsalStagePhoto :round-id="`round-${round}`" :team-id="film.teamId" :team-name="film.teamName"
        :published-only="publishedOnly" />
      <small>{{ film.scenes.length > 1 ? '根据本轮训练变化选材，情节为虚构演绎' : '候场情景演绎' }}</small>
      <div class="film-scenes" aria-live="polite">
        <p v-for="scene in film.scenes" :key="scene.label">
          <span>{{ scene.label }}</span>
          {{ scene.text }}
        </p>
      </div>
    </div>
  </details>
  <div v-else-if="loadError" class="film-error" aria-live="polite">
    小片暂时无法读取。
    <button type="button" @click="loadFilms">重试</button>
  </div>
  <section v-else-if="publishedOnly" class="round-panel" aria-live="polite">
    <h2>公演小片</h2>
    <p>{{ loading ? '正在读取小片…' : '等待管理员揭晓小片。' }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { getRehearsalFilms } from '../../services/api'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useSfRealtimeStore } from '../../stores/sfRealtimeStore'
import type { RehearsalFilm } from '../../types/performance'
import RoundSections from './RoundSections.vue'
import RehearsalStagePhoto from './RehearsalStagePhoto.vue'

const props = defineProps<{ round: number; publishedOnly?: boolean }>()
const films = ref<RehearsalFilm[]>([])
const selectedTeamId = ref('')
const myTeamId = ref<string | null>(null)
const loadError = ref(false)
const loading = ref(false)
const film = computed(() => films.value.find(item => item.teamId === selectedTeamId.value))
const filmTabs = computed(() => films.value.map(item => ({ key: item.teamId, label: item.teamName })))
const realtime = useSfRealtimeStore()
let requestId = 0
let refreshTimer: number | undefined

async function loadFilms() {
  const request = ++requestId
  loading.value = true
  try {
    const data = await getRehearsalFilms(props.round, props.publishedOnly)
    if (request !== requestId) return
    films.value = data.films
    myTeamId.value = data.myTeamId
    if (!film.value) selectedTeamId.value = data.films.find(item => item.teamId === data.myTeamId)?.teamId || data.films[0]?.teamId || ''
    loadError.value = false
  } catch {
    if (request === requestId) loadError.value = true
  } finally {
    if (request === requestId) loading.value = false
  }
}

watch(() => [props.round, props.publishedOnly], () => {
  films.value = []
  myTeamId.value = null
  selectedTeamId.value = ''
  loadError.value = false
  void loadFilms()
}, { immediate: true })

useSfRefresh(loadFilms, path => props.publishedOnly
  ? /\/performance\/(?:reveal-team|restart|show-format)(?:\/|\?|$)/.test(path)
  : /\/(?:concurrent|season|training|teams|songs|performance)(?:\/|$)/.test(path))

onMounted(() => {
  if (!props.publishedOnly) return
  refreshTimer = window.setInterval(() => {
    if (!realtime.connected && !document.hidden && !loading.value) void loadFilms()
  }, 8000)
})
onUnmounted(() => window.clearInterval(refreshTimer))
</script>

<style scoped>
.rehearsal-film {
  --film-ink: #202c29;
  --film-muted: #4a6058;
  --film-line: #b6c8bc;
  margin: 0 0 18px;
  border: 1px solid var(--film-line);
  border-radius: 12px;
  color: var(--film-ink);
  background: #eef4ed;
}

.film-heading {
  padding: 14px 18px;
  cursor: pointer;
  color: var(--film-ink);
}

.film-heading-text {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 3px 12px;
  max-width: calc(100% - 24px);
  vertical-align: middle;
}

.film-heading strong { font-size: 17px; }
.film-heading-text > span { color: var(--film-muted); overflow-wrap: anywhere; }
.film-content { padding: 0 18px 15px; }
.film-controls { margin: 0 0 12px; }

.film-controls label {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}

.film-controls select {
  max-width: 100%;
  min-height: 34px;
  padding: 4px 8px;
  border: 1px solid var(--film-line);
  border-radius: 6px;
  color: var(--film-ink);
  background: #fff;
  font: inherit;
}

.film-scenes {
  padding: 2px 0 2px 14px;
  border-left: 2px solid #6e9281;
}

.film-scenes p {
  margin: 0 0 8px;
  font-size: 14px;
  line-height: 1.75;
}

.film-scenes p:last-child { margin-bottom: 0; }
.film-scenes p span { margin-right: 5px; font-size: 12px; font-weight: 700; color: var(--film-muted); }
.film-content small { display: block; margin-bottom: 8px; color: var(--film-muted); }
.film-error { margin-bottom: 12px; font-size: 14px; }
.film-error button { color: inherit; text-decoration: underline; cursor: pointer; }
</style>
