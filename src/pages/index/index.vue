<script setup lang="ts">
import { computed } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import AppTabBar from '@/components/AppTabBar.vue'
import { getBowName, getFace } from '@/core/catalog'
import { formatAvg, formatMonthDay, formatPercent, formatWeekday, greetingByHour } from '@/core/format'
import { describeRhythmSettings } from '@/core/rhythm'
import { getSessionStats } from '@/core/scoring'
import { aggregateStats } from '@/core/stats'
import { useCounterStore } from '@/stores/counter'
import { useOnlineStore } from '@/stores/online'
import { useRhythmStore } from '@/stores/rhythm'
import { useSessionStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import {
  goHistory,
  openCounter,
  openNewSession,
  openOnlineHub,
  openResult,
  openRhythm,
  openScoring,
} from '@/utils/navigation'

type DisplayStatus = 'active' | 'complete' | 'partial'

interface RecentItem {
  id: string
  name: string
  day: string
  month: string
  meta: string
  scoreText: string
  scoreLabel: string
  status: DisplayStatus
  statusLabel: string
  isActive: boolean
  isOnline: boolean
  recordedText: string
}

const sessionStore = useSessionStore()
const settingsStore = useSettingsStore()
const counterStore = useCounterStore()
const onlineStore = useOnlineStore()
const rhythmStore = useRhythmStore()
const themeClass = computed(() => settingsStore.themeClass)

const now = new Date()
const greeting = greetingByHour(now.getHours())
const weekday = formatWeekday(now)
const dateLabel = formatMonthDay(now)

onShow(() => {
  settingsStore.load()
  counterStore.load()
  rhythmStore.load()
  onlineStore.ensureLoaded()
  void sessionStore.ensureReady()
})

const counterDesc = computed(() => {
  if (counterStore.groups > 0) {
    const arrows = counterStore.groups * counterStore.arrowsPerEnd
    return `本次已计 ${counterStore.groups} 组（${arrows} 箭）· 点此继续`
  }
  if (counterStore.records.length > 0) {
    return `日常训练量 · 已保存 ${counterStore.records.length} 轮 · 不计环数`
  }
  return `日常训练量 · 每组 ${counterStore.arrowsPerEnd} 箭 · 不计环数`
})

const rhythmDesc = computed(
  () =>
    `${describeRhythmSettings({
      mode: rhythmStore.mode,
      intervalPresetId: rhythmStore.intervalPresetId,
      intervalSec: rhythmStore.intervalSec,
      phasePresetId: rhythmStore.phasePresetId,
      phaseSeconds: rhythmStore.phaseSeconds,
      betweenSec: rhythmStore.betweenSec,
      restPresetId: rhythmStore.restPresetId,
      restSec: rhythmStore.restSec,
      soundEnabled: rhythmStore.soundEnabled,
    })} · 不计环数`,
)

const activeSession = computed(() => sessionStore.activeSession)
const activeStats = computed(() =>
  activeSession.value ? getSessionStats(activeSession.value) : null,
)
const activeProgress = computed(() => {
  const stats = activeStats.value
  if (!stats || stats.plannedArrows <= 0) return 0
  return Math.min(100, Math.round((stats.recordedArrows / stats.plannedArrows) * 100))
})

const overview = computed(() => aggregateStats(sessionStore.countedSessions))
const overviewCards = computed(() => {
  const stats = overview.value
  const hasData = stats.arrowCount > 0
  return [
    { label: '训练次数', value: String(stats.sessionCount), unit: '次', accent: false },
    { label: '累计箭数', value: String(stats.arrowCount), unit: '箭', accent: false },
    { label: '平均箭值', value: hasData ? formatAvg(stats.averageArrow) : '—', unit: hasData ? '环' : '', accent: true },
    { label: '10+ 命中率', value: hasData ? formatPercent(stats.tenPlusRate) : '—', unit: '', accent: false },
  ]
})

const recentSessions = computed<RecentItem[]>(() =>
  sessionStore.visibleSessions.slice(0, 3).map((session) => {
    const stats = getSessionStats(session)
    const status: DisplayStatus =
      session.status === 'active' ? 'active' : stats.isComplete ? 'complete' : 'partial'
    const created = new Date(session.createdAt)
    return {
      id: session.id,
      name: session.config.name,
      day: String(created.getDate()).padStart(2, '0'),
      month: `${created.getMonth() + 1}月`,
      meta: `${getBowName(session.config.bowType)} · ${session.config.distanceM}m · ${getFace(session.config.faceId).shortName}`,
      scoreText: String(stats.totalScore),
      scoreLabel: status === 'active' ? '当前环数' : '总环数',
      status,
      statusLabel: status === 'active' ? '进行中' : status === 'complete' ? '已完成' : '提前结束',
      isActive: status === 'active',
      isOnline: Boolean(session.online || onlineStore.sessionMeta(session.id)),
      recordedText:
        status === 'active'
          ? `已记 ${stats.recordedArrows} / ${stats.plannedArrows} 箭`
          : `已记满 ${stats.completedEnds} 组 · 共 ${stats.recordedArrows} 箭`,
    }
  }),
)

function handlePrimary() {
  if (activeSession.value) openScoring(activeSession.value.id)
  else openNewSession()
}

function handleNew() {
  openNewSession()
}

function handleRecent(item: RecentItem) {
  if (item.isActive) openScoring(item.id)
  else openResult(item.id)
}

function handleCounter() {
  openCounter()
}

function handleRhythm() {
  openRhythm()
}

function handleOnline() {
  openOnlineHub()
}
</script>

<template>
  <view class="page home-page" :class="themeClass">
    <view class="home-top">
      <view class="page-shell home-head">
        <view class="brand">
          <view class="brand-mark target-face"></view>
          <view class="brand-copy">
            <text class="brand-name serif">十环记</text>
            <text class="brand-en">ARCHERY LOG</text>
          </view>
        </view>
        <view class="date-pill">
          <text class="date-main num">{{ dateLabel }}</text>
          <text class="date-weekday">{{ weekday }}</text>
        </view>
      </view>
    </view>

    <view class="page-shell tab-page">
      <view class="hero-card rise-in">
        <view class="hero-target target-face"></view>
        <view class="hero-arrow"></view>
        <view class="hero-content">
          <text class="hero-eyebrow">{{ greeting }} · 每一次撒放都算数</text>
          <text class="hero-title serif">{{ activeSession ? '继续这一场' : '稳住这一箭' }}</text>
          <text v-if="!activeSession" class="hero-desc">选一个模板，记录今天的第一组箭。</text>
          <text v-else class="hero-desc">
            {{ activeSession.config.name }} · 已记 {{ activeStats?.recordedArrows }} /
            {{ activeStats?.plannedArrows }} 箭
          </text>
          <view v-if="activeSession" class="hero-progress">
            <view class="hero-progress-fill" :style="{ width: activeProgress + '%' }"></view>
          </view>
          <view class="hero-actions">
            <button class="btn btn-gold hero-btn" @tap="handlePrimary">
              <text>{{ activeSession ? '继续训练' : '开始训练' }}</text>
              <text class="arrow-right">→</text>
            </button>
            <view v-if="activeSession" class="hero-secondary" @tap="handleNew">新建训练</view>
          </view>
        </view>
      </view>

      <view v-if="sessionStore.saveError" class="storage-note rise-in">
        <text class="storage-note-dot"></text>
        <text class="storage-note-text">{{ sessionStore.saveError }}</text>
      </view>

      <view
        class="tool-card counter-card rise-in rise-in-1"
        role="button"
        aria-label="打开计数器"
        @tap="handleCounter"
      >
        <view class="tool-icon">
          <text class="tool-icon-text num">+1</text>
        </view>
        <view class="tool-main">
          <text class="tool-title">计数器</text>
          <text class="tool-desc">{{ counterDesc }}</text>
        </view>
        <text class="tool-arrow">→</text>
      </view>

      <view
        class="tool-card rhythm-card rise-in rise-in-1"
        role="button"
        aria-label="打开节奏训练"
        @tap="handleRhythm"
      >
        <view class="tool-icon rhythm-icon">
          <text class="rhythm-icon-text">拍</text>
        </view>
        <view class="tool-main">
          <text class="tool-title">节奏训练</text>
          <text class="tool-desc">{{ rhythmDesc }}</text>
        </view>
        <text class="tool-arrow">→</text>
      </view>

      <view
        class="tool-card online-card rise-in rise-in-2"
        role="button"
        aria-label="打开线上赛"
        @tap="handleOnline"
      >
        <view class="tool-icon online-icon">
          <text class="online-icon-text">赛</text>
        </view>
        <view class="tool-main">
          <view class="online-title-row">
            <text class="tool-title">线上赛</text>
            <text class="online-beta">异步限时</text>
          </view>
          <text class="tool-desc">用赛事码参赛 · 服务端校验排名 · 主办方复核公布</text>
        </view>
        <text class="tool-arrow">→</text>
      </view>

      <view class="section rise-in rise-in-1">
        <view class="section-head">
          <text class="section-title">训练速览</text>
          <text class="section-sub">仅统计完整完成的训练</text>
        </view>
        <view class="overview-grid">
          <view v-for="card in overviewCards" :key="card.label" class="overview-card card">
            <text class="overview-label">{{ card.label }}</text>
            <view class="overview-value-row">
              <text class="overview-value num" :class="{ 'is-accent': card.accent }">
                {{ card.value }}
              </text>
              <text v-if="card.unit" class="overview-unit">{{ card.unit }}</text>
            </view>
          </view>
        </view>
      </view>

      <view class="section rise-in rise-in-2">
        <view class="section-head">
          <text class="section-title">最近训练</text>
          <text v-if="recentSessions.length" class="section-link" @tap="goHistory">
            全部记录 →
          </text>
        </view>

        <view v-if="recentSessions.length" class="recent-list">
          <view
            v-for="item in recentSessions"
            :key="item.id"
            class="session-row card"
            @tap="handleRecent(item)"
          >
            <view class="date-badge" :class="{ 'is-active': item.isActive }">
              <text class="date-day num">{{ item.day }}</text>
              <text class="date-month">{{ item.month }}</text>
            </view>
            <view class="session-main">
              <view class="session-name-row">
                <text class="session-name">{{ item.name }}</text>
                <text v-if="item.isOnline" class="online-mini-tag">线上赛</text>
                <text class="status-pill" :class="'status-pill--' + item.status">
                  {{ item.statusLabel }}
                </text>
              </view>
              <text class="session-meta">{{ item.meta }}</text>
              <text class="session-foot">{{ item.recordedText }}</text>
            </view>
            <view class="session-score">
              <text class="session-score-value num">{{ item.scoreText }}</text>
              <text class="session-score-label">{{ item.scoreLabel }}</text>
            </view>
          </view>
        </view>

        <view v-else class="empty-card card">
          <view class="empty-target target-face"></view>
          <text class="empty-title serif">从第一组开始</text>
          <text class="empty-desc">还没有训练记录。选好距离与靶面，逐箭记下你的成绩。</text>
          <view class="empty-steps">
            <view class="empty-step">
              <text class="empty-step-num num">01</text>
              <text class="empty-step-text">选模板</text>
            </view>
            <view class="empty-step-line"></view>
            <view class="empty-step">
              <text class="empty-step-num num">02</text>
              <text class="empty-step-text">逐箭记分</text>
            </view>
            <view class="empty-step-line"></view>
            <view class="empty-step">
              <text class="empty-step-num num">03</text>
              <text class="empty-step-text">查看趋势</text>
            </view>
          </view>
        </view>
      </view>

      <view class="home-foot">
        <text>训练数据只保存在这台设备并支持离线使用 · 线上赛需连接比赛服务</text>
      </view>
    </view>

    <AppTabBar active="home" />
  </view>
</template>

<style scoped>
.home-top {
  padding-top: calc(14px + env(safe-area-inset-top));
}

.home-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 4px;
  padding-bottom: 16px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.brand-mark {
  width: 36px;
  height: 36px;
}

.brand-copy {
  display: flex;
  flex-direction: column;
  line-height: 1;
}

.brand-name {
  color: var(--ink);
  font-size: 24px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.brand-en {
  margin-top: 5px;
  color: var(--muted);
  font-size: 8px;
  font-weight: 650;
  letter-spacing: 0.22em;
}

.date-pill {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background-color: var(--surface);
  color: var(--ink-2);
  font-size: 12px;
  white-space: nowrap;
}

.date-main {
  font-weight: 650;
}

.date-weekday {
  color: var(--muted);
}

.hero-card {
  position: relative;
  min-height: 238px;
  padding: 24px 22px 22px;
  overflow: hidden;
  border-radius: 28px;
  background: var(--hero-bg);
  color: var(--hero-ink);
  box-shadow: 0 22px 48px rgba(9, 28, 22, 0.24);
  box-sizing: border-box;
}

.hero-card::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  background: radial-gradient(circle at 86% 12%, rgba(255, 255, 255, 0.14), rgba(255, 255, 255, 0) 46%);
  pointer-events: none;
}

.hero-target {
  position: absolute;
  right: -26px;
  bottom: -14px;
  z-index: 1;
  width: 172px;
  height: 172px;
}

.hero-arrow {
  position: absolute;
  right: 58px;
  bottom: 70px;
  z-index: 2;
  width: 170px;
  height: 2px;
  transform-origin: 0 50%;
  transform: rotate(-35deg);
  pointer-events: none;
}

.hero-arrow::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 2px;
  border-radius: 2px;
  background: linear-gradient(to right, #f8f3e6, rgba(248, 243, 230, 0.55));
}

.hero-arrow::after {
  content: '';
  position: absolute;
  left: -1px;
  top: -5px;
  width: 0;
  height: 0;
  border-top: 5px solid transparent;
  border-bottom: 5px solid transparent;
  border-right: 8px solid #f8f3e6;
}

.hero-content {
  position: relative;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  max-width: 64%;
}

.hero-eyebrow {
  color: var(--hero-muted);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.08em;
}

.hero-title {
  margin-top: 12px;
  color: var(--hero-ink);
  font-size: 30px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: 0.03em;
}

.hero-desc {
  margin-top: 10px;
  color: var(--hero-muted);
  font-size: 13px;
  line-height: 1.65;
}

.hero-progress {
  width: 100%;
  max-width: 188px;
  height: 4px;
  margin-top: 12px;
  overflow: hidden;
  border-radius: 999px;
  background-color: var(--hero-line);
}

.hero-progress-fill {
  height: 100%;
  border-radius: inherit;
  background-color: var(--gold);
  transition: width 0.35s ease;
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  margin-top: 20px;
}

.hero-btn {
  height: 48px;
  padding: 0 20px;
  border-radius: 15px;
  font-size: 15px;
  box-shadow: 0 10px 24px rgba(5, 18, 13, 0.3);
}

.hero-secondary {
  padding: 9px 2px;
  border-bottom: 1px solid var(--hero-line);
  color: var(--hero-ink);
  font-size: 13px;
  font-weight: 600;
  opacity: 0.88;
  cursor: pointer;
}

.storage-note {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  padding: 10px 14px;
  border-radius: 14px;
  background-color: var(--coral-soft);
  color: var(--danger);
  font-size: 12px;
  line-height: 1.5;
}

.storage-note-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--danger);
}

