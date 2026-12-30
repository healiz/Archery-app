<script setup lang="ts">
import { computed, ref } from 'vue'
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import AppTopBar from '@/components/AppTopBar.vue'
import { getBowName, getFace } from '@/core/catalog'
import {
  formatMatchDateTime,
  formatPhaseLabel,
  resolveMatchPhase,
  MATCH_GRACE_MS,
  type MatchPhase,
} from '@/core/match'
import { getMatchDetail, toOnlineApiError } from '@/services/onlineApi'
import { useOnlineStore } from '@/stores/online'
import { useSettingsStore } from '@/stores/settings'
import { navigateBack, openMatch, openMatchCreate } from '@/utils/navigation'

const settingsStore = useSettingsStore()
const onlineStore = useOnlineStore()
const themeClass = computed(() => settingsStore.themeClass)

const codeInput = ref('')
const joining = ref(false)
const joinError = ref('')
const knownError = ref('')
const knownRefreshing = ref(false)
// 当前时间可响应，卡片阶段会在截止 / 宽限结束时自动切换，不依赖手动刷新。
const nowMs = ref(Date.now())
const KNOWN_POLL_MS = 12000

let pageShown = false
let tickTimer: ReturnType<typeof setInterval> | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
let refreshSeq = 0

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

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

function startPoll() {
  if (pollTimer || !pageShown || isDocumentHidden()) return
  pollTimer = setInterval(() => {
    nowMs.value = Date.now()
    void onlineStore.refreshHealth()
    void refreshKnown()
  }, KNOWN_POLL_MS)
}

function stopPoll() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function stopTimers() {
  stopTick()
  stopPoll()
}

function handleVisibilityChange() {
  if (!pageShown) return
  nowMs.value = Date.now()
  if (isDocumentHidden()) {
    stopPoll()
  } else {
    void onlineStore.refreshHealth()
    void refreshKnown()
    startPoll()
  }
}

onShow(() => {
  settingsStore.load()
  onlineStore.ensureLoaded()
  pageShown = true
  nowMs.value = Date.now()
  startTick()
  startPoll()
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }
  void onlineStore.refreshHealth()
  void refreshKnown()
})

onHide(() => {
  pageShown = false
  stopTimers()
})

onUnload(() => {
  pageShown = false
  stopTimers()
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleVisibilityChange)
  }
})

function normalizeCode(value: string): string {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6)
}

function onCodeInput(event: Event) {
  const detail = (event as unknown as { detail?: { value?: string } }).detail
  const raw =
    typeof detail?.value === 'string'
      ? detail.value
      : ((event.target as HTMLInputElement | null)?.value ?? '')
  const next = normalizeCode(raw)
  if (next !== codeInput.value) codeInput.value = next
  if (joinError.value) joinError.value = ''
}

const healthText = computed(() => {
  if (onlineStore.checkingHealth && onlineStore.health === 'unknown') return '正在检测比赛服务…'
  if (onlineStore.health === 'online') return '本地比赛服务已连接'
  if (onlineStore.health === 'offline') return '本地比赛服务未连接'
  return '正在检测比赛服务…'
})

const healthClass = computed(() => {
  if (onlineStore.health === 'online') return 'is-online'
  if (onlineStore.health === 'offline') return 'is-offline'
  return 'is-checking'
})

async function refreshKnown() {
  if (knownRefreshing.value) return
  const targets = onlineStore.knownMatches.slice()
  if (targets.length === 0) {
    knownError.value = ''
    return
  }
  const seq = ++refreshSeq
  knownRefreshing.value = true
  let failed = 0
  let lastMessage = ''
  await Promise.all(
    targets.map(async (link) => {
      try {
        const detail = await getMatchDetail(
          link.code,
          onlineStore.authFor(link.code),
          onlineStore.deviceId,
        )
        if (seq === refreshSeq) onlineStore.applyDetail(link.code, detail)
      } catch (error) {
        failed += 1
        lastMessage = toOnlineApiError(error).message
      }
    }),
  )
  if (seq !== refreshSeq) return
  knownRefreshing.value = false
  knownError.value =
    failed > 0
      ? `${failed} 场比赛暂时无法同步最新状态，显示的是本机保存的状态${lastMessage ? `（${lastMessage}）` : ''}`
      : ''
  nowMs.value = Date.now()
}

async function retryHealth() {
  const state = await onlineStore.refreshHealth()
  if (state === 'online') void refreshKnown()
}

