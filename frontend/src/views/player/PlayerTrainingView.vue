<template>
  <div class="training-page work-view" data-layout="play" data-view="PlayerTrainingView">
    <div class="page-header">
      <h1>训练中心</h1>
      <p class="subtitle">第{{ currentRound }}公演 · 翻开卡牌提升属性</p>
    </div>

    <!-- 未开放提示 -->
    <div v-if="!isTrainingReleased" class="release-locked-banner">
      <span class="lock-icon">🔒</span>
      <div class="lock-text">
        <div class="lock-title">训练入口尚未开放</div>
        <div class="lock-desc">请等待管理员在并发行动中心开放训练</div>
      </div>
    </div>

    <!-- ===== 属性面板 ===== -->
    <div class="round-desk">
      <section class="round-stack">
        <div v-if="pendingChoices.length" class="round-panel">
          <div class="round-panel-head"><h2>待选择属性</h2></div>
          <div v-for="item in pendingChoices" :key="item.recordId" class="round-toolbar">
            <span>{{ item.cardName }} · {{ describeAttributeChoice(item.pendingChoice) }}</span>
            <t-button theme="primary" size="small" :disabled="!isTrainingReleased || trainingFinished" @click="openAttributeChoice(item.pendingChoice, item.cardName, item.recordId)">选择属性</t-button>
          </div>
        </div>
        <div v-if="pool && pool.totalCards > 0" class="cards-section">
      <div class="pool-header">
        <h2 class="section-title">本轮卡池</h2>
        <div class="pool-controls">
          <t-tag v-if="trainingFinished" theme="success" variant="light">训练已确认结束</t-tag>
          <t-tag v-else variant="light">剩 {{ remainingDraws }} 次 · 已抽 {{ myDrawnCount }} / {{ pool.perPersonDrawCount }}</t-tag>
          <form v-if="pool.display.mode === 'player'" class="pool-controls" @submit.prevent="handleApplyDisplayCount">
            <label for="player-training-display-count">每批展示张数</label>
            <t-input-number id="player-training-display-count" v-model="displayCountDraft" aria-label="每批展示张数"
              size="small" :min="1" :max="MAX_TRAINING_DISPLAY_CARDS" :disabled="poolDrawing || poolLoading" class="pool-display-input" />
            <t-button type="submit" variant="outline" size="small" :disabled="poolDrawing || poolLoading">应用</t-button>
          </form>
          <span v-else class="pool-hint">每批最多 {{ pool.display.cardCount }} 张</span>
          <t-button variant="outline" size="small" :loading="poolLoading" :disabled="poolDrawing || poolLoading" @click="handleRefreshPool">换一批</t-button>
        </div>
      </div>
      <div class="pool-grid" :class="{ 'grid-settling': settlingSlotIndex !== null }">
        <button
          v-for="c in pagedPoolCards"
          :key="c.index"
          type="button"
          class="pool-slot memphis-playground"
          :aria-label="c.drawn ? undefined : settlingSlotIndex === c.index ? `第 ${c.index} 号卡结算中` : `抽取第 ${c.index} 号卡`"
          :disabled="poolDrawing || poolLoading || !isTrainingReleased || trainingFinished || (!c.pendingChoice && (isTrainingLocked || c.drawn))"
          :data-card-type="c.drawn && c.mine ? c.card?.type : undefined"
          :class="{
            mine: c.mine,
            taken: c.drawn && !c.mine,
            settling: settlingSlotIndex === c.index,
            revealed: revealedSlotIndex === c.index
          }"
          @click="handlePoolDraw(c)"
        >
          <span class="pool-card-number">#{{ c.index }}</span>
          <template v-if="settlingSlotIndex === c.index">
            <MemphisOrnaments class="pool-card-art" />
            <span class="pool-card-strip">结算中…</span>
          </template>
          <template v-else-if="c.drawn && c.mine && c.card">
            <span class="pool-card-result">
              <span class="pool-card-type">{{ getTypeLabel(c.card.type) }}</span>
              <strong class="pool-card-name">{{ c.card.name }}</strong>
              <span v-if="!c.pendingChoice" class="pool-card-effect">{{ formatEffect(c.delta || c.card.effect) }}</span>
            </span>
            <span v-if="c.pendingChoice" class="pool-card-strip">选择属性 <span aria-hidden="true">↗</span></span>
          </template>
          <template v-else-if="c.drawn">
            <span class="pool-card-result">
              <strong class="pool-card-name">已抽取</strong>
              <span v-if="c.drawnByName" class="pool-card-effect">{{ c.drawnByName }}</span>
            </span>
          </template>
          <template v-else>
            <MemphisOrnaments class="pool-card-art" />
            <span class="pool-card-strip">
              {{ isTrainingLocked ? '暂不可抽取' : '翻牌' }}
              <span v-if="!isTrainingLocked" aria-hidden="true">↗</span>
            </span>
          </template>
        </button>
      </div>
      <p class="pool-announcement" role="status">{{ poolDrawAnnouncement }}</p>

    </div>
