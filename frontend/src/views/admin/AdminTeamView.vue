<template>
  <div class="admin-teams work-view" data-layout="flow" data-view="AdminTeamView">
    <header class="view-intro"><div><h1>队伍管理</h1><p v-if="roundFromRoute">第 {{ roundFromRoute }} 公演</p></div>
      <router-link class="round-inline-link"
        :to="{ name: 'AdminRoundPerformance', params: { round: roundFromRoute || seasonStore.currentRoundNumber }, query: { tab: 'rehearsal-films' } }">赛前小片与舞台图片</router-link>
    </header>
    <!-- 顶部统计卡片 -->
    <dl v-if="teamView !== 'recruitment' && teamView !== 'ratings'" class="round-metrics team-overview-strip">
      <div><dt>队伍数</dt><dd>{{ teamStore.teams.length }}</dd></div>
      <div><dt>已分配</dt><dd>{{ assignedCount }}</dd></div>
      <div><dt>未分配</dt><dd>{{ unassignedCount }}</dd></div>
    </dl>

    <RoundSections v-model="teamView" :sections="teamViews" label="队伍管理工作区" />
    <RecruitmentPanel v-if="teamView === 'recruitment' && currentRoundId && isRecruitmentMode(groupingMode)" :key="currentRoundId"
      :round-id="currentRoundId" admin @roster-change="teamStore.fetchTeams(currentRoundId)" @manage-roster="teamView = 'manage'" />
    <template v-else-if="teamView === 'manage'">
    <!-- 操作按钮区 -->
    

    <!-- 自由组建：歌曲 → 队伍 预分配 -->
    <div v-if="groupingMode === 'free'" class="free-song-assign section-card">
      <div class="section-header">
        <span class="section-title">🎵 歌曲 → 队伍分配（自由组建）</span>
        <span class="section-count">{{ freeSongOptions.length }} 首</span>
      </div>
      <p class="assign-hint">为每首歌指定它属于第几个团，选手进入自由组建后将按歌曲加入对应队伍；首位加入者自动成为队长。</p>
      <div v-if="freeSongOptions.length === 0" class="empty-state">
        <span class="empty-text">本轮尚未配置歌曲，请先在「歌曲管理」添加本轮曲目</span>
      </div>
      <div v-else class="assign-list">
        <div v-for="opt in freeSongOptions" :key="opt.songId" class="assign-row">
          <span class="assign-index">{{ opt.index + 1 }}</span>
          <span class="assign-song">{{ opt.songName }}</span>
          <span class="assign-style">{{ opt.style }}</span>
          <span class="assign-arrow">→</span>
          <t-select
            v-model="freeAssignMap[opt.songId]"
            :options="teamOptions"
            placeholder="选择队伍"
            size="small"
            style="width: 180px"
            :disabled="assigningSong"
            @change="() => handleAssignSong(opt.songId)"
          />
        </div>
      </div>
    </div>

    <!-- 队长蛇形选人：互动选秀控制 -->
    <div v-if="groupingMode === 'captain_draft'" class="draft-panel section-card">
      <div class="section-header">
        <span class="section-title">🐍 互动选秀（队长轮流选人）</span>
        <span class="section-count">
          {{ draft && draft.exists ? (draft.status === 'completed' ? '已结束' : `进行中 ${draft.step}/${draft.sequence?.length || 0}`) : '未开始' }}
        </span>
      </div>
      <div class="draft-actions">
        <t-button theme="primary" :loading="draftLoading" @click="handleStartDraft">开始互动选秀</t-button>
        <t-button variant="outline" :loading="draftLoading" @click="handleResetDraft">重置选秀</t-button>
      </div>
      <div v-if="draft && draft.exists" class="draft-current">
        <span v-if="draft.status === 'completed'">✅ 选秀已结束</span>
        <span v-else>
          当前轮到：<strong>{{ draftCurrentTeamName }}</strong>
          <template v-if="draftCurrentCaptainName">（队长：{{ draftCurrentCaptainName }}）</template>
          （第 {{ draft.step + 1 }} / {{ draft.sequence?.length || 0 }} 顺位）
        </span>
      </div>

      <!-- 管理员代理选人 -->
      <div v-if="draft && draft.exists && draft.status === 'active'" class="draft-pick-area">
        <div class="draft-pick-title">管理员代理选人（当前顺位可选）</div>
        <div class="player-chips">
          <div
            v-for="p in (draft.available || [])"
            :key="p.id"
            class="player-chip draft-pick-chip"
            :class="{ disabled: draftLoading }"
            @click="handleDraftPick(p)"
          >
            <span class="chip-avatar">
              <img v-if="p.avatar" :src="getAvatarUrl(p.avatar)" :alt="p.name" />
              <span v-else>{{ getAvatar(p.name) }}</span>
            </span>
            <span class="chip-name">{{ p.name }}</span>
          </div>
          <div v-if="(draft.available || []).length === 0" class="draft-empty">暂无可选选手</div>
        </div>
      </div>

      <p class="assign-hint">开始后队长在各队页面轮流选人，实时同步；管理员也可在上方代理当前顺位选人。也可使用「一键按队长蛇形选人分组」快速自动完成。</p>
    </div>

    <details class="round-disclosure">
      <summary>批量分配与锁定</summary>
      <div class="round-toolbar">
      <t-button v-if="groupingMode === 'captain_choice'" theme="primary" :loading="matchingPreferences" @click="handleMatchPreferences">
        <template #icon><span>🤝</span></template>
        按意向匹配分组
        <span v-if="preferenceCount > 0" class="match-count">{{ preferenceCount }} 人已提交意向</span>
      </t-button>
      <t-button v-if="isAutoMode" theme="primary" :loading="autoFormLoading" @click="handleAutoForm">
        <template #icon><span>{{ modeIcon }}</span></template>
        一键按「{{ modeName }}」分组
      </t-button>
      <t-button theme="warning" @click="handleAutoDistribute">
        <template #icon><RefreshIcon /></template>
        自动分配
      </t-button>
      <t-button
        theme="danger"
        :loading="lockAllLoading"
        :disabled="allTeamsLocked"
        @click="handleLockAllTeams"
      >
        一键锁定所有队伍
      </t-button>
      </div>
    </details>

    <section ref="directoryPanel" class="round-panel team-directory" tabindex="-1">
      <div class="round-panel-head">
        <div><h2>队伍目录</h2><p>共 {{ visibleTeams.length }} 支队伍。选择一支查看成员、属性和曲目。</p></div>
        <div class="round-toolbar">
          <PreviousLineupDialog :round="roundFromRoute || seasonStore.currentRoundNumber"
            @changed="teamStore.fetchTeams(currentRoundId)" />
          <t-input class="round-search" v-model="teamSearch" aria-label="搜索队伍或选手" clearable placeholder="搜索队伍或选手" />
          <t-checkbox v-model="onlyVacancies">只看有空位的队伍</t-checkbox>
        </div>
      </div>
      <div v-if="teamsOnPage.length" class="round-table-scroll">
        <table class="round-table directory-table">
          <thead><tr><th>队伍</th><th>成员 / 容量</th><th>队长</th><th>公演曲目</th><th>状态</th></tr></thead>
          <tbody>
            <tr v-for="team in teamsOnPage" :key="team.id" :class="{ 'current-team-row': focusedTeam?.id === team.id }">
              <th scope="row"><button type="button" class="round-inline-link" :aria-pressed="focusedTeam?.id === team.id" @click="openTeamDetails(team.id)">{{ team.name }}</button></th>
              <td>{{ team.members?.length || 0 }} / {{ team.maxMembers }}</td>
              <td>{{ getTeamCaptain(team)?.name || team.captainName || '未指定' }}</td>
              <td>{{ songsByTeam.get(team.id)?.song?.name || (songsByTeam.has(team.id) ? '已分配曲目' : '待选歌') }}</td>
              <td><t-tag :theme="team.locked ? 'default' : 'success'" variant="light" size="small">{{ team.locked ? '已锁定' : '招募中' }}</t-tag></td>
            </tr>
          </tbody>
        </table>
      </div>
      <t-empty v-else :description="teamStore.loading ? '正在读取队伍' : teamStore.teams.length ? '没有符合条件的队伍' : '请先设置队伍'" />
      <t-pagination v-if="visibleTeams.length > teamPageSize" v-model="teamPage" :total="visibleTeams.length" :page-size="teamPageSize"
        :show-page-size="false" :folded-max-page-btn="4" size="small" />
    </section>

    <section v-if="focusedTeam" ref="detailPanel" class="round-panel focused-team" aria-label="当前队伍详情" tabindex="-1">
      <div class="round-panel-head">
        <div><h2>{{ focusedTeam.name }}</h2><p>{{ focusedTeam.members?.length || 0 }} / {{ focusedTeam.maxMembers }} 人 · {{ focusedTeam.locked ? '已锁定' : '招募中' }}</p></div>
        <div class="round-toolbar">
          <t-button variant="text" @click="focusPanel(directoryPanel)">返回队伍目录</t-button>
          <t-button v-if="!focusedTeam.locked && (focusedTeam.members?.length || 0) < focusedTeam.maxMembers"
            theme="primary" @click="openAddMemberDialog(focusedTeam)">添加成员</t-button>
          <t-button v-if="!focusedTeam.locked" variant="outline" :disabled="!focusedTeam.captainId" @click="handleLockTeam(focusedTeam)">锁定队伍</t-button>
          <t-button v-else variant="outline" @click="handleUnlockTeam(focusedTeam)">解锁队伍</t-button>
          <t-popconfirm content="确认删除此队伍？" @confirm="handleDeleteTeam(focusedTeam)">
            <t-button theme="danger" variant="text">删除队伍</t-button>
          </t-popconfirm>
        </div>
      </div>
      <div class="team-facts">
        <section class="team-fact"><h3>队伍属性均值</h3>
          <dl class="team-averages">
            <div><dt>Vocal</dt><dd>{{ getTeamAttrAverage(focusedTeam, 'vocal') }}</dd></div>
            <div><dt>Dance</dt><dd>{{ getTeamAttrAverage(focusedTeam, 'dance') }}</dd></div>
            <div><dt>Charm</dt><dd>{{ getTeamAttrAverage(focusedTeam, 'charm') }}</dd></div>
          </dl>
        </section>
        <section class="team-fact"><h3>本轮公演曲目</h3>
          <RoundSongDetails v-if="focusedSong?.song" :song="focusedSong.song" show-description />
          <p v-else class="round-inline-note">{{ focusedSong ? '曲目资料不可用' : '这支队伍尚未选歌' }}</p>
          <StagePhotoDialog v-if="focusedSong?.songType === 'team_show'"
            :key="`${currentRoundId}:${focusedTeam.id}`" :team-id="focusedTeam.id" :round-id="currentRoundId" />
        </section>
      </div>
      <section class="team-roster" aria-label="队员名单">
        <h3>队员名单 · {{ focusedTeam.members?.length || 0 }} 人</h3>
        <div v-if="focusedTeam.members?.length" class="team-roster-grid">
          <button v-for="member in focusedTeam.members" :key="member.id" type="button" class="team-roster-person"
            @click="handleMemberClick(focusedTeam, member)">
            <span class="team-roster-avatar"><UserAvatar :name="member.player?.name" :avatar="member.player?.avatar ?? undefined" /></span>
            <span>{{ member.player?.name || '未知选手' }}</span>
            <t-tag v-if="member.playerId === focusedTeam.captainId" theme="primary" variant="light" size="small">队长</t-tag>
          </button>
        </div>
        <t-empty v-else description="这支队伍还没有成员" />
      </section>
    </section>

    <details v-if="unassignedPlayers.length" class="round-disclosure" @toggle="unassignedOpen = ($event.target as HTMLDetailsElement).open">
      <summary>未分配选手 · {{ unassignedPlayers.length }} 人</summary>
      <template v-if="unassignedOpen">
        <div class="team-roster-grid unassigned-roster">
          <button v-for="player in unassignedOnPage" :key="player.id" type="button" class="team-roster-person" @click="handleViewPlayer(player)">
            <span class="team-roster-avatar"><UserAvatar :name="player.name" :avatar="player.avatar ?? undefined" /></span>
            <span>{{ player.name }}</span>
          </button>
        </div>
        <t-pagination v-if="unassignedPlayers.length > 24" v-model="unassignedPage" :total="unassignedPlayers.length" :page-size="24"
          :show-page-size="false" :folded-max-page-btn="4" size="small" />
      </template>
    </details>

    </template>
    <section v-else-if="teamView === 'rosters'" class="round-panel team-rosters" aria-label="全团名单">
      <div class="round-panel-head">
        <div><h2>全团名单</h2><p>{{ teamStore.teams.length }} 支队伍 · {{ assignedCount }} 位已分队选手</p></div>
      </div>
      <div v-if="teamStore.teams.length" class="team-rosters-grid">
        <article v-for="team in teamStore.teams" :key="team.id" class="team-roster-summary">
          <header>
            <div><h3>{{ team.name }}</h3><p>{{ team.members?.length || 0 }} / {{ team.maxMembers }} 人</p></div>
            <t-button size="small" variant="text" :aria-label="'查看 ' + team.name + ' 详情'" @click="openTeamDetails(team.id)">队伍详情</t-button>
          </header>
          <div v-if="team.members?.length" class="roster-quick-list" :aria-label="team.name + '成员'">
            <button v-for="member in team.members" :key="member.id" type="button" class="roster-name"
              :class="{ 'roster-captain': member.playerId === team.captainId }" @click="handleMemberClick(team, member)">
              {{ member.player?.name || '未知选手' }}
              <small v-if="member.playerId === team.captainId">队长</small>
            </button>
          </div>
          <p v-else class="round-inline-note">暂无成员</p>
        </article>
      </div>
      <t-empty v-else :description="teamStore.loading ? '正在读取队伍' : '暂无队伍'" />
    </section>
    <AdminPerformanceDice v-else-if="teamView === 'ratings' && currentRoundId" :key="currentRoundId"
      :round-id="currentRoundId" :round-number="roundFromRoute || seasonStore.currentRoundNumber" />
    <AdminTeamChat v-else-if="teamView === 'chat' && currentRoundId" :key="currentRoundId" :round-id="currentRoundId" />
    <AdminSafetyPk v-else-if="teamView === 'team-pk' && currentRoundId" :key="currentRoundId"
      :round-id="currentRoundId" :round-number="roundFromRoute || seasonStore.currentRoundNumber" />
    <ShowLineupPanel v-else-if="currentRoundId" :round-id="currentRoundId" mode="cast" admin>
      <template #links>
        <router-link class="round-inline-link"
          :to="{ name: 'AdminRoundPreparation', params: { round: roundFromRoute || seasonStore.currentRoundNumber }, query: { tab: 'format' } }">配置舞台数量</router-link>
        <router-link class="round-inline-link"
          :to="{ name: 'AdminRoundShowLineup', params: { round: roundFromRoute || seasonStore.currentRoundNumber }, query: { grouping: groupingMode } }">额外秀选歌</router-link>
      </template>
    </ShowLineupPanel>

    <!-- 添加成员弹窗 -->
    <t-dialog
      v-model:visible="showAddMemberDialog"
      header="添加成员"
      width="90%"
      :destroy-on-close="true"
    >
      <div class="add-member-form">
        <t-input
          v-model="memberSearchKeyword"
          placeholder="搜索选手姓名"
          clearable
          @change="filterUnassignedPlayers"
        />
        <div class="member-select-list">
          <div
            v-for="player in filteredUnassignedPlayers"
            :key="player.id"
            class="member-select-item"
            @click="handleAddMember(player)"
          >
            <span class="member-avatar">
              <img v-if="player.avatar" :src="getAvatarUrl(player.avatar)" :alt="player.name" />
              <span v-else>{{ getAvatar(player.name) }}</span>
            </span>
            <span class="member-name">{{ player.name }}</span>
            <t-tag size="small" variant="outline">{{ player.loginCode }}</t-tag>
          </div>
          <div v-if="filteredUnassignedPlayers.length === 0" class="no-data">
            暂无可添加的选手
          </div>
        </div>
      </div>
    </t-dialog>

    <!-- 选择队长弹窗 -->
    <t-dialog
      v-model:visible="showSelectCaptainDialog"
      header="指定队长"
      width="90%"
      :destroy-on-close="true"
    >
      <div class="captain-select-list">
        <div
          v-for="member in selectedTeam?.members || []"
          :key="member.id"
          class="captain-select-item"
          @click="handleSetCaptain(member)"
        >
          <span class="member-avatar">
            <img v-if="member.player?.avatar" :src="getAvatarUrl(member.player.avatar)" :alt="member.player?.name" />
            <span v-else>{{ getAvatar(member.player?.name) }}</span>
          </span>
          <span class="member-name">{{ member.player?.name }}</span>
        </div>
        <div v-if="!selectedTeam?.members?.length" class="no-data">
          暂无成员可指定为队长
        </div>
      </div>
    </t-dialog>

    <!-- 选手详情弹窗 -->
    <t-dialog
      v-model:visible="showPlayerDetail"
      header="选手详情"
      width="90%"
      :destroy-on-close="true"
    >
      <div class="player-detail" v-if="selectedPlayer">
        <div class="detail-header">
          <span class="detail-avatar">{{ getAvatar(selectedPlayer.name) }}</span>
          <span class="detail-name">{{ selectedPlayer.name }}</span>
        </div>
        <div class="detail-info">
          <div class="info-item">
            <span class="info-label">登录码</span>
            <span class="info-value">{{ selectedPlayer.loginCode }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">身份</span>
            <span class="info-value">{{ getRoleText(selectedPlayer.role) }}</span>
          </div>
          <div class="info-item">
            <span class="info-label">状态</span>
            <span class="info-value">{{ getStatusText(selectedPlayer.status) }}</span>
          </div>
        </div>
        <div class="detail-attrs">
          <div class="attr-bar-item">
            <span>Vocal</span>
            <div class="attr-bar">
              <div class="attr-bar-fill vocal" :style="{ width: (selectedPlayer.attributes?.vocal || 0) + '%' }"></div>
            </div>
            <span>{{ selectedPlayer.attributes?.vocal || 0 }}</span>
          </div>
          <div class="attr-bar-item">
            <span>Dance</span>
            <div class="attr-bar">
              <div class="attr-bar-fill dance" :style="{ width: (selectedPlayer.attributes?.dance || 0) + '%' }"></div>
            </div>
            <span>{{ selectedPlayer.attributes?.dance || 0 }}</span>
          </div>
          <div class="attr-bar-item">
            <span>Charm</span>
            <div class="attr-bar">
              <div class="attr-bar-fill charm" :style="{ width: (selectedPlayer.attributes?.charm || 0) + '%' }"></div>
            </div>
            <span>{{ selectedPlayer.attributes?.charm || 0 }}</span>
          </div>
        </div>
        <div class="detail-actions" v-if="!selectedTeamForPlayer">
          <t-button theme="primary" block @click="openAddMemberDialogForPlayer(selectedPlayer)">
            添加到队伍
          </t-button>
        </div>
        <div class="detail-actions" v-else-if="selectedTeamForPlayer && !selectedTeamForPlayer.locked && selectedPlayer.role !== 'captain'">
          <t-popconfirm content="确认将此选手移出队伍?" @confirm="handleRemoveMemberFromDetail">
            <t-button theme="danger" block>
              移出队伍
            </t-button>
          </t-popconfirm>
        </div>
      </div>
    </t-dialog>

    <!-- 为单个选手选择目标队伍 -->
    <t-dialog
      v-model:visible="showPlayerTeamSelectDialog"
      header="添加到队伍"
      width="420px"
      :destroy-on-close="true"
      :confirm-btn="{ content: '确认添加', loading: addingPlayerToTeam }"
      @confirm="handleAddPlayerToSelectedTeam"
    >
      <div class="player-team-select">
        <p class="player-team-hint">
          选择要将 <strong>{{ pendingAddPlayer?.name }}</strong> 添加到的队伍
        </p>
        <t-select
          v-model="pendingAddTeamId"
          placeholder="请选择队伍"
          :options="teamSelectOptions"
          filterable
        />
        <p v-if="teamSelectOptions.length === 0" class="player-team-empty">暂无可添加的队伍</p>
      </div>
    </t-dialog>

    <!-- 成员操作弹窗 -->
    <t-dialog
      v-model:visible="showMemberAction"
      header="成员操作"
      width="80%"
      :destroy-on-close="true"
    >
      <t-space direction="vertical" style="width: 100%">
        <t-button
          theme="warning"
          block
          :disabled="selectedMember?.id === selectedTeam?.captainId"
          @click="handleSetCaptainFromAction"
        >
          {{ selectedMember?.id === selectedTeam?.captainId ? '已是队长' : '设为队长' }}
        </t-button>
        <t-button
          v-if="selectedTeam && !selectedTeam.locked"
          theme="danger"
          block
          :disabled="selectedMember?.id === selectedTeam?.captainId"
          @click="handleRemoveMember"
        >
          {{ selectedMember?.id === selectedTeam?.captainId ? '请先更换队长' : '移出队伍' }}
        </t-button>
        <div class="move-section" v-if="selectedTeam && !selectedTeam.locked">
          <t-divider>或移动到其他队伍</t-divider>
          <t-select
            v-model="targetTeamId"
            placeholder="选择目标队伍"
            style="width: 100%"
          >
            <t-option
              v-for="team in otherTeams"
              :key="team.id"
              :value="team.id"
              :label="team.name"
              :disabled="(team.members?.length || 0) >= team.maxMembers"
            />
          </t-select>
          <t-button
            theme="primary"
            block
            :disabled="!targetTeamId"
            @click="handleMoveMember"
          >
            确认移动
          </t-button>
        </div>
      </t-space>
    </t-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, reactive, onMounted, watch, nextTick } from 'vue'
