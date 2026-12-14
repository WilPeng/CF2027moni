<template>
  <div class="admin-training-page work-view" data-layout="flow" data-view="AdminTrainingCardView">
    <header class="view-intro"><div><h1>训练管理</h1><p>第 {{ currentRound }} 公演</p></div></header>
    <!-- 加载状态 -->
    <div v-if="store.loading" class="loading-overlay">
      <t-loading text="加载中..." size="large" />
    </div>

    <template v-else>
      <t-alert v-if="!poolInfo?.totalCards && activeSection === 'progress'" theme="info" style="margin-bottom:12px">
        <template #message>本轮还没有卡池。<t-button theme="primary" variant="text" @click="activeSection = 'pool'">去配置卡池</t-button></template>
      </t-alert>
      <RoundSections v-model="activeSection" :sections="roundSections" label="训练管理分区" />
      <!-- 卡池设置（有限卡池，带序号，每张仅可被一人抽中） -->
      <div v-show="activeSection === 'pool'" class="pool-setup-section">
        <div class="section-header">
          <h2>第 {{ currentRound }} 轮抽卡设置</h2>
          <t-tag v-if="poolInfo && poolInfo.totalCards" theme="success" variant="light">
            当前卡池：{{ poolInfo.totalCards }} 张 · 已抽 {{ poolInfo.drawnCount }} 张 · 每人可抽 {{ poolInfo.perPersonDrawCount }} 张
          </t-tag>
        </div>
        <t-space align="center" :size="12" style="flex-wrap: wrap;">
          <label for="round-draw-quota">每人抽卡上限</label>
          <t-input-number id="round-draw-quota" v-model="poolPer" aria-label="每人抽卡上限" :min="1" :max="9999" style="width: 120px;" />
          <t-button theme="primary" variant="outline" :loading="quotaSaving" :disabled="poolSaving" @click="handleSaveQuota">保存本轮上限</t-button>
          <span class="pool-hint">当前生效 {{ expectedTrainingCount }} 张 / 人</span>
        </t-space>
        <form v-if="displayDraft" class="pool-display-settings" @submit.prevent="handleSaveCardDisplay">
          <h3>选手端卡牌展示</h3>
          <t-radio-group v-model="displayDraft.mode" aria-label="卡牌展示方式" :disabled="displaySaving">
            <t-radio value="fixed">管理员统一设置</t-radio>
            <t-radio value="player">选手自行调整</t-radio>
          </t-radio-group>
          <div class="pool-display-actions">
            <label for="training-display-count">{{ displayDraft.mode === 'player' ? '默认每批张数' : '每批展示张数' }}</label>
            <t-input-number id="training-display-count" v-model="displayDraft.cardCount"
              :aria-label="displayDraft.mode === 'player' ? '默认每批张数' : '每批展示张数'" :min="1"
              :max="MAX_TRAINING_DISPLAY_CARDS" :disabled="displaySaving" style="width: 120px;" />
            <t-button type="submit" theme="primary" variant="outline" :loading="displaySaving" :disabled="!displayDirty">
              保存展示设置
            </t-button>
          </div>
        </form>
        <t-space class="pool-allocation-toolbar" align="center" :size="12" style="flex-wrap: wrap;">
          <span>卡池目标总张数</span>
          <t-input-number v-model="poolTargetTotal" :min="1" :max="99999" style="width: 140px;" />
          <t-button theme="primary" variant="outline" @click="autoAllocatePool">🎲 一键按权重分配</t-button>
          <t-button variant="outline" @click="clearPoolCounts">清空</t-button>
        </t-space>
        <div class="pool-card-list">
          <t-tooltip
            v-for="card in store.enabledCards"
            :key="card.id"
            theme="light"
            placement="top"
            :delay="120"
          >
            <template #content>
              <div class="pool-card-tip">
                <strong>{{ card.name }}</strong>
                <p v-if="card.description" class="pool-card-tip-desc">{{ card.description }}</p>
                <ul v-if="describeTrainingEffect(card.effect).length">
                  <li v-for="line in describeTrainingEffect(card.effect)" :key="line">{{ line }}</li>
                </ul>
                <p v-else class="pool-card-tip-empty">这张卡没有属性变化</p>
              </div>
            </template>
            <div class="pool-card-row">
              <span class="pool-card-name">{{ card.name }}</span>
              <span class="pool-card-weight">权重 {{ card.weight }}</span>
              <t-input-number v-model="poolCounts[card.id]" :min="0" :max="99999" style="width: 120px;" />
            </div>
          </t-tooltip>
          <t-empty v-if="store.enabledCards.length === 0" description="暂无启用的训练卡" />
        </div>
        <t-space align="center" :size="12" style="flex-wrap: wrap; margin-top: 10px;">
          <t-button theme="primary" :loading="poolSaving" :disabled="quotaSaving || !!poolInfo?.drawnCount" @click="handleSetupPool">生成卡池</t-button>
          <span class="pool-hint" :class="{ invalid: poolInvalid }">
            已分配 {{ poolCountSum }} 张 · {{ aliveCount }} 位存活选手，至少需要 {{ poolPer * aliveCount }} 张
          </span>
        </t-space>
        <t-alert v-if="poolInfo?.drawnCount" theme="info" title="本轮已有抽取记录，撤销相关记录后可重建卡池。" />
        <p class="pool-tip">生成卡池时会同时应用上方的每人抽卡上限。可先按权重分配，再微调各卡牌张数。</p>

        <!-- 本轮卡池情况 -->
        <div v-if="poolInfo && poolInfo.totalCards" class="pool-status">
          <div class="pool-status-head">本轮卡池情况</div>
          <div class="pool-status-summary">
            <span>总张数 <b>{{ poolInfo.totalCards }}</b></span>
            <span>已抽 <b>{{ poolInfo.drawnCount }}</b></span>
            <span>剩余 <b>{{ poolRemaining }}</b></span>
            <span>每人可抽 <b>{{ poolInfo.perPersonDrawCount }}</b></span>
            <span>存活人数 <b>{{ aliveCount }}</b></span>
          </div>
          <table class="pool-status-table">
            <thead>
              <tr><th>卡牌</th><th>数量</th><th>已抽</th><th>剩余</th></tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in poolBreakdown" :key="i">
                <td :title="describeTrainingEffect(row.effect).join('\n') || '无属性变化'">{{ row.name }}</td>
                <td>{{ row.total }}</td>
                <td>{{ row.drawn }}</td>
                <td>{{ row.total - row.drawn }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- 训练情况查询 -->
      <div v-show="activeSection === 'progress'" class="training-records-section">
        <div class="section-header">
          <h2>选手训练情况</h2>
          <t-space>
            <t-tag theme="primary" variant="light">本轮每人可抽 {{ expectedTrainingCount }} 张</t-tag>
            <t-tag theme="success" variant="light">已确认训练结束：{{ finishedCount }} / {{ trainingUsers.length }}</t-tag>
            <t-tag variant="light">
              {{ trainingUsers.length }} 位选手 / {{ trainingRecords.length }} 条记录
            </t-tag>
          </t-space>
        </div>
        <div class="round-toolbar training-filters">
          <t-input v-model="trainingSearch" class="round-search" aria-label="搜索选手" placeholder="搜索选手" clearable />
          <t-checkbox v-model="onlyUnfinished">只看未确认结束</t-checkbox>
        </div>

        <div v-if="recordsLoading || playersLoading" class="records-loading">
          <t-loading text="加载中..." size="small" />
        </div>

        <div v-else-if="trainingUsers.length === 0" class="empty-records">
          <t-empty description="暂无选手数据" />
        </div>
        <t-empty v-else-if="!filteredTrainingUsers.length" description="没有符合筛选条件的选手" />

        <div v-else>
          <!-- 批量排练操作区 -->
          <div class="batch-train-bar" v-if="selectedUserCount > 0 || paginatedUsers.length > 0">
            <span class="batch-selected">已选 <strong>{{ selectedUserCount }}</strong> 位选手</span>
            <t-button
              theme="success"
              size="small"
              :loading="batchTrainingUserId === 'batch'"
              :disabled="selectedUserCount === 0"
              @click="handleBatchRandomTrain"
            >
              🎲 随机排练所选（每人 1~{{ expectedTrainingCount }} 次）
            </t-button>
            <t-button variant="text" size="small" @click="toggleUserSelectAll(!pageFullySelected)">
              {{ pageFullySelected ? '取消本页选择' : '全选本页' }}
            </t-button>
            <t-button variant="text" size="small" @click="clearUserSelection">清空选择</t-button>
          </div>

          <div class="training-users-table">
            <div class="table-header">
              <span class="col-select" style="width: 44px">
                <t-checkbox
                  :checked="pageFullySelected"
                  :indeterminate="selectedOnPage > 0 && !pageFullySelected"
                  @change="toggleUserSelectAll"
                />
              </span>
              <span class="col-player">选手</span>
              <span class="col-records">本轮训练卡牌</span>
              <span class="col-attributes">训练后数值</span>
              <span class="col-actions">操作</span>
            </div>
            <div
              v-for="user in paginatedUsers"
              :key="user.userId"
              class="table-row"
              :class="{
                completed: user.recordCount >= expectedTrainingCount,
                eliminated: user.eliminated,
                selected: selectedUserIds.has(user.userId)
              }"
            >
              <div class="col-select">
                <t-checkbox
                  :checked="selectedUserIds.has(user.userId)"
                  @change="(checked: any) => toggleUserSelect(user.userId, checked)"
                />
              </div>
              <div class="col-player">
                <span class="player-name">
                  {{ user.userName || user.userId }}
                  <t-tag v-if="user.eliminated" theme="danger" variant="light" size="small" class="eliminated-tag">已淘汰</t-tag>
                </span>
                <t-tag
                  :theme="user.recordCount >= expectedTrainingCount ? 'success' : 'warning'"
                  variant="light"
                  size="small"
                >
                  {{ user.recordCount }} / {{ expectedTrainingCount }}
                </t-tag>
                <t-tag :theme="user.finished ? 'success' : 'default'" variant="light" size="small">
                  {{ user.finished ? '已确认训练结束' : '未确认训练结束' }}
                </t-tag>
              </div>
              <div class="col-records">
                <div v-if="user.records.length === 0" class="no-records">暂无训练记录</div>
                <div v-else class="record-tags">
                  <t-tooltip
                    v-for="record in user.records"
                    :key="record.id"
                    :content="getRecordTooltip(record)"
                    placement="top"
                  >
                    <t-tag theme="primary" variant="light" size="small" class="record-tag">
                      {{ record.cardName }}
                    </t-tag>
                  </t-tooltip>
                </div>
              </div>
              <div class="col-attributes">
                <div class="attr-tags">
                  <t-tag theme="danger" variant="light" size="small">
                    声乐 {{ getLatestAttributes(user).vocal }}
                  </t-tag>
                  <t-tag theme="success" variant="light" size="small">
                    舞蹈 {{ getLatestAttributes(user).dance }}
                  </t-tag>
                  <t-tag theme="primary" variant="light" size="small">
                    魅力 {{ getLatestAttributes(user).charm }}
                  </t-tag>
                </div>
              </div>
              <div class="col-actions">
                <t-button
                  theme="success"
                  variant="outline"
                  size="small"
                  :loading="trainingUserId === user.userId"
                  @click="handleTrainOnce(user.userId)"
                >
                  排练1次
                </t-button>
                <t-button
                  theme="danger"
                  variant="outline"
                  size="small"
                  :loading="cancelingUserId === user.userId"
                  @click="handleCancelRound(user.userId, user.userName)"
                >
                  取消本轮成果
                </t-button>
                <t-button
                  :theme="user.finished ? 'default' : 'primary'"
                  variant="outline"
                  size="small"
                  :loading="finishSavingId === user.userId"
                  @click="handleToggleFinish(user)"
                >
                  {{ user.finished ? '取消训练结束' : '标记训练结束' }}
                </t-button>
              </div>
            </div>
          </div>

          <div class="pagination-wrapper">
            <t-pagination
              v-model="currentPage"
              v-model:pageSize="pageSize"
              :total="filteredTrainingUsers.length"
              :pageSizeOptions="[5, 10, 20]"
              size="small"
              showJumper
            />
          </div>
        </div>
      </div>

      <section v-if="activeSection === 'batch'" class="round-panel batch-training">
        <div class="round-panel-head">
          <div><h2>代选手批量训练</h2><p>先核对处理范围和卡牌用量。需要选手自己选择的属性仍交给选手。</p></div>
          <t-button variant="outline" :disabled="autoCompleting" @click="activeSection = 'progress'">查看选手进度</t-button>
        </div>
        <div class="batch-mode" aria-label="批量训练方式" role="group">
          <button type="button" :aria-pressed="batchMode === 'fill'" :disabled="autoCompleting" @click="batchMode = 'fill'">
            <strong>补齐剩余抽卡</strong><span>将未达额度的选手补到本轮上限。</span>
          </button>
          <button type="button" :aria-pressed="batchMode === 'random'" :disabled="autoCompleting" @click="batchMode = 'random'">
            <strong>随机训练</strong><span>按本轮额度给尚未抽卡的选手随机抽取。</span>
          </button>
        </div>
        <dl class="round-metrics">
          <div><dt>预计处理</dt><dd>{{ batchTargets.length }} 人</dd></div>
          <div><dt>{{ batchMode === 'fill' ? '需要卡牌' : '预计卡量' }}</dt><dd>{{ batchDrawEstimate }}</dd></div>
          <div><dt>卡池余量</dt><dd>{{ poolInfo?.totalCards ? poolRemaining + ' 张' : '使用卡牌库' }}</dd></div>
        </dl>
        <p class="round-inline-note">范围为本轮活跃且未确认训练结束的选手。此操作会生成抽卡记录和属性效果。</p>
        <t-alert v-if="batchShortage" theme="warning" title="卡池余量低于所需张数，请先检查本轮卡池。" />
        <details v-if="batchTargets.length" class="round-disclosure batch-names">
          <summary>查看本次选手 · {{ batchTargets.length }} 人</summary>
          <div class="batch-preview-list">
            <span v-for="user in batchTargets" :key="user.userId">{{ user.userName }} · 已抽 {{ user.recordCount }}</span>
          </div>
        </details>
        <t-button theme="primary" :disabled="!batchTargets.length || batchShortage || recordsLoading || playersLoading"
          :loading="autoCompleting" @click="handleAutoCompleteAll">执行批量训练</t-button>
        <section v-if="autoCompleteResult" class="result-content batch-result" aria-label="批量训练结果" aria-live="polite">
          <div class="round-panel-head"><h3>本次批量训练结果</h3></div>
        <dl class="round-metrics">
          <div><dt>处理人数</dt><dd>{{ autoCompleteResult?.processedCount ?? 0 }}</dd></div>
          <div><dt>新增训练卡</dt><dd>{{ autoCompleteResult?.totalDraws ?? 0 }}</dd></div>
          <div><dt>无需处理</dt><dd>{{ autoCompleteResult?.skippedCount ?? 0 }}</dd></div>
        </dl>
        <div v-if="autoCompleteResults.length" class="round-table-scroll batch-result-list">
          <table class="round-table">
            <thead><tr><th>选手</th><th>新增抽卡</th><th>待选择属性</th></tr></thead>
            <tbody>
              <tr v-for="item in autoCompleteResults" :key="item.playerId">
                <td>{{ item.playerName || item.playerId }}</td><td>{{ item.drawsCount }} 张</td>
                <td>{{ item.draws?.filter(draw => draw.pendingChoice).length ?? 0 }} 张</td>
              </tr>
            </tbody>
          </table>
        </div>
        <t-empty v-else description="本次没有新增训练记录" />
        </section>
      </section>

      <!-- 训练日志 -->
      <div v-show="activeSection === 'logs'" class="training-logs-section">
        <div class="section-header">
          <h2>训练日志</h2>
          <t-tag theme="primary" variant="light">
            共 {{ logsTotal }} 条记录
          </t-tag>
        </div>

        <!-- 筛选工具栏 -->
        <div class="logs-filter-bar">
          <t-date-picker
            v-model="logsStartDate"
            mode="date"
            enable-time-picker
            placeholder="开始时间"
            size="small"
            value-format="YYYY-MM-DD HH:mm:ss"
            style="width: 170px"
          />
          <span class="filter-sep">至</span>
          <t-date-picker
            v-model="logsEndDate"
            mode="date"
            enable-time-picker
            placeholder="结束时间"
            size="small"
            value-format="YYYY-MM-DD HH:mm:ss"
            style="width: 170px"
          />
          <t-select
            v-model="logsFilterPlayer"
            placeholder="全部选手"
            clearable
            filterable
            size="small"
            style="width: 160px"
          >
            <t-option v-for="p in players" :key="p.id" :value="p.id" :label="p.name" />
          </t-select>
          <t-select
            v-model="logsFilterType"
            placeholder="全部类型"
            clearable
            size="small"
            style="width: 130px"
          >
            <t-option v-for="t in logsTypeOptions" :key="t" :value="t" :label="getTypeText(t)" />
          </t-select>
          <t-button theme="primary" size="small" :loading="logsLoading" @click="onLogsSearch">
            查询
          </t-button>
          <t-button variant="outline" size="small" @click="clearLogsFilter">
            重置
          </t-button>
          <t-button variant="outline" theme="success" size="small" @click="exportTrainingLogsCsv">
            导出CSV
          </t-button>
        </div>

        <!-- 统计概览 -->
        <div class="logs-stats">
          <div class="logs-stat-item">
            <span class="stat-num">{{ logsStats.total }}</span>
            <span class="stat-label">训练次数</span>
          </div>
          <div class="logs-stat-item">
            <span class="stat-num">{{ logsStats.players }}</span>
            <span class="stat-label">参与选手</span>
          </div>
          <div class="logs-stat-item">
            <span class="stat-num">{{ logsStats.cards }}</span>
            <span class="stat-label">卡牌种类</span>
          </div>
          <div class="logs-stat-item">
            <span class="stat-num">{{ logsStats.avgPerPlayer }}</span>
            <span class="stat-label">人均次数</span>
          </div>
          <div class="logs-stat-types">
            <t-tag
              v-for="(count, type) in logsStats.types"
              :key="type"
              :theme="getTypeTheme(type)"
              variant="light"
              size="small"
            >
              {{ getTypeText(type) }} {{ count }}
            </t-tag>
          </div>
        </div>

        <div v-if="logsLoading" class="logs-loading">
          <t-loading text="加载中..." size="small" />
        </div>

        <div v-else-if="trainingLogs.length === 0" class="empty-logs">
          <t-empty description="暂无训练日志" />
        </div>

        <div v-else>
          <div class="logs-batch-actions" v-if="logsSelectedIds.length > 0 || trainingLogs.length > 0">
            <t-space>
              <span class="selected-count">已选 {{ logsSelectedIds.length }} 条</span>
              <t-button theme="danger" size="small" :loading="deletingLogIds.length > 0" @click="handleBatchDeleteLogs">
                批量撤销
              </t-button>
              <t-button variant="text" size="small" @click="toggleLogsSelectAll">
                {{ logsSelectedIds.length === trainingLogs.length && trainingLogs.length > 0 ? '取消全选' : '全选本页' }}
              </t-button>
              <t-button variant="text" size="small" @click="clearLogsSelection">
                清空选择
              </t-button>
            </t-space>
          </div>

          <div class="training-logs-table">
            <div class="table-header">
              <span class="col-select" style="width: 50px;"></span>
              <span class="col-time" style="width: 160px;">时间</span>
              <span class="col-player" style="width: 140px;">选手</span>
              <span class="col-no" style="width: 70px;">序号</span>
              <span class="col-card">卡牌</span>
              <span class="col-effect" style="width: 200px;">效果</span>
              <span class="col-attrs" style="width: 200px;">训练后属性</span>
              <span class="col-actions" style="width: 100px;">操作</span>
            </div>
            <div
              v-for="record in trainingLogs"
              :key="record.id"
              class="table-row"
            >
              <div class="col-select">
                <t-checkbox
                  :checked="logsSelectedIds.includes(record.id)"
                  @change="(checked: any) => toggleLogSelection(record.id, checked)"
                />
              </div>
              <div class="col-time">{{ formatDateTime(record.createdAt) }}</div>
              <div class="col-player">
                <span class="player-name">{{ record.userName }}</span>
              </div>
              <div class="col-no">
                <t-tag theme="default" variant="outline" size="small">
                  #{{ record.cardIndex ?? '—' }}
                </t-tag>
              </div>
              <div class="col-card">
                <t-tag theme="primary" variant="light" size="small">
                  {{ record.cardName }}
                </t-tag>
                <t-tag :theme="getTypeTheme(record.cardType)" variant="outline" size="small">
                  {{ getTypeText(record.cardType) }}
                </t-tag>
              </div>
              <div class="col-effect">
                <span class="effect-text">{{ getRecordTooltip(record) }}</span>
              </div>
              <div class="col-attrs">
                <t-tag theme="danger" variant="light" size="small">
                  声乐 {{ record.attributesAfter?.vocal || 0 }}
                </t-tag>
                <t-tag theme="success" variant="light" size="small">
                  舞蹈 {{ record.attributesAfter?.dance || 0 }}
                </t-tag>
                <t-tag theme="primary" variant="light" size="small">
                  魅力 {{ record.attributesAfter?.charm || 0 }}
                </t-tag>
              </div>
              <div class="col-actions">
                <t-button
                  theme="danger"
                  variant="outline"
                  size="small"
                  :loading="deletingLogIds.includes(record.id)"
                  @click="handleDeleteLog(record)"
                >
                  撤销
                </t-button>
              </div>
            </div>
          </div>

          <div class="pagination-wrapper">
            <t-pagination
              v-model="logsPage"
              v-model:pageSize="logsPageSize"
              :total="logsTotal"
              :pageSizeOptions="[10, 20, 50]"
              size="small"
              showJumper
              @change="onLogsPageChange"
              @page-size-change="onLogsPageSizeChange"
            />
          </div>
        </div>
      </div>

      <!-- 卡牌列表 -->
      <div v-show="activeSection === 'cards'" class="cards-section">
        <div class="section-header">
          <h2>卡牌列表</h2>
          <t-space>
            <t-tag theme="primary" variant="light">
              {{ store.enabledCards.length }} / {{ store.cards.length }} 启用
            </t-tag>
            <t-button theme="primary" variant="outline" size="small" @click="exportCards">
              导出卡牌
            </t-button>
            <t-button theme="success" variant="outline" size="small" @click="triggerImportCards">
              导入卡牌
            </t-button>
            <input
              ref="cardsImportInput"
              type="file"
              accept=".json"
              style="display: none"
              @change="handleImportCards"
            />
          </t-space>
        </div>
        <div class="cards-grid">
          <div
            v-for="card in store.cards"
            :key="card.id"
            class="card-item"
            :class="{ disabled: !card.enabled }"
          >
            <div class="card-header">
              <t-tag :theme="getTypeTheme(card.type)" variant="light" size="small">
                {{ getTypeText(card.type) }}
              </t-tag>
              <t-tag v-if="!card.enabled" theme="default" variant="outline" size="small">
                已停用
              </t-tag>
            </div>
            <h3 class="card-name">{{ card.name }}</h3>
            <p class="card-desc">{{ card.description }}</p>
            <ul class="card-effects">
              <li v-for="line in describeTrainingEffect(card.effect)" :key="line">{{ line }}</li>
            </ul>
            <div class="card-footer">
              <span class="weight-info">权重: {{ card.weight }}</span>
              <t-space>
                <t-button theme="primary" variant="text" size="small" @click="handleEditCard(card)">
                  编辑
                </t-button>
                <t-button
                  :theme="card.enabled ? 'warning' : 'success'"
                  variant="text"
                  size="small"
                  @click="handleToggleEnable(card)"
                >
                  {{ card.enabled ? '停用' : '启用' }}
                </t-button>
                <t-button theme="danger" variant="text" size="small" @click="handleDeleteCard(card)">
                  删除
                </t-button>
              </t-space>
            </div>
          </div>
        </div>
        <t-empty v-if="store.cards.length === 0" description="暂无卡牌数据" />
      </div>
    </template>

    <TrainingCardEditor v-model:visible="cardDialogVisible" :card="editingCard" :saving="saving" @save="handleSaveCard" />

    <!-- 删除确认弹窗 -->
    <t-dialog
      v-model:visible="deleteDialogVisible"
      header="确认删除"
      width="400px"
      :destroy-on-close="true"
    >
      <p>确定要删除卡牌「{{ deletingCard?.name }}」吗？此操作无法撤销。</p>
      <template #footer>
        <t-space>
          <t-button @click="deleteDialogVisible = false">取消</t-button>
          <t-button theme="danger" :loading="saving" @click="confirmDelete">删除</t-button>
        </t-space>
      </template>
    </t-dialog>

    <!-- 重置预设确认弹窗 -->
    <t-dialog
      v-model:visible="resetDialogVisible"
      header="确认重置"
      width="400px"
      :destroy-on-close="true"
    >
      <p>确定要重置为预设卡牌吗？当前自定义卡牌将被替换。</p>
      <template #footer>
        <t-space>
          <t-button @click="resetDialogVisible = false">取消</t-button>
          <t-button theme="warning" :loading="saving" @click="confirmReset">重置</t-button>
        </t-space>
      </template>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import RoundSections from '../../components/common/RoundSections.vue'