<div v-else class="cards-section">
      <h2 class="section-title">训练卡池</h2>
      <div class="pool-locked">
        <span class="pl-icon">🔒</span>
        <div class="pl-text">
          <div class="pl-title">卡池尚未生成</div>
          <div class="pl-desc">请等待管理员在本轮「卡池设置」中生成卡池后再抽取</div>
        </div>
      </div>
    </div>
        <details v-if="changeLog.length" class="round-disclosure"><summary>查看训练记录 · {{ changeLog.length }} 条</summary><div v-if="changeLog.length > 0" class="log-section">
      <h2 class="section-title">训练记录</h2>
      <div class="work-table-scroll" role="region" aria-label="训练记录表" tabindex="0">
        <table class="log-table">
          <thead>
            <tr>
              <th class="col-idx">#</th>
              <th class="col-name">卡牌</th>
              <th class="col-desc">描述</th>
              <th class="col-effect">效果</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(log, i) in changeLog" :key="i">
              <td class="col-idx">{{ log.cardIndex != null ? `#${log.cardIndex}` : (i + 1) }}</td>
              <td class="col-name">{{ log.cardName }}</td>
              <td class="col-desc">{{ log.desc || '-' }}</td>
              <td class="col-effect">
                <span v-if="log.vocal" :class="log.vocal > 0 ? 'up' : 'down'">🎤{{ log.vocal > 0 ? '+' : '' }}{{ log.vocal }}</span>
                <span v-if="log.dance" :class="log.dance > 0 ? 'up' : 'down'">💃{{ log.dance > 0 ? '+' : '' }}{{ log.dance }}</span>
                <span v-if="log.charm" :class="log.charm > 0 ? 'up' : 'down'">✨{{ log.charm > 0 ? '+' : '' }}{{ log.charm }}</span>
                <t-button v-if="log.pendingChoice && log.recordId" variant="text" size="small" :disabled="!isTrainingReleased || trainingFinished" @click="openAttributeChoice(log.pendingChoice, log.cardName, log.recordId)">选择属性</t-button>
                <span v-else-if="!log.vocal && !log.dance && !log.charm" class="no-effect">无属性变化</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div></details>
      </section>
      <aside class="round-stack" aria-label="训练进度和评级">
        <div class="round-panel"><h2>我的属性与剩余次数</h2><div v-if="attrsLoaded" class="attr-panel">
      <div class="attr-item vocal">
        <span class="attr-icon">🎤</span>
        <div class="attr-body">
          <span class="attr-label">声乐</span>
          <span class="attr-value">{{ attributes.vocal }}</span>
        </div>
        <div class="attr-bar"><div class="attr-fill vocal" :style="{ width: attributes.vocal + '%' }"></div></div>
      </div>
      <div class="attr-item dance">
        <span class="attr-icon">💃</span>
        <div class="attr-body">
          <span class="attr-label">舞蹈</span>
          <span class="attr-value">{{ attributes.dance }}</span>
        </div>
        <div class="attr-bar"><div class="attr-fill dance" :style="{ width: attributes.dance + '%' }"></div></div>
      </div>
      <div class="attr-item charm">
        <span class="attr-icon">✨</span>
        <div class="attr-body">
          <span class="attr-label">魅力</span>
          <span class="attr-value">{{ attributes.charm }}</span>
        </div>
        <div class="attr-bar"><div class="attr-fill charm" :style="{ width: attributes.charm + '%' }"></div></div>
      </div>
      <div class="training-info">
        <span>剩余训练：<strong>{{ remainingDraws }}</strong> 次</span>
        <span>已训练：<strong>{{ trainingCount }}</strong> 次</span>
      </div>
    </div>
<div v-else class="attr-panel attr-panel-loading">
      <t-loading text="加载属性中..." />
    </div></div>
        <div class="finish-rating-section">
      <div class="finish-row">
        <div class="finish-info">
          <span class="finish-title">训练结束确认</span>
          <span class="finish-desc">确认后本轮不可再抽卡，并可投掷公演骰子（个人评级，仅受声乐/舞蹈影响）</span>
        </div>
        <t-button v-if="!trainingFinished" theme="primary" :disabled="!isTrainingReleased || poolDrawing || !!pendingChoices.length" :loading="finishing" @click="handleFinishTraining">确定训练结束</t-button>
        <t-tag v-else theme="success" variant="light">已确认训练结束</t-tag>
      </div>

      <div v-if="trainingFinished" class="rating-box" :class="{ rolling, settling }">
        <div class="rating-title">🎯 个人评级掷骰</div>
        <!-- 骰子：滚动 / 落定 / 已投掷 均显示，点数不消失 -->
        <div v-if="rolling || settling || ratingInfo?.rating" class="dice-anim">
          <div class="dice-face" :class="{ settle: !rolling }">{{ diceDisplay }}</div>
          <div class="dice-hint">{{ rolling ? '骰子投掷中…' : (settling ? '点数已定…' : '最终点数') }}</div>
        </div>
        <template v-if="ratingInfo">
          <template v-if="ratingInfo.rating">
            <div class="rating-result">
              <span class="rr-badge" :class="'r-' + ratingInfo.rating">{{ ratingInfo.rating }}</span>
              <span>{{ ratingText(ratingInfo.rating) }} · 掷出点数 {{ ratingInfo.roll ?? '—' }}</span>
            </div>
            <div class="rating-info-line">本轮队伍和歌曲已锁定。</div>
          </template>
          <template v-else-if="!rolling && !settling">
            <div v-if="ratingInfo.awaitingCaptainApproval" class="rating-warn" role="status">入队待队长确认。确认后即可投掷公演骰子。</div>
            <div v-else-if="!ratingInfo.hasTeam" class="rating-warn">请先加入队伍，再投掷公演骰子</div>
            <div v-else-if="!ratingInfo.hasSong || !ratingInfo.song" class="rating-warn">你的队伍尚未选择歌曲，无法投掷公演骰子</div>
            <template v-else>
              <div class="rating-info-line">
                歌曲「{{ ratingInfo.song.name }}」 · 难度 {{ ratingInfo.song.difficulty }} 面骰 · 风险值 {{ ratingInfo.song.risk }} · 主属性 {{ attrText(ratingInfo.song.mainAttribute) }}
              </div>
              <div class="face-table">
                <div class="face-row"><span class="fr-name">A 完美</span><span class="fr-range">{{ faceRangeText('a') }}</span></div>
                <div class="face-row"><span class="fr-name">B 正常</span><span class="fr-range">{{ faceRangeText('b') }}</span></div>
                <div class="face-row"><span class="fr-name">C 翻车</span><span class="fr-range">{{ faceRangeText('c') }}</span></div>
                <div class="face-row"><span class="fr-name">D 超级翻车</span><span class="fr-range">{{ faceRangeText('d') }}</span></div>
              </div>
              <div class="rating-info-line">掷骰后，本轮队伍和歌曲将锁定。</div>
              <t-button theme="primary" size="large" @click="handleRollRating">🎲 点击投掷公演骰子</t-button>
            </template>
          </template>
        </template>
        <div v-else-if="!rolling && !settling" class="rating-loading">加载中...</div>
      </div>
    </div>
      </aside>
    </div>
    <t-dialog
      :visible="!!choiceDialog"
      :header="choiceDialog ? choiceDialog.cardName + ' · 选择属性' : '选择属性'"
      :confirm-btn="{ content: '确认选择', disabled: !chosenAttribute, loading: choiceSaving }"
      :cancel-btn="{ content: '稍后选择', disabled: choiceSaving }"
      :close-btn="!choiceSaving"
      :close-on-overlay-click="false"
      width="420px"
      :dialog-style="{ maxWidth: '94vw' }"
      @confirm="confirmAttributeChoice"
      @close="closeAttributeChoice"
      @cancel="closeAttributeChoice"
    >
      <div v-if="choiceDialog" class="attribute-choice">
        <p>{{ describeAttributeChoice(choiceDialog.choice) }}</p>
        <t-radio-group v-model="chosenAttribute" :disabled="choiceSaving" aria-label="候选属性">
          <t-radio v-for="attr in choiceDialog.choice.attributes" :key="attr" :value="attr">
            {{ attributeLabels[attr] }} · 当前 {{ attributes[attr] }}
          </t-radio>
        </t-radio-group>
      </div>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '../../stores/authStore'
