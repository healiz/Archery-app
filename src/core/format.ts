const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function toDate(input: string | number | Date): Date {
  if (input instanceof Date) return input
  return new Date(input)
}

export function isValidDateInput(input: unknown): input is string | number | Date {
  if (input instanceof Date) return !Number.isNaN(input.getTime())
  if (typeof input === 'number') return Number.isFinite(input)
  if (typeof input === 'string') return input.trim().length > 0 && !Number.isNaN(Date.parse(input))
  return false
}

/** 12月27日 */
export function formatMonthDay(input: string | number | Date): string {
  const date = toDate(input)
  if (Number.isNaN(date.getTime())) return '—'
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

/** 2026年12月27日 */
export function formatFullDate(input: string | number | Date): string {
  const date = toDate(input)
  if (Number.isNaN(date.getTime())) return '—'
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

/** 2026.12.27 */
export function formatDateDot(input: string | number | Date): string {
  const date = toDate(input)
  if (Number.isNaN(date.getTime())) return '—'
  return `${date.getFullYear()}.${pad2(date.getMonth() + 1)}.${pad2(date.getDate())}`
}

/** 2026-12-27 */
export function formatDateISO(input: string | number | Date): string {
  const date = toDate(input)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/** 14:05 */
export function formatTimeHM(input: string | number | Date): string {
  const date = toDate(input)
  if (Number.isNaN(date.getTime())) return '—'
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

/** 2026-12-27 14:05 */
export function formatDateTime(input: string | number | Date): string {
  const date = toDate(input)
  if (Number.isNaN(date.getTime())) return ''
  return `${formatDateISO(date)} ${formatTimeHM(date)}`
}

/** 周日 */
export function formatWeekday(input: string | number | Date): string {
  const date = toDate(input)
  if (Number.isNaN(date.getTime())) return ''
  return WEEKDAYS[date.getDay()]
}

/** 12月27日 · 周日 */
export function formatMonthDayWeekday(input: string | number | Date): string {
  const date = toDate(input)
  if (Number.isNaN(date.getTime())) return '—'
  return `${formatMonthDay(date)} · ${formatWeekday(date)}`
}

/** 12月27日 14:05 */
export function formatMonthDayTime(input: string | number | Date): string {
  const date = toDate(input)
  if (Number.isNaN(date.getTime())) return '—'
  return `${formatMonthDay(date)} ${formatTimeHM(date)}`
}

/** 用于导出文件名的日期戳：20261227-1405 */
export function formatFileStamp(input: string | number | Date = new Date()): string {
  const date = toDate(input)
  if (Number.isNaN(date.getTime())) return '00000000-0000'
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}`
}

export function formatDuration(startIso: string, endIso?: string | null): string {
  if (!endIso) return '进行中'
  const start = Date.parse(startIso)
  const end = Date.parse(endIso)
  if (Number.isNaN(start) || Number.isNaN(end)) return '—'
  const minutes = Math.max(0, Math.floor((end - start) / 60000))
  if (minutes < 1) return '不到 1 分钟'
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest > 0 ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`
}

/** 平均箭值等保留两位小数。 */
export function formatAvg(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '0.00'
  return value.toFixed(digits)
}

/** 0.523 -> 52.3%；整数百分比不显示多余小数。 */
export function formatPercent(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '0%'
  const text = (value * 100).toFixed(digits)
  return `${text.replace(/\.0+$/, '')}%`
}

/** 带符号的小数：+0.21 / -0.10 / 0.00 */
export function formatSigned(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '0.00'
  const text = Math.abs(value).toFixed(digits)
  if (Number(text) === 0) return (0).toFixed(digits)
  return `${value > 0 ? '+' : '-'}${text}`
}

export function greetingByHour(hour: number): string {
  if (hour < 5) return '夜深了'
  if (hour < 9) return '早上好'
  if (hour < 12) return '上午好'
  if (hour < 14) return '中午好'
  if (hour < 18) return '下午好'
  return '晚上好'
}
