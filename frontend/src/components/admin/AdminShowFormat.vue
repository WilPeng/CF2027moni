<template>
  <div class="round-stack">
    <section class="round-panel">
      <div class="round-panel-head">
        <div>
          <h2>第 {{ roundNumber }} 公{{ planMode ? '赛制' : '结算与揭晓' }}</h2>
          <p>{{ planMode ? '设置秀型、舞台数量、计分和安全资格。' : '按秀查看舞台、录入成绩和揭晓。' }}</p>
        </div>
        <div class="round-toolbar">
          <t-tag v-if="state.rulesLocked" variant="light">秀型和计分方式已锁定</t-tag>
          <t-button v-if="planMode && state.shows && !state.rulesLocked && !state.locked" variant="text" :disabled="busy" @click="restoreLegacy">使用原有团秀流程</t-button>
          <t-button v-if="(canSaveChanges || canSaveLineupPlans || canEditRankingSettings) && (planMode || showDirty)" theme="primary" :loading="pending === 'save'"
            :disabled="busy"
            @click="save">{{ saveLabel }}</t-button>
          <t-button v-if="!planMode && !isPkSection && state.shows && !state.result" variant="outline"
            :loading="pending === 'preview'" :disabled="busy || dirty" @click="preview">预览结算</t-button>
        </div>
      </div>
      <p v-if="!state.shows && state.locked" class="round-inline-note">本轮已按原有团秀流程结算。</p>
      <p v-else-if="!state.shows" class="round-inline-note">
        {{ planMode && !state.rulesLocked ? '保存赛制后，本轮将使用下方设置。' :
          planMode ? '本轮使用原有团秀流程。总榜倍率、排名安全资格和 PK 场次适用于已保存的多秀赛制。' : '本轮当前使用原有团秀流程。' }}
      </p>
      <div v-if="planMode && state.shows && state.rulesLocked" class="round-toolbar">
        <p class="round-inline-note">{{ canEditRankingSettings ? '并发行动期间可调整尚未结算来源的排名安全资格、总榜计分和 PK 场次。' :
          '排名安全资格和总榜计分已锁定。' }}{{ state.lineupPlansEditable ? '未分配的舞台仍可调整选歌与派人策略。' : '' }}</p>
      </div>
      <div v-if="!planMode && !isPkSection" class="round-toolbar">
        <router-link class="round-inline-link"
          :to="{ name: 'AdminRoundTeam', params: { round: roundNumber }, query: { tab: 'lineup' } }">额外秀参演名单</router-link>
        <router-link class="round-inline-link"
          :to="{ name: 'AdminRoundShowLineup', params: { round: roundNumber } }">额外秀选歌</router-link>
      </div>
      <p v-if="!planMode && canSettle && !state.result && (workSection === 'overall' || workSection === 'pre_show') &&
        extraShows.some(show => show.kind === 'pre_show' && show.enabled) && !settledKinds.has('pre_show')" class="round-inline-note">
        赛前秀结算前，管理员可在「额外秀参演名单」补派选手，也可在「额外秀选歌」补录曲目。
      </p>
      <p v-if="state.shows && (canSaveChanges || canSaveLineupPlans || canEditRankingSettings) && dirty" class="round-inline-note">有未保存的修改。</p>
      <div v-if="planMode" class="round-toolbar" role="group" aria-label="额外秀开关">
        <t-button v-for="show in extraShows" :key="show.kind" size="small"
          :variant="show.enabled ? 'base' : 'outline'" :theme="show.enabled ? 'primary' : 'default'"
          :aria-label="showLabels[show.kind]" :aria-pressed="show.enabled"
          :disabled="busy || !canSaveChanges || settledKinds.has(show.kind)" @click="toggleExtraShow(show)">
          {{ showLabels[show.kind] }} · {{ show.enabled ? '开启' : '关闭' }}
        </t-button>
      </div>
      <p v-if="error" class="format-error" role="alert">{{ error }}</p>
    </section>
    <RoundSections v-if="!planMode && state.shows" v-model="workSection" :sections="workSections" label="分秀结算与揭晓" />
    <ShowOverallBoard v-if="!planMode && !isPkSection && state.liveStandings"
      :columns="state.standingsColumns" :standings="(privateView && visibleResult?.standings) || state.liveStandings.standings"
      :scored="state.liveStandings.scored" :published="state.published" :private-view="privateView" :safe-teams="visibleSafety">
      <div v-if="state.result" class="round-toolbar">
        <t-button v-if="!state.published && !hasPublicResults" theme="danger" variant="text"
          :disabled="busy || !canSettle" @click="reopen">撤回结算</t-button>
        <t-button v-if="!state.published" theme="primary" :loading="pending === 'all'" :disabled="busy || !canSettle"
          @click="publish('all')">公布总榜和其余环节</t-button>
      </div>
    </ShowOverallBoard>

    <section v-if="planMode" id="rank-safety-settings" tabindex="-1" class="round-panel">
      <div class="round-panel-head">
        <div><h3>排名安全资格</h3><p>可按公演总榜或已开启的秀设置前几名队伍全员安全，并列在名次线内的队伍一同安全。</p></div>
        <t-button variant="outline" :disabled="busy || !canEditRankingSettings || !unusedSources.length" @click="addSafetyRule">添加安全规则</t-button>
      </div>
      <p v-if="!safetyRules.length" class="round-inline-note">尚未设置排名安全规则。</p>
      <fieldset v-else :disabled="busy || !canEditRankingSettings" class="format-fields">
        <div v-for="(rule, index) in safetyRules" :key="index" class="format-fields-row">
          <label>排名来源
            <select v-model="rule.source" :disabled="settledSources.includes(rule.source)">
              <option v-for="source in sourcesFor(index)" :key="source" :value="source">{{ source === 'overall' ? '公演总榜' : showLabels[source] }}</option>
            </select>
          </label>
          <label>前几名队伍全员安全
            <input v-model.number="rule.top" type="number" min="1" :max="teamCount || 200" step="1"
              :disabled="settledSources.includes(rule.source)" />
          </label>
          <div class="round-toolbar">
            <span v-if="settledSources.includes(rule.source)" class="round-inline-note">已结算</span>
            <t-button v-else variant="text" theme="danger" :disabled="busy || !canEditRankingSettings" @click="safetyRules.splice(index, 1)">移除规则</t-button>
          </div>
        </div>
      </fieldset>
      <p v-if="invalidRankSafety" class="format-error" role="alert">{{ invalidRankSafety }}</p>
    </section>

    <section v-if="planMode" class="round-panel">
      <div class="round-panel-head">
        <div><h3>总榜计分倍率</h3><p>勾选后，原始票数或舞台分乘以倍率计入队伍总榜，再加上固定的名次奖励。</p></div>
      </div>
      <fieldset :disabled="busy || !canEditRankingSettings" class="format-fields">
        <div v-for="show in draft.filter(show => show.enabled)" :key="show.kind" class="format-fields-row">
          <label class="inline-field">
            <input v-model="show.includeScore" type="checkbox" :disabled="settledKinds.has(show.kind)" />
            {{ showLabels[show.kind] }}成绩计入总榜
          </label>
          <label>{{ showLabels[show.kind] }}倍率{{ settledKinds.has(show.kind) ? '（已结算）' : '' }}
            <input v-model.number="show.scoreMultiplier" type="number" min="0.01" max="100" step="0.01"
              :disabled="settledKinds.has(show.kind)" :aria-invalid="!validScoreMultiplier(show.scoreMultiplier)" />
          </label>
        </div>
      </fieldset>
      <p v-if="invalidScoreMultiplier" class="format-error" role="alert">总榜计分倍率须为 0.01 至 100。</p>
    </section>

    <SafetyPkPlan v-if="planMode" id="pk-safety-plan" tabindex="-1"
      v-model="matchupPlans" :sources="editableMatchupSources" :locked-sources="settledSources"
      :editable="canSaveChanges || canSaveConcurrentPkPlans" :busy="busy" :error="invalidPkPlan">
      <t-button v-if="canSaveConcurrentPkPlans" theme="primary" :loading="pending === 'save-pk-plans'"
        :disabled="busy || !planDirty || Boolean(invalidPkPlan)" @click="saveConcurrentPkPlans">保存 PK 场次</t-button>
      <router-link v-if="state.matchupsEditable && savedMatchups.length" class="round-inline-link"
        :to="{ name: 'AdminRoundTeam', params: { round: roundNumber }, query: { tab: 'team-pk' } }">前往指定 PK 对阵</router-link>
    </SafetyPkPlan>

    <template v-else-if="state.shows && isPkSection">
      <SafetyPkEditor v-model="matchups" :teams="state.teams" :locked-sources="settledSources"
        :editable="canEditPk" :busy="busy" :dirty="pkDirty" :error="showDirty ? '请先保存舞台分，再保存 PK 对阵。' : invalidPk">
        <template #actions>
          <t-button v-if="canEditPk && matchups.length" theme="primary" :loading="pending === 'save-pk'"
            :disabled="busy || showDirty || !pkDirty || Boolean(invalidPk)" @click="saveMatchups">保存对阵</t-button>
        </template>
        <template #plan-link>
          <router-link class="round-inline-link"
            :to="{ name: 'AdminRoundPreparation', params: { round: roundNumber }, query: { tab: 'format' }, hash: '#pk-safety-plan' }">查看公演赛制</router-link>
        </template>
      </SafetyPkEditor>
      <ShowPkResults :matches="pkResults" />
    </template>

    <template v-if="planMode || (state.shows && !isPkSection && !state.result && !state.locked)">
      <section v-for="show in planMode ? draft : draft.filter(show => show.enabled && show.kind === workSection)" :key="show.kind"
        :id="planMode ? planSectionIds[show.kind] : undefined"
        :tabindex="planMode && show.kind === 'pk_show' ? -1 : undefined" class="round-panel">
        <div class="round-panel-head">
          <h3>{{ showLabels[show.kind] }}</h3>
          <div class="round-toolbar">
            <t-tag v-if="settledKinds.has(show.kind)" theme="success">已结算</t-tag>
            <template v-else>
              <t-button v-if="!planMode && state.shows && show.enabled" variant="outline" :loading="pending === 'settle-' + show.kind"
                :disabled="busy || dirty || !canRunShow(show.kind)" @click="settleShow(show.kind)">结算本环节</t-button>
              <t-switch v-if="planMode && show.kind === 'team_show'" v-model="show.enabled" :label="['开启', '关闭']" :aria-label="'开启' + showLabels[show.kind]" :disabled="busy || !canSaveChanges" />
            </template>
          </div>
        </div>
        <fieldset v-if="show.enabled && (planMode || !settledKinds.has(show.kind))" :disabled="busy" class="format-fields">
          <template v-if="planMode">
          <div class="format-fields-row">
            <label v-if="defaultLineupStrategy(show.kind)">
              选歌与派人策略
              <select :value="show.lineupStrategy?.type ?? 'free'" :disabled="!canEditLineup(show.kind)" @change="setLineupStrategy(show, $event)">
                <option value="free">自由安排</option>
                <option :value="defaultLineupStrategy(show.kind)?.type">{{ plannedLineupLabel(show.kind) }}</option>
              </select>
            </label>
            <label v-if="show.kind !== 'team_show' && show.lineupStrategy?.type !== 'shared'">
              {{ show.lineupStrategy?.type === 'team' ? '可选舞台数量' : '舞台数量' }}
              <input :value="Number.isNaN(show.stageCount) ? '' : stageCountFor(show)"
                type="number" min="1" max="200" step="1"
                :aria-label="showLabels[show.kind] + '舞台数量'" :disabled="!canEditStageCount(show)" @input="setStageCount(show, $event)" />
              <small v-if="!validStageCount(show.stageCount)" class="format-error">请输入 1 至 200 的整数。</small>
            </label>
            <template v-if="show.lineupStrategy?.type === 'team'">
              <label>每队选几个舞台
                <input v-model.number="show.lineupStrategy.stagesPerTeam" type="number" min="1" max="200" step="1" :disabled="!canEditLineup(show.kind)" />
              </label>
              <label>每场派几人
                <input v-model.number="show.lineupStrategy.playersPerStage" type="number" min="1" max="200" step="1" :disabled="!canEditXCastSize" />
              </label>
              <label>选歌方式
                <select v-model="show.lineupStrategy.selection" :disabled="!canEditLineup(show.kind)">
                  <option value="open">在同一曲库中选歌</option>
                  <option value="grouped">按舞台配额分区，每区选一首</option>
                </select>
              </label>
            </template>
            <label v-else-if="show.lineupStrategy?.type === 'balanced'">
              每场参演人数
              <input v-model.number="show.lineupStrategy.playersPerStage" type="number" min="2" :max="configuredTeams || 200" step="1" :disabled="!canEditLineup(show.kind)" />
            </label>
            <label v-if="show.kind === 'pk_show'" class="inline-field">
              <input v-model="show.singleStagePerPlayer" type="checkbox" :disabled="!canEditPkParticipation" /> 每位选手仅可参加一个 PK 秀舞台
            </label>
          </div>
          <p v-if="state.lineupPlanLocks[show.kind]" class="round-inline-note">{{ state.lineupPlanLocks[show.kind] }}。</p>
          <p v-if="show.kind === 'x_show' && show.lineupStrategy?.type === 'team' && state.xShowCastSizeLock &&
              state.xShowCastSizeLock !== state.lineupPlanLocks[show.kind]" class="round-inline-note">{{ state.xShowCastSizeLock }}。</p>
          <p v-if="show.lineupStrategy" class="round-inline-note">
            {{ lineupSummary(show) }} <router-link :to="{ name: 'AdminRoundShowLineup', params: { round: roundNumber } }">前往选歌管理</router-link>
          </p>
          <p v-if="lineupError(show)" class="format-error">{{ lineupError(show) }}</p>
          <fieldset :disabled="!canSaveChanges" class="format-fields">
          <div class="format-fields-row">
            <label>
              投票与计分方式
              <select v-model="show.scoreSource" @change="clearUnusedGame(show)">
                <option v-for="(label, value) in scoreSourceLabels" :key="value" :value="value">{{ label }}</option>
              </select>
            </label>
            <div v-if="singleChoice(show)" class="abstain-range" role="group" :aria-label="showLabels[show.kind] + '弃权概率区间'">
              <span>弃权概率区间（%）</span>
              <div class="abstain-bounds">
                <label v-for="bound in abstainBounds" :key="bound.key">{{ bound.label }}
                  <input :value="percentageInput(show.abstainRange[bound.key])" type="number" min="0" max="100" step="0.1"
                    :aria-label="showLabels[show.kind] + '弃权概率' + bound.label + '（%）'"
                    :aria-invalid="!validAbstainRange(show.abstainRange)" @input="setAbstention(show, bound.key, $event)" />
                </label>
              </div>
              <small v-if="!validAbstainRange(show.abstainRange)" class="format-error" role="alert">请输入 0 到 100，下限须小于或等于上限。</small>
              <small v-else class="round-inline-note">
                {{ show.kind === 'pk_show' ? '每个舞台' : '每组' }}计算一次，随机占 60%，参赛属性占 40%。属性越高，越偏向下限。
              </small>
            </div>
            <label v-if="usesVotes(show)">
              登台前小游戏
              <select v-model="show.gameMode">
                <option v-for="option in showGameOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
            </label>
          </div>
          <p v-if="show.scoreSource === 'approval'" class="round-inline-note">1000 位评审分别对每个舞台投赞成票。一个评审可以支持多个舞台。</p>
          <p v-else-if="show.scoreSource === 'choice'" class="round-inline-note">
            {{ show.kind === 'pk_show' ? '每个舞台各有 1000 位评审。每位评审投给本场一位选手，也可以弃权。'
              : '1000 位评审在同组各投一票，可弃权。同一组选手只能出场一次。' }}
            票权由属性（88%）、现场发挥（8%）及小游戏（4%）组成。
          </p>
          <p v-else-if="show.scoreSource === 'stage_choice'" class="round-inline-note">
            {{ show.kind === 'pk_show' ? '每个舞台各有 1000 位评审。每位评审可以投给本场舞台或弃权。'
              : '1000 位评审在同组各选一个舞台，也可以弃权。适合 X 秀的小组对决。' }}
          </p>
          <div class="format-switches">
            <label class="inline-field"><input v-model="show.filmEnabled" type="checkbox" /> 在揭晓页显示赛前小片</label>
          </div>
          <div class="rank-rules">
            <div class="round-panel-head">
              <div>
                <h4>队伍名次奖励</h4>
                <p>{{ show.kind === 'pk_show' ? '每个舞台独立排名和加分，同一队的多场奖励会累加。' : '每组按队伍名次发放固定加分。' }}原始票数计分可以同时开启。</p>
              </div>
              <t-button size="small" variant="outline" :disabled="busy || show.rankBonuses.length >= 20"
                @click="show.rankBonuses.push(0)">添加第 {{ show.rankBonuses.length + 1 }} 名</t-button>
            </div>
            <div v-if="show.rankBonuses.length" class="format-fields-row">
              <label v-for="(_, index) in show.rankBonuses" :key="index">
                第 {{ index + 1 }} 名加分
                <input v-model.number="show.rankBonuses[index]" type="number" min="0" max="10000" step="0.01" />
              </label>
              <label>
                队伍排名依据
                <select v-model="show.teamRankBy">
                  <option value="best">{{ show.scoreSource === 'choice' ? '队内最高个人票数' : '队伍最高舞台成绩' }}</option>
                  <option value="total">{{ show.scoreSource === 'choice' ? '同队选手票数相加' : '同队舞台成绩相加' }}</option>
                </select>
              </label>
              <label>
                并列名次
                <select v-model="show.tieAward">
                  <option value="all">同一名次的队伍各得相同加分</option>
                  <option value="none">并列队伍不获该名次加分</option>
                </select>
              </label>
            </div>
            <t-button v-if="show.rankBonuses.length" size="small" variant="text" :disabled="busy"
              @click="show.rankBonuses.pop()">移除最后一个名次</t-button>
          </div>
          <p class="round-inline-note">{{ ruleSummary(show) }}</p>
          </fieldset>
          </template>
          <template v-else>
          <p class="round-inline-note">{{ scoreSourceLabels[show.scoreSource] }} · {{ ruleSummary(show) }}</p>
          <template v-if="show.kind === 'team_show'">
            <p class="round-inline-note">团秀会读取本轮各队选曲和正式名单。</p>
            <div v-if="show.scoreSource === 'manual'" class="format-fields-row">
              <label v-for="entry in show.entries" :key="entry.id">
                {{ teamsById.get(entry.teamId)?.name }}的舞台分
                <input v-model.number="entry.score" type="number" min="0" max="10000" step="0.01" />
              </label>
            </div>
          </template>
          <template v-else>
            <p v-if="!show.entries.length" class="round-inline-note">尚未安排舞台。请在预先准备配置数量，在组队页面安排人选。</p>
            <div v-for="(entry, index) in scoringEntries(show)" :key="entry.id" class="format-entry">
              <h4>{{ entry.name || (show.kind === 'pk_show' ? '' : teamsById.get(entry.teamId)?.name) || '第 ' + (index + 1) + ' 个舞台' }}</h4>
              <p class="round-inline-note">{{ entry.group }} · {{ songNames.get(entry.songId || '') || '曲目待定' }}</p>
              <p>{{ show.kind === 'captain_show' && show.lineupStrategy?.type === 'shared' ? '本轮各队队长自动参演' : entry.playerIds.map(id => playerNames.get(id) || id).join('、') || '待安排选手' }}</p>
              <label v-if="show.scoreSource === 'manual' && (entry.teamId || show.lineupStrategy)">舞台分
                <input v-model.number="entry.score" type="number" min="0" max="10000" step="0.01" />
              </label>
            </div>
          </template>
          </template>
        </fieldset>
      </section>
    </template>

    <section v-if="!planMode && state.shows && !state.result && workSection === 'overall'" class="round-panel">
      <div class="round-panel-head">
        <div>
          <h2>本轮结算</h2>
          <p>{{ canSettle ? '汇总已经结算的成绩，并结算其余已开启的环节。' : '赛程推进到本轮公演后即可结算。' }}</p>
        </div>
        <div class="round-toolbar">
          <t-button v-if="state.stageResults.length && !hasPublicResults" theme="danger" variant="text"
            :disabled="busy || !state.stageResults.every(show => canRunShow(show.kind)) || dirty" @click="reopen">撤回环节结算</t-button>
          <t-button theme="primary" :loading="pending === 'settle'" :disabled="busy || dirty || !canSettle" @click="settle">结算本轮公演</t-button>
        </div>
      </div>
    </section>
    <section v-if="!planMode && !isPkSection && (visibleResult || state.stageResults.length)" class="round-panel reveal-toolbar">
      <div>
        <h2>揭晓工作台</h2>
        <p>{{ privateView ? '后台完整数据 · 仅管理员可见' : '当前显示选手可见的分数。' }}</p>
      </div>
      <t-button variant="outline" :aria-pressed="privateView" @click="privateView = !privateView">
        {{ privateView ? '返回揭晓视图' : '查看后台完整数据' }}
      </t-button>
    </section>
    <ShowSafetySummary v-if="!planMode && workSection === 'overall'" :teams="visibleSafety" />
    <ShowFormatResults v-if="!planMode && !isPkSection && (visibleResult || state.stageResults.length)" :shows="shownResults"
      :round-id="roundId" admin :private-view="privateView" :ranked-shows="state.liveStandings?.rankedShows"
      :live-standings="state.liveStandings?.standings" :standings-columns="state.standingsColumns"
      :opened="state.openedShows" :settled="settledShowKeys" :revealed="state.revealed" :score-reveals="state.scoreReveals" :safe-teams="visibleSafety"
      :rating-reveals="state.ratingReveals" :reveal-busy="busy || dirty" :reveal-kinds="activeRevealKinds"
      :matrix-visibility="state.matrixVisibility" :matrix-busy="busy"
      @reveal="revealScore" @reveal-rating="revealRating" @matrix-visibility="changeMatrixVisibility">
      <template #show-actions="{ kind }">
        <t-tag v-if="state.revealed.includes(kind)" theme="success">已公布</t-tag>
        <template v-else-if="state.result || settledKinds.has(kind)">
          <t-button v-if="!state.openedShows?.includes(kind)" variant="outline" :loading="pending === 'open-' + kind"
            :disabled="busy || !canRunShow(kind) || dirty" @click="openReveal(kind)">开启揭晓</t-button>
          <t-button v-else variant="outline" :loading="pending === kind"
            :disabled="busy || !canRunShow(kind) || dirty" @click="publish(kind)">{{ kind === 'team_show' ? '公布团秀成绩和排名' : '公布本环节全部结果' }}</t-button>
        </template>
      </template>
    </ShowFormatResults>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { DialogPlugin, MessagePlugin } from 'tdesign-vue-next'
