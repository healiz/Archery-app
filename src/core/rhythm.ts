/**
 * 节奏训练（独立辅助工具）的纯逻辑。
 * - 固定节拍：每隔 N 秒提示一次，适合练每箭节奏一致；
 * - 分阶段：把一箭拆成 准备 → 举弓 → 拉满 → 瞄准 → 松手 → 跟随，
 *   随后插入「箭间缓和」（放松调整、准备下一箭）再循环；
 * - 组间休息：倒计时休息，结束时提示。
 * 只辅助节奏，不记录环数，也不影响训练/统计/计数器口径。
 */

export type RhythmMode = 'interval' | 'phases' | 'rest'

export type RhythmIntervalPresetId = 'quick' | 'standard' | 'slow' | 'custom'
export type RhythmPhasePresetId = 'fast' | 'standard' | 'steady' | 'custom'
export type RhythmRestPresetId = 'one' | 'two' | 'three' | 'custom'

export type RhythmPhaseId = 'prepare' | 'draw' | 'full' | 'aim' | 'release' | 'follow'
/** 六个射箭阶段之外，一轮结束后插入的箭间缓和阶段。 */
export type RhythmBetweenId = 'between'
export type RhythmStageId = RhythmPhaseId | RhythmBetweenId
export type RhythmStageKind = 'phase' | 'between'

export type RhythmCueKind = 'countdown' | 'beat' | 'phase' | 'release' | 'rest' | 'warn' | 'finish'

export interface RhythmIntervalPreset {
  id: Exclude<RhythmIntervalPresetId, 'custom'>
  label: string
  seconds: number
}

export interface RhythmPhasePreset {
  id: Exclude<RhythmPhasePresetId, 'custom'>
  label: string
  seconds: number[]
}

export interface RhythmRestPreset {
  id: Exclude<RhythmRestPresetId, 'custom'>
  label: string
  seconds: number
}

export interface RhythmPhaseDefinition {
  id: RhythmPhaseId
  name: string
}

export interface RhythmPhaseTimelineItem extends RhythmPhaseDefinition {
  index: number
  seconds: number
  startMs: number
  endMs: number
}

export interface RhythmCycleTimelineItem {
  id: RhythmStageId
  name: string
  kind: RhythmStageKind
  index: number
  seconds: number
  startMs: number
  endMs: number
}

export interface RhythmPhasePosition {
  index: number
  id: RhythmStageId
  name: string
  kind: RhythmStageKind
  cycle: number
  elapsedMs: number
  durationMs: number
  remainingMs: number
  cycleRemainingMs: number
}

export interface RhythmSettings {
  mode: RhythmMode
  intervalPresetId: RhythmIntervalPresetId
  intervalSec: number
  phasePresetId: RhythmPhasePresetId
  /** 六个阶段各自的秒数，顺序与 RHYTHM_PHASE_DEFS 一致。 */
  phaseSeconds: number[]
  /** 每箭完成后、下一箭准备前的箭间缓和秒数（0 表示直接衔接）。 */
  betweenSec: number
  restPresetId: RhythmRestPresetId
  restSec: number
  soundEnabled: boolean
}

export const RHYTHM_MODE_OPTIONS: { id: RhythmMode; label: string }[] = [
  { id: 'interval', label: '固定节拍' },
  { id: 'phases', label: '分阶段' },
  { id: 'rest', label: '组间休息' },
]

export const RHYTHM_INTERVAL_PRESETS: RhythmIntervalPreset[] = [
  { id: 'quick', label: '快', seconds: 8 },
  { id: 'standard', label: '标准', seconds: 12 },
  { id: 'slow', label: '慢练', seconds: 20 },
]

export const RHYTHM_PHASE_PRESETS: RhythmPhasePreset[] = [
  { id: 'fast', label: '快节奏', seconds: [2, 1, 2, 2, 1, 1] },
  { id: 'standard', label: '标准', seconds: [3, 2, 3, 3, 1, 2] },
  { id: 'steady', label: '稳节奏', seconds: [4, 2, 4, 4, 1, 3] },
]

export const RHYTHM_REST_PRESETS: RhythmRestPreset[] = [
  { id: 'one', label: '1 分钟', seconds: 60 },
  { id: 'two', label: '2 分钟', seconds: 120 },
  { id: 'three', label: '3 分钟', seconds: 180 },
]

