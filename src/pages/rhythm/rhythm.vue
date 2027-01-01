<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'
import AppTopBar from '@/components/AppTopBar.vue'
import {
  RHYTHM_COUNTDOWN_SEC,
  RHYTHM_INTERVAL_PRESETS,
  RHYTHM_MODE_OPTIONS,
  RHYTHM_PHASE_DEFS,
  RHYTHM_PHASE_PRESETS,
  RHYTHM_REST_PRESETS,
  RHYTHM_REST_WARN_SEC,
  buildRhythmCycleTimeline,
  buildRhythmPhaseTimeline,
  describeRhythmSettings,
  formatRhythmClock,
  getRhythmCycleTotalSeconds,
  getRhythmIntervalCycleTotalSeconds,
  getRhythmLoopCycleTotalSeconds,
  getRhythmPhaseCue,
  locateRhythmInterval,
  locateRhythmPhase,
  type RhythmCueKind,
  type RhythmIntervalPresetId,
  type RhythmMode,
  type RhythmPhasePresetId,
  type RhythmRestPresetId,
  type RhythmSettings,
} from '@/core/rhythm'
import { triggerHaptic } from '@/services/feedback'
import { playRhythmCue, unlockRhythmAudio } from '@/services/rhythmSound'
import { acquireScreenWake, releaseScreenWake } from '@/services/screenWake'
import { useRhythmStore } from '@/stores/rhythm'
import { useSettingsStore } from '@/stores/settings'
import { navigateBack } from '@/utils/navigation'

type RhythmStatus = 'idle' | 'countdown' | 'running' | 'paused' | 'finished'
type PausedFrom = 'countdown' | 'running'

const COUNTDOWN_MS = RHYTHM_COUNTDOWN_SEC * 1000
const TICK_MS = 100
const HAPTIC_PATTERNS: Record<RhythmCueKind, number | number[]> = {
  countdown: 8,
  beat: 20,
  tick: 0,
  phase: 10,
  release: [12, 40, 12],
  rest: [10, 45, 10],
  warn: [16, 60, 16],
  finish: [28, 60, 28, 60, 48],
}

const settingsStore = useSettingsStore()
const rhythmStore = useRhythmStore()
const themeClass = computed(() => settingsStore.themeClass)

const status = ref<RhythmStatus>('idle')
const pausedFrom = ref<PausedFrom>('running')
const elapsedMs = ref(0)
const countdownElapsedMs = ref(0)
const autoPaused = ref(false)
const flashKey = ref(0)
const intervalInput = ref(String(rhythmStore.intervalSec))
const betweenInput = ref(String(rhythmStore.betweenSec))
const restInput = ref(String(rhythmStore.restSec))

let tickHandle: ReturnType<typeof setInterval> | null = null
let segmentStartMs = 0
let segmentBaseMs = 0
let countdownStartMs = 0
let countdownBaseMs = 0
let lastCountdownDigit = RHYTHM_COUNTDOWN_SEC
let lastIntervalSecond = 0
let lastPhaseCycle = 0
let lastPhaseIndex = 0
let lastPhaseSecond = 0
let lastRestTickSecond = 0
let restWarned = false
let pageShown = false
let visibilityAttached = false

function readInputValue(event: Event): string {
  const detail = (event as unknown as { detail?: { value?: string } }).detail
  if (typeof detail?.value === 'string') return detail.value
  return (event.target as HTMLInputElement | null)?.value ?? ''
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

function syncInputs() {
  intervalInput.value = String(rhythmStore.intervalSec)
  betweenInput.value = String(rhythmStore.betweenSec)
  restInput.value = String(rhythmStore.restSec)
}

function clearTicker() {
  if (tickHandle !== null) {
    clearInterval(tickHandle)
    tickHandle = null
  }
}

function startTicker() {
  clearTicker()
  tickHandle = setInterval(onTick, TICK_MS)
}

function fireCue(kind: RhythmCueKind) {
  playRhythmCue(kind, rhythmStore.soundEnabled)
  // 每秒滴答只给声音提示，不逐秒震动，避免长时间训练产生干扰。
  if (kind !== 'tick') triggerHaptic(settingsStore.haptics, HAPTIC_PATTERNS[kind])
  flashKey.value += 1
}

function handleVisibilityChange() {
  if (!pageShown) return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    if (status.value === 'countdown' || status.value === 'running') pause(true)
  }
}

function attachVisibility() {
  if (visibilityAttached || typeof document === 'undefined') return
  document.addEventListener('visibilitychange', handleVisibilityChange)
  visibilityAttached = true
}

function detachVisibility() {
  if (!visibilityAttached || typeof document === 'undefined') return
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  visibilityAttached = false
}

onShow(() => {
  settingsStore.load()
  rhythmStore.load()
  syncInputs()
  pageShown = true
  attachVisibility()
})

onHide(() => {
  pageShown = false
  detachVisibility()
  if (status.value === 'countdown' || status.value === 'running') pause(true)
})

onUnload(() => {
  pageShown = false
  detachVisibility()
  clearTicker()
  releaseScreenWake()
})

watch(
  () => rhythmStore.intervalSec,
  (value) => {
    if (status.value === 'idle') intervalInput.value = String(value)
  },
)

watch(
  () => rhythmStore.betweenSec,
  (value) => {
    if (status.value === 'idle') betweenInput.value = String(value)
  },
)

watch(
  () => rhythmStore.restSec,
  (value) => {
    if (status.value === 'idle') restInput.value = String(value)
  },
)

const mode = computed(() => rhythmStore.mode)
const settingsSnapshot = computed<RhythmSettings>(() => ({
  mode: rhythmStore.mode,
  intervalPresetId: rhythmStore.intervalPresetId,
  intervalSec: rhythmStore.intervalSec,
  phasePresetId: rhythmStore.phasePresetId,
  phaseSeconds: rhythmStore.phaseSeconds.slice(),
  betweenSec: rhythmStore.betweenSec,
  restPresetId: rhythmStore.restPresetId,
  restSec: rhythmStore.restSec,
  soundEnabled: rhythmStore.soundEnabled,
}))
const planSummary = computed(() => describeRhythmSettings(settingsSnapshot.value))
const phaseTimeline = computed(() => buildRhythmPhaseTimeline(rhythmStore.phaseSeconds))
const actionPhases = computed(() => phaseTimeline.value.filter((phase) => phase.id !== 'prepare'))
const prepareSec = computed(() => phaseTimeline.value[0]?.seconds ?? 3)
const cycleTimeline = computed(() =>
  buildRhythmCycleTimeline(rhythmStore.phaseSeconds, rhythmStore.betweenSec),
)
const firstCycleSec = computed(() =>
  getRhythmCycleTotalSeconds(rhythmStore.phaseSeconds, rhythmStore.betweenSec),
)
const loopCycleSec = computed(() =>
  getRhythmLoopCycleTotalSeconds(rhythmStore.phaseSeconds, rhythmStore.betweenSec),
)
const intervalCycleSec = computed(() =>
  getRhythmIntervalCycleTotalSeconds(rhythmStore.intervalSec, rhythmStore.betweenSec),
)
const restDurationMs = computed(() => rhythmStore.restSec * 1000)