import ShowFormatResults from '../common/ShowFormatResults.vue'
import ShowOverallBoard from '../common/ShowOverallBoard.vue'
import ShowSafetySummary from '../common/ShowSafetySummary.vue'
import ShowPkResults from '../common/ShowPkResults.vue'
import RoundSections from '../common/RoundSections.vue'
import SafetyPkEditor from './SafetyPkEditor.vue'
import SafetyPkPlan from './SafetyPkPlan.vue'
import { defaultLineupStrategy, defaultShows, matchupError, matchupPlanError, safetySources, scoreSourceLabels, showGameOptions, showLabels } from '../../types/showFormat'
import type { AdminShowFormatState, MatchupPlan, MatchupSafetyRule, RankSafetyRule, RevealPosition, SafetySource, ShowConfig, ShowEntry, ShowFormatResult, ShowKind, ShowMatrixVisibility } from '../../types/showFormat'
import { deleteShowFormat, getAdminShowFormat, previewShowFormat, revealShowScore, revealTeamShowRating, runShowFormatAction, savePkAssignments, savePkPlans, saveShowFormat, setShowMatrixVisibility } from '../../services/showFormatService'

const props = defineProps<{ state: AdminShowFormatState; roundId: string; roundNumber: number; canSettle: boolean; canRunPreShow?: boolean; planMode?: boolean; teamCount?: number }>()
const emit = defineEmits<{ update: [state: AdminShowFormatState] }>()
const route = useRoute()
watch(() => route.hash, async hash => {
  if (!props.planMode || !['#pk-safety-plan', '#rank-safety-settings'].includes(hash)) return
  await nextTick()
  const section = document.getElementById(hash.slice(1))
  section?.focus({ preventScroll: true })
  section?.scrollIntoView({ block: 'start' })
}, { immediate: true })
const planSectionIds: Partial<Record<ShowKind, string>> = { team_show: 'team-show-scoring', pk_show: 'pk-show-settings' }
type AbstainRange = NonNullable<ShowConfig['abstainRange']>
type DraftShow = ShowConfig & { rankBonuses: number[]; abstainRange: AbstainRange; scoreMultiplier: number }
const abstainBounds = [{ key: 'min', label: '下限' }, { key: 'max', label: '上限' }] as const
const draft = ref<DraftShow[]>([])
const workSection = ref<'overall' | ShowKind | 'pk-safety'>('overall')
const isPkSection = computed(() => workSection.value === 'pk-safety')
const workSections = computed(() => [{ key: 'overall' as const, label: '整轮结算' },
  ...draft.value.filter(show => show.enabled).map(show => ({ key: show.kind, label: showLabels[show.kind] })),
  { key: 'pk-safety' as const, label: 'PK 对阵与结果' }
])
const safetyRules = ref<RankSafetyRule[]>([])
const matchups = ref<MatchupSafetyRule[]>([])
const matchupPlans = ref<MatchupPlan[]>([])
const savedMatchups = computed(() => props.state.safetyRules.filter(rule => rule.source === 'matchup'))
const savedPlans = computed<MatchupPlan[]>(() => savedMatchups.value.map((rule, previousIndex) => ({
  previousIndex, compareBy: rule.compareBy, teamCount: rule.teamIds.length,
  safeCount: rule.safeCount ?? 1, dangerCount: rule.dangerCount ?? 0
})))
const pkDirty = computed(() => !props.planMode && JSON.stringify(matchups.value) !== JSON.stringify(savedMatchups.value))
const planDirty = computed(() => props.planMode && JSON.stringify(matchupPlans.value) !== JSON.stringify(savedPlans.value))
const saveLabel = computed(() => {
  if (!props.planMode) return '保存舞台分'
  return props.state.rulesLocked && !canEditRankingSettings.value ? '保存选歌与派人策略' : '保存赛制'
})
const original = ref('')
const error = ref('')
const pending = ref('')
const previewResult = ref<ShowFormatResult | null>(null)
const privateView = ref(false)
const busy = computed(() => Boolean(pending.value))
const showDirty = computed(() => !props.state.shows ||
  (props.planMode && props.state.shows.some(show => show.enabled && show.kind !== 'team_show' && show.stageCount === undefined && canEditStageCount(show))) ||
  JSON.stringify([draft.value, safetyRules.value]) !== original.value)