import RoundSongDetails from '../../components/common/RoundSongDetails.vue'
import UserAvatar from '../../components/common/UserAvatar.vue'
import RoundSections from '../../components/common/RoundSections.vue'
import ShowLineupPanel from '../../components/common/ShowLineupPanel.vue'
import StagePhotoDialog from '../../components/admin/StagePhotoDialog.vue'
import AdminPerformanceDice from '../../components/admin/AdminPerformanceDice.vue'
import AdminSafetyPk from '../../components/admin/AdminSafetyPk.vue'
import AdminTeamChat from '../../components/admin/AdminTeamChat.vue'
import PreviousLineupDialog from '../../components/admin/PreviousLineupDialog.vue'
import { useRoute } from 'vue-router'
import { MessagePlugin, DialogPlugin } from 'tdesign-vue-next'
import { SettingIcon, RefreshIcon } from 'tdesign-icons-vue-next'
import { useTeamStore } from '../../stores/teamStore'
import { usePlayerStore } from '../../stores/playerStore'
import { useSeasonStore } from '../../stores/seasonStore'
import { getAvatarUrl, getTeamSongs, getCurrentCaptains, matchCaptainPreferences, getAllCaptainPreferences, getGroupingMode, autoFormTeams, getSongGroupOptions, assignFreeTeamSongs, getCaptainDraft, startCaptainDraft, resetCaptainDraft, pickCaptainDraft } from '../../services/api'
import type { GroupingMode, SongGroupOption } from '../../services/api'
import RecruitmentPanel from '../../components/common/RecruitmentPanel.vue'
import { isRecruitmentMode } from '../../types/recruitment'
import { useSfRefresh } from '../../composables/useSfRefresh'
import { getTeams as dsGetTeams } from '../../services/dataService'
import type { RoundTeam, RoundTeamMember } from '../../types/round'
import type { User } from '../../types/user'

