<template>
  <div class="audience-matrix-block">
    <div class="matrix-header">
      <span class="detail-label">大众评审投票矩阵</span>
      <span class="matrix-stat">
        <t-button variant="outline" size="small" :aria-expanded="open"
          @click="$emit('toggle')">{{
            open ? "收起评审席" : "加载评审席" }}</t-button>
      </span>
    </div>
    <template v-if="open">
      <p v-if="showSummary && seats.length" class="round-inline-note">投 YES {{seats.filter(seat =>
        seat.votedYes).length }} / {{ seats.length }}</p>
      <div v-if="loading" class="matrix-loading">
        <t-loading size="small" text="加载评审矩阵中..." />
      </div>
      <div v-else-if="failed" class="matrix-empty">
        评审矩阵加载失败。<t-button size="small" variant="text" @click="$emit('retry')">重试</t-button>
      </div>
      <div v-else-if="!seats.length" class="matrix-empty">
        暂无大众评审投票记录
      </div>
      <div v-else class="audience-matrix">
        <div v-for="seat in visibleMatrixSeats" :key="seat.seatNumber"
          class="matrix-seat" :class="{ yes: seat.votedYes }">
          <t-tooltip placement="top">
            <template #content>
              <div>{{ seat.seatNumber }}号 · {{ seat.name || '未知评审' }}</div>
              <div style="font-size:12px;opacity:0.8">{{ seat.gender }} · {{ seat.age }}岁 · {{
                seat.occupation }}</div>
              <div style="font-size:12px;opacity:0.8">{{ seat.votedYes ? '投了 YES' : '未投 YES' }}</div>
            </template>
            <div class="seat-inner">
              <div class="seat-name">{{ seat.name || '未知' }}</div>
              <div class="seat-gender-age">{{ seat.gender }} {{ seat.age }}岁</div>
              <div class="seat-occupation">{{ seat.occupation }}</div>
            </div>
          </t-tooltip>
        </div>
      </div>
      <t-pagination v-if="seats.length > pageSize" v-model="page"
        :total="seats.length" :page-size="pageSize" :show-page-size="false"
        :folded-max-page-btn="4" size="small" />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { TeamAudienceMatrixSeat } from '../../types/performance'

const props = defineProps<{ seats: TeamAudienceMatrixSeat[]; open: boolean; loading?: boolean; failed?: boolean; showSummary?: boolean }>()
defineEmits<{ toggle: []; retry: [] }>()
const page = ref(1)
const pageSize = 100
const visibleMatrixSeats = computed(() => props.seats.slice((page.value - 1) * pageSize, page.value * pageSize))
watch(() => props.seats.length, length => {
  page.value = Math.min(page.value, Math.max(1, Math.ceil(length / pageSize)))
})
</script>

<style scoped lang="scss">
.detail-label {
  display: block;
  margin-bottom: 8px;
  color: var(--text-secondary);
  font-size: 14px;
  font-weight: 500;
}

.audience-matrix-block {
  .matrix-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 10px;

    .matrix-stat {
      font-size: 13px;
      color: var(--text-secondary);
    }
  }

  .matrix-loading,
  .matrix-empty {
    padding: 20px;
    text-align: center;
    color: var(--text-secondary);
    background: #f7f8fa;
    border-radius: 8px;
  }

  .audience-matrix {
    display: grid;
    grid-template-columns: repeat(20, 1fr);
    gap: 3px;
    max-height: 420px;
    overflow-y: auto;
    padding: 8px;
    background: #f7f8fa;
    border-radius: 8px;

    .matrix-seat {
      aspect-ratio: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #fff;
      border: 1px solid #e5e6eb;
      border-radius: 4px;
      cursor: help;
      transition: all 0.15s ease;
      overflow: hidden;
      min-width: 0;

      .seat-inner {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 0;
        line-height: 1.1;
        text-align: center;
        width: 100%;
        padding: 1px;
      }

      .seat-name {
        font-size: 8px;
        font-weight: 600;
        color: var(--text-primary);
        white-space: nowrap;
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .seat-gender-age {
        font-size: 8px;
        font-weight: 600;
        color: #3860df;
        white-space: nowrap;
      }

      .seat-occupation {
        font-size: 7px;
        color: var(--text-tertiary);
        white-space: nowrap;
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      &:hover {
        transform: scale(1.15);
        border-color: #0052d9;
        z-index: 1;
      }

      &.yes {
        background: #8bd5a0;
        border-color: #8bd5a0;

        .seat-name,
        .seat-gender-age,
        .seat-occupation {
          color: #172033;
        }
      }
    }
  }
}

.audience-matrix-block> :deep(.t-pagination) {
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
</style>