const dirty = computed(() => showDirty.value || pkDirty.value || planDirty.value)
const invalidStageCount = computed(() => props.planMode && draft.value.some(show =>
  show.kind !== 'team_show' && show.enabled && canEditStageCount(show) && !validStageCount(stageCountFor(show))))
const invalidLineup = computed(() => props.planMode ? draft.value.filter(show => show.enabled &&
  (canEditLineup(show.kind) || (show.lineupStrategy?.type === 'team' && canEditXCastSize.value))).map(lineupError).find(Boolean) : '')
const invalidAbstainRange = computed(() => props.planMode && !props.state.rulesLocked && draft.value.some(show =>
  show.enabled && singleChoice(show) && !validAbstainRange(show.abstainRange)))
const canSaveChanges = computed(() => !props.state.locked && (props.planMode ? !props.state.rulesLocked : Boolean(props.state.shows)))
const canEditRankingSettings = computed(() => props.planMode && !props.state.locked &&
  (!props.state.rulesLocked || props.state.concurrentScoringEditable))
const invalidScoreMultiplier = computed(() => canEditRankingSettings.value && draft.value.some(show => !validScoreMultiplier(show.scoreMultiplier)))
const canSaveConcurrentPkPlans = computed(() => props.planMode && !props.state.locked && props.state.concurrentPkPlansEditable)
const canEditXCastSize = computed(() => !props.state.locked && props.state.lineupPlansEditable && !props.state.xShowCastSizeLock)
const canEditPkParticipation = computed(() => !props.state.locked && props.state.pkParticipationEditable)
const canSaveLineupPlans = computed(() => props.planMode && draft.value.some(show => show.enabled && show.kind !== 'team_show' &&
  ((defaultLineupStrategy(show.kind) && canEditLineup(show.kind)) || (show.lineupStrategy?.type === 'team' && canEditXCastSize.value) ||
    (show.kind === 'pk_show' && canEditPkParticipation.value))))