import { useTrainingCardStore } from '../../stores/trainingCardStore'
import { usePlayerStore } from '../../stores/playerStore'
import { getConcurrentReleaseStatus, getTrainingPool, drawFromPool, getMyRatingInfo, rollPerformanceRating, finishTraining, applySelfSelect } from '../../services/api'
import { useSfRefresh } from '../../composables/useSfRefresh'
import type { ConcurrentReleaseStatusResponse } from '../../types/season'
import { MessagePlugin } from 'tdesign-vue-next'
import { MAX_TRAINING_DISPLAY_CARDS } from '../../types/training'
import type { TrainingAttribute, TrainingAttributeChoice, TrainingEffect, TrainingPool, TrainingPoolSlot } from '../../types/training'
import { attributeLabels, describeAttributeChoice, describeTrainingEffect } from '../../utils/trainingEffects'
import MemphisOrnaments from '../../components/common/MemphisOrnaments.vue'

const route = useRoute()
const authStore = useAuthStore()
const trainingStore = useTrainingCardStore()
const playerStore = usePlayerStore()

const currentRound = computed(() => parseInt(route.params.round as string) || 1)
let viewSequence = 0
const currentUser = computed(() => authStore.currentUser)

// 并发阶段释放状态
const releaseStatus = ref<ConcurrentReleaseStatusResponse | null>(null)
const isTrainingReleased = computed(() => !!releaseStatus.value?.trainingReleased)

// 属性值（实时响应）
const attributes = reactive({ vocal: 0, dance: 0, charm: 0 })
const attrsLoaded = ref(false)

// 训练次数
const remainingDraws = ref(0)
const trainingCount = ref(0)

// ===== 训练结束确认 & 公演骰子 =====
const trainingFinished = ref(false)
const finishing = ref(false)
const ratingInfo = ref<any>(null)
const rolling = ref(false)
const settling = ref(false)
const diceDisplay = ref(1)
let diceTimer: number | undefined
function ratingText(r: string): string {
  const m: Record<string, string> = { S: '超级完美', A: '完美', B: '正常', C: '翻车', D: '超级翻车' }
  return m[r] || r
}
function attrText(a?: string): string {
  const m: Record<string, string> = { vocal: '🎤 声乐', dance: '💃 舞蹈', charm: '✨ 魅力' }
  return m[a || 'vocal'] || '—'
}
function faceRangeText(key: 'a' | 'b' | 'c' | 'd'): string {
  const f = ratingInfo.value?.faces?.faces
  if (!f) return '-'
  const total = f.total || 1
  let start = 1
  const mk = (n: number) => {
    if (!n || n <= 0) return '—'
    const s = start
    start += n
    return `${s}${n > 1 ? '-' + (s + n - 1) : ''} 点（${Math.round((n / total) * 100)}%）`
  }
  const map: Record<'a' | 'b' | 'c' | 'd', string> = { a: mk(f.a), b: mk(f.b), c: mk(f.c), d: mk(f.d || 0) }
  return map[key]
}
let latestRatingRequest = 0
async function loadRatingInfo() {
  const sequence = viewSequence
  const request = ++latestRatingRequest
  try {
    const result = await getMyRatingInfo(`round-${currentRound.value}`)
    if (sequence !== viewSequence || request !== latestRatingRequest) return
    ratingInfo.value = result
    trainingFinished.value = !!ratingInfo.value?.finished
    if (ratingInfo.value?.rating && ratingInfo.value?.roll != null) {
      diceDisplay.value = ratingInfo.value.roll
    }
  } catch { /* ignore */ }
}
useSfRefresh(loadRatingInfo, '/performance/reset-rating|/performance/roll-rating-admin|/teams|/songs|/song-ballot')

