<template>
  <div class="difficulty-planner">
    <header class="difficulty-heading">
      <div>
        <p>第 {{ round }} 公演</p>
        <h1>公演难度校准</h1>
        <span>先选分析名单和歌曲，再看改动前后的评级与选歌机会。</span>
      </div>
      <button class="heading-action" type="button" :disabled="roundLoading || loading" @click="refresh">
        <RefreshIcon aria-hidden="true" />{{ roundLoading || loading ? '正在刷新' : '刷新数据' }}
      </button>
    </header>

    <section class="difficulty-filters" aria-label="试算设置">
      <fieldset class="roster-field">
        <legend>分析哪些选手？</legend>
        <div class="roster-options">
          <label v-for="option in sourceOptions" :key="option.value" class="roster-option">
            <input v-model="source" type="radio" name="difficulty-roster" :value="option.value" :disabled="option.disabled">
            <span><strong>{{ option.label }}</strong><small>{{ option.description }}</small></span>
          </label>
        </div>
      </fieldset>
      <div v-if="source === 'team'" class="team-sample">
        <label>选择已经分好的组
          <select v-model="selectedTeamId" aria-label="选择要分析的组">
            <option value="" disabled>{{ teamChoices.length ? '请选择本轮已分好的组' : '本轮暂无已分好的组' }}</option>
            <option v-for="team in teamChoices" :key="team.id" :value="team.id">{{ team.name }}（{{ team.count }} 人）</option>
          </select>
        </label>
        <p class="panel-note">只分析这个组内的成员，评级和建议不会混入其他组。</p>
      </div>
      <div class="trial-selection">
        <label>要校准哪首歌？
          <input
            v-if="availableLibrarySongs.length"
            v-model="libraryKeyword"
            class="library-search"
            type="search"
            placeholder="搜索歌曲库：歌名或歌手"
            aria-label="搜索歌曲库"
          >
          <select v-model="selectedId" @change="loadSong">
            <option value="">试算一首新歌</option>
            <optgroup v-if="songs.length" label="本轮已经加入的歌曲">
              <option v-for="song in songs" :key="song.id" :value="song.id">{{ songOptionLabel(song) }}</option>
            </optgroup>
            <optgroup v-if="filteredLibrarySongs.length" :label="libraryKeyword ? `歌曲库 · 匹配 ${filteredLibrarySongs.length} 首` : `歌曲库 · ${filteredLibrarySongs.length} 首`">
              <option v-for="song in filteredLibrarySongs" :key="'library-' + song.id" :value="song.id">{{ songOptionLabel(song) }}</option>
            </optgroup>
          </select>
        </label>
        <p v-if="libraryKeyword && !filteredLibrarySongs.length" class="panel-note">歌曲库中没有匹配「{{ libraryKeyword }}」的歌曲。</p>
        <p class="panel-note">{{ selectedFromLibrary ? '这首歌曲来自歌曲库，尚未加入本轮；调整参数后可带入歌曲库表单。' : selectedSong ? '已载入曲库参数，改动后可查看对比。' : '先试一组基准，可预演加入本轮后的影响。' }}</p>
        <div class="tier-control">
          <span id="difficulty-tier-label">目标难度</span>
          <div class="tier-toggle" role="group" aria-labelledby="difficulty-tier-label">
            <button v-for="(item, key) in difficultyTargets" :key="key" type="button" :aria-pressed="tier === key" @click="tier = key">{{ item.label }}</button>
          </div>
        </div>
      </div>
      <div v-if="source === 'custom'" class="custom-sample">
        <label>粘贴选手属性
          <span class="panel-note">每行一人，按 Vocal、Dance、Charm 顺序，用逗号或制表符分开。</span>
          <textarea v-model="customText" rows="3" placeholder="60,42,55&#10;44,70,53" />
        </label>
        <button v-if="!customText.trim()" type="button" class="text-action" @click="customText = '60,42,55\n44,70,53\n54,56,62\n68,55,47\n36,50,53\n59,64,76'">填入 6 人示例</button>
      </div>
    </section>

    <div v-if="roundNotice || (source !== 'custom' && rosterError) || (source === 'custom' && customSample.invalidLine)" class="difficulty-notice" role="status">
      <p v-if="roundNotice">{{ roundNotice }}</p>
      <p v-if="source !== 'custom' && rosterError">{{ rosterError }}</p>
      <p v-if="source === 'custom' && customSample.invalidLine">第 {{ customSample.invalidLine }} 行需要三个非负整数。</p>
    </div>

    <section v-if="!roster.length" class="analysis-panel empty-panel">
      <h2>{{ source !== 'custom' && loading ? '正在加载选手属性…' : '等待选手数据' }}</h2>
      <p>{{ source === 'custom' ? '粘贴属性或填入示例后，即可查看建议。' : '当前名单没有可用属性。可以刷新数据或换一份名单。' }}</p>
    </section>

    <template v-else>
      <dl class="difficulty-metrics">
        <div><dt><UsergroupIcon aria-hidden="true" />参与分析</dt><dd>{{ roster.length }}<small>人</small></dd><span>{{ skippedCount ? skippedCount + ' 人的属性缺失或无效' : rosterSummary }}</span></div>
        <div><dt><ActivityIcon aria-hidden="true" />这首歌 · 预计 B 及以上</dt><dd>{{ forecast ? percent(goodProbability(forecast)) : '—' }}</dd><span>{{ target.label }}参考 {{ range(target.good) }}</span></div>
        <div><dt><ChartBarIcon aria-hidden="true" />这首歌 · 预计 D</dt><dd>{{ forecast ? percent(forecast.D) : '—' }}</dd><span>{{ target.label }}参考 ≤ {{ percent(target.maxD, 0) }}</span></div>
        <div><dt><MusicIcon aria-hidden="true" />本轮 · 选歌困难</dt><dd>{{ poolChoices ? roster.length - poolChoices.covered : '—' }}<small> / {{ roster.length }} 人</small></dd>
          <button v-if="poolChoices" class="text-action" type="button" @click="showCoverage(true)">查看选手名单 ↓</button><span v-else>加入曲目后可查看</span>
        </div>
      </dl>

      <div class="analysis-grid trial-grid">
        <section ref="trialPanel" class="analysis-panel action-section-anchor" tabindex="-1">
          <header class="analysis-title">
            <h2>{{ selectedSong?.name || '试算一首新歌' }}</h2>
            <p>{{ selectedSong ? '调整参数可即时对比评级。' : '选一组起始基准（Vocal / Dance），或手动填写。' }}</p>
          </header>
          <div v-if="!draftStarted" class="parameter-actions start-actions">
            <button v-for="row in suggestions" :key="row.settings.mainAttribute" class="quick-preset" type="button" @click="useSuggestion(row.settings)">
              <span>{{ profiles[row.settings.mainAttribute] }}</span><strong>{{ pair(row.settings) }}</strong><small>试算 →</small>
            </button>
            <div class="start-links">
              <button type="button" class="text-action" @click="jumpTo(suggestionPanel)">查看推荐范围 ↓</button>
              <button type="button" class="text-action" @click="draftStarted = true">手动填写</button>
            </div>
          </div>
          <template v-else>
            <div class="parameter-grid">
              <label class="main-attribute">主属性
                <select v-model="draft.mainAttribute">
                  <option v-for="(label, key) in attributes" :key="key" :value="key">{{ label }}</option>
                </select>
              </label>
              <label>基准 Vocal<input v-model.number="draft.baseVocal" type="number" min="0" step="1"></label>
              <label>基准 Dance<input v-model.number="draft.baseDance" type="number" min="0" step="1"></label>
              <label>骰面数<input v-model.number="draft.difficulty" type="number" min="2" max="10" step="1"></label>
              <label>风险值<input v-model.number="draft.risk" type="number" min="1" max="100" step="1"></label>
            </div>
            <p v-if="!settings" class="parameter-error" role="status">基准至少为 0，骰面数为 2–10，风险值为 1–100。请填写整数。</p>
            <details class="stat-details parameter-help">
              <summary>这些参数怎么影响评级？</summary>
              <p>低于任一项基准会受到缺口惩罚。主属性超出基准越多，越容易出现好评骰面。风险值决定多少属性点算一步，骰面数改变每一面的权重。</p>
            </details>
            <div class="parameter-actions">
              <t-button v-if="draft.difficulty !== 4 || draft.risk !== startingRisk" variant="outline" size="small"
                @click="draft.difficulty = 4; draft.risk = startingRisk">试用 4 面骰 · 风险 {{ startingRisk }}</t-button>
              <t-button v-if="selectedSong" variant="outline" size="small" @click="loadSong">恢复曲库参数</t-button>
              <t-button theme="primary" size="small" :disabled="!settings" @click="editInLibrary">带入歌曲库表单</t-button>
            </div>
            <p class="panel-note">{{ selectedSong ? '在歌曲库确认保存后，会更新全局曲库中这首歌。' : '在歌曲库确认保存后，会在全局曲库新增这首歌。' }}</p>
            <t-checkbox v-if="!selectedSong" v-model="includeDraft">预演把这首新歌加入本轮</t-checkbox>
          </template>
        </section>

        <section class="analysis-panel rating-panel">
          <header class="analysis-title">
            <div class="title-row"><h2>{{ selectedSong ? '改动前后怎么变？' : '不同取向的评级对比' }}</h2><span v-if="forecast" class="status-pill" :class="{ 'is-fit': fitsDraft }">{{ fitsDraft ? '符合档位目标' : '偏离档位目标' }}</span></div>
            <p>{{ savedForecast ? '同一批选手、同一首歌，比较曲库参数和当前试算。' : '每条色带是选手获得 S 到 D 的预计概率。' }}</p>
          </header>
          <div v-if="ratingRows.length" class="plot rating-plot"><DifficultyChart label="曲库参数或建议与当前试算的评级概率" :build="ratingOption" /></div>
          <p v-else class="panel-note">填入有效的骰面数和风险值后可查看对比。</p>
          <ul v-if="forecast" class="grade-readouts" aria-label="当前试算评级概率">
            <li v-for="grade in ratingGrades" :key="grade"><span>{{ grade }}</span><strong>{{ percent(forecast[grade]) }}</strong></li>
          </ul>
          <p v-if="savedForecast && forecast" class="comparison-note" role="status">
            B 及以上 <strong>{{ changeLabel(goodProbability(forecast) - goodProbability(savedForecast)) }}</strong>
            <span aria-hidden="true"> · </span>D <strong>{{ changeLabel(forecast.D - savedForecast.D) }}</strong>
          </p>
          <div v-if="forecast" class="rating-next">
            <p v-if="ratingAdvice" class="panel-note">{{ ratingAdvice }}</p>
            <div class="rating-links">
              <button type="button" class="text-action" @click="jumpTo(playerRatingPanel)">查看逐选手评级概率 ↓</button>
              <button type="button" class="text-action" @click="jumpTo(impactPanel)">查看哪些选手有缺口 ↓</button>
            </div>
          </div>
        </section>
      </div>

      <section ref="playerRatingPanel" class="analysis-panel action-section-anchor" tabindex="-1">
        <header class="analysis-title">
          <h2>逐选手评级概率</h2>
          <p v-if="settings">《{{ selectedSong?.name || '试算新歌' }}》 · {{ roster.length }} 人 · 按当前试算参数计算。现行规则下 E 档概率为 0%。</p>
          <p v-else>选择曲目或填写有效的试算参数后，即可查看每位选手的评级概率。</p>
        </header>
        <div v-if="settings" class="round-table-scroll decision-table" tabindex="0" role="region" aria-label="逐选手评级概率明细">
          <table class="round-table">
            <thead><tr>
              <th scope="col">选手</th>
              <th v-for="grade in ratingGrades" :key="grade" scope="col">{{ grade }}</th>
              <th scope="col">E</th>
            </tr></thead>
            <tbody><tr v-for="person in impactRows" :key="person.id">
              <th scope="row">{{ person.name }}</th>
              <td v-for="grade in ratingGrades" :key="grade">{{ percent(person.rating[grade]) }}</td>
              <td>0%</td>
            </tr></tbody>
          </table>
        </div>
      </section>

      <section v-if="suggestions.length" ref="suggestionPanel" class="analysis-panel action-section-anchor" tabindex="-1">
        <header class="analysis-title">
          <h2>{{ target.label }}档基准建议</h2>
          <p>目标为 S/A {{ range(target.top) }}，B 及以上 {{ range(target.good) }}，D 不超过 {{ percent(target.maxD, 0) }}。主项决定哪项属性推动升档，Vocal 和 Dance 都有门槛。</p>
        </header>
        <div class="suggestion-grid">
          <article v-for="(row, index) in suggestions" :key="row.settings.mainAttribute" class="suggestion-card">
            <div class="title-row">
              <h3><i :class="'skill-' + row.settings.mainAttribute" aria-hidden="true"></i>{{ profiles[row.settings.mainAttribute] }}</h3>
              <span class="status-pill" :class="{ 'is-fit': row.fits }">{{ row.fits ? '符合目标' : '最接近目标' }}</span>
            </div>
            <strong class="suggestion-pair">{{ pair(row.settings) }}</strong><span class="panel-note"> Vocal / Dance</span>
            <p v-if="row.easier && row.harder && pair(row.easier) !== pair(row.harder)" class="panel-note">
              微调范围 {{ pair(row.easier) }} → {{ pair(row.harder) }}
            </p>
            <dl class="suggestion-stats">
              <div><dt>S/A</dt><dd>{{ percent(row.rating.S + row.rating.A) }}</dd></div>
              <div><dt>B 及以上</dt><dd>{{ percent(goodProbability(row.rating)) }}</dd></div>
              <div><dt>D</dt><dd>{{ percent(row.rating.D) }}</dd></div>
              <div><dt title="这组选手拿 B 及以上和 S/A 的机会在三组建议中单独排第一">单独排第一</dt><dd>{{ suggestedChoices?.preferred[index] ?? 0 }} 人</dd></div>
            </dl>
            <t-button variant="outline" size="small" @click="useSuggestion(row.settings)">用这组参数试算 ↑</t-button>
          </article>
        </div>
        <p v-if="suggestions.some(row => !row.fits)" class="panel-note">
          {{ draft.difficulty === 2 ? '2 面骰没有 S 或 A，可以增加骰面数后再试。' : '部分方案未命中目标，可调整风险值或骰面数。' }}
        </p>
      </section>

      <section v-if="settings" ref="impactPanel" class="analysis-panel action-section-anchor" tabindex="-1">
        <header class="analysis-title">
          <h2>谁被这首歌的门槛卡住？</h2>
          <p>点击柱子或下方人数，查看对应选手、还差多少点和他们的评级概率。</p>
        </header>
        <div class="analysis-grid impact-grid">
          <div class="plot impact-plot"><DifficultyChart label="当前曲目的 Vocal 和 Dance 缺口人数" :build="impactOption" @point="pickGap" /></div>
          <div>
            <div class="chip-row" role="group" aria-label="按基准差距筛选选手">
              <button type="button" :aria-pressed="activeGap === null" @click="activeGap = null">全部 {{ roster.length }}</button>
              <button v-for="group in impactGroups" :key="group.key" type="button" :aria-pressed="activeGap === group.key" @click="activeGap = group.key">
                {{ group.label }} {{ group.count }}
              </button>
            </div>
            <div class="round-table-scroll decision-table" tabindex="0" role="region" aria-label="选手属性缺口">
              <table class="round-table">
                <thead><tr><th>选手</th><th>Vocal 缺口</th><th>Dance 缺口</th><th>B 及以上</th><th>D</th></tr></thead>
                <tbody><tr v-for="person in visibleImpact" :key="person.id">
                  <th scope="row">{{ person.name }}</th><td>{{ number(person.gaps.vocal) }}</td><td>{{ number(person.gaps.dance) }}</td>
                  <td>{{ percent(goodProbability(person.rating)) }}<small v-if="person.goodChange !== null && Math.abs(person.goodChange) >= 0.0005" class="cell-note">{{ changeLabel(person.goodChange) }}</small></td><td>{{ percent(person.rating.D) }}</td>
                </tr></tbody>
              </table>
              <p v-if="!visibleImpact.length" class="panel-note">这组没有选手。</p>
            </div>
          </div>
        </div>
      </section>

      <section ref="coveragePanel" class="analysis-panel action-section-anchor" tabindex="-1">
        <header class="analysis-title"><h2>谁还缺一首合适的歌？</h2><p>如果一位选手在每首曲目拿 B 及以上的概率都低于 50%，这里就会标为选歌困难。</p></header>
        <template v-if="poolChoices">
          <div class="coverage-controls">
            <div class="chip-row" role="group" aria-label="筛选选歌困难的选手">
              <button type="button" :aria-pressed="strugglingOnly" @click="strugglingOnly = true">选歌困难 {{ roster.length - poolChoices.covered }} 人</button>
              <button type="button" :aria-pressed="!strugglingOnly" @click="strugglingOnly = false">查看全部 {{ roster.length }} 人</button>
            </div>
            <p v-if="savedPoolChoices" class="panel-note">至少有一首合适的歌 <strong>{{ savedPoolChoices.covered }} → {{ poolChoices.covered }} 人</strong></p>
          </div>
          <div class="round-table-scroll decision-table" tabindex="0" role="region" aria-label="选手最佳曲目">
            <table class="round-table">
              <thead><tr><th>选手</th><th>目前最合适的曲目</th><th>预计 B 及以上</th></tr></thead>
              <tbody><tr v-for="person in visibleCoverage" :key="person.id">
                <th scope="row">{{ person.name }}</th><td>
                  <button v-if="person.song" type="button" class="text-action" @click="selectPoolSong(person.index!, true)">{{ person.song.name }}</button>
                  <span v-if="person.tied" class="panel-note"> 等并列</span>
                </td><td>{{ percent(person.probability) }}</td>
              </tr></tbody>
            </table>
            <p v-if="!visibleCoverage.length" class="panel-note">这批选手每人至少有一首曲目达到 50%。</p>
          </div>
          <p class="panel-note">按个人评级估计，实际选歌还受队伍分配和曲目名额影响。</p>
        </template>
        <p v-else class="panel-note">{{ roundLoading ? '正在读取本轮曲目…' : '从选歌管理加入曲目，或勾选「预演把这首新歌加入本轮」。' }}</p>
      </section>

      <section v-if="poolChoices" class="analysis-panel">
        <header class="analysis-title"><h2>本轮曲目难度对照</h2><p>用 B 及以上和 D 比较难度。点击曲名可直接载入该曲目调参。</p></header>
        <div class="analysis-grid pool-grid">
          <div class="plot pool-plot" :style="{ height: Math.max(175, Math.min(7, pool.length) * 34 + 70) + 'px' }">
            <DifficultyChart label="本轮曲目的 B 及以上概率和 D 概率" :build="poolOption" @point="selectPoolSong($event, true)" />
          </div>
          <div class="round-table-scroll decision-table" tabindex="0" role="region" aria-label="本轮曲目评级明细">
            <table class="round-table">
              <thead><tr><th>曲目</th><th>S/A</th><th>B 及以上</th><th>D</th></tr></thead>
              <tbody><tr v-for="(song, index) in pool" :key="song.id">
                <th scope="row"><button class="text-action" type="button" @click="selectPoolSong(index, true)">{{ song.name }}</button></th>
                <td>{{ percent(song.rating.S + song.rating.A) }}</td><td>{{ percent(goodProbability(song.rating)) }}</td><td>{{ percent(song.rating.D) }}</td>
              </tr></tbody>
            </table>
          </div>
        </div>
      </section>

      <details class="analysis-panel distribution-details" :open="distributionOpen" @toggle="distributionOpen = ($event.currentTarget as HTMLDetailsElement).open">
        <summary>查看 Vocal、Dance、Charm 分布与统计</summary>
        <div v-if="distributionOpen" class="analysis-grid distribution-grid">
          <div class="plot distribution-plot"><DifficultyChart label="Vocal、Dance 和 Charm 的分组人数直方图" :build="distributionOption" /></div>
          <div class="round-table-scroll" tabindex="0" role="region" aria-label="完整属性统计">
            <table class="round-table">
              <thead><tr><th>属性</th><th>最小–最大</th><th>极差</th><th>均值</th><th>中位数</th></tr></thead>
              <tbody><tr v-for="stat in stats" :key="stat.key">
                <th scope="row">{{ attributes[stat.key] }}</th>
                <td>{{ number(stat.min) }}–{{ number(stat.max) }}</td><td>{{ number(stat.range) }}</td>
                <td>{{ number(stat.mean) }}</td><td>{{ number(stat.median) }}</td>
              </tr></tbody>
            </table>
          </div>
        </div>
      </details>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ActivityIcon, ChartBarIcon, MusicIcon, RefreshIcon, UsergroupIcon } from 'tdesign-icons-vue-next'
