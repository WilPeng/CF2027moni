<template>
  <t-card :title="`大众评审席（${allSeats.length}座）`" class="seats-card">
    <div class="seats-toolbar">
      <t-space>
        <t-tag theme="primary" variant="light">总座位：{{ allSeats.length }}</t-tag>
        <t-tag theme="success" variant="light">已投票：{{ votedSeats.length }}</t-tag>
      </t-space>
      <t-space v-if="votedSeats.length" class="filter-group">
        <t-select v-model="filterGender" placeholder="性别" aria-label="按性别筛选" clearable size="small" style="width:130px">
          <t-option value="" label="全部" />
          <t-option value="男" :label="`男（${genderStats.male}人）`" />
          <t-option value="女" :label="`女（${genderStats.female}人）`" />
        </t-select>
        <t-select v-model="filterAge" placeholder="年龄" aria-label="按年龄筛选" clearable size="small" style="width:130px">
          <t-option value="" label="全部" />
          <t-option v-for="range in ageStats" :key="range.label" :value="range.label" :label="`${range.label}（${range.count}人）`" />
        </t-select>
        <t-select v-model="filterOccupation" placeholder="职业" aria-label="按职业筛选" clearable size="small" style="width:140px">
          <t-option value="" label="全部" />
          <t-option v-for="occupation in occupationStats" :key="occupation.name" :value="occupation.name"
            :label="`${occupation.name}（${occupation.count}人）`" />
        </t-select>
        <t-tag v-if="filterGender || filterAge || filterOccupation" variant="light">{{ filteredSeats.length }} 人</t-tag>
      </t-space>
    </div>

    <div v-if="filteredSeats.length" class="seats-grid">
      <button v-for="seat in filteredSeats" :key="seat.seatNumber" type="button" class="seat-item"
        :class="{ voted: seat.voted }" aria-haspopup="dialog" @click="openSeat(seat)">
        <span class="seat-number">{{ seat.seatNumber }}号评审</span>
        <template v-if="seat.voted">
          <span class="seat-name">{{ seat.name || '未知姓名' }}</span>
          <span v-if="seat.gender || seat.age != null" class="seat-demographics">
            {{ seat.gender }}<template v-if="seat.age != null"> {{ seat.age }}岁</template>
          </span>
          <span class="seat-occupation">{{ seat.occupation || '职业未知' }}</span>
        </template>
        <span v-else class="seat-occupation">未投票</span>
      </button>
    </div>
    <p v-else class="seats-empty">没有符合筛选条件的评审。</p>

    <t-dialog v-model:visible="detailVisible" :header="`${selectedSeat?.seatNumber}号大众评审`"
      width="min(480px, 94vw)" :destroy-on-close="true" :footer="false">
      <div v-if="detail" class="vote-detail">
        <div v-if="selectedSeat?.voted" class="reviewer-profile">
          <span class="profile-tag name">{{ detail.name || selectedSeat.name || '未知姓名' }}</span>
          <span v-if="detail.gender" class="profile-tag gender">{{ detail.gender }}</span>
          <span v-if="detail.age != null" class="profile-tag age">{{ detail.age }}岁</span>
          <span class="profile-tag occupation">{{ detail.occupation || selectedSeat.occupation || '职业未知' }}</span>
        </div>
        <div class="team-votes-section" :class="{ empty: !detail.teamVotes?.length }">
          <div class="section-label">{{ detail.teamVotes?.length ? '为以下舞台投送 YES' : '暂无舞台投票记录' }}</div>
          <div v-if="detail.teamVotes?.length" class="team-votes-list">
            <span v-for="vote in detail.teamVotes" :key="vote.teamId" class="team-vote-tag">{{ vote.teamName }}</span>
          </div>
        </div>
        <div v-if="editing" class="edit-hint">请选择不同的本轮选手</div>
        <div v-for="(vote, index) in detail.votes" :key="vote.voteOrder" class="vote-item">
          <span class="vote-order">第{{ vote.voteOrder }}票</span>
          <t-select v-if="editing" v-model="draftPlayerIds[index]" :disabled="saving" filterable size="small"
            :aria-label="`第${vote.voteOrder}票`" class="vote-select">
            <t-option v-for="player in players" :key="player.playerId" :value="player.playerId" :label="player.playerName" />
          </t-select>
          <strong v-else>{{ vote.playerName || '未知选手' }}</strong>
        </div>
        <p v-if="!detail.votes.length" class="seats-empty">暂无个人喜爱度投票记录。</p>
        <div class="vote-actions">
          <t-button size="small" variant="outline" @click="detailVisible = false">关闭</t-button>
          <t-button v-if="editing" size="small" theme="primary" :loading="saving" @click="saveDetail">保存修改</t-button>
        </div>
      </div>
      <p v-else-if="detailFailed" role="alert" class="seats-empty">
        评审投票加载失败。<t-button v-if="selectedSeat" size="small" variant="text" @click="openSeat(selectedSeat)">重试</t-button>
      </p>
      <div v-else class="vote-detail-loading"><t-loading text="加载中..." size="small" /></div>
    </t-dialog>
  </t-card>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AudienceSeat, AudienceVoteDetail, AudienceVoteDetailResponse, AudienceVoteRankingItem } from '../../types/performance'

const props = defineProps<{
  seats: AudienceSeat[]
  loadDetail: (seatNumber: number) => Promise<AudienceVoteDetailResponse>
  players?: Pick<AudienceVoteRankingItem, 'playerId' | 'playerName'>[]
  saveVotes?: (seatNumber: number, playerIds: string[]) => Promise<boolean>
  saving?: boolean
}>()