const route = useRoute()
const teamStore = useTeamStore()
const playerStore = usePlayerStore()
const seasonStore = useSeasonStore()

// 弹窗状态
const showAddMemberDialog = ref(false)
const showSelectCaptainDialog = ref(false)
const showPlayerDetail = ref(false)
const showMemberAction = ref(false)
const showPlayerTeamSelectDialog = ref(false)
const pendingAddPlayer = ref<User | null>(null)
const pendingAddTeamId = ref('')
const addingPlayerToTeam = ref(false)

// 选中的对象
const selectedTeam = ref<RoundTeam | null>(null)
const selectedPlayer = ref<User | null>(null)
const selectedMember = ref<RoundTeamMember | null>(null)
const selectedTeamForPlayer = ref<RoundTeam | null>(null)
const targetTeamId = ref('')

// 搜索和筛选
const memberSearchKeyword = ref('')
const filteredUnassignedPlayers = ref<User[]>([])

// 加载状态
const lockAllLoading = ref(false)
// 从路由参数获取轮次号，确保不同轮次加载各自的组队数据
const roundFromRoute = computed(() => parseInt(route.params.round as string) || 0)
const currentRoundId = computed(() => {
  const r = roundFromRoute.value
  return r > 0 ? `round-${r}` : seasonStore.currentRoundId
})
const loading = computed(() => teamStore.loading)

// 分组模式（意向队长匹配）
const groupingMode = ref<GroupingMode>('captain')
const matchingPreferences = ref(false)
const preferenceCount = ref(0)

// 自由组建：歌曲 → 队伍 预分配
const freeSongOptions = ref<SongGroupOption[]>([])
const freeAssignMap = reactive<Record<string, string>>({})
const assigningSong = ref(false)
const teamOptions = computed(() => teamStore.teams.map(t => ({ label: t.name, value: t.id })))

async function loadFreeSongs() {
  const rid = currentRoundId.value
  if (groupingMode.value !== 'free' || !rid) return
  try {
    const res = await getSongGroupOptions(rid)
    freeSongOptions.value = res?.options || []
    for (const opt of freeSongOptions.value) {
      freeAssignMap[opt.songId] = opt.teamId || ''
    }
  } catch (e) {
    freeSongOptions.value = []
  }
}

