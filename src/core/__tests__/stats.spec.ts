import { describe, expect, it } from 'vitest'
import {
  aggregateStats,
  buildTrend,
  EMPTY_FILTER,
  filterStatsSessions,
  getFilterOptions,
  getRecentMomentum,
  getTopSessions,
  matchesFilter,
} from '../stats'
import { formatAvg, formatMonthDay } from '../format'
import { createSession, finishSession, setArrowAt, softDeleteSession } from '../scoring'
import type { Session } from '../types'
import { fillSession, makeConfig, makeFinishedSession } from './helpers'

function localIso(year: number, month: number, day: number, hour = 10, minute = 0): string {
  return new Date(year, month - 1, day, hour, minute).toISOString()
}

const sA = makeFinishedSession(
  'sA',
  { name: 'A 训练', bowType: 'recurve', distanceM: 70, faceId: 'wa122', arrowsPerEnd: 3, endsCount: 2 },
  ['X', '10', '9', 'X', '10', '9'],
  localIso(2026, 12, 1, 8, 0),
  localIso(2026, 12, 1, 8, 30),
)
const sB = makeFinishedSession(
  'sB',
  { name: 'B 训练', bowType: 'compound', distanceM: 50, faceId: 'wa80-6', arrowsPerEnd: 3, endsCount: 2 },
  ['10', '10', '9', '10', '9', '8'],
  localIso(2026, 12, 3, 9, 0),
  localIso(2026, 12, 3, 9, 25),
)
const sC = makeFinishedSession(
  'sC',
  { name: 'C 训练', bowType: 'recurve', distanceM: 30, faceId: 'wa80', arrowsPerEnd: 3, endsCount: 2 },
  ['8', '8', '8', '7', '7', '7'],
  localIso(2026, 12, 5, 10, 0),
  localIso(2026, 12, 5, 10, 20),
)

const sPartialFinished = makeFinishedSession(
  'sPartial',
  { name: '提前结束', bowType: 'recurve', distanceM: 70, faceId: 'wa122', arrowsPerEnd: 3, endsCount: 2 },
  ['X', 'X', 'X', null, null, null],
  localIso(2026, 12, 6, 10, 0),
  localIso(2026, 12, 6, 10, 10),
)

const sActive = createSession(
  makeConfig({ name: '进行中', arrowsPerEnd: 3, endsCount: 2 }),
  localIso(2026, 12, 7, 10, 0),
  'sActive',
)
const sActiveFilled = fillSession(sActive, ['10', '10', '10', '10', '10', '10'], new Date(localIso(2026, 12, 7, 10, 5)))

const sDeleted = softDeleteSession(sA, localIso(2026, 12, 8, 10, 0))

const allSessions: Session[] = [sA, sB, sC, sPartialFinished, sActiveFilled, sDeleted]

describe('统计范围过滤', () => {
  it('只把已结束且全部记满的训练计入统计', () => {
    const filtered = filterStatsSessions(allSessions)
    expect(filtered.map((session) => session.id)).toEqual(['sA', 'sB', 'sC'])
    expect(filtered.map((session) => session.id)).not.toContain('sPartial')
    expect(filtered.map((session) => session.id)).not.toContain('sActive')
    expect(filtered.every((session) => !session.deletedAt)).toBe(true)
  })

  it('按弓种、距离、靶面筛选', () => {
    expect(filterStatsSessions(allSessions, { bowType: 'recurve', distanceM: 'all', faceId: 'all' }).map((s) => s.id)).toEqual(['sA', 'sC'])
    expect(filterStatsSessions(allSessions, { bowType: 'all', distanceM: 70, faceId: 'all' }).map((s) => s.id)).toEqual(['sA'])
    expect(filterStatsSessions(allSessions, { bowType: 'all', distanceM: 'all', faceId: 'wa80-6' }).map((s) => s.id)).toEqual(['sB'])
    expect(filterStatsSessions(allSessions, { bowType: 'compound', distanceM: 70, faceId: 'all' })).toHaveLength(0)
    expect(matchesFilter(sA, EMPTY_FILTER)).toBe(true)
  })

  it('筛选选项只来自可统计的训练，并保持稳定顺序', () => {
    const options = getFilterOptions(allSessions)
    expect(options.bowTypes).toEqual(['recurve', 'compound'])
    expect(options.distances).toEqual([30, 50, 70])
    expect(options.faces).toEqual(['wa122', 'wa80', 'wa80-6'])
  })
})