import TrainingCardEditor from '../../components/admin/TrainingCardEditor.vue'
import { describeAttributeChoice, describeTrainingEffect } from '../../utils/trainingEffects'

import { ref, reactive, computed, onMounted, watch } from 'vue'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useRoute } from 'vue-router'
import { MessagePlugin, DialogPlugin } from 'tdesign-vue-next'
import { useTrainingCardStore } from '../../stores/trainingCardStore'
import { useSeasonStore } from '../../stores/seasonStore'
import { getUsers, doRequest, getTrainingRecords, deleteTrainingRecord, batchDeleteTrainingRecords, setupTrainingPool, getTrainingPool, saveTrainingRoundQuota, saveTrainingCardDisplay, getAllTrainingFinishStatus, setTrainingFinishStatus } from '../../services/api'
import { MAX_TRAINING_DISPLAY_CARDS } from '../../types/training'
import type { TrainingCard, AutoCompleteResult, TrainingPool, TrainingRecord, TrainingRecordListResponse, TrainingCardDisplay } from '../../types/training'
import type { User } from '../../types/user'

const route = useRoute()
const roundSections = [{"key":"progress","label":"选手进度"},{"key":"batch","label":"批量训练"},{"key":"pool","label":"本轮卡池"},{"key":"logs","label":"训练记录"},{"key":"cards","label":"卡牌库"}] as const
const activeSection = ref<(typeof roundSections)[number]['key']>('progress')
const store = useTrainingCardStore()
const seasonStore = useSeasonStore()

