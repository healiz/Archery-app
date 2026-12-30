<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { onHide, onLoad, onShow, onUnload } from '@dcloudio/uni-app'
import AppDialog from '@/components/AppDialog.vue'
import AppTopBar from '@/components/AppTopBar.vue'
import BottomSheet from '@/components/BottomSheet.vue'
import { getBowName, getFace } from '@/core/catalog'
import { formatAvg } from '@/core/format'
import {
  LEADERBOARD_MODES,
  MATCH_GRACE_MS,
  MATCH_LIMITS,
  PHOTO_POLICIES,
  buildMatchSessionConfig,
  canJoinMatchAt,
  canSubmitMatchAt,
  describeRankGap,
  formatCountdown,
  formatMatchDateTime,
  formatPhaseLabel,
  getLeaderboardModeName,
  getPhotoPolicyName,
  normalizeInvalidReason,
  normalizeJoinInput,
  resolveMatchPhase,
  type HostEntryView,
  type HostMutationResponse,
  type LeaderboardRow,
  type MatchDetailResponse,
  type MatchPhase,
} from '@/core/match'
import {
  fetchPhotoDataUrl,
  getMatchDetail,
  hostCancelMatch,
  hostCloseMatch,
  hostExtendMatch,
  hostInvalidateEntry,
  hostPublishMatch,
  hostRestoreEntry,
  joinMatch,
  toOnlineApiError,
} from '@/services/onlineApi'
import { triggerHaptic } from '@/services/feedback'
import { useOnlineStore } from '@/stores/online'
import { useSessionStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import {
  navigateBack,
  openOnlineHub,
  openResult,
  replaceWithScoring,
} from '@/utils/navigation'

type EventTone = 'join' | 'submit' | 'host' | 'alert'

const POLL_MS = 12000
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const QUICK_EXTEND_OPTIONS = [
  { label: '+1 小时', ms: HOUR_MS },
  { label: '+6 小时', ms: 6 * HOUR_MS },
  { label: '+1 天', ms: DAY_MS },
  { label: '+3 天', ms: 3 * DAY_MS },
]

const settingsStore = useSettingsStore()
const onlineStore = useOnlineStore()
const sessionStore = useSessionStore()
const themeClass = computed(() => settingsStore.themeClass)

const code = ref('')
const createdFlag = ref(false)
const submittedFlag = ref(false)
const loading = ref(true)
const refreshing = ref(false)
const fatalError = ref('')
const syncError = ref('')
const detail = ref<MatchDetailResponse | null>(null)
const serverOffsetMs = ref(0)
const nowMs = ref(Date.now())
const lastPhase = ref<MatchPhase | ''>('')

function normalizeCode(value: string): string {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6)
}

onLoad(async (options) => {
  settingsStore.load()
  onlineStore.ensureLoaded()
  code.value = normalizeCode(options?.code ? decodeURIComponent(String(options.code)) : '')
  createdFlag.value = String(options?.created ?? '') === '1'
  submittedFlag.value = String(options?.submitted ?? '') === '1'
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }
  if (code.value.length !== 6) {
    fatalError.value = '赛事码无效，请从线上赛入口输入 6 位赛事码或打开完整比赛链接。'
    loading.value = false
    return
  }
  await sessionStore.ensureReady()
  await refresh(true)
})