const canEditPk = computed(() => !props.planMode && canSaveChanges.value && props.state.matchupsEditable)
const activeSources = computed(() => safetySources(draft.value))
const settledSources = computed<SafetySource[]>(() => props.state.result
  ? ['overall', ...props.state.result.shows.map(show => show.kind)]
  : props.state.stageResults.map(show => show.kind))
const editableMatchupSources = computed(() => activeSources.value.filter(source => !settledSources.value.includes(source)))
const invalidPk = computed(() => canEditPk.value && pkDirty.value
  ? matchupError(matchups.value, props.state.teams, settledSources.value) : '')
const invalidPkPlan = computed(() => props.planMode && (canSaveChanges.value || canSaveConcurrentPkPlans.value)
  ? matchupPlanError(matchupPlans.value, activeSources.value) : '')
const pkResults = computed(() => [
  ...(props.state.result?.matchupResults ?? []),
  ...(props.state.result?.shows ?? props.state.stageResults).flatMap(show => show.matchupResults ?? [])
].sort((a, b) => a.matchNumber - b.matchNumber))
const unusedSources = computed(() => editableMatchupSources.value.filter(source => !safetyRules.value.some(rule => rule.source === source)))
const invalidRankSafety = computed(() => {
  if (!canEditRankingSettings.value) return ''
  for (const { source, top } of safetyRules.value) {
    if (!activeSources.value.includes(source)) {
      return source === 'overall' ? '使用公演总榜判定安全前，请设置至少一个计入总榜的环节。' : '排名安全规则引用的秀须开启。'
    }
    if (!Number.isInteger(top) || top < 1 || top > 200) return '安全名次数须为 1 至 200 的整数。'
  }
  return ''
})
const visibleSafety = computed(() => props.state.safeTeams.map(team => ({
  ...team, reasons: team.reasons.filter(reason => privateView.value ||
    (reason.source === 'overall' ? props.state.published : props.state.revealed.includes(reason.source)))
})).filter(team => team.reasons.length))
const visibleResult = computed(() => props.state.result ?? (dirty.value ? null : previewResult.value))
const shownResults = computed(() => (visibleResult.value?.shows ?? props.state.stageResults).filter(show => show.kind === workSection.value))
const settledKinds = computed(() => new Set(props.state.stageResults.map(show => show.kind)))
const settledShowKeys = computed(() => props.state.result?.shows.map(show => show.kind) ?? [...settledKinds.value])
const activeRevealKinds = computed(() => settledShowKeys.value.filter(canRunShow))
const hasPublicResults = computed(() => Boolean(props.state.revealed.length || props.state.scoreReveals?.length ||
  props.state.ratingReveals?.length))
