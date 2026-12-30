<script setup lang="ts">
import { computed, ref } from 'vue'
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import AppTabBar from '@/components/AppTabBar.vue'
import AppTopBar from '@/components/AppTopBar.vue'
import { getBowName, getFace } from '@/core/catalog'
import {
  formatAvg,
  formatDuration,
  formatMonthDay,
  formatMonthDayTime,
  formatPercent,
  formatTimeHM,
} from '@/core/format'
import {
  MATCH_GRACE_MS,
  formatMatchDateTime,
  formatPhaseLabel,
  resolveMatchPhase,
  type MatchPhase,
} from '@/core/match'
import { getSessionStats, sessionDisplayStatus } from '@/core/scoring'
import type { Session } from '@/core/types'
import { useOnlineStore } from '@/stores/online'
import { useSessionStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { openMatch, openNewSession, openOnlineHub, openResult, openScoring } from '@/utils/navigation'

type FilterKey = 'all' | 'active' | 'complete' | 'partial'
type DisplayStatus = 'active' | 'complete' | 'partial'
type RecordTab = 'training' | 'match'

interface HistoryItem {
  id: string
  name: string
  status: DisplayStatus
  statusLabel: string
  meta: string
  timeText: string
  scoreText: string
  scoreUnit: string
  recordedText: string
  avgText: string
  tenRateText: string
  durationText: string
  xCount: number
  isActive: boolean
  isOnline: boolean
}

interface MatchRecordItem {
  code: string
  title: string
  phaseLabel: string
  phaseTone: MatchPhase | 'unknown'
  meta: string
  timeText: string
  myScoreText: string
  myScoreNote: string
  peopleText: string
  isHost: boolean
  isEntry: boolean
  linkText: string
}

const sessionStore = useSessionStore()
const onlineStore = useOnlineStore()
const settingsStore = useSettingsStore()
const themeClass = computed(() => settingsStore.themeClass)
const activeFilter = ref<FilterKey>('all')
const activeTab = ref<RecordTab>('training')

// 比赛记录卡片上的阶段标签跟随当前时间变化（截止 / 宽限期结束后无需刷新页面）。
const nowMs = ref(Date.now())
let tickTimer: ReturnType<typeof setInterval> | null = null

function startTick() {
  if (tickTimer) clearInterval(tickTimer)
  tickTimer = setInterval(() => {
    nowMs.value = Date.now()
  }, 1000)
}

function stopTick() {
  if (tickTimer) {
    clearInterval(tickTimer)
    tickTimer = null
  }
}

onShow(() => {
  settingsStore.load()
  onlineStore.ensureLoaded()
  nowMs.value = Date.now()
  startTick()
  void sessionStore.ensureReady()
})

onHide(() => {
  stopTick()
})

onUnload(() => {
  stopTick()
})

function isOnlineSession(session: Session): boolean {
  return Boolean(session.online || onlineStore.sessionMeta(session.id))
}

/** 训练记录只列本地训练；线上赛成绩单独归档在「比赛记录」。 */
const trainingSessions = computed(() =>
  sessionStore.visibleSessions.filter((session) => !isOnlineSession(session)),
)
const matchLinks = computed(() => onlineStore.knownMatches)

const statusOf = (session: Session): DisplayStatus => sessionDisplayStatus(session)

const filterDefs: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'active', label: '进行中' },
  { key: 'complete', label: '已完成' },
  { key: 'partial', label: '提前结束' },
]

const filterChips = computed(() => {
  const counts: Record<FilterKey, number> = { all: 0, active: 0, complete: 0, partial: 0 }
  for (const session of trainingSessions.value) {
    counts.all += 1
    counts[statusOf(session)] += 1
  }
  return filterDefs.map((def) => ({ ...def, count: counts[def.key] }))
})

const filteredSessions = computed(() => {
  const list = trainingSessions.value
  if (activeFilter.value === 'all') return list
  return list.filter((session) => statusOf(session) === activeFilter.value)
})

