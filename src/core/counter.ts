/**
 * 独立计数器（替代平时手按计数器）的纯逻辑与持久化数据规整。
 * 计数器以「组」为计数单位（每次 +1 记 1 组），按每组箭数换算箭支数；
 * 只记录日常训练量（组数 / 箭数），不统计环数，也不进入训练环值统计口径。
 */

/** 手动保存的一条计数器训练量记录。 */
export interface CounterRecord {
  id: string
  name: string
  /** 这一轮手动保存时的组数（每次 +1 记为 1 组）。 */
  groups: number
  /** 保存时生效的每组箭数，用于换算箭支数。 */
  arrowsPerEnd: number
  savedAt: string
}

export interface CounterState {
  name: string
  /** 当前已计组数（每次 +1 记为 1 组）。 */
  groups: number
  updatedAt: string
  /** 每组多少支箭，用于把组数换算成箭支数。 */
  arrowsPerEnd: number
  /** 手动保存的历史记录，最新在前。 */
  records: CounterRecord[]
}

export interface CounterVolume {
  groups: number
  arrowsPerEnd: number
  arrows: number
}

export interface CounterRecordSummary {
  recordCount: number
  totalGroups: number
  totalArrows: number
  latestSavedAt: string
}

export const COUNTER_NAME_MAX = 20
export const COUNTER_GROUPS_MAX = 99999
/** 兼容旧名称：计数上限。 */
export const COUNTER_COUNT_MAX = COUNTER_GROUPS_MAX
export const COUNTER_DEFAULT_NAME = '我的计数器'
export const COUNTER_DEFAULT_ARROWS_PER_END = 6
/** 每组箭数只提供这些档位（已移除 3 箭/组）。 */
export const COUNTER_ARROWS_PER_END_OPTIONS = [6, 8, 10, 12] as const
export const COUNTER_RECORD_MAX = 200

export function createDefaultCounter(): CounterState {
  return {
    name: COUNTER_DEFAULT_NAME,
    groups: 0,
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

function normalizeCounterGroups(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.min(COUNTER_GROUPS_MAX, Math.max(0, Math.floor(value)))
}

/** 规整每组箭数：只允许可选档位（6 / 8 / 10 / 12），其余值（含旧版 3 箭/组）回退到默认 6 箭/组。 */
export function normalizeCounterArrowsPerEnd(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return COUNTER_DEFAULT_ARROWS_PER_END
  }
  const next = Math.floor(value)
  return (COUNTER_ARROWS_PER_END_OPTIONS as readonly number[]).includes(next)
    ? next
    : COUNTER_DEFAULT_ARROWS_PER_END
}

function normalizeCounterRecord(raw: unknown, legacyArrows = false): CounterRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const arrowsPerEnd = normalizeCounterArrowsPerEnd(value.arrowsPerEnd)
  // 旧版以「箭」为计数单位（字段 count）：迁移时按当前每组箭数折算成完整组数，不足一组不计。
  const groups = legacyArrows
    ? Math.floor(normalizeCounterGroups(value.count) / arrowsPerEnd)
    : normalizeCounterGroups(value.groups)
  if (groups <= 0) return null
  const savedAt = typeof value.savedAt === 'string' ? value.savedAt : ''
  const rawId = typeof value.id === 'string' ? value.id.trim() : ''
  return {
    id: rawId || `counter-record-${savedAt || groups}`,
    name: normalizeCounterName(value.name),
    groups,
    arrowsPerEnd,
    savedAt,
  }
}