import DifficultyChart from './DifficultyChart.vue'
import { getUsers } from '../../services/api'
import type { User } from '../../types/user'
import { computeRatingFaces, ratingProbs } from '../../utils/songRating'
import type { Attrs, MainAttr, SongLike } from '../../utils/songRating'
import {
  attributeKeys, difficultyTargets, forecastChoices, forecastRating, goodProbability, isChoiceCovered,
  parseDifficultySample, ratingGrades, recommendDifficulty, songThresholdGaps, summarizeAttributes, targetDistance, thresholdGroups,
} from '../../utils/songDifficulty'
import type { DifficultySettings, DifficultyTier, ThresholdGroup } from '../../utils/songDifficulty'
import { distributionChart, poolComparison, ratingComparison, thresholdImpact } from '../../utils/songDifficultyCharts'
import type { DifficultyChartTheme } from '../../utils/songDifficultyCharts'

interface PlannerSong extends SongLike {
  id: string
  name: string
  libraryId: string
  artist?: string
}

const props = defineProps<{
  round: number
  songs: PlannerSong[]
  librarySongs: PlannerSong[]
  memberIds: string[]
  teams?: Array<{ id: string; name: string; memberIds: string[] }>
  roundLoading: boolean
  roundNotice: string
}>()
const emit = defineEmits<{ refresh: [] }>()
const router = useRouter()
const attributes = { vocal: 'Vocal', dance: 'Dance', charm: 'Charm' }
const profiles = { vocal: 'Vocal 主项', dance: 'Dance 主项', charm: 'Charm 主项' }
const source = ref<'eligible' | 'round' | 'team' | 'custom'>('eligible')
const selectedTeamId = ref('')
const tier = ref<DifficultyTier>('standard')
const customText = ref('')
const customSample = computed(() => parseDifficultySample(customText.value))
const users = ref<User[]>([])
const loading = ref(false)
const rosterError = ref('')
const selectedId = ref('')
const libraryKeyword = ref('')
const roundSongKeys = computed(() => new Set(props.songs.flatMap(song => [song.id, song.libraryId])))
const availableLibrarySongs = computed(() => props.librarySongs.filter(song => !roundSongKeys.value.has(song.id) && !roundSongKeys.value.has(song.libraryId)))
const filteredLibrarySongs = computed(() => {
  const keyword = libraryKeyword.value.trim().toLowerCase()
  if (!keyword) return availableLibrarySongs.value
  return availableLibrarySongs.value.filter(song =>
    song.id === selectedId.value || `${song.name} ${song.artist || ''}`.toLowerCase().includes(keyword)
  )
})
const allSongs = computed(() => [...props.songs, ...availableLibrarySongs.value])
const selectedSong = computed(() => allSongs.value.find(song => song.id === selectedId.value))
const selectedFromLibrary = computed(() => Boolean(selectedSong.value && !props.songs.some(song => song.id === selectedId.value)))
const songOptionLabel = (song: PlannerSong) => song.artist ? `${song.name} · ${song.artist}` : song.name
const includeDraft = ref(false)
const draftStarted = ref(false)
const distributionOpen = ref(false)
const activeGap = ref<ThresholdGroup | null>(null)
const strugglingOnly = ref(true)
const trialPanel = ref<HTMLElement>()
const playerRatingPanel = ref<HTMLElement>()
const suggestionPanel = ref<HTMLElement>()
const coveragePanel = ref<HTMLElement>()
const impactPanel = ref<HTMLElement>()
const draftId = 'new-difficulty-draft'
const defaultDraft = { mainAttribute: 'vocal' as MainAttr, baseVocal: 30, baseDance: 30, difficulty: 4, risk: 10 }
type EditableSettings = { [K in keyof DifficultySettings]: K extends 'mainAttribute' ? MainAttr : number | '' }
const draft = reactive<EditableSettings>({ ...defaultDraft })