onShow(() => {
  settingsStore.load()
  pageShown = true
  startTimers()
  if (detail.value) void refresh(false)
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

// ---------------------------------------------------------------------------
// 轮询与倒计时（页面可见时每 12 秒刷新；以服务器时间偏移计算倒计时）
// ---------------------------------------------------------------------------
let pageShown = false
let tickTimer: ReturnType<typeof setInterval> | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
let refreshSeq = 0

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden'
}

function startPollTimer() {
  if (pollTimer || !pageShown || isDocumentHidden()) return
  pollTimer = setInterval(() => {
    if (!refreshing.value) void refresh(false)
  }, POLL_MS)
}

function stopPollTimer() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function startTimers() {
  if (tickTimer) clearInterval(tickTimer)
  tickTimer = setInterval(() => {
    nowMs.value = Date.now()
  }, 1000)
  startPollTimer()
}

function stopTimers() {
  if (tickTimer) {
    clearInterval(tickTimer)
    tickTimer = null
  }
  stopPollTimer()
}

function handleVisibilityChange() {
  if (!pageShown) return
  if (isDocumentHidden()) {
    stopPollTimer()
  } else {
    nowMs.value = Date.now()
    void refresh(false)
    startPollTimer()
  }
}

function applyServerTime(serverNow: string): void {
  const ms = Date.parse(serverNow)
  if (Number.isFinite(ms)) serverOffsetMs.value = ms - Date.now()
  nowMs.value = Date.now()
}

async function refresh(showLoading = false): Promise<void> {
  if (!code.value) return
  const seq = ++refreshSeq
  refreshing.value = true
  if (showLoading) loading.value = true
  try {
    const res = await getMatchDetail(code.value, onlineStore.authFor(code.value), onlineStore.deviceId)
    if (seq !== refreshSeq) return
    detail.value = res
    syncError.value = ''
    fatalError.value = ''
    applyServerTime(res.serverNow)
    onlineStore.applyDetail(code.value, res)
    prefillJoinForm(res)
  } catch (error) {
    if (seq !== refreshSeq) return
    const apiError = toOnlineApiError(error)
    if (!detail.value) {
      fatalError.value = apiError.message
    } else {
      syncError.value = apiError.offline
        ? '暂时无法连接比赛服务，当前显示的是上次同步的数据'
        : apiError.message
    }
  } finally {
    if (seq === refreshSeq) {
      loading.value = false
      refreshing.value = false
    }
  }
}

// ---------------------------------------------------------------------------
// 阶段、倒计时与提交 / 加入资格
// ---------------------------------------------------------------------------
const match = computed(() => detail.value?.match ?? null)
const phase = computed<MatchPhase | null>(() => {
  if (!match.value) return null
  return resolveMatchPhase(match.value, serverNowDate.value, graceMs.value)
})
const graceMs = computed(() => {
  const m = match.value
  if (!m) return MATCH_GRACE_MS
  const diff = Date.parse(m.graceEndsAt) - Date.parse(m.closesAt)
  return Number.isFinite(diff) && diff >= 0 ? diff : MATCH_GRACE_MS
})
const serverNowMs = computed(() => nowMs.value + serverOffsetMs.value)
const serverNowDate = computed(() => new Date(serverNowMs.value))

watch(phase, (next) => {
  const prev = lastPhase.value
  lastPhase.value = next ?? ''
  if (!prev || !next || prev === next) return
  // 阶段切换（开赛 / 截止进入宽限 / 宽限结束）时立即向服务器确认最新状态。
  if (next !== 'published' && next !== 'cancelled') void refresh(false)
})

const phaseLabel = computed(() => (phase.value ? formatPhaseLabel(phase.value) : ''))
const phaseTone = computed(() => {
  switch (phase.value) {
    case 'upcoming':
      return 'upcoming'
    case 'open':
      return 'open'
    case 'grace':
      return 'grace'
    case 'closed':
      return 'closed'
    case 'published':
      return 'published'
    case 'cancelled':
      return 'cancelled'
    default:
      return 'closed'
  }
})

const countdown = computed<{ label: string; text: string } | null>(() => {
  const m = match.value
  if (!m || !phase.value) return null
  const now = serverNowMs.value
  if (phase.value === 'upcoming') {
    return { label: '距开赛', text: formatCountdown(Date.parse(m.startsAt) - now) }
  }
  if (phase.value === 'open') {
    return { label: '距截止', text: formatCountdown(Date.parse(m.closesAt) - now) }
  }
  if (phase.value === 'grace') {
    return { label: '补交宽限剩余', text: formatCountdown(Date.parse(m.graceEndsAt) - now) }
  }
  return null
})

const phaseNote = computed(() => {
  const m = match.value
  if (!m || !phase.value) return ''
  switch (phase.value) {
    case 'upcoming':
      return `比赛尚未开始，将于 ${formatMatchDateTime(m.startsAt)} 开赛；现在可以先加入并熟悉规则。`
    case 'open':
      return `比赛进行中，截止时间 ${formatMatchDateTime(m.closesAt)}；截止后仍有 ${Math.round(graceMs.value / 60000)} 分钟补交宽限。`
    case 'grace':
      return `已到截止时间，补交宽限期至 ${formatMatchDateTime(m.graceEndsAt)}；宽限结束后主办方才能公布最终榜。`
    case 'closed':
      return '补交宽限期已结束，等待主办方复核并公布最终榜。'
    case 'published':
      return m.publishedAt
        ? `最终榜已于 ${formatMatchDateTime(m.publishedAt)} 公布。`
        : '最终榜已公布。'
    case 'cancelled':
      return '比赛已被主办方取消。'
    default:
      return ''
  }
})

const configText = computed(() => {
  const m = match.value
  if (!m) return ''
  const face = getFace(m.config.faceId)
  const totalArrows = m.config.endsCount * m.config.arrowsPerEnd
  const maxScore = totalArrows * (face.allowedScores[0] ?? 10)
  return `${getBowName(m.config.bowType)} · ${m.config.distanceM}m · ${face.name} · ${m.config.endsCount} 组 × ${m.config.arrowsPerEnd} 箭 · 满分 ${maxScore} 环`
})

const policyText = computed(() => {
  const m = match.value
  if (!m) return ''
  return `${getLeaderboardModeName(m.leaderboardMode)} · 照片${getPhotoPolicyName(m.photoPolicy)}`
})

const leaderboardModeDesc = computed(() => {
  const m = match.value
  if (!m) return ''
  return LEADERBOARD_MODES.find((item) => item.id === m.leaderboardMode)?.desc ?? ''
})

const photoPolicyDesc = computed(() => {
  const m = match.value
  if (!m) return ''
  return PHOTO_POLICIES.find((item) => item.id === m.photoPolicy)?.desc ?? ''
})

const canSubmitNow = computed(() => {
  const m = match.value
  if (!m) return false
  return canSubmitMatchAt(m, serverNowDate.value, graceMs.value)
})

const submitUnavailableReason = computed(() => {
  if (canSubmitNow.value) return ''
  switch (phase.value) {
    case 'upcoming':
      return '比赛尚未开始，开赛后才能开始记分并提交成绩。'
    case 'grace':
      return '已到截止时间，补交宽限期已结束，无法再提交成绩。'
    case 'closed':
      return '比赛已截止且补交宽限期已结束，无法再提交成绩。'
    case 'published':
      return '最终榜已公布，无法再提交成绩。'
    case 'cancelled':
      return '比赛已取消，无法提交成绩。'
    default:
      return '比赛当前不在可提交时间内，无法再提交成绩。'
  }
})

// ---------------------------------------------------------------------------
// 参赛者：加入 / 我的成绩 / 继续记分
// ---------------------------------------------------------------------------
const myEntry = computed(() => detail.value?.myEntry ?? null)
const myLink = computed(() => onlineStore.getLink(code.value))
const mySessionId = computed(() => myLink.value?.entry?.sessionId ?? null)
const myLocalSession = computed(() =>
  mySessionId.value ? sessionStore.sessionById(mySessionId.value) : undefined,
)
const activeMatchSession = computed(() => {
  const entryId = myEntry.value?.id
  if (!entryId) return undefined
  return sessionStore.sessions.find(
    (item) =>
      !item.deletedAt &&
      item.status === 'active' &&
      item.online &&
      item.online.matchCode === code.value &&
      item.online.entryId === entryId,
  )
})

const joinNickname = ref('')
const joinClub = ref('')
const joinError = ref('')
const joining = ref(false)
const starting = ref(false)

function prefillJoinForm(res: MatchDetailResponse): void {
  if (res.myEntry) return
  const local = onlineStore.getLink(code.value)
  if (!joinNickname.value) {
    joinNickname.value = local?.entry?.nickname || onlineStore.lastNickname || ''
  }
  if (!joinClub.value) {
    joinClub.value = local?.entry?.club || onlineStore.lastClub || ''
  }
}

const canJoinNow = computed(() => {
  const m = match.value
  if (!m || myEntry.value) return false
  return canJoinMatchAt(m, m.participantCount, m.participantLimit, serverNowDate.value, graceMs.value)
})

const joinUnavailableText = computed(() => {
  const m = match.value
  if (!m || myEntry.value || canJoinNow.value) return ''
  if (
    (phase.value === 'upcoming' || phase.value === 'open' || phase.value === 'grace') &&
    m.participantCount >= m.participantLimit
  ) {
    return `参赛人数已满（${m.participantLimit} 人），无法再加入`
  }
  if (phase.value === 'closed') return '比赛已截止，无法再加入'
  if (phase.value === 'published') return '最终榜已公布，报名已结束'
  if (phase.value === 'cancelled') return '比赛已取消，无法加入'
  return '当前无法加入比赛'
})

async function handleJoin() {
  if (joining.value || !match.value) return
  joinError.value = ''
  const normalized = normalizeJoinInput({
    deviceId: onlineStore.deviceId,
    nickname: joinNickname.value,
    club: joinClub.value,
  })
  if (!normalized.ok) {
    joinError.value = normalized.error
    return
  }
  joining.value = true
  try {
    const res = await joinMatch(code.value, normalized.value, onlineStore.authFor(code.value))
    onlineStore.saveJoin(code.value, res)
    onlineStore.setLastParticipant(normalized.value.nickname, normalized.value.club)
    triggerHaptic(settingsStore.haptics, 8)
    uni.showToast({ title: '已加入比赛', icon: 'none' })
    await refresh(false)
  } catch (error) {
    joinError.value = toOnlineApiError(error).message
  } finally {
    joining.value = false
  }
}

async function handleStartScoring() {
  const m = match.value
  const entry = myEntry.value
  if (!m || !entry || starting.value) return
  if (!canSubmitNow.value) {
    uni.showToast({ title: '当前不在可提交时间内', icon: 'none' })
    return
  }
  starting.value = true
  try {
    const existing = activeMatchSession.value
    if (existing) {
      onlineStore.bindSession(code.value, existing.id)
      replaceWithScoring(existing.id)
      return
    }
    const created = await sessionStore.startSession(buildMatchSessionConfig(m), {
      matchCode: code.value,
      entryId: entry.id,
      matchTitle: m.title,
      photoPolicy: m.photoPolicy,
    })
    if (!created) {
      uni.showToast({ title: '创建本机记分记录失败，请检查存储空间', icon: 'none' })
      return
    }
    onlineStore.bindSession(code.value, created.id)
    replaceWithScoring(created.id)
  } finally {
    starting.value = false
  }
}

const scoringButtonLabel = computed(() => {
  if (activeMatchSession.value) return '继续比赛记分'
  if (myEntry.value?.invalidations.length) return '重新记分并提交'
  return '开始比赛记分'
})

const myScorecard = computed(() => myEntry.value?.scorecard ?? null)
const myInvalidations = computed(() => myEntry.value?.invalidations ?? [])
const myRankText = computed(() => {
  const entry = myEntry.value
  const lb = detail.value?.leaderboard
  if (!entry?.scorecard) return ''
  if (!lb?.visible) return '榜单尚未公布，公布后显示名次'
  if (!entry.rankInfo) return lb.provisional ? '主办方预览中，名次待正式公布' : ''
  return `${entry.rankInfo.rankLabel} · ${describeRankGap(entry.rankInfo)}`
})

function handleOpenMyResult() {
  if (myLocalSession.value) openResult(myLocalSession.value.id)
}

// ---------------------------------------------------------------------------
// 榜单
// ---------------------------------------------------------------------------
const leaderboard = computed(() => detail.value?.leaderboard ?? null)
const leaderboardRows = computed<LeaderboardRow[]>(() => leaderboard.value?.rows ?? [])
const leaderboardVisible = computed(() => Boolean(leaderboard.value?.visible))

function rankCellText(row: LeaderboardRow): string {
  return row.rank === 1 ? '1' : String(row.rank)
}

// ---------------------------------------------------------------------------
// 主办方管理
// ---------------------------------------------------------------------------
const hostData = computed(() => detail.value?.hostData ?? null)
const hostEntries = computed<HostEntryView[]>(() => hostData.value?.entries ?? [])
const hostEvents = computed(() => hostData.value?.events ?? [])
const hostCounts = computed(
  () =>
    hostData.value?.counts ?? {
      entries: 0,
      submitted: 0,
      valid: 0,
      pending: 0,
      invalidated: 0,
    },
)
const hostToken = computed(() => myLink.value?.hostToken ?? '')
const isHost = computed(() => Boolean(detail.value?.isHost && hostToken.value))
const hostActionBusy = ref(false)

const canExtendNow = computed(
  () =>
    phase.value === 'upcoming' ||
    phase.value === 'open' ||
    phase.value === 'grace' ||
    phase.value === 'closed',
)
const canCloseNow = computed(() => phase.value === 'open')
const canPublishNow = computed(() => phase.value === 'closed')
const canCancelNow = computed(
  () =>
    phase.value === 'upcoming' ||
    phase.value === 'open' ||
    phase.value === 'grace' ||
    phase.value === 'closed',
)
const publishHint = computed(() => {
  switch (phase.value) {
    case 'upcoming':
      return '请先开赛并截止比赛，宽限期结束后再公布最终榜'
    case 'open':
      return '请先截止比赛，补交宽限期结束后再公布最终榜'
    case 'grace':
      return '补交宽限期尚未结束，暂时不能公布最终榜'
    case 'published':
      return '最终榜已公布，成绩已锁定'
    case 'cancelled':
      return '比赛已取消'
    default:
      return ''
  }
})

function entryStateText(entry: HostEntryView): string {
  if (entry.scorecard) return '已提交'
  if (entry.invalidations.length > 0) return '已作废'
  return '未提交'
}

function entryStateClass(entry: HostEntryView): string {
  if (entry.scorecard) return 'is-submitted'
  if (entry.invalidations.length > 0) return 'is-invalid'
  return 'is-pending'
}

function latestInvalidationReason(entry: HostEntryView): string {
  const last = entry.invalidations[entry.invalidations.length - 1]
  return last ? last.reason : ''
}

function eventTag(type: string): { text: string; tone: EventTone } {
  switch (type) {
    case 'created':
      return { text: '创建', tone: 'host' }
    case 'joined':
      return { text: '加入', tone: 'join' }
    case 'submitted':
      return { text: '提交', tone: 'submit' }
    case 'invalidated':
    case 'restored':
      return { text: type === 'invalidated' ? '作废' : '恢复', tone: 'alert' }
    case 'published':
    case 'cancelled':
      return { text: type === 'published' ? '公布' : '取消', tone: 'alert' }
    default:
      return { text: '主办方', tone: 'host' }
  }
}

function notifyError(error: unknown): void {
  const apiError = toOnlineApiError(error)
  uni.showToast({ title: apiError.message, icon: 'none', duration: 2800 })
}

function applyHostMutation(response: HostMutationResponse): void {
  applyServerTime(response.serverNow)
  onlineStore.applySnapshot(code.value, response.match)
  if (detail.value) {
    detail.value = {
      ...detail.value,
      serverNow: response.serverNow,
      match: response.match,
      hostData: response.hostData,
    }
  }
}

async function finishHostMutation(response: HostMutationResponse, message: string): Promise<void> {
  applyHostMutation(response)
  uni.showToast({ title: message, icon: 'none' })
  await refresh(false)
}

// --- 延长截止时间 ---
const extendVisible = ref(false)
const extendDate = ref('')
const extendTime = ref('')
const extendError = ref('')
const extending = ref(false)

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function splitLocal(ms: number): { date: string; time: string } {
  const d = new Date(ms)
  return {
    date: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
    time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
  }
}

function parseLocal(dateText: string, timeText: string): number | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText)
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(timeText)
  if (!dateMatch || !timeMatch) return null
  const date = new Date(
    Number(dateMatch[1]),
    Number(dateMatch[2]) - 1,
    Number(dateMatch[3]),
    Number(timeMatch[1]),
    Number(timeMatch[2]),
    0,
    0,
  )
  const ms = date.getTime()
  return Number.isFinite(ms) ? ms : null
}

