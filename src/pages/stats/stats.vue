<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import AppTabBar from '@/components/AppTabBar.vue'
import AppTopBar from '@/components/AppTopBar.vue'
import { BOW_TYPES, getBowName, getFace, getFaceName } from '@/core/catalog'
import { computeCounterVolume, summarizeCounterRecords } from '@/core/counter'
import {
  formatAvg,
  formatMonthDay,
  formatMonthDayTime,
  formatPercent,
  formatSigned,
} from '@/core/format'
import { getRingDistribution, getSessionStats } from '@/core/scoring'
import {
  EMPTY_FILTER,
  aggregateStats,
  buildTrend,
  filterStatsSessions,
  getFilterOptions,
  getRecentMomentum,
  getTopSessions,
  type SessionFilter,
} from '@/core/stats'
import type { BowType, FaceId } from '@/core/types'
import { useCounterStore } from '@/stores/counter'
import { useSessionStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { openCounter, openNewSession, openResult } from '@/utils/navigation'

interface RingRow {
  label: string
  count: number
  percent: number
  width: number
  isMiss: boolean
  isTop: boolean
}

type StatsTab = 'ring' | 'volume'

const sessionStore = useSessionStore()
const counterStore = useCounterStore()
const settingsStore = useSettingsStore()
const themeClass = computed(() => settingsStore.themeClass)
const activeTab = ref<StatsTab>('ring')

const filter = reactive<SessionFilter>({ ...EMPTY_FILTER })

onShow(() => {
  settingsStore.load()
  counterStore.load()
  void sessionStore.ensureReady()
})

// ---------------------------------------------------------------------------
// 日常训练量：只汇总计数器里手动保存的记录（箭数 / 组数），与环数统计完全分开
// ---------------------------------------------------------------------------
const counterSummary = computed(() => summarizeCounterRecords(counterStore.records))
const volumeRecords = computed(() =>
  counterStore.records.map((record) => {
    const volume = computeCounterVolume(record.count, record.arrowsPerEnd)
    return {
      id: record.id,
      name: record.name,
      count: record.count,
      groupsText:
        volume.remainderArrows > 0
          ? `${volume.fullEnds} 组 + ${volume.remainderArrows} 箭`
          : `${volume.fullEnds} 组`,
      arrowsText: `${volume.arrows} 箭`,
      metaText: `每组 ${volume.arrowsPerEnd} 箭`,
      timeText: record.savedAt ? formatMonthDayTime(record.savedAt) : '—',
    }
  }),
)

function handleCounter() {
  openCounter()
}

const countedSessions = computed(() => sessionStore.countedSessions)
const options = computed(() => getFilterOptions(countedSessions.value))

watch(
  options,
  (next) => {
    if (filter.bowType !== 'all' && !next.bowTypes.includes(filter.bowType)) filter.bowType = 'all'
    if (filter.distanceM !== 'all' && !next.distances.includes(filter.distanceM)) {
      filter.distanceM = 'all'
    }
    if (filter.faceId !== 'all' && !next.faces.includes(filter.faceId)) filter.faceId = 'all'
  },
  { immediate: true },
)

const hasAnyData = computed(() => countedSessions.value.length > 0)
const hasFilter = computed(
  () => filter.bowType !== 'all' || filter.distanceM !== 'all' || filter.faceId !== 'all',
)

const filtered = computed(() => filterStatsSessions(countedSessions.value, filter))
const hasResult = computed(() => filtered.value.length > 0)
const aggregate = computed(() => aggregateStats(filtered.value))

const filterSummary = computed(() => {
  const parts: string[] = []
  parts.push(filter.bowType === 'all' ? '全部弓种' : getBowName(filter.bowType))
  parts.push(filter.distanceM === 'all' ? '全部距离' : `${filter.distanceM}m`)
  parts.push(filter.faceId === 'all' ? '全部靶面' : getFace(filter.faceId).shortName)
  return parts.join(' · ')
})

const trend = computed(() => buildTrend(filtered.value, 8))
const trendMax = computed(() => Math.max(1, ...trend.value.map((point) => point.value)))
const trendBars = computed(() =>
  trend.value.map((point, index) => ({
    ...point,
    isLatest: index === trend.value.length - 1,
    heightPercent: Math.max(8, Math.round((point.value / trendMax.value) * 100)),
  })),
)

const momentum = computed(() => getRecentMomentum(filtered.value, 3))
const momentumDirection = computed<'up' | 'down' | 'flat'>(() => {
  if (!momentum.value) return 'flat'
  if (momentum.value.delta > 0.005) return 'up'
  if (momentum.value.delta < -0.005) return 'down'
  return 'flat'
})
const momentumNote = computed(() => {
  const m = momentum.value
  if (!m) return ''
  if (momentumDirection.value === 'up') return `最近 ${m.window} 场比此前 ${m.window} 场每箭高 ${formatSigned(m.delta)} 环`
  if (momentumDirection.value === 'down') return `最近 ${m.window} 场比此前 ${m.window} 场每箭低 ${Math.abs(m.delta).toFixed(2)} 环`
  return '最近与之前的平均箭值基本持平'
})

const ringRows = computed<RingRow[]>(() => {
  if (filtered.value.length === 0) return []
  const merged = new Map<string, { label: string; value: number; count: number }>()
  for (const session of filtered.value) {
    for (const bucket of getRingDistribution(session)) {
      const key = String(bucket.value)
      const existing = merged.get(key)
      if (existing) existing.count += bucket.count
      else merged.set(key, { label: bucket.label, value: bucket.value, count: bucket.count })
    }
  }
  const rows = Array.from(merged.values()).sort((a, b) => {
    if (a.value === 0) return 1
    if (b.value === 0) return -1
    return b.value - a.value
  })
  const total = aggregate.value.arrowCount
  const maxCount = Math.max(1, ...rows.map((row) => row.count))
  const topValue = getFace(filtered.value[0].config.faceId).allowedScores[0] ?? 10
  return rows.map((row) => ({
    label: row.label,
    count: row.count,
    percent: total > 0 ? row.count / total : 0,
    width: total > 0 ? Math.round((row.count / maxCount) * 100) : 0,
    isMiss: row.value === 0,
    isTop: row.value === topValue,
  }))
})

const topSessions = computed(() =>
  getTopSessions(filtered.value, 3).map((entry, index) => {
    const config = entry.session.config
    return {
      rank: index + 1,
      id: entry.session.id,
      name: config.name,
      meta: `${getBowName(config.bowType)} · ${config.distanceM}m · ${getFace(config.faceId).shortName} · ${entry.stats.recordedArrows} 箭`,
      avgText: formatAvg(entry.stats.averageArrow),
      totalText: String(entry.stats.totalScore),
      tenText: formatPercent(entry.stats.tenPlusRate, 0),
      dateText: formatMonthDay(entry.session.finishedAt ?? entry.session.updatedAt),
    }
  }),
)

const filterChips = computed(() => ({
  bows: BOW_TYPES.filter((bow) => options.value.bowTypes.includes(bow.id)),
  distances: options.value.distances,
  faces: options.value.faces.map((id) => ({ id, name: getFace(id).shortName })),
}))

function setBow(value: BowType | 'all') {
  filter.bowType = value
}

function setDistance(value: number | 'all') {
  filter.distanceM = value
}

function setFace(value: FaceId | 'all') {
  filter.faceId = value
}

function resetFilter() {
  filter.bowType = 'all'
  filter.distanceM = 'all'
  filter.faceId = 'all'
}

function handleTopTap(id: string) {
  openResult(id)
}

function handleNew() {
  openNewSession()
}

function handleTrendTap(sessionId: string) {
  openResult(sessionId)
}
</script>

<template>
  <view class="page stats-page" :class="themeClass">
    <AppTopBar title="数据统计" :back="false" />

    <view class="page-shell tab-page stats-shell">
      <view class="stats-head">
        <text class="stats-title serif">用数据看见进步</text>
        <text class="stats-sub">
          {{
            activeTab === 'ring'
              ? '环数统计：仅计入已结束且每组记满的训练（线上赛成绩默认计入）'
              : '训练量：只统计计数器手动保存的箭数与组数，不计环数'
          }}
        </text>
      </view>

      <view class="stats-tabs" role="tablist">
        <view
          class="stats-tab"
          :class="{ 'is-active': activeTab === 'ring' }"
          data-tab="ring"
          role="tab"
          @tap="activeTab = 'ring'"
        >
          <text class="stats-tab-label">环数统计</text>
        </view>
        <view
          class="stats-tab"
          :class="{ 'is-active': activeTab === 'volume' }"
          data-tab="volume"
          role="tab"
          @tap="activeTab = 'volume'"
        >
          <text class="stats-tab-label">训练量</text>
          <text class="stats-tab-count num">{{ counterSummary.recordCount }}</text>
        </view>
      </view>

      <template v-if="activeTab === 'ring'">
      <view v-if="!hasAnyData" class="stats-empty card rise-in">
        <view class="stats-empty-target target-face"></view>
        <text class="stats-empty-title serif">还没有可统计的成绩</text>
        <text class="stats-empty-desc">
          完成一场训练并把每组箭都记满，这里就会生成平均箭值、10+ 命中率、趋势与个人最佳。
        </text>
        <view class="stats-empty-rules">
          <view class="stats-empty-rule">
            <text class="rule-no num">01</text>
            <text class="rule-text">结束训练</text>
          </view>
          <view class="rule-line"></view>
          <view class="stats-empty-rule">
            <text class="rule-no num">02</text>
            <text class="rule-text">每组记满</text>
          </view>
          <view class="rule-line"></view>
          <view class="stats-empty-rule">
            <text class="rule-no num">03</text>
            <text class="rule-text">自动计入</text>
          </view>
        </view>
        <button class="btn btn-primary btn-sm stats-empty-btn" @tap="handleNew">
          <text>开始一场训练</text>
          <text class="arrow-right">→</text>
        </button>
      </view>

      <template v-else>
        <view class="filter-card card rise-in">
          <view class="filter-card-head">
            <text class="filter-title">筛选</text>
            <text v-if="hasFilter" class="filter-reset" @tap="resetFilter">重置筛选</text>
            <text v-else class="filter-summary">{{ filterSummary }}</text>
          </view>

          <view v-if="filterChips.bows.length > 1" class="filter-row">
            <text class="filter-label">弓种</text>
            <view class="chip-row filter-chips">
              <view class="chip filter-chip" :class="{ 'is-active': filter.bowType === 'all' }" @tap="setBow('all')">
                全部
              </view>
              <view
                v-for="bow in filterChips.bows"
                :key="bow.id"
                class="chip filter-chip"
                :class="{ 'is-active': filter.bowType === bow.id }"
                @tap="setBow(bow.id)"
              >
                {{ bow.shortName }}
              </view>
            </view>
          </view>

          <view v-if="filterChips.distances.length > 1" class="filter-row">
            <text class="filter-label">距离</text>
            <view class="chip-row filter-chips">
              <view class="chip filter-chip" :class="{ 'is-active': filter.distanceM === 'all' }" @tap="setDistance('all')">
                全部
              </view>
              <view
                v-for="distance in filterChips.distances"
                :key="distance"
                class="chip filter-chip"
                :class="{ 'is-active': filter.distanceM === distance }"
                @tap="setDistance(distance)"
              >
                {{ distance }}m
              </view>
            </view>
          </view>

          <view v-if="filterChips.faces.length > 1" class="filter-row">
            <text class="filter-label">靶面</text>
            <view class="chip-row filter-chips">
              <view class="chip filter-chip" :class="{ 'is-active': filter.faceId === 'all' }" @tap="setFace('all')">
                全部
              </view>
              <view
                v-for="item in filterChips.faces"
                :key="item.id"
                class="chip filter-chip"
                :class="{ 'is-active': filter.faceId === item.id }"
                @tap="setFace(item.id)"
              >
                {{ item.name }}
              </view>
            </view>
          </view>
        </view>

        <view v-if="!hasResult" class="stats-empty stats-empty--filter card rise-in">
          <view class="stats-empty-target stats-empty-target--sm target-face"></view>
          <text class="stats-empty-title serif">这个组合下暂无统计</text>
          <text class="stats-empty-desc">当前筛选（{{ filterSummary }}）里还没有完整完成的训练，放宽条件看看。</text>
          <button class="btn btn-soft btn-sm stats-empty-btn" @tap="resetFilter">重置筛选</button>
        </view>

        <template v-else>
          <view class="stat-hero rise-in">
            <view class="stat-hero-top">
              <view class="stat-hero-main">
                <text class="stat-hero-label">平均箭值</text>
                <view class="stat-hero-value-row">
                  <text class="stat-hero-value num">{{ formatAvg(aggregate.averageArrow) }}</text>
                  <text class="stat-hero-unit">环 / 箭</text>
                </view>
              </view>
              <view class="stat-hero-side">
                <view class="stat-hero-side-item">
                  <text class="stat-hero-side-label">10+ 命中率</text>
                  <text class="stat-hero-side-value num">{{ formatPercent(aggregate.tenPlusRate) }}</text>
                </view>
                <view class="stat-hero-side-item">
                  <text class="stat-hero-side-label">X 环</text>
                  <text class="stat-hero-side-value num">{{ aggregate.xCount }}</text>
                </view>
              </view>
            </view>
            <view class="stat-hero-foot">
              <text class="stat-hero-foot-text">{{ filterSummary }}</text>
              <text class="stat-hero-foot-text">合计 {{ aggregate.totalScore }} 环</text>
            </view>
          </view>

          <view class="mini-grid rise-in rise-in-1">
            <view class="mini-card card">
              <text class="mini-label">训练场次</text>
              <view class="mini-value-row">
                <text class="mini-value num">{{ aggregate.sessionCount }}</text>
                <text class="mini-unit">场</text>
              </view>
            </view>
            <view class="mini-card card">
              <text class="mini-label">累计箭数</text>
              <view class="mini-value-row">
                <text class="mini-value num">{{ aggregate.arrowCount }}</text>
                <text class="mini-unit">箭</text>
              </view>
            </view>
            <view class="mini-card card">
              <text class="mini-label">最佳单场平均</text>
              <view class="mini-value-row">
                <text class="mini-value num">{{ formatAvg(aggregate.bestSessionAvg) }}</text>
                <text class="mini-unit">环</text>
              </view>
              <text class="mini-note">{{ aggregate.bestSessionName || '—' }}</text>
            </view>
            <view class="mini-card card">
              <text class="mini-label">最佳单组</text>
              <view class="mini-value-row">
                <text class="mini-value num">{{ aggregate.bestEndScore }}</text>
                <text class="mini-unit">环</text>
              </view>
              <text class="mini-note">单组最高环数</text>
            </view>
          </view>

          <view class="section rise-in rise-in-1">
            <view class="section-head">
              <text class="section-title">近 3 次对比</text>
              <text class="section-sub">最近 3 场 vs 此前 3 场</text>
            </view>
            <view v-if="momentum" class="momentum-card card" :class="'is-' + momentumDirection">
              <view class="momentum-cols">
                <view class="momentum-col">
                  <text class="momentum-label">此前 3 场</text>
                  <text class="momentum-value num">{{ formatAvg(momentum.previous) }}</text>
                  <text class="momentum-unit">环 / 箭</text>
                </view>
                <view class="momentum-mid">
                  <text class="momentum-arrow">{{ momentumDirection === 'up' ? '↑' : momentumDirection === 'down' ? '↓' : '→' }}</text>
                  <text class="momentum-delta num">{{ formatSigned(momentum.delta) }}</text>
                </view>
                <view class="momentum-col momentum-col--right">
                  <text class="momentum-label">最近 3 场</text>
                  <text class="momentum-value num is-strong">{{ formatAvg(momentum.current) }}</text>
                  <text class="momentum-unit">环 / 箭</text>
                </view>
              </view>
              <view class="momentum-note">
                <text class="momentum-note-dot"></text>
                <text class="momentum-note-text">{{ momentumNote }}</text>
              </view>
            </view>
            <view v-else class="hint-card card">
              <text class="hint-card-title">样本还差一点</text>
              <text class="hint-card-text">
                当前筛选下有 {{ filtered.length }} 场计入统计的训练。再完成 {{ Math.max(0, 6 - filtered.length) }} 场（至少 6 场），就能对比最近 3 场与此前 3 场的变化。
              </text>
            </view>
          </view>

          <view class="section rise-in rise-in-2">
            <view class="section-head">
              <text class="section-title">平均箭值趋势</text>
              <text class="section-sub">最近 {{ trend.length }} 场 · 点柱查看成绩单</text>
            </view>
            <view class="trend-card card">
              <view class="trend-chart">
                <view
                  v-for="bar in trendBars"
                  :key="bar.sessionId"
                  class="trend-col"
                  @tap="handleTrendTap(bar.sessionId)"
                >
                  <view class="trend-bar-zone">
                    <text class="trend-bar-value num" :class="{ 'is-latest': bar.isLatest }">{{ bar.valueText }}</text>
                    <view
                      class="trend-bar"
                      :class="{ 'is-latest': bar.isLatest }"
                      :style="{ height: bar.heightPercent + '%' }"
                    ></view>
                  </view>
                  <text class="trend-bar-label num">{{ bar.label }}</text>
                </view>
              </view>
              <view v-if="trend.length < 2" class="trend-hint">
                <text>目前只有 1 场计入统计的训练，再完成一场即可看到对比趋势。</text>
              </view>
            </view>
          </view>

          <view class="section rise-in rise-in-2">
            <view class="section-head">
              <text class="section-title">环值分布</text>
              <text class="section-sub">合计 {{ aggregate.arrowCount }} 箭</text>
            </view>
            <view class="ring-card card">
              <view v-for="row in ringRows" :key="row.label" class="ring-row">
                <text class="ring-label num" :class="{ 'is-top': row.isTop, 'is-miss': row.isMiss }">
                  {{ row.label }}
                </text>
                <view class="ring-track">
                  <view
                    class="ring-bar"
                    :class="{ 'ring-bar--top': row.isTop, 'ring-bar--miss': row.isMiss, 'is-zero': row.count === 0 }"
                    :style="{ width: row.width + '%' }"
                  ></view>
                </view>
                <text class="ring-count num">{{ row.count }}</text>
                <text class="ring-percent num">{{ formatPercent(row.percent, 0) }}</text>
              </view>
            </view>
          </view>

          <view class="section rise-in rise-in-2">
            <view class="section-head">
              <text class="section-title">近期最佳</text>
              <text class="section-sub">按平均箭值排序</text>
            </view>
            <view class="top-list">
              <view
                v-for="item in topSessions"
                :key="item.id"
                class="top-row card"
                :class="{ 'is-first': item.rank === 1 }"
                @tap="handleTopTap(item.id)"
              >
                <view class="top-rank" :class="{ 'is-first': item.rank === 1 }">
                  <text class="top-rank-no num">{{ item.rank }}</text>
                </view>
                <view class="top-main">
                  <text class="top-name">{{ item.name }}</text>
                  <text class="top-meta">{{ item.meta }}</text>
                  <text class="top-date">{{ item.dateText }} · 10+ 率 {{ item.tenText }}</text>
                </view>
                <view class="top-score">
                  <text class="top-score-avg num">{{ item.avgText }}</text>
                  <text class="top-score-sub">场均 · {{ item.totalText }} 环</text>
                </view>
              </view>
            </view>
          </view>

          <text class="stats-foot">数据只保存在本机 · 删除的记录不计入统计 · 线上赛成绩默认计入环数统计</text>
        </template>
      </template>
      </template>

      <template v-else>
        <view v-if="counterSummary.recordCount === 0" class="stats-empty volume-empty card rise-in">
          <view class="stats-empty-target target-face"></view>
          <text class="stats-empty-title serif">还没有训练量记录</text>
          <text class="stats-empty-desc">
            计数器只记日常训练的箭数与组数，不计环数。练完一轮后在计数器里点「手动保存」，这里就会汇总为训练量。
          </text>
          <view class="stats-empty-rules">
            <view class="stats-empty-rule">
              <text class="rule-no num">01</text>
              <text class="rule-text">设每组箭数</text>
            </view>
            <view class="rule-line"></view>
            <view class="stats-empty-rule">
              <text class="rule-no num">02</text>
              <text class="rule-text">点 +1 计数</text>
            </view>
            <view class="rule-line"></view>
            <view class="stats-empty-rule">
              <text class="rule-no num">03</text>
              <text class="rule-text">手动保存</text>
            </view>
          </view>
          <button class="btn btn-primary btn-sm stats-empty-btn volume-go-btn" @tap="handleCounter">
            <text>去计数器</text>
            <text class="arrow-right">→</text>
          </button>
        </view>

        <template v-else>
          <view class="volume-hero rise-in">
            <text class="volume-hero-label">累计训练量</text>
            <view class="volume-hero-row">
              <text class="volume-total num">{{ counterSummary.totalArrows }}</text>
              <text class="volume-total-unit">箭</text>
            </view>
            <view class="volume-hero-grid">
              <view class="volume-hero-item">
                <text class="volume-hero-value num volume-full-ends">{{ counterSummary.totalFullEnds }}</text>
                <text class="volume-hero-key">完整组数</text>
              </view>
              <view class="volume-hero-item">
                <text class="volume-hero-value num volume-remainder">{{ counterSummary.totalRemainderArrows }}</text>
                <text class="volume-hero-key">不足一组（箭）</text>
              </view>
              <view class="volume-hero-item">
                <text class="volume-hero-value num volume-count">{{ counterSummary.recordCount }}</text>
                <text class="volume-hero-key">已保存轮次</text>
              </view>
            </view>
            <text class="volume-hero-note">
              不含当前未保存计数 · 不计环数，不影响平均箭值与 10+ 命中率
            </text>
          </view>

          <view class="section rise-in rise-in-1">
            <view class="section-head">
              <text class="section-title">已保存训练量</text>
              <text class="section-link volume-open-counter" @tap="handleCounter">打开计数器 →</text>
            </view>
            <view class="volume-list">
              <view v-for="item in volumeRecords" :key="item.id" class="volume-row card">
                <view class="volume-row-main">
                  <text class="volume-row-name">{{ item.name }}</text>
                  <text class="volume-row-meta">
                    {{ item.metaText }} · 保存时已记 {{ item.count }} 箭 · {{ item.timeText }}
                  </text>
                </view>
                <view class="volume-row-side">
                  <text class="volume-row-volume num">{{ item.groupsText }}</text>
                  <text class="volume-row-arrows num">共 {{ item.arrowsText }}</text>
                </view>
              </view>
            </view>
          </view>

          <text class="stats-foot">训练量只保存在本机 · 删除计数器记录后会同步从训练量中扣除 · 不计入环数统计</text>
        </template>
      </template>
    </view>

    <AppTabBar active="stats" />
  </view>
</template>

<style scoped>
.stats-shell {
  padding-top: 14px;
}

.stats-head {
  display: flex;
  flex-direction: column;
  margin-bottom: 14px;
}

.stats-title {
  color: var(--ink);
  font-size: 25px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: 0.02em;
}

.stats-sub {
  margin-top: 5px;
  color: var(--muted);
  font-size: 12px;
}

.stats-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin-bottom: 14px;
  padding: 4px;
  border-radius: 16px;
  background-color: var(--surface-3);
}