describe('汇总统计', () => {
  const sessions = filterStatsSessions(allSessions)

  it('累计数据正确', () => {
    const stats = aggregateStats(sessions)
    expect(stats.sessionCount).toBe(3)
    expect(stats.arrowCount).toBe(18)
    expect(stats.totalScore).toBe(159)
    expect(stats.averageArrow).toBeCloseTo(159 / 18)
    expect(stats.tenCount).toBe(7)
    expect(stats.xCount).toBe(2)
    expect(stats.tenPlusRate).toBeCloseTo(7 / 18)
    expect(stats.bestEndScore).toBe(29)
    expect(stats.bestSessionId).toBe('sA')
    expect(stats.bestSessionAvg).toBeCloseTo(58 / 6)
    expect(stats.bestSessionName).toBe('A 训练')
  })

  it('没有任何记录时返回零值', () => {
    const stats = aggregateStats([])
    expect(stats.sessionCount).toBe(0)
    expect(stats.averageArrow).toBe(0)
    expect(stats.bestEndScore).toBe(0)
    expect(stats.bestSessionId).toBeNull()
  })
})

describe('趋势与最佳训练', () => {
  const sessions = filterStatsSessions(allSessions)

  it('趋势按结束时间升序，并只取最近 N 次', () => {
    const trend = buildTrend(sessions, 2)
    expect(trend.map((point) => point.sessionId)).toEqual(['sB', 'sC'])
    expect(trend[0].label).toBe(formatMonthDay(sB.finishedAt!))
    expect(trend[0].valueText).toBe(formatAvg(56 / 6))
    expect(trend[0].value).toBeCloseTo(56 / 6)

    const allTrend = buildTrend(sessions, 8)
    expect(allTrend.map((point) => point.sessionId)).toEqual(['sA', 'sB', 'sC'])
  })

  it('近期最佳按平均箭值排序，平分时总分高者优先', () => {
    const top = getTopSessions(sessions, 3)
    expect(top.map((item) => item.session.id)).toEqual(['sA', 'sB', 'sC'])
    expect(top[0].stats.averageArrow).toBeCloseTo(58 / 6)
  })

  it('样本不足 2×window 时没有趋势对比', () => {
    expect(getRecentMomentum(sessions, 3)).toBeNull()
  })

  it('最近 window 次与之前 window 次对比正确', () => {
    const scores = [8, 8, 8, 9, 10, 9]
    const list = scores.map((score, index) => {
      const start = localIso(2026, 11, index + 1, 9, 0)
      const end = localIso(2026, 11, index + 1, 9, 10)
      return makeFinishedSession(
        `m${index}`,
        { arrowsPerEnd: 1, endsCount: 1, distanceM: 18, faceId: 'wa40' },
        [String(score)],
        start,
        end,
      )
    })
    const momentum = getRecentMomentum(list, 3)
    expect(momentum).not.toBeNull()
    expect(momentum!.current).toBeCloseTo((9 + 10 + 9) / 3)
    expect(momentum!.previous).toBeCloseTo(8)
    expect(momentum!.delta).toBeCloseTo((9 + 10 + 9) / 3 - 8)
  })

  it('仅 1 支箭的窗口也工作，且不改变输入顺序', () => {
    const start = localIso(2026, 10, 1, 8, 0)
    const end = localIso(2026, 10, 1, 8, 5)
    const session = createSession(makeConfig({ arrowsPerEnd: 1, endsCount: 1 }), start, 'one')
    const finished = finishSession(setArrowAt(session, 0, 0, { value: 10, isX: true }, new Date(end)), end)
    const snapshot = allSessions.slice()
    getRecentMomentum(snapshot)
    expect(allSessions).toEqual(snapshot)
    expect(finished.status).toBe('finished')
  })
})