function openExtendSheet() {
  const m = match.value
  if (!m) return
  const base = Math.max(serverNowMs.value, Date.parse(m.closesAt))
  const target = splitLocal(base + HOUR_MS)
  extendDate.value = target.date
  extendTime.value = target.time
  extendError.value = ''
  extendVisible.value = true
}

function quickExtend(ms: number) {
  const m = match.value
  if (!m) return
  const base = Math.max(serverNowMs.value, Date.parse(m.closesAt))
  const target = splitLocal(base + ms)
  extendDate.value = target.date
  extendTime.value = target.time
  extendError.value = ''
}

const extendPreview = computed<{ valid: boolean; iso: string; message: string }>(() => {
  const m = match.value
  if (!m) return { valid: false, iso: '', message: '比赛数据未加载' }
  const newMs = parseLocal(extendDate.value, extendTime.value)
  if (newMs === null) return { valid: false, iso: '', message: '请选择新的截止日期与时间' }
  const oldMs = Date.parse(m.closesAt)
  if (newMs <= oldMs) {
    return { valid: false, iso: '', message: `新截止时间必须晚于当前截止时间（${formatMatchDateTime(m.closesAt)}）` }
  }
  if (newMs <= serverNowMs.value) {
    return { valid: false, iso: '', message: '新截止时间必须晚于现在' }
  }
  if (newMs - Date.parse(m.startsAt) > MATCH_LIMITS.durationMaxMs) {
    return { valid: false, iso: '', message: '截止时间最多比开始时间晚 31 天' }
  }
  return {
    valid: true,
    iso: new Date(newMs).toISOString(),
    message: `新截止时间：${formatMatchDateTime(new Date(newMs).toISOString())}`,
  }
})

function onExtendDate(event: { detail?: { value?: string } }) {
  extendDate.value = String(event?.detail?.value ?? extendDate.value)
  extendError.value = ''
}

function onExtendTime(event: { detail?: { value?: string } }) {
  extendTime.value = String(event?.detail?.value ?? extendTime.value)
  extendError.value = ''
}

async function submitExtend() {
  if (extending.value) return
  extendError.value = ''
  if (!extendPreview.value.valid) {
    extendError.value = extendPreview.value.message
    return
  }
  extending.value = true
  try {
    const m = match.value
    const wasClosed = m?.status === 'closed'
    const res = await hostExtendMatch(code.value, hostToken.value, extendPreview.value.iso)
    extendVisible.value = false
    await finishHostMutation(
      res,
      wasClosed ? '已延长截止时间并重新开放提交' : '已延长截止时间',
    )
  } catch (error) {
    extendError.value = toOnlineApiError(error).message
  } finally {
    extending.value = false
  }
}

// --- 截止 / 公布 / 取消（带确认弹窗） ---
const showCloseConfirm = ref(false)
const showPublishConfirm = ref(false)
const showCancelConfirm = ref(false)

async function confirmHostClose() {
  if (hostActionBusy.value) return
  hostActionBusy.value = true
  try {
    const res = await hostCloseMatch(code.value, hostToken.value)
    showCloseConfirm.value = false
    await finishHostMutation(res, '已截止比赛，进入补交宽限期')
  } catch (error) {
    showCloseConfirm.value = false
    notifyError(error)
  } finally {
    hostActionBusy.value = false
  }
}

async function confirmHostPublish() {
  if (hostActionBusy.value) return
  hostActionBusy.value = true
  try {
    const res = await hostPublishMatch(code.value, hostToken.value)
    showPublishConfirm.value = false
    await finishHostMutation(res, '最终榜已公布')
  } catch (error) {
    showPublishConfirm.value = false
    notifyError(error)
  } finally {
    hostActionBusy.value = false
  }
}

async function confirmHostCancel() {
  if (hostActionBusy.value) return
  hostActionBusy.value = true
  try {
    const res = await hostCancelMatch(code.value, hostToken.value)
    showCancelConfirm.value = false
    await finishHostMutation(res, '比赛已取消')
  } catch (error) {
    showCancelConfirm.value = false
    notifyError(error)
  } finally {
    hostActionBusy.value = false
  }
}

// --- 作废 / 恢复成绩 ---
const invalidateVisible = ref(false)
const invalidateTarget = ref<HostEntryView | null>(null)
const invalidateReason = ref('')
const invalidateError = ref('')
const invalidating = ref(false)
const restoreTarget = ref<HostEntryView | null>(null)
const restoring = ref(false)

function openInvalidateSheet(entry: HostEntryView) {
  invalidateTarget.value = entry
  invalidateReason.value = ''
  invalidateError.value = ''
  invalidateVisible.value = true
}

function closeInvalidateSheet() {
  if (invalidating.value) return
  invalidateVisible.value = false
  invalidateTarget.value = null
}

async function submitInvalidate() {
  if (invalidating.value || !invalidateTarget.value) return
  invalidateError.value = ''
  const normalized = normalizeInvalidReason(invalidateReason.value)
  if (!normalized.ok) {
    invalidateError.value = normalized.error
    return
  }
  invalidating.value = true
  const target = invalidateTarget.value
  try {
    const res = await hostInvalidateEntry(code.value, target.id, hostToken.value, normalized.value)
    invalidateVisible.value = false
    invalidateTarget.value = null
    await finishHostMutation(res, `已作废 ${target.nickname} 的成绩`)
  } catch (error) {
    invalidateError.value = toOnlineApiError(error).message
  } finally {
    invalidating.value = false
  }
}

function requestRestore(entry: HostEntryView) {
  restoreTarget.value = entry
}

async function confirmRestore() {
  const target = restoreTarget.value
  if (!target || restoring.value || hostActionBusy.value) return
  restoring.value = true
  hostActionBusy.value = true
  try {
    const res = await hostRestoreEntry(code.value, target.id, hostToken.value)
    restoreTarget.value = null
    await finishHostMutation(res, `已恢复 ${target.nickname} 的成绩`)
  } catch (error) {
    restoreTarget.value = null
    notifyError(error)
  } finally {
    restoring.value = false
    hostActionBusy.value = false
  }
}

// --- 照片查看 ---
const photoSheet = reactive({
  visible: false,
  loading: false,
  error: '',
  dataUrl: '',
  title: '',
  meta: '',
})
let photoSeq = 0

function formatPhotoMeta(photo: { mime: string; size: number }): string {
  const kb = Math.max(1, Math.round(photo.size / 1024))
  const type = photo.mime === 'image/png' ? 'PNG' : photo.mime === 'image/webp' ? 'WebP' : 'JPG'
  return `${type} · ${kb} KB`
}

async function openPhoto(entryId: string, title: string, auth: { hostToken?: string; entryToken?: string }, meta: string) {
  const seq = ++photoSeq
  photoSheet.visible = true
  photoSheet.loading = true
  photoSheet.error = ''
  photoSheet.dataUrl = ''
  photoSheet.title = title
  photoSheet.meta = meta
  try {
    const dataUrl = await fetchPhotoDataUrl(code.value, entryId, auth)
    if (seq !== photoSeq) return
    photoSheet.dataUrl = dataUrl
  } catch (error) {
    if (seq !== photoSeq) return
    photoSheet.error = toOnlineApiError(error).message
  } finally {
    if (seq === photoSeq) photoSheet.loading = false
  }
}

function openEntryPhoto(entry: HostEntryView) {
  if (!entry.scorecard?.photo) return
  void openPhoto(
    entry.id,
    `${entry.nickname} 的靶纸照片`,
    { hostToken: hostToken.value },
    formatPhotoMeta(entry.scorecard.photo),
  )
}

function openMyPhoto() {
  const entry = myEntry.value
  const card = entry?.scorecard
  if (!entry || !card?.photo) return
  void openPhoto(
    entry.id,
    '我的靶纸照片',
    { entryToken: myLink.value?.entry?.entryToken },
    formatPhotoMeta(card.photo),
  )
}

