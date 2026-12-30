<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import AppDialog from '@/components/AppDialog.vue'
import AppTopBar from '@/components/AppTopBar.vue'
import { getFace } from '@/core/catalog'
import { describeConfig, getRingDistribution, getSessionStats } from '@/core/scoring'
import {
  formatAvg,
  formatDateTime,
  formatDuration,
  formatPercent,
} from '@/core/format'
import type { Session } from '@/core/types'
import { useOnlineStore } from '@/stores/online'
import { useSessionStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import {
  goHome,
  goHistory,
  openMatch,
  replaceWithNewSession,
  replaceWithScoring,
} from '@/utils/navigation'

interface EndRow {
  index: number
  arrows: { text: string; key: string; isX: boolean; isTen: boolean; isMiss: boolean; isEmpty: boolean }[]
  total: number
  recorded: number
  isComplete: boolean
  isBest: boolean
  partialTotal: number
}

interface RingRow {
  label: string
  count: number
  percent: number
  width: number
  isMiss: boolean
  isTen: boolean
}

const sessionId = ref('')
const fresh = ref(false)
const loaded = ref(false)
const showDeleteConfirm = ref(false)
const deleting = ref(false)

const sessionStore = useSessionStore()
const onlineStore = useOnlineStore()
const settingsStore = useSettingsStore()
const themeClass = computed(() => settingsStore.themeClass)

onLoad(async (options) => {
  settingsStore.load()
  onlineStore.ensureLoaded()
  sessionId.value = options?.id ? decodeURIComponent(String(options.id)) : ''
  fresh.value = String(options?.fresh ?? '') === '1'
  await sessionStore.ensureReady()
  loaded.value = true
})

onShow(() => {
  settingsStore.load()
})

const session = computed<Session | undefined>(() =>
  sessionId.value ? sessionStore.sessionById(sessionId.value) : undefined,
)
const stats = computed(() => (session.value ? getSessionStats(session.value) : null))

/** 本机记录关联的线上赛信息（被作废/重新提交前的旧记录也能通过 sessionLinks 追溯）。 */
const onlineMeta = computed<{ code: string; title: string } | null>(() => {
  const current = session.value
  if (!current) return null
  const fromStore = onlineStore.sessionMeta(current.id)
  if (fromStore) {
    return {
      code: fromStore.matchCode,
      title: current.online?.matchTitle || fromStore.title || current.config.name,
    }
  }
  if (current.online) {
    return {
      code: current.online.matchCode,
      title: current.online.matchTitle || current.config.name,
    }
  }
  return null
})

const deleteDialogMessage = computed(() =>
  onlineMeta.value
    ? '删除后只会移除本机训练记录，不会撤回已提交到比赛服务的成绩。确定删除吗？'
    : '删除后将不再出现在历史记录和统计里，且无法撤销。建议先在设置中导出备份。',
)

const displayStatus = computed<'active' | 'complete' | 'partial'>(() => {
  if (!session.value || !stats.value) return 'partial'
  if (session.value.status === 'active') return 'active'
  return stats.value.isComplete ? 'complete' : 'partial'
})

const statusLabel = computed(() => {
  if (displayStatus.value === 'active') return '进行中'
  if (displayStatus.value === 'complete') return '已完成'
  return '提前结束'
})

const metaText = computed(() => {
  if (!session.value) return ''
  return describeConfig(session.value.config).join(' · ')
})

const timeRangeText = computed(() => {
  if (!session.value) return ''
  const start = formatDateTime(session.value.createdAt)
  const end = session.value.finishedAt ? formatDateTime(session.value.finishedAt) : ''
  return end ? `${start} — ${end}` : `${start} 开始`
})

const durationText = computed(() => {
  if (!session.value) return ''
  return formatDuration(session.value.createdAt, session.value.finishedAt)
})

const scoredText = computed(() => {
  if (!session.value || !stats.value) return ''
  return `${stats.value.recordedArrows} / ${stats.value.plannedArrows} 箭`
})

/** 本次完整训练是否刷新了历史最佳平均箭值（只与之前计入统计的训练比较）。 */
const isNewPersonalBest = computed(() => {
  if (!fresh.value || !session.value || displayStatus.value !== 'complete' || !stats.value) return false
  const previous = sessionStore.countedSessions.filter((item) => item.id !== session.value?.id)
  if (previous.length === 0) return false
  const bestPrevious = Math.max(...previous.map((item) => getSessionStats(item).averageArrow))
  return stats.value.averageArrow > bestPrevious + 1e-9
})

const bannerText = computed(() => {
  if (displayStatus.value === 'active') return '这场训练还没有结束'
  if (displayStatus.value === 'partial') {
    return '提前结束 · 有未记满的组，保留成绩但不计入统计'
  }
  if (isNewPersonalBest.value) return '训练完成 · 刷新个人最佳平均箭值'
  return '训练完成 · 每一箭都已记录在案'
})

const ringRows = computed<RingRow[]>(() => {
  if (!session.value || !stats.value) return []
  const buckets = getRingDistribution(session.value)
  const recorded = stats.value.recordedArrows
  const maxCount = Math.max(1, ...buckets.map((bucket) => bucket.count))
  const topValue = getFace(session.value.config.faceId).allowedScores[0] ?? 10
  return buckets.map((bucket) => ({
    label: bucket.label,
    count: bucket.count,
    percent: recorded > 0 ? bucket.count / recorded : 0,
    width: recorded > 0 ? Math.round((bucket.count / maxCount) * 100) : 0,
    isMiss: bucket.isMiss,
    isTen: !bucket.isMiss && bucket.value === topValue,
  }))
})

const endRows = computed<EndRow[]>(() => {
  if (!session.value || !stats.value) return []
  const bestIndex = stats.value.bestEndIndex
  return session.value.ends.map((end, index) => {
    const endStat = stats.value!.endStats[index]
    const arrows = end.map((arrow) => {
      if (!arrow) {
        return { text: '·', key: 'empty', isX: false, isTen: false, isMiss: false, isEmpty: true }
      }
      return {
        text: arrow.isX ? 'X' : arrow.value === 0 ? 'M' : String(arrow.value),
        key: arrow.isX ? 'x' : arrow.value === 0 ? 'm' : String(arrow.value),
        isX: arrow.isX,
        isTen: arrow.value === getFace(session.value!.config.faceId).allowedScores[0] && !arrow.isX,
        isMiss: arrow.value === 0,
        isEmpty: false,
      }
    })
    return {
      index,
      arrows,
      total: endStat.total,
      recorded: endStat.recorded,
      isComplete: endStat.isComplete,
      isBest: stats.value!.completedEnds > 0 && index === bestIndex,
      partialTotal: endStat.total,
    }
  })
})

function handleBack() {
  if (getCurrentPages().length > 1) {
    uni.navigateBack({ delta: 1 })
  } else {
    goHome()
  }
}

function handleRepeat() {
  if (!session.value) return
  replaceWithNewSession(session.value.id)
}

function handleContinue() {
  if (!session.value) return
  replaceWithScoring(session.value.id)
}

function handleOpenMatch() {
  if (!onlineMeta.value) return
  openMatch(onlineMeta.value.code)
}

async function confirmDelete() {
  if (!session.value || deleting.value) return
  deleting.value = true
  try {
    const ok = await sessionStore.deleteSession(session.value.id)
    if (!ok) {
      uni.showToast({ title: '删除失败，请重试', icon: 'none' })
      return
    }
    showDeleteConfirm.value = false
    uni.showToast({ title: '记录已删除', icon: 'none' })
    goHistory()
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <view class="page result-page" :class="themeClass">
    <AppTopBar title="训练成绩单" :back="true" @back="handleBack" />

    <view v-if="!session" class="page-shell missing-wrap">
      <view v-if="!loaded" class="missing-card card">
        <text class="missing-title">正在读取成绩单…</text>
      </view>
      <view v-else class="missing-card card">
        <view class="missing-target target-face"></view>
        <text class="missing-title serif">没有找到这条训练</text>
        <text class="missing-desc">它可能已经被删除，或者链接不完整。</text>
        <button class="btn btn-primary btn-sm missing-btn" @tap="goHome">返回首页</button>
      </view>
    </view>

    <view v-if="session && stats" class="page-shell result-shell">
      <view v-if="fresh" class="result-banner rise-in" :class="'result-banner--' + displayStatus">
        <view class="result-banner-mark">
          <text v-if="displayStatus === 'complete'">✓</text>
          <text v-else>!</text>
        </view>
        <text class="result-banner-text">{{ bannerText }}</text>
      </view>

      <view v-if="onlineMeta" class="online-strip rise-in">
        <view class="online-strip-main">
          <view class="online-strip-head">
            <text class="online-strip-tag">线上赛</text>
            <text class="online-strip-title">{{ onlineMeta.title }}</text>
          </view>
          <text class="online-strip-desc">本机成绩单，比赛排名与榜单以比赛详情页为准</text>
        </view>
        <button class="btn btn-soft btn-sm online-strip-btn" @tap="handleOpenMatch">查看比赛详情</button>
      </view>

      <view class="hero-card rise-in">
        <view class="hero-top">
          <view class="hero-info">
            <view class="hero-name-row">
              <text v-if="onlineMeta" class="hero-online-tag">线上赛</text>
              <text class="hero-name serif">{{ session.config.name }}</text>
            </view>
            <text class="hero-meta">{{ metaText }}</text>
          </view>
          <text class="status-pill hero-pill" :class="'status-pill--' + displayStatus">
            {{ statusLabel }}
          </text>
        </view>

        <view class="hero-score-row">
          <view class="hero-score-main">
            <text class="hero-score-label">总环数</text>
            <view class="hero-score-value-row">
              <text class="hero-score-value num">{{ stats.totalScore }}</text>
              <text class="hero-score-unit">环</text>
            </view>
          </view>
          <view class="hero-score-side">
            <text class="hero-side-line">已记 {{ scoredText }}</text>
            <text class="hero-side-line">记满 {{ stats.completedEnds }} / {{ stats.plannedEnds }} 组</text>
            <text class="hero-side-line">用时 {{ durationText }}</text>
          </view>
        </view>

        <view class="hero-metrics">
          <view class="metric">
            <text class="metric-value num">{{ formatAvg(stats.averageArrow) }}</text>
            <text class="metric-label">平均箭值</text>
          </view>
          <view class="metric">
            <text class="metric-value num">{{ stats.xCount }}</text>
            <text class="metric-label">X 环</text>
          </view>
          <view class="metric">
            <text class="metric-value num">{{ stats.tenCount }}</text>
            <text class="metric-label">10+ 箭</text>
          </view>
          <view class="metric">
            <text class="metric-value num">{{ stats.recordedArrows ? formatPercent(stats.tenPlusRate) : '—' }}</text>
            <text class="metric-label">10+ 率</text>
          </view>
        </view>

        <view class="hero-foot">
          <text class="hero-time">{{ timeRangeText }}</text>
          <text v-if="stats.missCount > 0" class="hero-miss">脱靶 {{ stats.missCount }} 箭</text>
        </view>
      </view>

      <view v-if="displayStatus === 'partial'" class="notice-card rise-in rise-in-1">
        <text class="notice-mark">i</text>
        <text class="notice-text">
          这场训练有 {{ stats.plannedEnds - stats.completedEnds }} 组没有记满，成绩已保留，但不会计入统计、趋势和个人最佳。
        </text>
      </view>

      <view class="section rise-in rise-in-1">
        <view class="section-head">
          <text class="section-title">环值分布</text>
          <text class="section-sub">共 {{ stats.recordedArrows }} 箭 · 含 X 与脱靶</text>
        </view>
        <view class="ring-card card">
          <view v-for="row in ringRows" :key="row.label" class="ring-row">
            <text class="ring-label num" :class="{ 'is-top': row.isTen, 'is-miss': row.isMiss }">
              {{ row.label }}
            </text>
            <view class="ring-track">
              <view
                class="ring-bar"
                :class="{ 'ring-bar--top': row.isTen, 'ring-bar--miss': row.isMiss, 'is-zero': row.count === 0 }"
                :style="{ width: row.width + '%' }"
              ></view>
            </view>
            <text class="ring-count num">{{ row.count }}</text>
            <text class="ring-percent num">{{ stats.recordedArrows ? formatPercent(row.percent, 0) : '0%' }}</text>
          </view>
        </view>
      </view>

      <view class="section rise-in rise-in-2">
        <view class="section-head">
          <text class="section-title">逐组明细</text>
          <text class="section-sub">{{ stats.completedEnds }} / {{ stats.plannedEnds }} 组记满</text>
        </view>
        <view class="ends-card card">
          <view
            v-for="row in endRows"
            :key="row.index"
            class="end-row"
            :class="{ 'is-current': row.isComplete && row.isBest }"
          >
            <view class="end-row-head">
              <view class="end-no-wrap">
                <text class="end-no">第 {{ row.index + 1 }} 组</text>
                <text v-if="row.isComplete && row.isBest" class="end-best">最佳组</text>
                <text v-else-if="!row.isComplete && row.recorded > 0" class="end-incomplete">
                  未记满 {{ row.recorded }}/{{ row.arrows.length }}
                </text>
                <text v-else-if="row.recorded === 0" class="end-incomplete">未记录</text>
              </view>
              <view class="end-total-wrap">
                <text class="end-total num" :class="{ 'is-dim': row.recorded === 0 }">
                  {{ row.recorded === 0 ? '—' : row.total }}
                </text>
                <text class="end-total-unit">环</text>
              </view>
            </view>
            <view class="end-arrows">
              <view
                v-for="(arrow, arrowIndex) in row.arrows"
                :key="arrowIndex"
                class="end-arrow"
                :class="{
                  'is-x': arrow.isX,
                  'is-ten': arrow.isTen,
                  'is-miss': arrow.isMiss,
                  'is-empty': arrow.isEmpty,
                }"
              >
                <text class="end-arrow-text num">{{ arrow.text }}</text>
              </view>
            </view>
          </view>
        </view>
      </view>

      <view class="result-actions rise-in rise-in-3">
        <button v-if="displayStatus === 'active'" class="btn btn-primary btn-block" @tap="handleContinue">
          <text>{{ onlineMeta ? '继续比赛记分' : '继续记分' }}</text>
          <text class="arrow-right">→</text>
        </button>
        <button
          v-if="displayStatus === 'active' && !onlineMeta"
          class="btn btn-ghost btn-block result-action-gap"
          @tap="handleRepeat"
        >
          <text>用相同配置新建一场</text>
        </button>
        <button v-else-if="onlineMeta" class="btn btn-primary btn-block" @tap="handleOpenMatch">
          <text>查看比赛详情</text>
          <text class="arrow-right">→</text>
        </button>
        <button v-else class="btn btn-primary btn-block" @tap="handleRepeat">
          <text>再来一场</text>
          <text class="arrow-right">→</text>
        </button>

        <view class="result-secondary">
          <button class="btn btn-soft result-secondary-btn" @tap="goHome">
            <text>返回首页</text>
          </button>
          <button class="btn btn-danger result-secondary-btn" @tap="showDeleteConfirm = true">
            <text>删除记录</text>
          </button>
        </view>

        <text v-if="onlineMeta" class="result-foot">
          本机成绩单只保存在本机；比赛成绩已由比赛服务保存，删除本机记录不会撤回。
        </text>
        <text v-else class="result-foot">成绩只保存在本机，可在「设置」里导出备份。</text>
      </view>
    </view>

    <AppDialog
      :visible="showDeleteConfirm"
      title="删除这条训练记录？"
      :message="deleteDialogMessage"
      cancel-text="保留记录"
      confirm-text="确认删除"
      :danger="true"
      @cancel="showDeleteConfirm = false"
      @confirm="confirmDelete"
    />
  </view>
</template>

<style scoped>
.result-shell {
  padding-top: 14px;
  padding-bottom: calc(36px + env(safe-area-inset-bottom));
}

.result-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
  padding: 11px 14px;
  border-radius: 16px;
  background-color: var(--brand-soft);
  color: var(--brand);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
}

.result-banner--partial {
  background-color: var(--coral-soft);
  color: var(--coral-deep);
}

.result-banner--active {
  background-color: var(--gold-soft);
  color: var(--gold-deep);
}

.result-banner-mark {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background-color: var(--brand);
  color: var(--on-brand);
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
}

.result-banner--partial .result-banner-mark {
  background-color: var(--coral-deep);
  color: #ffffff;
}

.result-banner--active .result-banner-mark {
  background-color: var(--gold-deep);
  color: #ffffff;
}

.result-banner-text {
  flex: 1;
  min-width: 0;
}

.hero-card {
  position: relative;
  padding: 20px 18px 16px;
  overflow: hidden;
  border-radius: 26px;
  background: var(--hero-bg);
  color: var(--hero-ink);
  box-shadow: 0 20px 44px rgba(9, 28, 22, 0.24);
}

.hero-card::after {
  content: '';
  position: absolute;
  right: -44px;
  top: -52px;
  width: 168px;
  height: 168px;
  border: 22px solid rgba(248, 243, 230, 0.06);
  border-radius: 50%;
  box-sizing: border-box;
  pointer-events: none;
}

.hero-top {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.hero-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.hero-name {
  overflow: hidden;
  color: var(--hero-ink);
  font-size: 21px;
  font-weight: 700;
  line-height: 1.3;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.hero-meta {
  margin-top: 5px;
  color: var(--hero-muted);
  font-size: 11px;
  line-height: 1.5;
}

.hero-pill {
  flex: 0 0 auto;
  margin-top: 2px;
}

.hero-pill.status-pill--complete {
  background-color: rgba(248, 243, 230, 0.16);
  color: var(--hero-ink);
}

.hero-score-row {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-top: 18px;
}

.hero-score-main {
  display: flex;
  flex-direction: column;
}

.hero-score-label {
  color: var(--hero-muted);
  font-size: 11px;
  letter-spacing: 0.1em;
}

.hero-score-value-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin-top: 2px;
}

.hero-score-value {
  color: var(--hero-ink);
  font-size: 58px;
  font-weight: 700;
  line-height: 1;
}

.hero-score-unit {
  color: var(--hero-muted);
  font-size: 14px;
}

.hero-score-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  padding-bottom: 5px;
}

.hero-side-line {
  color: var(--hero-muted);
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
}

.hero-metrics {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--hero-line);
}