const isIdle = computed(() => status.value === 'idle')
const isCountdownView = computed(
  () => status.value === 'countdown' || (status.value === 'paused' && pausedFrom.value === 'countdown'),
)

const activePhasePosition = computed(() => locateRhythmPhase(cycleTimeline.value, elapsedMs.value))
const intervalPosition = computed(() =>
  locateRhythmInterval(rhythmStore.intervalSec, rhythmStore.betweenSec, elapsedMs.value),
)

const countdownRemainingMs = computed(() =>
  Math.max(0, COUNTDOWN_MS - Math.min(COUNTDOWN_MS, countdownElapsedMs.value)),
)
const restRemainingMs = computed(() =>
  Math.max(0, restDurationMs.value - Math.min(elapsedMs.value, restDurationMs.value)),
)

const statusBadge = computed(() => {
  if (status.value === 'idle') return '待开始'
  if (status.value === 'countdown') return '倒数准备'
  if (status.value === 'paused') return '已暂停'
  if (status.value === 'finished') return '已完成'
  return mode.value === 'rest' ? '休息中' : '进行中'
})

const statusTone = computed(() => {
  if (status.value === 'running' || status.value === 'countdown') return 'active'
  if (status.value === 'paused') return 'paused'
  if (status.value === 'finished') return 'done'
  return 'idle'
})

const centerLabel = computed(() => {
  if (status.value === 'idle') {
    if (mode.value === 'interval' || mode.value === 'phases') return '每箭循环'
    return '休息时长'
  }
  if (isCountdownView.value) return '准备开始'
  if (status.value === 'finished') return '休息结束'
  if (mode.value === 'interval') {
    return intervalPosition.value.kind === 'between' ? '恢复休息' : '动作过程'
  }
  if (mode.value === 'phases') return activePhasePosition.value.name
  return '休息剩余'
})

const isClockValue = computed(() => mode.value === 'rest')

const centerValue = computed(() => {
  if (status.value === 'idle') {
    if (mode.value === 'interval') return String(intervalCycleSec.value)
    if (mode.value === 'phases') return String(loopCycleSec.value)
    return formatRhythmClock(rhythmStore.restSec)
  }
  if (isCountdownView.value) {
    return String(Math.max(1, Math.ceil(countdownRemainingMs.value / 1000)))
  }
  if (mode.value === 'interval') {
    return String(Math.max(1, Math.ceil(intervalPosition.value.remainingMs / 1000)))
  }
  if (mode.value === 'phases') {
    return String(Math.max(1, Math.ceil(activePhasePosition.value.remainingMs / 1000)))
  }
  return formatRhythmClock(Math.ceil(restRemainingMs.value / 1000))
})

const centerUnit = computed(() => {
  if (isClockValue.value) return ''
  if (isCountdownView.value) return '秒'
  if (status.value === 'idle') return '秒'
  return '秒'
})

const ringProgress = computed(() => {
  if (status.value === 'idle') return 1
  if (isCountdownView.value) return clamp01(countdownRemainingMs.value / COUNTDOWN_MS)
  if (mode.value === 'rest') {
    if (status.value === 'finished') return 0
    return clamp01(restRemainingMs.value / restDurationMs.value)
  }
  if (mode.value === 'interval') {
    const stage = intervalPosition.value
    return clamp01(stage.remainingMs / Math.max(1, stage.durationMs))
  }
  const stage = activePhasePosition.value
  return clamp01(stage.remainingMs / Math.max(1, stage.durationMs))
})

const ringStyle = computed(() => {
  const deg = Math.round(ringProgress.value * 360)
  return {
    background: `conic-gradient(var(--gold) ${deg}deg, var(--hero-line) ${deg}deg)`,
  }
})

function actionStageOrdinal(stageId: string): number {
  const index = actionPhases.value.findIndex((phase) => phase.id === stageId)
  return index >= 0 ? index + 1 : 1
}

function remainingSecondsText(ms: number): string {
  return String(Math.max(1, Math.ceil(ms / 1000)))
}

const monitorDetail = computed(() => {
  if (status.value === 'idle') {
    if (mode.value === 'interval') {
      return rhythmStore.betweenSec > 0
        ? `3-2-1 倒数准备 → 动作过程 ${rhythmStore.intervalSec} 秒（逐秒提示）→ 恢复休息 ${rhythmStore.betweenSec} 秒`
        : `3-2-1 倒数准备 → 动作过程 ${rhythmStore.intervalSec} 秒（逐秒提示）`
    }
    if (mode.value === 'phases') {
      return `首轮准备 ${prepareSec.value} 秒 → 射箭动作（举弓→拉满→瞄准→松手→跟随）→ 恢复休息 ${rhythmStore.betweenSec} 秒；之后每箭循环动作与恢复`
    }
    return `倒计时休息，结束前 ${RHYTHM_REST_WARN_SEC} 秒提醒`
  }
  if (isCountdownView.value) return '3-2-1 倒数准备后开始'
  if (status.value === 'finished') return '可以开始下一组了'
  if (status.value === 'paused') {
    return autoPaused.value ? '切到后台已自动暂停，点「继续」接着练' : '已暂停，点「继续」接着练'
  }
  if (mode.value === 'interval') {
    const position = intervalPosition.value
    if (position.kind === 'between') {
      return `第 ${position.cycle + 1} 箭完成 · 恢复休息，${remainingSecondsText(
        position.remainingMs,
      )} 秒后开始下一箭动作`
    }
    return `第 ${position.cycle + 1} 箭 · 动作过程 ${rhythmStore.intervalSec} 秒 · 逐秒提示，还剩 ${remainingSecondsText(
      position.remainingMs,
    )} 秒`
  }
  if (mode.value === 'phases') {
    const position = activePhasePosition.value
    if (position.kind === 'prepare') {
      return `第一轮准备 · ${remainingSecondsText(position.remainingMs)} 秒后开始射箭动作`
    }
    if (position.kind === 'between') {
      return `第 ${position.cycle + 1} 箭完成 · 恢复休息，${remainingSecondsText(
        position.remainingMs,
      )} 秒后开始下一箭动作`
    }
    return `第 ${position.cycle + 1} 箭 · 动作过程 ${actionStageOrdinal(position.id)} / ${
      actionPhases.value.length
    } · ${position.name} · 还剩 ${remainingSecondsText(position.remainingMs)} 秒`
  }
  return `已休息 ${formatRhythmClock(Math.floor(elapsedMs.value / 1000))} · 结束前 ${RHYTHM_REST_WARN_SEC} 秒提醒`
})

