<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onHide, onLoad, onShow, onUnload } from '@dcloudio/uni-app'
import AppDialog from '@/components/AppDialog.vue'
import AppTopBar from '@/components/AppTopBar.vue'
import BottomSheet from '@/components/BottomSheet.vue'
import { getFace, getFaceName } from '@/core/catalog'
import { formatAvg, formatTimeHM } from '@/core/format'
import {
  canSubmitMatchAt,
  formatMatchDateTime,
  formatPhaseLabel,
  getPhotoPolicyName,
  resolveMatchPhase,
  type MatchPhase,
  type PhotoPolicy,
} from '@/core/match'
import {
  arrowFromKey,
  firstEmptySlot,
  firstIncompleteEnd,
  formatArrow,
  getEndStats,
  getSessionStats,
  keyFromArrow,
  nextIncompleteEnd,
  scoreKeysForFace,
} from '@/core/scoring'
import type { Arrow, ArrowSlot, Session } from '@/core/types'
import { triggerHaptic } from '@/services/feedback'
import { getMatchDetail, submitScorecard, toOnlineApiError } from '@/services/onlineApi'
import { pickTargetPhoto, type PickedPhoto } from '@/services/photoPicker'
import { useOnlineStore } from '@/stores/online'
import { useSessionStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'
import { goHome, replaceWithMatch, replaceWithResult } from '@/utils/navigation'

interface UndoEntry {
  endIndex: number
  arrowIndex: number
  previous: Arrow | null
}

const sessionId = ref('')
const loaded = ref(false)
const currentEndIndex = ref(0)
const editingSlot = ref(-1)
const undoStack = ref<UndoEntry[]>([])
const showExitConfirm = ref(false)
const showFinishConfirm = ref(false)
const showAbandonConfirm = ref(false)
const finishing = ref(false)
const abandoning = ref(false)
const keyPulse = ref('')

const settingsStore = useSettingsStore()
const sessionStore = useSessionStore()
const onlineStore = useOnlineStore()
const themeClass = computed(() => settingsStore.themeClass)

const session = computed<Session | undefined>(() =>
  sessionId.value ? sessionStore.sessionById(sessionId.value) : undefined,
)

interface MatchScoringMeta {
  code: string
  entryId: string
  title: string
  photoPolicy: PhotoPolicy
}

/** 仅线上赛模式创建的记分记录带比赛元数据；普通训练保持原有离线闭环。 */
const matchMeta = computed<MatchScoringMeta | null>(() => {
  const current = session.value
  if (!current) return null
  const fromStore = onlineStore.sessionMeta(current.id)
  if (fromStore) {
    return {
      code: fromStore.matchCode,
      entryId: fromStore.entryId,
      title: current.online?.matchTitle || fromStore.title || current.config.name,
      photoPolicy: current.online?.photoPolicy ?? fromStore.link.snapshot?.photoPolicy ?? 'none',
    }
  }
  if (current.online) {
    return {
      code: current.online.matchCode,
      entryId: current.online.entryId,
      title: current.online.matchTitle || current.config.name,
      photoPolicy: current.online.photoPolicy,
    }
  }
  return null
})
const isMatchMode = computed(() => Boolean(matchMeta.value))
const matchPhotoPolicyText = computed(() =>
  matchMeta.value ? `照片${getPhotoPolicyName(matchMeta.value.photoPolicy)}` : '',
)
const topBarTitle = computed(() => {
  if (!session.value) return '记分台'
  return isMatchMode.value ? `线上赛 · ${session.value.config.name}` : session.value.config.name
})
const stats = computed(() => (session.value ? getSessionStats(session.value) : null))
const face = computed(() => (session.value ? getFace(session.value.config.faceId) : null))
const keys = computed(() =>
  session.value ? scoreKeysForFace(session.value.config.faceId) : [],
)
const currentEnd = computed<ArrowSlot[]>(() => {
  if (!session.value) return []
  return session.value.ends[currentEndIndex.value] ?? []
})
const currentEndStats = computed(() => getEndStats(currentEnd.value))
const endScoreList = computed(() => (stats.value ? stats.value.endStats.map((item) => item.total) : []))
const activeSlot = computed(() => {
  if (editingSlot.value >= 0) return editingSlot.value
  return firstEmptySlot(currentEnd.value)
})
const hasIncomplete = computed(() => {
  if (!stats.value) return false
  return !stats.value.isComplete
})
const remainingCompleteCount = computed(() => {
  if (!stats.value) return 0
  return stats.value.plannedEnds - stats.value.completedEnds
})

const maxEndScore = computed(() => {
  if (!session.value) return 0
  const top = face.value?.allowedScores[0] ?? 10
  return top * session.value.config.arrowsPerEnd
})

const hintText = computed(() => {
  if (!session.value || !stats.value) return ''
  if (editingSlot.value >= 0) return `正在修改第 ${editingSlot.value + 1} 箭，点选新的成绩`
  if (currentEndStats.value.isComplete) return '本组已记满，可点已填箭位修改，或前往下一组'
  if (activeSlot.value < 0) return '本组已记满'
  return `下一箭：第 ${activeSlot.value + 1} 箭`
})

const keypadDisabled = computed(() => activeSlot.value < 0)
const endComplete = computed(() => currentEndStats.value.isComplete)
const allComplete = computed(() => Boolean(stats.value?.isComplete))

const nextEndTarget = computed(() => {
  if (!session.value) return -1
  return nextIncompleteEnd(session.value, currentEndIndex.value)
})

const dockPrimaryLabel = computed(() => {
  if (isMatchMode.value) {
    if (allComplete.value || nextEndTarget.value < 0) return '提交比赛成绩'
    return '下一组'
  }
  if (allComplete.value) return '完成训练'
  if (nextEndTarget.value < 0) return '完成训练'
  return '下一组'
})

const dockPrimaryHint = computed(() => {
  if (isMatchMode.value) {
    if (allComplete.value) return '记满全部组'
    if (nextEndTarget.value >= 0) return `第 ${nextEndTarget.value + 1} 组`
    return ''
  }
  if (allComplete.value) return '全部记满'
  if (nextEndTarget.value >= 0) return `第 ${nextEndTarget.value + 1} 组`
  return ''
})

const saveLabel = computed(() => {
  if (sessionStore.saveState === 'error') return '保存失败'
  if (sessionStore.saveState === 'saving') return '保存中…'
  return '已自动保存'
})

onLoad(async (options) => {
  settingsStore.load()
  onlineStore.ensureLoaded()
  sessionId.value = options?.id ? decodeURIComponent(String(options.id)) : ''
  await sessionStore.ensureReady()
  const target = session.value
  if (!target) {
    loaded.value = true
    return
  }
  if (target.status === 'finished') {
    replaceWithResult(target.id, false)
    return
  }
  const first = firstIncompleteEnd(target)
  currentEndIndex.value = first >= 0 ? first : 0
  loaded.value = true
  if (isMatchMode.value) {
    void refreshMatchState()
    if (allComplete.value) openSubmitSheet()
  }
})

onShow(() => {
  settingsStore.load()
  nowMs.value = Date.now()
  startMatchClock()
  if (isMatchMode.value) void refreshMatchState()
})

onHide(() => {
  stopMatchClock()
})

onUnload(() => {
  stopMatchClock()
})

// ---------------------------------------------------------------------------
// 线上赛时间窗口：以本机保存/刚拉取的比赛快照 + 每秒时钟判断是否仍可提交
// ---------------------------------------------------------------------------
const nowMs = ref(Date.now())
const serverOffsetMs = ref(0)
const matchWindowRefreshing = ref(false)
let matchClockTimer: ReturnType<typeof setInterval> | null = null

const matchNowMs = computed(() => nowMs.value + serverOffsetMs.value)

function stopMatchClock() {
  if (matchClockTimer) {
    clearInterval(matchClockTimer)
    matchClockTimer = null
  }
}

function startMatchClock() {
  stopMatchClock()
  matchClockTimer = setInterval(() => {
    nowMs.value = Date.now()
  }, 1000)
}

const matchSnapshot = computed(() => {
  const meta = matchMeta.value
  return meta ? (onlineStore.getLink(meta.code)?.snapshot ?? null) : null
})

const matchGraceMs = computed(() => {
  const snap = matchSnapshot.value
  if (!snap) return 0
  const diff = Date.parse(snap.graceEndsAt) - Date.parse(snap.closesAt)
  return Number.isFinite(diff) && diff >= 0 ? diff : 0
})

const matchPhase = computed<MatchPhase | null>(() => {
  const snap = matchSnapshot.value
  if (!snap) return null
  return resolveMatchPhase(snap, matchNowMs.value, matchGraceMs.value)
})

const matchPhaseLabel = computed(() =>
  matchPhase.value ? formatPhaseLabel(matchPhase.value) : '',
)

const canSubmitInMatchWindow = computed(() => {
  const snap = matchSnapshot.value
  // 没有快照（例如从备份导入的本机记录）时不拦截，交由服务端最终校验。
  if (!snap) return true
  return canSubmitMatchAt(snap, matchNowMs.value, matchGraceMs.value)
})

const matchWindowNote = computed(() => {
  const snap = matchSnapshot.value
  const phase = matchPhase.value
  if (!snap || !phase) return '本机暂无比赛时间快照，提交结果以服务器校验为准。'
  switch (phase) {
    case 'upcoming':
      return `比赛尚未开始（${formatMatchDateTime(snap.startsAt)} 开赛），开赛后才能提交。`
    case 'open':
      return `比赛进行中，截止时间 ${formatMatchDateTime(snap.closesAt)}；截止后仍有 ${Math.round(matchGraceMs.value / 60000)} 分钟补交宽限。`
    case 'grace':
      return `已到截止时间，补交宽限期至 ${formatMatchDateTime(snap.graceEndsAt)}，宽限期内仍可提交；结束后将无法提交。`
    case 'closed':
      return '比赛已截止且补交宽限期已结束，无法再提交成绩。'
    case 'published':
      return '最终榜已公布，无法再提交成绩。'
    case 'cancelled':
      return '比赛已取消，无法提交成绩。'
    default:
      return ''
  }
})

async function refreshMatchState() {
  const meta = matchMeta.value
  if (!meta || matchWindowRefreshing.value) return
  matchWindowRefreshing.value = true
  try {
    const detail = await getMatchDetail(
      meta.code,
      onlineStore.authFor(meta.code),
      onlineStore.deviceId,
    )
    onlineStore.applyDetail(meta.code, detail)
    const serverMs = Date.parse(detail.serverNow)
    if (Number.isFinite(serverMs)) serverOffsetMs.value = serverMs - Date.now()
    nowMs.value = Date.now()
  } catch {
    // 离线或服务暂不可达时保留本机快照继续记分，提交时由服务端最终判定。
  } finally {
    matchWindowRefreshing.value = false
  }
}

function applyFeedback(strong = false) {
  triggerHaptic(settingsStore.haptics, strong ? 14 : 8)
}

function selectEnd(index: number) {
  if (index === currentEndIndex.value) return
  currentEndIndex.value = index
  editingSlot.value = -1
  applyFeedback()
}

function selectSlot(slotIndex: number) {
  if (!session.value) return
  editingSlot.value = editingSlot.value === slotIndex ? -1 : slotIndex
  applyFeedback()
}

function cancelEditing() {
  editingSlot.value = -1
}

function applyKey(key: string) {
  if (!session.value || !face.value) return
  if (keypadDisabled.value) return

  const arrow = arrowFromKey(key, session.value.config.faceId)
  if (!arrow) return

  const endIndex = currentEndIndex.value
  const slotIndex = activeSlot.value
  const end = session.value.ends[endIndex]
  if (!end || slotIndex < 0 || slotIndex >= end.length) return

  const previous = end[slotIndex] ?? null
  const updated = sessionStore.updateArrow(session.value.id, endIndex, slotIndex, arrow)
  if (!updated) {
    uni.showToast({ title: '这一箭没有保存，请重试', icon: 'none' })
    return
  }

  undoStack.value.push({ endIndex, arrowIndex: slotIndex, previous })
  editingSlot.value = -1
  keyPulse.value = key
  applyFeedback(true)
}

function undo() {
  if (!session.value || undoStack.value.length === 0) return
  const entry = undoStack.value[undoStack.value.length - 1]
  const updated = sessionStore.updateArrow(
    session.value.id,
    entry.endIndex,
    entry.arrowIndex,
    entry.previous,
  )
  if (!updated) {
    uni.showToast({ title: '撤销失败，请重试', icon: 'none' })
    return
  }
  undoStack.value.pop()
  currentEndIndex.value = entry.endIndex
  editingSlot.value = -1
  applyFeedback()
}

function slotArrowText(slotIndex: number): string {
  const arrow = currentEnd.value[slotIndex] ?? null
  return formatArrow(arrow)
}

function slotKey(slotIndex: number): string {
  return keyFromArrow(currentEnd.value[slotIndex] ?? null)
}

function isSlotX(slotIndex: number): boolean {
  const arrow = currentEnd.value[slotIndex]
  return Boolean(arrow && arrow.isX)
}

function isSlotTen(slotIndex: number): boolean {
  const arrow = currentEnd.value[slotIndex]
  return Boolean(arrow && arrow.value === 10 && !arrow.isX)
}

function isSlotMiss(slotIndex: number): boolean {
  const arrow = currentEnd.value[slotIndex]
  return Boolean(arrow && arrow.value === 0)
}

function endChipLabel(index: number): string {
  return `${index + 1}`
}

function goPreviousEnd() {
  const total = session.value?.config.endsCount ?? 0
  if (total <= 0) return
  const target = (currentEndIndex.value - 1 + total) % total
  selectEnd(target)
}

function handleDockPrimary() {
  if (!session.value) return
  if (allComplete.value || nextEndTarget.value < 0) {
    requestFinish()
    return
  }
  selectEnd(nextEndTarget.value)
}

function requestFinish() {
  if (!session.value || finishing.value) return
  if (isMatchMode.value) {
    if (!allComplete.value) {
      uni.showToast({ title: '线上赛需记满全部组后才能提交', icon: 'none' })
      return
    }
    openSubmitSheet()
    return
  }
  if (allComplete.value) {
    void doFinish()
    return
  }
  showFinishConfirm.value = true
}

async function doFinish() {
  if (!session.value || finishing.value) return
  finishing.value = true
  try {
    const finished = await sessionStore.finishActiveSession(session.value.id)
    if (!finished) {
      uni.showToast({ title: '结束失败，请重试', icon: 'none' })
      return
    }
    showFinishConfirm.value = false
    replaceWithResult(finished.id, true)
  } finally {
    finishing.value = false
  }
}

const abandonDialogMessage = computed(() =>
  isMatchMode.value
    ? '放弃后本场已记成绩会从本机清除，不会提交比赛，也不会进入训练记录与统计，且无法撤销。'
    : '放弃后本场已记成绩会全部清除，不会进入训练记录、统计与个人最佳，且无法撤销。',
)

async function doAbandon() {
  const current = session.value
  if (!current || abandoning.value) return
  const meta = matchMeta.value
  abandoning.value = true
  try {
    const ok = await sessionStore.deleteSession(current.id)
    if (!ok) {
      uni.showToast({ title: '放弃失败，请重试', icon: 'none' })
      return
    }
    showAbandonConfirm.value = false
    uni.showToast({ title: '已放弃本场记分', icon: 'none' })
    if (meta) {
      onlineStore.clearSession(meta.code)
      replaceWithMatch(meta.code)
      return
    }
    goHome()
  } finally {
    abandoning.value = false
  }
}

// ---------------------------------------------------------------------------
// 线上赛提交（全部记满后弹出提交面板；提交成功锁定并返回比赛详情）
// ---------------------------------------------------------------------------
const showSubmitSheet = ref(false)
const submitPhoto = ref<PickedPhoto | null>(null)
const submitError = ref('')
const photoError = ref('')
const pickingPhoto = ref(false)
const submitting = ref(false)

const canSubmitScorecard = computed(() => {
  const meta = matchMeta.value
  if (!meta) return false
  if (!canSubmitInMatchWindow.value) return false
  if (meta.photoPolicy === 'required' && !submitPhoto.value) return false
  return true
})

const submitBlockedHint = computed(() => {
  if (!canSubmitInMatchWindow.value) {
    switch (matchPhase.value) {
      case 'upcoming':
        return '比赛尚未开始，暂时不能提交成绩'
      case 'published':
        return '最终榜已公布，无法再提交成绩'
      case 'cancelled':
        return '比赛已取消，无法提交成绩'
      default:
        return '比赛已截止，无法提交成绩'
    }
  }
  if (matchMeta.value?.photoPolicy === 'required' && !submitPhoto.value) {
    return '请先选择靶纸照片后再提交'
  }
  return ''
})

const submitPhotoPolicyDesc = computed(() => {
  const meta = matchMeta.value
  if (!meta) return ''
  if (meta.photoPolicy === 'required') return '本场比赛要求提交靶纸照片，供主办方复核环值。'
  if (meta.photoPolicy === 'optional') return '可以附上靶纸照片供主办方复核，不传也可以提交。'
  return '本场比赛无需上传靶纸照片。'
})

function openSubmitSheet() {
  if (!isMatchMode.value || !allComplete.value) return
  submitError.value = ''
  photoError.value = ''
  showSubmitSheet.value = true
}

function closeSubmitSheet() {
  if (submitting.value) return
  showSubmitSheet.value = false
}

watch(allComplete, (complete) => {
  if (complete && isMatchMode.value && !showSubmitSheet.value) openSubmitSheet()
})

async function handlePickPhoto() {
  if (pickingPhoto.value || submitting.value) return
  photoError.value = ''
  pickingPhoto.value = true
  try {
    const photo = await pickTargetPhoto()
    if (photo) submitPhoto.value = photo
  } catch (error) {
    photoError.value = error instanceof Error ? error.message : '照片选择失败，请重试'
  } finally {
    pickingPhoto.value = false
  }
}

function removePhoto() {
  if (submitting.value) return
  submitPhoto.value = null
  photoError.value = ''
}

async function finishSubmittedSession(sessionIdToFinish: string): Promise<void> {
  showSubmitSheet.value = false
  const finished = await sessionStore.finishActiveSession(sessionIdToFinish)
  if (!finished) {
    // 服务端已锁定成绩，本地状态写入失败不阻塞返回详情页，之后仍可从历史记录查看本机成绩单。
    console.warn('[scoring] 成绩已提交，但本地训练状态写入失败')
  }
}

async function handleAlreadySubmitted(codeToSubmit: string, sessionIdToFinish: string): Promise<boolean> {
  try {
    const detail = await getMatchDetail(
      codeToSubmit,
      onlineStore.authFor(codeToSubmit),
      onlineStore.deviceId,
    )
    onlineStore.applyDetail(codeToSubmit, detail)
    if (detail.myEntry?.scorecard) {
      await finishSubmittedSession(sessionIdToFinish)
      uni.showToast({ title: '成绩已提交并锁定', icon: 'none' })
      replaceWithMatch(codeToSubmit, { submitted: '1' })
      return true
    }
  } catch {
    // 无法确认时保留下方错误提示，允许用户重试。
  }
  return false
}

async function handleSubmitScorecard() {
  const current = session.value
  const meta = matchMeta.value
  if (!current || !meta || submitting.value) return
  submitError.value = ''
  photoError.value = ''
  if (!allComplete.value) {
    submitError.value = '还有组未记满，记满全部组后才能提交。'
    return
  }
  if (!canSubmitInMatchWindow.value) {
    submitError.value = submitBlockedHint.value
    return
  }
  if (meta.photoPolicy === 'required' && !submitPhoto.value) {
    submitError.value = '本场比赛要求上传靶纸照片后才能提交。'
    return
  }
  const ends: Arrow[][] = []
  for (const end of current.ends) {
    const arrows: Arrow[] = []
    for (const arrow of end) {
      if (!arrow) {
        submitError.value = '还有箭位未记录，无法提交。'
        return
      }
      arrows.push({ value: arrow.value, isX: arrow.isX })
    }
    ends.push(arrows)
  }
  const entryToken = onlineStore.getLink(meta.code)?.entry?.entryToken ?? ''
  if (!entryToken) {
    submitError.value = '本机缺少这场比赛的参赛凭证，请返回比赛详情重新加入后再提交。'
    return
  }
  const photoDataUrl =
    meta.photoPolicy !== 'none' && submitPhoto.value ? submitPhoto.value.dataUrl : undefined

  submitting.value = true
  try {
    const res = await submitScorecard(
      meta.code,
      meta.entryId,
      photoDataUrl ? { ends, photoDataUrl } : { ends },
      entryToken,
    )
    onlineStore.applySnapshot(meta.code, res.match)
    triggerHaptic(settingsStore.haptics, 14)
    await finishSubmittedSession(current.id)
    uni.showToast({ title: '成绩已提交并锁定', icon: 'none' })
    replaceWithMatch(meta.code, { submitted: '1' })
  } catch (error) {
    const apiError = toOnlineApiError(error)
    if (apiError.code === 'ALREADY_SUBMITTED') {
      const handled = await handleAlreadySubmitted(meta.code, current.id)
      if (handled) return
    }
    if (
      apiError.code === 'MATCH_CLOSED' ||
      apiError.code === 'MATCH_PUBLISHED' ||
      apiError.code === 'MATCH_CANCELLED' ||
      apiError.code === 'MATCH_NOT_STARTED'
    ) {
      // 服务端已判定当前不可提交：立即拉取最新比赛状态，刷新面板中的阶段与按钮。
      void refreshMatchState()
    }
    submitError.value = apiError.message
    triggerHaptic(settingsStore.haptics, 14)
  } finally {
    submitting.value = false
  }
}

const exitDialogMessage = computed(() =>
  isMatchMode.value
    ? '已记成绩逐箭保存在本机，返回比赛详情后可继续记分；未提交前不会计入榜单。'
    : '成绩已经逐箭自动保存，下次可从首页继续这场训练。',
)

const exitConfirmLabel = computed(() => (isMatchMode.value ? '返回比赛详情' : '退出记分台'))

function handleBack() {
  showExitConfirm.value = true
}

function exitToHome() {
  showExitConfirm.value = false
  const meta = matchMeta.value
  if (meta) {
    replaceWithMatch(meta.code)
    return
  }
  // 成绩已逐箭保存，退出后统一回到首页，从「继续训练」入口恢复本场。
  goHome()
}

function keyClass(key: string): string {
  if (key === 'X') return 'key--x'
  if (key === '10') return 'key--ten'
  if (key === 'M') return 'key--miss'
  return ''
}

function keySubLabel(key: string): string {
  if (key === 'X') return '内十'
  if (key === '10') return '十环'
  if (key === 'M') return '脱靶'
  return '环'
}

function keyPulseClass(key: string): string {
  return keyPulse.value === key ? 'is-pulse' : ''
}
</script>

<template>
  <view class="page scoring-page" :class="themeClass">
    <AppTopBar :title="topBarTitle" :back="true" @back="handleBack">
      <template #right>
        <view v-if="session" class="save-status" :class="'save-status--' + sessionStore.saveState">
          <text class="save-status-dot"></text>
          <text class="save-status-text">{{ saveLabel }}</text>
        </view>
      </template>
    </AppTopBar>

    <view v-if="!session" class="page-shell missing-wrap">
      <view v-if="!loaded" class="missing-card card">
        <text class="missing-title">正在读取训练…</text>
      </view>
      <view v-else class="missing-card card">
        <view class="missing-target target-face"></view>
        <text class="missing-title serif">没有找到这场训练</text>
        <text class="missing-desc">它可能已被删除，或链接已经失效。</text>
        <button class="btn btn-primary btn-sm missing-btn" @tap="goHome">返回首页</button>
      </view>
    </view>

    <view v-if="session && stats && face" class="page-shell scoring-shell">
      <view v-if="isMatchMode && matchMeta" class="match-mode-banner rise-in">
        <view class="match-mode-badge">
          <text>线上赛</text>
        </view>
        <view class="match-mode-copy">
          <text class="match-mode-title">{{ matchMeta.title }}</text>
          <text class="match-mode-desc">记满全部组后提交成绩 · 提交后锁定 · {{ matchPhotoPolicyText }}</text>
        </view>
      </view>

      <view class="score-card rise-in">
        <view class="score-main">
          <view class="score-main-left">
            <text class="score-eyebrow">当前总分</text>
            <view class="score-total-row">
              <text class="score-total num">{{ stats.totalScore }}</text>
              <text class="score-total-unit">环</text>
            </view>
          </view>
          <view class="score-meta">
            <text class="score-meta-line">已记 {{ stats.recordedArrows }} / {{ stats.plannedArrows }} 箭</text>
            <text class="score-meta-line">开始于 {{ formatTimeHM(session.createdAt) }}</text>
          </view>
        </view>
        <view class="score-stats">
          <view class="score-stat">
            <text class="score-stat-label">X 数</text>
            <text class="score-stat-value num">{{ stats.xCount }}</text>
          </view>
          <view class="score-stat">
            <text class="score-stat-label">10+ 数</text>
            <text class="score-stat-value num">{{ stats.tenCount }}</text>
          </view>
          <view class="score-stat">
            <text class="score-stat-label">平均箭值</text>
            <text class="score-stat-value num">{{ formatAvg(stats.averageArrow) }}</text>
          </view>
        </view>
      </view>

      <view class="end-strip-head">
        <text class="strip-label">组进度</text>
        <text class="strip-meta">
          {{ face.name }} · {{ session.config.distanceM }}m · {{ session.config.arrowsPerEnd }} 箭/组
        </text>
      </view>
      <scroll-view class="end-strip" scroll-x :show-scrollbar="false">
        <view class="end-strip-inner">
          <view
            v-for="(end, index) in session.ends"
            :key="index"
            class="end-chip"
            :class="{
              'is-current': index === currentEndIndex,
              'is-done': endScoreList[index] !== undefined && stats.endStats[index]?.isComplete,
            }"
            @tap="selectEnd(index)"
          >
            <text class="end-chip-no num">{{ endChipLabel(index) }}</text>
            <text class="end-chip-sub">
              {{ stats.endStats[index]?.isComplete ? endScoreList[index] : stats.endStats[index]?.recorded ? stats.endStats[index]?.total : '—' }}
            </text>
          </view>
        </view>
      </scroll-view>

      <view class="board card">
        <view class="board-head">
          <view class="board-title-row">
            <text class="board-title">第 {{ currentEndIndex + 1 }} 组</text>
            <text v-if="endComplete" class="board-badge board-badge--done">已记满</text>
            <text v-else class="board-badge">
              {{ currentEndStats.recorded }} / {{ session.config.arrowsPerEnd }} 箭
            </text>
          </view>
          <text class="board-sub num">
            本组 {{ currentEndStats.total }} 环
            <text class="board-sub-dim"> / 满 {{ maxEndScore }}</text>
          </text>
        </view>

        <view class="slots" :style="{ gridTemplateColumns: 'repeat(' + Math.min(6, session.config.arrowsPerEnd) + ', minmax(0, 1fr))' }">
          <view
            v-for="(slot, slotIndex) in currentEnd"
            :key="slotIndex"
            class="slot"
            :class="{
              'is-filled': !!slot,
              'is-x': isSlotX(slotIndex),
              'is-ten': isSlotTen(slotIndex),
              'is-miss': isSlotMiss(slotIndex),
              'is-active': activeSlot === slotIndex,
              'is-editing': editingSlot === slotIndex,
            }"
            @tap="selectSlot(slotIndex)"
          >
            <text class="slot-index">{{ slotIndex + 1 }}</text>
            <text class="slot-value num" :class="{ 'slot-value--text': isSlotX(slotIndex) || isSlotMiss(slotIndex) }">
              {{ slotArrowText(slotIndex) }}
            </text>
            <text class="slot-state">{{ editingSlot === slotIndex ? '修改中' : '' }}</text>
          </view>
        </view>

        <view class="board-foot">
          <view class="hint-row" :class="{ 'is-editing': editingSlot >= 0 }">
            <text class="hint-dot"></text>
            <text class="hint-text">{{ hintText }}</text>
            <text v-if="editingSlot >= 0" class="hint-cancel" @tap="cancelEditing">取消</text>
          </view>

          <view v-if="endComplete && editingSlot < 0" class="next-bar">
            <text class="next-bar-text">
              {{
                allComplete
                  ? isMatchMode
                    ? '全部组已记满，可以提交比赛成绩'
                    : '全部组已记满，可以结束本场训练'
                  : '本组已记满，准备下一组'
              }}
            </text>
            <view class="next-bar-btn" @tap="handleDockPrimary">
              <text>{{ allComplete ? (isMatchMode ? '提交成绩' : '完成训练') : '下一组 →' }}</text>
            </view>
          </view>
        </view>
      </view>

      <view class="keypad-head">
        <text class="keypad-label">点选成绩</text>
        <view class="undo-btn" :class="{ 'is-disabled': undoStack.length === 0 }" @tap="undo">
          <text class="undo-icon">↶</text>
          <text>撤销上一箭</text>
        </view>
      </view>

      <view class="keypad" :class="{ 'is-disabled': keypadDisabled }">
        <view
          v-for="key in keys"
          :key="key"
          class="key"
          :class="[keyClass(key), keyPulseClass(key)]"
          @tap="applyKey(key)"
        >
          <text class="key-value num">{{ key }}</text>
          <text class="key-sub">{{ keySubLabel(key) }}</text>
        </view>
      </view>

      <view v-if="keypadDisabled" class="keypad-lock">
        <text>本组已记满。可以点上方箭位修改，或前往下一组。</text>
      </view>

      <view v-if="sessionStore.saveError" class="save-error">
        <text class="save-error-text">{{ sessionStore.saveError }}</text>
        <text class="save-error-retry" @tap="sessionStore.retrySave(session.id)">重试保存</text>
      </view>

      <view class="scoring-tip">
        <text v-if="isMatchMode">逐箭自动保存 · 点已填箭位可改分 · 记满全部组后提交比赛成绩</text>
        <text v-else>逐箭自动保存 · 点已填箭位可改分 · 数据仅存本机</text>
      </view>

      <view class="early-row">
        <view v-if="!allComplete && !isMatchMode" class="early-btn" @tap="showFinishConfirm = true">
          <text>提前结束本场训练</text>
        </view>
        <view class="early-btn early-btn--danger" @tap="showAbandonConfirm = true">
          <text>放弃本场记分</text>
        </view>
      </view>
    </view>

    <view v-if="session" class="dock">
      <view class="dock-inner scoring-dock">
        <button class="btn btn-ghost dock-side-btn" @tap="goPreviousEnd">
          <text>← 上一组</text>
        </button>
        <button
          class="btn dock-main-btn"
          :class="allComplete || nextEndTarget < 0 ? 'btn-primary' : 'btn-soft'"
          :disabled="finishing || submitting"
          @tap="handleDockPrimary"
        >
          <view class="dock-main-copy">
            <text class="dock-main-label">{{ finishing ? '正在结束…' : dockPrimaryLabel }}</text>
            <text v-if="dockPrimaryHint" class="dock-main-hint">{{ dockPrimaryHint }}</text>
          </view>
          <text v-if="!finishing" class="arrow-right">→</text>
        </button>
      </view>
    </view>

    <AppDialog
      :visible="showExitConfirm"
      title="先离开记分台？"
      :message="exitDialogMessage"
      cancel-text="继续记分"
      :confirm-text="exitConfirmLabel"
      @cancel="showExitConfirm = false"
      @confirm="exitToHome"
    />

    <AppDialog
      :visible="showFinishConfirm"
      title="提前结束训练？"
      :message="'还有 ' + remainingCompleteCount + ' 组未记满。提前结束会保留已记成绩，但不会计入统计与个人最佳。'"
      cancel-text="继续记分"
      confirm-text="仍然结束"
      :danger="true"
      @cancel="showFinishConfirm = false"
      @confirm="doFinish"
    />

    <AppDialog
      :visible="showAbandonConfirm"
      title="放弃本场记分？"
      :message="abandonDialogMessage"
      cancel-text="继续记分"
      confirm-text="确认放弃"
      :danger="true"
      @cancel="showAbandonConfirm = false"
      @confirm="doAbandon"
    />

    <!-- 线上赛提交面板：全部组记满后弹出，按照片策略选择/必传 -->
    <BottomSheet
      :visible="showSubmitSheet"
      title="提交比赛成绩"
      :closable="!submitting"
      @close="closeSubmitSheet"
    >
      <view v-if="matchMeta && stats" class="submit-sheet">
        <view class="submit-match">
          <text class="submit-match-tag">线上赛</text>
          <text class="submit-match-title">{{ matchMeta.title }}</text>
        </view>

        <view
          v-if="matchPhase"
          class="submit-window"
          :class="'submit-window--' + matchPhase"
        >
          <view class="submit-window-head">
            <text class="submit-window-label">比赛状态</text>
            <text class="submit-window-value">{{ matchPhaseLabel }}</text>
          </view>
          <text class="submit-window-desc">{{ matchWindowNote }}</text>
        </view>

        <view class="submit-summary">
          <view class="submit-summary-main">
            <text class="submit-summary-label">提交总环数</text>
            <view class="submit-summary-total-row">
              <text class="submit-summary-total num">{{ stats.totalScore }}</text>
              <text class="submit-summary-unit">环</text>
            </view>
          </view>
          <view class="submit-summary-side">
            <text class="submit-summary-side-line num">X {{ stats.xCount }} · 10+ {{ stats.tenCount }}</text>
            <text class="submit-summary-side-line num">已记 {{ stats.recordedArrows }} / {{ stats.plannedArrows }} 箭</text>
          </view>
        </view>

        <view class="submit-policy" :class="'submit-policy--' + matchMeta.photoPolicy">
          <view class="submit-policy-head">
            <text class="submit-policy-label">照片要求</text>
            <text class="submit-policy-value">{{ getPhotoPolicyName(matchMeta.photoPolicy) }}</text>
          </view>
          <text class="submit-policy-desc">{{ submitPhotoPolicyDesc }}</text>
        </view>

        <view v-if="matchMeta.photoPolicy !== 'none'" class="submit-photo-block">
          <view v-if="submitPhoto" class="submit-photo-preview">
            <image class="submit-photo-img" :src="submitPhoto.dataUrl" mode="aspectFill" />
            <view class="submit-photo-info">
              <text class="submit-photo-meta num">
                {{ Math.max(1, Math.round(submitPhoto.size / 1024)) }} KB ·
                {{ submitPhoto.mime.replace('image/', '').toUpperCase() }}
              </text>
              <view class="submit-photo-actions">
                <view class="submit-photo-action" @tap="handlePickPhoto">
                  <text>{{ pickingPhoto ? '读取中…' : '更换照片' }}</text>
                </view>
                <view class="submit-photo-action submit-photo-action--danger" @tap="removePhoto">
                  <text>移除</text>
                </view>
              </view>
            </view>
          </view>
          <view v-else class="submit-photo-empty" @tap="handlePickPhoto">
            <text class="submit-photo-plus">＋</text>
            <text class="submit-photo-empty-text">
              {{
                pickingPhoto
                  ? '正在读取照片…'
                  : matchMeta.photoPolicy === 'required'
                    ? '选择靶纸照片（必传）'
                    : '选择靶纸照片（选传）'
              }}
            </text>
            <text class="submit-photo-empty-hint">支持 JPG / PNG / WebP，不超过 2MB</text>
          </view>
          <text v-if="photoError" class="submit-error">{{ photoError }}</text>
        </view>

        <view class="submit-lock-note">
          <text class="submit-lock-icon">🔒</text>
          <text class="submit-lock-text">
            提交后成绩立即锁定，不能修改或重复提交；服务器会按逐箭数据重新计算环数并排名。
          </text>
        </view>

        <text v-if="submitError" class="submit-error">{{ submitError }}</text>

        <view class="submit-actions">
          <button class="btn btn-ghost submit-btn" :disabled="submitting" @tap="closeSubmitSheet">
            返回修改
          </button>
          <button
            class="btn btn-primary submit-btn"
            :disabled="submitting || !canSubmitScorecard"
            @tap="handleSubmitScorecard"
          >
            {{ submitting ? '正在提交…' : canSubmitInMatchWindow ? '确认提交成绩' : '当前无法提交' }}
          </button>
        </view>
        <text v-if="submitBlockedHint" class="submit-required-hint submit-blocked-hint">
          {{ submitBlockedHint }}
        </text>
      </view>
    </BottomSheet>
  </view>