async function handleFinishTraining() {
  if (finishing.value || poolDrawing.value || !isTrainingReleased.value) return
  if (remainingDraws.value > 0 && !window.confirm(`还剩 ${remainingDraws.value} 次抽卡机会，确定结束训练？`)) return
  const sequence = viewSequence
  finishing.value = true
  try {
    await finishTraining(`round-${currentRound.value}`, true)
    if (sequence !== viewSequence) return
    trainingFinished.value = true
    await loadRatingInfo()
    MessagePlugin.success('已确认训练结束')
  } catch (e: any) {
    if (sequence === viewSequence) MessagePlugin.error(e?.message || '操作失败')
  } finally {
    if (sequence === viewSequence) finishing.value = false
  }
}
async function handleRollRating() {
  if (rolling.value || settling.value || ratingInfo.value?.awaitingCaptainApproval) return
  const ratingRequest = latestRatingRequest
  rolling.value = true
  settling.value = false
  const maxFace = ratingInfo.value?.faces?.difficulty || ratingInfo.value?.song?.difficulty || 6
  diceDisplay.value = 1
  const start = Date.now()
  if (diceTimer) window.clearInterval(diceTimer)
  diceTimer = window.setInterval(() => {
    diceDisplay.value = Math.floor(Math.random() * maxFace) + 1
  }, 70)

  try {
    const res = await rollPerformanceRating(`round-${currentRound.value}`)
    // 至少滚动 1.4s 再定格点数
    const wait = Math.max(0, 1400 - (Date.now() - start))
    if (wait) await new Promise(r => setTimeout(r, wait))
    if (diceTimer) { window.clearInterval(diceTimer); diceTimer = undefined }
    // 先定格最终点数，做一次“落定”动画
    diceDisplay.value = res.roll ?? maxFace
    rolling.value = false
    settling.value = true
    await new Promise(r => setTimeout(r, 650))
    // 再显示评级徽章（带弹出动画）
    if (ratingRequest !== latestRatingRequest) {
      await loadRatingInfo()
    } else if (ratingInfo.value) {
      ratingInfo.value.rating = res.rating
      ratingInfo.value.roll = res.roll
    }
    settling.value = false
    if (ratingInfo.value?.rating) {
      MessagePlugin.success(`掷骰结果：${ratingInfo.value.rating}（${ratingInfo.value.roll ?? '—'} 点）`)
    }
  } catch (e: any) {
    if (diceTimer) { window.clearInterval(diceTimer); diceTimer = undefined }
    rolling.value = false
    settling.value = false
    MessagePlugin.error(e?.message || '投掷失败')
  }
}

const isTrainingLocked = computed(() => remainingDraws.value <= 0 || !isTrainingReleased.value || trainingFinished.value)

// 变动记录
const changeLog = reactive<{
  cardName: string; cardIndex?: number | null; vocal: number; dance: number; charm: number
  desc?: string; recordId?: string; pendingChoice?: TrainingAttributeChoice | null
}[]>([])
const pendingChoices = computed(() => changeLog.flatMap(record =>
  record.pendingChoice && record.recordId
    ? [{ cardName: record.cardName, recordId: record.recordId, pendingChoice: record.pendingChoice }]
    : []
))

// ===== 有限卡池 =====
const pool = ref<TrainingPool | null>(null)
const poolDrawing = ref(false)
const settlingSlotIndex = ref<number | null>(null)
const revealedSlotIndex = ref<number | null>(null)
function flashReveal(index: number) {
  revealedSlotIndex.value = index
  window.setTimeout(() => { if (revealedSlotIndex.value === index) revealedSlotIndex.value = null }, 700)
}
const personalCardCount = ref<number>()
const displayCountDraft = ref<number>()
const displayPreferenceKey = computed(() => authStore.gameKey(`training_card_display_${currentUser.value?.id}`))
const poolLoading = ref(false)
let poolRequestSequence = 0
// 抽样种子：同一 seed 结果稳定（websocket 刷新不乱跳），「换一批」时更换
const poolSeed = ref(Math.floor(Math.random() * 1e9))

const myDrawnCount = computed(() => pool.value?.myDrawnCount || 0)
const pagedPoolCards = computed(() => pool.value?.cards || [])
const poolDrawAnnouncement = computed(() => {
  if (settlingSlotIndex.value !== null) return `第 ${settlingSlotIndex.value} 号卡结算中`
  const revealed = pagedPoolCards.value.find(card => card.index === revealedSlotIndex.value)
  if (!revealed?.card) return ''
  const detail = revealed.pendingChoice ? '请选择属性' : formatEffect(revealed.delta || revealed.card.effect)
  return `抽到「${revealed.card.name}」，${detail}`
})

function validDisplayCount(value: number | undefined): value is number {
  return value !== undefined && Number.isInteger(value) && value >= 1 && value <= MAX_TRAINING_DISPLAY_CARDS
}

watch([personalCardCount, () => pool.value?.display.cardCount, () => pool.value?.display.mode], () => {
  displayCountDraft.value = personalCardCount.value ?? pool.value?.display.cardCount
})

async function refreshPool() {
  const sequence = viewSequence
  poolLoading.value = true
  try {
    await loadPool(true)
  } finally {
    if (sequence === viewSequence) poolLoading.value = false
  }
}

function handleRefreshPool() {
  poolSeed.value = Math.floor(Math.random() * 1e9)
  void refreshPool()
}

function handleApplyDisplayCount() {
  if (pool.value?.display.mode !== 'player' || poolDrawing.value || poolLoading.value) return
  const count = displayCountDraft.value
  if (!validDisplayCount(count)) {
    MessagePlugin.warning(`请输入 1–${MAX_TRAINING_DISPLAY_CARDS} 之间的整数`)
    return
  }
  personalCardCount.value = count
  try { localStorage.setItem(displayPreferenceKey.value, String(count)) } catch { /* 当前页面仍可使用 */ }
  void refreshPool()
}

function formatEffect(effect?: TrainingEffect | null): string {
  return describeTrainingEffect(effect).join(' · ') || '无属性变化'
}

const roundDrawQuota = ref<number | null>(null)

// 用卡池数据同步"已训练 / 剩余训练"（以每人可抽张数为准，修复只显示 3 次的问题）
function syncFromPool() {
  if (!pool.value) return
  trainingCount.value = myDrawnCount.value
  remainingDraws.value = Math.max(0, (pool.value.perPersonDrawCount || 0) - myDrawnCount.value)
}