const availableTeams = computed(() => props.state.teams.filter(team => team.players.length))
const configuredTeams = computed(() => props.teamCount ?? props.state.teams.length)
const teamsById = computed(() => new Map(availableTeams.value.map(team => [team.id, team])))
const songNames = computed(() => new Map(props.state.songs.map(song => [song.id, song.name])))
const playerNames = computed(() => new Map(props.state.teams.flatMap(team => team.players.map(player => [player.id, player.name]))))
const extraShows = computed(() => (['pre_show', 'x_show', 'captain_show', 'pk_show'] as const)
  .flatMap(kind => draft.value.filter(show => show.kind === kind)))

function blankEntry(teamId: string, id: string): ShowEntry {
  return { id, teamId, name: '', group: '全场', songId: null, playerIds: [], score: null }
}

function validStageCount(value?: number) {
  return value === undefined || (Number.isInteger(value) && value >= 1 && value <= 200)
}

function canEditLineup(kind: ShowKind) {
  return !props.state.locked && props.state.lineupPlansEditable && !props.state.lineupPlanLocks[kind]
}

function canEditStageCount(show: ShowConfig) {
  return canEditLineup(show.kind) && (!props.state.rulesLocked || Boolean(show.lineupStrategy))
}

function setStageCount(show: DraftShow, event: Event) {
  const input = event.target as HTMLInputElement
  show.stageCount = input.value ? input.valueAsNumber : undefined
}