const showMonitorInterval = computed(
  () => mode.value === 'interval' && status.value !== 'idle' && !isCountdownView.value,
)
const showMonitorPhases = computed(() => mode.value === 'phases' && status.value !== 'idle')
const highlightStageId = computed(() => {
  if (mode.value !== 'phases') return ''
  if (status.value === 'idle' || isCountdownView.value) return ''
  return activePhasePosition.value.id
})
const phasePrepareSkipped = computed(
  () =>
    mode.value === 'phases' &&
    status.value !== 'idle' &&
    !isCountdownView.value &&
    activePhasePosition.value.cycle > 0,
)

const primaryLabel = computed(() => {
  if (status.value === 'idle') return mode.value === 'rest' ? '开始休息' : '开始倒数'
  if (status.value === 'countdown' || status.value === 'running') return '暂停'
  if (status.value === 'paused') return '继续'
  return '再来一次'
})

const secondaryLabel = computed(() => (status.value === 'finished' ? '返回设置' : '结束'))

const configTitle = computed(() => {
  if (mode.value === 'interval') return '每箭动作'
  if (mode.value === 'phases') return '阶段节奏'
  return '休息时长'
})

const configNote = computed(() => {
  if (mode.value === 'interval') {
    return `动作 ${rhythmStore.intervalSec} 秒 + 恢复 ${rhythmStore.betweenSec} 秒 = 每箭 ${intervalCycleSec.value} 秒`
  }
  if (mode.value === 'phases') {
    return `首轮 ${firstCycleSec.value} 秒（含准备 ${prepareSec.value} 秒）· 之后每箭 ${loopCycleSec.value} 秒`
  }
  return `当前 ${formatRhythmClock(rhythmStore.restSec)}`
})

// ---------------------------------------------------------------------------
// 设置操作（仅待开始时可修改）
// ---------------------------------------------------------------------------

function handleMode(next: RhythmMode) {
  if (status.value !== 'idle' || rhythmStore.mode === next) return
  rhythmStore.setMode(next)
  triggerHaptic(settingsStore.haptics, 6)
}

function pickIntervalPreset(presetId: RhythmIntervalPresetId) {
  if (status.value !== 'idle') return
  rhythmStore.selectIntervalPreset(presetId)
  intervalInput.value = String(rhythmStore.intervalSec)
  triggerHaptic(settingsStore.haptics, 6)
}

function pickPhasePreset(presetId: RhythmPhasePresetId) {
  if (status.value !== 'idle') return
  rhythmStore.selectPhasePreset(presetId)
  triggerHaptic(settingsStore.haptics, 6)
}

function pickRestPreset(presetId: RhythmRestPresetId) {
  if (status.value !== 'idle') return
  rhythmStore.selectRestPreset(presetId)
  restInput.value = String(rhythmStore.restSec)
  triggerHaptic(settingsStore.haptics, 6)
}

function stepInterval(delta: number) {
  if (status.value !== 'idle') return
  rhythmStore.setIntervalSeconds(rhythmStore.intervalSec + delta)
  intervalInput.value = String(rhythmStore.intervalSec)
  triggerHaptic(settingsStore.haptics, 6)
}

function stepRest(deltaSteps: number) {
  if (status.value !== 'idle') return
  rhythmStore.setRestSeconds(rhythmStore.restSec + deltaSteps * 15)
  restInput.value = String(rhythmStore.restSec)
  triggerHaptic(settingsStore.haptics, 6)
}

function onIntervalInput(event: Event) {
  intervalInput.value = readInputValue(event).replace(/\D/g, '').slice(0, 2)
}

function commitIntervalInput() {
  const digits = intervalInput.value.replace(/\D/g, '')
  if (!digits) {
    intervalInput.value = String(rhythmStore.intervalSec)
    return
  }
  rhythmStore.setIntervalSeconds(Number(digits))
  intervalInput.value = String(rhythmStore.intervalSec)
}

function onRestInput(event: Event) {
  restInput.value = readInputValue(event).replace(/\D/g, '').slice(0, 3)
}

function commitRestInput() {
  const digits = restInput.value.replace(/\D/g, '')
  if (!digits) {
    restInput.value = String(rhythmStore.restSec)
    return
  }
  rhythmStore.setRestSeconds(Number(digits))
  restInput.value = String(rhythmStore.restSec)
}

function adjustPhase(index: number, delta: number) {
  if (status.value !== 'idle') return
  rhythmStore.adjustPhaseSecond(index, delta)
  triggerHaptic(settingsStore.haptics, 6)
}

function onBetweenInput(event: Event) {
  betweenInput.value = readInputValue(event).replace(/\D/g, '').slice(0, 2)
}

function commitBetweenInput() {
  const digits = betweenInput.value.replace(/\D/g, '')
  if (!digits) {
    betweenInput.value = String(rhythmStore.betweenSec)
    return
  }
  rhythmStore.setBetweenSeconds(Number(digits))
  betweenInput.value = String(rhythmStore.betweenSec)
}

function adjustBetween(delta: number) {
  if (status.value !== 'idle') return
  rhythmStore.adjustBetweenSeconds(delta)
  betweenInput.value = String(rhythmStore.betweenSec)
  triggerHaptic(settingsStore.haptics, 6)
}

function toggleSound() {
  const next = !rhythmStore.soundEnabled
  rhythmStore.setSoundEnabled(next)
  if (next) {
    unlockRhythmAudio()
    playRhythmCue('phase', true)
  }
  triggerHaptic(settingsStore.haptics, 6)
}

function toggleHaptics() {
  const next = !settingsStore.haptics
  settingsStore.setHaptics(next)
  triggerHaptic(next, 12)
}

// ---------------------------------------------------------------------------
// 计时状态机
// ---------------------------------------------------------------------------

function beginRunningFromCountdown() {
  status.value = 'running'
  pausedFrom.value = 'running'
  elapsedMs.value = 0
  segmentBaseMs = 0
  segmentStartMs = Date.now()
  autoPaused.value = false
  lastIntervalSecond = 0
  lastPhaseCycle = 0
  lastPhaseIndex = 0
  lastPhaseSecond = 0
  restWarned = false
  if (mode.value === 'interval') {
    fireCue('beat')
  } else if (mode.value === 'phases') {
    const first = phaseTimeline.value[0]
    fireCue(getRhythmPhaseCue(first.id))
  }
}