const items = computed<HistoryItem[]>(() =>
  filteredSessions.value.map((session) => {
    const stats = getSessionStats(session)
    const status = statusOf(session)
    const face = getFace(session.config.faceId)
    return {
      id: session.id,
      name: session.config.name,
      status,
      statusLabel: status === 'active' ? '进行中' : status === 'complete' ? '已完成' : '提前结束',
      meta: `${session.config.distanceM}m · ${face.shortName} · ${session.config.endsCount} 组 × ${session.config.arrowsPerEnd} 箭`,
      timeText:
        status === 'active'
          ? `${formatMonthDay(session.createdAt)} ${formatTimeHM(session.createdAt)} 开始`
          : formatMonthDayTime(session.finishedAt ?? session.updatedAt),
      scoreText: String(stats.totalScore),
      scoreUnit: '环',
      recordedText: `${stats.recordedArrows}/${stats.plannedArrows} 箭`,
      avgText: stats.recordedArrows > 0 ? formatAvg(stats.averageArrow) : '—',
      tenRateText: stats.recordedArrows > 0 ? formatPercent(stats.tenPlusRate, 0) : '—',
      durationText: formatDuration(session.createdAt, session.finishedAt),
      xCount: stats.xCount,
      isActive: status === 'active',
      isOnline: false,
    }
  }),
)

function resolveGraceMs(closesAt: string, graceEndsAt: string): number {
  const diff = Date.parse(graceEndsAt) - Date.parse(closesAt)
  return Number.isFinite(diff) && diff >= 0 ? diff : MATCH_GRACE_MS
}

const matchItems = computed<MatchRecordItem[]>(() => {
  const now = nowMs.value
  return matchLinks.value.map((link) => {
    const snap = link.snapshot
    let phaseTone: MatchPhase | 'unknown' = 'unknown'
    let phaseLabel = '状态待刷新'
    if (snap) {
      phaseTone = resolveMatchPhase(snap, now, resolveGraceMs(snap.closesAt, snap.graceEndsAt))
      phaseLabel = formatPhaseLabel(phaseTone)
    }
    const title = snap?.title ?? `比赛 ${link.code}`
    const meta = snap
      ? `${getBowName(snap.config.bowType)} · ${snap.config.distanceM}m · ${getFace(snap.config.faceId).shortName} · ${snap.config.endsCount} 组 × ${snap.config.arrowsPerEnd} 箭`
      : `赛事码 ${link.code} · 点击进入比赛详情刷新最新信息`
    const isHost = Boolean(link.hostToken)
    const isEntry = Boolean(link.entry)
    const session = link.entry?.sessionId
      ? sessionStore.visibleSessions.find((item) => item.id === link.entry?.sessionId)
      : undefined
    let myScoreText = '—'
    let myScoreNote = '仅主办'
    let linkText = '查看比赛详情 →'
    if (link.entry) {
      if (session) {
        const stats = getSessionStats(session)
        if (session.status === 'active') {
          const recorded = `已记 ${stats.recordedArrows}/${stats.plannedArrows} 箭`
          if (phaseTone === 'open' || phaseTone === 'grace' || phaseTone === 'unknown') {
            myScoreText = '进行中'
            myScoreNote =
              phaseTone === 'grace'
                ? `${recorded} · 宽限期内可补交`
                : phaseTone === 'unknown'
                  ? `${recorded} · 尚未提交`
                  : `${recorded} · 尚未提交，可在截止前提交`
            linkText = '进入比赛 →'
          } else {
            // 比赛已结束 / 已公布 / 已取消：本机只记了部分箭，不能再提交，避免误显示“进行中”。
            myScoreText = '未提交'
            myScoreNote =
              phaseTone === 'cancelled'
                ? `${recorded} · 比赛已取消`
                : phaseTone === 'published'
                  ? `${recorded} · 最终榜已公布`
                  : phaseTone === 'upcoming'
                    ? `${recorded} · 比赛尚未开始`
                    : `${recorded} · 已截止，无法提交`
            linkText = '查看比赛 →'
          }
        } else if (stats.isComplete) {
          myScoreText = `${stats.totalScore} 环`
          myScoreNote = `X ${stats.xCount} · 10+ ${stats.tenCount}`
        } else {
          myScoreText = `${stats.totalScore} 环`
          myScoreNote = '本机提前结束，未提交'
        }
      } else {
        myScoreText = '未记分'
        myScoreNote = '尚未开始记分'
      }
    }
    const timeText = snap
      ? `截止 ${formatMatchDateTime(snap.closesAt)} · 已交 ${snap.submissionCount} 份`
      : `赛事码 ${link.code}`
    return {
      code: link.code,
      title,
      phaseLabel,
      phaseTone,
      meta,
      timeText,
      myScoreText,
      myScoreNote,
      peopleText: snap ? `${snap.participantCount}/${snap.participantLimit}` : '—',
      isHost,
      isEntry,
      linkText,
    }
  })
})

