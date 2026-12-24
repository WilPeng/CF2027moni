<template>
  <div class="admin-preparation work-view" data-layout="flow" data-view="AdminPreparationView">
    <header class="view-intro"><div><h1>预先准备</h1><p>第 {{ currentRound }} 公演</p></div>
      <div class="round-toolbar"><t-button variant="outline" :loading="loading" :disabled="saving" @click="loadData">重新载入</t-button></div>
    </header>
    <RoundSections v-model="section" :sections="sections" label="预先准备" />
    <form v-if="section === 'teams'" class="round-desk" @submit.prevent="handleSave(false)">
      <div class="round-stack">
        <section class="round-panel" aria-labelledby="grouping-heading">
          <div class="round-panel-head"><h2 id="grouping-heading">本轮怎么组队</h2></div>
          <div class="grouping-selector">
            <label for="grouping-mode">组队方式</label>
            <select id="grouping-mode" v-model="config.groupingMode" :disabled="loading || saving">
              <option v-for="mode in visibleModes" :key="mode.value" :value="mode.value">{{ mode.name }}</option>
            </select>
            <p>{{ selectedMode?.desc }}</p>
          </div>
        </section>
        <section v-if="config.groupingMode === 'free'" class="round-panel" aria-labelledby="free-options-heading">
          <div class="round-panel-head">
            <div>
              <h2 id="free-options-heading">各队的队长与曲目</h2>
              <p>两项均可留空。指定队长会立即占一个席位；曲目留空的队伍可以之后选歌。</p>
            </div>
          </div>
          <p v-if="freeSongsError" role="alert">{{ freeSongsError }}</p>
          <div v-else class="free-setup-list">
            <div v-for="(option, index) in config.freeTeamOptions" :key="index" class="free-setup-row">
              <div class="free-setup-team">
                <strong>{{ roundTeams[index]?.name || getTeamLabel(index) }}</strong>
                <span>{{ config.teamSizes[index] }} 席</span>
              </div>
              <label>
                <span>指定队长</span>
                <select v-model="option.captainId" :aria-label="getTeamLabel(index) + '指定队长'" :disabled="loading || saving">
                  <option :value="null">{{ roundTeams[index]?.captainName ? '保留现任队长，不预先指定' : '首位入队者担任' }}</option>
                  <option v-for="player in activePlayers" :key="player.id" :value="player.id"
                    :disabled="config.freeTeamOptions.some((other, i) => i !== index && other.captainId === player.id)">{{ player.name }}</option>
                </select>
              </label>
              <label>
                <span>预分配曲目</span>
                <select v-model="option.songId" :aria-label="getTeamLabel(index) + '预分配曲目'" :disabled="loading || saving">
                  <option :value="null">留待选歌</option>
                  <option v-for="song in freeSongs" :key="song.songId" :value="song.songId"
                    :disabled="config.freeTeamOptions.some((other, i) => i !== index && other.songId === song.songId)">{{ song.songName }}</option>
                </select>
              </label>
            </div>
          </div>
          <p v-if="!freeSongs.length && !freeSongsError && !loading" class="free-setup-note">本轮团秀曲库为空，可以先保存队长和容量。</p>
        </section>
        <section class="round-panel" aria-labelledby="capacity-heading">
          <div class="round-panel-head"><div><h2 id="capacity-heading">设置队伍容量</h2><p>各队容量合计需要覆盖本轮可用选手。</p></div>
            <t-button variant="outline" :disabled="!canBalance || loading || saving" @click="balanceCapacity">按人数均分</t-button>
          </div>
          <label class="round-toolbar"><span>队伍数量</span><t-input-number v-model="config.teamCount" aria-label="队伍数量" :min="1" :max="maxTeams" :disabled="loading || saving" @change="handleTeamCountChange" /></label>
          <div class="team-capacity-grid">
            <label v-for="(_,index) in config.teamSizes" :key="index" class="team-capacity-entry">
              <span>{{ getTeamLabel(index) }}</span>
              <input v-model.number="config.teamSizes[index]" type="number" min="1" :max="maxTeamSize" step="1"
                :aria-label="getTeamLabel(index) + '容量'" :disabled="loading || saving" />
            </label>
          </div>
        </section>
      </div>
      <aside class="round-panel" aria-labelledby="prep-review">
        <div class="round-panel-head"><h2 id="prep-review">保存前核对</h2></div>
        <dl class="round-summary">
          <div><dt>组队方式</dt><dd>{{ selectedMode?.name }}</dd></div>
          <div><dt>可用选手</dt><dd>{{ availablePlayers }} 人</dd></div>
          <div><dt>已配置容量</dt><dd :class="{ 'is-attention': totalMembers !== availablePlayers }">{{ totalMembers }} 人</dd></div>
          <div v-if="totalMembers !== availablePlayers"><dt>人数差额</dt><dd class="is-attention">{{ totalMembers < availablePlayers ? '还缺' : '多出' }} {{ Math.abs(totalMembers - availablePlayers) }} 席</dd></div>
          <template v-if="config.groupingMode === 'free'">
            <div><dt>指定队长</dt><dd>{{ config.freeTeamOptions.filter(option => option.captainId).length }} 队</dd></div>
            <div><dt>预分配曲目</dt><dd>{{ config.freeTeamOptions.filter(option => option.songId).length }} 队</dd></div>
          </template>
        </dl>
        <div class="round-toolbar" style="margin-top:14px">
          <t-button type="submit" theme="primary" :loading="saving" :disabled="!canSave || loading">保存配置</t-button>
          <t-button variant="text" :disabled="!hasChanges || loading || saving" @click="handleReset">撤销修改</t-button>
          <PreviousLineupDialog v-if="hasSavedTeams && !hasChanges && !saving && !loading" :round="currentRound" />
        </div>
        <details v-if="hasSavedTeams" class="round-disclosure">
          <summary>重建队伍</summary><p>清空本轮已有成员、队长和申请后，再按当前容量创建队伍。</p>
          <div class="round-toolbar"><t-button theme="danger" variant="outline" :disabled="!canSave || loading || saving" @click="confirmRebuild">重建队伍</t-button></div>
        </details>
      </aside>
    </form>
    <div v-else-if="section === 'rules'" class="round-stack">
      <section v-if="format?.shows" class="round-panel">
        <div class="round-panel-head">
          <div>
            <h2>团秀投票与总榜计分</h2>
            <p v-if="teamShow?.enabled">{{ teamScoringSummary }}</p>
            <p v-else>本轮未开启团秀。</p>
          </div>
          <t-button v-if="teamShow?.enabled" variant="outline" @click="viewTeamScoring">
            团秀计分配置
          </t-button>
        </div>
      </section>
      <AdminRoundTeamRatingRules :round-id="'round-' + currentRound" :round-number="currentRound"
        :sizes="savedConfig.teamSizes" />
    </div>
    <EliminationStepEditor v-else-if="section === 'elimination'" :key="currentRound" :round="currentRound" />
    <AdminShowFormat v-else-if="format" :state="format" :round-id="'round-' + currentRound"
      :round-number="currentRound" :team-count="savedConfig.teamCount" :can-settle="false" plan-mode @update="format = $event" />
    <section v-else class="round-panel">
      <p v-if="formatError" role="alert">{{ formatError }}</p>
      <t-loading v-else text="正在读取公演赛制…" />
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, ref, reactive, watch } from 'vue'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import { useRoute } from 'vue-router'
import { useSeasonStore } from '../../stores/seasonStore'
import { usePlayerStore } from '../../stores/playerStore'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { updateTeamSetup, getRoundTeams, getFreeTeamSetupSongs, doRequest } from '../../services/api'
import type { FreeTeamSetupOption, GroupingMode } from '../../services/api'
import type { RoundTeam } from '../../types/round'
import { RECRUITMENT_OPTIONS } from '../../types/recruitment'
import RoundSections from '../../components/common/RoundSections.vue'
import AdminShowFormat from '../../components/admin/AdminShowFormat.vue'
import PreviousLineupDialog from '../../components/admin/PreviousLineupDialog.vue'
import AdminRoundTeamRatingRules from '../../components/admin/AdminRoundTeamRatingRules.vue'
import EliminationStepEditor from '../../components/admin/EliminationStepEditor.vue'
import { getAdminShowFormat } from '../../services/showFormatService'
import { scoreSourceLabels } from '../../types/showFormat'
import type { AdminShowFormatState } from '../../types/showFormat'