// ---------------------------------------------------------------------------
// 分享与导航
// ---------------------------------------------------------------------------
function buildShareLink(): string {
  // #ifdef H5
  if (typeof window !== 'undefined' && window.location) {
    return `${window.location.origin}${window.location.pathname}#/pages/match/match?code=${code.value}`
  }
  // #endif
  return ''
}

const shareLink = computed(() => buildShareLink())

function copyText(text: string, okMessage: string) {
  if (!text) {
    uni.showToast({ title: '当前环境不支持复制链接，请复制赛事码分享', icon: 'none' })
    return
  }
  uni.setClipboardData({
    data: text,
    success: () => uni.showToast({ title: okMessage, icon: 'none' }),
    fail: () => uni.showToast({ title: '复制失败，请长按手动复制', icon: 'none' }),
  })
}

function handleBack() {
  navigateBack('/pages/online/online')
}

function handleRetry() {
  void refresh(true)
}
</script>

<template>
  <view class="page match-page" :class="themeClass">
    <AppTopBar title="比赛详情" :back="true" @back="handleBack">
      <template #right>
        <view v-if="detail" class="match-sync-chip" :class="{ 'is-busy': refreshing }">
          <text class="match-sync-dot"></text>
          <text>{{ refreshing ? '同步中' : '已同步' }}</text>
        </view>
      </template>
    </AppTopBar>

    <view v-if="loading && !detail" class="page-shell match-state-wrap">
      <view class="state-card card">
        <view class="state-target target-face"></view>
        <text class="state-title">正在读取比赛…</text>
        <text class="state-desc">正在向比赛服务确认赛事信息与最新榜单。</text>
      </view>
    </view>

    <view v-else-if="fatalError && !detail" class="page-shell match-state-wrap">
      <view class="state-card card">
        <view class="state-target target-face"></view>
        <text class="state-title serif">无法打开比赛</text>
        <text class="state-desc">{{ fatalError }}</text>
        <view class="state-actions">
          <button v-if="code.length === 6" class="btn btn-primary btn-sm" @tap="handleRetry">
            重新读取
          </button>
          <button class="btn btn-ghost btn-sm" @tap="openOnlineHub">返回线上赛</button>
        </view>
      </view>
    </view>

    <view v-if="detail && match" class="page-shell match-shell">
      <view v-if="createdFlag && isHost" class="match-banner match-banner--success rise-in">
        <text class="match-banner-mark">✓</text>
        <text class="match-banner-text">
          比赛已创建。把赛事码或链接发给参赛者，他们无需注册即可加入。
        </text>
      </view>
      <view v-if="submittedFlag" class="match-banner match-banner--success rise-in">
        <text class="match-banner-mark">✓</text>
        <text class="match-banner-text">
          成绩已提交并锁定。每场每人只有一次有效成绩，主办方可在宽限期结束后复核公布。
        </text>
      </view>
      <view v-if="syncError" class="match-banner match-banner--warn rise-in">
        <text class="match-banner-mark">!</text>
        <text class="match-banner-text">{{ syncError }}</text>
        <text class="match-banner-action" @tap="handleRetry">重试</text>
      </view>

      <!-- 比赛头图 -->
      <view class="match-hero rise-in">
        <view class="match-hero-top">
          <text class="phase-pill" :class="'phase-pill--' + phaseTone">{{ phaseLabel }}</text>
          <view class="code-copy" @tap="copyText(code, '已复制赛事码')">
            <text class="code-label">赛事码</text>
            <text class="code-value num">{{ code }}</text>
          </view>
        </view>
        <text class="match-title serif">{{ match.title }}</text>
        <text class="match-host">主办方：{{ match.hostName }}</text>
        <text v-if="match.description" class="match-desc">{{ match.description }}</text>

        <view v-if="countdown" class="countdown-box">
          <text class="countdown-label">{{ countdown.label }}</text>
          <text class="countdown-value num">{{ countdown.text }}</text>
        </view>
        <view v-else-if="phase === 'closed' && isHost" class="countdown-box countdown-box--done">
          <text class="countdown-label">补交宽限期已结束</text>
          <text class="countdown-done-text">复核成绩后可公布最终榜</text>
        </view>
        <view v-else-if="phase === 'published'" class="countdown-box countdown-box--done">
          <text class="countdown-label">最终榜已公布</text>
          <text class="countdown-done-text">成绩已锁定</text>
        </view>
        <view v-else-if="phase === 'cancelled'" class="countdown-box countdown-box--done">
          <text class="countdown-label">比赛已取消</text>
          <text class="countdown-done-text">不再接受提交</text>
        </view>

        <text class="phase-note">{{ phaseNote }}</text>

        <view class="hero-facts">
          <view class="hero-fact">
            <text class="hero-fact-label">报名</text>
            <text class="hero-fact-value num">{{ match.participantCount }} / {{ match.participantLimit }} 人</text>
          </view>
          <view class="hero-fact">
            <text class="hero-fact-label">有效提交</text>
            <text class="hero-fact-value num">{{ match.submissionCount }} 份</text>
          </view>
          <view class="hero-fact">
            <text class="hero-fact-label">照片要求</text>
            <text class="hero-fact-value">{{ getPhotoPolicyName(match.photoPolicy) }}</text>
          </view>
        </view>

        <view v-if="isHost" class="share-row">
          <button class="share-btn" @tap="copyText(code, '已复制赛事码')">
            <text>复制赛事码</text>
          </button>
          <button class="share-btn" @tap="copyText(shareLink, '已复制比赛链接')">
            <text>复制比赛链接</text>
          </button>
        </view>
      </view>

      <!-- 比赛规则与项目 -->
      <view class="info-card card rise-in rise-in-1">
        <view class="info-row">
          <text class="info-label">比赛项目</text>
          <text class="info-value">{{ configText }}</text>
        </view>
        <view class="info-row">
          <text class="info-label">时间窗口</text>
          <text class="info-value">
            {{ formatMatchDateTime(match.startsAt) }} — {{ formatMatchDateTime(match.closesAt) }}
          </text>
        </view>
        <view class="info-row">
          <text class="info-label">补交宽限</text>
          <text class="info-value">
            截止后 {{ Math.round(graceMs / 60000) }} 分钟（至 {{ formatMatchDateTime(match.graceEndsAt) }}）
          </text>
        </view>
        <view class="info-row">
          <text class="info-label">排名规则</text>
          <text class="info-value">总环数 → X 数 → 10+ 数 → 9、8… 各环数量；全部相同并列</text>
        </view>
        <view class="info-row">
          <text class="info-label">榜单与照片</text>
          <text class="info-value">{{ policyText }}（{{ leaderboardModeDesc }}；{{ photoPolicyDesc }}）</text>
        </view>
      </view>

      <!-- 加入比赛 -->
      <view v-if="!myEntry && canJoinNow" class="section rise-in rise-in-1">
        <view class="section-head">
          <text class="section-title">加入比赛</text>
          <text class="section-sub">无需注册登录</text>
        </view>
        <view class="join-card card">
          <view class="field">
            <text class="field-label">昵称</text>
            <input
              v-model="joinNickname"
              class="text-input"
              :maxlength="MATCH_LIMITS.nicknameMax"
              placeholder="榜单上显示的名字"
              placeholder-class="input-placeholder"
            />
          </view>
          <view class="field">
            <text class="field-label">所属箭馆</text>
            <input
              v-model="joinClub"
              class="text-input"
              :maxlength="MATCH_LIMITS.clubMax"
              placeholder="例：城南箭馆 / 个人练习"
              placeholder-class="input-placeholder"
            />
          </view>
          <text v-if="joinError" class="field-error">{{ joinError }}</text>
          <button class="btn btn-primary btn-block join-submit" :disabled="joining" @tap="handleJoin">
            <text>{{ joining ? '正在加入…' : '加入比赛' }}</text>
            <text v-if="!joining" class="arrow-right">→</text>
          </button>
          <text class="join-note">
            同一设备在同一场比赛只能有一条参赛记录；记满全部组并提交后成绩锁定。榜单公布方式：{{ getLeaderboardModeName(match.leaderboardMode) }}。
          </text>
        </view>
      </view>

      <view
        v-else-if="!myEntry && joinUnavailableText"
        class="notice-card card rise-in rise-in-1"
      >
        <text class="notice-mark">i</text>
        <text class="notice-text">{{ joinUnavailableText }}</text>
      </view>

      <!-- 我的成绩 -->
      <view v-if="myEntry" class="section rise-in rise-in-1">
        <view class="section-head">
          <text class="section-title">我的成绩</text>
          <text class="section-sub">{{ myEntry.nickname }} · {{ myEntry.club }}</text>
        </view>
        <view class="my-card card">
          <view v-if="myScorecard" class="my-score-block">
            <view class="my-score-top">
              <view class="my-total-wrap">
                <text class="my-total-label">提交总环数</text>
                <view class="my-total-row">
                  <text class="my-total num">{{ myScorecard.summary.totalScore }}</text>
                  <text class="my-total-unit">环</text>
                </view>
              </view>
              <view class="my-rank-wrap">
                <text class="my-rank-tag">已提交 · 已锁定</text>
                <text class="my-rank-text">{{ myRankText }}</text>
              </view>
            </view>
            <view class="my-metrics">
              <view class="my-metric">
                <text class="my-metric-value num">{{ myScorecard.summary.xCount }}</text>
                <text class="my-metric-label">X 数</text>
              </view>
              <view class="my-metric">
                <text class="my-metric-value num">{{ myScorecard.summary.tenCount }}</text>
                <text class="my-metric-label">10+ 数</text>
              </view>
              <view class="my-metric">
                <text class="my-metric-value num">{{ myScorecard.summary.missCount }}</text>
                <text class="my-metric-label">脱靶</text>
              </view>
              <view class="my-metric">
                <text class="my-metric-value num">{{ formatAvg(myScorecard.summary.totalScore / Math.max(1, match.config.endsCount * match.config.arrowsPerEnd)) }}</text>
                <text class="my-metric-label">平均箭值</text>
              </view>
            </view>
            <text class="my-submit-time">提交于 {{ formatMatchDateTime(myScorecard.submittedAt) }}</text>
            <view class="my-actions">
              <button v-if="myScorecard.photo" class="btn btn-ghost btn-sm my-action-btn" @tap="openMyPhoto">
                查看我的靶纸
              </button>
              <button
                v-if="myLocalSession"
                class="btn btn-ghost btn-sm my-action-btn"
                @tap="handleOpenMyResult"
              >
                本机成绩单
              </button>
            </view>
          </view>

          <view v-else class="my-pending-block">
            <text class="my-pending-title">
              {{ myInvalidations.length ? '原成绩已被主办方作废' : '尚未提交成绩' }}
            </text>
            <text class="my-pending-desc">
              {{
                canSubmitNow
                  ? '用记分台逐箭记录，记满全部组后提交；提交后成绩锁定，服务器会重新校验并排名。'
                  : submitUnavailableReason
              }}
            </text>
            <view v-if="myInvalidations.length" class="invalidation-list">
              <view
                v-for="(item, index) in myInvalidations.slice().reverse()"
                :key="index"
                class="invalidation-row"
              >
                <text class="invalidation-title">
                  作废于 {{ formatMatchDateTime(item.invalidatedAt) }} · 原成绩 {{ item.scorecard.summary.totalScore }} 环
                </text>
                <text class="invalidation-reason">原因：{{ item.reason }}</text>
              </view>
            </view>
            <button
              v-if="canSubmitNow"
              class="btn btn-primary btn-block my-start-btn"
              :disabled="starting"
              @tap="handleStartScoring"
            >
              <text>{{ starting ? '正在准备记分台…' : scoringButtonLabel }}</text>
              <text v-if="!starting" class="arrow-right">→</text>
            </button>
            <view v-if="myInvalidations.length && !canSubmitNow" class="my-invalid-history">
              <text
                v-for="(item, index) in myInvalidations.slice().reverse()"
                :key="'r' + index"
                class="invalidation-row-simple"
              >
                作废原因：{{ item.reason }}
              </text>
            </view>
          </view>

          <view v-if="myScorecard && myInvalidations.length" class="my-old-invalid">
            <text class="my-old-invalid-title">历史作废记录</text>
            <view
              v-for="(item, index) in myInvalidations.slice().reverse()"
              :key="index"
              class="invalidation-row"
            >
              <text class="invalidation-title">
                作废于 {{ formatMatchDateTime(item.invalidatedAt) }} · 原成绩 {{ item.scorecard.summary.totalScore }} 环
              </text>
              <text class="invalidation-reason">原因：{{ item.reason }}</text>
            </view>
          </view>
        </view>
      </view>

      <!-- 榜单 -->
      <view class="section rise-in rise-in-2">
        <view class="section-head">
          <text class="section-title">排行榜</text>
          <text class="section-sub">
            {{ leaderboard?.visible ? leaderboardRows.length + ' 份有效成绩' : '尚未公开' }}
          </text>
        </view>
        <view v-if="leaderboard && leaderboard.visible" class="lb-card card">
          <view v-if="leaderboard.provisional" class="lb-provisional">
            <text class="lb-provisional-tag">主办方预览</text>
            <text class="lb-provisional-text">榜单尚未正式公开，最终名次以公布为准</text>
          </view>
          <view v-if="leaderboardRows.length === 0" class="lb-empty">
            <text class="lb-empty-title">还没有有效成绩</text>
            <text class="lb-empty-desc">第一位提交的选手将出现在这里。</text>
          </view>
          <view v-else class="lb-table">
            <view class="lb-row lb-row--head">
              <text class="lb-col lb-col--rank">名次</text>
              <text class="lb-col lb-col--player">选手</text>
              <text class="lb-col lb-col--score">总环</text>
              <text class="lb-col lb-col--x">X</text>
              <text class="lb-col lb-col--ten">10+</text>
            </view>
            <view
              v-for="row in leaderboardRows"
              :key="row.entryId"
              class="lb-row"
              :class="{ 'is-me': row.isMe }"
            >
              <view class="lb-col lb-col--rank">
                <text class="lb-rank-no num" :class="{ 'is-top': row.rank <= 3 }">
                  {{ rankCellText(row) }}
                </text>
                <text v-if="row.tied" class="lb-tie-tag">并列</text>
              </view>
              <view class="lb-col lb-col--player">
                <view class="lb-name-row">
                  <text class="lb-name">{{ row.nickname }}</text>
                  <text v-if="row.isMe" class="lb-me-tag">我</text>
                </view>
                <text class="lb-club">{{ row.club }}</text>
              </view>
              <text class="lb-col lb-col--score lb-score num">{{ row.totalScore }}</text>
              <text class="lb-col lb-col--x num">{{ row.xCount }}</text>
              <text class="lb-col lb-col--ten num">{{ row.tenCount }}</text>
            </view>
          </view>
          <text class="lb-foot">
            总环数高者在前；同分依次比 X 数、10+ 数、9、8… 环数；全部相同并列，按提交时间展示。
          </text>
        </view>
        <view v-else class="lb-hidden card">
          <view class="lb-lock">🔒</view>
          <text class="lb-hidden-title">榜单暂未公开</text>
          <text class="lb-hidden-desc">
            {{ leaderboard?.hiddenText || '主办方尚未公布最终榜，公布后这里会自动更新。' }}
          </text>
        </view>
      </view>

      <!-- 主办方管理 -->
      <view v-if="isHost && hostData" class="section rise-in rise-in-2 host-section">
        <view class="section-head">
          <text class="section-title">主办方管理</text>
          <text class="section-sub">仅创建比赛的设备可见</text>
        </view>

        <view class="host-counts card">
          <view class="host-count">
            <text class="host-count-value num">{{ hostCounts.entries }}</text>
            <text class="host-count-label">报名</text>
          </view>
          <view class="host-count">
            <text class="host-count-value num">{{ hostCounts.submitted }}</text>
            <text class="host-count-label">已提交</text>
          </view>
          <view class="host-count">
            <text class="host-count-value num">{{ hostCounts.pending }}</text>
            <text class="host-count-label">待提交</text>
          </view>
          <view class="host-count">
            <text class="host-count-value num is-danger">{{ hostCounts.invalidated }}</text>
            <text class="host-count-label">已作废</text>
          </view>
        </view>

        <view class="host-actions card">
          <view class="host-action-grid">
            <button
              v-if="canExtendNow"
              class="btn btn-soft btn-sm host-action-btn"
              :disabled="hostActionBusy"
              @tap="openExtendSheet"
            >
              <text>延长截止</text>
            </button>
            <button
              v-if="canCloseNow"
              class="btn btn-soft btn-sm host-action-btn"
              :disabled="hostActionBusy"
              @tap="showCloseConfirm = true"
            >
              <text>提前截止</text>
            </button>
            <button
              v-if="canCancelNow"
              class="btn btn-danger btn-sm host-action-btn"
              :disabled="hostActionBusy"
              @tap="showCancelConfirm = true"
            >
              <text>取消比赛</text>
            </button>
          </view>
          <view v-if="canCancelNow || canPublishNow" class="host-publish-row">
            <button
              v-if="canCancelNow"
              class="btn btn-primary btn-sm host-publish-btn"
              :disabled="!canPublishNow || hostActionBusy"
              @tap="showPublishConfirm = true"
            >
              <text>公布最终榜</text>
            </button>
            <text class="host-publish-hint">{{ publishHint }}</text>
          </view>
          <text v-if="phase === 'upcoming'" class="host-extra-hint">
            尚未开赛不能提前截止；如需停办请取消比赛。公布最终榜需先截止并等补交宽限期结束。
          </text>
        </view>

        <view class="host-entries">
          <text class="host-block-title">参赛记录（{{ hostEntries.length }}）</text>
          <view v-if="hostEntries.length === 0" class="host-empty card">
            <text class="host-empty-text">还没有人加入，分享赛事码或链接开始招募。</text>
          </view>
          <view v-for="entry in hostEntries" :key="entry.id" class="host-entry card">
            <view class="host-entry-top">
              <view class="host-entry-name-wrap">
                <text class="host-entry-name">{{ entry.nickname }}</text>
                <text class="host-entry-club">{{ entry.club }}</text>
              </view>
              <text class="entry-state" :class="entryStateClass(entry)">
                {{ entryStateText(entry) }}
              </text>
            </view>

            <view v-if="entry.scorecard" class="host-entry-score-row">
              <view class="host-entry-score-main">
                <text class="host-entry-total num">{{ entry.scorecard.summary.totalScore }}</text>
                <text class="host-entry-total-unit">环</text>
                <text class="host-entry-detail num">
                  X {{ entry.scorecard.summary.xCount }} · 10+ {{ entry.scorecard.summary.tenCount }} · 脱靶 {{ entry.scorecard.summary.missCount }}
                </text>
              </view>
              <text v-if="entry.rankInfo" class="host-entry-rank">
                第 {{ entry.rankInfo.rank }} 名{{ entry.rankInfo.tied ? '（并列）' : '' }}
              </text>
            </view>
            <text v-if="entry.scorecard" class="host-entry-meta">
              提交于 {{ formatMatchDateTime(entry.scorecard.submittedAt) }}
            </text>
            <text v-if="entry.scorecard && entry.invalidations.length" class="host-entry-old-invalid">
              曾被作废 {{ entry.invalidations.length }} 次
            </text>

            <view v-if="!entry.scorecard && entry.invalidations.length" class="host-entry-invalid">
              <text class="host-entry-invalid-title">
                最近作废：{{ formatMatchDateTime(entry.invalidations[entry.invalidations.length - 1].invalidatedAt) }}
              </text>
              <text class="host-entry-invalid-reason">
                原因：{{ latestInvalidationReason(entry) }}
              </text>
            </view>

            <text v-if="!entry.scorecard && !entry.invalidations.length" class="host-entry-meta">
              加入于 {{ formatMatchDateTime(entry.joinedAt) }} · 尚未提交成绩
            </text>

            <view
              v-if="(entry.scorecard || entry.invalidations.length) && canCancelNow"
              class="host-entry-actions"
            >
              <button
                v-if="entry.scorecard?.photo"
                class="btn btn-ghost btn-sm host-entry-btn"
                @tap="openEntryPhoto(entry)"
              >
                查看照片
              </button>
              <button
                v-if="entry.scorecard"
                class="btn btn-danger btn-sm host-entry-btn"
                :disabled="hostActionBusy"
                @tap="openInvalidateSheet(entry)"
              >
                作废成绩
              </button>
              <button
                v-if="!entry.scorecard && entry.invalidations.length"
                class="btn btn-soft btn-sm host-entry-btn"
                :disabled="hostActionBusy"
                @tap="requestRestore(entry)"
              >
                恢复成绩
              </button>
            </view>
          </view>
        </view>

        <view class="host-events">
          <text class="host-block-title">操作记录（{{ hostEvents.length }}）</text>
          <view v-if="hostEvents.length === 0" class="host-empty card">
            <text class="host-empty-text">暂无操作记录。</text>
          </view>
          <view v-else class="events-card card">
            <view v-for="event in hostEvents" :key="event.id" class="event-row">
              <view class="event-head">
                <text class="event-tag" :class="'event-tag--' + eventTag(event.type).tone">
                  {{ eventTag(event.type).text }}
                </text>
                <text class="event-time num">{{ formatMatchDateTime(event.at) }}</text>
              </view>
              <text class="event-msg">{{ event.message }}</text>
            </view>
          </view>
        </view>
      </view>

      <view class="match-foot">
        <text>榜单在页面可见时每 12 秒自动刷新 · 成绩与照片保存在比赛服务</text>
      </view>
    </view>

    <!-- 延长截止时间 -->
    <BottomSheet :visible="extendVisible" title="延长截止时间" @close="extendVisible = false">
      <view class="sheet-form">
        <text class="sheet-current">
          当前截止：{{ match ? formatMatchDateTime(match.closesAt) : '—' }}
        </text>
        <text class="sheet-section-label">快速延长（基于当前截止时间或现在）</text>
        <view class="chip-row">
          <view
            v-for="option in QUICK_EXTEND_OPTIONS"
            :key="option.label"
            class="chip quick-extend-chip"
            @tap="quickExtend(option.ms)"
          >
            {{ option.label }}
          </view>
        </view>
        <text class="sheet-section-label">自定义新的截止时间</text>
        <view class="picker-row">
          <picker mode="date" :value="extendDate" @change="onExtendDate">
            <view class="picker-chip">{{ extendDate || '选择日期' }}</view>
          </picker>
          <picker mode="time" :value="extendTime" @change="onExtendTime">
            <view class="picker-chip">{{ extendTime || '选择时间' }}</view>
          </picker>
        </view>
        <view class="sheet-preview" :class="{ 'is-invalid': !extendPreview.valid }">
          <text class="sheet-preview-text">{{ extendPreview.message }}</text>
        </view>
        <text v-if="extendError" class="field-error">{{ extendError }}</text>
        <view class="sheet-actions">
          <button class="btn btn-ghost sheet-btn" :disabled="extending" @tap="extendVisible = false">
            取消
          </button>
          <button
            class="btn btn-primary sheet-btn"
            :disabled="extending || !extendPreview.valid"
            @tap="submitExtend"
          >
            {{ extending ? '保存中…' : '确认延长' }}
          </button>
        </view>
      </view>
    </BottomSheet>

    <!-- 作废成绩 -->
    <BottomSheet :visible="invalidateVisible" title="作废这条成绩" @close="closeInvalidateSheet">
      <view class="sheet-form">
        <text v-if="invalidateTarget" class="sheet-target">
          {{ invalidateTarget.nickname }}（{{ invalidateTarget.club }}）· {{ invalidateTarget.scorecard?.summary.totalScore }} 环
        </text>
        <text class="sheet-hint">
          作废后该成绩不再计入榜单，参赛者在可提交时间内可重新记分提交；操作会写入操作记录。
        </text>
        <text class="sheet-section-label">作废原因（必填，2–{{ MATCH_LIMITS.invalidReasonMax }} 字）</text>
        <textarea
          v-model="invalidateReason"
          class="reason-input"
          :maxlength="MATCH_LIMITS.invalidReasonMax"
          placeholder="例：靶纸照片不清晰，无法核对环值"
          placeholder-class="input-placeholder"
          auto-height
        />
        <text v-if="invalidateError" class="field-error">{{ invalidateError }}</text>
        <view class="sheet-actions">
          <button class="btn btn-ghost sheet-btn" :disabled="invalidating" @tap="closeInvalidateSheet">
            取消
          </button>
          <button class="btn btn-danger-solid sheet-btn" :disabled="invalidating" @tap="submitInvalidate">
            {{ invalidating ? '处理中…' : '确认作废' }}
          </button>
        </view>
      </view>
    </BottomSheet>

    <!-- 照片查看 -->
    <BottomSheet :visible="photoSheet.visible" :title="photoSheet.title || '靶纸照片'" @close="photoSheet.visible = false">
      <view class="photo-sheet">
        <text v-if="photoSheet.meta" class="photo-meta">{{ photoSheet.meta }}</text>
        <view v-if="photoSheet.loading" class="photo-placeholder">
          <text>正在读取照片…</text>
        </view>
        <view v-else-if="photoSheet.error" class="photo-placeholder photo-placeholder--error">
          <text>{{ photoSheet.error }}</text>
        </view>
        <image
          v-else-if="photoSheet.dataUrl"
          class="photo-image"
          :src="photoSheet.dataUrl"
          mode="widthFix"
        />
      </view>
    </BottomSheet>

    <!-- 确认弹窗 -->
    <AppDialog
      :visible="showCloseConfirm"
      title="提前截止比赛？"
      message="截止后参赛者不能再开始新成绩，但仍有补交宽限期；宽限期结束后才能公布最终榜。"
      cancel-text="暂不截止"
      confirm-text="确认截止"
      @cancel="showCloseConfirm = false"
      @confirm="confirmHostClose"
    />
    <AppDialog
      :visible="showPublishConfirm"
      title="公布最终榜？"
      message="公布后成绩与排名全部锁定，不能再提交、作废或恢复成绩，也无法取消比赛。"
      cancel-text="再核对一下"
      confirm-text="确认公布"
      @cancel="showPublishConfirm = false"
      @confirm="confirmHostPublish"
    />
    <AppDialog
      :visible="showCancelConfirm"
      title="取消这场比赛？"
      message="取消后不再接受提交，榜单也不再展示，且无法恢复。此操作会记录在操作记录中。"
      cancel-text="保留比赛"
      confirm-text="确认取消"
      :danger="true"
      @cancel="showCancelConfirm = false"
      @confirm="confirmHostCancel"
    />
    <AppDialog
      :visible="!!restoreTarget"
      title="恢复被作废的成绩？"
      :message="
        restoreTarget
          ? `将恢复 ${restoreTarget.nickname} 最近一次被作废的成绩（原成绩 ${restoreTarget.invalidations[restoreTarget.invalidations.length - 1]?.scorecard.summary.totalScore ?? '—'} 环）。若该选手已重新提交成绩，需先作废新成绩。`
          : ''
      "
      cancel-text="不恢复"
      confirm-text="确认恢复"
      @cancel="restoreTarget = null"
      @confirm="confirmRestore"
    />
  </view>