// 当前轮次（优先从路由参数获取，回退到 seasonStore）
const currentRound = computed(() => {
  const roundFromRoute = parseInt(route.params.round as string) || 0
  return roundFromRoute > 0 ? roundFromRoute : seasonStore.currentRoundIndex
})

// 状态
const autoCompleting = ref(false)
const saving = ref(false)
const recordsLoading = ref(false)
const trainingRecords = ref<TrainingRecord[]>([])
const players = ref<User[]>([])
const playersLoading = ref(false)

// 训练日志状态
const logsLoading = ref(false)
const trainingLogs = ref<TrainingRecord[]>([])
const logsTotal = ref(0)
const logsPage = ref(1)
const logsPageSize = ref(20)
const logsStartDate = ref('')
const logsEndDate = ref('')
const logsFilterPlayer = ref('')
const logsFilterType = ref('')
const logsSelectedIds = ref<string[]>([])
const deletingLogIds = ref<string[]>([])

const expectedTrainingCount = ref(3)

// 选手训练结束确认状态
const finishMap = ref<Record<string, boolean>>({})
const finishedCount = computed(() => Object.values(finishMap.value).filter(Boolean).length)
async function loadFinishStatus() {
  try {
    const res: any = await getAllTrainingFinishStatus(`round-${currentRound.value}`)
    const m: Record<string, boolean> = {}
    for (const item of res?.list || []) m[item.playerId] = !!item.finished
    finishMap.value = m
  } catch { /* ignore */ }
}