async function handleJoinByCode() {
  if (joining.value) return
  const code = normalizeCode(codeInput.value)
  codeInput.value = code
  if (code.length !== 6) {
    joinError.value = '请输入 6 位赛事码（字母与数字）'
    return
  }
  joining.value = true
  joinError.value = ''
  try {
    const detail = await getMatchDetail(
      code,
      onlineStore.authFor(code),
      onlineStore.deviceId,
    )
    onlineStore.applyDetail(code, detail)
    codeInput.value = ''
    openMatch(code)
  } catch (error) {
    joinError.value = toOnlineApiError(error).message
  } finally {
    joining.value = false
  }
}

function handleCreate() {
  openMatchCreate()
}

function openKnown(code: string) {
  openMatch(code)
}

interface KnownView {
  code: string
  title: string
  phase: MatchPhase | 'unknown'
  phaseLabel: string
  meta: string
  isHost: boolean
  isEntry: boolean
  hasSession: boolean
}

const knownMatches = computed<KnownView[]>(() => {
  const now = nowMs.value
  return onlineStore.knownMatches.map((link) => {
    const snap = link.snapshot
    let phase: MatchPhase | 'unknown' = 'unknown'
    if (snap) {
      const diff = Date.parse(snap.graceEndsAt) - Date.parse(snap.closesAt)
      const graceMs = Number.isFinite(diff) && diff >= 0 ? diff : MATCH_GRACE_MS
      phase = resolveMatchPhase(snap, now, graceMs)
    }
    const title = snap?.title ?? `比赛 ${link.code}`
    const meta = snap
      ? `${getBowName(snap.config.bowType)} · ${snap.config.distanceM}m · ${getFace(snap.config.faceId).shortName} · ${snap.config.endsCount} 组 × ${snap.config.arrowsPerEnd} 箭`
      : `赛事码 ${link.code} · 点击刷新最新信息`
    return {
      code: link.code,
      title,
      phase,
      phaseLabel: phase === 'unknown' ? '状态待刷新' : formatPhaseLabel(phase),
      meta,
      isHost: Boolean(link.hostToken),
      isEntry: Boolean(link.entry),
      hasSession: Boolean(link.entry?.sessionId),
    }
  })
})

function handleBack() {
  navigateBack('/pages/index/index')
}
</script>