function setLineupStrategy(show: DraftShow, event: Event) {
  show.lineupStrategy = (event.target as HTMLSelectElement).value === 'free' ? undefined : defaultLineupStrategy(show.kind)
}

function stageCountFor(show: ShowConfig) {
  const policy = show.lineupStrategy
  if (policy?.type === 'shared') return 1
  if (show.stageCount !== undefined) return show.stageCount
  if (policy?.type === 'team') return Math.max(1, configuredTeams.value * (policy.stagesPerTeam || 1))
  if (policy?.type === 'balanced' && configuredTeams.value && Number.isInteger(policy.playersPerStage) && policy.playersPerStage >= 2) {
    let stages = 1
    while (stages * policy.playersPerStage % configuredTeams.value !== 0) stages++
    return stages
  }
  return show.entries.length || 1
}

function plannedLineupLabel(kind: ShowKind) {
  if (kind === 'pre_show') return '各队派一人共演'
  if (kind === 'captain_show') return '各队队长共演'
  if (kind === 'x_show') return '每队选歌并独立演出'
  return '各队均分席位，同场跨队共演'
}

function lineupError(show: ShowConfig) {
  const policy = show.lineupStrategy
  if (!policy || policy.type === 'shared') return ''
  const teams = configuredTeams.value
  const count = stageCountFor(show)
  if (policy.type === 'team') {
    if (![policy.stagesPerTeam, policy.playersPerStage].every(value => Number.isInteger(value) && value >= 1 && value <= 200)) {
      return '每队舞台数和每场人数须为 1 至 200 的整数。'
    }
    return teams && count < teams * policy.stagesPerTeam ? '可选舞台数量须覆盖各队的舞台配额。' : ''
  }
  return !Number.isInteger(policy.playersPerStage) || policy.playersPerStage < 2 ||
    (teams && (policy.playersPerStage > teams || count * policy.playersPerStage % teams !== 0))
    ? '每场须有至少 2 支队伍，且总席位须由各队均分。' : ''
}

function lineupSummary(show: ShowConfig) {
  const policy = show.lineupStrategy
  if (policy?.type === 'shared' && show.kind === 'captain_show') return '本轮各队队长自动参演，共同演绎管理员指定的一首歌。'
  if (policy?.type === 'shared') return '每队商定 1 人，共同演绎管理员指定的一首歌。'
  if (policy?.type === 'team') return `每队选 ${policy.stagesPerTeam} 首歌，每首由本队 ${policy.playersPerStage} 人演出。`
  if (policy?.type === 'balanced' && configuredTeams.value && !lineupError(show)) {
    return `共 ${stageCountFor(show)} 场，每队选 ${stageCountFor(show) * policy.playersPerStage / configuredTeams.value} 场，每场派 1 人。`
  }
  return '每场由不同队伍各派 1 人。'
}

function scoringEntries(show: ShowConfig) {
  return show.lineupStrategy?.type === 'team' ? show.entries.filter(entry => entry.teamId) : show.entries
}