</template>

<style scoped>
.match-page {
  padding-bottom: 8px;
}

.match-sync-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 9px;
  border-radius: 999px;
  background-color: var(--surface-2);
  color: var(--muted);
  font-size: 10px;
  white-space: nowrap;
}

.match-sync-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--success);
}

.match-sync-chip.is-busy .match-sync-dot {
  background-color: var(--gold);
  animation: pulseDot 1s ease-in-out infinite;
}

.match-state-wrap {
  padding-top: 46px;
}

.state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 34px 22px 28px;
  text-align: center;
}

.state-target {
  width: 78px;
  height: 78px;
  margin-bottom: 16px;
  opacity: 0.92;
}

.state-title {
  color: var(--ink);
  font-size: 20px;
  font-weight: 700;
}

.state-desc {
  max-width: 300px;
  margin-top: 8px;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.65;
  word-break: break-word;
}

.state-actions {
  display: flex;
  gap: 10px;
  margin-top: 20px;
}

.match-shell {
  padding-top: 12px;
  padding-bottom: calc(40px + env(safe-area-inset-bottom));
}

.match-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 10px;
  padding: 10px 12px;
  border-radius: 14px;
  font-size: 12px;
  line-height: 1.55;
}

.match-banner--success {
  background-color: var(--brand-soft);
  color: var(--brand);
}