</template>

<style scoped>
.scoring-page {
  padding-bottom: 8px;
}

.scoring-shell {
  padding-top: 12px;
  padding-bottom: calc(116px + env(safe-area-inset-bottom));
}

.save-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border-radius: 999px;
  background-color: var(--surface-2);
  color: var(--muted);
  font-size: 11px;
  white-space: nowrap;
}

.save-status--error {
  background-color: var(--coral-soft);
  color: var(--danger);
}

.save-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--success);
}

.save-status--saving .save-status-dot {
  background-color: var(--gold);
  animation: pulseDot 1s ease-in-out infinite;
}

.save-status--error .save-status-dot {
  background-color: var(--danger);
}

.score-card {
  padding: 16px 18px 14px;
  border-radius: 24px;
  background: var(--hero-bg);
  color: var(--hero-ink);
  box-shadow: 0 18px 40px rgba(9, 28, 22, 0.22);
}

.score-main {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
}

.score-main-left {
  display: flex;
  flex-direction: column;
}

.score-eyebrow {
  color: var(--hero-muted);
  font-size: 11px;
  letter-spacing: 0.1em;
}

.score-total-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin-top: 2px;
}

.score-total {
  color: var(--hero-ink);
  font-size: 50px;
  font-weight: 700;
  line-height: 1.05;
}