.stats-tab {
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

.stats-tab.is-active {
  background-color: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow-soft);
}

.stats-tab-count {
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

.stats-tab.is-active .stats-tab-count {
  background-color: var(--brand-soft);
  color: var(--brand);
}

.volume-hero {
  margin-top: 14px;
  padding: 17px 18px 14px;
  border-radius: 24px;
  background: var(--hero-bg);
  color: var(--hero-ink);
  box-shadow: 0 18px 40px rgba(9, 28, 22, 0.22);
}

.volume-hero-label {
  display: block;
  color: var(--hero-muted);
  font-size: 11px;
  letter-spacing: 0.08em;
}

.volume-hero-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin-top: 2px;
}

.volume-total {
  color: var(--hero-ink);
  font-size: 48px;
  font-weight: 700;
  line-height: 1.05;
}

.volume-total-unit {
  color: var(--hero-muted);
  font-size: 12px;
}

.volume-hero-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-top: 12px;
}

.volume-hero-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  padding: 9px 10px;
  border-radius: 14px;
  background-color: rgba(255, 255, 255, 0.08);
}

.volume-hero-value {
  color: var(--hero-ink);
  font-size: 20px;
  font-weight: 700;
  line-height: 1.1;
}

.volume-hero-key {
  color: var(--hero-muted);
  font-size: 10px;
  line-height: 1.3;
  white-space: nowrap;
}