const route = useRoute()
const seasonStore = useSeasonStore()
const playerStore = usePlayerStore()

const currentRound = computed(() => parseInt(route.params.round as string) || seasonStore.currentRoundNumber)
const saving = ref(false)
const loading = ref(false)
const hasSavedTeams = ref(false)
const loadedRound = ref<number | null>(null)
let loadSequence = 0
const sections = [
  { key: 'teams', label: '组队与容量' },
  { key: 'format', label: '公演赛制' },
  { key: 'rules', label: '团秀记分策略' },
  { key: 'elimination', label: '淘汰步骤' }
] as const
const section = ref<(typeof sections)[number]['key']>('teams')
const format = ref<AdminShowFormatState | null>(null)
const formatError = ref('')
watch(() => route.query.tab, tab => {
  if (tab === 'format' || tab === 'rules' || tab === 'elimination') section.value = tab
}, { immediate: true })
const teamShow = computed(() => format.value?.shows?.find(show => show.kind === 'team_show'))
const teamScoringSummary = computed(() => {
  const show = teamShow.value
  if (!show) return ''
  const bonuses = (show.rankBonuses ?? [show.winnerBonus]).flatMap((points, index) =>
    points > 0 ? ['第 ' + (index + 1) + ' 名 +' + points + ' 分'] : [])
  return [scoreSourceLabels[show.scoreSource], show.includeScore
    ? '原始成绩按 ' + (show.scoreMultiplier ?? 1) + ' 倍计入总榜' : '原始成绩单独展示', ...bonuses].join(' · ')
})

