<template>
  <div class="round-stack rehearsal-workspace">
    <section class="round-panel">
      <div class="round-panel-head">
        <div>
          <h2>赛前小片</h2>
          <p>选择队伍，上传舞台图片，与本队小片一起预览。剧情为虚构演绎。</p>
        </div>
        <t-button v-if="section === 'preview'" variant="outline" :loading="previewLoading" @click="loadPreview">
          刷新本轮小片
        </t-button>
      </div>
      <RoundSections v-model="section" :sections="sections" label="赛前小片分区" />
    </section>

    <template v-if="section === 'preview'">
      <section v-if="previewError || !film" class="round-panel">
        <p v-if="previewError" role="alert">{{ previewError }}</p>
        <t-loading v-else-if="previewLoading" text="正在读取本轮小片…" />
        <p v-else-if="preview?.teamShowEnabled === false">本轮未启用团秀。可以在素材库查看文案。</p>
        <p v-else>本轮还没有参演队伍。完成分组后即可预览各团小片。</p>
      </section>
      <div v-if="film" class="film-desk">
        <aside class="round-panel team-list">
          <h3>本轮队伍</h3>
          <button v-for="item in preview?.films" :key="item.teamId" type="button"
            :aria-pressed="item.teamId === selectedTeamId" @click="selectedTeamId = item.teamId">
            <strong>{{ item.teamName }}</strong>
            <span>{{ item.songName ? '《' + item.songName + '》' : '待选曲' }}</span>
          </button>
        </aside>
        <section class="round-panel film-preview" :aria-label="film.teamName + '赛前小片'">
          <div class="round-panel-head">
            <div>
              <h3>{{ film.teamName }}</h3>
              <p v-if="film.songName">《{{ film.songName }}》</p>
            </div>
            <StagePhotoDialog :key="`${roundId}:${film.teamId}`" :team-id="film.teamId" :round-id="roundId" prominent
              @saved="photoRefresh++" />
          </div>
          <RehearsalStagePhoto :round-id="roundId" :team-id="film.teamId" :team-name="film.teamName" :refresh-key="photoRefresh" />
          <p v-if="film.scenes.length === 1" class="round-inline-note">暂无已生效的训练记录，当前预览为候场片段。</p>
          <AdminRehearsalScenes :scenes="film.scenes" show-source />
        </section>
      </div>
    </template>

    <section v-else class="round-panel library-panel" aria-label="小片素材库">
      <div class="round-panel-head">
        <div>
          <h3>素材库</h3>
          <p v-if="library">共 {{ library.libraryTotal.toLocaleString('zh-CN') }} 条素材。方括号中的角色在队伍小片中换成本团成员姓名。</p>
        </div>
      </div>
      <form class="library-filters" @submit.prevent="applyFilters">
        <label>剧情类型
          <select v-model="category" @change="applyFilters">
            <option value="">全部类型</option>
            <option v-for="item in library?.categories" :key="item.value" :value="item.value">{{ item.label }}</option>
          </select>
        </label>
        <label>出场人数
          <select v-model="scope" @change="applyFilters">
            <option value="">全部人数</option>
            <option v-for="item in scopes" :key="item.value" :value="item.value">{{ item.label }}</option>
          </select>
        </label>
        <label class="keyword-field">搜索文案
          <input v-model.trim="keyword" maxlength="80" placeholder="如 加练、陪练、吵架" />
        </label>
        <t-button type="submit" theme="primary" :loading="libraryLoading">搜索</t-button>
      </form>

      <p v-if="libraryError" role="alert">{{ libraryError }}</p>
      <t-loading v-else-if="libraryLoading && !library" text="正在读取素材库…" />
      <template v-else-if="library">
        <p class="round-inline-note" aria-live="polite">{{ library.total.toLocaleString('zh-CN') }} 条匹配素材</p>
        <p v-if="!library.items.length">没有符合当前条件的素材。</p>
        <article v-for="item in library.items" :key="item.id" class="film-scene">
          <header class="library-item-head">
            <h4>{{ item.theme }}</h4>
            <span class="round-inline-note">{{ item.categoryLabel }} · {{ item.castLabel }}</span>
          </header>
          <p class="scene-text">{{ item.text }}</p>
          <ul class="library-conditions"><li v-for="condition in item.conditions" :key="condition">{{ condition }}</li></ul>
        </article>
        <t-pagination v-if="library.total > library.pageSize" :current="library.page" :total="library.total"
          :page-size="library.pageSize" :page-size-options="[]" :disabled="libraryLoading" theme="simple"
          @current-change="loadLibrary" />
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import RoundSections from '../common/RoundSections.vue'
import RehearsalStagePhoto from '../common/RehearsalStagePhoto.vue'
import AdminRehearsalScenes from './AdminRehearsalScenes.vue'
import StagePhotoDialog from './StagePhotoDialog.vue'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { getAdminRehearsalPreview, getRehearsalLibraryPage } from '../../services/adminRehearsalFilmService'
import type { AdminRehearsalPreview, RehearsalLibraryPage } from '../../services/adminRehearsalFilmService'