export const RHYTHM_PHASE_DEFS: RhythmPhaseDefinition[] = [
  { id: 'prepare', name: '准备' },
  { id: 'draw', name: '举弓' },
  { id: 'full', name: '拉满' },
  { id: 'aim', name: '瞄准' },
  { id: 'release', name: '松手' },
  { id: 'follow', name: '跟随' },
]

export const RHYTHM_BETWEEN_DEF: { id: RhythmBetweenId; name: string } = {
  id: 'between',
  name: '箭间缓和',
}

export const RHYTHM_INTERVAL_MIN = 3
export const RHYTHM_INTERVAL_MAX = 60
export const RHYTHM_PHASE_SECOND_MIN = 1
export const RHYTHM_PHASE_SECOND_MAX = 15
export const RHYTHM_BETWEEN_DEFAULT_SEC = 6
export const RHYTHM_BETWEEN_MIN = 0
export const RHYTHM_BETWEEN_MAX = 30
export const RHYTHM_REST_MIN = 15
export const RHYTHM_REST_MAX = 600
/** 固定节拍与分阶段开始前的 3-2-1 倒数时长。 */
export const RHYTHM_COUNTDOWN_SEC = 3
/** 组间休息剩余 10 秒时的提醒阈值。 */
export const RHYTHM_REST_WARN_SEC = 10

const MODES: RhythmMode[] = ['interval', 'phases', 'rest']

function isMode(value: unknown): value is RhythmMode {
  return typeof value === 'string' && (MODES as string[]).includes(value)
}

function normalizeInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const next = Math.round(value)
  if (next < min) return min
  if (next > max) return max
  return next
}

export function normalizeRhythmIntervalSeconds(value: unknown, fallback = 12): number {
  return normalizeInt(value, RHYTHM_INTERVAL_MIN, RHYTHM_INTERVAL_MAX, fallback)
}

export function normalizeRhythmRestSeconds(value: unknown, fallback = 120): number {
  return normalizeInt(value, RHYTHM_REST_MIN, RHYTHM_REST_MAX, fallback)
}

export function normalizeRhythmPhaseSecond(value: unknown, fallback = 3): number {
  return normalizeInt(value, RHYTHM_PHASE_SECOND_MIN, RHYTHM_PHASE_SECOND_MAX, fallback)
}

export function normalizeRhythmBetweenSeconds(
  value: unknown,
  fallback = RHYTHM_BETWEEN_DEFAULT_SEC,
): number {
  return normalizeInt(value, RHYTHM_BETWEEN_MIN, RHYTHM_BETWEEN_MAX, fallback)
}

export function getRhythmPhasePresetSeconds(presetId: Exclude<RhythmPhasePresetId, 'custom'>): number[] {
  const preset = RHYTHM_PHASE_PRESETS.find((item) => item.id === presetId) ?? RHYTHM_PHASE_PRESETS[1]
  return [...preset.seconds]
}

export function normalizeRhythmPhaseSeconds(value: unknown, fallbackSeconds = getRhythmPhasePresetSeconds('standard')): number[] {
  const raw = Array.isArray(value) ? value : []
  return RHYTHM_PHASE_DEFS.map((_, index) =>
    normalizeRhythmPhaseSecond(raw[index], normalizeRhythmPhaseSecond(fallbackSeconds[index], 3)),
  )
}

export function createDefaultRhythmSettings(): RhythmSettings {
  return {
    mode: 'interval',
    intervalPresetId: 'standard',
    intervalSec: 12,
    phasePresetId: 'standard',
    phaseSeconds: getRhythmPhasePresetSeconds('standard'),
    betweenSec: RHYTHM_BETWEEN_DEFAULT_SEC,
    restPresetId: 'two',
    restSec: 120,
    soundEnabled: true,
  }
}

function findIntervalPresetSeconds(value: unknown): RhythmIntervalPreset | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return RHYTHM_INTERVAL_PRESETS.find((preset) => preset.seconds === Math.round(value)) ?? null
}

function findRestPresetSeconds(value: unknown): RhythmRestPreset | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return RHYTHM_REST_PRESETS.find((preset) => preset.seconds === Math.round(value)) ?? null
}

function findPhasePresetBySeconds(seconds: number[]): RhythmPhasePreset | null {
  return (
    RHYTHM_PHASE_PRESETS.find(
      (preset) =>
        preset.seconds.length === seconds.length &&
        preset.seconds.every((value, index) => value === seconds[index]),
    ) ?? null
  )
}