async function viewTeamScoring() {
  section.value = 'format'
  await nextTick()
  document.getElementById('team-show-scoring')?.scrollIntoView({ block: 'start' })
}

// 配置数据
const blankFreeOptions = (): FreeTeamSetupOption => ({ captainId: null, songId: null })
const config = reactive({
  teamCount: 5,
  teamSizes: [6, 6, 6, 6, 6] as number[],
  groupingMode: 'captain' as GroupingMode,
  freeTeamOptions: Array.from({ length: 5 }, blankFreeOptions)
})
const roundTeams = ref<RoundTeam[]>([])
const freeSongs = ref<Awaited<ReturnType<typeof getFreeTeamSetupSongs>>>([])
const freeSongsError = ref('')

// 组队模式
const groupingModes = [
  { value: 'captain', icon: '👑', name: '队长选歌组队', desc: '队长选举 → 队员申请/邀请入队 → 队长选歌' },
  { value: 'captain_choice', icon: '🤝', name: '意向队长分组', desc: '先选队长，选手选意向队长，按匹配分组' },
  { value: 'random', icon: '🎲', name: '随机分组', desc: '管理员一键将全部存活选手随机分入各队' },
  { value: 'balanced', icon: '⚖️', name: '实力均衡分组', desc: '按属性综合分蛇形分配，各队实力尽量均衡' },
  { value: 'captain_draft', icon: '🐍', name: '队长蛇形选人', desc: '队长由系统按实力选出（或管理员指定），蛇形轮流选人' },
  { value: 'free', icon: '🙋', name: '自由组队', desc: '选手自行加入队伍，队长确认后可投掷公演骰子。每队可单独指定队长和曲目。' },
  ...RECRUITMENT_OPTIONS
]

const copyConfig = (source = config) => ({
  ...source, teamSizes: [...source.teamSizes], freeTeamOptions: source.freeTeamOptions.map(option => ({ ...option }))
})
const savedConfig = ref(copyConfig())
const visibleModes = computed(() => config.groupingMode === 'song' || savedConfig.value.groupingMode === 'song'
  ? [{ value: 'song', name: '按歌分组', desc: '按队伍曲目组织分组。' }, ...groupingModes]
  : groupingModes)
const selectedMode = computed(() => visibleModes.value.find(mode => mode.value === config.groupingMode))
const hasChanges = computed(() => JSON.stringify(config) !== JSON.stringify(savedConfig.value))

// 可用选手数量（排除管理员和已淘汰的选手）
const activePlayers = computed(() => playerStore.users.filter(u => u.role !== 'admin' && u.status !== 'eliminated'))
const availablePlayers = computed(() => activePlayers.value.length)