.volume-hero-note {
  display: block;
  margin-top: 11px;
  padding-top: 10px;
  border-top: 1px solid var(--hero-line);
  color: var(--hero-muted);
  font-size: 10px;
  line-height: 1.5;
}

.volume-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 10px;
}

.volume-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 13px 14px;
  border-radius: 18px;
}

.volume-row-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.volume-row-name {
  overflow: hidden;
  color: var(--ink);
  font-size: 14px;
  font-weight: 650;
  line-height: 1.35;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.volume-row-meta {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.5;
}

.volume-row-side {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
}

.volume-row-volume {
  color: var(--brand);
  font-size: 14px;
  font-weight: 700;
  line-height: 1.25;
  white-space: nowrap;
}

.volume-row-arrows {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.3;
  white-space: nowrap;
}

.stats-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 34px 22px 30px;
  border-radius: 24px;
  text-align: center;
}

.stats-empty--filter {
  margin-top: 14px;
  padding: 26px 20px 24px;
}

.stats-empty-target {
  width: 88px;
  height: 88px;
  margin-bottom: 16px;
}

.stats-empty-target--sm {
  width: 66px;
  height: 66px;
}

.stats-empty-title {
  color: var(--ink);
  font-size: 20px;
  font-weight: 700;
}

.stats-empty-desc {
  max-width: 286px;
  margin-top: 8px;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.7;
}