.score-total-unit {
  color: var(--hero-muted);
  font-size: 14px;
}

.score-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  padding-bottom: 6px;
}

.score-meta-line {
  color: var(--hero-muted);
  font-size: 11px;
  line-height: 1.3;
  white-space: nowrap;
}

.score-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--hero-line);
}

.score-stat {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.score-stat-label {
  color: var(--hero-muted);
  font-size: 11px;
}

.score-stat-value {
  color: var(--hero-ink);
  font-size: 20px;
  font-weight: 700;
  line-height: 1.1;
}

.end-strip-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-top: 16px;
  margin-bottom: 8px;
}

.strip-label {
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
}

.strip-meta {
  overflow: hidden;
  color: var(--muted);
  font-size: 11px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.end-strip {
  width: calc(100% + 36px);
  margin: 0 -18px;
  white-space: nowrap;
}

.end-strip-inner {
  display: inline-flex;
  gap: 8px;
  padding: 2px 18px 4px;
}

.end-chip {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 46px;
  height: 50px;
  padding: 0 8px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background-color: var(--surface);
  box-sizing: border-box;
  cursor: pointer;
  transition: transform 0.1s ease, background-color 0.16s ease, border-color 0.16s ease;
}

.end-chip:active {
  transform: scale(0.95);
}

.end-chip-no {
  color: var(--ink-2);
  font-size: 14px;
  font-weight: 700;
  line-height: 1.1;
}

.end-chip-sub {
  margin-top: 3px;
  color: var(--muted);
  font-size: 10px;
  line-height: 1.1;
  font-family: var(--font-num);
}

.end-chip.is-done {
  border-color: var(--line);
  background-color: var(--surface-2);
}

.end-chip.is-current {
  border-color: var(--brand);
  background-color: var(--brand);
}

.end-chip.is-current .end-chip-no,
.end-chip.is-current .end-chip-sub {
  color: var(--on-brand);
}

.end-chip.is-current .end-chip-sub {
  color: var(--on-brand-muted);
}

.board {
  margin-top: 10px;
  padding: 14px 14px 12px;
  border-radius: 22px;
}

.board-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 2px;
}

