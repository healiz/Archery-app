import {
  CONFIG_LIMITS,
  buildDefaultName,
  getBowName,
  getFace,
  isBowType,
  isFaceId,
} from './catalog'
import type {
  Arrow,
  ArrowSlot,
  EndStats,
  FaceId,
  RingBucket,
  Session,
  SessionConfig,
  SessionStats,
} from './types'

export function createId(): string {
  const cryptoObj = globalThis.crypto as Crypto | undefined
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID()
  }
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

export function validateConfig(config: SessionConfig): string[] {
  const errors: string[] = []
  const limits = CONFIG_LIMITS

  if (!config || typeof config !== 'object') return ['训练配置无效']
  if (typeof config.name !== 'string') errors.push('训练名称格式无效')
  if (typeof config.name === 'string' && config.name.trim().length > limits.nameMax) {
    errors.push(`训练名称不能超过 ${limits.nameMax} 个字`)
  }
  if (!isBowType(config.bowType)) errors.push('请选择弓种')
  if (!isFaceId(config.faceId)) errors.push('请选择靶面')
  if (
    !Number.isInteger(config.distanceM) ||
    config.distanceM < limits.distanceMin ||
    config.distanceM > limits.distanceMax
  ) {
    errors.push(`距离需为 ${limits.distanceMin}–${limits.distanceMax} 的整数`)
  }
  if (
    !Number.isInteger(config.arrowsPerEnd) ||
    config.arrowsPerEnd < limits.arrowsPerEndMin ||
    config.arrowsPerEnd > limits.arrowsPerEndMax
  ) {
    errors.push(`每组箭数需为 ${limits.arrowsPerEndMin}–${limits.arrowsPerEndMax} 的整数`)
  }
  if (
    !Number.isInteger(config.endsCount) ||
    config.endsCount < limits.endsMin ||
    config.endsCount > limits.endsMax
  ) {
    errors.push(`组数需为 ${limits.endsMin}–${limits.endsMax} 的整数`)
  }
  return errors
}

export function isConfigValid(config: SessionConfig): boolean {
  return validateConfig(config).length === 0
}

/** 校验并规整表单里的训练配置；无效时抛出错误。 */
export function normalizeConfig(config: SessionConfig, presetName?: string): SessionConfig {
  const errors = validateConfig(config)
  if (errors.length > 0) throw new Error(errors[0])

  const name = (config.name ?? '').trim()
  const fallbackName =
    presetName ??
    buildDefaultName(
      {
        bowType: config.bowType,
        distanceM: config.distanceM,
        faceId: config.faceId,
        arrowsPerEnd: config.arrowsPerEnd,
        endsCount: config.endsCount,
      },
      undefined,
    )

  return {
    name: (name || fallbackName).slice(0, CONFIG_LIMITS.nameMax),
    bowType: config.bowType,
    distanceM: config.distanceM,
    faceId: config.faceId,
    arrowsPerEnd: config.arrowsPerEnd,
    endsCount: config.endsCount,
  }
}

export function createEmptyEnds(arrowsPerEnd: number, endsCount: number): ArrowSlot[][] {
  return Array.from({ length: endsCount }, () =>
    Array.from({ length: arrowsPerEnd }, () => null as ArrowSlot),
  )
}

export function createSession(
  rawConfig: SessionConfig,
  now: Date | string = new Date(),
  id: string = createId(),
): Session {
  const config = normalizeConfig(rawConfig)
  const timestamp = toIso(now)
  return {
    schemaVersion: 1,
    id,
    createdAt: timestamp,
    updatedAt: timestamp,
    finishedAt: null,
    status: 'active',
    config,
    ends: createEmptyEnds(config.arrowsPerEnd, config.endsCount),
    deletedAt: null,
  }
}

function toIso(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value)
  return date.toISOString()
}

/** 将按键（X / M / 环值）转换为箭；不属于当前靶面的按键返回 null。 */
export function arrowFromKey(key: string, faceId: FaceId): Arrow | null {
  const face = getFace(faceId)
  const normalized = String(key).trim().toUpperCase()

  if (normalized === 'M') return { value: 0, isX: false }
  if (normalized === 'X') {
    return face.hasX ? { value: 10, isX: true } : null
  }

  const value = Number(normalized)
  if (!Number.isInteger(value) || !face.allowedScores.includes(value)) return null
  return { value, isX: false }
}