async function toggleExtraShow(show: DraftShow) {
  show.enabled = !show.enabled
  if (show.kind !== 'pk_show' || !show.enabled) return
  await nextTick()
  const settings = document.getElementById(planSectionIds.pk_show!)
  settings?.focus({ preventScroll: true })
  settings?.scrollIntoView({ block: 'start' })
}

watch([() => props.roundId, () => props.state.revision, () => Boolean(props.state.result)], () => {
  const state = props.state
  const defaults = defaultShows()
  const savedShows = state.shows ? JSON.parse(JSON.stringify(state.shows)) as ShowConfig[] : defaults
  for (const show of defaults) {
    if (savedShows.some(saved => saved.kind === show.kind)) continue
    // Older rounds may have no captain show. Keep the legacy fallback when saving locked rules.
    savedShows.push(show.kind === 'captain_show' && state.rulesLocked
      ? { ...show, scoreSource: 'approval', winnerBonus: 0, rankBonuses: [], lineupStrategy: undefined }
      : show)
  }
  const shows = savedShows.map(show => ({
    ...show,
    scoreMultiplier: show.scoreMultiplier ?? 1,
    abstainRange: { ...savedAbstainRange(show) },
    gameMode: show.gameMode ?? 'none',
    filmEnabled: show.filmEnabled ?? true,
    teamRankBy: show.teamRankBy ?? 'best',
    rankBonuses: show.rankBonuses ?? (show.winnerBonus > 0 ? [show.winnerBonus] : [])
  }))
  const teamShow = shows.find(show => show.kind === 'team_show')
  if (!props.planMode && teamShow && !settledKinds.value.has('team_show')) {
    const saved = new Map(teamShow.entries.map(entry => [entry.teamId, entry]))
    teamShow.entries = availableTeams.value.map(team => saved.get(team.id) ?? blankEntry(team.id, team.id))
  }
  if (pending.value !== 'save-pk-plans') {
    draft.value = shows
    safetyRules.value = state.safetyRules.filter(rule => rule.source !== 'matchup').map(rule => ({ ...rule }))
    original.value = JSON.stringify([shows, safetyRules.value])
  }
  if (pending.value !== 'save' || !canSaveConcurrentPkPlans.value) {
    matchupPlans.value = savedPlans.value.map(plan => ({ ...plan }))
  }
  // Saving scores does not change the stored assignments or discard an open assignment draft.
  if (pending.value !== 'save' || !pkDirty.value) {
    matchups.value = savedMatchups.value.map(rule => ({ ...rule, teamIds: [...rule.teamIds] }))
  }
  previewResult.value = null
}, { immediate: true })

function sourcesFor(index: number) {
  return [...new Set([safetyRules.value[index]!.source, ...unusedSources.value])]
}

function addSafetyRule() {
  const source = unusedSources.value[0]
  if (source) safetyRules.value.push({ source, top: 1 })
}

function usesVotes(show: ShowConfig) {
  return show.scoreSource === 'approval' || singleChoice(show)
}

function clearUnusedGame(show: ShowConfig) {
  if (!usesVotes(show)) show.gameMode = 'none'
}

function singleChoice(show: ShowConfig) {
  return show.scoreSource === 'choice' || show.scoreSource === 'stage_choice'
}

function savedAbstainRange(show?: ShowConfig): AbstainRange {
  const legacyRate = show?.abstainRate ?? 0.05
  return show?.abstainRange ?? { min: legacyRate, max: legacyRate }
}

function validAbstainRange({ min, max }: AbstainRange) {
  return Number.isFinite(min) && Number.isFinite(max) && min >= 0 && max <= 1 && min <= max
}

function percentageInput(rate: number) {
  return Number.isFinite(rate) ? Number((rate * 100).toFixed(4)) : ''
}

function setAbstention(show: DraftShow, bound: keyof AbstainRange, event: Event) {
  show.abstainRange[bound] = (event.target as HTMLInputElement).valueAsNumber / 100
}

function canRunShow(kind: ShowKind) {
  return props.canSettle || (kind === 'pre_show' && props.canRunPreShow)
}

function validScoreMultiplier(value: number) {
  return Number.isFinite(value) && value >= 0.01 && value <= 100
}

function ruleSummary(show: DraftShow) {
  const parts = []
  if (show.includeScore) parts.push((usesVotes(show) ? '原始票数' : '各场舞台分') + '按 ' + show.scoreMultiplier + ' 倍计入队伍总榜')
  const bonuses = show.rankBonuses.flatMap((points, index) => points > 0 ? ['第 ' + (index + 1) + ' 名加 ' + points + ' 分'] : [])
  if (bonuses.length) parts.push((show.kind === 'pk_show' ? '每个舞台' : '每组') + bonuses.join('、'))
  return parts.length ? parts.join('，') + '。' : '本环节只展示成绩和名次。'
}

async function perform(action: string, operation: () => Promise<void>) {
  if (busy.value) return
  pending.value = action
  error.value = ''
  try {
    await operation()
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : '操作失败'
    MessagePlugin.error(error.value)
  } finally {
    pending.value = ''
  }
}

function save() {
  const validation = invalidRankSafety.value || (canSaveChanges.value && invalidPkPlan.value) || invalidLineup.value ||
    (invalidScoreMultiplier.value ? '总榜计分倍率须为 0.01 至 100。' : '') ||
    (invalidAbstainRange.value ? '请检查弃权概率区间。' : '') ||
    (invalidStageCount.value ? '舞台数量须为 1 至 200 的整数。' : '')
  if (validation) {
    error.value = validation
    MessagePlugin.error(validation)
    return
  }
  return perform('save', async () => {
    const shows = draft.value.map(show => {
      const saved = props.state.shows?.find(item => item.kind === show.kind)
      let stageCount = show.stageCount
      if (props.planMode && show.kind !== 'team_show') {
        stageCount = show.enabled && canEditStageCount(show) ? stageCountFor(show) : saved?.stageCount
      }
      return {
        ...show, stageCount, abstainRange: validAbstainRange(show.abstainRange) ? show.abstainRange : savedAbstainRange(saved),
        winnerBonus: show.rankBonuses[0] || 0,
        rankBonuses: show.rankBonuses.map(points => typeof points === 'number' ? points : 0),
        entries: show.entries.map(entry => ({
          ...entry, score: typeof entry.score === 'number' ? entry.score : null
        }))
      }
    })
    const rules = canEditRankingSettings.value ? safetyRules.value : undefined
    const plans = props.planMode && canSaveChanges.value && planDirty.value ? matchupPlans.value : undefined
    const successMessage = props.planMode ? '本轮赛制已保存' : '舞台分已保存'
    emit('update', await saveShowFormat(props.roundId, props.state.revision, shows, rules, plans))
    await nextTick()
    MessagePlugin.success(successMessage)
  })
}