.board-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.board-title {
  color: var(--ink);
  font-size: 17px;
  font-weight: 700;
  white-space: nowrap;
}

.board-badge {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  background-color: var(--surface-3);
  color: var(--muted);
  font-size: 10px;
  font-weight: 600;
  white-space: nowrap;
}

.board-badge--done {
  background-color: var(--brand-soft);
  color: var(--brand);
}

.board-sub {
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
  white-space: nowrap;
}

.board-sub-dim {
  color: var(--muted);
  font-size: 11px;
  font-weight: 500;
}

.slots {
  display: grid;
  gap: 8px;
  margin-top: 12px;
}

.slot {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 62px;
  border: 1.5px dashed var(--line-strong);
  border-radius: 15px;
  background-color: var(--surface-2);
  box-sizing: border-box;
  cursor: pointer;
  user-select: none;
  transition: border-color 0.15s ease, background-color 0.15s ease, transform 0.1s ease;
}

.slot:active {
  transform: scale(0.96);
}

.slot-index {
  position: absolute;
  top: 5px;
  left: 7px;
  color: var(--faint);
  font-size: 9px;
  font-weight: 600;
  line-height: 1;
}

.slot-value {
  color: var(--faint);
  font-size: 24px;
  font-weight: 700;
  line-height: 1;
}