// 管理员修改选手训练结束状态
const finishSavingId = ref('')
async function handleToggleFinish(user: any) {
  const target = !finishMap.value[user.userId]
  finishSavingId.value = user.userId
  try {
    await setTrainingFinishStatus(`round-${currentRound.value}`, user.userId, target)
    finishMap.value = { ...finishMap.value, [user.userId]: target }
    MessagePlugin.success(target ? '已标记训练结束' : '已取消训练结束')
  } catch (e: any) {
    MessagePlugin.error(e?.message || '修改失败')
  } finally {
    finishSavingId.value = ''
  }
}

// ===== 本轮卡池设置 =====
const poolPer = ref(3)
const poolTargetTotal = ref(100)
const poolCounts = reactive<Record<string, number>>({})
const poolSaving = ref(false)
const quotaSaving = ref(false)
const savedDisplay = ref<TrainingCardDisplay | null>(null)
const displayDraft = ref<TrainingCardDisplay | null>(null)
const displaySaving = ref(false)
const displayDirty = computed(() => displayDraft.value?.mode !== savedDisplay.value?.mode ||
  displayDraft.value?.cardCount !== savedDisplay.value?.cardCount)
const poolInfo = ref<(TrainingPool & { drawnCount: number }) | null>(null)
const poolRemaining = computed(() => Math.max(0, (poolInfo.value?.totalCards || 0) - (poolInfo.value?.drawnCount || 0)))
const poolBreakdown = computed(() => {
  const cards = poolInfo.value?.cards || []
  const map = new Map<string, { name: string; effect: TrainingCard['effect']; total: number; drawn: number }>()
  for (const c of cards) {
    const id = c.card?.id || 'unknown'
    const name = c.card?.name || '未知卡牌'
    if (!map.has(id)) map.set(id, { name, effect: c.card?.effect || {}, total: 0, drawn: 0 })
    const e = map.get(id)!
    e.total++
    if (c.drawn) e.drawn++
  }
  return Array.from(map.values()).sort((a, b) => b.total - a.total)
})
const aliveCount = computed(() => players.value.filter(p => p.status !== 'eliminated').length)
const poolCountSum = computed(() => store.enabledCards.reduce((s, c) => s + (poolCounts[c.id] || 0), 0))
const poolInvalid = computed(() => poolPer.value > 0 && poolCountSum.value > 0 && poolPer.value * aliveCount.value > poolCountSum.value)

function autoAllocatePool() {
  const cards = store.enabledCards
  const total = Math.max(1, Math.floor(poolTargetTotal.value) || 0)
  const weightSum = cards.reduce((s, c) => s + (c.weight || 1), 0)
  if (!cards.length || weightSum <= 0) return
  const rows = cards.map(c => {
    const exact = total * (c.weight || 1) / weightSum
    return { id: c.id, count: Math.floor(exact), rem: exact - Math.floor(exact) }
  })
  let assigned = rows.reduce((s, r) => s + r.count, 0)
  const sorted = [...rows].sort((a, b) => b.rem - a.rem)
  let i = 0
  while (assigned < total) { sorted[i % sorted.length].count++; assigned++; i++ }
  for (const r of rows) poolCounts[r.id] = r.count
}

function clearPoolCounts() {
  for (const c of store.enabledCards) poolCounts[c.id] = 0
}

async function loadPoolInfo(syncDraft = true) {
  const round = currentRound.value
  try {
    const res = await getTrainingPool(`round-${round}`)
    if (round !== currentRound.value) return
    if (!displayDirty.value) displayDraft.value = { ...res.display }
    savedDisplay.value = res.display
    expectedTrainingCount.value = res.perPersonDrawCount
    if (syncDraft) poolPer.value = expectedTrainingCount.value
    if (res.totalCards > 0) {
      const drawn = res.cards.filter(card => card.drawn).length
      poolInfo.value = { ...res, drawnCount: drawn }
      if (!syncDraft) return
      poolTargetTotal.value = res.totalCards
      for (const key of Object.keys(poolCounts)) delete poolCounts[key]
      const counts: Record<string, number> = {}
      for (const c of res.cards || []) {
        if (c.card && c.card.id) counts[c.card.id] = (counts[c.card.id] || 0) + 1
      }
      for (const k of Object.keys(counts)) poolCounts[k] = counts[k]
    } else {
      poolInfo.value = null
      if (!syncDraft) return
      poolTargetTotal.value = Math.max(100, aliveCount.value * poolPer.value)
      for (const key of Object.keys(poolCounts)) delete poolCounts[key]
    }
  } catch { if (round === currentRound.value) poolInfo.value = null }
}

async function handleSaveCardDisplay() {
  if (!displayDraft.value || !displayDirty.value || displaySaving.value) return
  const { mode, cardCount } = displayDraft.value
  if (!Number.isInteger(cardCount) || cardCount < 1 || cardCount > MAX_TRAINING_DISPLAY_CARDS) {
    MessagePlugin.warning(`请输入 1–${MAX_TRAINING_DISPLAY_CARDS} 之间的整数`)
    return
  }
  const round = currentRound.value
  displaySaving.value = true
  try {
    const display = await saveTrainingCardDisplay(`round-${round}`, { mode, cardCount })
    if (round !== currentRound.value) return
    savedDisplay.value = display
    displayDraft.value = { ...display }
    MessagePlugin.success('本轮卡牌展示设置已保存')
  } catch (e: any) {
    MessagePlugin.error(e.message || '保存卡牌展示设置失败')
  } finally {
    displaySaving.value = false
  }
}

watch(currentRound, () => {
  savedDisplay.value = null
  displayDraft.value = null
  void loadPoolInfo()
})

async function handleSaveQuota() {
  const round = currentRound.value
  const limit = poolPer.value
  if (!Number.isInteger(limit) || limit < 1 || limit > 9999) {
    MessagePlugin.warning('每人抽卡上限须为 1–9999 的整数')
    return
  }
  quotaSaving.value = true
  try {
    await saveTrainingRoundQuota(`round-${round}`, limit)
    if (round !== currentRound.value) return
    expectedTrainingCount.value = limit
    await loadPoolInfo(false)
    MessagePlugin.success('本轮抽卡上限已保存')
  } catch (e: any) {
    MessagePlugin.error(e.message || '保存本轮上限失败')
  } finally {
    quotaSaving.value = false
  }
}

async function handleSetupPool() {
  if (!Number.isInteger(poolPer.value) || poolPer.value < 1 || poolPer.value > 9999) {
    MessagePlugin.warning('每人抽卡上限须为 1–9999 的整数')
    return
  }
  const counts = store.enabledCards
    .filter(c => (poolCounts[c.id] || 0) > 0)
    .map(c => ({ cardId: c.id, count: poolCounts[c.id] }))
  if (counts.length === 0) { MessagePlugin.error('请至少为一种卡牌设置数量'); return }
  if (poolInvalid.value) { MessagePlugin.error('每人抽取数量 × 存活人数 不能超过已分配卡牌总数'); return }
  poolSaving.value = true
  try {
    await setupTrainingPool({ roundId: `round-${currentRound.value}`, perPersonDrawCount: poolPer.value, counts })
    MessagePlugin.success('卡池已生成')
    await loadPoolInfo()
  } catch (e: any) {
    MessagePlugin.error(e.message || '生成失败')
  } finally {
    poolSaving.value = false
  }
}

// 按用户分组的训练记录（包含所有选手，未训练者记录为空）
const trainingUsers = computed(() => {
  // 建立选手基础属性映射
  const playerMap = new Map<string, User>()
  players.value.forEach(player => playerMap.set(player.id, player))

  const map = new Map<string, { userId: string; userName: string; records: TrainingRecord[]; recordCount: number; attributes: { vocal: number; dance: number; charm: number }; status?: string; eliminated: boolean; finished: boolean }>()

  // 先插入所有选手
  players.value.forEach(player => {
    map.set(player.id, {
      userId: player.id,
      userName: player.name || player.id,
      records: [],
      recordCount: 0,
      attributes: player.attributes || { vocal: 0, dance: 0, charm: 0 },
      status: player.status || 'active',
      eliminated: player.status === 'eliminated',
      finished: !!finishMap.value[player.id]
    })
  })

  // 再叠加训练记录
  trainingRecords.value.forEach(record => {
    const userId = record.userId
    if (!map.has(userId)) {
      map.set(userId, {
        userId,
        userName: record.userName || userId,
        records: [],
        recordCount: 0,
        attributes: { vocal: 0, dance: 0, charm: 0 },
        status: 'active',
        eliminated: false,
        finished: !!finishMap.value[userId]
      })
    }
    const user = map.get(userId)!
    user.records.push(record)
    user.recordCount++
  })

  // 排序：已淘汰放最后；其余已完成训练放前面，再按记录数降序
  return Array.from(map.values()).sort((a, b) => {
    if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1
    const aCompleted = a.recordCount >= expectedTrainingCount.value ? 1 : 0
    const bCompleted = b.recordCount >= expectedTrainingCount.value ? 1 : 0
    if (bCompleted !== aCompleted) return bCompleted - aCompleted
    return b.recordCount - a.recordCount
  })
})

