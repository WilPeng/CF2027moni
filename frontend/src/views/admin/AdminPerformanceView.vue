<template>
  <div class="admin-performance work-view" data-layout="results" data-view="AdminPerformanceView">
    <header class="view-intro">
      <div>
        <h1>公演工作台</h1>
        <p>第 {{ currentRoundNumber }} 公演</p>
      </div>
      <div class="round-toolbar">
        <router-link v-if="formatState && !formatState.rulesLocked && !formatState.locked" class="round-inline-link"
          :to="{ name: 'AdminRoundPreparation', params: { round: currentRoundNumber }, query: { tab: 'format' } }">修改公演赛制</router-link>
        <t-button v-if="canRestartPerformance" theme="danger" variant="outline" :loading="restarting"
          :disabled="restartBusy" @click="openRestartDialog">重新开始公演</t-button>
      </div>
    </header>
    <div class="page-tabs">
      <RoundSections v-model="activeTab" :sections="visibleWorkAreas" label="公演工作区" />
      <section v-if="activeTab !== 'vote-tuning' && (currentRoundNumber === seasonStore.currentRoundNumber || route.query.tab === 'vote-tuning')"
        class="round-panel vote-tuning-entry" aria-labelledby="vote-tuning-entry-title">
        <div>
          <h2 id="vote-tuning-entry-title">得票率试算</h2>
          <p role="status">{{ voteTuningMessage }}</p>
        </div>
        <div class="round-toolbar">
          <t-button v-if="voteTuning" theme="primary" variant="outline" @click="activeTab = 'vote-tuning'">打开试算</t-button>
          <template v-else>
            <router-link v-if="voteTuningUnavailable?.reason === 'MISSING_PLAYER_RATINGS' && customFormat"
              class="round-inline-link" :to="{ name: 'AdminRoundTeam', params: { round: currentRoundNumber }, query: { tab: 'ratings' } }">查看公演骰子</router-link>
            <t-button v-else-if="voteTuningUnavailable?.reason === 'MISSING_PLAYER_RATINGS' && activeTab !== 'ratings'"
              variant="outline" @click="activeTab = 'ratings'">查看个人评级</t-button>
            <t-button v-if="voteTuningUnavailable?.reason !== 'TEAM_SHOW_SETTLED'"
              variant="text" :loading="voteTuningLoading" @click="refreshVoteTuning">刷新状态</t-button>
          </template>
        </div>
      </section>
      <ShowOverallBoard v-if="activeTab !== 'format' && activeTab !== 'vote-tuning' && formatState?.liveStandings" :key="currentRoundIdComputed"
        :columns="formatState.standingsColumns" :standings="formatState.liveStandings.standings" :scored="formatState.liveStandings.scored"
        :published="formatState.published" />
      <AdminRehearsalFilms v-if="activeTab === 'rehearsal-films'" :round-id="currentRoundIdComputed" />
      <AdminVoteTuning v-if="activeTab === 'vote-tuning' && voteTuning" :key="currentRoundIdComputed"
        :round-id="currentRoundIdComputed" :preview="voteTuning" @saved="updateVoteTuning" />
      <template v-if="activeTab === 'format'">
        <AdminShowFormat v-if="formatState" :state="formatState" :round-id="currentRoundIdComputed"
          :round-number="currentRoundNumber" :can-settle="canRunPerformance" :can-run-pre-show="canRunPreShow"
          @update="updateFormatState" />
        <section v-else class="round-panel">
          <p v-if="formatError" role="alert">{{ formatError }}</p>
          <t-loading v-else text="正在读取本轮赛制…" />
        </section>
      </template>
      <section v-if="!customFormat && ['ratings', 'rules', 'settlement'].includes(activeTab)" class="round-panel performance-checkpoint">
        <div class="round-panel-head">
          <div>
            <h2>本轮公演进度</h2>
            <p v-if="hasCalculated">本轮已结算。各队表现和团队票数可分别揭晓。</p>
            <p v-else-if="ratingsReady">参演选手已完成评级 {{ ratedRequiredCount }} / {{ requiredRatings.length }}。核对评级规则后即可结算。
            </p>
            <p v-else>读取本轮个人评级与团队评级规则。</p>
          </div>
          <div class="round-toolbar">
            <t-button v-if="!performanceStarted && !hasCalculated" theme="primary" :loading="startingPerformance"
              :disabled="!canRunPerformance || performanceStarted === null"
              @click="handleStartPerformance">开启本轮公演</t-button>
            <t-button v-else-if="!hasCalculated" theme="primary" :loading="calculating" :disabled="!canCalculate"
              @click="handleCalculate">开始结算</t-button>
            <t-button v-else-if="activeTab === 'settlement'" variant="outline"
              @click="activeTab = 'team-votes'">前往团队得票揭晓</t-button>
          </div>
        </div>
        <p v-if="!hasCalculated && !canRunPerformance" class="round-inline-note">请先在赛程中推进到本轮公演。</p>
        <p v-else-if="!hasCalculated && pendingRequiredRatings.length" class="round-inline-note">
          还有 {{ pendingRequiredRatings.length }} 位参演选手未完成个人评级。
          <t-button v-if="activeTab !== 'ratings'" variant="text" size="small"
            @click="activeTab = 'ratings'">去检查个人评级</t-button>
        </p>
        <p v-if="!hasCalculated && rulesDirty" class="round-inline-note">
          团队评级规则有未保存的修改。
          <t-button v-if="activeTab !== 'rules'" variant="text" size="small"
            @click="activeTab = 'rules'">去保存评级规则</t-button>
        </p>
      </section>

      <section v-if="activeTab === 'ratings'" class="round-panel rating-workspace" aria-label="个人评级检查">
        <div class="round-panel-head">
          <div>
            <h2>个人评级检查</h2>
            <p>每位参演选手都须完成本轮掷骰。未完成时，可以在这里代投。</p>
          </div>
          <div class="round-toolbar">
            <t-button variant="outline" :loading="ratingsLoading" :disabled="rollingAll" @click="loadRatings">刷新评级</t-button>
            <t-button theme="primary" :loading="rollingAll"
              :disabled="!eligiblePendingCount || ratingsLoading || hasCalculated || !!ratingSavingId"
              @click="rollAllPending">一键补齐本轮骰子</t-button>
          </div>
        </div>
        <dl class="round-metrics rating-metrics">
          <div>
            <dt>参演选手</dt>
            <dd>{{ requiredRatings.length }}</dd>
          </div>
          <div>
            <dt>已完成评级</dt>
            <dd>{{ ratedRequiredCount }}</dd>
          </div>
          <div>
            <dt>待完成评级</dt>
            <dd>{{ pendingRequiredRatings.length }}</dd>
          </div>
        </dl>
        <div class="round-list-control">
          <t-checkbox v-model="onlyPendingRatings">只看待评级</t-checkbox>
          <t-button variant="outline" @click="activeTab = 'rules'">核对团队评级规则</t-button>
        </div>
        <div class="round-table-scroll" tabindex="0" role="region" aria-label="评级选手清单">
          <div class="rating-table">
            <div class="rt-header">
              <span>选手</span><span>队伍</span><span>歌曲</span><span>难度</span><span>风险值</span><span>评级权重</span><span>状态</span><span>评级</span><span>点数</span><span>操作</span>
            </div>
            <div v-for="r in pagedRatingList" :key="r.playerId" class="rt-row">
              <span class="rt-name">{{ r.playerName }}</span>
              <span>{{ r.teamName || '-' }}</span>
              <span>{{ r.songName || '-' }}</span>
              <span>{{ r.difficulty ?? '-' }}</span>
              <span>{{ r.risk ?? '-' }}</span>
              <span class="rt-weights">{{ ratingWeightsText(r) }}</span>
              <span :class="r.rating ? 'done-text' : 'pending-text'">{{ r.rating ? '已投掷' : !r.required ? '未入队' :
                r.hasSong ? '未投掷' : '待选歌' }}</span>
              <span>{{ r.rating || '-' }}</span>
              <span>{{ r.ratingRoll ?? '-' }}</span>
              <span>
                <t-button size="small" theme="primary" variant="outline" :loading="ratingSavingId === r.playerId"
                  :disabled="hasCalculated || !r.hasTeam || !r.hasSong || rollingAll || !!ratingSavingId"
                  @click="proxyRoll(r)">
                  {{ r.rating ? '重掷' : '代理掷骰' }}
                </t-button>
              </span>
            </div>
            <div v-if="!pagedRatingList.length" class="rt-empty">没有符合条件的选手</div>
          </div>
        </div>
        <div v-if="ratingTotalPages > 1" class="rt-pager">
          <t-pagination v-model="ratingPage" :total="visibleRatings.length" :page-size="ratingPageSize"
            theme="simple" />
        </div>
      </section>

      <AdminRoundTeamRatingRules v-show="activeTab === 'rules'" :round-id="currentRoundIdComputed"
        :round-number="currentRoundNumber" :sizes="ruleSizes"
        :locked="customFormat ? Boolean(formatState?.result) : hasCalculated"
        @status="updateRulesStatus" />

      <section v-if="activeTab === 'settlement'" class="round-stack" aria-label="队伍总览">
        <section v-if="activeTeam" class="round-panel reveal-desk" aria-label="队伍表现详情">
          <div class="round-panel-head">
            <div>
              <h2>队伍总览</h2>
              <p>已揭晓表现 {{ revealedTeamCount }} / {{ teamPerformanceResults.length }} 支队伍</p>
            </div>
          </div>
          <nav ref="teamTabStrip" class="team-result-tabs" aria-label="各队公演结果">
            <button v-for="(team, index) in originalTeams" :key="team.teamId" type="button" :data-team="team.teamId"
              :aria-pressed="activeTeam.teamId === team.teamId" @click="activeTeamId = team.teamId">
              <span>{{ index + 1 }}. {{ team.teamName }}</span>
              <small>{{ team.status === 'confirmed' ? '评级已揭晓' : stagedTeamFilms.has(team.teamId) ? '小片已展示' : '待揭晓' }}</small>
            </button>
          </nav>
          <div class="reveal-navigation">
            <t-button size="small" variant="outline" :disabled="activeTeamIndex <= 0"
              @click="selectAdjacent(-1)">上一队</t-button>
            <select :value="activeTeam.teamId" aria-label="跳转到队伍"
              @change="activeTeamId = ($event.target as HTMLSelectElement).value">
              <option v-for="(team, index) in originalTeams" :key="team.teamId" :value="team.teamId">{{ index + 1 }}. {{
                team.teamName }}{{ team.songName ? ' · ' + team.songName : '' }}</option>
            </select>
            <t-button size="small" variant="outline" :disabled="activeTeamIndex >= originalTeams.length - 1"
              @click="selectAdjacent(1)">下一队</t-button>
          </div>
          <RoundSections v-if="activeTeam.status === 'confirmed'" :model-value="teamDetailSection"
            :sections="teamDetailSections" label="本队揭晓详情" @update:model-value="selectTeamDetailSection" />
          <section v-if="activeTeam.status !== 'confirmed' && !stagedTeamFilms.has(activeTeam.teamId)" class="reveal-awaiting"
            :key="'pending-' + activeTeam.teamId">
            <h3>{{ activeTeam.teamName }}</h3>
            <p>{{ activeTeam.songName || '曲目待定' }} · {{ activeTeam.memberCount }} 位成员</p>
            <t-button theme="primary" size="large" :loading="loadingTeamFilms.has(activeTeam.teamId)"
              :disabled="loadingTeamFilms.has(activeTeam.teamId)" @click="showTeamFilm(activeTeam)">揭晓本队小片</t-button>
          </section>
          <section v-else-if="activeTeam.status !== 'confirmed' || teamDetailSection === 'film'" class="reveal-film"
            :key="'film-' + activeTeam.teamId" aria-label="本队赛前小片">
            <div class="reveal-card-head">
              <div>
                <h3>{{ activeTeam.teamName }} · 赛前小片</h3>
                <p>{{ activeTeam.songName || '曲目待定' }}</p>
              </div>
            </div>
            <template v-if="activeTeamFilm">
              <RehearsalStagePhoto :round-id="currentRoundIdComputed" :team-id="activeTeamFilm.teamId"
                :team-name="activeTeamFilm.teamName" />
              <p class="round-inline-note">剧情为虚构演绎。</p>
              <AdminRehearsalScenes :scenes="activeTeamFilm.scenes" />
            </template>
            <p v-else-if="stagedTeamFilms.has(activeTeam.teamId)" class="round-inline-note">本队暂无可用的赛前小片。</p>
            <t-loading v-else-if="loadingTeamFilms.has(activeTeam.teamId)" text="正在读取本队小片…" />
            <div v-else class="round-toolbar reveal-film-actions">
              <p class="round-inline-note" role="alert">小片读取失败。</p>
              <t-button variant="outline" @click="showTeamFilm(activeTeam)">重新读取</t-button>
            </div>
            <div v-if="activeTeam.status !== 'confirmed'" class="round-toolbar reveal-film-actions">
              <t-button theme="primary" size="large" :loading="revealingTeamId === activeTeam.teamId"
                :disabled="!!revealingTeamId" @click="handleRevealTeam(activeTeam)">揭晓全员评级</t-button>
            </div>
          </section>
          <div v-else :key="activeTeam.teamId" class="detail-section reveal-inline-card">
            <div class="reveal-card-head">
              <div>
                <h3>{{ activeTeam.teamName }}</h3>
                <p>{{ activeTeam.songName }} · {{ activeTeam.memberCount }} 位成员</p>
              </div>
              <t-tag theme="success" variant="light">表现已揭晓</t-tag>
            </div>
            <div class="team-detail">
              <div class="detail-item">
                <span class="detail-label">歌曲</span>
                <span class="detail-value">{{ activeTeam.songName }}</span>
              </div>
              <div class="detail-item team-rating-block">
                <span class="detail-label">团队综合评级</span>
                <div class="team-rating-display">
                  <t-tag :theme="getRatingTheme(activeTeam.teamRating)" size="large" class="team-rating-tag">
                    {{ activeTeam.teamRating }} · {{ activeTeam.teamRatingText }}
                  </t-tag>
                </div>
              </div>
              <!-- 成员舞台评级与计算过程（合并） -->
              <div class="detail-item calc-process-block">
                <span class="detail-label">成员舞台评级与计算过程</span>
                <div class="calc-process">
                  <div v-for="p in getTeamPlayers(activeTeam)" :key="'calc-' + p.playerId" class="calc-line member-calc"
                    @click="togglePlayerExpanded(p.playerId)">
                    <div class="mc-head">
                      <strong>{{ p.playerName }}</strong>
                      <t-tag :theme="getRatingTheme(p.stageRating)" size="small" class="rating-tag">{{ p.stageRating }}
                        · {{ p.stageRatingText }}</t-tag>
                      <span v-if="p.ratingRoll != null" class="roll-text">骰子 {{ p.ratingRoll }} 点</span>
                      <span class="expand-icon">{{ expandedPlayers.has(p.playerId) ? '▲' : '▼' }}</span>
                    </div>
                    <div v-if="expandedPlayers.has(p.playerId)" class="mc-detail">
                      主属性 {{ ratingAttrLabel(p.ratingMainAttr) }} · 难度 {{ p.ratingDifficulty || 0 }} 面骰 · 风险值 {{
                        p.ratingRisk || 0 }} · 主属性基准 {{ p.ratingMainBase || 0 }}
                      ｜超出基准 {{ p.ratingExcess || 0 }}（{{ p.ratingSteps || 0 }}×风险值）→ A面 {{ p.ratingFaces?.a ?? 0 }} / B面
                      {{ p.ratingFaces?.b ?? 0 }} / C面 {{ p.ratingFaces?.c ?? 0 }}
                      <template v-if="(p.ratingDeficit || 0) > 0">｜未达标差值 {{ p.ratingDeficit }}（{{ p.ratingDeficitSteps
                        }}×风险值）→ D面 {{ p.ratingFaces?.d ?? 0 }}</template>
                    </div>
                  </div>
                  <div class="calc-line team">{{ teamRuleProcess(activeTeam) }}</div>
                  <div v-for="(condition, index) in activeTeam.teamRatingRule?.conditions" :key="index"
                    class="calc-line">
                    {{ ratingConditionLabel(condition.metric, condition.ratings) }} {{ condition.actual }}
                    {{ ratingOperators[condition.op] || condition.op }} {{ condition.value }} · {{ condition.matched ?
                    '满足' : '未满足' }}
                  </div>
                </div>
              </div>
              <!-- 大众评审得票率计算过程 -->
              <div v-if="areVotesRevealed(activeTeam)" class="detail-item calc-process-block">
                <span class="detail-label">大众评审得票率计算过程</span>
                <div class="calc-process">
                  <div class="calc-line">队内发挥后魅力均值 = {{ round2(activeTeam.avgCharmPerf) }}</div>
                  <div class="calc-line">队内发挥后最高魅力 = {{ round2(activeTeam.maxCharmPerf) }}</div>
                  <div class="calc-line">全体发挥后最高魅力 = {{ round2(activeTeam.globalMaxCharmPerf) }}</div>
                  <div class="calc-line">团队评级权重（{{ activeTeam.teamRating }}）= {{ activeTeam.teamRatingWeight }}</div>
                  <div class="calc-line team">
                    加权得票率 = ({{ round2(activeTeam.avgCharmPerf) }} × {{ 100 - (activeTeam.maxCharmShare ?? 50) }}%
                    + {{ round2(activeTeam.maxCharmPerf) }} × {{ activeTeam.maxCharmShare ?? 50 }}%)
                    ÷ {{ round2(activeTeam.charmDivisor ?? Math.max(1, activeTeam.globalMaxCharmPerf ?? 1)) }}
                    × {{ activeTeam.teamRatingWeight ?? 1 }}
                    × {{ (1 + (activeTeam.boostPercent ?? 0) / 100).toFixed(2) }}
                  </div>
                  <div class="calc-line">计入投票概率范围后的得票率 = {{ yesRatePct(activeTeam) }}%</div>
                </div>
              </div>

              <TeamAudienceMatrix v-if="areVotesRevealed(activeTeam)" :key="activeTeam.teamId" class="detail-item"
                :seats="matrixSeats" :open="matrixOpen" :loading="loadingTeamMatrix[activeTeam.teamId]" show-summary
                @toggle="toggleMatrix(activeTeam.teamId)" />
              <div v-if="!areVotesRevealed(activeTeam)" class="round-list-control team-vote-locked">
                <p class="round-inline-note">三位票数全部揭晓后，可查看得票率和大众评审席。</p>
                <t-button variant="outline" @click="activeTab = 'team-votes'">前往团队得票揭晓</t-button>
              </div>
            </div>
          </div>

        </section>

        <t-empty v-else description="完成个人评级并结算后，即可揭晓各队表现" />
      </section>

      <section v-if="activeTab === 'team-votes'" class="round-panel team-vote-board" aria-label="团队得票揭晓">
        <div class="round-panel-head">
          <div>
            <h2>团队得票揭晓</h2>
            <p>已完整揭晓 {{ fullVoteCount }} / {{ teamPerformanceResults.length }} 支。选择百位、十位或个位分别揭晓。</p>
            <p v-if="teamSort === 'votes'" class="sort-hint">名次按已揭晓位数计算：已揭晓的位取真实数字，未揭晓的位按 0 计（例如 X2X 记为 20）。</p>
          </div>
          <div v-if="hasCalculated" class="round-toolbar reveal-controls">
            <label>队伍排序
              <select :value="teamSort" @change="setTeamSort(($event.target as HTMLSelectElement).value)">
                <option value="schedule">编排顺序</option>
                <option value="pending">待揭晓优先</option>
                <option value="votes">已揭晓票数从高到低</option>
                <option value="name">按队名</option>
              </select>
            </label>
            <t-button variant="outline" @click="openOrderEditor">编辑揭晓顺序</t-button>
          </div>
        </div>
        <div v-if="voteTiles.length" class="team-vote-table-wrap">
          <table class="team-vote-table">
            <thead>
              <tr>
                <th scope="col" class="rank-col">排名</th>
                <th scope="col">队伍</th>
                <th scope="col" class="votes-col">团队得票</th>
                <th scope="col">逐位揭晓</th>
                <th scope="col">评审矩阵</th>
                <th scope="col" class="members-col">成员</th>
              </tr>
            </thead>
            <TransitionGroup name="rank-move" tag="tbody">
              <tr v-for="({ team, flags, names }, index) in voteTiles" :key="team.teamId" :data-team="team.teamId"
                :class="{ 'is-complete': votesVisibleOnBoard(team) }">
                <td class="rank-cell">
                  <span class="rank-number"
                    :class="{ 'rank-gold': index === 0, 'rank-silver': index === 1, 'rank-bronze': index === 2 }">
                    {{ index + 1 }}
                  </span>
                </td>
                <td class="team-cell">
                  <div class="team-name-line">
                    <strong>{{ team.teamName }}</strong>
                    <t-tag v-if="votesVisibleOnBoard(team)" size="small" theme="success" variant="light">已揭晓</t-tag>
                  </div>
                  <span class="team-song">{{ team.songName || '曲目待定' }}</span>
                </td>
                <td class="votes-cell">
                  <VoteRevealDigits :votes="team.finalVotes" :reveal="flags"
                    @digit-settled="finishDigitAnimation(team.teamId, $event)" />
                </td>
                <td class="actions-cell">
                  <div class="vote-actions">
                    <div v-for="position in teamVotePositions" :key="position.digit">
                      <t-tag v-if="team[position.field]" theme="success" variant="light" size="small">{{ position.label
                        }}已揭晓</t-tag>
                      <t-button v-else size="small" variant="outline" :disabled="!!digitSaving"
                        @click="handleRevealDigit(team, position.digit)">揭晓{{ position.label }}</t-button>
                    </div>
                  </div>
                </td>
                <td>
                  <t-button v-if="matrixTeamIds" size="small" variant="outline" :loading="savingMatrixTeamId === team.teamId"
                    :disabled="!!savingMatrixTeamId || restarting" @click="changeTeamMatrixVisibility(team.teamId)">
                    {{ matrixTeamIds.has(team.teamId) ? '对选手隐藏' : '向选手开放' }}
                  </t-button>
                </td>
                <td class="members-cell">
                  <strong>{{ team.memberCount || names.length }} 位</strong>
                  <p>{{ names.join('、') || '暂无成员名单' }}</p>
                </td>
              </tr>
            </TransitionGroup>
          </table>
        </div>
        <t-empty v-else description="完成个人评级并结算后，即可揭晓团队票数" />
      </section>

      <section v-if="activeTab === 'audience-vote'" aria-label="喜爱度票数">
        <!-- ==================== 阶段三：喜爱度票数 ==================== -->
        <div class="step-section">
          <section v-if="customFormat && !formatState?.published" class="round-panel">
            <p v-if="formatState?.result">喜爱度已在后台生成。公演总榜公布后，可手动发布喜爱度揭晓。</p>
            <template v-else>
              <p>评分数据齐备后可在后台结算并生成喜爱度。选手端会继续显示当前的揭晓进度。</p>
              <t-button theme="primary" :disabled="!canRunPerformance || restarting" :loading="settlingPopularity"
                @click="handleSettlePopularity">结算并生成个人喜爱度</t-button>
            </template>
          </section>
          <AudienceVoteView v-if="!customFormat || formatState?.result" :round-id="currentRoundIdComputed" embedded
            :publish-allowed="!customFormat || Boolean(formatState?.published)"
            :elimination-allowed="canOpenStageControl"
            :entering-elimination="advancingToDanger" @enter-elimination="openStageControl()"
            @release="handleAudienceVoteReleased" />
        </div>
      </section>

      <section v-if="activeTab === 'elimination'" class="round-panel" aria-label="淘汰交接">
        <div class="round-panel-head">
          <div>
            <h2>淘汰交接</h2>
            <p v-if="customFormat">公演期间可现场安排选手上台，逐人揭晓安全、危险或暂别。公布公演总榜后，可进入正式淘汰确认名单。</p>
            <p v-else>公演结果揭晓后，可进入舞台与淘汰。</p>
          </div>
          <div class="round-toolbar">
            <t-button variant="outline" @click="handleGoToAudienceVote">查看个人喜爱度</t-button>
            <t-button variant="outline"
              :disabled="!canOpenStageControl || advancingToDanger"
              @click="openStageControl('team-elimination')">
              设置团内淘汰与内投
            </t-button>
            <t-button v-if="customFormat" variant="outline" :disabled="!canOpenStageControl || advancingToDanger"
              @click="openStageControl()">前往舞台控制</t-button>
            <t-button theme="primary"
              :disabled="!showReadyForElimination || seasonStore.currentRoundNumber !== currentRoundNumber"
              :loading="advancingToDanger" @click="handleGoToEliminationPage()">
              {{ customFormat ? '进入正式淘汰' : '进入舞台与淘汰' }}
            </t-button>
          </div>
        </div>
      </section>
    </div>
    <t-dialog v-model:visible="restartDialogOpen" header="重新开始本轮公演" width="520px" :close-btn="!restarting"
      :close-on-esc-keydown="!restarting" :close-on-overlay-click="false">
      <t-alert theme="warning" message="确认后会清除本轮公演结算、揭晓进度及喜爱度发布结果。" />
      <p>{{ customFormat ? '队伍、歌曲、训练记录、赛制和舞台名单会保留。' : '队伍、歌曲、训练记录和团队评级规则会保留。' }}</p>
      <p>重开后可以先修改团秀记分策略，再重新结算。</p>
      <t-radio-group v-model="restartMode" :disabled="restarting" class="restart-modes">
        <t-radio value="settlement">{{ customFormat ? '保留个人评级、发挥值和小游戏成绩，重新投票' : '保留个人评级和发挥值，重新结算' }}</t-radio>
        <t-radio value="ratings">{{ customFormat ? '重新抽取评级和发挥值，重玩小游戏' : '清除个人评级和发挥值，从掷骰重新开始' }}</t-radio>
      </t-radio-group>
      <template #footer>
        <t-button variant="outline" :disabled="restarting" @click="restartDialogOpen = false">取消</t-button>
        <t-button theme="danger" :loading="restarting" :disabled="restartBusy"
          @click="handleRestartPerformance">确认重新开始</t-button>
      </template>
    </t-dialog>
    <t-dialog v-model:visible="orderEditorOpen" header="编辑揭晓顺序" width="560px" :footer="false">
      <ol class="reveal-order-list">
        <li v-for="(id, index) in draftOrder" :key="id">
          <span>{{ index + 1 }}. {{ teamNameById.get(id) }}</span>
          <div class="round-toolbar">
            <t-button size="small" variant="outline" :aria-label="'上移 ' + teamNameById.get(id)"
              :disabled="savingOrder || !index" @click="moveOrder(index, -1)">上移</t-button>
            <t-button size="small" variant="outline" :aria-label="'下移 ' + teamNameById.get(id)"
              :disabled="savingOrder || index === draftOrder.length - 1" @click="moveOrder(index, 1)">下移</t-button>
          </div>
        </li>
      </ol>
      <div class="round-toolbar reveal-order-actions">
        <t-button variant="outline" :disabled="savingOrder"
          @click="draftOrder = originalTeams.map(team => team.teamId)">恢复出场顺序</t-button>
        <t-button theme="primary" :loading="savingOrder" @click="saveRevealOrder">保存揭晓顺序</t-button>
      </div>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, reactive, watch, nextTick } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { MessagePlugin, DialogPlugin } from 'tdesign-vue-next'