.slot-value--text {
  font-family: var(--font-sans);
  font-size: 20px;
}

.slot-state {
  position: absolute;
  right: 5px;
  bottom: 4px;
  color: var(--brand);
  font-size: 8px;
  font-weight: 650;
  line-height: 1;
}

.slot.is-filled {
  border-style: solid;
  border-color: var(--line);
  background-color: var(--surface);
}

.slot.is-filled .slot-value {
  color: var(--ink);
}

.slot.is-filled .slot-index {
  color: var(--muted);
}

.slot.is-ten {
  border-color: var(--gold);
  background-color: var(--gold-soft);
}

.slot.is-ten .slot-value {
  color: var(--gold-deep);
}

.slot.is-x {
  border-color: var(--gold);
  background-color: var(--gold);
}

.slot.is-x .slot-value,
.slot.is-x .slot-index {
  color: #1d261f;
}

.slot.is-miss {
  border-color: var(--coral);
  background-color: var(--coral-soft);
}

.slot.is-miss .slot-value {
  color: var(--coral-deep);
}

.slot.is-active {
  border-style: solid;
  border-color: var(--brand);
  box-shadow: 0 0 0 3px var(--brand-soft);
}

.slot.is-editing {
  border-style: solid;
  border-color: var(--brand);
  box-shadow: 0 0 0 3px var(--brand-soft);
}