const tabs = computed(() => [
  { key: 'training' as const, label: '训练记录', count: trainingSessions.value.length },
  { key: 'match' as const, label: '比赛记录', count: matchLinks.value.length },
])

const headSub = computed(() =>
  activeTab.value === 'training'
    ? `共 ${trainingSessions.value.length} 场训练，全部只保存在这台设备`
    : `共 ${matchLinks.value.length} 场比赛，主办与参加过的比赛单独归档`,
)

function setTab(key: RecordTab) {
  activeTab.value = key
}

function handleItem(item: HistoryItem) {
  if (item.isActive) openScoring(item.id)
  else openResult(item.id)
}

function handleMatch(item: MatchRecordItem) {
  openMatch(item.code)
}

function handleNew() {
  if (activeTab.value === 'match') openOnlineHub()
  else openNewSession()
}

function handleOnline() {
  openOnlineHub()
}

function setFilter(key: FilterKey) {
  activeFilter.value = key
}
</script>

<template>
  <view class="page history-page" :class="themeClass">
    <AppTopBar title="记录" :back="false">
      <template #right>
        <view class="topbar-text-btn" @tap="handleNew">
          {{ activeTab === 'match' ? '线上赛' : '新建' }}
        </view>
      </template>
    </AppTopBar>

    <view class="page-shell tab-page history-shell">
      <view class="history-head">
        <view class="history-head-copy">
          <text class="history-title serif">每一场，都算数</text>
          <text class="history-sub">{{ headSub }}</text>
        </view>
        <view class="history-new" @tap="handleNew">
          <text class="history-new-plus">＋</text>
          <text>{{ activeTab === 'match' ? '线上赛' : '新训练' }}</text>
        </view>
      </view>

      <view class="record-tabs" role="tablist">
        <view
          v-for="tab in tabs"
          :key="tab.key"
          class="record-tab"
          :class="{ 'is-active': activeTab === tab.key }"
          :data-tab="tab.key"
          role="tab"
          @tap="setTab(tab.key)"
        >
          <text class="record-tab-label">{{ tab.label }}</text>
          <text class="record-tab-count num">{{ tab.count }}</text>
        </view>
      </view>

      <template v-if="activeTab === 'training'">
        <view class="chip-row history-filters">
          <view
            v-for="chip in filterChips"
            :key="chip.key"
            class="chip history-chip"
            :class="{ 'is-active': activeFilter === chip.key }"
            @tap="setFilter(chip.key)"
          >
            <text>{{ chip.label }}</text>
            <text class="history-chip-count num">{{ chip.count }}</text>
          </view>
        </view>

        <view v-if="items.length" class="history-list">
          <view
            v-for="item in items"
            :key="item.id"
            class="history-card card"
            :class="{ 'is-active-card': item.isActive }"
            @tap="handleItem(item)"
          >
            <view class="history-card-top">
              <view class="history-card-title-wrap">
                <text class="history-card-name">{{ item.name }}</text>
                <text class="status-pill" :class="'status-pill--' + item.status">
                  {{ item.statusLabel }}
                </text>
              </view>
              <view class="history-card-score">
                <text class="history-card-score-value num">{{ item.scoreText }}</text>
                <text class="history-card-score-unit">{{ item.scoreUnit }}</text>
              </view>
            </view>

            <text class="history-card-meta">{{ item.meta }}</text>

            <view class="history-card-stats">
              <view class="history-stat">
                <text class="history-stat-value num">{{ item.recordedText }}</text>
                <text class="history-stat-label">已记录</text>
              </view>
              <view class="history-stat">
                <text class="history-stat-value num">{{ item.avgText }}</text>
                <text class="history-stat-label">平均箭值</text>
              </view>
              <view class="history-stat">
                <text class="history-stat-value num">{{ item.tenRateText }}</text>
                <text class="history-stat-label">10+ 率</text>
              </view>
              <view class="history-stat">
                <text class="history-stat-value num">{{ item.xCount }}</text>
                <text class="history-stat-label">X 数</text>
              </view>
            </view>

            <view class="history-card-foot">
              <text class="history-card-time">
                {{ item.timeText }}
                <text v-if="item.status !== 'active'"> · {{ item.durationText }}</text>
              </text>
              <text class="history-card-link">{{ item.isActive ? '继续记分 →' : '查看成绩单 →' }}</text>
            </view>
          </view>
        </view>

        <view v-else class="history-empty card">
          <view class="history-empty-target target-face"></view>
          <text class="history-empty-title serif">
            {{ trainingSessions.length === 0 ? '还没有训练记录' : '这个筛选下暂无记录' }}
          </text>
          <text class="history-empty-desc">
            {{
              trainingSessions.length === 0
                ? '完成第一场训练后，成绩会自动保存在这里，并生成趋势与个人最佳。线上赛成绩单独归在「比赛记录」。'
                : '换个筛选条件看看，或开始一场新的训练。'
            }}
          </text>
          <button class="btn btn-primary btn-sm history-empty-btn" @tap="handleNew">
            <text>开始训练</text>
            <text class="arrow-right">→</text>
          </button>
        </view>
      </template>

      <template v-else>
        <view v-if="matchItems.length" class="history-list match-record-list">
          <view
            v-for="item in matchItems"
            :key="item.code"
            class="match-record card"
            @tap="handleMatch(item)"
          >
            <view class="match-record-top">
              <view class="match-record-title-wrap">
                <text class="match-record-name">{{ item.title }}</text>
                <text v-if="item.isHost" class="match-role-tag match-role-tag--host">主办</text>
                <text v-if="item.isEntry" class="match-role-tag match-role-tag--entry">参赛</text>
              </view>
              <text class="match-phase-pill" :class="'match-phase-pill--' + item.phaseTone">
                {{ item.phaseLabel }}
              </text>
            </view>

            <text class="match-record-meta">{{ item.meta }}</text>

            <view class="history-card-stats match-record-stats">
              <view class="history-stat">
                <text class="history-stat-value num match-record-score">{{ item.myScoreText }}</text>
                <text class="history-stat-label">我的成绩</text>
              </view>
              <view class="history-stat match-record-stat-wide">
                <text class="history-stat-value num match-record-people">{{ item.peopleText }}</text>
                <text class="history-stat-label">参赛 / 上限</text>
              </view>
              <view class="history-stat">
                <text class="history-stat-value num match-record-code">{{ item.code }}</text>
                <text class="history-stat-label">赛事码</text>
              </view>
            </view>

            <text class="match-record-note">{{ item.myScoreNote }}</text>

            <view class="history-card-foot">
              <text class="history-card-time">{{ item.timeText }}</text>
              <text class="history-card-link">{{ item.linkText }}</text>
            </view>
          </view>
        </view>

        <view v-else class="history-empty match-empty card">
          <view class="history-empty-target target-face"></view>
          <text class="history-empty-title serif">还没有比赛记录</text>
          <text class="history-empty-desc">
            创建一场比赛或用赛事码参加线上赛，主办与参赛记录会单独保存在这里；训练成绩与比赛成绩不再混在一起。
          </text>
          <button class="btn btn-primary btn-sm history-empty-btn match-empty-btn" @tap="handleOnline">
            <text>去线上赛</text>
            <text class="arrow-right">→</text>
          </button>
        </view>
      </template>
    </view>

    <AppTabBar active="history" />
  </view>