export function arrowFromValue(
  value: number,
  isX: boolean,
  faceId: FaceId,
): Arrow | null {
  if (!Number.isInteger(value)) return null
  if (value === 0) return isX ? null : { value: 0, isX: false }
  const face = getFace(faceId)
  if (!face.allowedScores.includes(value)) return null
  if (isX && (!face.hasX || value !== 10)) return null
  return { value, isX }
}

export function isArrowAllowed(arrow: Arrow, faceId: FaceId): boolean {
  return arrowFromValue(arrow.value, arrow.isX, faceId) !== null
}

export function keyFromArrow(arrow: Arrow | null | undefined): string {
  if (!arrow) return ''
  if (arrow.isX) return 'X'
  if (arrow.value === 0) return 'M'
  return String(arrow.value)
}

export function formatArrow(arrow: Arrow | null | undefined): string {
  const key = keyFromArrow(arrow)
  return key || '·'
}

/** 记分台按键顺序：X、10…最低环值、M。 */
export function scoreKeysForFace(faceId: FaceId): string[] {
  const face = getFace(faceId)
  const keys: string[] = []
  if (face.hasX) keys.push('X')
  for (const value of face.allowedScores) keys.push(String(value))
  keys.push('M')
  return keys
}

export function getEndStats(end: ArrowSlot[]): EndStats {
  let total = 0
  let recorded = 0
  let xCount = 0
  let tenCount = 0
  let missCount = 0

  for (const arrow of end) {
    if (!arrow) continue
    recorded += 1
    total += arrow.value
    if (arrow.value === 10) tenCount += 1
    if (arrow.isX) xCount += 1
    if (arrow.value === 0) missCount += 1
  }

  return {
    recorded,
    total,
    xCount,
    tenCount,
    missCount,
    isComplete: end.length > 0 && recorded === end.length,
  }
}

export function countRecordedArrows(session: Session): number {
  let count = 0
  for (const end of session.ends) {
    for (const arrow of end) {
      if (arrow) count += 1
    }
  }
  return count
}

export function isSessionComplete(session: Session): boolean {
  return session.ends.length === session.config.endsCount &&
    session.ends.every((end) => end.length === session.config.arrowsPerEnd && end.every(Boolean))
}

export function getSessionStats(session: Session): SessionStats {
  const endStats = session.ends.map(getEndStats)
  let totalScore = 0
  let recordedArrows = 0
  let xCount = 0
  let tenCount = 0
  let missCount = 0
  let completedEnds = 0
  let bestEndIndex = -1
  let bestEndScore = 0

  endStats.forEach((end, index) => {
    totalScore += end.total
    recordedArrows += end.recorded
    xCount += end.xCount
    tenCount += end.tenCount
    missCount += end.missCount
    if (end.isComplete) {
      completedEnds += 1
      if (bestEndIndex === -1 || end.total > bestEndScore) {
        bestEndIndex = index
        bestEndScore = end.total
      }
    }
  })

  const plannedArrows = session.config.arrowsPerEnd * session.config.endsCount

  return {
    totalScore,
    recordedArrows,
    plannedArrows,
    plannedEnds: session.config.endsCount,
    completedEnds,
    xCount,
    tenCount,
    missCount,
    averageArrow: recordedArrows > 0 ? totalScore / recordedArrows : 0,
    tenPlusRate: recordedArrows > 0 ? tenCount / recordedArrows : 0,
    remainingArrows: Math.max(0, plannedArrows - recordedArrows),
    isComplete: isSessionComplete(session),
    bestEndIndex,
    bestEndScore,
    endStats,
  }
}

/** 返回第一个尚未记满的组下标；全部记满时返回 -1。 */
export function firstIncompleteEnd(session: Session): number {
  for (let endIndex = 0; endIndex < session.ends.length; endIndex += 1) {
    if (session.ends[endIndex].some((arrow) => arrow === null)) return endIndex
  }
  return -1
}