async function handleAssignSong(songId: string) {
  const rid = currentRoundId.value
  const teamId = freeAssignMap[songId]
  if (!teamId || !rid) return
  assigningSong.value = true
  try {
    const assignments = freeSongOptions.value
      .map(o => ({ songId: o.songId, teamId: o.songId === songId ? teamId : freeAssignMap[o.songId] }))
      .filter(a => a.teamId)
    await assignFreeTeamSongs(rid, assignments)
    MessagePlugin.success('歌曲分配已保存')
    await loadFreeSongs()
  } catch (e: any) {
    MessagePlugin.error(e?.message || '分配失败')
  } finally {
    assigningSong.value = false
  }
}

// 队长蛇形选人：互动选秀
const draft = ref<any>(null)
const draftLoading = ref(false)
const draftCurrentTeamName = computed(() => {
  if (!draft.value?.exists || !draft.value?.currentTeamId) return '-'
  const t = (draft.value.teams || []).find((x: any) => x.id === draft.value.currentTeamId)
  return t?.name || '-'
})

async function loadDraft() {
  const rid = currentRoundId.value
  if (groupingMode.value !== 'captain_draft' || !rid) return
  try {
    draft.value = await getCaptainDraft(rid)
  } catch (e) {
    draft.value = null
  }
}

async function handleStartDraft() {
  const rid = currentRoundId.value
  if (!rid) return
  const ok = window.confirm('开始互动选秀？将清空本轮现有成员，并按综合分/指派确定各队队长。')
  if (!ok) return
  draftLoading.value = true
  try {
    draft.value = await startCaptainDraft(rid)
    MessagePlugin.success('互动选秀已开始')
    await teamStore.fetchTeams(rid)
  } catch (e: any) {
    MessagePlugin.error(e?.message || '开始选秀失败')
  } finally {
    draftLoading.value = false
  }
}

async function handleResetDraft() {
  const rid = currentRoundId.value
  if (!rid) return
  const ok = window.confirm('重置选秀？将删除本次选秀进度（成员需重新开始）。')
  if (!ok) return
  draftLoading.value = true
  try {
    await resetCaptainDraft(rid)
    draft.value = { exists: false }
    MessagePlugin.success('已重置选秀')
  } catch (e: any) {
    MessagePlugin.error(e?.message || '重置失败')
  } finally {
    draftLoading.value = false
  }
}

const draftCurrentCaptainName = computed(() => {
  if (!draft.value?.exists || !draft.value?.currentTeamId) return ''
  const team = (draft.value.teams || []).find((t: any) => t.id === draft.value.currentTeamId)
  const cap = team?.members?.find((m: any) => m.isCaptain)
  return cap?.playerName || ''
})

// 管理员代理选人（当前轮到的队长由管理员代点）
async function handleDraftPick(p: any) {
  const rid = currentRoundId.value
  if (!rid || draftLoading.value) return
  const ok = window.confirm(`代理「${draftCurrentCaptainName.value || '队长'}」选择「${p.name}」？`)
  if (!ok) return
  draftLoading.value = true
  try {
    draft.value = await pickCaptainDraft(rid, p.id)
    MessagePlugin.success(`已选中 ${p.name}`)
    await teamStore.fetchTeams(rid)
  } catch (e: any) {
    MessagePlugin.error(e?.message || '选人失败')
  } finally {
    draftLoading.value = false
  }
}

// 加载分组模式与意向数量
async function loadGroupingMode() {
  try {
    groupingMode.value = await getGroupingMode(currentRoundId.value || `round-${roundFromRoute.value || 1}`)
  } catch (e) {
    groupingMode.value = 'captain'
  }
  if (groupingMode.value === 'captain_choice') {
    try {
      const res = await getAllCaptainPreferences(currentRoundId.value)
      preferenceCount.value = res.count || 0
    } catch (e) {
      preferenceCount.value = 0
    }
  }
  if (groupingMode.value === 'free') {
    await loadFreeSongs()
  }
  if (groupingMode.value === 'captain_draft') {
    await loadDraft()
  }
}

// 按意向匹配分组
async function handleMatchPreferences() {
  const confirm = DialogPlugin.confirm({
    header: '确认按意向匹配',
    body: `将根据选手提交的意向队长进行分组匹配，未提交意向的选手随机补位。是否继续？`,
    confirmBtn: '开始匹配',
    cancelBtn: '取消',
    theme: 'default',
    onConfirm: async () => {
      confirm.destroy()
      matchingPreferences.value = true
      try {
        const result = await matchCaptainPreferences(currentRoundId.value)
        MessagePlugin.success(`匹配完成：${result.matchedByPreference} 人按意向，${result.randomFill} 人随机补位`)
        // 刷新队伍
        await teamStore.fetchTeams(currentRoundId.value)
        await loadGroupingMode()
      } catch (e: any) {
        MessagePlugin.error(e.message || '匹配失败')
      } finally {
        matchingPreferences.value = false
      }
    }
  })
}

const TEAM_MANAGEMENT_USER_PAGE_SIZE = 1000

function fetchTeamManagementUsers() {
  return playerStore.fetchUsers({ status: 'active', pageSize: TEAM_MANAGEMENT_USER_PAGE_SIZE })
}

// 计算属性
const teamSearch = ref('')
const onlyVacancies = ref(false)
const visibleTeams = computed(() => {
  const query = teamSearch.value.trim().toLocaleLowerCase()
  return teamStore.teams.filter(team => {
    const members = team.members || []
    return (!onlyVacancies.value || members.length < team.maxMembers) &&
      (!query || team.name.toLocaleLowerCase().includes(query) || members.some(member => member.player?.name?.toLocaleLowerCase().includes(query)))
  })
})

const teamPage = ref(1)
const teamManagementSections = [
  { key: 'manage', label: '队伍管理' },
  { key: 'rosters', label: '全团名单' },
  { key: 'ratings', label: '公演骰子' },
  { key: 'lineup', label: '额外秀排人' },
  { key: 'team-pk', label: 'PK 对阵' },
  { key: 'chat', label: '队内聊天室' }
] as const
type TeamView = (typeof teamManagementSections)[number]['key'] | 'recruitment'
const teamViews = computed<{ key: TeamView; label: string }[]>(() => isRecruitmentMode(groupingMode.value)
  ? [{ key: 'recruitment', label: '组队现场' }, ...teamManagementSections]
  : [...teamManagementSections])
const teamView = ref<TeamView>('manage')
watch(() => route.query.tab, tab => {
  if (tab === 'lineup' || tab === 'team-pk' || tab === 'chat' || tab === 'ratings') teamView.value = tab
}, { immediate: true })
watch(groupingMode, mode => {
  if (isRecruitmentMode(mode) && !route.query.tab && teamView.value === 'manage') teamView.value = 'recruitment'
  else if (!isRecruitmentMode(mode) && teamView.value === 'recruitment') teamView.value = 'manage'
})
const teamPageSize = 8
const focusedTeamId = ref('')
const directoryPanel = ref<HTMLElement | null>(null)
const detailPanel = ref<HTMLElement | null>(null)
const teamsOnPage = computed(() => visibleTeams.value.slice((teamPage.value - 1) * teamPageSize, teamPage.value * teamPageSize))
const focusedTeam = computed(() => teamsOnPage.value.find(team => team.id === focusedTeamId.value) || teamsOnPage.value[0])
const roundSongs = ref<Awaited<ReturnType<typeof getTeamSongs>>>([])
const songsByTeam = computed(() => new Map(roundSongs.value.map(song => [song.teamId, song])))
const focusedSong = computed(() => focusedTeam.value ? songsByTeam.value.get(focusedTeam.value.id) : undefined)
const unassignedOpen = ref(false)
const unassignedPage = ref(1)
const unassignedOnPage = computed(() => unassignedPlayers.value.slice((unassignedPage.value - 1) * 24, unassignedPage.value * 24))
watch([teamSearch, onlyVacancies], () => { teamPage.value = 1 })
watch(() => visibleTeams.value.length, count => { teamPage.value = Math.min(teamPage.value, Math.max(1, Math.ceil(count / teamPageSize))) })

function focusPanel(panel: HTMLElement | null) {
  panel?.focus({ preventScroll: true })
  panel?.scrollIntoView({ block: 'start' })
}

async function openTeamDetails(teamId: string) {
  if (!visibleTeams.value.some(team => team.id === teamId)) {
    teamSearch.value = ''
    onlyVacancies.value = false
    await nextTick()
  }
  const index = visibleTeams.value.findIndex(team => team.id === teamId)
  if (index < 0) return
  teamPage.value = Math.floor(index / teamPageSize) + 1
  focusedTeamId.value = teamId
  teamView.value = 'manage'
  await nextTick()
  focusPanel(detailPanel.value)
}