async function loadPool(showError = false) {
  const sequence = viewSequence
  const request = ++poolRequestSequence
  try {
    const res = await getTrainingPool(`round-${currentRound.value}`, {
      sample: personalCardCount.value,
      seed: poolSeed.value
    })
    if (sequence !== viewSequence || request !== poolRequestSequence) return
    roundDrawQuota.value = res.perPersonDrawCount
    pool.value = res.totalCards > 0 ? res : null
    if (pool.value) syncFromPool()
    else {
      trainingCount.value = res.myDrawnCount ?? changeLog.length
      remainingDraws.value = Math.max(0, res.perPersonDrawCount - trainingCount.value)
    }
  } catch {
    if (showError && sequence === viewSequence && request === poolRequestSequence) MessagePlugin.error('刷新卡池失败')
  }
}

// 重建「训练记录」表格（管理端撤销/补抽后实时同步，含卡牌序号）
async function loadRecordLog() {
  const uid = currentUser.value?.id
  if (!uid) return
  const sequence = viewSequence
  try {
    const roundRecords = await trainingStore.fetchRecords({ userId: uid, round: currentRound.value, pageSize: 1000 })
    if (trainingStore.cards.length === 0) {
      await trainingStore.fetchCards().catch(() => {})
    }
    if (sequence !== viewSequence) return
    const items = roundRecords.map(r => {
      const card = trainingStore.cards.find(c => c.id === r.cardId)
      return {
        recordId: r.id,
        pendingChoice: r.pendingChoice,
        cardName: r.cardName,
        cardIndex: r.cardIndex ?? null,
        desc: card?.description || '',
        vocal: r.effect?.vocal || 0,
        dance: r.effect?.dance || 0,
        charm: r.effect?.charm || 0
      }
    })
    changeLog.splice(0, changeLog.length, ...items)
    if (!pool.value) {
      trainingCount.value = roundRecords.length
      remainingDraws.value = Math.max(0, (roundDrawQuota.value ?? trainingStore.config?.drawsPerPlayer ?? 3) - roundRecords.length)
    }
  } catch { /* ignore */ }
}

// 注意：抽卡本身按需/本地更新，不订阅全服抽卡广播，避免“别人一抽就全服重拉”。
// 仅当管理员改动卡池、撤销记录、修改训练结束状态等（非抽卡写入）时才刷新。
useSfRefresh(async () => {
  const sequence = viewSequence
  await loadPool()
  await loadRecordLog()
  if (sequence !== viewSequence) return
  const uid = currentUser.value?.id
  if (uid) {
    const userData = await playerStore.fetchUserById(uid).catch(() => null)
    if (userData?.attributes && sequence === viewSequence) {
      attributes.vocal = userData.attributes.vocal
      attributes.dance = userData.attributes.dance
      attributes.charm = userData.attributes.charm
      attrsLoaded.value = true
    }
  }
}, (path: string) => path.includes('/training/') && !/\/training\/(pool\/)?draw/.test(path))

async function handlePoolDraw(c: TrainingPoolSlot) {
  if (c.pendingChoice && c.recordId) {
    openAttributeChoice(c.pendingChoice, c.card?.name || '', c.recordId)
    return
  }
  if (!pool.value || c.drawn || isTrainingLocked.value || !currentUser.value) return
  if (poolDrawing.value) return
  poolDrawing.value = true
  settlingSlotIndex.value = c.index
  const sequence = viewSequence
  try {
    const res = await drawFromPool({ roundId: `round-${currentRound.value}`, slotIndex: c.index, playerId: currentUser.value.id })
    if (sequence !== viewSequence) return
    if (res?.attributesAfter) {
      attributes.vocal = res.attributesAfter.vocal ?? attributes.vocal
      attributes.dance = res.attributesAfter.dance ?? attributes.dance
      attributes.charm = res.attributesAfter.charm ?? attributes.charm
    }
    const delta = res?.attrDelta || {}
    changeLog.unshift({
      cardName: res.card?.name || '', cardIndex: res.cardIndex ?? null, desc: formatEffect(res.card?.effect),
      vocal: delta.vocal || 0, dance: delta.dance || 0, charm: delta.charm || 0,
      recordId: res.recordId, pendingChoice: res.pendingChoice
    })

    // ===== 本地更新，不整页重拉（避免卡顿）=====
    c.drawn = true
    c.mine = true
    c.recordId = res.recordId
    c.pendingChoice = res.pendingChoice
    c.drawnByName = currentUser.value.name || ''
    if (res?.card) c.card = res.card
    c.delta = delta
    if (pool.value) {
      pool.value.myDrawnCount = res.drawsTotal - res.remainingDraws
      pool.value.totalFiltered = Math.max(0, (pool.value.totalFiltered || 0) - 1)
    }
    trainingCount.value = res.drawsTotal - res.remainingDraws
    if (typeof res?.remainingDraws === 'number') remainingDraws.value = res.remainingDraws

    settlingSlotIndex.value = null
    flashReveal(c.index)
    if (res.pendingChoice) {
      openAttributeChoice(res.pendingChoice, res.card?.name || '', res.recordId)
    }
  } catch (e: any) {
    if (sequence !== viewSequence) return
    // 卡片可能已被其他选手抽走：本地移除并提示
    if (/抢走|已被|TAKEN|已经被/i.test(e?.message || '')) {
      c.drawn = true
      c.mine = false
      c.drawnByName = '其他选手'
      if (typeof remainingDraws.value === 'number' && remainingDraws.value < 0) remainingDraws.value = 0
    }
    settlingSlotIndex.value = null
    MessagePlugin.error(e.message || '抽卡失败')
  } finally {
    if (sequence === viewSequence) poolDrawing.value = false
  }
}

const choiceDialog = ref<{ choice: TrainingAttributeChoice; cardName: string; recordId: string } | null>(null)
const chosenAttribute = ref<TrainingAttribute | null>(null)
const choiceSaving = ref(false)