function startRestRunning() {
  status.value = 'running'
  pausedFrom.value = 'running'
  elapsedMs.value = 0
  segmentBaseMs = 0
  segmentStartMs = Date.now()
  autoPaused.value = false
  restWarned = false
  lastRestTickSecond = 0
  startTicker()
  fireCue('rest')
  void acquireScreenWake()
}

function start() {
  unlockRhythmAudio()
  clearTicker()
  autoPaused.value = false
  elapsedMs.value = 0
  countdownElapsedMs.value = 0
  restWarned = false
  if (mode.value === 'rest') {
    startRestRunning()
    return
  }
  status.value = 'countdown'
  pausedFrom.value = 'countdown'
  lastCountdownDigit = RHYTHM_COUNTDOWN_SEC
  countdownBaseMs = 0
  countdownStartMs = Date.now()
  fireCue('countdown')
  startTicker()
  void acquireScreenWake()
}

function pause(auto = false) {
  if (status.value === 'countdown') {
    const elapsed = countdownBaseMs + (Date.now() - countdownStartMs)
    if (elapsed >= COUNTDOWN_MS) {
      countdownElapsedMs.value = COUNTDOWN_MS
      beginRunningFromCountdown()
      pause(auto)
      return
    }
    countdownElapsedMs.value = Math.max(0, elapsed)
    pausedFrom.value = 'countdown'
  } else if (status.value === 'running') {
    elapsedMs.value = segmentBaseMs + (Date.now() - segmentStartMs)
    pausedFrom.value = 'running'
  } else {
    return
  }
  status.value = 'paused'
  autoPaused.value = auto
  clearTicker()
  releaseScreenWake()
}

function resume() {
  if (status.value !== 'paused') return
  unlockRhythmAudio()
  autoPaused.value = false
  if (pausedFrom.value === 'countdown') {
    status.value = 'countdown'
    countdownBaseMs = countdownElapsedMs.value
    countdownStartMs = Date.now()
  } else {
    status.value = 'running'
    segmentBaseMs = elapsedMs.value
    segmentStartMs = Date.now()
  }
  startTicker()
  void acquireScreenWake()
}

function finishRest() {
  status.value = 'finished'
  autoPaused.value = false
  clearTicker()
  releaseScreenWake()
  fireCue('finish')
}

function stop() {
  clearTicker()
  status.value = 'idle'
  pausedFrom.value = 'running'
  autoPaused.value = false
  elapsedMs.value = 0
  countdownElapsedMs.value = 0
  restWarned = false
  lastIntervalSecond = 0
  lastPhaseCycle = 0
  lastPhaseIndex = 0
  lastPhaseSecond = 0
  lastRestTickSecond = 0
  lastCountdownDigit = RHYTHM_COUNTDOWN_SEC
  releaseScreenWake()
  syncInputs()
}

function onTick() {
  if (status.value === 'countdown') {
    const elapsed = countdownBaseMs + (Date.now() - countdownStartMs)
    countdownElapsedMs.value = Math.min(COUNTDOWN_MS, elapsed)
    const digit = Math.max(1, Math.ceil((COUNTDOWN_MS - countdownElapsedMs.value) / 1000))
    if (digit < lastCountdownDigit && digit >= 1) {
      lastCountdownDigit = digit
      fireCue('countdown')
    }
    if (elapsed >= COUNTDOWN_MS) beginRunningFromCountdown()
    return
  }
  if (status.value !== 'running') return
  const elapsed = segmentBaseMs + (Date.now() - segmentStartMs)
  elapsedMs.value = elapsed

  if (mode.value === 'interval') {
    const second = Math.floor(elapsed / 1000)
    const actionMs = rhythmStore.intervalSec * 1000
    const cycleMs = intervalCycleSec.value * 1000
    if (cycleMs <= 0) return
    // 逐秒提示：动作过程内每秒一条短滴答，恢复休息内每秒一条柔和滴答；
    // 每一箭动作开始用节拍提示音，进入恢复休息用放松提示音。
    while (lastIntervalSecond < second) {
      lastIntervalSecond += 1
      const dueMs = lastIntervalSecond * 1000
      const positionMs = dueMs % cycleMs
      if (positionMs === 0) {
        fireCue('beat')
      } else if (positionMs === actionMs && rhythmStore.betweenSec > 0) {
        fireCue('rest')
      } else {
        fireCue('tick')
      }
    }
    return
  }

  if (mode.value === 'phases') {
    const position = activePhasePosition.value
    if (position.cycle !== lastPhaseCycle || position.index !== lastPhaseIndex) {
      const cycleChanged = position.cycle !== lastPhaseCycle
      const enteringAction = position.kind === 'action'
      const firstActionId = actionPhases.value[0]?.id ?? 'draw'
      lastPhaseCycle = position.cycle
      lastPhaseIndex = position.index
      lastPhaseSecond = Math.floor(elapsed / 1000)
      if (cycleChanged && enteringAction && position.id === firstActionId) {
        fireCue('beat')
      } else {
        fireCue(getRhythmPhaseCue(position.id))
      }
      return
    }
    const second = Math.floor(elapsed / 1000)
    while (lastPhaseSecond < second) {
      lastPhaseSecond += 1
      fireCue('tick')
    }
    return
  }

  if (mode.value === 'rest') {
    const duration = restDurationMs.value
    const remaining = duration - elapsed
    const remainingSec = Math.max(0, Math.ceil(remaining / 1000))
    if (!restWarned && remaining <= RHYTHM_REST_WARN_SEC * 1000 && remaining > 0) {
      restWarned = true
      lastRestTickSecond = remainingSec
      fireCue('warn')
    } else if (restWarned && remaining > 0 && remainingSec < lastRestTickSecond) {
      lastRestTickSecond = remainingSec
      if (remainingSec >= 1) fireCue('tick')
    }
    if (remaining <= 0) {
      elapsedMs.value = duration
      finishRest()
    }
  }
}

function handlePrimary() {
  if (status.value === 'idle' || status.value === 'finished') {
    start()
  } else if (status.value === 'paused') {
    resume()
  } else {
    pause(false)
  }
}

function handleSecondary() {
  stop()
}

function handleBack() {
  if (status.value !== 'idle') stop()
  releaseScreenWake()
  navigateBack('/pages/index/index')
}
</script>