import { usePerformanceStore } from '../../stores/performanceStore'
import { useSeasonStore } from '../../stores/seasonStore'
import { useSfRealtimeStore } from '../../stores/sfRealtimeStore'
import type { TeamAudienceMatrixSeat, PerformanceGenerationMode, TeamPerformanceResult } from '../../types/performance'
import { getRoundTeams, getPerformanceRoundStatus, startPerformance, getRatingOverview, adminRollRating, adminRollPendingRatings, revealVoteDigit, savePerformanceRevealOrder, restartPerformance, getRevealedTeams, setTeamMatrixVisibility } from '../../services/api'
import RoundSections from '../../components/common/RoundSections.vue'
import AdminRoundTeamRatingRules from '../../components/admin/AdminRoundTeamRatingRules.vue'
import VoteRevealDigits from '../../components/common/VoteRevealDigits.vue'
import TeamAudienceMatrix from '../../components/common/TeamAudienceMatrix.vue'
import { compareRevealedTeamVotes, teamVotePositions } from '../../utils/voteRevealTiming'
import type { RoundTeam } from '../../types/round'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { useRevealRefresh } from '../../composables/useRevealRefresh'
import ShowOverallBoard from '../../components/common/ShowOverallBoard.vue'
import AudienceVoteView from './AudienceVoteView.vue'
import AdminShowFormat from '../../components/admin/AdminShowFormat.vue'
import AdminVoteTuning from '../../components/admin/AdminVoteTuning.vue'
import AdminRehearsalFilms from '../../components/admin/AdminRehearsalFilms.vue'
import RehearsalStagePhoto from '../../components/common/RehearsalStagePhoto.vue'
import AdminRehearsalScenes from '../../components/admin/AdminRehearsalScenes.vue'
import { getAdminRehearsalPreview } from '../../services/adminRehearsalFilmService'
import type { AdminRehearsalFilm } from '../../services/adminRehearsalFilmService'
import { getAdminShowFormat, runShowFormatAction } from '../../services/showFormatService'
import type { AdminShowFormatState } from '../../types/showFormat'
import { getVoteTuning, type VoteTuningPreview, type VoteTuningUnavailable } from '../../services/voteTuningService'