function openAttributeChoice(choice: TrainingAttributeChoice, cardName: string, recordId: string) {
  if (choiceDialog.value || !isTrainingReleased.value || trainingFinished.value) return
  chosenAttribute.value = null
  choiceDialog.value = { choice, cardName, recordId }
}

function closeAttributeChoice() {
  if (!choiceSaving.value) choiceDialog.value = null
}

async function confirmAttributeChoice() {
  const request = choiceDialog.value
  const attr = chosenAttribute.value
  if (!request || !attr || choiceSaving.value) return
  const sequence = viewSequence
  choiceSaving.value = true
  try {
    const result = await applySelfSelect(request.recordId, attr)
    if (sequence !== viewSequence) return
    Object.assign(attributes, result.attributes)
    choiceDialog.value = null
    await Promise.all([loadPool(), loadRecordLog()])
  } catch (error: any) {
    if (sequence === viewSequence) MessagePlugin.error(error.message || '保存自选属性失败，请重试')
  } finally {
    if (sequence === viewSequence) choiceSaving.value = false
  }
}

// 类型显示
function getTypeLabel(type: string): string {
  const m: Record<string, string> = { vocal: '声乐', dance: '舞蹈', charm: '魅力', mixed: '综合', event: '事件', self_select: '自主特训' }
  return m[type] || type
}

async function loadReleaseStatus() {
  const sequence = viewSequence
  try {
    const result = await getConcurrentReleaseStatus(`round-${currentRound.value}`)
    if (sequence === viewSequence) releaseStatus.value = result
  } catch (e) {
    if (sequence === viewSequence) releaseStatus.value = null
  }
}

async function loadTrainingPage() {
  const sequence = ++viewSequence
  pool.value = null
  poolLoading.value = false
  personalCardCount.value = undefined
  roundDrawQuota.value = null
  choiceDialog.value = null
  choiceSaving.value = false
  poolDrawing.value = false
  finishing.value = false
  settlingSlotIndex.value = null
  trainingFinished.value = false
  ratingInfo.value = null
  releaseStatus.value = null
  changeLog.splice(0)
  trainingCount.value = 0
  remainingDraws.value = 0
  attrsLoaded.value = false
  if (!currentUser.value) return
  try {
    const savedCount = Number(localStorage.getItem(displayPreferenceKey.value))
    if (validDisplayCount(savedCount)) personalCardCount.value = savedCount
  } catch { /* 使用本轮默认张数 */ }
  try {
    const uid = currentUser.value.id

    const [userData] = await Promise.all([
      playerStore.fetchUserById(uid),
      trainingStore.fetchConfig(),
      loadReleaseStatus()
    ])
    if (sequence !== viewSequence) return
    if (userData?.attributes) {
      attributes.vocal = userData.attributes.vocal
      attributes.dance = userData.attributes.dance
      attributes.charm = userData.attributes.charm
    }

    await Promise.all([loadPool(), loadRecordLog(), loadRatingInfo()])
  } catch (e) {
    console.warn('[Training] 加载失败:', e)
  } finally {
    if (sequence === viewSequence) attrsLoaded.value = true
  }
}

watch([currentRound, () => currentUser.value?.id], loadTrainingPage)
onMounted(() => {
  void loadTrainingPage()
  startReleasePolling()
})

let releaseTimer: number | undefined

onBeforeUnmount(() => {
  ++viewSequence
  if (releaseTimer) window.clearInterval(releaseTimer)
  if (diceTimer) window.clearInterval(diceTimer)
})

// 轮询释放状态：管理员开放后选手端自动解锁
async function startReleasePolling() {
  releaseTimer = window.setInterval(() => { if (!document.hidden) loadReleaseStatus() }, 8000)
}
</script>

<style lang="scss" scoped>
.training-page {
  max-width: 1000px;
  margin: 0 auto;
  padding: 0 4px;
color: var(--text-primary);
}

.release-locked-banner {
  display: flex; align-items: center; gap: 12px;
  padding: 14px 16px; margin-bottom: 20px;
  background: var(--color-honey);
  border: var(--memphis-border);
  box-shadow: var(--memphis-shadow);
  .lock-icon { font-size: 24px; }
  .lock-text { flex: 1; }
  .lock-title { font-size: 14px; font-weight: 900; color: #000; }
  .lock-desc { font-size: 12px; color: #000; }
}

.page-header {
  position: relative;
  margin-bottom: 24px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--border-color);
  h1 { font-size: 26px; font-weight: 800; margin: 0 0 6px 0; letter-spacing: 1px; }
  .subtitle { color: var(--text-tertiary); margin: 0; font-size: 14px; }
}

// ===== 属性面板 =====
.attr-panel {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 12px;
  margin-bottom: 24px;

  @media (max-width: 600px) { grid-template-columns: 1fr; }
}

.attr-panel-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 120px;
}

.attr-item {
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 12px;
  padding: 14px;
  position: relative;

  .attr-icon { font-size: 24px; }
  .attr-body {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin: 6px 0 8px;
  }
  .attr-label { font-size: 13px; color: var(--text-tertiary); }
  .attr-value { font-size: 22px; font-weight: 800; }

  .attr-bar {
    height: 4px;
    background: var(--hover-bg);
    border-radius: 0;
    overflow: hidden;
  }
  .attr-fill {
    height: 100%;
    border-radius: 0;
    transition: width 0.5s ease;
  }
  &.vocal .attr-fill { background: var(--color-electric-blue); }
  &.dance .attr-fill { background: var(--color-coral); }
  &.charm .attr-fill { background: var(--color-grape); }
}

.training-info {
  grid-column: 1 / -1;
  display: flex;
  gap: 24px;
  justify-content: center;
  padding: 10px;
  background: var(--hover-bg);
  font-size: 14px;
  color: var(--text-tertiary);
  strong { color: var(--accent); }
}