// 总人数 / 队伍数量上限
const maxTeamSize = 20
// 队伍数量不设固定上限，最多每队 1 人，即不超过可用选手数
const maxTeams = computed(() => Math.max(1, availablePlayers.value))
const totalMembers = computed(() => config.teamSizes.reduce((sum, size) => sum + (Number(size) || 0), 0))

// 是否可保存（仅需队伍结构与人数匹配）
const canSave = computed(() => {
  return loadedRound.value === currentRound.value && totalMembers.value === availablePlayers.value &&
    (config.groupingMode !== 'free' || !freeSongsError.value) &&
    Number.isInteger(config.teamCount) && config.teamCount >= 1 && config.teamCount <= maxTeams.value &&
    config.teamSizes.length === config.teamCount && config.teamSizes.every(size => Number.isInteger(size) && size >= 1 && size <= maxTeamSize)
})

const canBalance = computed(() => Number.isInteger(config.teamCount) && config.teamCount > 0 &&
  availablePlayers.value >= config.teamCount && availablePlayers.value <= config.teamCount * maxTeamSize)

function balanceCapacity() {
  if (!canBalance.value) return
  const base = Math.floor(availablePlayers.value / config.teamCount)
  const remainder = availablePlayers.value % config.teamCount
  config.teamSizes = Array.from({ length: config.teamCount }, (_, index) => base + Number(index < remainder))
}

// 获取队伍标签
function getTeamLabel(index: number): string {
  const labels = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']
  return labels[index] ? `第${labels[index]}队` : `队伍 ${index + 1}`
}

// 队伍数量变化
function handleTeamCountChange(value: number) {
  if (!Number.isInteger(value) || value < 1 || value > maxTeams.value) return
  const oldCount = config.teamSizes.length
  if (value > oldCount) {
    for (let i = oldCount; i < value; i++) {
      config.teamSizes.push(4)
    }
  } else if (value < oldCount) {
    config.teamSizes.splice(value)
  }
  config.freeTeamOptions = Array.from({ length: value }, (_, index) => config.freeTeamOptions[index] || blankFreeOptions())
}

async function handleSave(rebuild: boolean, round = currentRound.value) {
  if (saving.value || loading.value || !canSave.value || round !== currentRound.value) return
  saving.value = true
  try {
    const updated = await updateTeamSetup({
      roundId: `round-${round}`,
      teamCount: config.teamCount,
      teamSizes: [...config.teamSizes],
      groupingMode: config.groupingMode,
      ...(config.groupingMode === 'free' && { freeTeamOptions: config.freeTeamOptions.map(option => ({ ...option })) }),
      rebuild
    })
    if (round === currentRound.value) {
      hasSavedTeams.value = true
      roundTeams.value = updated
      savedConfig.value = copyConfig()
      await Promise.all([loadRoundTeams(round, loadSequence), loadFormat(round, loadSequence)])
    }
    MessagePlugin.success(rebuild ? '队伍已重建' : '配置已保存')
  } catch (e: any) {
    MessagePlugin.error(e.message || '保存失败')
  } finally {
    saving.value = false
  }
}

function confirmRebuild() {
  const round = currentRound.value
  const dialog = DialogPlugin.confirm({
    header: `重建第 ${round} 公演的队伍`,
    body: '此操作会清空本轮的成员、队长和入队申请，再按当前配置创建队伍。自由组队中指定的队长会重新入队。确定继续？',
    theme: 'warning',
    onConfirm: () => {
      dialog.destroy()
      void handleSave(true, round)
    },
    onCancel: () => dialog.destroy()
  })
}

// 重置
function handleReset() {
  Object.assign(config, copyConfig(savedConfig.value))
}

async function loadRoundTeams(round: number, sequence: number) {
  try {
    const result = await getRoundTeams(`round-${round}`)
    if (sequence === loadSequence && round === currentRound.value) roundTeams.value = result
  } catch {
    // The setup response remains available if a follow-up read fails.
  }
}