.stats-empty-rules {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 18px;
}

.stats-empty-rule {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}

.rule-no {
  color: var(--gold-deep);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.rule-text {
  color: var(--ink-2);
  font-size: 12px;
}

.rule-line {
  width: 22px;
  height: 1px;
  margin-top: 3px;
  background-color: var(--line-strong);
}

.stats-empty-btn {
  margin-top: 18px;
  min-width: 152px;
}

.filter-card {
  padding: 13px 14px 12px;
  border-radius: 20px;
}

.filter-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 4px;
  padding: 0 2px;
}

.filter-title {
  color: var(--ink);
  font-size: 13px;
  font-weight: 700;
}

.filter-reset {
  padding: 3px 0 3px 8px;
  color: var(--brand);
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
}

.filter-summary {
  color: var(--muted);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.filter-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 2px 0;
}

.filter-row + .filter-row {
  margin-top: 8px;
  border-top: 1px dashed var(--line);
}

.filter-label {
  flex: 0 0 30px;
  padding-top: 10px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1;
}

.filter-chips {
  flex: 1;
  gap: 6px;
  min-width: 0;
  padding-right: 2px;
}

.filter-chip {
  min-height: 34px;
  padding: 0 11px;
  border-radius: 10px;
  font-size: 12px;
}

.stat-hero {
  margin-top: 14px;
  padding: 17px 18px 13px;
  border-radius: 24px;
  background: var(--hero-bg);
  color: var(--hero-ink);
  box-shadow: 0 18px 40px rgba(9, 28, 22, 0.22);
}