</template>

<style scoped>
.history-shell {
  padding-top: 14px;
}

.history-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.history-head-copy {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.history-title {
  color: var(--ink);
  font-size: 25px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: 0.02em;
}

.history-sub {
  margin-top: 5px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.5;
}

.history-new {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 42px;
  padding: 0 14px 0 10px;
  border-radius: 14px;
  background-color: var(--brand);
  color: var(--on-brand);
  font-size: 13px;
  font-weight: 650;
  white-space: nowrap;
  cursor: pointer;
  box-shadow: 0 8px 18px rgba(23, 63, 53, 0.18);
}

.history-new:active {
  transform: scale(0.95);
}

.history-new-plus {
  font-size: 17px;
  line-height: 1;
}

.record-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin-top: 14px;
  padding: 4px;
  border-radius: 16px;
  background-color: var(--surface-3);
}

.record-tab {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 38px;
  border-radius: 12px;
  color: var(--muted);
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;
}

.record-tab.is-active {
  background-color: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow-soft);
}

.record-tab-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background-color: var(--surface-3);
  color: var(--muted);
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  box-sizing: border-box;
}

.record-tab.is-active .record-tab-count {
  background-color: var(--brand-soft);
  color: var(--brand);
}

.history-filters {
  margin-top: 12px;
  flex-wrap: nowrap;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: none;
}

.history-filters::-webkit-scrollbar {
  display: none;
}

.history-chip {
  flex: 0 0 auto;
  gap: 6px;
  min-height: 38px;
  padding: 0 13px;
  border-radius: 12px;
  font-size: 13px;
}

