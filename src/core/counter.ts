/**
 * 独立计数器（替代平时手按计数器）的纯逻辑与持久化数据规整。
 * 计数器只记录日常训练量（箭数 / 组数），不统计环数，也不进入训练环值统计口径。
 */

/** 手动保存的一条计数器训练量记录。 */
export interface CounterRecord {
  id: string
  name: string
  /** 这一轮手动保存时的计数（每次 +1 视为 1 箭）。 */
  count: number
  /** 保存时生效的每组箭数，用于换算组数。 */
  arrowsPerEnd: number
  savedAt: string
}

export interface CounterState {
  name: string
  count: number
  updatedAt: string
  /** 每组多少支箭，用于把计数换算成组数与训练量。 */
  arrowsPerEnd: number
  /** 手动保存的历史记录，最新在前。 */
  records: CounterRecord[]
}

export interface CounterVolume {
  arrows: number
  arrowsPerEnd: number
  /** 完整记满的组数。 */
  fullEnds: number
  /** 不足一组的剩余箭数。 */
  remainderArrows: number
}

export interface CounterRecordSummary {
  recordCount: number
  totalArrows: number
  totalFullEnds: number
  totalRemainderArrows: number
  latestSavedAt: string
}

export const COUNTER_NAME_MAX = 20
export const COUNTER_COUNT_MAX = 99999
export const COUNTER_DEFAULT_NAME = '我的计数器'
export const COUNTER_DEFAULT_ARROWS_PER_END = 6
export const COUNTER_ARROWS_PER_END_MIN = 1
export const COUNTER_ARROWS_PER_END_MAX = 30
export const COUNTER_ARROWS_PER_END_OPTIONS = [3, 6, 8, 10, 12] as const
export const COUNTER_RECORD_MAX = 200

export function createDefaultCounter(): CounterState {
  return {
    name: COUNTER_DEFAULT_NAME,
    count: 0,
    updatedAt: '',
    arrowsPerEnd: COUNTER_DEFAULT_ARROWS_PER_END,
    records: [],
  }
}

export function normalizeCounterName(value: unknown): string {
  if (typeof value !== 'string') return COUNTER_DEFAULT_NAME
  const name = value.trim().slice(0, COUNTER_NAME_MAX)
  return name || COUNTER_DEFAULT_NAME
}

function normalizeCounterCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.min(COUNTER_COUNT_MAX, Math.max(0, Math.floor(value)))
}

/** 规整每组箭数：允许 1–30 的整数，非法值回退到默认 6 箭/组。 */
export function normalizeCounterArrowsPerEnd(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return COUNTER_DEFAULT_ARROWS_PER_END
  }
  const next = Math.floor(value)
  if (next < COUNTER_ARROWS_PER_END_MIN || next > COUNTER_ARROWS_PER_END_MAX) {
    return COUNTER_DEFAULT_ARROWS_PER_END
  }
  return next
}

function normalizeCounterRecord(raw: unknown): CounterRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const count = normalizeCounterCount(value.count)
  if (count <= 0) return null
  const savedAt = typeof value.savedAt === 'string' ? value.savedAt : ''
  const rawId = typeof value.id === 'string' ? value.id.trim() : ''
  return {
    id: rawId || `counter-record-${savedAt || count}`,
    name: normalizeCounterName(value.name),
    count,
    arrowsPerEnd: normalizeCounterArrowsPerEnd(value.arrowsPerEnd),
    savedAt,
  }
}

function normalizeCounterRecords(raw: unknown): CounterRecord[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const records: CounterRecord[] = []
  for (const item of raw) {
    const record = normalizeCounterRecord(item)
    if (!record || seen.has(record.id)) continue
    seen.add(record.id)
    records.push(record)
    if (records.length >= COUNTER_RECORD_MAX) break
  }
  return records
}

/** 把本地存储或外部传入的数据规整成合法计数器，非法字段回退到默认值。 */
export function normalizeCounter(raw: unknown): CounterState {
  if (!raw || typeof raw !== 'object') return createDefaultCounter()
  const value = raw as Record<string, unknown>
  return {
    name: normalizeCounterName(value.name),
    count: normalizeCounterCount(value.count),
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : '',
    arrowsPerEnd: normalizeCounterArrowsPerEnd(value.arrowsPerEnd),
    records: normalizeCounterRecords(value.records),
  }
}