// ===== 区块标题 =====
.section-title {
  font-size: 17px;
  font-weight: 700;
  margin: 0 0 14px 0;
  display: flex;
  align-items: center;
  gap: 8px;
  .section-sub { font-size: 13px; font-weight: 400; color: var(--text-muted); }
}

// ===== 卡牌网格 =====
.cards-section { margin-bottom: 28px; padding: clamp(16px, 2.4vw, 28px); background: var(--surface); }

// ===== 训练记录表格 =====
.log-section { margin-bottom: 28px; width: 100%; max-width: 700px; }

.log-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;

  thead th {
    text-align: left;
    padding: 10px 12px;
    color: var(--text-muted);
    font-weight: 500;
    font-size: 12px;
    border-bottom: 1px solid var(--border-color);
  }

  tbody tr {
    transition: background 0.2s;
    &:hover { background: var(--hover-bg); }
    border-bottom: 1px solid var(--border-color);
  }

  td {
    padding: 10px 12px;
    vertical-align: middle;
  }

  .col-idx { width: 40px; color: var(--text-muted); }
  .col-name { width: 100px; font-weight: 600; color: var(--text-secondary); }
  .col-desc { color: var(--text-tertiary); font-size: 12px; }
  .col-effect {
    width: 140px;
    text-align: right;
    white-space: nowrap;
    span { margin-left: 6px; }
    .up { color: #2ecc71; }
    .down { color: #e74c3c; }
    .no-effect { color: var(--text-muted); font-size: 12px; }
  }
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(-6px); }
  to { opacity: 1; transform: translateY(0); }
}

// ===== 属性选择 =====
.attribute-choice p { margin: 0 0 12px; color: var(--text-secondary); }
.attribute-choice :deep(.t-radio-group) { display: grid; gap: 8px; width: 100%; }
.attribute-choice :deep(.t-radio) {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--border-color, #333);
  border-radius: 8px;
}
.attribute-choice :deep(.t-radio:hover) { border-color: var(--accent); }
.attribute-choice :deep(.t-radio.t-is-checked) { border-color: var(--accent); background: var(--accent-soft); }

