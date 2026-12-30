import { BOW_TYPES, FACE_LIST } from './catalog'
import { formatAvg, formatMonthDay } from './format'
import { getSessionStats, isCountedSession } from './scoring'
import type { BowType, FaceId, Session, SessionStats } from './types'

export interface SessionFilter {
  bowType: BowType | 'all'
  distanceM: number | 'all'
  faceId: FaceId | 'all'
}

export const EMPTY_FILTER: SessionFilter = {
  bowType: 'all',
  distanceM: 'all',
  faceId: 'all',
}

export function matchesFilter(session: Session, filter: SessionFilter): boolean {
  if (filter.bowType !== 'all' && session.config.bowType !== filter.bowType) return false
  if (filter.distanceM !== 'all' && session.config.distanceM !== filter.distanceM) return false
  if (filter.faceId !== 'all' && session.config.faceId !== filter.faceId) return false
  return true
}

/** 仅保留可计入统计的训练：已结束且全部箭位记满。 */
export function filterStatsSessions(sessions: Session[], filter: SessionFilter = EMPTY_FILTER): Session[] {
  return sessions.filter(
    (session) => !session.deletedAt && isCountedSession(session) && matchesFilter(session, filter),
  )
}

function finishedTime(session: Session): number {
  return Date.parse(session.finishedAt ?? session.updatedAt ?? session.createdAt) || 0
}

export function sortByFinishedAsc(sessions: Session[]): Session[] {
  return sessions.slice().sort((a, b) => {
    const diff = finishedTime(a) - finishedTime(b)
    if (diff !== 0) return diff
    return (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0)
  })
}

export interface AggregateStats {
  sessionCount: number
  arrowCount: number
  totalScore: number
  averageArrow: number
  tenCount: number
  xCount: number
  tenPlusRate: number
  bestEndScore: number
  bestSessionAvg: number
  bestSessionId: string | null
  bestSessionName: string
}

export function aggregateStats(sessions: Session[]): AggregateStats {
  let arrowCount = 0
  let totalScore = 0
  let tenCount = 0
  let xCount = 0
  let bestEndScore = 0
  let bestSessionAvg = 0
  let bestSessionId: string | null = null
  let bestSessionName = ''
  let bestSessionTotal = -1

  for (const session of sessions) {
    const stats = getSessionStats(session)
    arrowCount += stats.recordedArrows
    totalScore += stats.totalScore
    tenCount += stats.tenCount
    xCount += stats.xCount
    if (stats.bestEndScore > bestEndScore) bestEndScore = stats.bestEndScore
    if (
      stats.recordedArrows > 0 &&
      (bestSessionId === null ||
        stats.averageArrow > bestSessionAvg ||
        (stats.averageArrow === bestSessionAvg && stats.totalScore > bestSessionTotal))
    ) {
      bestSessionAvg = stats.averageArrow
      bestSessionId = session.id
      bestSessionName = session.config.name
      bestSessionTotal = stats.totalScore
    }
  }

  return {
    sessionCount: sessions.length,
    arrowCount,
    totalScore,
    averageArrow: arrowCount > 0 ? totalScore / arrowCount : 0,
    tenCount,
    xCount,
    tenPlusRate: arrowCount > 0 ? tenCount / arrowCount : 0,
    bestEndScore,
    bestSessionAvg: bestSessionId ? bestSessionAvg : 0,
    bestSessionId,
    bestSessionName,
  }
}

export interface TrendPoint {
  sessionId: string
  name: string
  label: string
  value: number
  valueText: string
  totalScore: number
  finishedAt: string
}

/** 按结束时间升序取最近的若干次训练，用于平均箭值趋势。 */
export function buildTrend(sessions: Session[], limit = 8): TrendPoint[] {
  const ordered = sortByFinishedAsc(sessions)
  const picked = ordered.slice(Math.max(0, ordered.length - limit))
  return picked.map((session) => {
    const stats = getSessionStats(session)
    const finishedAt = session.finishedAt ?? session.updatedAt
    return {
      sessionId: session.id,
      name: session.config.name,
      label: formatMonthDay(finishedAt),
      value: stats.averageArrow,
      valueText: formatAvg(stats.averageArrow),
      totalScore: stats.totalScore,
      finishedAt,
    }
  })
}

export interface FilterOptions {
  bowTypes: BowType[]
  distances: number[]
  faces: FaceId[]
}

/** 根据已有训练记录生成筛选可选项，避免出现没有数据的选项。 */
export function getFilterOptions(sessions: Session[]): FilterOptions {
  const counted = sessions.filter(isCountedSession)
  const bowSet = new Set(counted.map((session) => session.config.bowType))
  const distanceSet = new Set(counted.map((session) => session.config.distanceM))
  const faceSet = new Set(counted.map((session) => session.config.faceId))

  return {
    bowTypes: BOW_TYPES.filter((bow) => bowSet.has(bow.id)).map((bow) => bow.id),
    distances: Array.from(distanceSet).sort((a, b) => a - b),
    faces: FACE_LIST.filter((face) => faceSet.has(face.id)).map((face) => face.id),
  }
}

export interface RankedSession {
  session: Session
  stats: SessionStats
}

/** 按平均箭值排序的精选训练，用于「近期最佳」。 */
export function getTopSessions(sessions: Session[], limit = 3): RankedSession[] {
  const ranked = sessions
    .map((session) => ({ session, stats: getSessionStats(session) }))
    .sort((a, b) => {
      if (b.stats.averageArrow !== a.stats.averageArrow) {
        return b.stats.averageArrow - a.stats.averageArrow
      }
      if (b.stats.totalScore !== a.stats.totalScore) return b.stats.totalScore - a.stats.totalScore
      return finishedTime(b.session) - finishedTime(a.session)
    })
  return ranked.slice(0, limit)
}

export interface Momentum {
  window: number
  current: number
  previous: number
  delta: number
}

/** 最近 window 次与之前 window 次的平均箭值对比；样本不足返回 null。 */
export function getRecentMomentum(sessions: Session[], window = 3): Momentum | null {
  const ordered = sortByFinishedAsc(sessions)
  if (ordered.length < window * 2) return null

  const summarize = (list: Session[]): number => {
    let arrows = 0
    let score = 0
    for (const session of list) {
      const stats = getSessionStats(session)
      arrows += stats.recordedArrows
      score += stats.totalScore
    }
    return arrows > 0 ? score / arrows : 0
  }

  const currentGroup = ordered.slice(ordered.length - window)
  const previousGroup = ordered.slice(ordered.length - window * 2, ordered.length - window)
  const current = summarize(currentGroup)
  const previous = summarize(previousGroup)

  return { window, current, previous, delta: current - previous }
}