<template>
  <view class="page rhythm-page" :class="themeClass">
    <AppTopBar title="节奏训练" @back="handleBack">
      <template #right>
        <view class="rhythm-top-note">
          <text class="rhythm-top-dot"></text>
          <text>离线可用</text>
        </view>
      </template>
    </AppTopBar>

    <view class="page-shell rhythm-shell">
      <template v-if="isIdle">
        <text class="rhythm-intro">跟随节拍与提示音稳定每一次起弓与撒放；只辅助节奏，不计环数。</text>

        <view class="rhythm-modes rise-in" role="tablist">
          <view
            v-for="option in RHYTHM_MODE_OPTIONS"
            :key="option.id"
            class="rhythm-mode-tab"
            :class="{ 'is-active': rhythmStore.mode === option.id }"
            role="button"
            :aria-label="option.label"
            @tap="handleMode(option.id)"
          >
            <text>{{ option.label }}</text>
          </view>
        </view>

        <view class="rhythm-config card rise-in rise-in-1">
          <view class="rhythm-config-head">
            <text class="rhythm-config-title">{{ configTitle }}</text>
            <text class="rhythm-config-note">{{ configNote }}</text>
          </view>

          <template v-if="rhythmStore.mode === 'interval'">
            <view class="rhythm-preset-grid">
              <view
                v-for="preset in RHYTHM_INTERVAL_PRESETS"
                :key="preset.id"
                class="rhythm-preset-chip"
                :class="{ 'is-active': rhythmStore.intervalPresetId === preset.id }"
                role="button"
                :aria-label="`${preset.label} ${preset.seconds} 秒`"
                @tap="pickIntervalPreset(preset.id)"
              >
                <text class="rhythm-preset-main num">{{ preset.seconds }} 秒</text>
                <text class="rhythm-preset-sub">{{ preset.label }}</text>
              </view>
              <view
                class="rhythm-preset-chip"
                :class="{ 'is-active': rhythmStore.intervalPresetId === 'custom' }"
                role="button"
                aria-label="自定义间隔秒数"
                @tap="pickIntervalPreset('custom')"
              >
                <text class="rhythm-preset-main">自定义</text>
                <text class="rhythm-preset-sub">自定秒数</text>
              </view>
            </view>

            <view v-if="rhythmStore.intervalPresetId === 'custom'" class="rhythm-custom-row">
              <text class="rhythm-custom-label">自定义间隔</text>
              <view class="rhythm-stepper">
                <view
                  class="rhythm-step-btn"
                  role="button"
                  aria-label="减少间隔秒数"
                  @tap="stepInterval(-1)"
                >
                  <text>−</text>
                </view>
                <view class="rhythm-step-value">
                  <input
                    class="rhythm-step-input num"
                    type="number"
                    :value="intervalInput"
                    :maxlength="2"
                    @input="onIntervalInput"
                    @blur="commitIntervalInput"
                    @confirm="commitIntervalInput"
                  />
                  <text class="rhythm-step-unit">秒</text>
                </view>
                <view
                  class="rhythm-step-btn"
                  role="button"
                  aria-label="增加间隔秒数"
                  @tap="stepInterval(1)"
                >
                  <text>+</text>
                </view>
              </view>
            </view>
          </template>

          <template v-else-if="rhythmStore.mode === 'phases'">
            <view class="rhythm-preset-grid">
              <view
                v-for="preset in RHYTHM_PHASE_PRESETS"
                :key="preset.id"
                class="rhythm-preset-chip"
                :class="{ 'is-active': rhythmStore.phasePresetId === preset.id }"
                role="button"
                :aria-label="`${preset.label} 每箭 ${getRhythmLoopCycleTotalSeconds(preset.seconds, rhythmStore.betweenSec)} 秒`"
                @tap="pickPhasePreset(preset.id)"
              >
                <text class="rhythm-preset-main num">
                  {{ getRhythmLoopCycleTotalSeconds(preset.seconds, rhythmStore.betweenSec) }} 秒
                </text>
                <text class="rhythm-preset-sub">{{ preset.label }}</text>
              </view>
              <view
                class="rhythm-preset-chip"
                :class="{ 'is-active': rhythmStore.phasePresetId === 'custom' }"
                role="button"
                aria-label="自定义阶段秒数"
                @tap="pickPhasePreset('custom')"
              >
                <text class="rhythm-preset-main">自定义</text>
                <text class="rhythm-preset-sub">逐段调整</text>
              </view>
            </view>

            <view v-if="rhythmStore.phasePresetId === 'custom'" class="rhythm-phase-editor">
              <view
                v-for="phase in phaseTimeline"
                :key="phase.id"
                class="rhythm-phase-edit-row"
                :data-phase="phase.id"
              >
                <view class="rhythm-phase-edit-label">
                  <text class="rhythm-phase-edit-name">{{ phase.name }}</text>
                  <text v-if="phase.id === 'prepare'" class="rhythm-phase-edit-tag">首轮</text>
                </view>
                <view class="rhythm-phase-edit-ctrl">
                  <view
                    class="rhythm-mini-btn"
                    role="button"
                    :aria-label="`减少${phase.name}阶段时间`"
                    @tap="adjustPhase(phase.index, -1)"
                  >
                    <text>−</text>
                  </view>
                  <text class="rhythm-phase-edit-sec num">{{ phase.seconds }} 秒</text>
                  <view
                    class="rhythm-mini-btn"
                    role="button"
                    :aria-label="`增加${phase.name}阶段时间`"
                    @tap="adjustPhase(phase.index, 1)"
                  >
                    <text>+</text>
                  </view>
                </view>
              </view>
            </view>

            <view v-else class="rhythm-phase-preview">
              <view v-for="phase in phaseTimeline" :key="phase.id" class="rhythm-phase-pill">
                <text class="rhythm-phase-pill-name">
                  {{ phase.name }}{{ phase.id === 'prepare' ? '·首轮' : '' }}
                </text>
                <text class="rhythm-phase-pill-sec num">{{ phase.seconds }}s</text>
              </view>
            </view>
          </template>

          <template v-else>
            <view class="rhythm-preset-grid">
              <view
                v-for="preset in RHYTHM_REST_PRESETS"
                :key="preset.id"
                class="rhythm-preset-chip"
                :class="{ 'is-active': rhythmStore.restPresetId === preset.id }"
                role="button"
                :aria-label="preset.label"
                @tap="pickRestPreset(preset.id)"
              >
                <text class="rhythm-preset-main num">{{ preset.label }}</text>
                <text class="rhythm-preset-sub">{{ preset.id === 'one' ? '短休息' : preset.id === 'two' ? '常用' : '较长' }}</text>
              </view>
              <view
                class="rhythm-preset-chip"
                :class="{ 'is-active': rhythmStore.restPresetId === 'custom' }"
                role="button"
                aria-label="自定义休息秒数"
                @tap="pickRestPreset('custom')"
              >
                <text class="rhythm-preset-main">自定义</text>
                <text class="rhythm-preset-sub">自定秒数</text>
              </view>
            </view>

            <view v-if="rhythmStore.restPresetId === 'custom'" class="rhythm-custom-row">
              <text class="rhythm-custom-label">自定义休息</text>
              <view class="rhythm-stepper">
                <view
                  class="rhythm-step-btn"
                  role="button"
                  aria-label="减少休息秒数"
                  @tap="stepRest(-1)"
                >
                  <text>−</text>
                </view>
                <view class="rhythm-step-value">
                  <input
                    class="rhythm-step-input num"
                    type="number"
                    :value="restInput"
                    :maxlength="3"
                    @input="onRestInput"
                    @blur="commitRestInput"
                    @confirm="commitRestInput"
                  />
                  <text class="rhythm-step-unit">秒</text>
                </view>
                <view
                  class="rhythm-step-btn"
                  role="button"
                  aria-label="增加休息秒数"
                  @tap="stepRest(1)"
                >
                  <text>+</text>
                </view>
              </view>
            </view>
          </template>

          <view v-if="rhythmStore.mode !== 'rest'" class="rhythm-between-row">
            <view class="rhythm-between-copy">
              <text class="rhythm-between-title">恢复休息</text>
              <text class="rhythm-between-note">每箭动作结束后放松调整，再进行下一箭</text>
            </view>
            <view class="rhythm-stepper">
              <view
                class="rhythm-step-btn"
                role="button"
                aria-label="减少恢复休息秒数"
                @tap="adjustBetween(-1)"
              >
                <text>−</text>
              </view>
              <view class="rhythm-step-value rhythm-between-value">
                <input
                  class="rhythm-step-input rhythm-between-input num"
                  type="number"
                  :value="betweenInput"
                  :maxlength="2"
                  @input="onBetweenInput"
                  @blur="commitBetweenInput"
                  @confirm="commitBetweenInput"
                />
                <text class="rhythm-step-unit">秒</text>
              </view>
              <view
                class="rhythm-step-btn"
                role="button"
                aria-label="增加恢复休息秒数"
                @tap="adjustBetween(1)"
              >
                <text>+</text>
              </view>
            </view>
          </view>
        </view>
      </template>

      <view
        class="rhythm-monitor rise-in"
        :class="[{ 'is-idle': isIdle }, { 'is-finished': status === 'finished' }]"
      >
        <view class="rhythm-monitor-head">
          <text class="rhythm-plan-summary">{{ planSummary }}</text>
          <text class="rhythm-status-pill" :class="'rhythm-status-pill--' + statusTone">
            {{ statusBadge }}
          </text>
        </view>

        <view class="rhythm-ring-wrap">
          <view class="rhythm-ring" :style="ringStyle">
            <view class="rhythm-ring-inner">
              <text class="rhythm-ring-label">{{ centerLabel }}</text>
              <view class="rhythm-ring-value-row">
                <text
                  :key="flashKey"
                  class="rhythm-ring-value num"
                  :class="{ 'is-clock': isClockValue, 'is-flash': flashKey > 0 }"
                >
                  {{ centerValue }}
                </text>
                <text v-if="centerUnit" class="rhythm-ring-unit">{{ centerUnit }}</text>
              </view>
            </view>
            <view :key="'pulse-' + flashKey" class="rhythm-pulse"></view>
          </view>
        </view>

        <text class="rhythm-monitor-detail">{{ monitorDetail }}</text>

        <view v-if="showMonitorInterval" class="rhythm-phase-strip rhythm-interval-strip">
          <view
            class="rhythm-stage-chip"
            :class="{ 'is-active': intervalPosition.kind === 'action' }"
          >
            <text class="rhythm-stage-name">动作过程</text>
            <text class="rhythm-stage-sec num">{{ rhythmStore.intervalSec }}s</text>
          </view>
          <view
            v-if="rhythmStore.betweenSec > 0"
            class="rhythm-stage-chip is-between"
            :class="{ 'is-active': intervalPosition.kind === 'between' }"
          >
            <text class="rhythm-stage-name">恢复休息</text>
            <text class="rhythm-stage-sec num">{{ rhythmStore.betweenSec }}s</text>
          </view>
        </view>

        <view v-if="showMonitorPhases" class="rhythm-phase-strip">
          <view
            v-for="stage in cycleTimeline"
            :key="stage.id"
            class="rhythm-stage-chip"
            :class="{
              'is-active': stage.id === highlightStageId,
              'is-between': stage.kind === 'between',
              'is-skipped': Boolean(stage.firstOnly) && phasePrepareSkipped,
            }"
          >
            <text class="rhythm-stage-name">{{ stage.name }}</text>
            <text class="rhythm-stage-sec num">
              {{ stage.kind === 'prepare' ? '首轮' : stage.seconds + 's' }}
            </text>
          </view>
        </view>

        <view class="rhythm-controls">
          <button class="btn btn-gold rhythm-primary-btn" @tap="handlePrimary">
            <text>{{ primaryLabel }}</text>
          </button>
          <button
            v-if="!isIdle"
            class="btn btn-ghost rhythm-secondary-btn"
            @tap="handleSecondary"
          >
            <text>{{ secondaryLabel }}</text>
          </button>
        </view>
      </view>

      <view class="rhythm-toggles rise-in rise-in-2">
        <view
          class="rhythm-toggle"
          :class="{ 'is-on': rhythmStore.soundEnabled }"
          role="button"
          :aria-label="rhythmStore.soundEnabled ? '关闭提示音' : '开启提示音'"
          @tap="toggleSound"
        >
          <text class="rhythm-toggle-name">提示音</text>
          <text class="rhythm-toggle-state">{{ rhythmStore.soundEnabled ? '开' : '关' }}</text>
        </view>
        <view
          class="rhythm-toggle"
          :class="{ 'is-on': settingsStore.haptics }"
          role="button"
          :aria-label="settingsStore.haptics ? '关闭震动' : '开启震动'"
          @tap="toggleHaptics"
        >
          <text class="rhythm-toggle-name">震动</text>
          <text class="rhythm-toggle-state">{{ settingsStore.haptics ? '开' : '关' }}</text>
        </view>
      </view>

      <text class="rhythm-foot">
        只辅助节奏，不计环数、不影响训练记录与统计 · 训练中保持屏幕常亮，戴耳机时画面与震动同步提示更准确
      </text>
    </view>
  </view>