const allSeats = computed(() => {
  const seatsByNumber = new Map(props.seats.map(seat => [seat.seatNumber, seat]))
  return Array.from({ length: 1000 }, (_, index): AudienceSeat => {
    const seatNumber = index + 1
    return seatsByNumber.get(seatNumber) || { id: `seat-${seatNumber}`, seatNumber, voted: false }
  })
})
const votedSeats = computed(() => allSeats.value.filter(seat => seat.voted))
const filterGender = ref('')
const filterAge = ref('')
const filterOccupation = ref('')
const genderStats = computed(() => ({
  male: votedSeats.value.filter(seat => seat.gender === '男').length,
  female: votedSeats.value.filter(seat => seat.gender === '女').length
}))
const ageRanges = [
  { label: '18-22岁', min: 18, max: 22 },
  { label: '23-30岁', min: 23, max: 30 },
  { label: '31-40岁', min: 31, max: 40 },
  { label: '41-50岁', min: 41, max: 50 },
  { label: '51-60岁', min: 51, max: 60 }
]
const ageStats = computed(() => ageRanges.map(range => ({
  ...range,
  count: votedSeats.value.filter(seat => seat.age != null && seat.age >= range.min && seat.age <= range.max).length
})))
const occupationStats = computed(() => {
  const counts = new Map<string, number>()
  for (const { occupation } of votedSeats.value) {
    if (occupation) counts.set(occupation, (counts.get(occupation) ?? 0) + 1)
  }
  return Array.from(counts, ([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
})
const filteredSeats = computed(() => {
  const range = ageRanges.find(item => item.label === filterAge.value)
  return allSeats.value.filter(seat =>
    (!filterGender.value || seat.gender === filterGender.value) &&
    (!range || (seat.age != null && seat.age >= range.min && seat.age <= range.max)) &&
    (!filterOccupation.value || seat.occupation === filterOccupation.value)
  )
})

const detailVisible = ref(false)
const selectedSeat = ref<AudienceSeat>()
const detail = ref<AudienceVoteDetail>()
const detailFailed = ref(false)
const draftPlayerIds = ref<string[]>([])
const editing = computed(() => Boolean(props.saveVotes && detail.value?.votes.length))
let detailRequest = 0

async function openSeat(seat: AudienceSeat) {
  const request = ++detailRequest
  selectedSeat.value = seat
  detail.value = undefined
  detailFailed.value = false
  detailVisible.value = true
  try {
    const result = await props.loadDetail(seat.seatNumber)
    if (request !== detailRequest) return
    if (!result.success) {
      detailFailed.value = true
      return
    }
    detail.value = result.detail
    draftPlayerIds.value = result.detail.votes.map(vote => vote.playerId)
  } catch {
    if (request === detailRequest) detailFailed.value = true
  }
}

async function saveDetail() {
  if (!props.saveVotes || !selectedSeat.value || !editing.value || props.saving) return
  const request = detailRequest
  const saved = await props.saveVotes(selectedSeat.value.seatNumber, [...draftPlayerIds.value])
  if (saved && request === detailRequest) detailVisible.value = false
}
</script>

<style lang="scss" scoped>
.seats-card {
  margin-bottom: 16px;
  border-radius: 12px;

  :deep(.t-card__header) { font-weight: 600; }
}

.seats-toolbar, .filter-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.seats-toolbar { justify-content: space-between; margin-bottom: 12px; }
.seats-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 88px), 1fr));
  gap: 4px;
  max-height: 400px;
  overflow: auto;
  padding: 8px;
  border-radius: 8px;
  background: var(--table-header-bg);
}
.seat-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  min-height: 72px;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text-primary);
  font: inherit;
  font-size: 11px;
  line-height: 1.2;
  overflow-wrap: anywhere;
  cursor: pointer;

  &.voted { background: #e8f5e9; }
  &:hover { border-color: var(--accent); }
  &:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
}
.seat-name { font-size: 12px; font-weight: 700; }
.seat-demographics { color: #3860df; }
.seat-number, .seat-occupation, .seats-empty { color: var(--text-secondary); }

.vote-detail { display: flex; flex-direction: column; gap: 12px; }
.reviewer-profile {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 8px;
  background: #eef1f8;
}
.profile-tag {
  padding: 2px 10px;
  border-radius: 12px;
  font-size: 12px;
  color: #fff;

  &.name { background: #047857; font-weight: 600; }
  &.gender { background: #3860df; }
  &.age { background: #8b3ca0; }
  &.occupation { background: #286d9b; }
}
.team-votes-section {
  padding: 10px 12px;
  border-radius: 8px;
  background: #f6ffed;

  &.empty { background: var(--surface-muted); }
}
.section-label { font-size: 13px; color: var(--text-secondary); }
.team-votes-list { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.team-vote-tag { padding: 3px 10px; border-radius: 12px; background: #d7edce; color: #215a28; font-size: 12px; }
.edit-hint { padding: 8px 12px; border-radius: 6px; background: #fff7e6; color: var(--text-secondary); font-size: 13px; }
.vote-item { display: flex; align-items: center; gap: 16px; padding: 10px 12px; border-radius: 8px; background: var(--bg-primary); }
.vote-order { width: 60px; flex-shrink: 0; color: var(--text-secondary); font-size: 13px; }
.vote-select { width: min(200px, 100%); }
.vote-actions { display: flex; justify-content: flex-end; gap: 8px; padding-top: 8px; }
.vote-detail-loading { display: flex; justify-content: center; padding: 32px 0; }
</style>