// 选手训练情况的多选状态
const selectedUserIds = ref<Set<string>>(new Set())
const batchTrainingUserId = ref<string | null>(null)

const selectedUserCount = computed(() => selectedUserIds.value.size)
const selectedOnPage = computed(() =>
  paginatedUsers.value.filter(u => selectedUserIds.value.has(u.userId)).length
)
const pageFullySelected = computed(() => paginatedUsers.value.length > 0 && selectedOnPage.value === paginatedUsers.value.length)

function toggleUserSelect(userId: string, checked: boolean) {
  if (checked) selectedUserIds.value.add(userId)
  else selectedUserIds.value.delete(userId)
  selectedUserIds.value = new Set(selectedUserIds.value)
}

function toggleUserSelectAll(checked: boolean) {
  if (checked) {
    paginatedUsers.value.forEach(u => selectedUserIds.value.add(u.userId))
  } else {
    paginatedUsers.value.forEach(u => selectedUserIds.value.delete(u.userId))
  }
  selectedUserIds.value = new Set(selectedUserIds.value)
}

function clearUserSelection() {
  selectedUserIds.value = new Set()
}

// 对选中的选手，每人随机排练 1~期望次数 之间的随机整数次
async function handleBatchRandomTrain() {
  const targetUsers = trainingUsers.value.filter(u => selectedUserIds.value.has(u.userId) && u.recordCount < expectedTrainingCount.value)
  if (targetUsers.length === 0) {
    MessagePlugin.warning('请先选择要排练的选手')
    return
  }
  const confirmed = window.confirm(`将为选中的 ${targetUsers.length} 位选手每人随机排练 1~${expectedTrainingCount.value} 次。是否继续？`)
  if (!confirmed) return
  batchTrainingUserId.value = 'batch'
  let totalDraws = 0
  try {
    for (const user of targetUsers) {
      const remaining = expectedTrainingCount.value - user.recordCount
      const times = 1 + Math.floor(Math.random() * remaining)
      for (let i = 0; i < times; i++) {
        await store.doDraw(user.userId, currentRound.value)
        totalDraws++
      }
    }
    MessagePlugin.success(`已为 ${targetUsers.length} 位选手排练，共 ${totalDraws} 次`)
    await fetchTrainingRecords()
    clearUserSelection()
  } catch (e: any) {
    MessagePlugin.error(totalDraws ? `已完成 ${totalDraws} 次排练。${e.message || '其余排练失败'}` : e.message || '批量排练失败')
    await fetchTrainingRecords()
  } finally {
    batchTrainingUserId.value = null
  }
}

// 分页
const currentPage = ref(1)
const pageSize = ref(5)
const trainingSearch = ref('')
const onlyUnfinished = ref(false)
const filteredTrainingUsers = computed(() => {
  const query = trainingSearch.value.trim().toLocaleLowerCase()
  return trainingUsers.value.filter(user =>
    (!query || (user.userName || user.userId).toLocaleLowerCase().includes(query)) &&
    (!onlyUnfinished.value || (!user.finished && !user.eliminated))
  )
})
watch([trainingSearch, onlyUnfinished], () => { currentPage.value = 1 })
watch(() => filteredTrainingUsers.value.length, count => {
  currentPage.value = Math.min(currentPage.value, Math.max(1, Math.ceil(count / pageSize.value)))
})
const paginatedUsers = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value
  const end = start + pageSize.value
  return filteredTrainingUsers.value.slice(start, end)
})

// 操作按钮 loading 状态
const trainingUserId = ref<string | null>(null)
const cancelingUserId = ref<string | null>(null)

// 卡牌弹窗
const cardDialogVisible = ref(false)
const editingCard = ref<TrainingCard | null>(null)
// 结果弹窗
const autoCompleteResult = ref<AutoCompleteResult | null>(null)
const autoCompleteResults = computed(() => autoCompleteResult.value?.results || [])

// 删除弹窗
const deleteDialogVisible = ref(false)
const deletingCard = ref<TrainingCard | null>(null)

// 重置弹窗
const resetDialogVisible = ref(false)

// 卡牌导入 input
const cardsImportInput = ref<HTMLInputElement | null>(null)
const importingCards = ref(false)

// 方法
function getTypeText(type: string): string {
  const texts: Record<string, string> = {
    vocal: '声乐',
    dance: '舞蹈',
    charm: '魅力',
    mixed: '综合',
    event: '事件'
  }
  return texts[type] || type
}

function getTypeTheme(type: string): 'primary' | 'warning' | 'danger' | 'success' | 'default' {
  const themes: Record<string, 'primary' | 'warning' | 'danger' | 'success' | 'default'> = {
    vocal: 'danger',
    dance: 'success',
    charm: 'primary',
    mixed: 'warning',
    event: 'default'
  }
  return themes[type] || 'default'
}

function getAttrLabel(key: string): string {
  const labels: Record<string, string> = {
    vocal: 'Vocal',
    dance: 'Dance',
    charm: 'Charm',
    randomOne: '随机',
    randomTwo: '随机两项',
    highest: '最高',
    lowest: '最低',
    multiply: '随机倍率',
    multiplyAll: '全体倍率',
    roundUp: '向上取整',
    roundDown: '向下取整',
    swapDigits: '随机数字互换',
    swapDigitsAll: '三项数字互换'
  }
  return labels[key] || key
}

async function fetchPlayers(): Promise<void> {
  playersLoading.value = true
  try {
    // 队长本质上也是选手，需要参与训练，因此同时包含 player 和 captain
    const result = await getUsers({ pageSize: 1000 })
    players.value = (result.list || []).filter(
      u => u.role === 'player' || u.role === 'captain'
    )
  } catch (error: any) {
    MessagePlugin.error(error.message || '获取选手列表失败')
    players.value = []
  } finally {
    playersLoading.value = false
  }
}

async function fetchTrainingRecords(): Promise<void> {
  recordsLoading.value = true
  try {
    // 直接调用后端 API，不使用 safeCall（避免静默降级到 mock 数据）
    const query = new URLSearchParams()
    query.append('roundId', `round-${currentRound.value}`)
    query.append('pageSize', '999')
    const result = await doRequest<TrainingRecordListResponse>(`/training/records?${query.toString()}`)
    trainingRecords.value = result.list || []
  } catch (error: any) {
    MessagePlugin.error(error.message || '获取训练记录失败')
    trainingRecords.value = []
  } finally {
    recordsLoading.value = false
  }
}

function getRecordTooltip(record: TrainingRecord): string {
  const effects = Object.entries(record.effect)
    .filter(([, value]) => value)
    .map(([key, value]) => {
      if (key === 'swapDigits') return '随机一项十位与个位互换'
      if (key === 'swapDigitsAll') return '三项十位与个位互换'
      if (key === 'multiply' || key === 'multiplyAll') {
        return `${getAttrLabel(key)} ×${value}`
      }
      return `${getAttrLabel(key)} ${(value as number) > 0 ? '+' : ''}${value}`
    })
  const body = record.pendingChoice
    ? `待选择 · ${describeAttributeChoice(record.pendingChoice)}`
    : effects.length > 0 ? effects.join('，') : '无效果'
  const cardIndex = (record as any).cardIndex
  return cardIndex != null ? `#${cardIndex} ${record.cardName || ''}：${body}` : body
}

function getLatestAttributes(user: { records: TrainingRecord[]; attributes: { vocal: number; dance: number; charm: number } }): { vocal: number; dance: number; charm: number } {
  // 如果有训练记录，取最后一条训练的 attributesAfter
  if (user.records.length > 0) {
    const sorted = [...user.records].sort(
      (a, b) => (b.settledAt || b.createdAt).localeCompare(a.settledAt || a.createdAt)
    )
    const lastAttrs = sorted[0].attributesAfter
    if (lastAttrs) return lastAttrs
  }
  // 没有训练记录或训练记录没有 attributesAfter，返回选手基础属性
  return user.attributes || { vocal: 0, dance: 0, charm: 0 }
}

async function handleTrainOnce(userId: string): Promise<void> {
  trainingUserId.value = userId
  try {
    await store.doDraw(userId, currentRound.value)
    MessagePlugin.success('已帮该选手排练1次')
    await fetchTrainingRecords()
  } catch (error: any) {
    MessagePlugin.error(error.message || '排练失败')
  } finally {
    trainingUserId.value = null
  }
}

async function handleCancelRound(userId: string, userName?: string): Promise<void> {
  const confirm = DialogPlugin.confirm({
    header: '确认取消',
    body: `确定要取消「${userName || userId}」本轮所有训练成果吗？此操作无法撤销。`,
    confirmBtn: '确定取消',
    cancelBtn: '再想想',
    theme: 'danger',
    onConfirm: async () => {
      confirm.destroy()
      cancelingUserId.value = userId
      try {
        // 调用后端接口删除该用户本轮训练记录
        await store.clearUserRoundRecords(userId, currentRound.value)
        MessagePlugin.success('已取消该选手本轮训练成果')
        await fetchTrainingRecords()
      } catch (error: any) {
        MessagePlugin.error(error.message || '取消失败')
      } finally {
        cancelingUserId.value = null
      }
    }
  })
}