const router = useRouter()
const route = useRoute()
const performanceStore = usePerformanceStore()
const seasonStore = useSeasonStore()
const realtime = useSfRealtimeStore()

// ==================== 阶段状态 ====================
const workAreas = [
  { key: 'format', label: '分秀结算与揭晓' },
  { key: 'rehearsal-films', label: '赛前小片' },
  { key: 'ratings', label: '个人评级检查' },
  { key: 'rules', label: '团秀记分策略' },
  { key: 'vote-tuning', label: '得票率试算' },
  { key: 'settlement', label: '队伍总览' },
  { key: 'team-votes', label: '团队得票揭晓' },
  { key: 'audience-vote', label: '喜爱度票数' },
  { key: 'elimination', label: '淘汰交接' }
] as const
const activeTab = ref<(typeof workAreas)[number]['key']>(
  route.query.tab === 'format' || route.query.tab === 'rehearsal-films' || route.query.tab === 'rules' ||
  route.query.tab === 'audience-vote' || route.query.tab === 'elimination' ? route.query.tab : 'ratings'
)
watch(() => route.query.tab, tab => {
  if (tab === 'format' || tab === 'rehearsal-films' || tab === 'rules' || tab === 'audience-vote' || tab === 'elimination') {
    activeTab.value = tab
  }
})
const formatState = ref<AdminShowFormatState | null>(null)
const voteTuning = ref<VoteTuningPreview | null>(null)
const voteTuningUnavailable = ref<VoteTuningUnavailable | null>(null)
const voteTuningLoading = ref(true)
const voteTuningMessage = computed(() => {
  if (voteTuning.value) return '个人评级已齐，可以在结算前试算各队得票率。'
  if (voteTuningUnavailable.value) return voteTuningUnavailable.value.message
  if (voteTuningLoading.value) return '正在读取试算开放状态…'
  return '本轮进入公演阶段、所有参演选手完成个人评级掷骰后，试算页签会开放。'
})
const formatError = ref('')
const customFormat = computed(() => Boolean(formatState.value?.shows))
const visibleWorkAreas = computed(() => workAreas.filter(area => {
  if (area.key === 'vote-tuning') return Boolean(voteTuning.value)
  return !customFormat.value || ['format', 'rehearsal-films', 'rules', 'audience-vote', 'elimination'].includes(area.key)
}))