function saveConcurrentPkPlans() {
  if (!canSaveConcurrentPkPlans.value || !planDirty.value || invalidPkPlan.value) return
  return perform('save-pk-plans', async () => {
    emit('update', await savePkPlans(props.roundId, props.state.revision, matchupPlans.value))
    MessagePlugin.success('PK 场次已保存')
  })
}

function saveMatchups() {
  if (!canEditPk.value || !pkDirty.value || showDirty.value || invalidPk.value) return
  return perform('save-pk', async () => {
    emit('update', await savePkAssignments(props.roundId, props.state.revision, matchups.value.map(rule => rule.teamIds)))
    MessagePlugin.success('PK 对阵已保存')
  })
}

function preview() {
  return perform('preview', async () => {
    const next = await previewShowFormat(props.roundId)
    if (next.revision !== props.state.revision) throw new Error('本轮赛制已更新，请重新载入')
    previewResult.value = next.result
    privateView.value = true
  })
}

function settle() {
  confirm('结算本轮公演', '请确认参演名单、舞台分和奖励规则。', () =>
    perform('settle', async () => {
      emit('update', await runShowFormatAction(props.roundId, props.state.revision, 'settle'))
      privateView.value = false
      MessagePlugin.success('本轮公演已结算')
    }))
}

function settleShow(kind: ShowKind) {
  return perform('settle-' + kind, async () => {
    emit('update', await runShowFormatAction(props.roundId, props.state.revision, 'settle-show', kind))
    privateView.value = false
    MessagePlugin.success(showLabels[kind] + '已结算')
  })
}

function openReveal(kind: ShowKind) {
  return perform('open-' + kind, async () => {
    emit('update', await runShowFormatAction(props.roundId, props.state.revision, 'open-reveal', kind))
    privateView.value = false
    MessagePlugin.success(showLabels[kind] + '揭晓已开启')
  })
}

function revealScore(kind: ShowKind, targetId: string, digit: RevealPosition) {
  if (!canRunShow(kind)) return
  return perform('score-' + targetId, async () => {
    emit('update', await revealShowScore(props.roundId, props.state.revision, kind, targetId, digit))
  })
}

function revealRating(stageId: string, playerId?: string) {
  if (!canRunShow('team_show')) return
  return perform('rating-' + stageId, async () => {
    emit('update', await revealTeamShowRating(props.roundId, props.state.revision, stageId, playerId))
  })
}

function changeMatrixVisibility(matrix: ShowMatrixVisibility) {
  return perform('matrix-visibility', async () => {
    emit('update', await setShowMatrixVisibility(props.roundId, props.state.revision, matrix))
    MessagePlugin.success(matrix.visible ? '评审矩阵已向选手开放' : '已对选手隐藏评审矩阵')
  })
}

function publish(kind: ShowKind | 'all') {
  const label = kind === 'all' ? '公演总榜和其余环节' : kind === 'team_show' ? '团秀成绩和排名' : showLabels[kind]
  confirm('公布' + label, '选手将可以看到公布的成绩。', () =>
    perform(kind, async () => emit('update', await runShowFormatAction(props.roundId, props.state.revision, 'publish', kind))))
}

function reopen() {
  confirm('撤回本轮结算', '撤回后可编辑赛制并重新结算，已保存的舞台配置会保留。', () =>
    perform('reopen', async () => emit('update', await runShowFormatAction(props.roundId, props.state.revision, 'reopen'))))
}

function restoreLegacy() {
  confirm('使用原有团秀流程', '将移除本轮多秀赛制和舞台配置。', () =>
    perform('restore', async () => {
      await deleteShowFormat(props.roundId, props.state.revision)
      emit('update', await getAdminShowFormat(props.roundId))
    }))
}

function confirm(header: string, body: string, operation: () => Promise<void>) {
  const dialog = DialogPlugin.confirm({
    header, body, onConfirm: async () => {
      dialog.hide()
      await operation()
    }
  })
}
</script>

<style scoped>
.format-fields {
  display: grid;
  justify-items: start;
  width: 100%;
  min-width: 0;
  border: 0;
  margin: 0;
  padding: 0;
  gap: 12px;
}

.format-fields-row {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr));
  gap: 12px;
}

.format-fields label,
.roster-field {
  display: grid;
  gap: 5px;
}

.format-fields .inline-field {
  display: flex;
  align-items: center;
  gap: 8px;
}

.abstain-range { display: grid; align-content: start; gap: 5px; }
.abstain-bounds { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.abstain-bounds label { font-size: .85rem; }
.format-switches { display: flex; flex-wrap: wrap; gap: 12px 24px; }
.rank-rules { padding: 12px; width: 100%; background: var(--td-bg-color-container-hover); border-radius: 8px; }
.rank-rules h4, .reveal-toolbar h2, .reveal-toolbar p { margin: 0; }
.reveal-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.reveal-toolbar p { color: var(--td-text-color-secondary); margin-top: 5px; }

.format-fields input:not([type='checkbox']),
.format-fields select {
  width: 100%;
  min-width: 0;
  height: 34px;
  border: 1px solid var(--td-component-border);
  border-radius: var(--td-radius-default);
  padding-inline: 8px;
  color: var(--td-text-color-primary);
  background: var(--td-bg-color-specialcomponent);
}

.format-entry {
  width: 100%;
  padding: 12px;
  border: 1px solid var(--td-component-stroke);
  border-radius: var(--td-radius-default);
}

.format-entry h4 {
  margin: 0;
}

.roster-field {
  margin-top: 12px;
}

.format-error {
  color: var(--td-error-color);
}
</style>