<template>
  <view class="page online-page" :class="themeClass">
    <AppTopBar title="线上赛" @back="handleBack" />

    <view class="page-shell online-shell">
      <view class="online-hero rise-in">
        <view class="online-hero-target target-face"></view>
        <text class="online-hero-eyebrow">线上赛 · 异步限时</text>
        <text class="online-hero-title serif">约一场，各自开弓</text>
        <text class="online-hero-desc">
          在时间窗口内用记分台完成同一项目，成绩由服务器重算校验并排名。
        </text>
        <view class="health-chip" :class="healthClass">
          <text class="health-dot"></text>
          <text class="health-text">{{ healthText }}</text>
          <text v-if="onlineStore.health === 'offline'" class="health-retry" @tap="retryHealth">
            重试
          </text>
        </view>
        <text v-if="onlineStore.health === 'offline'" class="online-hero-hint">
          请在项目目录启动本地比赛服务（npm run server）后重试；普通训练记分仍可离线使用。
        </text>
      </view>

      <view class="join-card card rise-in rise-in-1">
        <text class="join-title">输入赛事码</text>
        <view class="join-row">
          <input
            class="text-input join-code-input"
            :value="codeInput"
            :maxlength="6"
            placeholder="6 位赛事码"
            placeholder-class="input-placeholder"
            confirm-type="done"
            @input="onCodeInput"
            @confirm="handleJoinByCode"
          />
          <button class="btn btn-primary join-go-btn" :disabled="joining" @tap="handleJoinByCode">
            {{ joining ? '查询中…' : '查找比赛' }}
          </button>
        </view>
        <text v-if="joinError" class="join-error">{{ joinError }}</text>
        <text class="join-hint">输入主办方分享的赛事码，或直接打开赛事链接。</text>
      </view>

      <view class="online-action-row rise-in rise-in-1">
        <button class="btn btn-gold create-match-btn" @tap="handleCreate">
          <text>＋ 创建比赛</text>
          <text class="online-action-sub">主办方</text>
        </button>
      </view>

      <view class="section rise-in rise-in-2">
        <view class="section-head">
          <text class="section-title">我的比赛</text>
          <text class="section-sub">主办与参加过的比赛保存在本机</text>
        </view>

        <view v-if="knownError" class="known-error">
          <text class="known-error-text">{{ knownError }}</text>
          <text class="known-error-retry" @tap="retryHealth">重试</text>
        </view>

        <view v-if="knownMatches.length" class="known-list">
          <view
            v-for="item in knownMatches"
            :key="item.code"
            class="known-card card"
            @tap="openKnown(item.code)"
          >
            <view class="known-main">
              <view class="known-title-row">
                <text class="known-title">{{ item.title }}</text>
                <text class="known-phase" :class="'known-phase--' + item.phase">
                  {{ item.phaseLabel }}
                </text>
              </view>
              <text class="known-meta">{{ item.meta }}</text>
              <view class="known-tags">
                <text v-if="item.isHost" class="known-tag known-tag--host">主办方</text>
                <text v-if="item.isEntry" class="known-tag known-tag--entry">已报名</text>
                <text v-if="item.hasSession" class="known-tag known-tag--session">有本机成绩</text>
              </view>
            </view>
            <view class="known-side">
              <text class="known-code num">{{ item.code }}</text>
              <text class="known-arrow">→</text>
            </view>
          </view>
        </view>

        <view v-else class="known-empty card">
          <text class="known-empty-title">还没有比赛</text>
          <text class="known-empty-desc">
            用上面的赛事码加入朋友的比赛，或创建一场属于自己的线上赛。
          </text>
        </view>
      </view>

      <view class="section rise-in rise-in-3">
        <view class="section-head">
          <text class="section-title">怎么比</text>
          <text class="section-sub">无需注册登录</text>
        </view>
        <view class="rules-card card">
          <view class="rule-row">
            <text class="rule-no num">01</text>
            <text class="rule-text">主办方创建比赛，锁定项目、时间窗口、照片要求，生成 6 位赛事码与链接。</text>
          </view>
          <view class="rule-row">
            <text class="rule-no num">02</text>
            <text class="rule-text">参赛者填写昵称与箭馆加入，在同一场里用记分台逐箭记录；每场每人只有一次有效成绩。</text>
          </view>
          <view class="rule-row">
            <text class="rule-no num">03</text>
            <text class="rule-text">全部组记满后提交，服务器按逐箭明细重算总分、X 数与各环数量，并依规则排名。</text>
          </view>
          <view class="rule-row">
            <text class="rule-no num">04</text>
            <text class="rule-text">总环数高者在前；同分依次比 X 数、10+ 数、9、8… 环数；全部相同并列，按提交时间展示。</text>
          </view>
          <view class="rule-row">
            <text class="rule-no num">05</text>
            <text class="rule-text">截止后保留 15 分钟补交宽限；主办方复核照片、作废异常成绩后公布最终榜。</text>
          </view>
        </view>
      </view>

      <view class="online-foot">
        <text>线上赛成绩默认计入训练历史与统计 · 榜单在页面可见时每 12 秒自动刷新</text>
      </view>
    </view>
  </view>
</template>

<style scoped>
.online-shell {
  padding-top: 12px;
  padding-bottom: calc(36px + env(safe-area-inset-bottom));
}

.online-hero {
  position: relative;
  padding: 20px 20px 18px;
  overflow: hidden;
  border-radius: 26px;
  background: var(--hero-bg);
  color: var(--hero-ink);
  box-shadow: 0 18px 40px rgba(9, 28, 22, 0.22);
}

.online-hero-target {
  position: absolute;
  right: -34px;
  top: -34px;
  width: 148px;
  height: 148px;
  opacity: 0.92;
}

.online-hero-eyebrow {
  position: relative;
  color: var(--hero-muted);
  font-size: 11px;
  letter-spacing: 0.1em;
}

.online-hero-title {
  position: relative;
  display: block;
  margin-top: 8px;
  color: var(--hero-ink);
  font-size: 28px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: 0.02em;
}

.online-hero-desc {
  position: relative;
  display: block;
  max-width: 84%;
  margin-top: 8px;
  color: var(--hero-muted);
  font-size: 12px;
  line-height: 1.6;
}