const props = defineProps<{ roundId: string }>()
const sections = [{ key: 'preview', label: '本轮预览' }, { key: 'library', label: '素材库' }] as const
const section = ref<'preview' | 'library'>('preview')
const preview = ref<AdminRehearsalPreview | null>(null)
const previewLoading = ref(false)
const previewError = ref('')
const selectedTeamId = ref('')
const photoRefresh = ref(0)
const film = computed(() => preview.value?.films.find(item => item.teamId === selectedTeamId.value))

const scopes = [
  { value: '1', label: '单人' }, { value: '2', label: '双人' }, { value: '3', label: '三人' },
  { value: '4', label: '四人' }, { value: 'team', label: '全团' }, { value: '0', label: '无指定队员' }
]
const category = ref('')
const scope = ref('')
const keyword = ref('')
const submittedKeyword = ref('')
const library = ref<RehearsalLibraryPage | null>(null)
const libraryLoading = ref(false)
const libraryError = ref('')
let previewRequest = 0
let libraryRequest = 0

async function loadPreview() {
  const request = ++previewRequest
  previewLoading.value = true
  previewError.value = ''
  try {
    const data = await getAdminRehearsalPreview(props.roundId)
    if (request !== previewRequest) return
    preview.value = data
    if (!film.value) selectedTeamId.value = data.films[0]?.teamId || ''
  } catch (error) {
    if (request === previewRequest) previewError.value = error instanceof Error ? error.message : '读取小片预览失败'
  } finally {
    if (request === previewRequest) previewLoading.value = false
  }
}

async function loadLibrary(page: number) {
  const request = ++libraryRequest
  libraryLoading.value = true
  libraryError.value = ''
  try {
    const data = await getRehearsalLibraryPage({
      page, keyword: submittedKeyword.value, category: category.value, scope: scope.value
    })
    if (request === libraryRequest) library.value = data
  } catch (error) {
    if (request === libraryRequest) libraryError.value = error instanceof Error ? error.message : '读取素材库失败'
  } finally {
    if (request === libraryRequest) libraryLoading.value = false
  }
}

function applyFilters() {
  submittedKeyword.value = keyword.value
  void loadLibrary(1)
}

watch(() => props.roundId, () => {
  preview.value = null
  selectedTeamId.value = ''
  void loadPreview()
}, { immediate: true })
watch(section, value => {
  if (value === 'library' && !library.value && !libraryLoading.value) void loadLibrary(1)
})
useSfRefresh(loadPreview, /\/(?:concurrent|season|training|teams|songs|performance)(?:\/|$)/)
</script>

<style scoped>
.film-desk {
  display: grid;
  grid-template-columns: minmax(145px, 220px) minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

.team-list {
  display: grid;
  gap: 6px;
}

.team-list button {
  display: grid;
  gap: 4px;
  padding: 9px 10px;
  text-align: left;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  overflow-wrap: anywhere;
}

.team-list button[aria-pressed='true'] {
  color: var(--td-brand-color);
  border-color: var(--td-brand-color);
  background: var(--td-brand-color-light);
}
.team-list button span { font-size: 13px; }
.film-scene {
  margin-top: 12px;
  padding: 10px 0 10px 14px;
  border-left: 2px solid var(--td-border-level-2-color);
}
.film-scene h4, .team-list h3, .round-panel-head h3 { margin: 0; }
.scene-text { margin: 6px 0 8px; line-height: 1.8; max-width: 76ch; overflow-wrap: anywhere; }
.library-conditions { margin: 6px 0 0; padding-left: 1.2em; font-size: 13px; color: var(--td-text-color-secondary); }
.library-filters, .library-item-head { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; }
.library-filters { margin: 0 0 12px; }
.library-filters label { display: grid; gap: 4px; font-size: 13px; }
.keyword-field { flex: 1 1 180px; }
.library-filters select, .library-filters input {
  min-width: 0;
  min-height: 32px;
  padding: 4px 8px;
  border: 1px solid var(--td-border-level-2-color);
  border-radius: 4px;
  background: var(--td-bg-color-container);
  color: inherit;
  font: inherit;
}
.library-item-head { align-items: baseline; }
.library-panel :deep(.t-pagination) { margin-top: 16px; }

@media (max-width: 680px) {
  .film-desk { grid-template-columns: minmax(0, 1fr); }
  .team-list { display: flex; flex-wrap: wrap; align-items: center; }
}
</style>