.stat-hero-top {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px;
}

.stat-hero-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.stat-hero-label {
  color: var(--hero-muted);
  font-size: 11px;
  letter-spacing: 0.08em;
}

.stat-hero-value-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin-top: 2px;
}

.stat-hero-value {
  color: var(--hero-ink);
  font-size: 48px;
  font-weight: 700;
  line-height: 1.05;
}

.stat-hero-unit {
  color: var(--hero-muted);
  font-size: 12px;
}

.stat-hero-side {
  display: flex;
  gap: 18px;
  padding-bottom: 5px;
}

.stat-hero-side-item {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}

.stat-hero-side-label {
  color: var(--hero-muted);
  font-size: 10px;
  white-space: nowrap;
}

.stat-hero-side-value {
  color: var(--hero-ink);
  font-size: 20px;
  font-weight: 700;
  line-height: 1.1;
  white-space: nowrap;
}

.stat-hero-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--hero-line);
}

.stat-hero-foot-text {
  color: var(--hero-muted);
  font-size: 10px;
  line-height: 1.4;
  white-space: nowrap;
}

.mini-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-top: 10px;
}

.mini-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 13px 14px 12px;
  border-radius: 18px;
}

.mini-label {
  color: var(--muted);
  font-size: 11px;
  line-height: 1.2;
}