function handleAddCard(): void {
  editingCard.value = null
  cardDialogVisible.value = true
}

function handleEditCard(card: TrainingCard): void {
  editingCard.value = card
  cardDialogVisible.value = true
}

async function handleSaveCard(payload: Omit<TrainingCard, 'id' | 'icon'>): Promise<void> {
  saving.value = true
  try {
    if (editingCard.value) {
      await store.editCard(editingCard.value.id, payload)
      MessagePlugin.success('卡牌已更新')
    } else {
      await store.addCard(payload)
      MessagePlugin.success('卡牌已创建')
    }
    cardDialogVisible.value = false
  } catch (e: any) {
    MessagePlugin.error(e.message || '操作失败')
  } finally {
    saving.value = false
  }
}

function handleDeleteCard(card: TrainingCard): void {
  deletingCard.value = card
  deleteDialogVisible.value = true
}

async function confirmDelete(): Promise<void> {
  if (!deletingCard.value) return
  saving.value = true
  try {
    await store.removeCard(deletingCard.value.id)
    MessagePlugin.success('卡牌已删除')
    deleteDialogVisible.value = false
    deletingCard.value = null
  } catch (e: any) {
    MessagePlugin.error(e.message || '删除失败')
  } finally {
    saving.value = false
  }
}

async function handleToggleEnable(card: TrainingCard): Promise<void> {
  try {
    await store.editCard(card.id, { enabled: !card.enabled })
    MessagePlugin.success(card.enabled ? '卡牌已停用' : '卡牌已启用')
  } catch (e: any) {
    MessagePlugin.error(e.message || '操作失败')
  }
}

function handleResetPresets(): void {
  resetDialogVisible.value = true
}

async function confirmReset(): Promise<void> {
  saving.value = true
  try {
    const result = await store.resetToPresets()
    MessagePlugin.success(`已重置，共 ${result.resetCount} 张预设卡牌`)
    resetDialogVisible.value = false
  } catch (e: any) {
    MessagePlugin.error(e.message || '重置失败')
  } finally {
    saving.value = false
  }
}

// ===== 卡牌导出/导入 =====

function exportCards(): void {
  try {
    if (store.cards.length === 0) {
      MessagePlugin.warning('没有卡牌可导出')
      return
    }
    // 导出字段：name/type/description/effect/weight/enabled/icon（去掉服务端生成的 id）
    const exportData = store.cards.map(c => ({
      name: c.name,
      type: c.type,
      description: c.description,
      effect: c.effect || {},
      weight: c.weight,
      enabled: c.enabled !== false,
      icon: c.icon
    }))
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const dateStr = new Date().toLocaleDateString('zh-CN').replace(/\//g, '-')
    a.href = url
    a.download = `训练卡牌_${dateStr}.json`
    a.click()
    URL.revokeObjectURL(url)
    MessagePlugin.success(`已导出 ${exportData.length} 张卡牌`)
  } catch (e: any) {
    MessagePlugin.error('导出失败: ' + (e.message || '未知错误'))
  }
}

function triggerImportCards(): void {
  cardsImportInput.value?.click()
}

async function handleImportCards(e: Event): Promise<void> {
  const target = e.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return

  try {
    const text = await file.text()
    const parsed = JSON.parse(text)
    const cardsArr = Array.isArray(parsed) ? parsed : parsed.cards
    if (!Array.isArray(cardsArr) || cardsArr.length === 0) {
      MessagePlugin.warning('文件中没有有效的卡牌数据')
      return
    }

    // 校验并规范化导入的卡牌
    const validTypes = ['vocal', 'dance', 'charm', 'mixed', 'event', 'self_select']
    const cardsData = cardsArr
      .filter(c => c && typeof c === 'object')
      .map((c: any) => ({
        name: String(c.name || '').trim(),
        type: validTypes.includes(c.type) ? c.type : 'mixed',
        description: String(c.description || ''),
        effect: (c.effect && typeof c.effect === 'object') ? c.effect : {},
        weight: typeof c.weight === 'number' && c.weight > 0 ? c.weight : 10,
        enabled: c.enabled !== false
      }))
      .filter(c => c.name)

    if (cardsData.length === 0) {
      MessagePlugin.warning('没有有效的卡牌数据可导入')
      return
    }

    const confirm = DialogPlugin.confirm({
      header: '确认导入',
      body: `将导入 ${cardsData.length} 张卡牌（新增，不清除现有卡牌）。是否继续？`,
      confirmBtn: '确认导入',
      cancelBtn: '取消',
      onConfirm: async () => {
        confirm.destroy()
        importingCards.value = true
        try {
          await store.addCardsBatch(cardsData as any)
          await store.fetchCards()
          MessagePlugin.success(`成功导入 ${cardsData.length} 张卡牌`)
        } catch (err: any) {
          MessagePlugin.error('导入失败: ' + (err.message || '未知错误'))
        } finally {
          importingCards.value = false
        }
      }
    })
  } catch (err: any) {
    MessagePlugin.error('解析文件失败: ' + (err.message || '未知错误'))
  }

  target.value = ''
}

const batchMode = ref<'fill' | 'random'>('fill')
const batchTargets = computed(() => trainingUsers.value.filter(user => user.status === 'active' && !user.finished &&
  (batchMode.value === 'random' ? user.recordCount === 0 : user.recordCount < expectedTrainingCount.value)))
const batchCardsNeeded = computed(() => batchTargets.value.reduce((sum, user) => sum + expectedTrainingCount.value - user.recordCount, 0))
const batchDrawEstimate = computed(() => {
  if (batchMode.value === 'fill' || batchCardsNeeded.value === batchTargets.value.length) return batchCardsNeeded.value + ' 张'
  return batchTargets.value.length + '–' + batchCardsNeeded.value + ' 张'
})
const batchShortage = computed(() => !!poolInfo.value?.totalCards && poolRemaining.value <
  (batchMode.value === 'fill' ? batchCardsNeeded.value : batchTargets.value.length))

async function handleAutoCompleteAll(): Promise<void> {
  if (autoCompleting.value || !batchTargets.value.length || batchShortage.value) return
  const mode = batchMode.value
  const confirm = DialogPlugin.confirm({
    header: '确认执行批量训练',
    body: '预计处理 ' + batchTargets.value.length + ' 位选手，抽取 ' + batchDrawEstimate.value + '。是否继续？',
    confirmBtn: '确定',
    cancelBtn: '取消',
    onConfirm: async () => {
      confirm.destroy()
      autoCompleting.value = true
      try {
        const result = await store.doAutoCompleteAll(currentRound.value, mode)
        autoCompleteResult.value = result
        await Promise.all([fetchTrainingRecords(), loadPoolInfo()])
      } catch (e: any) {
        MessagePlugin.error(e.message || '操作失败')
      } finally {
        autoCompleting.value = false
      }
    }
  })
}

// ===== 训练日志功能 =====

async function fetchTrainingLogs(): Promise<void> {
  logsLoading.value = true
  try {
    const params = {
      round: currentRound.value,
      page: logsPage.value,
      pageSize: logsPageSize.value,
      startDate: logsStartDate.value,
      endDate: logsEndDate.value,
      userId: logsFilterPlayer.value || undefined,
      cardType: logsFilterType.value || undefined
    }
    const res = await getTrainingRecords(params)
    trainingLogs.value = res.list || []
    logsTotal.value = res.total
    logsSelectedIds.value = []
  } catch (e: any) {
    MessagePlugin.error(e.message || '获取训练日志失败')
    trainingLogs.value = []
    logsTotal.value = 0
  } finally {
    logsLoading.value = false
  }
}

// 日志统计概览（基于当前筛选条件下的全量记录，用大 pageSize 拉取计算）
const logsStats = ref<{ total: number; players: number; cards: number; types: Record<string, number>; avgPerPlayer: number }>({
  total: 0, players: 0, cards: 0, types: {}, avgPerPlayer: 0
})

async function refreshLogsStats(): Promise<void> {
  try {
    const params = {
      round: currentRound.value,
      pageSize: 999,
      startDate: logsStartDate.value,
      endDate: logsEndDate.value,
      userId: logsFilterPlayer.value || undefined,
      cardType: logsFilterType.value || undefined
    }
    const res = await getTrainingRecords(params)
    const list = res.list || []
    const players = new Set(list.map(r => r.userId || r.userName))
    const cards = new Set(list.map(r => r.cardName))
    const types: Record<string, number> = {}
    for (const r of list) {
      const t = r.cardType || 'mixed'
      types[t] = (types[t] || 0) + 1
    }
    logsStats.value = {
      total: list.length,
      players: players.size,
      cards: cards.size,
      types,
      avgPerPlayer: players.size ? +(list.length / players.size).toFixed(1) : 0
    }
  } catch {
    logsStats.value = { total: 0, players: 0, cards: 0, types: {}, avgPerPlayer: 0 }
  }
}

const logsTypeOptions = computed(() => {
  const types = new Set((store.cards || []).map(c => c.type))
  store.cards.forEach(c => { if (c.type) types.add(c.type) })
  return Array.from(types)
})

function clearLogsFilter(): void {
  logsStartDate.value = ''
  logsEndDate.value = ''
  logsFilterPlayer.value = ''
  logsFilterType.value = ''
  logsPage.value = 1
  fetchTrainingLogs()
}

function onLogsSearch(): void {
  logsPage.value = 1
  fetchTrainingLogs()
  refreshLogsStats()
}

function toggleLogsSelectAll(): void {
  if (logsSelectedIds.value.length === trainingLogs.value.length && trainingLogs.value.length > 0) {
    logsSelectedIds.value = []
  } else {
    logsSelectedIds.value = trainingLogs.value.map(r => r.id)
  }
}

function exportTrainingLogsCsv(): void {
  try {
    if (trainingLogs.value.length === 0) {
      MessagePlugin.warning('当前没有可导出的日志')
      return
    }
    const header = ['时间', '选手', '卡牌', '类型', '效果', '声乐', '舞蹈', '魅力']
    const rows = trainingLogs.value.map(r => [
      formatDateTime(r.createdAt),
      r.userName || r.userId,
      r.cardName,
      getTypeText(r.cardType),
      getRecordTooltip(r),
      r.attributesAfter?.vocal ?? '',
      r.attributesAfter?.dance ?? '',
      r.attributesAfter?.charm ?? ''
    ])
    const csv = [header.join(','), ...rows.map(row => row.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))].join('\n')
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const dateStr = new Date().toLocaleDateString('zh-CN').replace(/\//g, '-')
    a.href = url
    a.download = `训练日志_${dateStr}.csv`
    a.click()
    URL.revokeObjectURL(url)
    MessagePlugin.success(`已导出 ${rows.length} 条训练日志`)
  } catch (e: any) {
    MessagePlugin.error('导出失败: ' + (e.message || '未知错误'))
  }
}

function onLogsPageChange(pageInfo: { current: number }): void {
  logsPage.value = pageInfo.current
  fetchTrainingLogs()
}

function onLogsPageSizeChange(pageSize: number): void {
  logsPageSize.value = pageSize
  logsPage.value = 1
  fetchTrainingLogs()
}

function toggleLogSelection(recordId: string, checked: boolean): void {
  if (checked) {
    if (!logsSelectedIds.value.includes(recordId)) {
      logsSelectedIds.value.push(recordId)
    }
  } else {
    const idx = logsSelectedIds.value.indexOf(recordId)
    if (idx >= 0) logsSelectedIds.value.splice(idx, 1)
  }
}

function clearLogsSelection(): void {
  logsSelectedIds.value = []
}

async function handleDeleteLog(record: TrainingRecord): Promise<void> {
  const confirm = DialogPlugin.confirm({
    header: '确认撤销',
    body: `确定要撤销「${record.userName}」的训练记录「${record.cardName}」吗？这将回滚该次训练带来的属性变化。`,
    confirmBtn: '确定撤销',
    cancelBtn: '取消',
    theme: 'danger',
    onConfirm: async () => {
      confirm.destroy()
      deletingLogIds.value.push(record.id)
      try {
        await deleteTrainingRecord(record.id)
        // 刷新训练记录和玩家属性
        await fetchTrainingRecords()
        await fetchPlayers()
        await fetchTrainingLogs()
        await refreshLogsStats()
        MessagePlugin.success('撤销成功，已回滚属性')
      } catch (e: any) {
        MessagePlugin.error(e.message || '撤销失败')
      } finally {
        const idx = deletingLogIds.value.indexOf(record.id)
        if (idx >= 0) deletingLogIds.value.splice(idx, 1)
      }
    }
  })
}

async function handleBatchDeleteLogs(): Promise<void> {
  if (logsSelectedIds.value.length === 0) return

  const confirm = DialogPlugin.confirm({
    header: '确认批量撤销',
    body: `确定要批量撤销选中的 ${logsSelectedIds.value.length} 条训练记录吗？这将回滚这些训练带来的属性变化。`,
    confirmBtn: '确定批量撤销',
    cancelBtn: '取消',
    theme: 'danger',
    onConfirm: async () => {
      confirm.destroy()
      deletingLogIds.value = [...logsSelectedIds.value]
      try {
        const result = await batchDeleteTrainingRecords(logsSelectedIds.value)
        await fetchTrainingRecords()
        await fetchPlayers()
        await fetchTrainingLogs()
        await refreshLogsStats()
        MessagePlugin.success(`批量撤销成功，共 ${result.deletedCount} 条记录，已回滚属性`)
      } catch (e: any) {
        MessagePlugin.error(e.message || '批量撤销失败')
      } finally {
        deletingLogIds.value = []
        logsSelectedIds.value = []
      }
    }
  })
}

function formatDateTime(isoString?: string): string {
  if (!isoString) return '-'
  const date = new Date(isoString)
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })
}