async function loadRoundSongs() {
  const roundId = currentRoundId.value
  if (!roundId) return
  try {
    const songs = await getTeamSongs(roundId)
    if (roundId === currentRoundId.value) roundSongs.value = songs
  } catch (error) {
    console.warn('读取队伍曲目失败', error)
  }
}

const assignedCount = computed(() => {
  const assignedIds = new Set<string>()
  teamStore.teams.forEach(team => {
    team.members?.forEach(member => {
      assignedIds.add(member.playerId)
    })
  })
  return assignedIds.size
})

const unassignedCount = computed(() => {
  const assignedIds = new Set<string>()
  teamStore.teams.forEach(team => {
    team.members?.forEach(member => {
      assignedIds.add(member.playerId)
    })
    // 也要排除队长
    if (team.captainId) {
      assignedIds.add(team.captainId)
    }
  })
  return playerStore.users.filter(u =>
    !assignedIds.has(u.id) &&
    u.role !== 'admin' &&
    u.status !== 'eliminated'
  ).length
})

const unassignedPlayers = computed(() => {
  const assignedIds = new Set<string>()
  teamStore.teams.forEach(team => {
    team.members?.forEach(member => {
      assignedIds.add(member.playerId)
    })
    // 也要排除队长
    if (team.captainId) {
      assignedIds.add(team.captainId)
    }
  })
  return playerStore.users.filter(u =>
    !assignedIds.has(u.id) &&
    u.role !== 'admin' &&
    u.status !== 'eliminated'
  )
})

const otherTeams = computed(() => {
  if (!selectedTeam.value) return []
  return teamStore.teams.filter(t => t.id !== selectedTeam.value?.id)
})

// 可添加选手的目标队伍（显示人数，锁定/满员的队伍禁选）
const teamSelectOptions = computed(() => {
  return teamStore.teams.map(t => {
    const count = t.members?.length || 0
    const full = count >= t.maxMembers
    return {
      label: `${t.name}（${count}/${t.maxMembers}）${t.locked ? ' - 已锁定' : full ? ' - 已满员' : ''}`,
      value: t.id,
      disabled: !!t.locked || full
    }
  })
})

// 头像获取
function getAvatar(name?: string): string {
  const icons = ['🌟', '🎤', '💃', '✨', '🎵', '🎭', '🎨', '🎪']
  if (!name) return '🎤'
  return icons[name.charCodeAt(0) % icons.length]
}

function getRoleText(role?: string): string {
  const texts: Record<string, string> = { captain: '队长', player: '队员', admin: '管理员' }
  return texts[role || ''] || '未知'
}

function getStatusText(status?: string): string {
  const texts: Record<string, string> = { active: '安全', danger: '危险', eliminated: '已淘汰' }
  return texts[status || ''] || '未知'
}

// 获取队伍属性平均
function getTeamAttrAverage(team: RoundTeam, attr: 'vocal' | 'dance' | 'charm'): number {
  return teamStore.getTeamAttrAverage(team, attr)
}

// 获取队长
function getTeamCaptain(team: RoundTeam): User | undefined {
  if (!team.captainId) return undefined
  // 先从成员列表中查找
  const captain = teamStore.getTeamCaptain(team)
  if (captain?.player) return captain.player as User
  // 如果成员列表中没有，从 playerStore 中查找
  return playerStore.users.find(u => u.id === team.captainId)
}


// 自动分配
async function handleAutoDistribute() {
  try {
    // 优先使用队伍数据中已有的 roundId（与 setupTeams 创建时一致），
    // 确保后端能正确匹配到队伍
    const actualRoundId = teamStore.teams.length > 0 && teamStore.teams[0].roundId
      ? teamStore.teams[0].roundId
      : currentRoundId.value
    await teamStore.randomAssign(actualRoundId)
    // 自动将队长角色选手设置为各自队伍的队长
    await autoSetCaptains()
    MessagePlugin.success('自动分配完成')
    await fetchTeamManagementUsers()
  } catch (e: any) {
    MessagePlugin.error(e.message || '分配失败')
  }
}

// ===== 一键按分组模式自动组队（随机 / 实力均衡 / 队长蛇形）=====
const autoFormLoading = ref(false)
const isAutoMode = computed(() => ['random', 'balanced', 'captain_draft'].includes(groupingMode.value))
const modeName = computed(() => ({ random: '随机分组', balanced: '实力均衡', captain_draft: '队长蛇形选人' } as Record<string, string>)[groupingMode.value] || '')
const modeIcon = computed(() => ({ random: '🎲', balanced: '⚖️', captain_draft: '🐍' } as Record<string, string>)[groupingMode.value] || '🎲')

async function handleAutoForm() {
  if (teamStore.teams.length === 0 && unassignedCount.value === 0) {
    MessagePlugin.warning('请先配置队伍结构')
    return
  }
  const actualRoundId = teamStore.teams.length > 0 && teamStore.teams[0].roundId
    ? teamStore.teams[0].roundId
    : currentRoundId.value
  autoFormLoading.value = true
  try {
    await autoFormTeams(actualRoundId, groupingMode.value as any)
    MessagePlugin.success(`已按「${modeName.value}」完成分组`)
    await teamStore.fetchTeams(actualRoundId)
    await fetchTeamManagementUsers()
  } catch (e: any) {
    MessagePlugin.error(e?.message || '分组失败')
  } finally {
    autoFormLoading.value = false
  }
}

// 自动将队长选手设置为各自队伍的队长
async function autoSetCaptains() {
  try {
    // 优先从按轮次API获取当前轮队长，降级使用 User.role
    let allCaptains: any[] = []
    try {
      // 使用队伍数据中的实际 roundId
      const roundId = teamStore.teams.length > 0 && teamStore.teams[0].roundId
        ? teamStore.teams[0].roundId
        : `round-${seasonStore.currentRoundNumber || 1}`
      const captainsRes = await getCurrentCaptains(roundId)
      if (captainsRes.success && captainsRes.data.length > 0) {
        allCaptains = captainsRes.data.map(c => {
          const user = playerStore.users.find(u => u.id === c.playerId)
          return user || { id: c.playerId, name: c.playerName, status: 'active' }
        })
      }
    } catch (e) {
      console.warn('[autoSetCaptains] 按轮次获取队长失败，降级使用User.role:', e)
    }

    // 降级：使用 User.role 判断
    if (allCaptains.length === 0) {
      allCaptains = playerStore.users.filter(u => u.role === 'captain' && u.status !== 'eliminated')
    }

    let unassignedCaptains = allCaptains.filter(c => {
      // 排除已经是指定队长的
      return !teamStore.teams.some(t => t.captainId === c.id)
    })

    console.log(`[autoSetCaptains] 找到 ${allCaptains.length} 个队长角色选手，${unassignedCaptains.length} 个未分配`)
    console.log('[autoSetCaptains] 未分配的队长:', unassignedCaptains.map(c => c.name))

    for (const team of teamStore.teams) {
      try {
        console.log(`[autoSetCaptains] 处理队伍: ${team.name}, 当前队长ID: ${team.captainId}`)
        
        // 如果队伍已有队长
        if (team.captainId) {
          // 确保队长在成员列表中
          const isCaptainInMembers = team.members?.some(m => m.playerId === team.captainId)
          if (!isCaptainInMembers) {
            await teamStore.addMember(team.id, team.captainId, currentRoundId.value)
          }
          // 更新队名为"队长名团"格式
          const captain = playerStore.getPlayerById(team.captainId)
          if (captain) {
            await teamStore.updateTeamName(team.id, `${captain.name}团`, currentRoundId.value)
          }
          console.log(`[autoSetCaptains] 队伍 ${team.name} 已有队长 ${captain?.name}，已更新队名`)
          continue
        }

        // 1. 先从队伍成员中找队长角色选手
        const captainInTeam = team.members?.find(m => {
          return allCaptains.some(c => c.id === m.playerId)
        })

        if (captainInTeam) {
          await teamStore.assignCaptain(team.id, captainInTeam.playerId, currentRoundId.value)
          const playerName = captainInTeam.player?.name || '未知'
          await teamStore.updateTeamName(team.id, `${playerName}团`, currentRoundId.value)
          unassignedCaptains = unassignedCaptains.filter(c => c.id !== captainInTeam.playerId)
          console.log(`[autoSetCaptains] 队伍 ${team.name} 从成员中找到队长 ${playerName}`)
        } else if (unassignedCaptains.length > 0) {
          // 2. 从未分配的队长中分配一个给这支队伍
          const captain = unassignedCaptains.shift()!
          await teamStore.addMember(team.id, captain.id, currentRoundId.value)
          await teamStore.assignCaptain(team.id, captain.id, currentRoundId.value)
          await teamStore.updateTeamName(team.id, `${captain.name}团`, currentRoundId.value)
          console.log(`[autoSetCaptains] 队伍 ${team.name} 分配了新队长 ${captain.name}`)
        } else {
          console.warn(`[autoSetCaptains] 队伍 ${team.name} 没有可用的队长可分配`)
        }
      } catch (teamError) {
        console.error(`[autoSetCaptains] 处理队伍 ${team.name} 时出错:`, teamError)
        // 继续处理下一个队伍
      }
    }

    // 重新获取最新数据
    if (currentRoundId.value) {
      await teamStore.fetchTeams(currentRoundId.value)
      console.log('[autoSetCaptains] 已重新获取队伍数据')
    }
  } catch (error) {
    console.error('[autoSetCaptains] 整体出错:', error)
  }
}