function updateFormatState(state: AdminShowFormatState) {
  formatState.value = state
  activeTab.value = 'format'
  if (!state.result) audienceVoteReleased.value = false
  void refreshVoteTuning()
}

// ==================== 轮次 ====================
const currentRoundNumber = computed(() => {
  const routeRound = Number(route.params.round)
  return routeRound || seasonStore.currentRoundNumber
})

const currentRoundIdComputed = computed(() => {
  return `round-${currentRoundNumber.value}`
})

async function refreshShowStandings() {
  const roundId = currentRoundIdComputed.value
  const previous = formatState.value
  try {
    const state = await getAdminShowFormat(roundId)
    if (roundId === currentRoundIdComputed.value && previous === formatState.value) formatState.value = state
  } catch (error) {
    console.warn('刷新公演总榜失败', error)
  }
}
useRevealRefresh(() => {
  const live = formatState.value?.liveStandings
  return live?.nextRevealInMs == null ? live?.nextRevealAt : Date.now() + live.nextRevealInMs
}, refreshShowStandings)
useSfRefresh(refreshShowStandings, /\/performance\/(?:show-format|start)(?:\/|\?|$)|\/season\/(?:set|next)(?:\/|\?|$)/, 0)

// ==================== 阶段一：选手发挥 ====================
const performanceStarted = ref<boolean | null>(null)
const generationMode = ref<PerformanceGenerationMode>('random')
// 管理员开启公演
const startingPerformance = ref(false)
const canRunPerformance = computed(() => seasonStore.currentRoundNumber === currentRoundNumber.value && seasonStore.currentStage === 'performance')
const canRunPreShow = computed(() => seasonStore.currentRoundNumber === currentRoundNumber.value && seasonStore.currentStage === 'concurrent')

let voteTuningRequest = 0
function updateVoteTuning(preview: VoteTuningPreview) {
  ++voteTuningRequest
  voteTuning.value = preview
  voteTuningUnavailable.value = null
  voteTuningLoading.value = false
}

async function refreshVoteTuning() {
  const request = ++voteTuningRequest
  const roundId = currentRoundIdComputed.value
  voteTuningLoading.value = true
  try {
    const result = await getVoteTuning(roundId)
    if (request !== voteTuningRequest || roundId !== currentRoundIdComputed.value) return
    const wasAvailable = Boolean(voteTuning.value)
    voteTuning.value = result && 'teams' in result ? result : null
    voteTuningUnavailable.value = result && 'reason' in result ? result : null
    if (voteTuning.value && !wasAvailable && route.query.tab === 'vote-tuning') activeTab.value = 'vote-tuning'
  } catch (error) {
    if (request !== voteTuningRequest || roundId !== currentRoundIdComputed.value) return
    voteTuningUnavailable.value = { reason: 'READ_FAILED', message: '读取得票率试算状态失败，请刷新重试。' }
    console.warn('读取得票率试算失败', error)
  } finally {
    if (request === voteTuningRequest) voteTuningLoading.value = false
  }
}

watch(currentRoundIdComputed, () => {
  voteTuning.value = null
  voteTuningUnavailable.value = null
  void refreshVoteTuning()
})
watch(canRunPerformance, refreshVoteTuning)
watch(voteTuning, preview => {
  if (!preview && activeTab.value === 'vote-tuning') activeTab.value = customFormat.value ? 'format' : 'ratings'
})
watch(() => route.query.tab, tab => {
  if (tab === 'vote-tuning' && voteTuning.value) activeTab.value = tab
})
useSfRefresh(refreshVoteTuning, /\/(?:teams|songs|players|season)(?:\/|\?|$)|\/performance\/(?:roll-rating(?:-admin)?|reset-rating|player-status|admin-generate(?:-all)?|player-generate|generation-mode|show-format|vote-tuning|team-rating-rules|rating-mechanisms|calculate|restart)(?:\/|\?|$)/)

async function handleStartPerformance() {
  if (!canRunPerformance.value || performanceStarted.value !== false || startingPerformance.value) return
  startingPerformance.value = true
  try {
    await startPerformance(currentRoundIdComputed.value, generationMode.value)
    performanceStarted.value = true
    void refreshShowStandings()
    MessagePlugin.success('本轮公演已开启')
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '开启公演失败')
  } finally { startingPerformance.value = false }
}

// ==================== 阶段二：公演结算 ====================
const calculating = ref(false)
const activeTeamId = ref('')
const teamTabStrip = ref<HTMLElement | null>(null)
const teamSortOptions = ['schedule', 'pending', 'votes', 'name'] as const
type TeamSort = (typeof teamSortOptions)[number]
const teamSort = ref<TeamSort>('schedule')
const stageOrder = ref(new Map<string, number>())
const customOrder = ref<string[]>([])
const draftOrder = ref<string[]>([])
const orderEditorOpen = ref(false)
const savingOrder = ref(false)
const revealingTeamId = ref('')
const loadingTeamFilms = reactive(new Set<string>())
const stagedTeamFilms = reactive(new Map<string, AdminRehearsalFilm | null>())
const teamDetailSections = [
  { key: 'film', label: '赛前小片' },
  { key: 'ratings', label: '全员评级' }
] as const
type TeamDetailSection = (typeof teamDetailSections)[number]['key']
const teamDetailSection = ref<TeamDetailSection>('ratings')
const digitSaving = ref(false)
const resultsReady = ref(false)
const teamPerformanceResults = computed(() => resultsReady.value ? performanceStore.teamPerformanceResults : [])
const originalTeams = computed(() => [...teamPerformanceResults.value].sort((a, b) =>
  (stageOrder.value.get(a.teamId) ?? Infinity) - (stageOrder.value.get(b.teamId) ?? Infinity) ||
  a.teamName.localeCompare(b.teamName, 'zh-CN', { numeric: true })
))
const teamNameById = computed(() => new Map(originalTeams.value.map(team => [team.teamId, team.teamName])))
const scheduledTeams = computed(() => {
  const positions = new Map(customOrder.value.map((id, index) => [id, index]))
  return [...originalTeams.value].sort((a, b) => (positions.get(a.teamId) ?? Infinity) - (positions.get(b.teamId) ?? Infinity))
})
const orderedTeams = computed(() => {
  const teams = [...scheduledTeams.value]
  if (teamSort.value === 'name') return teams.sort((a, b) => a.teamName.localeCompare(b.teamName, 'zh-CN', { numeric: true }))
  if (teamSort.value === 'pending') return teams.sort((a, b) => Number(votesVisibleOnBoard(a)) - Number(votesVisibleOnBoard(b)))
  if (teamSort.value === 'votes') return teams.sort((a, b) => compareRevealedTeamVotes(a, b, pendingVoteAnimations))
  return teams
})
const activeTeam = computed(() => originalTeams.value.find(team => team.teamId === activeTeamId.value) || originalTeams.value[0])
const activeTeamFilm = computed(() => activeTeam.value ? stagedTeamFilms.get(activeTeam.value.teamId) : null)
watch(() => activeTeam.value?.teamId, () => { teamDetailSection.value = 'ratings' })

function selectTeamDetailSection(section: TeamDetailSection) {
  teamDetailSection.value = section
  if (section === 'film' && activeTeam.value) void showTeamFilm(activeTeam.value)
}

const activeTeamIndex = computed(() => originalTeams.value.findIndex(team => team.teamId === activeTeam.value?.teamId))
const revealedTeamCount = computed(() => teamPerformanceResults.value.filter(team => team.status === 'confirmed').length)

const roundTeams = ref<RoundTeam[]>([])
const teamMembersById = computed(() => new Map(roundTeams.value.map(team => [team.id, team.members || []])))
const pendingVoteAnimations = reactive(new Set<string>())
function areVotesRevealed(team: TeamPerformanceResult) {
  return !!(team.revealHundreds && team.revealTens && team.revealUnits)
}
function votesVisibleOnBoard(team: TeamPerformanceResult) {
  return areVotesRevealed(team) && !teamVotePositions.some(position => pendingVoteAnimations.has(team.teamId + ':' + position.digit))
}
function finishDigitAnimation(teamId: string, digit: string) {
  pendingVoteAnimations.delete(teamId + ':' + digit)
}
const fullVoteCount = computed(() => teamPerformanceResults.value.filter(votesVisibleOnBoard).length)
const showReadyForElimination = computed(() => customFormat.value ? Boolean(formatState.value?.published)
  : audienceVoteReleased.value || (fullVoteCount.value > 0 && fullVoteCount.value === teamPerformanceResults.value.length))
const canOpenStageControl = computed(() => seasonStore.currentRoundNumber === currentRoundNumber.value &&
  (customFormat.value && canRunPerformance.value ? Boolean(formatState.value?.result) : showReadyForElimination.value))
const voteTiles = computed(() => orderedTeams.value.map(team => {
  const players = getTeamPlayers(team)
  return {
    team,
    flags: { hundreds: !!team.revealHundreds, tens: !!team.revealTens, units: !!team.revealUnits },
    names: players.length ? players.map(player => player.playerName || '未知选手') :
      (teamMembersById.value.get(team.teamId) || []).map(member => member.player?.name || '未知选手')
  }
}))
watch(activeTab, tab => {
  if (tab !== 'team-votes') pendingVoteAnimations.clear()
})