function toIso(now: Date | string): string {
  const date = now instanceof Date ? now : new Date(now)
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString()
}

/**
 * 不可变地增减计数，结果限制在 0–COUNTER_COUNT_MAX。
 * 计数没有变化时返回原对象；有变化时更新 updatedAt。
 */
export function applyCounterDelta(
  state: CounterState,
  delta: number,
  now: Date | string = new Date(),
): CounterState {
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return state
  const step = Math.trunc(delta)
  if (step === 0) return state
  const next = normalizeCounterCount(state.count + step)
  if (next === state.count) return state
  return {
    ...state,
    count: next,
    updatedAt: toIso(now),
  }
}

/** 清零计数（保留名称、每组箭数与手动保存记录），并更新 updatedAt。 */
export function resetCounter(state: CounterState, now: Date | string = new Date()): CounterState {
  if (state.count === 0 && state.updatedAt) return state
  return {
    ...state,
    count: 0,
    updatedAt: toIso(now),
  }
}

/** 修改每组箭数；分组换算随之变化，计数与历史记录不变。 */
export function setCounterArrowsPerEnd(state: CounterState, value: unknown): CounterState {
  const arrowsPerEnd = normalizeCounterArrowsPerEnd(value)
  if (arrowsPerEnd === state.arrowsPerEnd) return state
  return {
    ...state,
    arrowsPerEnd,
  }
}

/** 把计数换算成训练量：完整组数 + 不足一组的剩余箭数。 */
export function computeCounterVolume(count: number, arrowsPerEnd: number): CounterVolume {
  const arrows = normalizeCounterCount(count)
  const perEnd = normalizeCounterArrowsPerEnd(arrowsPerEnd)
  return {
    arrows,
    arrowsPerEnd: perEnd,
    fullEnds: Math.floor(arrows / perEnd),
    remainderArrows: arrows % perEnd,
  }
}

export interface SaveCounterRecordResult {
  state: CounterState
  record: CounterRecord | null
}

/**
 * 手动保存当前计数为一条训练量记录，并把当前计数归零开始下一轮。
 * 计数为 0 时不产生记录，返回原状态。
 */
export function saveCounterRecord(
  state: CounterState,
  options: { id: string; now?: Date | string },
): SaveCounterRecordResult {
  if (state.count <= 0) return { state, record: null }
  const savedAt = toIso(options.now ?? new Date())
  const record: CounterRecord = {
    id: options.id.trim() || `counter-record-${savedAt}`,
    name: normalizeCounterName(state.name),
    count: state.count,
    arrowsPerEnd: state.arrowsPerEnd,
    savedAt,
  }
  const nextState: CounterState = {
    ...state,
    count: 0,
    updatedAt: savedAt,
    records: [record, ...state.records].slice(0, COUNTER_RECORD_MAX),
  }
  return { state: nextState, record }
}

/** 删除一条手动保存记录；没有匹配项时返回原对象。 */
export function removeCounterRecord(state: CounterState, recordId: string): CounterState {
  const next = state.records.filter((item) => item.id !== recordId)
  if (next.length === state.records.length) return state
  return {
    ...state,
    records: next,
  }
}

/** 汇总手动保存的计数器记录，供统计页展示训练量（不含当前尚未保存的计数）。 */
export function summarizeCounterRecords(records: CounterRecord[]): CounterRecordSummary {
  let totalArrows = 0
  let totalFullEnds = 0
  let totalRemainderArrows = 0
  let latestSavedAt = ''
  for (const record of records) {
    const volume = computeCounterVolume(record.count, record.arrowsPerEnd)
    totalArrows += volume.arrows
    totalFullEnds += volume.fullEnds
    totalRemainderArrows += volume.remainderArrows
    if (!latestSavedAt || Date.parse(record.savedAt) > Date.parse(latestSavedAt)) {
      latestSavedAt = record.savedAt
    }
  }
  return {
    recordCount: records.length,
    totalArrows,
    totalFullEnds,
    totalRemainderArrows,
    latestSavedAt,
  }
}