// 所有队伍是否都已锁定
const allTeamsLocked = computed(() => {
  return teamStore.teams.length > 0 && teamStore.teams.every(t => t.locked)
})

// 一键锁定所有未锁定队伍
async function handleLockAllTeams() {
  const unlockedTeams = teamStore.teams.filter(t => !t.locked)
  if (unlockedTeams.length === 0) {
    MessagePlugin.info('所有队伍已锁定')
    return
  }

  lockAllLoading.value = true
  const errors: string[] = []
  for (const team of unlockedTeams) {
    try {
      await teamStore.lockTeam(team.id, currentRoundId.value)
    } catch (e: any) {
      console.warn(`[Team] 锁定队伍 ${team.name} 失败:`, e)
      errors.push(`${team.name}: ${e.message}`)
    }
  }
  lockAllLoading.value = false

  if (errors.length > 0) {
    MessagePlugin.warning(`部分队伍锁定失败:\n${errors.join('\n')}`)
  } else {
    MessagePlugin.success(`已锁定 ${unlockedTeams.length} 支队伍`)
  }
}

// 锁定队伍
async function handleLockTeam(team: RoundTeam) {
  try {
    await teamStore.lockTeam(team.id, currentRoundId.value)
    MessagePlugin.success('队伍已锁定')
  } catch (e: any) {
    MessagePlugin.error(e.message || '锁定失败')
  }
}

// 解锁队伍
async function handleUnlockTeam(team: RoundTeam) {
  try {
    await teamStore.unlockTeam(team.id, currentRoundId.value)
    MessagePlugin.success('队伍已解锁')
  } catch (e: any) {
    MessagePlugin.error(e.message || '解锁失败')
  }
}

// 删除队伍
async function handleDeleteTeam(team: RoundTeam) {
  try {
    await teamStore.deleteTeam(team.id, currentRoundId.value)
    MessagePlugin.success('队伍已删除')
    await fetchTeamManagementUsers()
  } catch (e: any) {
    MessagePlugin.error(e.message || '删除失败')
  }
}

// 筛选未分配选手
function filterUnassignedPlayers() {
  const keyword = memberSearchKeyword.value.toLowerCase()
  filteredUnassignedPlayers.value = unassignedPlayers.value.filter(p =>
    p.name.toLowerCase().includes(keyword) ||
    p.loginCode.toLowerCase().includes(keyword)
  )
}

// 打开添加成员弹窗
function openAddMemberDialog(team: RoundTeam) {
  selectedTeam.value = team
  memberSearchKeyword.value = ''
  filteredUnassignedPlayers.value = [...unassignedPlayers.value]
  showAddMemberDialog.value = true
}

// 打开添加成员弹窗（从选手详情）—— 让管理员选择目标队伍
function openAddMemberDialogForPlayer(player: User) {
  showPlayerDetail.value = false
  if (teamStore.teams.length === 0) {
    MessagePlugin.warning('暂无队伍可添加')
    return
  }
  pendingAddPlayer.value = player
  pendingAddTeamId.value = ''
  showPlayerTeamSelectDialog.value = true
}

// 确认将选手添加到所选队伍
async function handleAddPlayerToSelectedTeam() {
  if (!pendingAddPlayer.value) return
  if (!pendingAddTeamId.value) {
    MessagePlugin.warning('请选择要加入的队伍')
    return
  }
  const targetTeam = teamStore.teams.find(t => t.id === pendingAddTeamId.value)
  if (!targetTeam) {
    MessagePlugin.error('目标队伍不存在，请刷新后重试')
    return
  }
  addingPlayerToTeam.value = true
  try {
    await teamStore.addMember(targetTeam.id, pendingAddPlayer.value.id, currentRoundId.value)
    MessagePlugin.success(`已将 ${pendingAddPlayer.value.name} 添加到 ${targetTeam.name}`)
    showPlayerTeamSelectDialog.value = false
    pendingAddPlayer.value = null
    pendingAddTeamId.value = ''
    await fetchTeamManagementUsers()
  } catch (e: any) {
    MessagePlugin.error(e.message || '添加失败')
  } finally {
    addingPlayerToTeam.value = false
  }
}

// 添加成员
async function handleAddMember(player: User) {
  if (!selectedTeam.value) return
  try {
    await teamStore.addMember(selectedTeam.value.id, player.id, currentRoundId.value)
    MessagePlugin.success(`已添加 ${player.name} 到 ${selectedTeam.value.name}`)
    showAddMemberDialog.value = false
    await fetchTeamManagementUsers()
  } catch (e: any) {
    MessagePlugin.error(e.message || '添加失败')
  }
}

// 打开选择队长弹窗
function openSelectCaptainDialog(team: RoundTeam) {
  selectedTeam.value = team
  showSelectCaptainDialog.value = true
}

// 选择队长
async function handleSetCaptain(member: RoundTeamMember) {
  if (!selectedTeam.value) return
  try {
    // 1. 设置队长
    await teamStore.assignCaptain(selectedTeam.value.id, member.playerId, currentRoundId.value)
    
    // 2. 将队长添加到队伍成员中
    await teamStore.addMember(selectedTeam.value.id, member.playerId, currentRoundId.value)
    
    // 3. 更新队名为"xx团"
    const playerName = member.player?.name || '未知'
    const newTeamName = `${playerName}团`
    await teamStore.updateTeamName(selectedTeam.value.id, newTeamName, currentRoundId.value)
    
    MessagePlugin.success(`已指定 ${playerName} 为队长，队伍已更名为 "${newTeamName}"`)
    showSelectCaptainDialog.value = false
    await fetchTeamManagementUsers()
    if (currentRoundId.value) {
      await teamStore.fetchTeams(currentRoundId.value)
    }
  } catch (e: any) {
    MessagePlugin.error(e.message || '设置失败')
  }
}

// 查看选手
function handleViewPlayer(player: User) {
  selectedPlayer.value = player
  // 查找该选手所在队伍（成员或队长）
  selectedTeamForPlayer.value = teamStore.teams.find(t =>
    t.captainId === player.id || t.members?.some(m => m.playerId === player.id)
  ) || null
  showPlayerDetail.value = true
}

// 成员点击
function handleMemberClick(team: RoundTeam, member: RoundTeamMember) {
  selectedTeam.value = team
  selectedMember.value = member
  targetTeamId.value = ''
  showMemberAction.value = true
}

// 从操作弹窗设置队长
async function handleSetCaptainFromAction() {
  if (!selectedTeam.value || !selectedMember.value) return
  try {
    // 1. 设置队长
    await teamStore.assignCaptain(selectedTeam.value.id, selectedMember.value.playerId, currentRoundId.value)
    
    // 2. 将队长添加到队伍成员中
    await teamStore.addMember(selectedTeam.value.id, selectedMember.value.playerId, currentRoundId.value)
    
    // 3. 更新队名为"xx团"
    const playerName = selectedMember.value.player?.name || '未知'
    const newTeamName = `${playerName}团`
    await teamStore.updateTeamName(selectedTeam.value.id, newTeamName, currentRoundId.value)
    
    MessagePlugin.success(`已指定 ${playerName} 为队长，队伍已更名为 "${newTeamName}"`)
    showMemberAction.value = false
    await fetchTeamManagementUsers()
    if (currentRoundId.value) {
      await teamStore.fetchTeams(currentRoundId.value)
    }
  } catch (e: any) {
    MessagePlugin.error(e.message || '设置失败')
  }
}

// 移除成员
async function handleRemoveMember() {
  if (!selectedTeam.value || !selectedMember.value) return
  try {
    await teamStore.removeMember(selectedTeam.value.id, selectedMember.value.playerId, currentRoundId.value)
    MessagePlugin.success(`${selectedMember.value.player?.name} 已移出队伍`)
    showMemberAction.value = false
    await fetchTeamManagementUsers()
    if (currentRoundId.value) {
      await teamStore.fetchTeams(currentRoundId.value)
    }
  } catch (e: any) {
    MessagePlugin.error(e.message || '移除失败')
  }
}