.history-chip-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background-color: var(--surface-3);
  color: var(--muted);
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  box-sizing: border-box;
}

.history-chip.is-active .history-chip-count {
  background-color: rgba(255, 255, 255, 0.18);
  color: var(--on-brand);
}

.history-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 14px;
}

.history-card {
  padding: 15px 16px 13px;
  border-radius: 22px;
  cursor: pointer;
  transition: transform 0.12s ease;
}

.history-card:active {
  transform: scale(0.988);
}

.history-card.is-active-card {
  border-color: var(--gold);
}

.history-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.history-card-title-wrap {
  flex: 1;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  padding-top: 2px;
}

.history-card-name {
  max-width: 100%;
  overflow: hidden;
  color: var(--ink);
  font-size: 16px;
  font-weight: 700;
  line-height: 1.35;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.history-card-score {
  flex: 0 0 auto;
  display: flex;
  align-items: baseline;
  gap: 2px;
}

.history-card-score-value {
  color: var(--ink);
  font-size: 30px;
  font-weight: 700;
  line-height: 1;
}

.history-card-score-unit {
  color: var(--muted);
  font-size: 11px;
}

.history-card-meta {
  display: block;
  margin-top: 5px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.5;
}

.history-card-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  margin-top: 11px;
  padding: 9px 10px;
  border-radius: 14px;
  background-color: var(--surface-2);
}

.history-stat {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.history-stat-value {
  overflow: hidden;
  color: var(--ink);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.25;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.history-stat-label {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.2;
  white-space: nowrap;
}

.history-card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 11px;
}

.history-card-time {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--faint);
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.history-card-link {
  flex: 0 0 auto;
  color: var(--brand);
  font-size: 12px;
  font-weight: 650;
  white-space: nowrap;
}

.history-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-top: 18px;
  padding: 34px 24px 30px;
  border-radius: 24px;
  text-align: center;
}

.history-empty-target {
  width: 86px;
  height: 86px;
  margin-bottom: 16px;
  opacity: 0.92;
}

.history-empty-title {
  color: var(--ink);
  font-size: 19px;
  font-weight: 700;
}

.history-empty-desc {
  max-width: 268px;
  margin-top: 8px;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.7;
}

.history-empty-btn {
  margin-top: 18px;
  min-width: 146px;
}

.match-record-list {
  margin-top: 14px;
}

.match-record {
  padding: 15px 16px 13px;
  border-radius: 22px;
  cursor: pointer;
  transition: transform 0.12s ease;
}

.match-record:active {
  transform: scale(0.988);
}

.match-record-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.match-record-title-wrap {
  flex: 1;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  padding-top: 1px;
}

.match-record-name {
  max-width: 100%;
  overflow: hidden;
  color: var(--ink);
  font-size: 16px;
  font-weight: 700;
  line-height: 1.35;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.match-role-tag {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.04em;
  white-space: nowrap;
}

.match-role-tag--host {
  background-color: var(--brand-soft);
  color: var(--brand);
}

.match-role-tag--entry {
  background-color: var(--gold-soft);
  color: var(--gold-deep);
}

.match-phase-pill {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 9px;
  border-radius: 999px;
  background-color: var(--surface-3);
  color: var(--muted);
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
}

.match-phase-pill--open {
  background-color: var(--brand-soft);
  color: var(--brand);
}

.match-phase-pill--upcoming,
.match-phase-pill--grace {
  background-color: var(--gold-soft);
  color: var(--gold-deep);
}

.match-phase-pill--closed,
.match-phase-pill--cancelled {
  background-color: var(--coral-soft);
  color: var(--danger);
}

.match-phase-pill--published {
  background-color: var(--brand);
  color: var(--on-brand);
}

.match-record-meta {
  display: block;
  margin-top: 6px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.5;
}

.match-record-stats {
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.95fr) minmax(0, 0.9fr);
}

.match-record-score {
  color: var(--brand);
}

.match-record-note {
  display: block;
  margin-top: 7px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.45;
}

.theme-contrast .history-card,
.theme-contrast .match-record {
  border-width: 2px;
  border-color: #000000;
  box-shadow: none;
}

.theme-contrast .record-tab.is-active {
  border: 2px solid #000000;
  box-shadow: none;
}

.theme-contrast .match-role-tag,
.theme-contrast .match-phase-pill {
  border: 1px solid #000000;
}
</style>