.pool-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.pool-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.pool-display-input { width: 108px; }
.pool-hint { font-size: 12px; color: var(--text-tertiary); }
.pool-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 118px), 1fr));
  gap: 16px;
  padding: 4px 6px 6px 0;
}
.pool-slot {
  --card-color: var(--color-electric-blue);
  --card-hover: var(--color-honey);
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 168px;
  padding: 8px;
  border: var(--memphis-border);
  border-radius: 0;
  background: var(--card-color);
  color: #000;
  box-shadow: var(--memphis-shadow);
  text-align: left;
  transition: background-color var(--memphis-switch), box-shadow var(--memphis-switch);
}
.pool-slot:nth-child(3n + 2) {
  --card-color: var(--color-honey);
  --card-hover: var(--color-electric-blue);
}
.pool-slot:nth-child(3n) { --card-color: var(--color-bubblegum); }
.pool-slot:enabled:is(:hover, :focus-visible) {
  z-index: 1;
  background: var(--card-hover);
  box-shadow: var(--memphis-shadow-hover);
}
.pool-slot:enabled:active {
  translate: 6px 6px;
  box-shadow: none;
  transition: none;
}
.pool-slot:disabled { cursor: default; }
.pool-grid:not(.grid-settling) .pool-slot:disabled:not(.mine, .taken, .settling),
.pool-grid.grid-settling .pool-slot:disabled:not(.settling, .mine) {
  background: var(--surface-muted);
  color: var(--ink);
}
.pool-slot.taken {
  background: var(--surface-muted);
  color: var(--ink);
  box-shadow: 3px 3px 0 #000;
}
.pool-slot.settling {
  background: var(--color-honey);
  box-shadow: var(--memphis-shadow-hover);
  cursor: wait;
}
.pool-slot.mine { --card-color: var(--color-mint); }
.pool-slot.mine[data-card-type="vocal"] { --card-color: var(--color-electric-blue); }
.pool-slot.mine[data-card-type="dance"] { --card-color: var(--color-honey); }
.pool-slot.mine[data-card-type="charm"] { --card-color: var(--color-bubblegum); }
.pool-slot.mine[data-card-type="event"] { --card-color: var(--color-coral); }
.pool-slot.mine[data-card-type="self_select"] { --card-color: var(--color-honey); --card-hover: var(--color-electric-blue); }
.pool-slot.revealed { animation: cardReveal .46s cubic-bezier(.2, .8, .35, 1); }
@keyframes cardReveal {
  from { transform: perspective(580px) rotateY(90deg); }
  to { transform: perspective(580px) rotateY(0); }
}
.pool-card-number, .pool-card-type, .pool-card-strip {
  align-self: flex-start;
  background: #fdf6e3;
  color: #000;
  border: 2px solid #000;
  line-height: 1.2;
}
.pool-card-number {
  padding: 2px 6px;
  font-size: 12px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
}
.pool-card-art {
  flex: 1;
  min-height: 64px;
  --circle-size: 34px;
  --triangle-size: 33px;
  --zigzag-size: 33px;
  --wave-size: 34px;
}
.pool-card-art :deep(.memphis-circle) { top: 0; right: 7%; }
.pool-card-art :deep(.memphis-triangle) { bottom: 3px; left: 9%; }
.pool-card-art :deep(.memphis-zigzag) { top: 8px; left: 1%; }
.pool-card-art :deep(.memphis-wave) { bottom: 7px; right: 0; }
.pool-card-art :deep(.memphis-triangle::after) { inset: 5px 5px 3px; }
.pool-card-strip {
  align-self: stretch;
  display: flex;
  justify-content: space-between;
  gap: 2px 5px;
  padding: 5px;
  font-size: 12px;
  font-weight: 900;
  transition: background-color var(--memphis-switch);
}
.pool-slot:enabled:is(:hover, :focus-visible) .pool-card-strip { background: var(--color-bubblegum); }
.pool-slot.mine .pool-card-strip { background: var(--color-coral); }
.pool-slot.mine:enabled:is(:hover, :focus-visible) .pool-card-strip { background: var(--color-bubblegum); }
.pool-slot.settling .pool-card-strip { background: var(--color-mint); }
.pool-card-result {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-self: stretch;
  justify-content: center;
  gap: 5px;
  min-width: 0;
  padding: 6px;
  border: 2px solid #000;
  background: #fdf6e3;
  color: #000;
  overflow-wrap: anywhere;
}
.pool-card-type {
  padding: 2px 5px;
  background: var(--card-color);
  font-size: 12px;
  font-weight: 700;
}
.pool-card-name { font-size: 15px; line-height: 1.15; font-weight: 900; }
.pool-card-effect { font-size: 12px; line-height: 1.4; }
.pool-announcement {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.finish-rating-section { margin: 16px 0 24px; padding: 14px 16px; border: 1px solid var(--border-color); border-radius: 12px; background: var(--card-bg); }
.finish-rating-section .finish-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.finish-rating-section .finish-info { display: flex; flex-direction: column; gap: 2px; }
.finish-rating-section .finish-title { font-size: 14px; font-weight: 700; }
.finish-rating-section .finish-desc { font-size: 12px; color: var(--text-tertiary); }
.finish-rating-section .rating-box { margin-top: 14px; padding-top: 14px; border-top: 1px dashed var(--border-color); display: flex; flex-direction: column; align-items: center; gap: 10px; }
.finish-rating-section .rating-title { font-size: 15px; font-weight: 700; }
.finish-rating-section .rating-loading,
.finish-rating-section .rating-warn { font-size: 13px; color: var(--text-tertiary); }
.finish-rating-section .rating-result { display: flex; align-items: center; gap: 10px; font-size: 15px; }
.finish-rating-section .rr-badge { font-size: 24px; font-weight: 800; color: #0052d9; }
.finish-rating-section .rating-info-line { font-size: 13px; color: var(--text-secondary); text-align: center; }
.finish-rating-section .face-table { width: 100%; max-width: 420px; display: flex; flex-direction: column; gap: 4px; }
.finish-rating-section .face-row { display: flex; justify-content: space-between; font-size: 13px; padding: 4px 8px; background: var(--hover-bg); border-radius: 6px; }
.finish-rating-section .face-row .fr-name { font-weight: 600; }
.finish-rating-section .face-row .fr-range { color: var(--text-secondary); }

.finish-rating-section .rating-box.rolling { animation: diceShake 0.4s infinite; }
.finish-rating-section .rating-box.rolling .rating-title { animation: glowPulse 0.9s infinite; }
.finish-rating-section .rr-badge {
  display: inline-flex; align-items: center; justify-content: center;
  width: 46px; height: 46px; border: var(--memphis-border);
  font-size: 26px; font-weight: 900; color: #000;
  background: var(--color-honey);
  box-shadow: var(--memphis-shadow);
  animation: badgePop 0.6s cubic-bezier(0.2, 1.4, 0.4, 1);
}
.finish-rating-section .rr-badge.r-A { background: var(--color-mint); }
.finish-rating-section .rr-badge.r-B { background: var(--color-electric-blue); }
.finish-rating-section .rr-badge.r-C { background: var(--color-bubblegum); }
.finish-rating-section .rr-badge.r-D { background: var(--color-coral); }
@keyframes diceShake { 0%, 100% { transform: rotate(-4deg); } 50% { transform: rotate(4deg); } }
@keyframes glowPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
@keyframes badgePop {
  0% { transform: scale(0.3) rotate(-20deg); opacity: 0; }
  60% { transform: scale(1.15) rotate(6deg); opacity: 1; }
  100% { transform: scale(1) rotate(0); }
}

.finish-rating-section .dice-anim { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 6px 0; }
.finish-rating-section .dice-face {
  width: 92px; height: 92px; border: var(--memphis-border);
  display: flex; align-items: center; justify-content: center;
  font-size: 46px; font-weight: 900; color: #000;
  background: var(--color-electric-blue);
  box-shadow: var(--memphis-shadow);
  animation: diceRoll 0.28s linear infinite;
}
.finish-rating-section .dice-face.settle {
  animation: diceLand 0.6s cubic-bezier(0.2, 1.5, 0.4, 1);
  background: var(--color-honey);
}
.finish-rating-section .dice-hint { font-size: 12px; color: var(--text-tertiary); }
@keyframes diceRoll {
  0% { transform: rotate(0) scale(1); }
  25% { transform: rotate(-12deg) scale(1.05); }
  50% { transform: rotate(10deg) scale(0.98); }
  75% { transform: rotate(-6deg) scale(1.04); }
  100% { transform: rotate(0) scale(1); }
}
@keyframes diceLand {
  0% { transform: scale(1.4) rotate(20deg); opacity: 0.6; }
  60% { transform: scale(0.92) rotate(-4deg); opacity: 1; }
  100% { transform: scale(1) rotate(0); }
}

.pool-locked { display: flex; align-items: center; gap: 12px; padding: 20px; border: var(--memphis-border); background: var(--hover-bg); }
.pool-locked .pl-icon { font-size: 28px; }
.pool-locked .pl-title { font-size: 14px; font-weight: 700; }
.pool-locked .pl-desc { font-size: 12px; color: var(--text-tertiary); }

@media (prefers-reduced-motion: reduce) {
  .pool-slot, .pool-card-strip, .attr-fill { transition: none; }
  .pool-slot.revealed { animation: none; }
  .pool-slot:active { translate: none; }
  .finish-rating-section :is(.rating-box.rolling, .rating-box.rolling .rating-title, .rr-badge, .dice-face, .dice-face.settle) { animation: none; }
}
</style>