const matrixOpen = ref(false)
const matrixSeats = computed(() => teamAudienceMatrices.value[activeTeam.value?.teamId || ''] || [])
watch(() => activeTeam.value?.teamId, () => {
  matrixOpen.value = false
  expandedPlayers.clear()
})

watch(() => activeTeam.value?.teamId, async () => {
  await nextTick()
  const strip = teamTabStrip.value
  const active = strip?.querySelector('[aria-pressed="true"]')
  if (!strip || !active) return
  const frame = strip.getBoundingClientRect()
  const item = active.getBoundingClientRect()
  if (item.left < frame.left) strip.scrollLeft += item.left - frame.left
  if (item.right > frame.right) strip.scrollLeft += item.right - frame.right
})

function selectAdjacent(delta: number) {
  const team = originalTeams.value[activeTeamIndex.value + delta]
  if (team) activeTeamId.value = team.teamId
}

function setTeamSort(value: string) {
  const sort = teamSortOptions.find(option => option === value)
  if (!sort) return
  teamSort.value = sort
}

function openOrderEditor() {
  draftOrder.value = scheduledTeams.value.map(team => team.teamId)
  orderEditorOpen.value = true
}

function moveOrder(index: number, delta: number) {
  const target = index + delta
  if (target < 0 || target >= draftOrder.value.length) return
  const [id] = draftOrder.value.splice(index, 1)
  draftOrder.value.splice(target, 0, id)
}

async function saveRevealOrder() {
  if (savingOrder.value || !draftOrder.value.length) return
  const roundId = currentRoundIdComputed.value
  savingOrder.value = true
  try {
    const saved = await savePerformanceRevealOrder(roundId, [...draftOrder.value])
    if (roundId !== currentRoundIdComputed.value) return
    customOrder.value = saved.teamIds
    teamSort.value = 'schedule'
    orderEditorOpen.value = false
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '保存揭晓顺序失败')
  } finally {
    savingOrder.value = false
  }
}

function toggleMatrix(teamId: string) {
  matrixOpen.value = !matrixOpen.value
  if (matrixOpen.value) void loadTeamAudienceMatrix(teamId)
}

async function handleRevealDigit(team: TeamPerformanceResult, digit: 'hundreds' | 'tens' | 'units') {
  if (digitSaving.value) return
  digitSaving.value = true
  try {
    await revealVoteDigit(currentRoundIdComputed.value, team.teamId, digit, true)
    const key = digit === 'hundreds' ? 'revealHundreds' : digit === 'tens' ? 'revealTens' : 'revealUnits'
    if (activeTab.value === 'team-votes') pendingVoteAnimations.add(team.teamId + ':' + digit)
    team[key] = true
    if (areVotesRevealed(team)) void refreshTeamMatrixVisibility()
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '揭晓失败')
  } finally {
    digitSaving.value = false
  }
}

// 展开的选手公式详情（使用 Set 避免依赖动态属性）
const expandedPlayers = reactive(new Set<string>())
function togglePlayerExpanded(playerId: string) {
  if (expandedPlayers.has(playerId)) expandedPlayers.delete(playerId)
  else expandedPlayers.add(playerId)
}
// 获取队伍的成员列表（兼容 playerPerformances 和 memberPerformances 两种字段名）
function getTeamPlayers(team: any): any[] {
  return team?.playerPerformances?.length ? team.playerPerformances : team?.memberPerformances || team?.players || []
}

// 最终排名：按 rank（公演名次）升序展示
const sortedTeamResults = computed(() =>
  [...performanceStore.teamPerformanceResults].sort((a: any, b: any) => (a.rank || 999) - (b.rank || 999))
)
const hasCalculated = computed(() => teamPerformanceResults.value.length > 0)

// ===== 结算参数：队伍得票率除数 + 参考统计 =====

const rulesReady = ref(false)
const rulesDirty = ref(false)
const ruleSizes = computed(() => roundTeams.value.flatMap(team => [team.members?.length ?? 0, team.maxMembers ?? 0]))

function updateRulesStatus(ready: boolean, dirty: boolean) {
  rulesReady.value = ready
  rulesDirty.value = dirty
}

// ===== 3.3 个人掷骰情况（管理员代理投掷） =====
const ratingList = ref<any[]>([])
const ratingsLoading = ref(false)
const ratingsReady = ref(false)
const rollingAll = ref(false)
const ratingSavingId = ref('')
const onlyPendingRatings = ref(false)
const requiredRatings = computed(() => ratingList.value.filter(item => item.required))
const pendingRequiredRatings = computed(() => requiredRatings.value.filter(item => !item.rating))
const ratedRequiredCount = computed(() => requiredRatings.value.length - pendingRequiredRatings.value.length)
const eligiblePendingCount = computed(() => pendingRequiredRatings.value.filter(item => item.hasSong && item.hasTeam).length)
const visibleRatings = computed(() => onlyPendingRatings.value ? pendingRequiredRatings.value : ratingList.value)
const canCalculate = computed(() => canRunPerformance.value && performanceStarted.value && ratingsReady.value && rulesReady.value &&
  requiredRatings.value.length > 0 && pendingRequiredRatings.value.length === 0 && !rulesDirty.value && !rollingAll.value && !ratingSavingId.value)

async function loadRatings() {
  if (ratingsLoading.value) return
  ratingsLoading.value = true
  try {
    const result = await getRatingOverview(currentRoundIdComputed.value)
    ratingList.value = result.list || []
    ratingsReady.value = true
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '加载本轮评级失败')
  } finally {
    ratingsLoading.value = false
  }
}

useSfRefresh(() => {
  if (!hasCalculated.value && !rollingAll.value && !ratingSavingId.value) return loadRatings()
}, /\/performance\/(?:roll-rating(?:-admin)?|reset-rating)(?:\/|\?|$)/)

async function proxyRoll(player: any) {
  if (ratingSavingId.value || rollingAll.value || hasCalculated.value) return
  if (player.rating && !window.confirm('这会更换 ' + player.playerName + ' 已保存的个人评级。确定重掷？')) return
  ratingSavingId.value = player.playerId
  try {
    await adminRollRating(player.playerId, currentRoundIdComputed.value, !player.rating)
    await loadRatings()
    MessagePlugin.success(player.playerName + ' 的个人评级已保存')
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '代理掷骰失败')
  } finally {
    ratingSavingId.value = ''
  }
}

async function rollAllPending() {
  if (rollingAll.value || ratingsLoading.value || ratingSavingId.value || hasCalculated.value || !eligiblePendingCount.value) return
  rollingAll.value = true
  try {
    const { generatedCount } = await adminRollPendingRatings(currentRoundIdComputed.value)
    MessagePlugin.success(generatedCount ? `已为 ${generatedCount} 位选手生成公演骰子` : '本轮暂无可补投的选手')
    void refreshVoteTuning()
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '批量生成公演骰子失败')
  } finally {
    await loadRatings()
    rollingAll.value = false
  }
}

// ===== 个人掷骰表分页 =====
const ratingPage = ref(1)
const ratingPageSize = ref(20)
const ratingTotalPages = computed(() => Math.max(1, Math.ceil(visibleRatings.value.length / ratingPageSize.value)))
const pagedRatingList = computed(() => {
  const start = (ratingPage.value - 1) * ratingPageSize.value
  return visibleRatings.value.slice(start, start + ratingPageSize.value)
})
watch(onlyPendingRatings, () => { ratingPage.value = 1 })
watch(ratingTotalPages, pages => { ratingPage.value = Math.min(ratingPage.value, pages) })

function ratingWeightsText(r: any): string {
  const f = r?.faces
  if (!f || !f.faces) return '-'
  const total = f.faces.total || 1
  const pct = (n: number) => Math.round((n / total) * 100)
  const parts = [`A ${pct(f.faces.a)}%`, `B ${pct(f.faces.b)}%`, `C ${pct(f.faces.c)}%`]
  if ((f.faces.d || 0) > 0) parts.push(`D ${pct(f.faces.d)}%`)
  let text = parts.join(' / ')
  if (f.deficit > 0) text += `（差值 ${f.deficit}）`
  return text
}

// 各队的大众评审投票矩阵 { [teamId]: TeamAudienceMatrixSeat[] }
const teamAudienceMatrices = ref<Record<string, TeamAudienceMatrixSeat[]>>({})
const loadingTeamMatrix = ref<Record<string, boolean>>({})
const matrixTeamIds = ref<Set<string>>()
const savingMatrixTeamId = ref('')
let matrixVisibilityRequest = 0

async function refreshTeamMatrixVisibility() {
  const roundId = currentRoundIdComputed.value
  const request = ++matrixVisibilityRequest
  try {
    const state = await getRevealedTeams(roundId)
    if (request === matrixVisibilityRequest && roundId === currentRoundIdComputed.value) {
      matrixTeamIds.value = new Set(state.matrixTeams.map(team => team.teamId))
    }
  } catch (error) {
    console.warn('读取评审矩阵可见性失败', error)
  }
}

useSfRefresh(() => {
  if (!customFormat.value && hasCalculated.value) return refreshTeamMatrixVisibility()
}, /\/(?:performance\/(?:reveal-team|reveal-vote-digit|revealed-teams\/save|team-matrix-visibility)|audience-vote\/release)(?:\?|$)/)

async function changeTeamMatrixVisibility(teamId: string) {
  if (savingMatrixTeamId.value || !matrixTeamIds.value) return
  const roundId = currentRoundIdComputed.value
  const visible = !matrixTeamIds.value.has(teamId)
  savingMatrixTeamId.value = teamId
  try {
    await setTeamMatrixVisibility(roundId, teamId, visible)
    await refreshTeamMatrixVisibility()
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '保存矩阵可见性失败')
  } finally {
    savingMatrixTeamId.value = ''
  }
}