/** 返回从当前组向后找的第一个未记满的组；没有则返回 -1。 */
export function nextIncompleteEnd(session: Session, afterEndIndex: number): number {
  const total = session.ends.length
  for (let step = 1; step <= total; step += 1) {
    const index = (afterEndIndex + step) % total
    if (session.ends[index].some((arrow) => arrow === null)) return index
  }
  return -1
}

/** 返回当前组里第一个空位；记满时返回 -1。 */
export function firstEmptySlot(end: ArrowSlot[]): number {
  return end.findIndex((arrow) => arrow === null)
}

/**
 * 不可变地修改某一支箭（arrow 为 null 表示撤销回空位）。
 * 不修改 status，只更新 updatedAt。
 */
export function setArrowAt(
  session: Session,
  endIndex: number,
  arrowIndex: number,
  arrow: Arrow | null,
  now: Date | string = new Date(),
): Session {
  if (!Number.isInteger(endIndex) || endIndex < 0 || endIndex >= session.ends.length) {
    throw new Error('组下标超出范围')
  }
  const currentEnd = session.ends[endIndex]
  if (!Number.isInteger(arrowIndex) || arrowIndex < 0 || arrowIndex >= currentEnd.length) {
    throw new Error('箭位下标超出范围')
  }
  if (arrow !== null && !isArrowAllowed(arrow, session.config.faceId)) {
    throw new Error('该成绩不适用于当前靶面')
  }

  const ends = session.ends.map((end, i) => {
    if (i !== endIndex) return end.slice()
    const nextEnd = end.slice()
    nextEnd[arrowIndex] = arrow ? { value: arrow.value, isX: arrow.isX } : null
    return nextEnd
  })

  return {
    ...session,
    config: { ...session.config },
    ends,
    updatedAt: toIso(now),
  }
}

export function finishSession(
  session: Session,
  now: Date | string = new Date(),
): Session {
  const timestamp = toIso(now)
  if (session.status === 'finished') {
    return { ...session, updatedAt: timestamp }
  }
  return {
    ...session,
    status: 'finished',
    finishedAt: timestamp,
    updatedAt: timestamp,
  }
}

export function softDeleteSession(
  session: Session,
  now: Date | string = new Date(),
): Session {
  const timestamp = toIso(now)
  return {
    ...session,
    status: 'finished',
    finishedAt: session.finishedAt ?? timestamp,
    updatedAt: timestamp,
    deletedAt: timestamp,
  }
}

export function cloneSession(session: Session): Session {
  return JSON.parse(JSON.stringify(session)) as Session
}

export function sessionDisplayStatus(
  session: Session,
  stats: SessionStats = getSessionStats(session),
): 'active' | 'complete' | 'partial' {
  if (session.status === 'active') return 'active'
  return stats.isComplete ? 'complete' : 'partial'
}

/** 统计入口：只有已结束且全部箭位都记满的训练才计入历史统计。 */
export function isCountedSession(session: Session): boolean {
  return !session.deletedAt && session.status === 'finished' && isSessionComplete(session)
}

export function getRingDistribution(session: Session): RingBucket[] {
  const face = getFace(session.config.faceId)
  const arrows: Arrow[] = []
  for (const end of session.ends) {
    for (const arrow of end) {
      if (arrow) arrows.push(arrow)
    }
  }

  const buckets: RingBucket[] = face.allowedScores.map((score) => ({
    value: score,
    label: String(score),
    count: arrows.filter((arrow) => arrow.value === score).length,
    xCount: arrows.filter((arrow) => arrow.value === score && arrow.isX).length,
    isMiss: false,
  }))

  buckets.push({
    value: 0,
    label: 'M',
    count: arrows.filter((arrow) => arrow.value === 0).length,
    xCount: 0,
    isMiss: true,
  })

  return buckets
}

export function getFaceSummary(faceId: FaceId): string {
  const face = getFace(faceId)
  const top = face.allowedScores[0] ?? 10
  const bottom = face.allowedScores[face.allowedScores.length - 1] ?? 1
  return `${top}–${bottom} 环`
}

export function describeConfig(config: SessionConfig): string[] {
  return [
    getBowName(config.bowType),
    `${config.distanceM}m`,
    getFace(config.faceId).shortName,
    `${config.endsCount} 组 × ${config.arrowsPerEnd} 箭`,
  ]
}