.match-banner--warn {
  background-color: var(--gold-soft);
  color: var(--gold-deep);
}

.match-banner-mark {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 17px;
  height: 17px;
  margin-top: 1px;
  border-radius: 50%;
  background-color: currentColor;
  color: var(--surface);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
}

.match-banner--success .match-banner-mark {
  background-color: var(--brand);
  color: var(--on-brand);
}

.match-banner--warn .match-banner-mark {
  background-color: var(--gold-deep);
  color: var(--gold-soft);
}

.match-banner-text {
  flex: 1;
  min-width: 0;
}

.match-banner-action {
  flex: 0 0 auto;
  padding: 2px 8px;
  border-radius: 8px;
  background-color: rgba(0, 0, 0, 0.08);
  font-weight: 650;
  cursor: pointer;
}

.match-hero {
  position: relative;
  padding: 18px 18px 16px;
  overflow: hidden;
  border-radius: 26px;
  background: var(--hero-bg);
  color: var(--hero-ink);
  box-shadow: 0 18px 40px rgba(9, 28, 22, 0.22);
}

.match-hero-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.phase-pill {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  background-color: var(--hero-chip);
  color: var(--hero-ink);
  font-size: 11px;
  font-weight: 650;
  white-space: nowrap;
}

.phase-pill--open {
  background-color: var(--gold);
  color: #1a241e;
}