.board-foot {
  margin-top: 10px;
}

.hint-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 26px;
  padding: 0 4px;
}

.hint-dot {
  flex: 0 0 auto;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background-color: var(--brand);
}

.hint-row.is-editing .hint-dot {
  background-color: var(--gold);
}

.hint-text {
  flex: 1;
  min-width: 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.4;
}

.hint-row.is-editing .hint-text {
  color: var(--gold-deep);
  font-weight: 600;
}

.hint-cancel {
  flex: 0 0 auto;
  padding: 4px 8px;
  border-radius: 8px;
  background-color: var(--surface-3);
  color: var(--ink);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.next-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 4px;
  padding: 8px 8px 8px 12px;
  border-radius: 14px;
  background-color: var(--brand-soft);
}

.next-bar-text {
  flex: 1;
  min-width: 0;
  color: var(--brand);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
}

.next-bar-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 34px;
  padding: 0 14px;
  border-radius: 10px;
  background-color: var(--brand);
  color: var(--on-brand);
  font-size: 12px;
  font-weight: 650;
  white-space: nowrap;
  cursor: pointer;
}

.next-bar-btn:active {
  transform: scale(0.95);
}

.keypad-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 16px;
  margin-bottom: 10px;
  padding: 0 2px;
}

.keypad-label {
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
}