// 从详情移除成员
async function handleRemoveMemberFromDetail() {
  if (!selectedTeamForPlayer.value || !selectedPlayer.value) return
  try {
    await teamStore.removeMember(selectedTeamForPlayer.value.id, selectedPlayer.value.id, currentRoundId.value)
    MessagePlugin.success(`${selectedPlayer.value.name} 已移出队伍`)
    showPlayerDetail.value = false
    await fetchTeamManagementUsers()
    if (currentRoundId.value) {
      await teamStore.fetchTeams(currentRoundId.value)
    }
  } catch (e: any) {
    MessagePlugin.error(e.message || '移除失败')
  }
}

// 移动成员
async function handleMoveMember() {
  if (!selectedTeam.value || !selectedMember.value || !targetTeamId.value) return
  try {
    // 先从当前队伍移除，再添加到目标队伍
    await teamStore.removeMember(selectedTeam.value.id, selectedMember.value.playerId, currentRoundId.value)
    await teamStore.addMember(targetTeamId.value, selectedMember.value.playerId, currentRoundId.value)
    
    const targetTeam = teamStore.getTeamById(targetTeamId.value)
    MessagePlugin.success(`${selectedMember.value.player?.name} 已移动到 ${targetTeam?.name}`)
    showMemberAction.value = false
    await fetchTeamManagementUsers()
    if (currentRoundId.value) {
      await teamStore.fetchTeams(currentRoundId.value)
    }
  } catch (e: any) {
    MessagePlugin.error(e.message || '移动失败')
  }
}

// 初始化
onMounted(async () => {
  // 先获取赛季信息
  if (!seasonStore.season) {
    await seasonStore.fetchSeason()
  }

  await loadGroupingMode()

  if (currentRoundId.value) {
    // 加载玩家数据和队伍数据
    await Promise.all([
      fetchTeamManagementUsers(),
      teamStore.fetchTeams(currentRoundId.value),
      loadRoundSongs()
    ])

    // 如果 teams 为空，从 dataService 直接读取
    if (teamStore.teams.length === 0) {
      const dsData = dsGetTeams(currentRoundId.value)
      if (dsData.length > 0) {
        console.log('[AdminTeamView] 从 dataService 恢复队伍数据:', dsData.length, 'teams')
        teamStore.teams = dsData
      }
    }

    console.log('[AdminTeamView] 加载完成:', {
      roundId: currentRoundId.value,
      teams: teamStore.teams.length,
      players: playerStore.users.length
    })
  }
})

// 队长蛇形选人：双端实时同步（队长/管理员任一方选人后自动刷新）
useSfRefresh(() => {
  loadDraft()
  if (currentRoundId.value) teamStore.fetchTeams(currentRoundId.value)
}, '/teams/')
useSfRefresh(loadRoundSongs, /\/(?:teams|songs)\//)
</script>

<style lang="scss" scoped>
.admin-teams {
  background: var(--bg-primary);
  padding: 12px;
  min-height: 100%;
  padding-bottom: env(safe-area-inset-bottom, 20px);
}

// 统计卡片
.stats-section {
  display: flex;
  gap: 10px;
  margin-bottom: 12px;
}

.stat-card {
  flex: 1;
  background: var(--card-bg);
  border-radius: 10px;
  padding: 14px 12px;
  text-align: center;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);
  transition: transform 0.15s;

  &:active {
    transform: scale(0.97);
  }

  .stat-value {
    display: block;
    font-size: 22px;
    font-weight: 700;
    color: #0052d9;
    line-height: 1.2;
  }

  .stat-label {
    font-size: 11px;
    color: var(--text-tertiary);
    margin-top: 4px;
  }
}

// 操作按钮区
.action-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 12px;

  .t-button {
    width: 100%;
  }
}

.match-count {
  margin-left: 8px;
  font-size: 12px;
  opacity: 0.9;
}

// 区块头部
.section-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 14px;
  background: var(--card-bg);
  border-radius: 10px 10px 0 0;
  margin-bottom: 1px;

  .section-title {
    font-size: 15px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .section-count {
    font-size: 12px;
    color: var(--text-tertiary);
  }
}

// 未分配选手
.unassigned-section {
  background: var(--card-bg);
  border-radius: 10px;
  margin-bottom: 12px;
  overflow: hidden;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
}

.player-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 12px 14px;
}

.player-chip {
  display: flex;
  align-items: center;
  gap: 6px;
  background: linear-gradient(135deg, #f0f5ff 0%, #fff 100%);
  padding: 6px 12px;
  border-radius: 20px;
  cursor: pointer;
  transition: all 0.2s;
  border: 1px solid rgba(0, 82, 204, 0.08);

  &:active {
    transform: scale(0.95);
    background: var(--hover-bg);
  }

  .chip-avatar {
    font-size: 15px;
    width: 32px;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    overflow: hidden;

    img {
      width: 100%;
      height: 100%;
      border-radius: 50%;
      object-fit: cover;
    }
  }

  .chip-name {
    font-size: 12px;
    color: var(--text-primary);
    font-weight: 500;
  }
}

// 队伍列表
.teams-section {
  background: var(--card-bg);
  border-radius: 10px;
  overflow: hidden;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
}

.team-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px;
}