function isValidAttrs(value?: Attrs): value is Attrs {
  return Boolean(value && attributeKeys.every(key => typeof value[key] === 'number' && Number.isFinite(value[key]) && value[key] >= 0))
}

const eligibleUsers = computed(() => users.value.filter(user => user.status !== 'eliminated'))
const groupedUsers = computed(() => {
  const memberSet = new Set(props.memberIds)
  return users.value.filter(user => memberSet.has(user.id))
})
const teamChoices = computed(() => (props.teams ?? [])
  .map(team => ({ ...team, count: team.memberIds.length }))
  .filter(team => team.count > 0))
const selectedTeam = computed(() => teamChoices.value.find(team => team.id === selectedTeamId.value) ?? null)
const teamUsers = computed(() => {
  const memberSet = new Set(selectedTeam.value?.memberIds ?? [])
  return users.value.filter(user => memberSet.has(user.id))
})
const sourceOptions = computed(() => [
  { value: 'eligible', label: '当前在赛选手', description: loading.value && !users.value.length ? '正在载入名单' : '未淘汰名单 · ' + eligibleUsers.value.length + ' 人' },
  { value: 'round', label: '全部已组队', description: props.roundLoading && !props.memberIds.length ? '正在读取队伍' : props.memberIds.length ? '用已入队选手的当前属性 · ' + groupedUsers.value.length + ' 人' : '本轮暂无已组队选手', disabled: !props.memberIds.length && source.value !== 'round' },
  { value: 'team', label: '指定已分好的组', description: teamChoices.value.length ? (selectedTeam.value ? selectedTeam.value.name + ' · ' + teamUsers.value.length + ' 人' : '选择一支已经组好的队伍') : '本轮暂无已分好的组', disabled: !teamChoices.value.length && source.value !== 'team' },
  { value: 'custom', label: '粘贴一组属性', description: '提前规划或测试不同阵容' },
])
const sampleUsers = computed(() => source.value === 'round' ? groupedUsers.value
  : source.value === 'team' ? teamUsers.value : eligibleUsers.value)