.undo-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 11px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background-color: var(--surface);
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  user-select: none;
}

.undo-btn:active {
  transform: scale(0.95);
}

.undo-btn.is-disabled {
  opacity: 0.38;
  pointer-events: none;
}

.undo-icon {
  font-size: 15px;
  line-height: 1;
}

.keypad {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 9px;
  transition: opacity 0.2s ease;
}

.keypad.is-disabled {
  opacity: 0.34;
  pointer-events: none;
}

.key {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  height: 62px;
  border: 1px solid var(--line);
  border-radius: 17px;
  background-color: var(--surface);
  box-shadow: var(--shadow-soft);
  box-sizing: border-box;
  cursor: pointer;
  user-select: none;
  transition: transform 0.08s ease, background-color 0.12s ease, border-color 0.12s ease;
}

.key:active {
  transform: scale(0.94);
  background-color: var(--brand-soft);
  border-color: var(--brand);
}

.key-value {
  color: var(--ink);
  font-size: 26px;
  font-weight: 700;
  line-height: 1;
}

.key-sub {
  color: var(--muted);
  font-size: 10px;
  line-height: 1;
}

.key--x {
  border-color: var(--gold);
  background-color: var(--gold);
  box-shadow: 0 8px 18px rgba(190, 130, 24, 0.22);
}

.key--x .key-value {
  color: #1b241e;
  font-family: var(--font-sans);
}

.key--x .key-sub {
  color: rgba(27, 36, 30, 0.66);
}

.key--ten {
  border-color: var(--brand);
  background-color: var(--brand);
}

.key--ten .key-value {
  color: var(--on-brand);
}

.key--ten .key-sub {
  color: var(--on-brand-faint);
}

.key--miss {
  background-color: var(--surface-2);
}

.key--miss .key-value {
  color: var(--coral-deep);
  font-family: var(--font-sans);
  font-size: 22px;
}

.key--miss .key-sub {
  color: var(--coral-deep);
  opacity: 0.7;
}

.key.is-pulse .key-value {
  animation: scorePop 0.24s ease both;
}

.keypad-lock {
  margin-top: 10px;
  padding: 9px 12px;
  border-radius: 12px;
  background-color: var(--surface-2);
  color: var(--muted);
  font-size: 12px;
  line-height: 1.5;
  text-align: center;
}

.save-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 14px;
  background-color: var(--coral-soft);
  color: var(--danger);
  font-size: 12px;
}

.save-error-text {
  flex: 1;
  min-width: 0;
  line-height: 1.45;
}

.save-error-retry {
  flex: 0 0 auto;
  padding: 5px 10px;
  border-radius: 8px;
  background-color: var(--danger);
  color: #ffffff;
  font-weight: 650;
  cursor: pointer;
}

.scoring-tip {
  margin: 14px 0 2px;
  color: var(--faint);
  font-size: 11px;
  line-height: 1.5;
  text-align: center;
}