</template>

<style scoped>
.rhythm-shell {
  padding-top: 10px;
  padding-bottom: calc(36px + env(safe-area-inset-bottom));
}

.rhythm-top-note {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--muted);
  font-size: 11px;
  white-space: nowrap;
}

.rhythm-top-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--success);
}

.rhythm-intro {
  display: block;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
}

.rhythm-modes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  margin-top: 8px;
  padding: 4px;
  border-radius: 15px;
  background-color: var(--surface-3);
}

.rhythm-mode-tab {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 36px;
  border-radius: 11px;
  color: var(--muted);
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.16s ease, color 0.16s ease, transform 0.1s ease;
}

.rhythm-mode-tab:active {
  transform: scale(0.97);
}

.rhythm-mode-tab.is-active {
  background-color: var(--brand);
  color: var(--on-brand);
  box-shadow: var(--shadow-soft);
}

.rhythm-config {
  margin-top: 10px;
  padding: 11px 12px 12px;
  border-radius: 19px;
}

.rhythm-config-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.rhythm-config-title {
  color: var(--ink);
  font-size: 12px;
  font-weight: 700;
}

.rhythm-config-note {
  overflow: hidden;
  color: var(--muted);
  font-size: 10px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.rhythm-preset-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  margin-top: 8px;
}