.tool-card {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 14px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 20px;
  background-color: var(--surface);
  box-shadow: var(--shadow-soft);
  cursor: pointer;
  transition: transform 0.12s ease;
}

.tool-card:active {
  transform: scale(0.988);
}

.tool-icon {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background-color: var(--gold-soft);
}

.tool-icon-text {
  color: var(--gold-deep);
  font-size: 17px;
  font-weight: 700;
  line-height: 1;
}

.tool-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.tool-title {
  color: var(--ink);
  font-size: 14px;
  font-weight: 650;
  line-height: 1.35;
}

.tool-desc {
  overflow: hidden;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.45;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.tool-arrow {
  flex: 0 0 auto;
  color: var(--faint);
  font-size: 16px;
  font-weight: 600;
}

.overview-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.overview-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 15px 16px 14px;
  border-radius: 19px;
}

.overview-label {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.2;
}

.overview-value-row {
  display: flex;
  align-items: baseline;
  gap: 4px;
  min-width: 0;
}

.overview-value {
  color: var(--ink);
  font-size: 29px;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
}

.overview-value.is-accent {
  color: var(--gold-deep);
}

.overview-unit {
  color: var(--muted);
  font-size: 12px;
}

.recent-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.session-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px;
  border-radius: 20px;
  cursor: pointer;
  transition: transform 0.12s ease;
}