.early-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 12px;
}

.early-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 36px;
  padding: 0 16px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background-color: var(--surface);
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  user-select: none;
}

.early-btn--danger {
  color: var(--danger);
  border-color: var(--line);
}

.early-btn:active {
  transform: scale(0.96);
}

.scoring-dock {
  align-items: stretch;
}

.dock-side-btn {
  flex: 0 0 112px;
  padding: 0 10px;
  font-size: 14px;
}

.dock-main-btn {
  flex: 1;
  padding: 0 18px;
}

.dock-main-copy {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  text-align: left;
}

.dock-main-label {
  font-size: 16px;
  font-weight: 700;
  line-height: 1.2;
}

.dock-main-hint {
  font-size: 10px;
  font-weight: 500;
  line-height: 1.1;
  opacity: 0.72;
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

.match-mode-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
  padding: 10px 12px;
  border-radius: 16px;
  background-color: var(--brand-soft);
}

.match-mode-badge {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  background-color: var(--brand);
  color: var(--on-brand);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  white-space: nowrap;
}

.match-mode-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.match-mode-title {
  overflow: hidden;
  color: var(--brand);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.35;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.match-mode-desc {
  color: var(--ink-2);
  font-size: 10px;
  line-height: 1.4;
  word-break: break-word;
}

.submit-sheet {
  display: flex;
  flex-direction: column;
  padding-bottom: 4px;
}

.submit-match {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.submit-match-tag {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  background-color: var(--brand);
  color: var(--on-brand);
  font-size: 10px;
  font-weight: 700;
}

.submit-match-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.4;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.submit-window {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 14px;
  background-color: var(--surface-2);
}

.submit-window-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.submit-window-label {
  color: var(--muted);
  font-size: 11px;
}

.submit-window-value {
  color: var(--ink);
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}

.submit-window-desc {
  display: block;
  margin-top: 5px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.55;
}

.submit-window--open .submit-window-value {
  color: var(--brand);
}

.submit-window--upcoming,
.submit-window--grace {
  background-color: var(--gold-soft);
}

.submit-window--upcoming .submit-window-value,
.submit-window--grace .submit-window-value {
  color: var(--gold-deep);
}

.submit-window--closed,
.submit-window--cancelled {
  background-color: var(--coral-soft);
}

.submit-window--closed .submit-window-value,
.submit-window--cancelled .submit-window-value {
  color: var(--danger);
}

.submit-summary {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
  padding: 12px 14px;
  border-radius: 18px;
  background: var(--hero-bg);
  color: var(--hero-ink);
}

.submit-summary-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.submit-summary-label {
  color: var(--hero-muted);
  font-size: 11px;
}

.submit-summary-total-row {
  display: flex;
  align-items: baseline;
  gap: 4px;
}

.submit-summary-total {
  color: var(--hero-ink);
  font-size: 36px;
  font-weight: 700;
  line-height: 1.05;
}

.submit-summary-unit {
  color: var(--hero-muted);
  font-size: 12px;
}

.submit-summary-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  padding-bottom: 3px;
  text-align: right;
}

.submit-summary-side-line {
  color: var(--hero-muted);
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
}

.submit-policy {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 14px;
  background-color: var(--surface-2);
}

.submit-policy--required {
  background-color: var(--gold-soft);
}

.submit-policy-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.submit-policy-label {
  color: var(--muted);
  font-size: 11px;
}

.submit-policy-value {
  color: var(--ink);
  font-size: 12px;
  font-weight: 700;
}

.submit-policy--required .submit-policy-value {
  color: var(--gold-deep);
}

.submit-policy-desc {
  display: block;
  margin-top: 4px;
  color: var(--ink-2);
  font-size: 11px;
  line-height: 1.5;
}

.submit-photo-block {
  margin-top: 10px;
}

.submit-photo-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 108px;
  padding: 14px 12px;
  border: 1.5px dashed var(--line-strong);
  border-radius: 16px;
  background-color: var(--input-bg);
  box-sizing: border-box;
  cursor: pointer;
}

.submit-photo-empty:active {
  transform: scale(0.985);
}

.submit-photo-plus {
  color: var(--brand);
  font-size: 26px;
  font-weight: 400;
  line-height: 1;
}

.submit-photo-empty-text {
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
  line-height: 1.4;
}

.submit-photo-empty-hint {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.4;
}

.submit-photo-preview {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background-color: var(--surface-2);
}

.submit-photo-img {
  flex: 0 0 auto;
  width: 82px;
  height: 82px;
  border-radius: 12px;
  background-color: var(--surface-3);
}

.submit-photo-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.submit-photo-meta {
  color: var(--ink-2);
  font-size: 11px;
  line-height: 1.4;
}

.submit-photo-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.submit-photo-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background-color: var(--surface);
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.submit-photo-action:active {
  transform: scale(0.96);
}

.submit-photo-action--danger {
  border-color: transparent;
  background-color: var(--coral-soft);
  color: var(--danger);
}

.submit-lock-note {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin-top: 12px;
  padding: 9px 11px;
  border-radius: 13px;
  background-color: var(--surface-2);
}

.submit-lock-icon {
  flex: 0 0 auto;
  font-size: 12px;
  line-height: 1.5;
}

.submit-lock-text {
  flex: 1;
  min-width: 0;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.55;
}

.submit-error {
  display: block;
  margin-top: 9px;
  padding: 8px 10px;
  border-radius: 11px;
  background-color: var(--coral-soft);
  color: var(--danger);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
}

.submit-actions {
  display: flex;
  gap: 10px;
  margin-top: 14px;
}

.submit-btn {
  flex: 1;
  height: 46px;
  padding: 0 10px;
  border-radius: 14px;
  font-size: 14px;
}

.submit-required-hint {
  display: block;
  margin-top: 8px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
  text-align: center;
}

.submit-blocked-hint {
  color: var(--danger);
  font-weight: 600;
}

.theme-contrast .key,
.theme-contrast .board,
.theme-contrast .score-card,
.theme-contrast .match-mode-banner,
.theme-contrast .submit-window,
.theme-contrast .submit-summary,
.theme-contrast .submit-policy,
.theme-contrast .submit-photo-empty,
.theme-contrast .submit-photo-preview,
.theme-contrast .submit-lock-note {
  border: 2px solid #000000;
}

.theme-contrast .key--ten,
.theme-contrast .key--x {
  border-color: #000000;
}

@media (max-width: 359px) {
  .score-total {
    font-size: 44px;
  }

  .key {
    height: 58px;
  }

  .slot {
    height: 56px;
  }

  .dock-side-btn {
    flex-basis: 96px;
  }

  .submit-summary-total {
    font-size: 30px;
  }

  .submit-btn {
    padding: 0 6px;
    font-size: 13px;
  }
}
</style>