.rhythm-preset-chip {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  min-height: 44px;
  padding: 4px 2px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background-color: var(--surface);
  color: var(--ink-2);
  box-sizing: border-box;
  cursor: pointer;
  user-select: none;
  transition: transform 0.1s ease, background-color 0.16s ease, border-color 0.16s ease;
}

.rhythm-preset-chip:active {
  transform: scale(0.96);
}

.rhythm-preset-chip.is-active {
  border-color: transparent;
  background-color: var(--brand);
  color: var(--on-brand);
  box-shadow: 0 6px 14px rgba(23, 63, 53, 0.18);
}

.rhythm-preset-main {
  max-width: 100%;
  overflow: hidden;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.15;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.rhythm-preset-sub {
  max-width: 100%;
  overflow: hidden;
  font-size: 9px;
  line-height: 1.15;
  opacity: 0.78;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.rhythm-custom-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 9px;
  padding-top: 9px;
  border-top: 1px dashed var(--line);
}

.rhythm-custom-label {
  color: var(--muted);
  font-size: 11px;
}

.rhythm-stepper {
  display: flex;
  align-items: center;
  gap: 4px;
}

.rhythm-step-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background-color: var(--surface-2);
  color: var(--ink);
  font-size: 17px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  user-select: none;
}

.rhythm-step-btn:active {
  transform: scale(0.93);
}

.rhythm-step-value {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 30px;
  padding: 0 6px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background-color: var(--input-bg);
  box-sizing: border-box;
}

.rhythm-step-input {
  width: 38px;
  height: 28px;
  padding: 0;
  border: none;
  outline: none;
  background-color: transparent;
  color: var(--ink);
  font-family: var(--font-num);
  font-size: 15px;
  font-weight: 700;
  line-height: 28px;
  text-align: center;
}

.rhythm-step-unit {
  color: var(--muted);
  font-size: 10px;
}

.rhythm-phase-preview {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  margin-top: 9px;
}

.rhythm-phase-pill {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
  padding: 6px 8px;
  border-radius: 10px;
  background-color: var(--surface-2);
  box-sizing: border-box;
}

.rhythm-phase-pill-name {
  min-width: 0;
  overflow: hidden;
  color: var(--ink-2);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.rhythm-phase-pill-sec {
  flex: 0 0 auto;
  color: var(--muted);
  font-size: 10px;
  line-height: 1.2;
}

.rhythm-phase-editor {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin-top: 9px;
}

.rhythm-phase-edit-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
  padding: 5px 6px;
  border-radius: 11px;
  background-color: var(--surface-2);
  box-sizing: border-box;
}

.rhythm-phase-edit-label {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.rhythm-phase-edit-tag {
  flex: 0 0 auto;
  padding: 1px 3px;
  border-radius: 4px;
  background-color: rgba(23, 63, 53, 0.1);
  color: var(--muted);
  font-size: 8px;
  line-height: 1.2;
}

.rhythm-phase-edit-name {
  flex: 0 0 auto;
  color: var(--ink-2);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
}

.rhythm-phase-edit-ctrl {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.rhythm-mini-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background-color: var(--surface);
  color: var(--ink);
  font-size: 15px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  user-select: none;
}

.rhythm-mini-btn:active {
  transform: scale(0.92);
}

.rhythm-phase-edit-sec {
  flex: 0 0 auto;
  min-width: 32px;
  color: var(--ink);
  font-size: 10px;
  font-weight: 700;
  line-height: 1.2;
  text-align: center;
  white-space: nowrap;
}

.rhythm-between-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 9px;
  padding-top: 9px;
  border-top: 1px dashed var(--line);
}

.rhythm-between-copy {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.rhythm-between-title {
  color: var(--ink);
  font-size: 11px;
  font-weight: 700;
  line-height: 1.3;
}

.rhythm-between-note {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.35;
}

.rhythm-between-value {
  justify-content: center;
  gap: 2px;
  min-width: 54px;
  padding: 0 4px;
  box-sizing: border-box;
}

.rhythm-between-value .rhythm-between-input {
  width: 28px;
}

.rhythm-between-num {
  color: var(--ink);
  font-family: var(--font-num);
  font-size: 15px;
  font-weight: 700;
  line-height: 1;
}

.rhythm-monitor {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-top: 10px;
  padding: 13px 14px 14px;
  border-radius: 26px;
  background: var(--hero-bg);
  color: var(--hero-ink);
  box-shadow: 0 18px 40px rgba(9, 28, 22, 0.22);
  box-sizing: border-box;
}

.rhythm-monitor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-width: 0;
}

.rhythm-plan-summary {
  min-width: 0;
  overflow: hidden;
  color: var(--hero-muted);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  line-height: 1.35;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.rhythm-status-pill {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 9px;
  border-radius: 999px;
  background-color: var(--hero-chip);
  color: var(--hero-ink);
  font-size: 10px;
  font-weight: 650;
  line-height: 1;
  white-space: nowrap;
}

.rhythm-status-pill--active {
  background-color: rgba(233, 181, 77, 0.22);
  color: var(--gold);
}

.rhythm-status-pill--paused {
  background-color: rgba(248, 243, 230, 0.16);
  color: var(--hero-ink);
}

.rhythm-status-pill--done {
  background-color: rgba(99, 194, 155, 0.22);
  color: #9fe0c0;
}

.rhythm-ring-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 10px;
}