/** 规整本地存储或外部传入的节奏设置，非法字段回退默认值。 */
export function normalizeRhythmSettings(raw: unknown): RhythmSettings {
  const base = createDefaultRhythmSettings()
  if (!raw || typeof raw !== 'object') return base
  const value = raw as Record<string, unknown>
  const mode = isMode(value.mode) ? value.mode : base.mode

  // 固定节拍：合法预设 id 优先；否则按秒数匹配预设或回落为自定义。
  let intervalPresetId: RhythmIntervalPresetId = 'custom'
  let intervalSec: number
  const intervalIds = RHYTHM_INTERVAL_PRESETS.map((preset) => preset.id) as string[]
  if (typeof value.intervalPresetId === 'string' && intervalIds.includes(value.intervalPresetId)) {
    const preset = RHYTHM_INTERVAL_PRESETS.find((item) => item.id === value.intervalPresetId)!
    intervalPresetId = preset.id
    intervalSec = preset.seconds
  } else if (value.intervalPresetId === 'custom') {
    intervalPresetId = 'custom'
    intervalSec = normalizeRhythmIntervalSeconds(value.intervalSec, base.intervalSec)
  } else {
    const matched = findIntervalPresetSeconds(value.intervalSec)
    if (matched) {
      intervalPresetId = matched.id
      intervalSec = matched.seconds
    } else {
      intervalSec = normalizeRhythmIntervalSeconds(value.intervalSec, base.intervalSec)
    }
  }

  // 分阶段：合法预设 id 优先；自定义保留逐段秒数，否则按秒数匹配预设或回落为自定义。
  let phasePresetId: RhythmPhasePresetId = 'custom'
  let phaseSeconds: number[]
  const phaseIds = RHYTHM_PHASE_PRESETS.map((preset) => preset.id) as string[]
  if (typeof value.phasePresetId === 'string' && phaseIds.includes(value.phasePresetId)) {
    const preset = RHYTHM_PHASE_PRESETS.find((item) => item.id === value.phasePresetId)!
    phasePresetId = preset.id
    phaseSeconds = [...preset.seconds]
  } else if (value.phasePresetId === 'custom') {
    phasePresetId = 'custom'
    phaseSeconds = normalizeRhythmPhaseSeconds(value.phaseSeconds, base.phaseSeconds)
  } else {
    phaseSeconds = normalizeRhythmPhaseSeconds(value.phaseSeconds, base.phaseSeconds)
    const matched = findPhasePresetBySeconds(phaseSeconds)
    if (matched) {
      phasePresetId = matched.id
      phaseSeconds = [...matched.seconds]
    }
  }

  // 组间休息。
  let restPresetId: RhythmRestPresetId = 'custom'
  let restSec: number
  const restIds = RHYTHM_REST_PRESETS.map((preset) => preset.id) as string[]
  if (typeof value.restPresetId === 'string' && restIds.includes(value.restPresetId)) {
    const preset = RHYTHM_REST_PRESETS.find((item) => item.id === value.restPresetId)!
    restPresetId = preset.id
    restSec = preset.seconds
  } else if (value.restPresetId === 'custom') {
    restPresetId = 'custom'
    restSec = normalizeRhythmRestSeconds(value.restSec, base.restSec)
  } else {
    const matched = findRestPresetSeconds(value.restSec)
    if (matched) {
      restPresetId = matched.id
      restSec = matched.seconds
    } else {
      restSec = normalizeRhythmRestSeconds(value.restSec, base.restSec)
    }
  }

  return {
    mode,
    intervalPresetId,
    intervalSec,
    phasePresetId,
    phaseSeconds,
    betweenSec: normalizeRhythmBetweenSeconds(value.betweenSec, base.betweenSec),
    restPresetId,
    restSec,
    soundEnabled: value.soundEnabled !== false,
  }
}

export function setRhythmMode(settings: RhythmSettings, mode: RhythmMode): RhythmSettings {
  if (!isMode(mode) || settings.mode === mode) return settings
  return { ...settings, mode }
}

export function selectRhythmIntervalPreset(
  settings: RhythmSettings,
  presetId: RhythmIntervalPresetId,
): RhythmSettings {
  if (presetId === 'custom') {
    return settings.intervalPresetId === 'custom' ? settings : { ...settings, intervalPresetId: 'custom' }
  }
  const preset = RHYTHM_INTERVAL_PRESETS.find((item) => item.id === presetId)
  if (!preset) return settings
  if (settings.intervalPresetId === preset.id && settings.intervalSec === preset.seconds) return settings
  return { ...settings, intervalPresetId: preset.id, intervalSec: preset.seconds }
}