.health-chip {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  margin-top: 14px;
  padding: 0 10px;
  border-radius: 999px;
  background-color: var(--hero-chip);
  color: var(--hero-ink);
  font-size: 11px;
  font-weight: 600;
  box-sizing: border-box;
}

.health-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: #9fb3ac;
}

.health-chip.is-online .health-dot {
  background-color: #8ad2ad;
}

.health-chip.is-offline .health-dot {
  background-color: #ff9a85;
}

.health-chip.is-checking .health-dot {
  animation: pulseDot 1s ease-in-out infinite;
}

.health-retry {
  margin-left: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background-color: rgba(255, 255, 255, 0.2);
  color: var(--hero-ink);
  font-size: 11px;
  cursor: pointer;
}

.online-hero-hint {
  position: relative;
  display: block;
  margin-top: 10px;
  color: var(--hero-muted);
  font-size: 11px;
  line-height: 1.55;
}

.join-card {
  margin-top: 14px;
  padding: 16px;
}

.join-title {
  display: block;
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
}

.join-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}

.join-code-input {
  flex: 1;
  min-width: 0;
  height: 48px;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.join-go-btn {
  flex: 0 0 auto;
  height: 48px;
  padding: 0 16px;
  border-radius: 14px;
  font-size: 14px;
}

.join-error {
  display: block;
  margin-top: 8px;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.5;
}

.join-hint {
  display: block;
  margin-top: 8px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
}

.online-action-row {
  margin-top: 12px;
}

.create-match-btn {
  width: 100%;
}

.online-action-sub {
  padding: 2px 8px;
  border-radius: 999px;
  background-color: rgba(26, 36, 30, 0.14);
  font-size: 10px;
  font-weight: 700;
}

.known-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
  padding: 10px 12px;
  border-radius: 14px;
  background-color: var(--coral-soft);
  color: var(--danger);
  font-size: 11px;
  line-height: 1.5;
}

.known-error-text {
  flex: 1;
  min-width: 0;
}

.known-error-retry {
  flex: 0 0 auto;
  padding: 4px 10px;
  border-radius: 999px;
  background-color: var(--surface);
  color: var(--danger);
  font-weight: 700;
  cursor: pointer;
}

.known-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.known-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 14px 14px 16px;
  cursor: pointer;
}

.known-card:active {
  transform: scale(0.985);
}

.known-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.known-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.known-title {
  flex: 0 1 auto;
  overflow: hidden;
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.known-phase {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  background-color: var(--surface-3);
  color: var(--muted);
  font-size: 10px;
  font-weight: 650;
  white-space: nowrap;
}

.known-phase--open {
  background-color: var(--brand-soft);
  color: var(--brand);
}

.known-phase--grace,
.known-phase--upcoming {
  background-color: var(--gold-soft);
  color: var(--gold-deep);
}

.known-phase--published {
  background-color: var(--blue-soft);
  color: var(--blue);
}

.known-phase--cancelled {
  background-color: var(--coral-soft);
  color: var(--danger);
}

.known-meta {
  margin-top: 5px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
}

.known-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.known-tag {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 7px;
  font-size: 10px;
  font-weight: 650;
}

.known-tag--host {
  background-color: var(--gold-soft);
  color: var(--gold-deep);
}

.known-tag--entry {
  background-color: var(--brand-soft);
  color: var(--brand);
}

.known-tag--session {
  background-color: var(--surface-3);
  color: var(--ink-2);
}

.known-side {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}

.known-code {
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.1em;
}

.known-arrow {
  color: var(--muted);
  font-size: 15px;
}

.known-empty {
  display: flex;
  flex-direction: column;
  padding: 22px 18px;
  text-align: center;
}

.known-empty-title {
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
}

.known-empty-desc {
  margin-top: 6px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}

.rules-card {
  padding: 6px 16px;
}

.rule-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 0;
}

.rule-row + .rule-row {
  border-top: 1px solid var(--line);
}

.rule-no {
  flex: 0 0 auto;
  color: var(--gold-deep);
  font-size: 12px;
  font-weight: 700;
  line-height: 1.6;
}

.rule-text {
  flex: 1;
  min-width: 0;
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.65;
}

.online-foot {
  margin-top: 18px;
  color: var(--faint);
  font-size: 11px;
  line-height: 1.6;
  text-align: center;
}

.theme-contrast .online-hero,
.theme-contrast .known-card,
.theme-contrast .join-card,
.theme-contrast .rules-card {
  border: 2px solid #000000;
}
</style>