.rhythm-ring {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 176px;
  height: 176px;
  border-radius: 50%;
  box-sizing: border-box;
  transition: width 0.2s ease, height 0.2s ease;
}

.rhythm-monitor.is-idle .rhythm-ring {
  width: 132px;
  height: 132px;
}

.rhythm-ring-inner {
  position: absolute;
  inset: 9px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  border-radius: 50%;
  background: radial-gradient(circle at 35% 28%, #1b463a 0%, #12352c 62%, #0d2a23 100%);
  box-shadow: inset 0 0 0 1px rgba(248, 243, 230, 0.08);
  box-sizing: border-box;
}

.rhythm-monitor.is-idle .rhythm-ring-inner {
  inset: 8px;
}

.rhythm-ring-label {
  color: var(--hero-muted);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.06em;
  line-height: 1.3;
  white-space: nowrap;
}

.rhythm-ring-value-row {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 4px;
  max-width: 100%;
}

.rhythm-ring-value {
  color: var(--gold);
  font-size: clamp(40px, 13vw, 54px);
  font-weight: 800;
  line-height: 1.02;
  letter-spacing: 0.01em;
  white-space: nowrap;
}

.rhythm-monitor.is-idle .rhythm-ring-value {
  font-size: 40px;
}

.rhythm-ring-value.is-clock {
  font-size: clamp(28px, 8.5vw, 38px);
  letter-spacing: 0;
}

.rhythm-monitor.is-idle .rhythm-ring-value.is-clock {
  font-size: 28px;
}

.rhythm-ring-value.is-flash {
  animation: rhythmValuePop 0.24s ease both;
}

.rhythm-ring-unit {
  color: var(--hero-muted);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.2;
}

.rhythm-pulse {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 100%;
  height: 100%;
  border: 2px solid var(--gold);
  border-radius: 50%;
  box-sizing: border-box;
  pointer-events: none;
  animation: rhythmPulse 0.42s ease-out both;
}

.rhythm-monitor-detail {
  margin-top: 8px;
  color: var(--hero-muted);
  font-size: 11px;
  line-height: 1.45;
  text-align: center;
}

.rhythm-phase-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  width: 100%;
  margin-top: 10px;
}

.rhythm-stage-chip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: 10px;
  background-color: rgba(248, 243, 230, 0.07);
  box-sizing: border-box;
}

.rhythm-stage-chip.is-active {
  border-color: rgba(233, 181, 77, 0.48);
  background-color: rgba(233, 181, 77, 0.2);
}

.rhythm-stage-chip.is-between {
  grid-column: 1 / -1;
  justify-content: center;
  gap: 8px;
  border-style: dashed;
  border-color: rgba(248, 243, 230, 0.18);
}

.rhythm-stage-chip.is-between.is-active {
  border-style: solid;
  border-color: rgba(233, 181, 77, 0.48);
}

.rhythm-stage-chip.is-skipped {
  opacity: 0.42;
}

.rhythm-interval-strip {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.rhythm-interval-strip .rhythm-stage-chip.is-between {
  grid-column: auto;
}

.rhythm-stage-name {
  min-width: 0;
  overflow: hidden;
  color: var(--hero-muted);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.rhythm-stage-chip.is-active .rhythm-stage-name {
  color: var(--hero-ink);
}

.rhythm-stage-sec {
  flex: 0 0 auto;
  color: var(--hero-muted);
  font-size: 10px;
  line-height: 1.2;
}

.rhythm-stage-chip.is-active .rhythm-stage-sec {
  color: var(--gold);
}

.rhythm-controls {
  display: flex;
  gap: 8px;
  width: 100%;
  margin-top: 11px;
}

.rhythm-primary-btn {
  flex: 1;
  height: 50px;
  border-radius: 15px;
  font-size: 15px;
}

.rhythm-secondary-btn {
  flex: 0 0 92px;
  height: 50px;
  border-radius: 15px;
  border-color: rgba(248, 243, 230, 0.22);
  background-color: rgba(248, 243, 230, 0.1);
  color: var(--hero-ink);
  box-shadow: none;
  font-size: 14px;
}

.rhythm-toggles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 10px;
}

.rhythm-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 40px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 13px;
  background-color: var(--surface);
  color: var(--muted);
  box-sizing: border-box;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.16s ease, transform 0.1s ease;
}

.rhythm-toggle:active {
  transform: scale(0.98);
}

.rhythm-toggle-name {
  font-size: 12px;
  font-weight: 600;
  line-height: 1.2;
}

.rhythm-toggle-state {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  background-color: var(--surface-3);
  color: var(--muted);
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
}

.rhythm-toggle.is-on {
  border-color: transparent;
  background-color: var(--brand-soft);
  color: var(--brand);
}

.rhythm-toggle.is-on .rhythm-toggle-state {
  background-color: var(--brand);
  color: var(--on-brand);
}

.rhythm-foot {
  display: block;
  margin-top: 14px;
  color: var(--faint);
  font-size: 10px;
  line-height: 1.6;
  text-align: center;
}

.theme-contrast .rhythm-monitor,
.theme-contrast .rhythm-config,
.theme-contrast .rhythm-toggle,
.theme-contrast .rhythm-mode-tab.is-active,
.theme-contrast .rhythm-preset-chip.is-active {
  border: 2px solid #000000;
  box-shadow: none;
}

.theme-contrast .rhythm-secondary-btn {
  border: 2px solid #ffffff;
}

@keyframes rhythmPulse {
  from {
    opacity: 0.8;
    transform: translate(-50%, -50%) scale(0.92);
  }
  to {
    opacity: 0;
    transform: translate(-50%, -50%) scale(1.1);
  }
}

@keyframes rhythmValuePop {
  0% {
    transform: scale(0.9);
    opacity: 0.7;
  }
  70% {
    transform: scale(1.06);
  }
  100% {
    transform: scale(1);
    opacity: 1;
  }
}

@media (max-width: 359px) {
  .rhythm-ring {
    width: 158px;
    height: 158px;
  }

  .rhythm-monitor.is-idle .rhythm-ring {
    width: 124px;
    height: 124px;
  }

  .rhythm-ring-value {
    font-size: 38px;
  }

  .rhythm-ring-value.is-clock {
    font-size: 27px;
  }

  .rhythm-stage-chip,
  .rhythm-phase-pill {
    padding: 5px 5px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .rhythm-pulse,
  .rhythm-ring-value.is-flash {
    animation: none;
  }

  .rhythm-pulse {
    display: none;
  }
}
</style>