export function setRhythmIntervalSeconds(settings: RhythmSettings, value: unknown): RhythmSettings {
  const next = normalizeRhythmIntervalSeconds(value, settings.intervalSec)
  if (settings.intervalPresetId === 'custom' && settings.intervalSec === next) return settings
  return { ...settings, intervalPresetId: 'custom', intervalSec: next }
}

export function selectRhythmPhasePreset(
  settings: RhythmSettings,
  presetId: RhythmPhasePresetId,
): RhythmSettings {
  if (presetId === 'custom') {
    return settings.phasePresetId === 'custom' ? settings : { ...settings, phasePresetId: 'custom' }
  }
  const preset = RHYTHM_PHASE_PRESETS.find((item) => item.id === presetId)
  if (!preset) return settings
  return { ...settings, phasePresetId: preset.id, phaseSeconds: [...preset.seconds] }
}

export function setRhythmPhaseSecond(
  settings: RhythmSettings,
  index: number,
  value: unknown,
): RhythmSettings {
  if (!Number.isInteger(index) || index < 0 || index >= RHYTHM_PHASE_DEFS.length) return settings
  const fallback = settings.phaseSeconds[index] ?? 3
  const next = normalizeRhythmPhaseSecond(value, fallback)
  if (settings.phasePresetId === 'custom' && settings.phaseSeconds[index] === next) return settings
  const phaseSeconds = settings.phaseSeconds.slice()
  phaseSeconds[index] = next
  return { ...settings, phasePresetId: 'custom', phaseSeconds }
}

export function adjustRhythmPhaseSecond(
  settings: RhythmSettings,
  index: number,
  delta: number,
): RhythmSettings {
  if (!Number.isFinite(delta)) return settings
  const current = settings.phaseSeconds[index]
  if (typeof current !== 'number') return settings
  return setRhythmPhaseSecond(settings, index, current + Math.trunc(delta))
}

export function setRhythmBetweenSeconds(settings: RhythmSettings, value: unknown): RhythmSettings {
  const next = normalizeRhythmBetweenSeconds(value, settings.betweenSec)
  if (settings.betweenSec === next) return settings
  return { ...settings, betweenSec: next }
}

export function adjustRhythmBetweenSeconds(settings: RhythmSettings, delta: number): RhythmSettings {
  if (!Number.isFinite(delta)) return settings
  return setRhythmBetweenSeconds(settings, settings.betweenSec + Math.trunc(delta))
}

export function selectRhythmRestPreset(
  settings: RhythmSettings,
  presetId: RhythmRestPresetId,
): RhythmSettings {
  if (presetId === 'custom') {
    return settings.restPresetId === 'custom' ? settings : { ...settings, restPresetId: 'custom' }
  }
  const preset = RHYTHM_REST_PRESETS.find((item) => item.id === presetId)
  if (!preset) return settings
  if (settings.restPresetId === preset.id && settings.restSec === preset.seconds) return settings
  return { ...settings, restPresetId: preset.id, restSec: preset.seconds }
}

export function setRhythmRestSeconds(settings: RhythmSettings, value: unknown): RhythmSettings {
  const next = normalizeRhythmRestSeconds(value, settings.restSec)
  if (settings.restPresetId === 'custom' && settings.restSec === next) return settings
  return { ...settings, restPresetId: 'custom', restSec: next }
}

export function setRhythmSoundEnabled(settings: RhythmSettings, enabled: boolean): RhythmSettings {
  const next = Boolean(enabled)
  if (settings.soundEnabled === next) return settings
  return { ...settings, soundEnabled: next }
}

/** 六个阶段（已按当前设置规整秒数）的总时长（秒）。 */
export function getRhythmPhaseTotalSeconds(phaseSeconds: unknown): number {
  return normalizeRhythmPhaseSeconds(phaseSeconds).reduce((sum, value) => sum + value, 0)
}

/** 一轮分阶段节奏的总时长（秒），包含六个射箭阶段与箭间缓和。 */
export function getRhythmCycleTotalSeconds(phaseSeconds: unknown, betweenSec: unknown): number {
  return getRhythmPhaseTotalSeconds(phaseSeconds) + normalizeRhythmBetweenSeconds(betweenSec)
}