async function handleCalculate() {
  if (!canCalculate.value || calculating.value) return
  const dialog = DialogPlugin.confirm({
    header: '确认结算',
    body: '确定要开始公演结算吗？结算后将生成最终票数结果。',
    onConfirm: async () => {
      dialog.destroy()
      calculating.value = true
      try {
        const { calculatePerformance } = await import('../../services/api')
        const result = await calculatePerformance({
          roundId: currentRoundIdComputed.value,
          round: currentRoundNumber.value
        })
        performanceStore.teamPerformanceResults = (result.teamResults || []) as any
        performanceStore.playerPerformanceResults = (result.playerResults || []) as any
        void refreshVoteTuning()
        await refreshTeamMatrixVisibility()
        activeTab.value = 'settlement'
        MessagePlugin.success('公演结算完成')
      } catch (e: any) {
        if (e.code === 'MISSING_PLAYER_RATINGS') { activeTab.value = 'ratings'; await loadRatings() }
        MessagePlugin.error('公演结算失败：' + (e.message || '后端接口异常'))
      } finally {
        calculating.value = false
      }
    }
  })
}

async function loadTeamAudienceMatrix(teamId: string) {
  if (!currentRoundIdComputed.value || !teamId) return
  if (loadingTeamMatrix.value[teamId] || teamAudienceMatrices.value[teamId]) return

  loadingTeamMatrix.value[teamId] = true
  try {
    const { getTeamAudienceMatrix } = await import('../../services/api')
    const res = await getTeamAudienceMatrix(currentRoundIdComputed.value, teamId)
    if (res.success) {
      teamAudienceMatrices.value[teamId] = res.seats || []
      const cachedIds = Object.keys(teamAudienceMatrices.value)
      if (cachedIds.length > 2) delete teamAudienceMatrices.value[cachedIds[0]]
    }
  } catch (e: any) {
    console.error('[Performance] 加载团队投票矩阵失败:', e.message)
  } finally {
    loadingTeamMatrix.value[teamId] = false
  }
}

async function showTeamFilm(team: TeamPerformanceResult) {
  const roundId = currentRoundIdComputed.value
  const teamId = team.teamId
  if (loadingTeamFilms.has(teamId) || stagedTeamFilms.has(teamId)) return
  loadingTeamFilms.add(teamId)
  try {
    const preview = await getAdminRehearsalPreview(roundId)
    if (roundId === currentRoundIdComputed.value) {
      stagedTeamFilms.set(teamId, preview.films.find(film => film.teamId === teamId) ?? null)
    }
  } catch (error) {
    if (team.status !== 'confirmed') MessagePlugin.error(error instanceof Error ? error.message : '小片读取失败，请重试')
  } finally { loadingTeamFilms.delete(teamId) }
}

async function handleRevealTeam(team: TeamPerformanceResult) {
  const roundId = currentRoundIdComputed.value
  if (revealingTeamId.value || !stagedTeamFilms.has(team.teamId)) return
  revealingTeamId.value = team.teamId
  try {
    const { revealTeam } = await import('../../services/api')
    await revealTeam(roundId, team.teamId)
    if (roundId !== currentRoundIdComputed.value) return
    if (activeTeam.value?.teamId === team.teamId) {
      activeTeamId.value = team.teamId
      teamDetailSection.value = 'ratings'
    }
    team.status = 'confirmed'
    void refreshTeamMatrixVisibility()
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '揭晓队伍失败')
  } finally { revealingTeamId.value = "" }
}

function calcRawScore(p: any): number {
  return Math.round((p.attributeScore ?? 0) * (p.difficultyFactor ?? 0.8) + (p.performanceBonus ?? p.performanceValue ?? 0))
}

function getRatingTheme(rating: string): string {
  const map: Record<string, string> = { S: 'success', A: 'primary', B: 'warning', C: 'default', D: 'danger' }
  return map[rating] || 'default'
}

const ratingOperators: Record<string, string> = { '>=': '≥', '<=': '≤' }
const ratingMetrics: Record<string, string> = {
  teamScore: '团队平均得分',
  avgCharm: '队伍平均魅力',
  avgPerformance: '平均发挥成绩',
  avgVocal: '队伍平均声乐',
  avgDance: '队伍平均舞蹈'
}

function ratingConditionLabel(metric: string, ratings: string[]): string {
  if (metric === 'countRating') return ratings.length ? `${ratings.join(' / ')} 人数` : '所选评级人数'
  return ratingMetrics[metric] || metric
}

function teamRuleProcess(team: TeamPerformanceResult): string {
  const rule = team.teamRatingRule
  if (!rule) {
    return team.teamRatingRuleIndex
      ? `历史结算 · 第 ${team.teamRatingRuleIndex} 条规则 · ${team.teamRating}（规则范围未记录）`
      : `团队评级 · ${team.teamRating}`
  }
  const scope = rule.scope === 'default' ? '本轮通用规则' : `${rule.scope} 人队专用规则`
  if (!team.teamRatingRuleIndex) return `${scope} · 无匹配规则 · 默认 ${team.teamRating}`
  const match = !rule.conditions?.length ? '兜底' : rule.combine === 'any' ? '满足任一条件' : '满足全部条件'
  return `${scope} · 命中第 ${team.teamRatingRuleIndex} 条（${match}）· ${team.teamRating}`
}

function round2(v: any): number {
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0
}
function ratingAttrLabel(a?: string): string {
  const m: Record<string, string> = { vocal: '🎤 声乐', dance: '💃 舞蹈', charm: '✨ 魅力' }
  return m[a || 'vocal'] || a || '—'
}
function yesRatePct(team: any): number {
  const r = Number(team?.audienceYesRate)
  return Number.isFinite(r) ? Math.round(r * 1000) / 10 : 0
}

function handleGoToAudienceVote() {
  activeTab.value = 'audience-vote'
}

const audienceVoteReleased = ref(false)

function handleAudienceVoteReleased() {
  audienceVoteReleased.value = true
  if (!customFormat.value) void refreshTeamMatrixVisibility()
}

const advancingToDanger = ref(false)
const settlingPopularity = ref(false)
const restartDialogOpen = ref(false)
const restartMode = ref('settlement')
const restarting = ref(false)
const canRestartPerformance = computed(() => canRunPerformance.value && (customFormat.value
  ? Boolean(formatState.value?.result || formatState.value?.stageResults.length) : hasCalculated.value))
const restartBusy = computed(() => calculating.value || !!revealingTeamId.value || loadingTeamFilms.size > 0 || digitSaving.value ||
  savingOrder.value || !!savingMatrixTeamId.value || advancingToDanger.value || settlingPopularity.value || performanceStore.audienceVoteLoading)

function openRestartDialog() {
  restartMode.value = 'settlement'
  restartDialogOpen.value = true
}

async function handleRestartPerformance() {
  if (!canRestartPerformance.value || restartBusy.value || restarting.value) return
  const resetPlayerResults = restartMode.value === 'ratings'
  const isMultiShow = customFormat.value
  const restartTick = realtime.performanceRestartTick
  const roundId = currentRoundIdComputed.value
  const performancePath = route.path
  restarting.value = true
  try {
    await restartPerformance(roundId, resetPlayerResults, isMultiShow ? formatState.value?.revision : undefined)
    restartDialogOpen.value = false
    if (roundId === currentRoundIdComputed.value) {
      if (restartTick === realtime.performanceRestartTick) realtime.refreshRestartedPerformance()
      if (route.path === performancePath) {
        activeTab.value = 'rules'
        await router.replace({ query: { ...route.query, tab: 'rules' } })
      }
    }
    MessagePlugin.success(resetPlayerResults
      ? '本轮已重开，可以修改团秀记分策略并重新抽取个人结果'
      : '本轮已重开，可以修改团秀记分策略后重新结算')
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '重新进行公演失败')
  } finally {
    restarting.value = false
  }
}

async function handleSettlePopularity() {
  const state = formatState.value
  const roundId = currentRoundIdComputed.value
  if (!state?.shows || state.result || !canRunPerformance.value || settlingPopularity.value || restarting.value) return
  settlingPopularity.value = true
  try {
    const settled = await runShowFormatAction(roundId, state.revision, 'settle')
    if (roundId === currentRoundIdComputed.value) {
      formatState.value = settled
      MessagePlugin.success('个人喜爱度已生成，仅管理员可见')
    }
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '生成个人喜爱度失败')
  } finally { settlingPopularity.value = false }
}

function openStageControl(tab?: 'team-elimination') {
  if (!canOpenStageControl.value || advancingToDanger.value) return
  if (!customFormat.value || !canRunPerformance.value) return handleGoToEliminationPage(tab)
  return router.push({
    name: 'AdminRoundElimination', params: { round: currentRoundNumber.value }, query: tab ? { tab } : undefined
  })
}

async function handleGoToEliminationPage(tab?: 'team-elimination') {
  if (advancingToDanger.value || !showReadyForElimination.value) return
  if (!canRunPerformance.value && seasonStore.currentStage !== 'danger_confirm' && seasonStore.currentStage !== 'elimination') return
  if (seasonStore.currentRoundNumber !== currentRoundNumber.value) return
  advancingToDanger.value = true
  try {
    if (seasonStore.currentStage !== 'elimination') await seasonStore.setStage(currentRoundNumber.value, 'elimination')
    await router.push({
      name: 'AdminRoundElimination', params: { round: currentRoundNumber.value }, query: tab ? { tab } : undefined
    })
  } catch (error) {
    MessagePlugin.error(error instanceof Error ? error.message : '进入舞台与淘汰失败')
  } finally { advancingToDanger.value = false }
}

// ==================== 初始化 ====================
onMounted(async () => {
  const roundId = currentRoundIdComputed.value
  if (!seasonStore.season) {
    await seasonStore.fetchSeason()
  }
  const [status, teams, format] = await Promise.all([
    getPerformanceRoundStatus(roundId).catch(() => null),
    getRoundTeams(roundId).catch(() => []),
    getAdminShowFormat(roundId).catch(error => {
      formatError.value = error instanceof Error ? error.message : '读取本轮赛制失败'
      return null
    }),
    loadRatings(),
    performanceStore.fetchAdminPerformanceResults(roundId)
  ])
  roundTeams.value = teams
  stageOrder.value = new Map(teams.map((team, index) => [team.id, team.index ?? index + 1]))
  if (status) {
    performanceStarted.value = status.started
    generationMode.value = status.generationMode
  }

  const loadedResults = performanceStore.teamPerformanceResults
  if (loadedResults.length > 0) {
    try {
      const state = await getRevealedTeams(roundId)
      customOrder.value = state?.revealOrder || []
      matrixTeamIds.value = new Set(state.matrixTeams.map(team => team.teamId))
      const revealed = new Set(state?.revealedTeamIds || [])
      for (const team of loadedResults) {
        if (revealed.has(team.teamId)) team.status = 'confirmed'
      }
    } catch (error) { console.warn('读取队伍揭晓状态失败', error) }
  }

  if (roundId !== currentRoundIdComputed.value) return
  formatState.value = format
  resultsReady.value = true
  if (format?.shows && activeTab.value === 'ratings') activeTab.value = 'format'
  else if (loadedResults.length > 0 && activeTab.value === 'ratings') activeTab.value = 'settlement'
  void refreshVoteTuning()
  const { getAudienceFinalRanking } = await import('../../services/api')
  const published = await getAudienceFinalRanking(roundId).catch(() => null)
  audienceVoteReleased.value = !!published?.released
})
</script>