function normalizeCounterRecords(raw: unknown, legacyArrows = false): CounterRecord[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const records: CounterRecord[] = []
  for (const item of raw) {
    const record = normalizeCounterRecord(item, legacyArrows)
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
  const arrowsPerEnd = normalizeCounterArrowsPerEnd(value.arrowsPerEnd)
  // 旧版持久化没有 groups 字段（只有 count 箭数），自动迁移。
  const legacyArrows = typeof value.groups !== 'number' && typeof value.count === 'number'
  const groups = legacyArrows
    ? Math.floor(normalizeCounterGroups(value.count) / arrowsPerEnd)
    : normalizeCounterGroups(value.groups)
  return {
    name: normalizeCounterName(value.name),
    groups,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : '',
    arrowsPerEnd,
    records: normalizeCounterRecords(value.records, legacyArrows),
  }
}

function toIso(now: Date | string): string {
  const date = now instanceof Date ? now : new Date(now)
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString()
}

/**
 * 不可变地增减组数，结果限制在 0–COUNTER_GROUPS_MAX。
 * 组数没有变化时返回原对象；有变化时更新 updatedAt。
 */
export function applyCounterDelta(
  state: CounterState,
  delta: number,
  now: Date | string = new Date(),
): CounterState {
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return state
  const step = Math.trunc(delta)
  if (step === 0) return state
  const next = normalizeCounterGroups(state.groups + step)
  if (next === state.groups) return state
  return {
    ...state,
    groups: next,
    updatedAt: toIso(now),
  }
}

/** 清零当前组数（保留名称、每组箭数与手动保存记录），并更新 updatedAt。 */
export function resetCounter(state: CounterState, now: Date | string = new Date()): CounterState {
  if (state.groups === 0 && state.updatedAt) return state
  return {
    ...state,
    groups: 0,
    updatedAt: toIso(now),
  }
}

/** 修改每组箭数；箭支数换算随之变化，组数与历史记录不变。 */
export function setCounterArrowsPerEnd(state: CounterState, value: unknown): CounterState {
  const arrowsPerEnd = normalizeCounterArrowsPerEnd(value)
  if (arrowsPerEnd === state.arrowsPerEnd) return state
  return {
    ...state,
    arrowsPerEnd,
  }
}

/** 把组数换算成训练量：组数 × 每组箭数 = 箭支数。 */
export function computeCounterVolume(groups: number, arrowsPerEnd: number): CounterVolume {
  const normalizedGroups = normalizeCounterGroups(groups)
  const perEnd = normalizeCounterArrowsPerEnd(arrowsPerEnd)
  return {
    groups: normalizedGroups,
    arrowsPerEnd: perEnd,
    arrows: normalizedGroups * perEnd,
  }
}

export interface SaveCounterRecordResult {
  state: CounterState
  record: CounterRecord | null
}

/**
 * 手动保存当前组数为一条训练量记录，并把当前计数归零开始下一轮。
 * 组数为 0 时不产生记录，返回原状态。
 */
export function saveCounterRecord(
  state: CounterState,
  options: { id: string; now?: Date | string },
): SaveCounterRecordResult {
  if (state.groups <= 0) return { state, record: null }
  const savedAt = toIso(options.now ?? new Date())
  const record: CounterRecord = {
    id: options.id.trim() || `counter-record-${savedAt}`,
    name: normalizeCounterName(state.name),
    groups: state.groups,
    arrowsPerEnd: state.arrowsPerEnd,
    savedAt,
  }
  const nextState: CounterState = {
    ...state,
    groups: 0,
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

/** 汇总手动保存的计数器记录：总组数与总箭支数（各记录按保存时的每组箭数换算）。 */
export function summarizeCounterRecords(records: CounterRecord[]): CounterRecordSummary {
  let totalGroups = 0
  let totalArrows = 0
  let latestSavedAt = ''
  for (const record of records) {
    const volume = computeCounterVolume(record.groups, record.arrowsPerEnd)
    totalGroups += volume.groups
    totalArrows += volume.arrows
    if (!latestSavedAt || Date.parse(record.savedAt) > Date.parse(latestSavedAt)) {
      latestSavedAt = record.savedAt
    }
  }
  return {
    recordCount: records.length,
    totalGroups,
    totalArrows,
    latestSavedAt,
  }
}