// 加载数据
async function loadData() {
  const round = currentRound.value
  const sequence = ++loadSequence
  loading.value = true
  loadedRound.value = null
  hasSavedTeams.value = false
  roundTeams.value = []
  freeSongs.value = []
  freeSongsError.value = ''
  format.value = null
  formatError.value = ''
  try {
    const [prep, teams, songs] = await Promise.all([
      doRequest<{ groupingMode: typeof config.groupingMode }>(`/admin/round/${round}/preparation`),
      getRoundTeams(`round-${round}`),
      getFreeTeamSetupSongs(`round-${round}`).then(data => ({ data, error: '' }), () => ({
        data: [], error: '读取本轮团秀曲库失败，请重新载入后再保存自由组队配置。'
      })),
      seasonStore.fetchProgress(),
      playerStore.fetchUsers({ pageSize: 1000 })
    ])
    if (sequence !== loadSequence || round !== currentRound.value) return
    loadedRound.value = round
    config.groupingMode = prep?.groupingMode || 'captain'
    roundTeams.value = teams
    freeSongs.value = songs.data
    freeSongsError.value = songs.error
    hasSavedTeams.value = teams.length > 0
    if (hasSavedTeams.value) {
      config.teamCount = teams.length
      config.teamSizes = teams.map(t => t.maxMembers || t.memberIds?.length || 6)
    } else {
      config.teamCount = 5
      config.teamSizes = [6, 6, 6, 6, 6]
    }
    const songByTeam = new Map(songs.data.map(song => [song.teamId, song.songId]))
    config.freeTeamOptions = Array.from({ length: config.teamCount }, (_, index) => ({
      captainId: teams[index]?.presetCaptainId || null,
      songId: songByTeam.get(teams[index]?.id || '') || null
    }))
    savedConfig.value = copyConfig()
    await loadFormat(round, sequence)
  } catch (e: any) {
    if (sequence === loadSequence) formatError.value = e.message || '读取公演赛制失败'
    if (sequence === loadSequence) MessagePlugin.error(e.message || '加载队伍配置失败')
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}

async function loadFormat(round: number, sequence: number) {
  try {
    const state = await getAdminShowFormat('round-' + round)
    if (sequence === loadSequence) {
      format.value = state
      formatError.value = ''
    }
  } catch (error) {
    if (sequence === loadSequence) {
      format.value = null
      formatError.value = error instanceof Error ? error.message : '读取公演赛制失败'
    }
  }
}

onMounted(loadData)
useSfRefresh(() => loadFormat(currentRound.value, loadSequence),
  /\/season\/(?:set|next)(?:\/|\?|$)|\/performance\/(?:start|restart|show-format\/(?:settle|settle-show|reopen))(?:\/|\?|$)/)

// 切换轮次时重新加载配置
watch(currentRound, () => {
  loadData()
})
</script>

<style lang="scss" scoped>
.admin-preparation {
  max-width: 1800px;
  margin: 0 auto;
  padding: 8px 4px;
  min-height: 100%;
  width: 100%;
}

.grouping-selector { display: grid; grid-template-columns: minmax(0, 320px); gap: 7px; }
.grouping-selector label, .free-setup-row label > span { font-size: .82rem; font-weight: 750; color: var(--ink-muted); }
.grouping-selector p { margin: 0; font-size: .88rem; }
.grouping-selector select, .free-setup-row select {
  min-width: 0;
  width: 100%;
  min-height: 38px;
  padding-inline: 9px;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--ink);
  font: inherit;
}
.grouping-selector select:focus-visible, .free-setup-row select:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.free-setup-list { border: 1px solid var(--line); }
.free-setup-row {
  display: grid;
  grid-template-columns: minmax(75px, .7fr) repeat(2, minmax(0, 1fr));
  align-items: end;
  gap: 8px 14px;
  padding: 10px 12px;
}
.free-setup-row + .free-setup-row { border-top: 1px solid var(--line); }
.free-setup-row label, .free-setup-team { display: grid; min-width: 0; gap: 4px; }
.free-setup-team { align-self: center; overflow-wrap: anywhere; }
.free-setup-team span, .free-setup-note { font-size: .82rem; color: var(--ink-muted); }
@media (max-width: 650px) {
  .free-setup-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .free-setup-team { grid-column: 1 / -1; display: flex; align-items: baseline; gap: 8px; }
}
@media (max-width: 480px) {
  .admin-preparation {
    padding: 4px 0;
  }

}
</style>