// websocket：选手抽卡/确认训练结束后，管理端训练情况表与卡池实时刷新
useSfRefresh(() => {
  fetchTrainingRecords()
  loadFinishStatus()
  loadPoolInfo(false)
}, '/training')

onMounted(async () => {
  await store.initialize()
  await seasonStore.fetchRounds()
  await fetchPlayers()
  await fetchTrainingRecords()

  // 训练日志
  await fetchTrainingLogs()
  await refreshLogsStats()

  // 加载本轮卡池（每人抽取数量以卡池设置为准）
  await loadPoolInfo()
  // 加载训练结束确认状态
  await loadFinishStatus()
})
</script>

<style lang="scss" scoped>
.admin-training-page {
  background: var(--bg-primary);
  min-height: 100%;
  padding: 16px;
}

.loading-overlay {
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 400px;
}

// 统计卡片区
.stats-section {
  margin-bottom: 16px;
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;

  @media (min-width: 768px) {
    grid-template-columns: repeat(4, 1fr);
  }
}

.stat-card {
  background: var(--card-bg);
  border-radius: 12px;
  padding: 16px;
  display: flex;
  align-items: center;
  gap: 12px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
}

.stat-icon {
  width: 44px;
  height: 44px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;

  &.total {
    background: linear-gradient(135deg, #3860df 0%, #764ba2 100%);
    color: #fff;
  }

  &.completed {
    background: linear-gradient(135deg, #11998e 0%, #38ef7d 100%);
    color: #fff;
  }

  &.incomplete {
    background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%);
    color: #fff;
  }

  &.rate {
    background: linear-gradient(135deg, #4facfe 0%, #00f2fe 100%);
    color: #fff;
  }
}

.stat-info {
  display: flex;
  flex-direction: column;
}

.stat-value {
  font-size: 22px;
  font-weight: 700;
  color: var(--text-primary);
  line-height: 1.2;
}

.stat-label {
  font-size: 12px;
  color: var(--text-tertiary);
  margin-top: 2px;
}

// 配置区
.config-section {
  margin-bottom: 16px;

  :deep(.t-card) {
    border-radius: 12px;
  }

  :deep(.t-card__header) {
    padding: 16px 20px 12px;
  }

  :deep(.t-card__body) {
    padding: 12px 20px 20px;
  }
}

.config-content {
  display: flex;
  flex-direction: column;
  gap: 16px;

  @media (min-width: 768px) {
    flex-direction: row;
    justify-content: space-between;
  }
}

.config-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.config-label {
  font-size: 14px;
  color: var(--text-secondary);
}

// 操作按钮区
.action-section {
  margin-bottom: 16px;
}

// 训练情况区域
.training-records-section {
  background: var(--card-bg);
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 16px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
}

.records-loading,
.empty-records {
  padding: 32px 0;
  display: flex;
  justify-content: center;
}

// 批量排练操作区
.batch-train-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
  padding: 10px 12px;
  background: rgba(102, 126, 234, 0.08);
  border: 1px solid rgba(102, 126, 234, 0.2);
  border-radius: 8px;

  .batch-selected {
    font-size: 13px;

    strong {
      color: #3860df;
    }
  }
}

.training-users-table {
  border: 1px solid var(--border-color);
  border-radius: 10px;
  overflow: hidden;

  .eliminated-tag {
    margin-left: 6px;
  }
  .table-header {
    display: grid;
    grid-template-columns: 44px 140px 1fr 180px 200px;
    gap: 12px;
    padding: 12px 16px;
    background: var(--bg-primary);
    font-weight: 600;
    font-size: 14px;
    color: var(--text-primary);
    border-bottom: 1px solid var(--border-color);

    @media (max-width: 768px) {
      display: none;
    }
  }

  .table-row {
    display: grid;
    grid-template-columns: 44px 140px 1fr 180px 200px;
    gap: 12px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border-color);
    align-items: center;
    transition: background 0.2s ease;

    &:last-child {
      border-bottom: none;
    }

    &:hover {
      background: var(--table-header-bg);
    }

    &.completed {
      background: #f0fff4;

      &:hover {
        background: #e6f7ed;
      }
    }

    &.eliminated {
      background: #fff1f0;

      &:hover {
        background: #ffecec;
      }

      .player-name {
        color: #e74c3c;
      }
    }

    &.selected {
      background: rgba(102, 126, 234, 0.08);
    }

    @media (max-width: 768px) {
      grid-template-columns: 1fr;
      gap: 8px;
    }
  }

  .col-player {
    display: flex;
    flex-direction: column;
    gap: 6px;

    .player-name {
      font-size: 15px;
      font-weight: 600;
      color: var(--text-primary);
    }
  }

  .col-records {
    .no-records {
      color: var(--text-tertiary);
      font-size: 13px;
    }

    .record-tags {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .record-tag {
      cursor: pointer;
    }
  }

  .col-attributes {
    .attr-tags {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .no-attributes {
      color: var(--text-tertiary);
      font-size: 13px;
    }
  }

  .col-actions {
    display: flex;
    gap: 8px;
    justify-content: flex-end;

    @media (max-width: 768px) {
      justify-content: flex-start;
    }
  }
}

.pagination-wrapper {
  margin-top: 16px;
  display: flex;
  justify-content: flex-end;
}

// 统计卡片区未完成选手区
.incomplete-section {
  margin-bottom: 16px;

  :deep(.t-card) {
    border-radius: 12px;
  }
}

.incomplete-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 200px;
  overflow-y: auto;
}

.incomplete-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  background: var(--hover-bg);
  border-radius: 8px;
}