const rosterSummary = computed(() => source.value === 'team'
  ? selectedTeam.value?.name || '指定已分好的组'
  : sourceOptions.value.find(option => option.value === source.value)?.label || '')
const participants = computed(() => source.value === 'custom'
  ? customSample.value.roster.map((attributes, index) => ({ id: 'custom-' + index, name: '样本 ' + (index + 1), attributes }))
  : sampleUsers.value.filter(user => isValidAttrs(user.attributes)))
const roster = computed(() => participants.value.map(person => person.attributes))
const skippedCount = computed(() => source.value === 'custom' ? 0 : sampleUsers.value.length - roster.value.length)
const stats = computed(() => summarizeAttributes(roster.value))
const startingRisk = computed(() => {
  if (!stats.value.length) return 10
  const spread = Math.max(...stats.value.map(stat => stat.q75 - stat.q25))
  const median = Math.min(...stats.value.map(stat => stat.median))
  return Math.max(1, Math.min(100, Math.round(spread / 4 || median / 5)))
})
const target = computed(() => difficultyTargets[tier.value])

function validInteger(value: number | '', min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

const diceAndRisk = computed(() => {
  const { difficulty, risk } = draft
  return validInteger(difficulty, 2, 10) && validInteger(risk, 1, 100) ? { difficulty, risk } : null
})
const settings = computed<DifficultySettings | null>(() => {
  const { baseVocal, baseDance, mainAttribute } = draft
  if (!draftStarted.value || !diceAndRisk.value || !validInteger(baseVocal, 0) || !validInteger(baseDance, 0)) return null
  return { mainAttribute, baseVocal, baseDance, ...diceAndRisk.value }
})
const forecast = computed(() => settings.value && roster.value.length ? forecastRating(roster.value, settings.value) : null)
const impactRows = computed(() => {
  const current = settings.value
  const saved = selectedSong.value
  if (!current) return []
  return participants.value.map(person => {
    const rating = ratingProbs(computeRatingFaces(person.attributes, current))
    const original = saved ? ratingProbs(computeRatingFaces(person.attributes, saved)) : null
    const goodChange = original ? goodProbability(rating) - goodProbability(original) : null
    return { id: person.id, name: person.name, gaps: songThresholdGaps(person.attributes, current), rating, goodChange }
  }).sort((a, b) => b.rating.D - a.rating.D || goodProbability(a.rating) - goodProbability(b.rating))
})
const impactGroups = computed(() => (Object.keys(thresholdGroups) as ThresholdGroup[]).map(key => ({
  key, label: thresholdGroups[key], count: impactRows.value.filter(person => person.gaps.group === key).length,
})))
const visibleImpact = computed(() => activeGap.value ? impactRows.value.filter(person => person.gaps.group === activeGap.value) : impactRows.value)
const fitsDraft = computed(() => forecast.value && targetDistance(forecast.value, target.value) < 1e-9)
const ratingAdvice = computed(() => {
  const rating = forecast.value
  if (!rating || fitsDraft.value) return ''
  if (rating.D > target.value.maxD) return 'D 偏多。可以先查看哪项缺口影响的人更多，再下调那项基准。'
  const good = goodProbability(rating)
  if (good < target.value.good[0]) return 'B 及以上偏少。可以试着下调主项基准，再观察变化。'
  if (good > target.value.good[1]) return 'B 及以上偏多。可以试着上调基准，再复查 D 的概率。'
  return 'S/A 比例偏离档位目标。可以调整主项基准或风险值，再看各档变化。'
})
const suggestions = computed(() => {
  const mechanics = diceAndRisk.value
  return mechanics ? recommendDifficulty(roster.value, tier.value, mechanics.difficulty, mechanics.risk) : []
})
const suggestedChoices = computed(() => suggestions.value.length
  ? forecastChoices(roster.value, suggestions.value.map(row => row.settings))
  : null)
const savedForecast = computed(() => selectedSong.value ? forecastRating(roster.value, selectedSong.value) : null)
watch(() => [props.songs, props.librarySongs], () => {
  if (selectedId.value && !selectedSong.value) selectedId.value = ''
})
watch(teamChoices, choices => {
  if (selectedTeamId.value && !choices.some(team => team.id === selectedTeamId.value)) selectedTeamId.value = ''
  if (source.value === 'team' && !selectedTeamId.value && choices.length) selectedTeamId.value = choices[0].id
}, { immediate: true })
watch(source, value => {
  if (value === 'team' && !selectedTeamId.value && teamChoices.value.length) selectedTeamId.value = teamChoices.value[0].id
})
const pool = computed(() => {
  const current = settings.value
  const rows = props.songs.map(song => {
    const trial = current && selectedId.value === song.id
    const used = trial ? current : song
    return { id: song.id, name: trial ? song.name + '（试算）' : song.name, used, rating: forecastRating(roster.value, used) }
  })
  if (includeDraft.value && !selectedId.value && current && forecast.value) {
    rows.push({ id: draftId, name: '拟加入的新歌', used: current, rating: forecast.value })
  }
  return rows
})
const poolChoices = computed(() => pool.value.length ? forecastChoices(roster.value, pool.value.map(song => song.used)) : null)
const savedPoolChoices = computed(() => settings.value && (selectedSong.value || includeDraft.value)
  ? forecastChoices(roster.value, props.songs) : null)
const visibleCoverage = computed(() => (poolChoices.value?.matches ?? []).flatMap((match, index) => {
  if (strugglingOnly.value && isChoiceCovered(match.probability)) return []
  const person = participants.value[index]!
  return [{ ...match, id: person.id, name: person.name, song: match.index === null ? null : pool.value[match.index] }]
}).sort((a, b) => a.probability - b.probability))
const ratingRows = computed(() => [
  ...(savedForecast.value ? [{ name: '曲库参数', rating: savedForecast.value }] : []),
  ...(forecast.value ? [{ name: '当前试算', rating: forecast.value }] : []),
  ...(!savedForecast.value ? suggestions.value.map(row => ({ name: profiles[row.settings.mainAttribute], rating: row.rating })) : []),
])

const distributionOption = computed(() => {
  const sample = roster.value
  return (theme: DifficultyChartTheme) => distributionChart(sample, theme)
})
const impactOption = computed(() => {
  const groups = impactGroups.value
  const active = groups.findIndex(group => group.key === activeGap.value)
  return (theme: DifficultyChartTheme) => thresholdImpact(groups, active, theme)
})
const ratingOption = computed(() => {
  const rows = ratingRows.value
  return (theme: DifficultyChartTheme) => ratingComparison(rows, theme)
})
const poolOption = computed(() => {
  const rows = pool.value
  return (theme: DifficultyChartTheme) => poolComparison(rows, theme)
})

const number = (value: number) => value.toLocaleString('zh-CN', { maximumFractionDigits: 1 })
const percent = (value: number, digits = 1) => Number((value * 100).toFixed(digits)) + '%'
const range = (bounds: readonly [number, number]) => bounds.map(value => percent(value, 0)).join('–')
const pair = (song: DifficultySettings) => song.baseVocal + ' / ' + song.baseDance
function changeLabel(value: number) {
  const points = Number((value * 100).toFixed(1))
  return points === 0 ? '持平' : `${points > 0 ? '+' : ''}${points} 个百分点`
}

function jumpTo(panel?: HTMLElement) {
  panel?.focus({ preventScroll: true })
  panel?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
}

function useSuggestion(value: DifficultySettings) {
  Object.assign(draft, value)
  draftStarted.value = true
  void nextTick(() => jumpTo(trialPanel.value))
}

function pickGap(index: number) {
  activeGap.value = impactGroups.value[index]?.key ?? null
}

function showCoverage(onlyStruggling: boolean) {
  strugglingOnly.value = onlyStruggling && (poolChoices.value?.covered ?? 0) < roster.value.length
  jumpTo(coveragePanel.value)
}

function loadSong() {
  const song = selectedSong.value
  activeGap.value = null
  if (!song) {
    Object.assign(draft, defaultDraft)
    draftStarted.value = false
    includeDraft.value = false
    return
  }
  draftStarted.value = true
  const mainAttribute = song.mainAttribute === 'dance' || song.mainAttribute === 'charm' ? song.mainAttribute : 'vocal'
  Object.assign(draft, {
    mainAttribute, baseVocal: song.baseVocal ?? 30, baseDance: song.baseDance ?? 30,
    difficulty: Math.max(2, Math.round(song.difficulty || 3)), risk: Math.max(1, song.risk || 10),
  })
}

function selectPoolSong(index: number, focus = false) {
  const row = pool.value[index]
  if (!row) return
  if (row.id !== draftId && row.id !== selectedId.value) {
    selectedId.value = row.id
    loadSong()
  }
  if (focus) void nextTick(() => jumpTo(trialPanel.value))
}

function editInLibrary() {
  if (!settings.value || (selectedId.value && !selectedSong.value)) return
  void router.push({
    name: 'AdminSongs',
    state: { songDifficultyDraft: { songId: selectedSong.value?.libraryId || '', settings: { ...settings.value } } },
  })
}

async function loadRoster() {
  if (loading.value) return
  loading.value = true
  rosterError.value = ''
  try {
    const first = await getUsers({ page: 1, pageSize: 1000 })
    const roster = new Map(first.list.map(user => [user.id, user]))
    for (let page = 2; page <= Math.ceil(first.total / first.pageSize); page++) {
      const result = await getUsers({ page, pageSize: first.pageSize })
      for (const user of result.list) roster.set(user.id, user)
    }
    users.value = [...roster.values()].filter(user => user.role === 'player' || user.role === 'captain')
  } catch {
    rosterError.value = users.value.length ? '更新失败，当前仍使用上一次读取的属性。' : '无法加载选手属性，可以重试或贴入自定义样本。'
  } finally {
    loading.value = false
  }
}

function refresh() {
  emit('refresh')
  if (source.value !== 'custom') void loadRoster()
}

onMounted(loadRoster)
</script>

<style scoped>
.difficulty-planner { display: grid; gap: 16px; }
.difficulty-heading {
  display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap;
  padding: clamp(20px, 3vw, 32px); border-radius: 17px; color: #fff;
  background: radial-gradient(ellipse at 85% 130%, #4654b4 0%, transparent 58%), linear-gradient(110deg, #152645, #26366c);
}
.difficulty-heading h1 { margin: 3px 0 7px; color: inherit; font-size: clamp(1.65rem, 3vw, 2.45rem); letter-spacing: -.025em; }
.difficulty-heading p { margin: 0; color: #c3d0ff; font-size: .86rem; font-weight: 650; }
.difficulty-heading span { color: #e2e8ff; }
.heading-action {
  display: inline-flex; align-items: center; gap: 6px; min-height: 36px; border: 1px solid #aebdef;
  border-radius: 7px; padding: 5px 11px; background: #e8edff1a; color: #fff; font-weight: 600; white-space: nowrap;
}
.heading-action:hover:enabled { color: #172749; background: #e9efff; }
.heading-action:disabled { opacity: .8; cursor: wait; }
.difficulty-filters, .analysis-panel, .difficulty-metrics > div {
  border: 1px solid var(--line); background: var(--surface); border-radius: var(--radius); box-shadow: var(--depth);
  min-width: 0;
}
.difficulty-filters { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: 14px; padding: 14px 16px; }
.roster-field { min-width: 0; border: 0; padding: 0; margin: 0; }
.roster-field legend, .trial-selection > label { font-size: .9rem; color: var(--ink); font-weight: 700; }
.roster-options { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,150px),1fr)); gap: 6px; margin-top: 6px; }
.roster-option { display: flex; align-items: flex-start; gap: 6px; min-width: 0; padding: 8px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface-muted); cursor: pointer; }
.roster-option input { margin: 3px 0 0; accent-color: var(--accent); }
.roster-option:has(input:checked) { border-color: var(--accent); background: var(--accent-soft); }
.roster-option:has(input:disabled) { color: var(--ink-muted); cursor: default; }
.roster-option strong, .roster-option small { display: block; }
.roster-option strong { line-height: 1.25; font-size: .86rem; }
.roster-option small { margin-top: 4px; font-size: .76rem; color: var(--ink-muted); }
.trial-selection > label, .custom-sample label, .tier-control, .parameter-grid label { display: grid; gap: 5px; font-size: .83rem; font-weight: 600; }
.tier-control, .parameter-grid label { color: var(--ink-muted); }
.trial-selection p { margin: 4px 0 7px; }
.difficulty-filters select, .difficulty-filters textarea, .trial-selection input, .parameter-grid input, .parameter-grid select {
  width: 100%; min-width: 0; min-height: 36px; border: 1px solid var(--line); border-radius: 7px; background: var(--surface-muted);
  color: var(--ink); padding: 6px 9px; font: inherit; font-weight: 500;
}
.custom-sample, .team-sample { grid-column: 1 / -1; }
.custom-sample textarea { resize: vertical; }
.custom-sample .text-action { margin-top: 5px; }
.team-sample label { display: grid; gap: 5px; font-size: .83rem; font-weight: 600; color: var(--ink-muted); }
.team-sample .panel-note { margin: 4px 0 0; }
.tier-toggle { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; border: 1px solid var(--line); background: var(--surface-muted); border-radius: 7px; padding: 3px; }
.tier-toggle button { border: 0; border-radius: 5px; background: transparent; padding: 3px 6px; color: var(--ink-muted); }
.tier-toggle button[aria-pressed='true'] { background: var(--surface); color: var(--accent); box-shadow: var(--depth); font-weight: 700; }
.difficulty-notice { padding: 9px 14px; border-radius: 8px; background: var(--surface-muted); color: var(--danger); }
.difficulty-notice p { margin: 0; }
.difficulty-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 0; }
.difficulty-metrics > div { padding: 13px 15px; }
.difficulty-metrics dt { display: flex; align-items: center; gap: 6px; font-size: .85rem; color: var(--ink-muted); }
.difficulty-metrics dt :deep(svg) { color: var(--accent); }
.difficulty-metrics dd { margin: 5px 0 2px; font-size: clamp(1.35rem, 2.5vw, 2rem); line-height: 1.15; font-weight: 750; font-variant-numeric: tabular-nums; }
.difficulty-metrics dd small { font-size: .77rem; color: var(--ink-muted); margin-left: 4px; white-space: nowrap; }
.difficulty-metrics div > span, .panel-note { color: var(--ink-muted); font-size: .82rem; }
.analysis-grid { min-width: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.analysis-panel { padding: clamp(13px, 1.9vw, 20px); }
.analysis-title { margin-bottom: 9px; }
.analysis-title h2, .empty-panel h2 { margin: 0; font-size: 1.06rem; }
.analysis-title p, .empty-panel p { margin: 4px 0 0; font-size: .84rem; color: var(--ink-muted); }
.plot { min-width: 0; }
.distribution-plot { height: 236px; }
.rating-plot { height: 214px; }
.suggestion-card i { display: inline-block; vertical-align: middle; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; }
.skill-vocal { background: #8873e8; }
.skill-dance { background: #2da9b6; }
.skill-charm { background: #d28442; }
.stat-details { margin-top: 9px; font-size: .83rem; color: var(--ink-muted); }
.stat-details p { margin: 5px 0 0; }
.distribution-details > summary { font-weight: 650; color: var(--ink); }
.distribution-grid { margin-top: 12px; }
.distribution-grid th { white-space: nowrap; }
.trial-grid { grid-template-columns: minmax(250px, .75fr) minmax(0, 1.25fr); }
.parameter-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 11px; }
.main-attribute { grid-column: 1 / -1; }
.parameter-actions { margin-top: 12px; display: flex; flex-wrap: wrap; gap: 7px; }
.start-actions { display: grid; }
.start-links { display: flex; flex-wrap: wrap; gap: 5px 12px; }
.quick-preset { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; column-gap: 8px; width: 100%; padding: 8px 10px; text-align: left; border: 1px solid var(--line); border-radius: 7px; color: var(--ink); background: var(--surface-muted); }
.quick-preset:hover { border-color: var(--accent); background: var(--accent-soft); }
.quick-preset strong { font-variant-numeric: tabular-nums; }
.quick-preset small { color: var(--accent); white-space: nowrap; }
.parameter-error { color: var(--danger); font-size: .82rem; }
.comparison-note { margin: 9px 0 0; padding: 7px 10px; border-radius: 7px; background: var(--surface-muted); color: var(--ink-muted); font-size: .82rem; }
.comparison-note strong { color: var(--ink); }
.rating-next { margin-top: 7px; }
.rating-next p { margin: 0 0 4px; }
.rating-links { display: flex; flex-wrap: wrap; gap: 6px; }
.title-row { display: flex; flex-wrap: wrap; gap: 6px; justify-content: space-between; align-items: center; }
.status-pill { padding: 3px 6px; background: var(--surface-muted); border-radius: 5px; font-size: .72rem; color: var(--ink-muted); }
.status-pill.is-fit { color: var(--good); }
.grade-readouts { display: grid; grid-template-columns: repeat(5,minmax(0,1fr)); gap: 5px; list-style: none; margin: 4px 0 0; padding: 0; }
.grade-readouts li { display: grid; gap: 2px; padding: 6px; border-radius: 7px; background: var(--surface-muted); font-size: .77rem; text-align: center; }
.grade-readouts li span { color: var(--ink-muted); }
.grade-readouts strong { font-variant-numeric: tabular-nums; }
.suggestion-grid { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 11px; }
.suggestion-card { min-width: 0; padding: 12px; border: 1px solid var(--line); border-radius: 9px; background: var(--surface-muted); }
.suggestion-card h3 { margin: 0; font-size: .93rem; }
.suggestion-pair { display: inline-block; margin-top: 8px; font-size: 1.25rem; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.suggestion-card p { margin: 3px 0; }
.suggestion-stats { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 4px; margin: 9px 0; font-size: .78rem; }
.suggestion-stats dt { color: var(--ink-muted); }
.suggestion-stats dd { margin: 2px 0; font-weight: 700; font-variant-numeric: tabular-nums; }
.pool-grid, .impact-grid, .distribution-grid { align-items: start; }
.impact-grid { grid-template-columns: minmax(0, .8fr) minmax(0, 1.2fr); }
.impact-plot { height: 200px; }
.coverage-controls { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 4px 10px; }
.coverage-controls p { margin: 4px 0 7px; }
.chip-row { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 7px; }
.chip-row button { padding: 5px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); color: var(--ink-muted); font-size: .82rem; }
.chip-row button[aria-pressed='true'] { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); font-weight: 650; }
.decision-table { max-height: 286px; }
.decision-table td { white-space: nowrap; font-variant-numeric: tabular-nums; }
.cell-note { display: block; color: var(--ink-muted); font-size: .73rem; }
.decision-table thead th { white-space: nowrap; position: sticky; top: 0; }
.text-action { border: 1px solid var(--button-border); border-radius: 6px; background: transparent; color: var(--accent); padding: 3px 7px; text-align: left; font-size: .82rem; font-weight: 650; overflow-wrap: anywhere; }
.text-action:hover { border-color: var(--accent); background: var(--accent-soft); }
.action-section-anchor { scroll-margin-block-start: 14px; }
@media (max-width: 1060px) { .suggestion-stats { grid-template-columns: repeat(2,minmax(0,1fr)); } }
@media (max-width: 760px) {
  .difficulty-heading { padding: 18px; gap: 11px; }
  .analysis-grid, .trial-grid, .difficulty-filters { grid-template-columns: minmax(0,1fr); }
  .difficulty-metrics { grid-template-columns: repeat(2,minmax(0,1fr)); }
  .suggestion-grid { grid-template-columns: minmax(0,1fr); }
  .suggestion-stats { grid-template-columns: repeat(4,minmax(0,1fr)); }
}
@media (max-width: 520px) {
  .roster-options { grid-template-columns: minmax(0, 1fr); }
  .roster-option span { display: flex; gap: 4px 8px; flex-wrap: wrap; align-items: baseline; }
  .roster-option small { margin-top: 0; }
}
</style>