.phase-pill--grace {
  background-color: #f0c36b;
  color: #3a2a07;
}

.phase-pill--cancelled {
  background-color: var(--coral);
  color: #ffffff;
}

.phase-pill--published {
  background-color: #8ad2ad;
  color: #10241c;
}

.code-copy {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  background-color: var(--hero-chip);
  cursor: pointer;
  white-space: nowrap;
}

.code-label {
  color: var(--hero-muted);
  font-size: 10px;
}

.code-value {
  color: var(--hero-ink);
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.12em;
}

.match-title {
  display: block;
  margin-top: 12px;
  color: var(--hero-ink);
  font-size: 26px;
  font-weight: 700;
  line-height: 1.28;
  letter-spacing: 0.02em;
  word-break: break-word;
}

.match-host {
  display: block;
  margin-top: 6px;
  color: var(--hero-muted);
  font-size: 12px;
  line-height: 1.5;
}

.match-desc {
  display: block;
  margin-top: 8px;
  padding: 9px 11px;
  border-radius: 12px;
  background-color: var(--hero-chip);
  color: var(--hero-ink);
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.countdown-box {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: 14px;
  background-color: rgba(0, 0, 0, 0.18);
}

.countdown-box--done {
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
}

.countdown-label {
  color: var(--hero-muted);
  font-size: 11px;
  letter-spacing: 0.04em;
}

.countdown-value {
  color: var(--hero-ink);
  font-size: 24px;
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: 0.04em;
}

.countdown-done-text {
  color: var(--hero-ink);
  font-size: 14px;
  font-weight: 650;
  line-height: 1.4;
}

.phase-note {
  display: block;
  margin-top: 9px;
  color: var(--hero-muted);
  font-size: 11px;
  line-height: 1.6;
}

.hero-facts {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--hero-line);
}

.hero-fact {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.hero-fact-label {
  color: var(--hero-muted);
  font-size: 10px;
}

.hero-fact-value {
  color: var(--hero-ink);
  font-size: 12px;
  font-weight: 650;
  line-height: 1.35;
  word-break: break-word;
}

.share-row {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}

.share-btn {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 38px;
  margin: 0;
  padding: 0 8px;
  border: 1px solid var(--hero-line);
  border-radius: 12px;
  background-color: var(--hero-chip);
  color: var(--hero-ink);
  font-family: var(--font-sans);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
}

.share-btn::after {
  border: none;
}

.share-btn:active {
  transform: scale(0.97);
}

.info-card {
  margin-top: 12px;
  padding: 4px 16px;
}

.info-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 0;
}

.info-row + .info-row {
  border-top: 1px solid var(--line);
}

.info-label {
  flex: 0 0 68px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}

.info-value {
  flex: 1;
  min-width: 0;
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.6;
  word-break: break-word;
}

.join-card {
  padding: 14px 16px 16px;
}

.field {
  padding: 6px 0 8px;
}

.field-label {
  display: block;
  margin-bottom: 7px;
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
}

.field-error {
  display: block;
  margin-top: 8px;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.5;
}

.join-submit {
  margin-top: 10px;
}

.join-note {
  display: block;
  margin-top: 10px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.6;
}

.notice-card {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  margin-top: 14px;
  padding: 12px 14px;
}

.notice-mark {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  margin-top: 1px;
  border-radius: 50%;
  background-color: var(--gold-soft);
  color: var(--gold-deep);
  font-size: 11px;
  font-weight: 700;
}

.notice-text {
  flex: 1;
  min-width: 0;
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.6;
}

.my-card {
  padding: 14px 16px 16px;
}

.my-score-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.my-total-wrap {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.my-total-label {
  color: var(--muted);
  font-size: 11px;
}

.my-total-row {
  display: flex;
  align-items: baseline;
  gap: 4px;
  margin-top: 2px;
}

.my-total {
  color: var(--ink);
  font-size: 42px;
  font-weight: 700;
  line-height: 1.05;
}

.my-total-unit {
  color: var(--muted);
  font-size: 12px;
}

.my-rank-wrap {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
  min-width: 0;
  padding-top: 2px;
  text-align: right;
}

.my-rank-tag {
  display: inline-flex;
  align-items: center;
  height: 21px;
  padding: 0 8px;
  border-radius: 999px;
  background-color: var(--brand-soft);
  color: var(--brand);
  font-size: 10px;
  font-weight: 650;
  white-space: nowrap;
}

.my-rank-text {
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
  word-break: break-word;
}

.my-metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  margin-top: 12px;
  padding: 10px 10px;
  border-radius: 14px;
  background-color: var(--surface-2);
}

.my-metric {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.my-metric-value {
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
}

.my-metric-label {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.2;
  white-space: nowrap;
}

.my-submit-time {
  display: block;
  margin-top: 10px;
  color: var(--muted);
  font-size: 11px;
}

.my-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.my-action-btn {
  flex: 1 1 132px;
}

.my-pending-block {
  display: flex;
  flex-direction: column;
}

.my-pending-title {
  color: var(--ink);
  font-size: 16px;
  font-weight: 700;
}

.my-pending-desc {
  margin-top: 6px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.65;
}

.my-start-btn {
  margin-top: 14px;
}

.invalidation-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
}

.invalidation-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 9px 11px;
  border-radius: 12px;
  background-color: var(--coral-soft);
}

.invalidation-title {
  color: var(--danger);
  font-size: 11px;
  font-weight: 650;
  line-height: 1.45;
}

.invalidation-reason {
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.5;
  word-break: break-word;
}

.my-invalid-history {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 10px;
}

.invalidation-row-simple {
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
}

.my-old-invalid {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
}

.my-old-invalid-title {
  display: block;
  margin-bottom: 6px;
  color: var(--muted);
  font-size: 11px;
  font-weight: 650;
}

.lb-card {
  padding: 12px 12px 14px;
}

.lb-provisional {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
  padding: 7px 9px;
  border-radius: 11px;
  background-color: var(--gold-soft);
}

.lb-provisional-tag {
  flex: 0 0 auto;
  padding: 2px 7px;
  border-radius: 7px;
  background-color: var(--gold);
  color: #1a241e;
  font-size: 10px;
  font-weight: 700;
}

.lb-provisional-text {
  flex: 1;
  min-width: 0;
  color: var(--gold-deep);
  font-size: 11px;
  line-height: 1.45;
}

.lb-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 18px 10px 12px;
  text-align: center;
}

.lb-empty-title {
  color: var(--ink);
  font-size: 14px;
  font-weight: 700;
}

.lb-empty-desc {
  margin-top: 5px;
  color: var(--muted);
  font-size: 12px;
}

.lb-table {
  display: flex;
  flex-direction: column;
}

.lb-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 50px;
  padding: 8px 4px;
  border-radius: 12px;
  box-sizing: border-box;
}

.lb-row + .lb-row {
  border-top: 1px solid var(--line);
}

.lb-row--head {
  min-height: 28px;
  padding: 0 4px 4px;
  border-bottom: 1px solid var(--line);
}

.lb-row--head + .lb-row {
  border-top: none;
}

.lb-row--head .lb-col {
  color: var(--muted);
  font-size: 10px;
  font-weight: 600;
}

.lb-row.is-me {
  background-color: var(--brand-soft);
}

.lb-col {
  min-width: 0;
}

.lb-col--rank {
  flex: 0 0 44px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
}