<style lang="scss" scoped>
.vote-tuning-entry {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding-block: 12px;
}

.vote-tuning-entry p {
  margin: 4px 0 0;
  font-size: .9rem;
}

.restart-modes {
  display: grid;
  gap: 12px;
}

.admin-performance {
  padding: 16px;
  background: var(--bg-primary);
  min-height: 100vh;
  max-width: 1400px;
  margin: 0 auto;
}

.page-header {
  margin-bottom: 20px;

  h1 {
    font-size: 24px;
    font-weight: 600;
    color: var(--text-primary);
    margin: 0 0 12px 0;
  }

  .page-tabs {
    margin-bottom: 8px;
  }
}

.step-section {
  margin-top: 16px;
}

.overview-section {
  background: var(--card-bg);
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 16px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
}

.overview-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
  margin-bottom: 12px;

  @media(min-width:768px) {
    grid-template-columns: repeat(4, 1fr);
  }
}

.overview-item {
  display: flex;
  flex-direction: column;
  gap: 4px;

  .label {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .value {
    font-size: 18px;
    font-weight: 600;
    color: var(--text-primary);
  }
}

.status-section {
  display: flex;
  align-items: center;
  gap: 12px;

  .generated-count {
    font-size: 14px;
    color: var(--text-secondary);
  }
}

.generation-mode-section {
  margin-bottom: 16px;
  padding: 16px;
  background: var(--card-bg);
  border-radius: 12px;
  border: 1px solid var(--border-color);

  .mode-label {
    font-size: 14px;
    font-weight: 600;
    color: var(--text-primary);
    margin-bottom: 10px;
  }

  .mode-hint {
    margin-top: 10px;
    font-size: 12px;
    color: var(--text-tertiary);
  }
}

.action-section {
  margin-bottom: 16px;
}

// 结算参数配置卡片
.settle-config-card {
  background: var(--card-bg);
  border: 1px solid rgba(102, 126, 234, 0.3);
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 16px;

  .config-title {
    font-size: 16px;
    font-weight: 700;
    margin-bottom: 12px;
  }

  .config-stats {
    display: flex;
    gap: 32px;
    margin-bottom: 14px;
    flex-wrap: wrap;

    .config-stat-item {
      display: flex;
      flex-direction: column;
      align-items: center;

      .stat-value {
        font-size: 26px;
        font-weight: 800;
        color: #3860df;
      }

      .stat-label {
        font-size: 12px;
        color: var(--text-tertiary);
        margin-top: 2px;
      }
    }
  }

  .config-row {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;

    .config-row-label {
      font-size: 14px;
      font-weight: 500;
    }
  }

  .config-hint {
    font-size: 12px;
    color: var(--text-tertiary);
    margin: 10px 0 0;
  }
}

.player-table-card {
  border-radius: 12px;
  margin-bottom: 16px;
}

.table-toolbar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 8px;
}

.player-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;

  th,
  td {
    padding: 10px 8px;
    text-align: left;
    border-bottom: 1px solid var(--border-color);
  }

  th {
    background: var(--table-header-bg);
    font-weight: 600;
    color: var(--text-primary);
  }

  .player-name {
    font-weight: 600;
  }

  .team-name {
    color: var(--text-secondary);
  }

  .performance-value {
    .value {
      font-weight: 700;
      font-size: 15px;

      &.positive {
        color: #00a870;
      }

      &.negative {
        color: #e34d59;
      }

      &.pending {
        color: var(--text-tertiary);
        font-weight: 400;
      }
    }
  }

  .done-text {
    color: #00a870;
    font-weight: 700;
  }
}

.teams-section,
.detail-section,
.ranking-section {
  background: var(--card-bg);
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 16px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);

  h2 {
    font-size: 16px;
    font-weight: 600;
    margin: 0 0 12px 0;
  }
}