.mini-value-row {
  display: flex;
  align-items: baseline;
  gap: 4px;
}

.mini-value {
  color: var(--ink);
  font-size: 25px;
  font-weight: 700;
  line-height: 1;
}

.mini-unit {
  color: var(--muted);
  font-size: 11px;
}

.mini-note {
  overflow: hidden;
  color: var(--faint);
  font-size: 10px;
  line-height: 1.3;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.momentum-card {
  padding: 16px 16px 12px;
  border-radius: 20px;
}

.momentum-cols {
  display: flex;
  align-items: center;
  gap: 8px;
}

.momentum-col {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.momentum-col--right {
  align-items: flex-end;
  text-align: right;
}

.momentum-label {
  color: var(--muted);
  font-size: 11px;
}

.momentum-value {
  color: var(--ink-2);
  font-size: 25px;
  font-weight: 700;
  line-height: 1.1;
}

.momentum-value.is-strong {
  color: var(--ink);
}

.momentum-unit {
  color: var(--faint);
  font-size: 10px;
}

.momentum-mid {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 62px;
  padding: 7px 8px;
  border-radius: 14px;
  background-color: var(--surface-2);
}

.momentum-arrow {
  font-size: 16px;
  font-weight: 700;
  line-height: 1;
  color: var(--muted);
}

.momentum-delta {
  font-size: 12px;
  font-weight: 700;
  line-height: 1.2;
  color: var(--ink-2);
}

.momentum-card.is-up .momentum-mid {
  background-color: var(--brand-soft);
}

.momentum-card.is-up .momentum-arrow,
.momentum-card.is-up .momentum-delta {
  color: var(--success);
}

.momentum-card.is-down .momentum-mid {
  background-color: var(--coral-soft);
}

.momentum-card.is-down .momentum-arrow,
.momentum-card.is-down .momentum-delta {
  color: var(--coral-deep);
}

.momentum-note {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
}

.momentum-note-dot {
  flex: 0 0 auto;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background-color: var(--gold);
}

.momentum-note-text {
  flex: 1;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.5;
}

.hint-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 15px 16px;
  border-radius: 20px;
}

.hint-card-title {
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
}

.hint-card-text {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.65;
}

.trend-card {
  padding: 16px 12px 12px;
  border-radius: 20px;
}

.trend-chart {
  position: relative;
  display: flex;
  align-items: flex-end;
  gap: 6px;
  height: 208px;
  padding: 0 2px;
}

.trend-avg-line {
  position: absolute;
  left: 4px;
  right: 4px;
  z-index: 1;
  height: 0;
  border-top: 1px dashed var(--line-strong);
  pointer-events: none;
}

.trend-avg-label {
  position: absolute;
  right: 0;
  top: -16px;
  padding: 1px 6px;
  border-radius: 6px;
  background-color: var(--surface-2);
  color: var(--muted);
  font-size: 9px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}

.trend-col {
  position: relative;
  z-index: 2;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  height: 100%;
  cursor: pointer;
}

.trend-bar-zone {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  width: 100%;
  min-height: 0;
  margin-bottom: 6px;
}

.trend-bar-value {
  margin-bottom: 4px;
  color: var(--muted);
  font-size: 10px;
  font-weight: 650;
  line-height: 1.2;
  white-space: nowrap;
}

.trend-bar-value.is-latest {
  color: var(--gold-deep);
}

.trend-bar {
  width: 100%;
  max-width: 26px;
  min-height: 8px;
  border-radius: 8px 8px 4px 4px;
  background: linear-gradient(to top, var(--brand), var(--brand-2));
  opacity: 0.82;
  transition: height 0.4s cubic-bezier(0.22, 0.8, 0.3, 1);
}

.trend-bar.is-latest {
  background: linear-gradient(to top, var(--gold-deep), var(--gold));
  opacity: 1;
}

.trend-bar-label {
  flex: 0 0 18px;
  height: 18px;
  color: var(--faint);
  font-size: 9px;
  line-height: 18px;
  white-space: nowrap;
}

.trend-hint {
  margin-top: 8px;
  padding: 9px 10px;
  border-radius: 12px;
  background-color: var(--surface-2);
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
  text-align: center;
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

.top-list {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.top-row {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 12px 13px;
  border-radius: 18px;
  cursor: pointer;
  transition: transform 0.12s ease;
}

.top-row:active {
  transform: scale(0.988);
}

.top-row.is-first {
  border-color: var(--gold);
  background: linear-gradient(135deg, var(--gold-soft) 0%, var(--surface) 62%);
}

.top-rank {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 10px;
  background-color: var(--surface-3);
  color: var(--ink-2);
}

.top-rank.is-first {
  background-color: var(--gold);
  color: #1b241e;
}

.top-rank-no {
  font-size: 15px;
  font-weight: 700;
  line-height: 1;
}

.top-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.top-name {
  overflow: hidden;
  color: var(--ink);
  font-size: 14px;
  font-weight: 650;
  line-height: 1.35;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.top-meta {
  margin-top: 2px;
  overflow: hidden;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.top-date {
  margin-top: 2px;
  color: var(--faint);
  font-size: 10px;
  line-height: 1.4;
}

.top-score {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
}

.top-score-avg {
  color: var(--ink);
  font-size: 21px;
  font-weight: 700;
  line-height: 1;
}

.top-score-sub {
  color: var(--muted);
  font-size: 9px;
  white-space: nowrap;
}

.stats-foot {
  display: block;
  margin: 24px 0 4px;
  color: var(--faint);
  font-size: 11px;
  text-align: center;
}

.theme-contrast .stat-hero,
.theme-contrast .volume-hero {
  border: 2px solid #000000;
}

.theme-contrast .stats-tab.is-active {
  border: 2px solid #000000;
  box-shadow: none;
}

.theme-contrast .filter-card,
.theme-contrast .mini-card,
.theme-contrast .trend-card,
.theme-contrast .ring-card,
.theme-contrast .top-row,
.theme-contrast .volume-row {
  border-width: 2px;
  border-color: #000000;
  box-shadow: none;
}

@media (max-width: 359px) {
  .stat-hero-value {
    font-size: 42px;
  }

  .stat-hero-side {
    gap: 12px;
  }

  .trend-chart {
    height: 190px;
  }
}
</style>