.metric {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.metric-value {
  color: var(--hero-ink);
  font-size: 20px;
  font-weight: 700;
  line-height: 1.1;
  white-space: nowrap;
}

.metric-label {
  color: var(--hero-muted);
  font-size: 10px;
  white-space: nowrap;
}

.hero-foot {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 14px;
  padding-top: 11px;
  border-top: 1px solid var(--hero-line);
}

.hero-time {
  flex: 1;
  min-width: 0;
  color: var(--hero-muted);
  font-size: 10px;
  line-height: 1.4;
}

.hero-miss {
  flex: 0 0 auto;
  padding: 3px 8px;
  border-radius: 999px;
  background-color: rgba(240, 127, 104, 0.24);
  color: #ffd9cf;
  font-size: 10px;
  font-weight: 600;
}

.notice-card {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  margin-top: 12px;
  padding: 11px 14px;
  border-radius: 16px;
  background-color: var(--coral-soft);
}

.notice-mark {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  margin-top: 1px;
  border-radius: 50%;
  background-color: var(--coral-deep);
  color: #ffffff;
  font-family: var(--font-serif);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
}

.notice-text {
  flex: 1;
  color: var(--coral-deep);
  font-size: 12px;
  line-height: 1.6;
}

.ring-card {
  padding: 12px 14px;
  border-radius: 20px;
}

.ring-row {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 27px;
}

.ring-label {
  flex: 0 0 24px;
  color: var(--ink-2);
  font-size: 13px;
  font-weight: 700;
  text-align: right;
  white-space: nowrap;
}

.ring-label.is-top {
  color: var(--gold-deep);
}

.ring-label.is-miss {
  color: var(--coral-deep);
  font-family: var(--font-sans);
  font-size: 11px;
}

.ring-track {
  flex: 1;
  height: 9px;
  overflow: hidden;
  border-radius: 999px;
  background-color: var(--surface-2);
}

.ring-bar {
  height: 100%;
  min-width: 2px;
  border-radius: inherit;
  background-color: var(--brand-2);
  transition: width 0.5s cubic-bezier(0.22, 0.8, 0.3, 1);
}

.ring-bar.is-zero {
  min-width: 0;
  opacity: 0;
}

.ring-bar--top {
  background-color: var(--gold);
}

.ring-bar--miss {
  background-color: var(--coral);
}

.ring-count {
  flex: 0 0 26px;
  color: var(--ink);
  font-size: 13px;
  font-weight: 700;
  text-align: right;
}

.ring-percent {
  flex: 0 0 38px;
  color: var(--muted);
  font-size: 10px;
  text-align: right;
}

.ends-card {
  padding: 4px 14px;
  border-radius: 20px;
}

.end-row {
  padding: 12px 0 11px;
}

.end-row + .end-row {
  border-top: 1px solid var(--line);
}

.end-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.end-no-wrap {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.end-no {
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
  white-space: nowrap;
}

.end-best {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  background-color: var(--gold);
  color: #1c241e;
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
}

.end-incomplete {
  color: var(--muted);
  font-size: 10px;
  white-space: nowrap;
}

.end-total-wrap {
  flex: 0 0 auto;
  display: flex;
  align-items: baseline;
  gap: 2px;
}

.end-total {
  color: var(--ink);
  font-size: 18px;
  font-weight: 700;
  line-height: 1;
}

.end-total.is-dim {
  color: var(--faint);
}

.end-total-unit {
  color: var(--muted);
  font-size: 10px;
}

.end-arrows {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 9px;
}

.end-arrow {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 32px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background-color: var(--surface-2);
  box-sizing: border-box;
}

.end-arrow-text {
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
  line-height: 1;
}

.end-arrow.is-x {
  border-color: var(--gold);
  background-color: var(--gold);
}

.end-arrow.is-x .end-arrow-text {
  color: #1c241e;
  font-family: var(--font-sans);
}

.end-arrow.is-ten {
  border-color: var(--gold);
  background-color: var(--gold-soft);
}

.end-arrow.is-ten .end-arrow-text {
  color: var(--gold-deep);
}

.end-arrow.is-miss {
  border-color: var(--coral);
  background-color: var(--coral-soft);
}

.end-arrow.is-miss .end-arrow-text {
  color: var(--coral-deep);
  font-family: var(--font-sans);
}

.end-arrow.is-empty {
  border-style: dashed;
  border-color: var(--line);
  background-color: transparent;
}

.end-arrow.is-empty .end-arrow-text {
  color: var(--faint);
}

.result-actions {
  margin-top: 22px;
}

.result-action-gap {
  margin-top: 10px;
}

.result-secondary {
  display: flex;
  gap: 10px;
  margin-top: 10px;
}

.result-secondary-btn {
  flex: 1;
  height: 46px;
  padding: 0 10px;
  font-size: 14px;
}

.result-foot {
  display: block;
  margin-top: 16px;
  color: var(--faint);
  font-size: 11px;
  line-height: 1.6;
  text-align: center;
}

.missing-wrap {
  padding-top: 48px;
}

.missing-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 32px 22px;
  text-align: center;
}

.missing-target {
  width: 78px;
  height: 78px;
  margin-bottom: 16px;
}

.missing-title {
  color: var(--ink);
  font-size: 20px;
  font-weight: 700;
}

.missing-desc {
  margin-top: 8px;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.6;
}

.missing-btn {
  margin-top: 18px;
  min-width: 132px;
}

.online-strip {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
  padding: 11px 12px;
  border-radius: 18px;
  background-color: var(--brand-soft);
}

.online-strip-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.online-strip-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.online-strip-tag {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  background-color: var(--brand);
  color: var(--on-brand);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.04em;
  white-space: nowrap;
}

.online-strip-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--brand);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.online-strip-desc {
  color: var(--ink-2);
  font-size: 10px;
  line-height: 1.4;
}

.online-strip-btn {
  flex: 0 0 auto;
  height: 34px;
  padding: 0 10px;
  border-radius: 11px;
  font-size: 11px;
}

.hero-name-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.hero-online-tag {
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

.theme-contrast .hero-card {
  border: 2px solid #000000;
}

.theme-contrast .ring-card,
.theme-contrast .ends-card,
.theme-contrast .online-strip {
  border: 2px solid #000000;
  box-shadow: none;
}

@media (max-width: 359px) {
  .hero-score-value {
    font-size: 52px;
  }

  .metric-value {
    font-size: 18px;
  }

  .end-arrow {
    width: 31px;
  }

  .online-strip {
    flex-direction: column;
    align-items: stretch;
  }

  .online-strip-btn {
    width: 100%;
  }
}
</style>