.teams-table {
  .table-header {
    display: grid;
    grid-template-columns: 2fr 2fr 1fr 1fr 1fr;
    gap: 8px;
    padding: 12px;
    background: #f7f8fa;
    border-radius: 8px;
    margin-bottom: 8px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .table-row {
    display: grid;
    grid-template-columns: 2fr 2fr 1fr 1fr 1fr;
    gap: 8px;
    padding: 12px;
    border-radius: 8px;
    transition: background .2s;

    &:hover {
      background: #f7f8fa;
    }

    .team-name {
      font-weight: 500;
      color: var(--text-primary);
    }

    .song-name {
      color: var(--text-secondary);
    }

    .member-count {
      color: var(--text-secondary);
    }
  }
}

.detail-section {
  margin-bottom: 20px;

  h2 {
    display: flex;
    align-items: center;
    justify-content: space-between;

    .close-detail {
      font-size: 14px;
      color: var(--text-tertiary);
      cursor: pointer;
      padding: 2px 8px;
      border-radius: 4px;

      &:hover {
        color: #e34d59;
        background: rgba(227, 77, 89, 0.08);
      }
    }
  }

  .team-detail {
    .detail-item {
      margin-bottom: 16px;

      .detail-label {
        font-size: 14px;
        font-weight: 500;
        color: var(--text-secondary);
        display: block;
        margin-bottom: 8px;
      }

      .detail-value {
        font-size: 14px;
        color: var(--text-primary);
      }

      &.final {
        .final-score {
          font-size: 28px;
          font-weight: 700;
          color: #0052d9;
        }
      }
    }

    .member-ratings {
      display: flex;
      flex-direction: column;
      gap: 8px;

      .member-rating-item {
        padding: 10px 12px;
        background: #f7f8fa;
        border-radius: 8px;
        cursor: pointer;
        transition: background 0.2s;

        &:hover {
          background: #e8eaf0;
        }

        .member-rating-header {
          display: flex;
          align-items: center;
          gap: 12px;
        }

        .member-name {
          flex: 1;
          font-weight: 500;
        }

        .member-score {
          font-weight: 700;
          color: #0052d9;
          min-width: 50px;
          text-align: right;
        }

        .rating-tag {
          min-width: 100px;
          text-align: center;
        }

        .expand-icon {
          color: var(--text-tertiary);
          font-size: 10px;
          min-width: 16px;
          text-align: center;
        }

        .member-formula-detail {
          margin-top: 8px;
          padding: 8px 12px;
          background: rgba(0, 0, 0, 0.03);
          border-radius: 6px;
          font-size: 12px;
          color: var(--text-secondary);
          line-height: 1.8;
          font-family: 'Consolas', 'Courier New', monospace;

          div {
            margin-bottom: 4px;
          }

          div:last-child {
            margin-bottom: 0;
          }

          strong {
            color: var(--text-primary);
          }

          .result-line {
            margin-top: 6px;
            padding-top: 6px;
            border-top: 1px solid rgba(0, 0, 0, 0.06);

            strong {
              color: #0052d9;
              font-size: 13px;
            }
          }
        }
      }
    }

    .detail-hint {
      font-size: 12px;
      color: var(--text-tertiary);
      font-weight: 400;
    }

    .team-rating-block {
      .team-rating-display {
        display: flex;
        align-items: center;
        gap: 16px;

        .team-rating-tag {
          font-size: 18px !important;
          padding: 6px 20px !important;
        }

        .team-score {
          font-size: 20px;
          font-weight: 700;
          color: #0052d9;
        }
      }
    }


  }
}

.ranking-list {
  display: flex;
  flex-direction: column;
  gap: 8px;

  .ranking-item {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px;
    background: #f7f8fa;
    border-radius: 8px;

    .rank {
      width: 28px;
      height: 28px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #0052d9;
      color: #fff;
      border-radius: 50%;
      font-weight: 600;
      font-size: 14px;
    }

    .team-name {
      flex: 1;
      font-size: 14px;
      font-weight: 500;
      color: var(--text-primary);
    }

    .score {
      font-size: 15px;
      font-weight: 700;
      color: #0052d9;
    }
  }
}

.rating-table {
  border: 1px solid var(--border-color, #eee);
  border-radius: 8px;
  overflow: hidden;
  font-size: 13px;
}

.rating-table .rt-header,
.rating-table .rt-row {
  display: grid;
  grid-template-columns: 1fr 0.9fr 1.1fr 0.5fr 0.6fr 1.6fr 0.9fr 0.5fr 0.5fr 1fr;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
}

.rating-table .rt-header {
  background: var(--table-header-bg, #f7f8fa);
  font-weight: 600;
}

.rating-table .rt-row {
  border-top: 1px solid var(--border-color, #f0f0f0);
}

.rating-table .rt-name {
  font-weight: 600;
}

.rating-table .rt-weights {
  font-size: 12px;
  color: var(--ink-muted);
}

.rating-table .done-text {
  color: #00a870;
}

.rating-table .pending-text {
  color: #e6a23c;
}

.rating-table .rt-empty {
  padding: 12px;
  text-align: center;
  color: #999;
}

.rt-pager {
  display: flex;
  justify-content: center;
  margin-top: 10px;
}

.reveal-inline-card {
  margin-top: 16px;
  animation: revealIn 0.3s ease;
}

.reveal-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.reveal-card-head h2 {
  font-size: 16px;
  margin: 0;
}

.calc-process {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 6px;
}

.calc-process .calc-line {
  font-size: 13px;
  color: var(--text-secondary);
  padding: 4px 8px;
  background: var(--hover-bg);
  border-radius: 6px;
}

.calc-process .calc-line.team {
  font-weight: 700;
  color: var(--text-primary);
}

.roll-text {
  font-size: 12px;
  color: var(--text-tertiary);
}

.calc-process .member-calc {
  display: flex;
  flex-direction: column;
  gap: 3px;
  cursor: pointer;
}

.calc-process .mc-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.calc-process .mc-detail {
  font-size: 12px;
  color: var(--text-tertiary);
}

.vote-reveal-row {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  margin-top: 6px;
}

.vote-reveal-row .reveal-btns {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.row-vote-reveal {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.row-vote-reveal .row-reveal-btns {
  display: flex;
  gap: 4px;
}

.vote-reveal-section {
  margin: 16px 0;
}

.vote-teams-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 14px;
}

.vote-team-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 18px 14px;
  border-radius: 16px;
  background:
    radial-gradient(circle at 50% 0%, rgba(255, 215, 0, 0.1), rgba(0, 0, 0, 0) 70%),
    linear-gradient(160deg, rgba(255, 215, 0, 0.05), rgba(0, 0, 0, 0.03)),
    var(--card-bg, #fff);
  border: 1px solid rgba(255, 215, 0, 0.28);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.1);
  transition: transform 0.2s, box-shadow 0.2s;
}

.vote-team-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.16);
}

.vote-team-card .vt-name {
  font-size: 15px;
  font-weight: 800;
  letter-spacing: 0.5px;
}

.vote-team-card .vt-btns {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: center;
}

@keyframes revealIn {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.rank-segments {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rank-seg {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  padding: 8px 10px;
  border: 1px solid var(--border-color, #eee);
  border-radius: 8px;
}

.rank-seg .seg-title {
  min-width: 130px;
  font-weight: 600;
  font-size: 13px;
}

.rank-seg .seg-bonus {
  font-weight: 400;
  color: #0052d9;
  font-size: 12px;
}

.rank-seg .seg-members {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.rank-seg .seg-tag {
  padding: 2px 8px;
  background: var(--hover-bg, #f2f3f5);
  border-radius: 10px;
  font-size: 12px;
}

.rank-seg .seg-empty {
  color: #999;
  font-size: 12px;
}

.reveal-desk {
  display: grid;
  gap: 12px;
}

.reveal-desk .round-panel-head {
  margin-bottom: 0;
}

.reveal-controls label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: .86rem;
}

.reveal-controls select,
.reveal-navigation select {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  padding: 7px 8px;
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 6px;
}

.team-result-tabs {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding: 4px 1px 8px;
}

.team-result-tabs button {
  flex: none;
  display: grid;
  gap: 2px;
  max-width: 160px;
  padding: 8px 11px;
  text-align: left;
  color: var(--ink);
  background: var(--surface-muted);
  border: 1px solid var(--line);
  border-radius: 7px;
  cursor: pointer;
}

.team-result-tabs button span,
.reveal-navigation select {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.team-result-tabs button small {
  color: var(--ink-muted);
}

.team-result-tabs button[aria-pressed="true"] {
  color: var(--accent);
  border-color: var(--accent);
  background: var(--accent-soft);
  font-weight: 700;
}

.reveal-navigation {
  display: grid;
  grid-template-columns: auto minmax(0, 380px) auto;
  justify-content: start;
  align-items: center;
  gap: 8px;
}

.reveal-awaiting {
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 10px;
  min-height: 200px;
  background: var(--surface-muted);
  border-radius: 10px;
  text-align: center;
  padding: 16px;
}

.reveal-awaiting h3,
.reveal-awaiting p,
.reveal-card-head h3,
.reveal-card-head p,
.team-digit-controls h3,
.team-digit-controls p {
  margin: 0;
  overflow-wrap: anywhere;
}

.reveal-awaiting :deep(button) {
  min-width: min(100%, 230px);
}

.reveal-film {
  padding: clamp(14px, 3vw, 26px);
  border: 1px solid var(--line);
  border-radius: 10px;
}
.reveal-film-actions { margin-top: 16px; }

.reveal-desk .reveal-inline-card {
  margin: 0;
  min-width: 0;
}

.reveal-desk .reveal-card-head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}

.reveal-score {
  display: grid;
  text-align: right;
  white-space: nowrap;
}

.reveal-score strong {
  font-size: 1.8rem;
  font-variant-numeric: tabular-nums;
}

.team-digit-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 11px 0;
  border-bottom: 1px solid var(--line);
}

.reveal-order-list {
  max-height: 52vh;
  overflow-y: auto;
  margin: 0;
  padding: 0;
  list-style: none;
}

.reveal-order-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
  overflow-wrap: anywhere;
}

.reveal-order-actions {
  margin-top: 12px;
  justify-content: flex-end;
}

@media (max-width: 500px) {
  .reveal-controls label {
    width: 100%;
  }

  .team-result-tabs button {
    max-width: 126px;
  }
}


.performance-checkpoint {
  margin-bottom: 14px;
}

.performance-checkpoint .round-panel-head {
  margin-bottom: 0;
}

.performance-checkpoint>p {
  margin: 8px 0 0;
}

.rating-workspace .rating-table {
  min-width: 760px;
}

.sort-hint {
  margin: 4px 0 0;
  font-size: .78rem;
  color: var(--ink-muted);
}

.team-vote-table-wrap {
  overflow-x: auto;
  padding-bottom: 4px;
}

.team-vote-table {
  width: 100%;
  min-width: 920px;
  border-collapse: separate;
  border-spacing: 0 8px;
}

.team-vote-table th {
  padding: 4px 14px;
  text-align: left;
  font-size: .76rem;
  font-weight: 700;
  letter-spacing: .12em;
  color: var(--ink-muted);
}

.team-vote-table th.rank-col,
.team-vote-table th.votes-col {
  text-align: center;
}

.team-vote-table tbody td {
  padding: 10px 14px;
  vertical-align: middle;
  background: var(--surface-muted);
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  transition: background .2s ease;
}

.team-vote-table tbody td:first-child {
  border-left: 1px solid var(--line);
  border-radius: 10px 0 0 10px;
}

.team-vote-table tbody td:last-child {
  border-right: 1px solid var(--line);
  border-radius: 0 10px 10px 0;
}

.team-vote-table tbody tr:hover td {
  background: var(--surface);
}

.team-vote-table tbody tr.is-complete td {
  background: linear-gradient(90deg, rgba(43, 182, 115, .08), transparent 55%), var(--surface-muted);
}

.team-vote-table tbody tr.is-complete td:first-child {
  box-shadow: inset 3px 0 0 rgba(43, 182, 115, .6);
}

/* 数字落定后，行通过 FLIP 动画上升 / 下降 */
.rank-move-move {
  transition: transform 2.58s cubic-bezier(.22, 1, .36, 1);
  will-change: transform;
}

.rank-cell {
  width: 92px;
  text-align: center;
}

.rank-number {
  position: relative;
  isolation: isolate;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 54px;
  height: 54px;
  padding: 0 6px;
  border-radius: 11px;
  background: radial-gradient(circle at 50% 0%, #2b3556, #0b1020 72%);
  border: 1px solid rgba(255, 185, 60, .45);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .16), inset 0 -6px 12px rgba(0, 0, 0, .45), 0 4px 14px rgba(0, 0, 0, .22);
  font-size: 2rem;
  font-weight: 900;
  font-style: italic;
  line-height: 1;
  letter-spacing: -.05em;
  font-variant-numeric: tabular-nums;
  color: #ffd24d;
  text-shadow: 0 0 10px rgba(255, 180, 0, .65), 0 2px 0 rgba(0, 0, 0, .5);
  animation: rankTension 1.6s ease-in-out infinite;
}

.rank-number::before {
  content: '';
  position: absolute;
  inset: -9px -12px;
  z-index: -1;
  border-radius: 14px;
  background: radial-gradient(circle, rgba(255, 170, 0, .32), rgba(255, 170, 0, 0) 70%);
  animation: rankHalo 1.6s ease-in-out infinite;
}

.rank-number::after {
  content: '';
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 6px;
  height: 2px;
  border-radius: 2px;
  background: linear-gradient(90deg, transparent, currentColor, transparent);
  opacity: .6;
  animation: rankScan 1.6s ease-in-out infinite;
}

.rank-number.rank-gold {
  color: #ffe066;
  border-color: rgba(255, 205, 60, .75);
  text-shadow: 0 0 12px rgba(255, 200, 0, .8), 0 2px 0 rgba(0, 0, 0, .5);
}

.rank-number.rank-silver {
  color: #e6eefc;
  border-color: rgba(190, 210, 245, .6);
  text-shadow: 0 0 10px rgba(170, 200, 255, .6), 0 2px 0 rgba(0, 0, 0, .5);
}

.rank-number.rank-bronze {
  color: #ffc08c;
  border-color: rgba(255, 150, 80, .65);
  text-shadow: 0 0 10px rgba(255, 140, 70, .6), 0 2px 0 rgba(0, 0, 0, .5);
}

@keyframes rankTension {

  0%,
  100% {
    transform: scale(1);
  }

  45% {
    transform: scale(1.04);
  }

  50% {
    transform: scale(1.1);
  }

  55% {
    transform: scale(1.04);
  }
}

@keyframes rankHalo {

  0%,
  100% {
    opacity: .45;
    transform: scale(.9);
  }

  50% {
    opacity: 1;
    transform: scale(1.05);
  }
}

@keyframes rankScan {

  0%,
  100% {
    opacity: .2;
    transform: scaleX(.4);
  }

  50% {
    opacity: .9;
    transform: scaleX(1);
  }
}

@media (prefers-reduced-motion: reduce) {

  .rank-number,
  .rank-number::before,
  .rank-number::after {
    animation: none;
  }

  .rank-move-move {
    transition: none;
  }
}

.team-cell {
  min-width: 170px;
}

.team-name-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.team-name-line strong {
  font-size: 1rem;
  overflow-wrap: anywhere;
}

.team-song {
  display: block;
  margin-top: 3px;
  font-size: .82rem;
  color: var(--ink-muted);
}

.votes-cell {
  text-align: center;
}

.votes-cell :deep(.vote-reveal-digits) {
  justify-content: center;
}

.vote-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.vote-actions>div {
  display: flex;
}

.members-cell {
  min-width: 180px;
  max-width: 300px;
}

.members-cell strong {
  font-size: .85rem;
}

.members-cell p {
  margin: 2px 0 0;
  font-size: .82rem;
  color: var(--ink-muted);
  overflow-wrap: anywhere;
}

.team-vote-locked {
  margin: 0;
}
</style>