.team-card {
  background: linear-gradient(135deg, #fafafa 0%, #fff 100%);
  border-radius: 10px;
  padding: 14px;
  border: 1px solid var(--border-color);
  transition: all 0.2s;

  &:active {
    transform: scale(0.99);
  }

  &.locked {
    background: linear-gradient(135deg, #fff5f5 0%, #fff 100%);
    border-color: #fecaca;
  }
}

.team-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 12px;

  .team-name {
    font-size: 17px;
    font-weight: 700;
    color: var(--text-primary);
  }

  .team-meta {
    font-size: 12px;
    color: var(--text-tertiary);
  }
}

.captain-info {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: linear-gradient(135deg, #fff7e6 0%, #fff 100%);
  border-radius: 8px;
  margin-bottom: 12px;
  border: 1px solid rgba(255, 208, 168, 0.3);

  &.no-captain {
    background: var(--bg-primary);
    border-color: #e8e8e8;

    .captain-value {
      color: var(--text-tertiary);
    }
  }

  .captain-label {
    font-size: 11px;
    color: var(--text-tertiary);
  }

  .captain-value {
    font-size: 13px;
    font-weight: 600;
    color: #e34d59;
  }
}

.members-section {
  margin-bottom: 12px;
}

.members-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.member-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 8px;
  background: var(--card-bg);
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.2s;
  min-width: 60px;
  border: 1px solid rgba(0, 0, 0, 0.04);

  &:active {
    transform: scale(0.95);
  }

  &.captain {
    background: linear-gradient(135deg, #fff7e6 0%, #fff 100%);
    border: 1px solid #ffd0a8;
  }

  &.add-member {
    background: var(--bg-primary);
    border: 1px dashed var(--border-color);

    .add-icon {
      font-size: 20px;
      color: #0052d9;
    }

    .add-text {
      font-size: 10px;
      color: #0052d9;
    }
  }

  .member-avatar {
    font-size: 22px;
    width: 36px;
    height: 36px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    border-radius: 50%;
    overflow: hidden;

    img {
      width: 100%;
      height: 100%;
      border-radius: 50%;
      object-fit: cover;
    }
  }

  .member-name {
    font-size: 11px;
    color: var(--text-primary);
    text-align: center;
    max-width: 60px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .captain-badge {
    font-size: 9px;
    color: #e34d59;
    background: var(--card-bg);
    padding: 2px 6px;
    border-radius: 4px;
    font-weight: 600;
  }
}

.attr-section {
  display: flex;
  justify-content: space-around;
  padding: 12px 0;
  border-top: 1px solid var(--border-color);

  .attr-item {
    text-align: center;

    .attr-label {
      display: block;
      font-size: 10px;
      color: var(--text-tertiary);
      margin-bottom: 4px;
    }

    .attr-value {
      font-size: 15px;
      font-weight: 600;

      &.vocal { color: #e34d59; }
      &.dance { color: #00a870; }
      &.charm { color: #ed7b2f; }
    }
  }
}

.song-section {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  border-top: 1px solid var(--border-color);

  .song-label {
    font-size: 11px;
    color: var(--text-tertiary);
  }
}

.team-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
}

// 设置表单
// 添加成员表单
.add-member-form {
  .member-select-list {
    margin-top: 12px;
    max-height: 300px;
    overflow-y: auto;
  }

  .member-select-item {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px;
    cursor: pointer;
    transition: background 0.2s;
    border-radius: 8px;

    &:active {
      background: var(--bg-primary);
    }

    .member-avatar {
      font-size: 22px;
      width: 28px;
      height: 28px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;

      img {
        width: 100%;
        height: 100%;
        border-radius: 50%;
        object-fit: cover;
      }
    }

    .member-name {
      flex: 1;
      font-size: 13px;
      color: var(--text-primary);
    }
  }
}

// 选择队长/成员操作
.captain-select-list,
.captain-select-item {
  .captain-select-item {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px;
    cursor: pointer;
    border-radius: 8px;

    &:active {
      background: var(--bg-primary);
    }

    .member-avatar {
      font-size: 22px;
      width: 28px;
      height: 28px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;

      img {
        width: 100%;
        height: 100%;
        border-radius: 50%;
        object-fit: cover;
      }
    }

    .member-name {
      flex: 1;
      font-size: 13px;
      color: var(--text-primary);
    }
  }
}

.move-section {
  padding-top: 12px;

  .t-divider {
    margin: 12px 0;
  }

  .t-button {
    margin-top: 12px;
  }
}

// 选择歌曲
.song-select-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.song-select-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  background: var(--bg-primary);
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.2s;

  &:active {
    background: #eee;
    transform: scale(0.98);
  }

  .song-name {
    flex: 1;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .song-style {
    font-size: 11px;
    color: var(--text-tertiary);
  }
}

// 选手详情
.player-detail {
  padding: 8px 0;

  .detail-header {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 20px 0;
    border-bottom: 1px solid var(--border-color);
    margin-bottom: 16px;

    .detail-avatar {
      font-size: 48px;
      margin-bottom: 8px;
    }

    .detail-name {
      font-size: 18px;
      font-weight: 700;
      color: var(--text-primary);
    }
  }

  .detail-info {
    .info-item {
      display: flex;
      justify-content: space-between;
      padding: 8px 0;

      .info-label {
        color: var(--text-tertiary);
        font-size: 12px;
      }

      .info-value {
        font-weight: 500;
        font-size: 12px;
      }
    }
  }

  .detail-attrs {
    padding: 16px 0;
    border-top: 1px solid var(--border-color);

    .attr-bar-item {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 12px;

      span:first-child {
        width: 50px;
        font-size: 12px;
      }

      .attr-bar {
        flex: 1;
        height: 8px;
        background: var(--progress-bg);
        border-radius: 4px;
        overflow: hidden;

        .attr-bar-fill {
          height: 100%;
          border-radius: 4px;

          &.vocal { background: linear-gradient(90deg, #e34d59, #f78ba7); }
          &.dance { background: linear-gradient(90deg, #00a870, #8fd4a0); }
          &.charm { background: linear-gradient(90deg, #ed7b2f, #ffcbae); }
        }
      }

      span:last-child {
        width: 30px;
        text-align: right;
        font-weight: 600;
        font-size: 13px;
      }
    }
  }

  .detail-actions {
    padding-top: 16px;
    border-top: 1px solid var(--border-color);
  }
}

.no-data {
  text-align: center;
  padding: 24px;
  color: var(--text-muted);
  font-size: 13px;
}

// 空状态和加载
.empty-state,
.loading-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px 0;

  .empty-icon {
    font-size: 48px;
    margin-bottom: 12px;
  }

  .empty-text {
    font-size: 13px;
    color: var(--text-muted);
  }
}

// 移动端优化
@media (max-width: 480px) {
  .admin-teams {
    padding: 10px;
  }

  .stats-section {
    gap: 8px;
  }

  .stat-card {
    padding: 12px 8px;

    .stat-value {
      font-size: 18px;
    }

    .stat-label {
      font-size: 10px;
    }
  }

  .team-card {
    padding: 12px;
  }

  .team-header {
    .team-name {
      font-size: 15px;
    }
  }

  .member-item {
    min-width: 52px;
    padding: 6px;

    .member-avatar {
      font-size: 20px;
    }

    .member-name {
      font-size: 10px;
      max-width: 52px;
    }
  }
}

// 桌面端适配
@media (min-width: 768px) {
  .admin-teams {
    padding: 20px;
  }

  .stats-section {
    gap: 16px;
  }

  .stat-card {
    padding: 20px;

    .stat-value {
      font-size: 26px;
    }
  }

  .team-list {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (min-width: 1024px) {
  .team-list {
    grid-template-columns: repeat(3, 1fr);
  }
}

.free-song-assign {
  background: var(--card-bg, #fff);
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 16px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);

  .assign-hint {
    margin: 0 0 12px;
    font-size: 13px;
    color: var(--text-secondary, #666);
  }

  .assign-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .assign-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    background: var(--hover-bg, #f7f8fa);
    border-radius: 8px;

    .assign-index {
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: #3860df;
      color: #fff;
      font-size: 12px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .assign-song {
      font-size: 14px;
      font-weight: 600;
      min-width: 120px;
    }
    .assign-style {
      font-size: 12px;
      color: var(--text-tertiary, #999);
      flex: 1;
    }
    .assign-arrow {
      color: var(--text-tertiary, #999);
    }
  }
}

.draft-panel {
  background: var(--card-bg, #fff);
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 16px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);

  .draft-actions {
    display: flex;
    gap: 10px;
    margin-bottom: 10px;
  }

  .draft-current {
    font-size: 13px;
    color: var(--text-secondary, #666);
    margin-bottom: 8px;
  }

  .draft-pick-area {
    margin-bottom: 10px;

    .draft-pick-title {
      font-size: 12px;
      font-weight: 700;
      color: var(--text-secondary, #666);
      margin-bottom: 8px;
    }

    .draft-pick-chip {
      cursor: pointer;
      transition: all 0.15s;

      &:hover {
        border-color: #3860df;
        box-shadow: 0 0 8px rgba(102, 126, 234, 0.35);
      }

      &.disabled {
        pointer-events: none;
        opacity: 0.55;
      }
    }

    .draft-empty {
      font-size: 13px;
      color: var(--text-tertiary, #999);
      padding: 8px 0;
    }
  }

  .assign-hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-tertiary, #999);
  }
}
.team-directory, .focused-team { margin: 14px 0; }
.team-overview-strip { grid-template-columns: repeat(3,minmax(0,1fr)); }
.directory-table { min-width: 520px; }
.directory-table th[scope="row"] { width: 28%; }
.directory-table .round-inline-link { cursor: pointer; text-align: left; max-width: 100%; overflow-wrap: anywhere; }
.current-team-row { background: var(--surface-muted); }
.team-directory :deep(.t-pagination), .round-disclosure :deep(.t-pagination) { flex-wrap: wrap; gap: 8px; margin: 12px 0; }
.team-facts { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.25fr); gap: 12px; }
.team-fact { min-width: 0; padding: 12px; border: 1px solid var(--line); border-radius: 9px; }
.team-fact h3, .team-roster h3 { margin: 0 0 9px; font-size: .95rem; }
.team-averages { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 6px; margin: 0; }
.team-averages div { display: grid; justify-items: center; align-content: start; gap: 4px; min-width: 0; padding: 7px 2px; border-radius: 6px; background: var(--surface-muted); }
.team-averages dt { color: var(--ink-muted); font-size: .82rem; }
.team-averages dd { font-variant-numeric: tabular-nums; font-weight: 750; margin: 0; }
.team-roster { margin-top: 16px; }
.team-roster-grid { display: grid; grid-template-columns: repeat(auto-fill,minmax(min(100%,145px),1fr)); gap: 7px; }
.team-roster-person { display: flex; align-items: center; min-width: 0; gap: 6px; min-height: 38px; padding: 4px 7px; color: var(--ink); background: var(--surface); border: 1px solid var(--line); border-radius: 7px; text-align: left; cursor: pointer; }
.team-roster-person > span { min-width: 0; overflow-wrap: anywhere; }
.team-roster-person .team-roster-avatar { flex: 0 0 24px; width: 24px; height: 24px; background: var(--accent-soft); color: var(--accent); border-radius: 50%; overflow: hidden; }
.team-roster-person:hover { border-color: var(--accent); }
.unassigned-roster { padding-bottom: 12px; }
.team-rosters-grid { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,350px),1fr)); gap: 10px; }
.team-roster-summary { min-width: 0; padding: 12px; border: 1px solid var(--line); border-radius: 9px; }
.team-roster-summary header { display: flex; align-items: start; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.team-roster-summary h3 { margin: 0; font-size: .95rem; overflow-wrap: anywhere; }
.team-roster-summary p { margin: 3px 0 0; font-size: .82rem; }
.roster-quick-list { display: flex; flex-wrap: wrap; gap: 5px; }
.roster-name { min-width: 0; padding: 4px 7px; border: 1px solid var(--line); border-radius: 6px; color: var(--ink); background: var(--surface-muted); overflow-wrap: anywhere; text-align: left; cursor: pointer; }
.roster-name:hover, .roster-captain { color: var(--accent); border-color: var(--accent); }
.roster-captain small { margin-left: 3px; font-weight: 650; }
@media (max-width: 670px) { .team-facts { grid-template-columns: minmax(0,1fr); } }
</style>