/** 构建六个射箭阶段的时间轴（毫秒），不含箭间缓和。 */
export function buildRhythmPhaseTimeline(phaseSeconds: unknown): RhythmPhaseTimelineItem[] {
  const seconds = normalizeRhythmPhaseSeconds(phaseSeconds)
  let cursorMs = 0
  return RHYTHM_PHASE_DEFS.map((definition, index) => {
    const durationMs = seconds[index] * 1000
    const item: RhythmPhaseTimelineItem = {
      ...definition,
      index,
      seconds: seconds[index],
      startMs: cursorMs,
      endMs: cursorMs + durationMs,
    }
    cursorMs += durationMs
    return item
  })
}

/** 构建完整一轮分阶段节奏时间轴（毫秒）：六个射箭阶段 + 箭间缓和（>0 秒时附加）。 */
export function buildRhythmCycleTimeline(
  phaseSeconds: unknown,
  betweenSec: unknown,
): RhythmCycleTimelineItem[] {
  const phases = buildRhythmPhaseTimeline(phaseSeconds)
  const items: RhythmCycleTimelineItem[] = phases.map((phase) => ({
    ...phase,
    kind: 'phase' as const,
  }))
  const between = normalizeRhythmBetweenSeconds(betweenSec)
  if (between > 0) {
    const cursorMs = phases.length ? phases[phases.length - 1].endMs : 0
    items.push({
      id: RHYTHM_BETWEEN_DEF.id,
      name: RHYTHM_BETWEEN_DEF.name,
      kind: 'between',
      index: RHYTHM_PHASE_DEFS.length,
      seconds: between,
      startMs: cursorMs,
      endMs: cursorMs + between * 1000,
    })
  }
  return items
}

/** 根据已运行毫秒数定位当前阶段；超出总时长时自动进入下一轮循环。 */
export function locateRhythmPhase(timeline: RhythmCycleTimelineItem[], elapsedMs: number): RhythmPhasePosition {
  const totalMs = timeline.length ? timeline[timeline.length - 1].endMs : 0
  if (totalMs <= 0) {
    return {
      index: 0,
      id: RHYTHM_PHASE_DEFS[0].id,
      name: RHYTHM_PHASE_DEFS[0].name,
      kind: 'phase',
      cycle: 0,
      elapsedMs: 0,
      durationMs: 1,
      remainingMs: 1,
      cycleRemainingMs: 0,
    }
  }
  const safeElapsed = typeof elapsedMs === 'number' && Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0
  const cycle = Math.floor(safeElapsed / totalMs)
  const positionMs = safeElapsed - cycle * totalMs
  const stage =
    timeline.find((item) => positionMs >= item.startMs && positionMs < item.endMs) ??
    timeline[timeline.length - 1]
  const durationMs = stage.endMs - stage.startMs
  return {
    index: stage.index,
    id: stage.id,
    name: stage.name,
    kind: stage.kind,
    cycle,
    elapsedMs: positionMs - stage.startMs,
    durationMs,
    remainingMs: Math.max(0, stage.endMs - positionMs),
    cycleRemainingMs: Math.max(0, totalMs - positionMs),
  }
}

/** 松手阶段用更明显的双提示音，箭间缓和使用柔和的放松提示音，其余阶段用普通阶段提示音。 */
export function getRhythmPhaseCue(phaseId: RhythmStageId | string): RhythmCueKind {
  if (phaseId === 'release') return 'release'
  if (phaseId === 'between') return 'rest'
  return 'phase'
}

/** 把秒数格式化为 mm:ss（用于休息倒计时）。 */
export function formatRhythmClock(totalSeconds: number): string {
  const safe = typeof totalSeconds === 'number' && Number.isFinite(totalSeconds) ? Math.max(0, Math.ceil(totalSeconds)) : 0
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/** 首页入口与节奏页共用的方案摘要（不含“不计环数”后缀）。 */
export function describeRhythmSettings(settings: RhythmSettings): string {
  if (settings.mode === 'interval') {
    return `固定节拍 · 每 ${settings.intervalSec} 秒一拍`
  }
  if (settings.mode === 'phases') {
    return `分阶段节奏 · 一轮 ${getRhythmCycleTotalSeconds(settings.phaseSeconds, settings.betweenSec)} 秒`
  }
  return `组间休息 · ${formatRhythmClock(settings.restSec)}`
}