.user-name {
  font-size: 14px;
  color: var(--text-primary);
}

// 卡牌列表区
.cards-section {
  margin-bottom: 16px;
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
  gap: 12px;

  h2 {
    font-size: 16px;
    font-weight: 600;
    color: var(--text-primary);
    margin: 0;
  }

  .expected-count-label {
    font-size: 13px;
    color: var(--text-secondary);
    white-space: nowrap;
  }
}

.cards-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;

  @media (min-width: 480px) {
    grid-template-columns: repeat(2, 1fr);
  }

  @media (min-width: 1024px) {
    grid-template-columns: repeat(3, 1fr);
  }
}

.card-item {
  background: var(--card-bg);
  border-radius: 12px;
  padding: 16px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
  transition: all 0.3s;

  &:not(.disabled):hover {
    transform: translateY(-2px);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.1);
  }

  &.disabled {
    opacity: 0.7;
    background: var(--hover-bg);
  }
}

.card-header {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 10px;
}

.card-name {
  font-size: 15px;
  font-weight: 700;
  color: var(--text-primary);
  margin: 0 0 6px 0;
}

.card-desc {
  font-size: 12px;
  color: var(--text-tertiary);
  margin: 0 0 12px 0;
  line-height: 1.4;
}

.card-effects {
  margin: 0 0 12px;
  padding-left: 18px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.card-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 10px;
  border-top: 1px solid var(--border-color);
}

.weight-info {
  font-size: 11px;
  color: var(--text-tertiary);
}

// 结果弹窗
.result-content {
  padding: 20px 0;
}

.result-stats {
  display: flex;
  justify-content: center;
  gap: 40px;
  margin: 20px 0;

  .result-item {
    display: flex;
    flex-direction: column;
    align-items: center;

    .label {
      font-size: 12px;
      color: var(--text-tertiary);
    }

    .value {
      font-size: 28px;
      font-weight: 700;
      color: var(--text-primary);
    }
  }
}

.result-details {
  margin-top: 20px;

  h4 {
    font-size: 14px;
    font-weight: 600;
    color: var(--text-primary);
    margin: 0 0 12px 0;
  }
}

.result-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 200px;
  overflow-y: auto;
}

.result-item-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  background: var(--hover-bg);
  border-radius: 6px;

  .user-info {
    flex: 1;
    font-size: 13px;
    color: var(--text-primary);
  }

  .record-count {
    font-size: 12px;
    color: var(--text-tertiary);
  }
}

// ===== 训练日志区 =====
.training-logs-section {
  margin-bottom: 16px;
  background: var(--card-bg);
  border-radius: 12px;
  padding: 16px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
}

// 日志筛选工具栏
.logs-filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 12px;
  background: var(--bg-primary);
  border-radius: 8px;

  .filter-sep {
    font-size: 13px;
    color: var(--text-tertiary);
  }
}

// 日志统计概览
.logs-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 20px;
  margin-bottom: 14px;
  padding: 12px 14px;
  background: linear-gradient(135deg, rgba(102, 126, 234, 0.08), rgba(118, 75, 162, 0.06));
  border: 1px solid rgba(102, 126, 234, 0.2);
  border-radius: 10px;

  .logs-stat-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    min-width: 64px;

    .stat-num {
      font-size: 22px;
      font-weight: 800;
      color: #3860df;
      line-height: 1.2;
    }

    .stat-label {
      font-size: 11px;
      color: var(--text-tertiary);
      margin-top: 2px;
    }
  }

  .logs-stat-types {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-left: auto;
    max-width: 60%;
  }
}

.logs-loading,
.empty-logs {
  padding: 32px 0;
  display: flex;
  justify-content: center;
}

.logs-batch-actions {
  margin-bottom: 12px;
  padding: 12px;
  background: #fff3f0;
  border-radius: 8px;
  border: 1px solid #ffccc7;
}

.selected-count {
  font-size: 13px;
  color: #cf1322;
  font-weight: 500;
}

.training-logs-table {
  border: 1px solid var(--border-color);
  border-radius: 10px;
  overflow: hidden;

  .table-header {
    display: grid;
    grid-template-columns: 50px 160px 140px 1fr 200px 200px 100px;
    gap: 12px;
    padding: 12px 16px;
    background: var(--bg-primary);
    font-weight: 600;
    font-size: 14px;
    color: var(--text-primary);
    border-bottom: 1px solid var(--border-color);

    @media (max-width: 1024px) {
      display: none;
    }
  }

  .table-row {
    display: grid;
    grid-template-columns: 50px 160px 140px 1fr 200px 200px 100px;
    gap: 12px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border-color);
    align-items: center;
    transition: background 0.2s ease;

    &:last-child {
      border-bottom: none;
    }

    &:hover {
      background: var(--table-header-bg);
    }

    @media (max-width: 1024px) {
      grid-template-columns: 1fr;
      gap: 8px;
    }
  }

  .col-select {
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .col-time {
    font-size: 12px;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .col-player {
    .player-name {
      font-size: 14px;
      font-weight: 500;
      color: var(--text-primary);
    }
  }

  .col-card {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .col-effect {
    .effect-text {
      font-size: 12px;
      color: var(--text-secondary);
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .col-attrs {
    .attr-tags {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
  }

  .col-actions {
    display: flex;
    justify-content: flex-end;
  }
}

.pagination-wrapper {
  margin-top: 16px;
  display: flex;
  justify-content: flex-end;
}

.pool-setup-section { background: var(--bg-container, #fff); border: 1px solid var(--component-border, #eee); border-radius: 12px; padding: 16px; margin-bottom: 16px; }
.pool-setup-section .section-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.pool-setup-section h2 { margin: 0; font-size: 16px; }
.pool-allocation-toolbar { margin-top: 14px; }
.pool-display-settings { display: grid; justify-items: start; gap: 10px; margin-top: 16px; }
.pool-display-settings h3 { margin: 0; }
.pool-display-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.pool-hint { font-size: 13px; color: #00a870; }
.pool-hint.invalid { color: #d54941; font-weight: 600; }
.pool-tip { margin: 10px 0 0; font-size: 12px; color: #888; }
.pool-card-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 8px; margin-top: 12px; }
.pool-card-row { display: flex; align-items: center; gap: 8px; padding: 6px 10px; background: var(--bg-secondary, #f7f8fa); border: 1px solid var(--component-border, #eee); border-radius: 8px; transition: border-color .2s, box-shadow .2s; }
.pool-card-row:hover, .pool-card-row:focus-visible { border-color: #0052d9; box-shadow: 0 0 0 1px rgba(0, 82, 217, .15); outline: none; }
.pool-card-row .pool-card-name { flex: 1; font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pool-card-row .pool-card-weight { font-size: 12px; color: #888; white-space: nowrap; }
.pool-card-tip { max-width: 300px; color: #1f2329; font-size: 13px; line-height: 1.6; }
.pool-card-tip strong { display: block; font-size: 14px; margin-bottom: 4px; }
.pool-card-tip-desc { margin: 0 0 6px; color: #646a73; font-size: 12px; }
.pool-card-tip ul { margin: 0; padding-left: 18px; }
.pool-card-tip li { margin: 0; }
.pool-card-tip-empty { margin: 0; color: #8f959e; font-size: 12px; }
.pool-status { margin-top: 14px; padding-top: 12px; border-top: 1px dashed var(--component-border, #eee); }
.pool-status-head { font-size: 14px; font-weight: 700; margin-bottom: 8px; }
.pool-status-summary { display: flex; flex-wrap: wrap; gap: 16px; font-size: 13px; color: var(--ink-muted); margin-bottom: 10px; }
.pool-status-summary b { color: #0052d9; }
.pool-status-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.pool-status-table th, .pool-status-table td { padding: 6px 10px; text-align: left; border-bottom: 1px solid var(--component-border, #f0f0f0); }
.pool-status-table th { color: #888; font-weight: 600; }
.pool-status-table td:first-child { font-weight: 600; }

.batch-mode { margin-bottom: 14px; display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,230px),1fr)); gap: 8px; }
.batch-mode button { display: grid; gap: 3px; text-align: left; padding: 10px; color: var(--ink); background: var(--surface); border: 1px solid var(--line); border-radius: 8px; cursor: pointer; }
.batch-mode button span { color: var(--ink-muted); font-size: .85rem; }
.batch-mode button[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); }
.batch-names { max-width: 765px; }
.batch-preview-list { display: flex; flex-wrap: wrap; gap: 8px; max-height: 180px; overflow: auto; padding-bottom: 10px; }
.batch-preview-list span { padding: 3px 6px; border-radius: 5px; background: var(--surface-muted); }
.batch-result { padding-top: 12px; margin-top: 14px; border-top: 1px solid var(--line); }
.batch-result h3 { margin: 0; }
.batch-result-list { max-height: 44vh; }
</style>