.lb-col--player {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 0 4px;
}

.lb-col--score {
  flex: 0 0 44px;
  text-align: right;
}

.lb-col--x {
  flex: 0 0 28px;
  text-align: right;
}

.lb-col--ten {
  flex: 0 0 34px;
  text-align: right;
}

.lb-rank-no {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background-color: var(--surface-2);
  color: var(--ink-2);
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
}

.lb-rank-no.is-top {
  background-color: var(--gold);
  color: #1a241e;
}

.lb-tie-tag {
  color: var(--muted);
  font-size: 8px;
  line-height: 1;
}

.lb-name-row {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.lb-name {
  overflow: hidden;
  color: var(--ink);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.35;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.lb-me-tag {
  flex: 0 0 auto;
  padding: 1px 5px;
  border-radius: 6px;
  background-color: var(--brand);
  color: var(--on-brand);
  font-size: 9px;
  font-weight: 700;
  line-height: 1.4;
}

.lb-club {
  overflow: hidden;
  color: var(--muted);
  font-size: 10px;
  line-height: 1.35;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.lb-score {
  color: var(--ink);
  font-size: 18px;
  font-weight: 700;
}

.lb-row .num {
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
}

.lb-row .lb-score {
  color: var(--ink);
  font-size: 18px;
  font-weight: 700;
}

.lb-row--head .lb-col {
  font-size: 10px;
  font-weight: 600;
}

.lb-foot {
  display: block;
  margin-top: 10px;
  color: var(--faint);
  font-size: 10px;
  line-height: 1.6;
}

.lb-hidden {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 24px 18px;
  text-align: center;
}

.lb-lock {
  font-size: 24px;
  line-height: 1;
}

.lb-hidden-title {
  margin-top: 10px;
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
}

.lb-hidden-desc {
  max-width: 280px;
  margin-top: 6px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}

.host-counts {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  padding: 12px 6px;
}

.host-count {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  min-width: 0;
}

.host-count + .host-count {
  border-left: 1px solid var(--line);
}

.host-count-value {
  color: var(--ink);
  font-size: 20px;
  font-weight: 700;
  line-height: 1.1;
}

.host-count-value.is-danger {
  color: var(--danger);
}

.host-count-label {
  color: var(--muted);
  font-size: 10px;
  white-space: nowrap;
}

.host-actions {
  margin-top: 10px;
  padding: 12px 14px;
}

.host-action-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.host-action-btn {
  flex: 1 1 96px;
}

.host-publish-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
}

.host-publish-btn {
  flex: 0 0 auto;
  min-width: 128px;
}

.host-publish-hint {
  flex: 1;
  min-width: 140px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
}

.host-extra-hint {
  display: block;
  margin-top: 9px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.55;
}

.host-entries,
.host-events {
  margin-top: 16px;
}

.host-block-title {
  display: block;
  margin-bottom: 8px;
  color: var(--ink);
  font-size: 13px;
  font-weight: 700;
}

.host-empty {
  padding: 16px;
  text-align: center;
}

.host-empty-text {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}

.host-entry {
  padding: 12px 14px;
}

.host-entry + .host-entry {
  margin-top: 9px;
}

.host-entry-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.host-entry-name-wrap {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 8px;
}

.host-entry-name {
  color: var(--ink);
  font-size: 14px;
  font-weight: 700;
  line-height: 1.4;
  word-break: break-word;
}

.host-entry-club {
  color: var(--muted);
  font-size: 11px;
  line-height: 1.4;
  word-break: break-word;
}

.entry-state {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 650;
  white-space: nowrap;
}

.entry-state.is-submitted {
  background-color: var(--brand-soft);
  color: var(--brand);
}

.entry-state.is-invalid {
  background-color: var(--coral-soft);
  color: var(--danger);
}

.entry-state.is-pending {
  background-color: var(--surface-3);
  color: var(--muted);
}

.host-entry-score-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.host-entry-score-main {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}

.host-entry-total {
  color: var(--ink);
  font-size: 24px;
  font-weight: 700;
  line-height: 1.1;
}

.host-entry-total-unit {
  color: var(--muted);
  font-size: 10px;
}

.host-entry-detail {
  margin-left: 4px;
  color: var(--ink-2);
  font-size: 11px;
}

.host-entry-rank {
  color: var(--brand);
  font-size: 11px;
  font-weight: 650;
  white-space: nowrap;
}

.host-entry-meta {
  display: block;
  margin-top: 5px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
}

.host-entry-old-invalid {
  display: block;
  margin-top: 4px;
  color: var(--gold-deep);
  font-size: 11px;
}

.host-entry-invalid {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 8px;
  padding: 8px 10px;
  border-radius: 11px;
  background-color: var(--coral-soft);
}

.host-entry-invalid-title {
  color: var(--danger);
  font-size: 11px;
  font-weight: 650;
  line-height: 1.45;
}

.host-entry-invalid-reason {
  color: var(--ink-2);
  font-size: 11px;
  line-height: 1.5;
  word-break: break-word;
}

.host-entry-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.host-entry-btn {
  flex: 1 1 86px;
  height: 36px;
  padding: 0 10px;
  border-radius: 11px;
  font-size: 12px;
}

.events-card {
  padding: 4px 14px;
}

.event-row {
  padding: 10px 0;
}

.event-row + .event-row {
  border-top: 1px solid var(--line);
}

.event-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.event-tag {
  display: inline-flex;
  align-items: center;
  height: 19px;
  padding: 0 7px;
  border-radius: 7px;
  font-size: 10px;
  font-weight: 650;
  white-space: nowrap;
}

.event-tag--join {
  background-color: var(--surface-3);
  color: var(--ink-2);
}

.event-tag--submit {
  background-color: var(--brand-soft);
  color: var(--brand);
}

.event-tag--host {
  background-color: var(--blue-soft);
  color: var(--blue);
}

.event-tag--alert {
  background-color: var(--gold-soft);
  color: var(--gold-deep);
}

.event-time {
  color: var(--muted);
  font-size: 10px;
}

.event-msg {
  display: block;
  margin-top: 5px;
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.55;
  word-break: break-word;
}

.match-foot {
  margin-top: 20px;
  color: var(--faint);
  font-size: 11px;
  line-height: 1.6;
  text-align: center;
}

.sheet-form {
  display: flex;
  flex-direction: column;
  padding-bottom: 4px;
}

.sheet-current,
.sheet-target {
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
  line-height: 1.5;
}

.sheet-hint {
  margin-top: 6px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}

.sheet-section-label {
  display: block;
  margin-top: 14px;
  margin-bottom: 8px;
  color: var(--muted);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.quick-extend-chip {
  min-height: 36px;
  padding: 0 13px;
  border-radius: 11px;
  font-size: 13px;
}

.picker-row {
  display: flex;
  gap: 8px;
}

.picker-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 40px;
  padding: 0 14px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background-color: var(--input-bg);
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.sheet-preview {
  margin-top: 10px;
  padding: 9px 11px;
  border-radius: 12px;
  background-color: var(--brand-soft);
}

.sheet-preview.is-invalid {
  background-color: var(--coral-soft);
}

.sheet-preview-text {
  color: var(--brand);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
}

.sheet-preview.is-invalid .sheet-preview-text {
  color: var(--danger);
}

.reason-input {
  width: 100%;
  min-height: 84px;
  padding: 11px 13px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background-color: var(--input-bg);
  box-sizing: border-box;
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 14px;
  line-height: 1.6;
}

.reason-input:focus-within {
  border-color: var(--brand);
}

.sheet-actions {
  display: flex;
  gap: 10px;
  margin-top: 18px;
}

.sheet-btn {
  flex: 1;
  height: 46px;
  padding: 0 12px;
  border-radius: 14px;
  font-size: 14px;
}

.photo-sheet {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding-bottom: 4px;
}

.photo-meta {
  color: var(--muted);
  font-size: 11px;
}

.photo-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 140px;
  border-radius: 16px;
  background-color: var(--surface-2);
  color: var(--muted);
  font-size: 12px;
  text-align: center;
  padding: 12px;
  box-sizing: border-box;
}

.photo-placeholder--error {
  background-color: var(--coral-soft);
  color: var(--danger);
}

.photo-image {
  display: block;
  width: 100%;
  max-height: 62vh;
  border-radius: 16px;
  background-color: var(--surface-2);
}

.theme-contrast .match-hero,
.theme-contrast .info-card,
.theme-contrast .join-card,
.theme-contrast .my-card,
.theme-contrast .lb-card,
.theme-contrast .lb-hidden,
.theme-contrast .host-counts,
.theme-contrast .host-actions,
.theme-contrast .host-entry,
.theme-contrast .events-card,
.theme-contrast .state-card,
.theme-contrast .notice-card {
  border: 2px solid #000000;
  box-shadow: none;
}

@media (max-width: 359px) {
  .match-title {
    font-size: 22px;
  }

  .hero-fact-value {
    font-size: 11px;
  }

  .my-total {
    font-size: 36px;
  }

  .lb-col--rank {
    flex-basis: 38px;
  }

  .lb-col--score {
    flex-basis: 38px;
  }

  .lb-col--x {
    flex-basis: 24px;
  }

  .lb-col--ten {
    flex-basis: 30px;
  }

  .host-count-value {
    font-size: 18px;
  }

  .host-entry-btn {
    flex-basis: 100%;
  }
}
</style>