.session-row:active {
  transform: scale(0.988);
}

.date-badge {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 54px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background-color: var(--surface-2);
  line-height: 1;
}

.date-badge.is-active {
  border-color: transparent;
  background-color: var(--gold-soft);
}

.date-day {
  color: var(--ink);
  font-size: 21px;
  font-weight: 700;
}

.date-month {
  margin-top: 4px;
  color: var(--muted);
  font-size: 10px;
  letter-spacing: 0.04em;
}

.session-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.session-name-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.session-name {
  overflow: hidden;
  color: var(--ink);
  font-size: 15px;
  font-weight: 650;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.session-name-row .status-pill {
  flex: 0 0 auto;
}

.session-meta {
  margin-top: 4px;
  overflow: hidden;
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.session-foot {
  margin-top: 3px;
  color: var(--faint);
  font-size: 11px;
}

.session-score {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  text-align: right;
}

.session-score-value {
  color: var(--ink);
  font-size: 26px;
  font-weight: 700;
  line-height: 1;
}

.session-score-label {
  margin-top: 5px;
  color: var(--muted);
  font-size: 10px;
}

.empty-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 30px 22px 26px;
  text-align: center;
}

.empty-target {
  width: 82px;
  height: 82px;
  margin-bottom: 16px;
}

.empty-title {
  color: var(--ink);
  font-size: 21px;
  font-weight: 700;
}

.empty-desc {
  max-width: 272px;
  margin-top: 8px;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.7;
}

.empty-steps {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin-top: 20px;
}

.empty-step {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}

.empty-step-num {
  color: var(--gold-deep);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.empty-step-text {
  color: var(--ink-2);
  font-size: 12px;
}

.empty-step-line {
  width: 20px;
  height: 1px;
  margin-top: 2px;
  background-color: var(--line-strong);
}

.online-card,
.rhythm-card {
  margin-top: 10px;
}

.online-icon,
.rhythm-icon {
  background-color: var(--brand-soft);
}

.online-icon-text,
.rhythm-icon-text {
  color: var(--brand);
  font-size: 18px;
  font-weight: 700;
  line-height: 1;
}

.online-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.online-beta {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: 999px;
  background-color: var(--gold-soft);
  color: var(--gold-deep);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.online-mini-tag {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  background-color: var(--gold);
  color: #1a241e;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.04em;
  white-space: nowrap;
}

.home-foot {
  margin: 28px 0 4px;
  color: var(--faint);
  font-size: 11px;
  letter-spacing: 0.02em;
  text-align: center;
}

.theme-contrast .hero-card,
.theme-contrast .tool-card {
  border: 2px solid #000000;
  box-shadow: none;
}

@media (max-width: 359px) {
  .hero-card {
    padding: 20px 18px 18px;
  }

  .hero-title {
    font-size: 27px;
  }

  .hero-target {
    right: -34px;
    width: 156px;
    height: 156px;
  }

  .overview-value {
    font-size: 26px;
  }

  .online-beta {
    display: none;
  }

  .online-mini-tag {
    padding: 0 5px;
    font-size: 8px;
  }
}
</style>
