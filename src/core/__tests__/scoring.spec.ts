import { describe, expect, it } from 'vitest'
import {
  arrowFromKey,
  arrowFromValue,
  createSession,
  finishSession,
  firstEmptySlot,
  firstIncompleteEnd,
  formatArrow,
  getEndStats,
  getRingDistribution,
  getSessionStats,
  isCountedSession,
  isSessionComplete,
  keyFromArrow,
  nextIncompleteEnd,
  scoreKeysForFace,
  setArrowAt,
  softDeleteSession,
  validateConfig,
} from '../scoring'
import { fillSession, makeConfig } from './helpers'

const T0 = new Date('2026-12-27T08:00:00.000Z')
const T1 = new Date('2026-12-27T08:05:00.000Z')

describe('按键与靶面规则', () => {
  it('全环靶支持 X、10–1 和 M', () => {
    expect(arrowFromKey('X', 'wa122')).toEqual({ value: 10, isX: true })
    expect(arrowFromKey('x', 'wa122')).toEqual({ value: 10, isX: true })
    expect(arrowFromKey('10', 'wa122')).toEqual({ value: 10, isX: false })
    expect(arrowFromKey('1', 'wa122')).toEqual({ value: 1, isX: false })
    expect(arrowFromKey('M', 'wa122')).toEqual({ value: 0, isX: false })
    expect(arrowFromKey('0', 'wa122')).toBeNull()
    expect(arrowFromKey('11', 'wa122')).toBeNull()
  })

  it('半环靶（80cm / 60cm 6 环）只接受 10–5 和 M，但仍支持 X', () => {
    for (const faceId of ['wa80-6', 'wa60-6'] as const) {
      expect(arrowFromKey('10', faceId)).toEqual({ value: 10, isX: false })
      expect(arrowFromKey('5', faceId)).toEqual({ value: 5, isX: false })
      expect(arrowFromKey('4', faceId)).toBeNull()
      expect(arrowFromKey('X', faceId)).toEqual({ value: 10, isX: true })
      expect(arrowFromKey('M', faceId)).toEqual({ value: 0, isX: false })
      expect(arrowFromValue(3, false, faceId)).toBeNull()
    }
    expect(arrowFromValue(6, false, 'wa60-6')).toEqual({ value: 6, isX: false })
  })

  it('按键顺序随靶面变化，40cm 三联靶按全环 12 键记分', () => {
    expect(scoreKeysForFace('wa122')).toEqual([
      'X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M',
    ])
    expect(scoreKeysForFace('wa80-6')).toEqual(['X', '10', '9', '8', '7', '6', '5', 'M'])
    expect(scoreKeysForFace('wa60-6')).toEqual(['X', '10', '9', '8', '7', '6', '5', 'M'])
    expect(scoreKeysForFace('wa40-3')).toEqual([
      'X', '10', '9', '8', '7', '6', '5', '4', '3', '2', '1', 'M',
    ])
  })

  it('arrowFromValue 校验 X 只能对应 10 环', () => {
    expect(arrowFromValue(10, true, 'wa122')).toEqual({ value: 10, isX: true })
    expect(arrowFromValue(9, true, 'wa122')).toBeNull()
    expect(arrowFromValue(0, true, 'wa122')).toBeNull()
    expect(arrowFromValue(0, false, 'wa122')).toEqual({ value: 0, isX: false })
    expect(arrowFromValue(3, false, 'wa80-6')).toBeNull()
  })

  it('keyFromArrow / formatArrow 能正确显示 X、M 和空位', () => {
    expect(keyFromArrow({ value: 10, isX: true })).toBe('X')
    expect(keyFromArrow({ value: 10, isX: false })).toBe('10')
    expect(keyFromArrow({ value: 0, isX: false })).toBe('M')
    expect(keyFromArrow(null)).toBe('')
    expect(formatArrow(null)).toBe('·')
  })
})

describe('新建训练', () => {
  it('生成正确的空箭位和初始状态', () => {
    const session = createSession(makeConfig({ arrowsPerEnd: 6, endsCount: 12 }), T0, 's1')
    expect(session.id).toBe('s1')
    expect(session.status).toBe('active')
    expect(session.finishedAt).toBeNull()
    expect(session.deletedAt).toBeNull()
    expect(session.createdAt).toBe(T0.toISOString())
    expect(session.updatedAt).toBe(T0.toISOString())
    expect(session.ends).toHaveLength(12)
    expect(session.ends.every((end) => end.length === 6 && end.every((arrow) => arrow === null))).toBe(true)
    expect(isSessionComplete(session)).toBe(false)
    expect(firstIncompleteEnd(session)).toBe(0)
    expect(firstEmptySlot(session.ends[0])).toBe(0)
  })

  it('校验非法配置并给出中文错误', () => {
    const errors = validateConfig(
      makeConfig({ name: '超长'.repeat(30), distanceM: 0, arrowsPerEnd: 13, endsCount: 31 }),
    )
    expect(errors.join('|')).toContain('训练名称')
    expect(errors.join('|')).toContain('距离')
    expect(errors.join('|')).toContain('每组箭数')
    expect(errors.join('|')).toContain('组数')
    expect(() => createSession(makeConfig({ distanceM: 0 }))).toThrow('距离')
  })

  it('名称可为空时使用默认名', () => {
    const session = createSession(makeConfig({ name: '' }), T0)
    expect(session.config.name).toBe('反曲弓 · 70m 训练')
  })
})

describe('逐箭修改与撤销', () => {
  it('setArrowAt 不可变地填入一箭并更新时间', () => {
    const session = createSession(makeConfig(), T0, 's1')
    const next = setArrowAt(session, 0, 0, { value: 9, isX: false }, T1)

    expect(next).not.toBe(session)
    expect(next.ends).not.toBe(session.ends)
    expect(next.ends[0][0]).toEqual({ value: 9, isX: false })
    expect(session.ends[0][0]).toBeNull()
    expect(next.updatedAt).toBe(T1.toISOString())
    expect(next.ends[1][0]).toBeNull()
  })

  it('可以用 null 撤销回空位，也支持改分', () => {
    const session = createSession(makeConfig(), T0, 's1')
    const filled = setArrowAt(setArrowAt(session, 0, 0, { value: 9, isX: false }, T1), 0, 0, { value: 10, isX: true }, T1)
    expect(filled.ends[0][0]).toEqual({ value: 10, isX: true })
    expect(keyFromArrow(filled.ends[0][0])).toBe('X')

    const undone = setArrowAt(filled, 0, 0, null, T1)
    expect(undone.ends[0][0]).toBeNull()
    expect(firstEmptySlot(undone.ends[0])).toBe(0)
  })

  it('拒绝不属于当前靶面的成绩和越界下标', () => {
    const session = createSession(makeConfig({ faceId: 'wa80-6' }), T0, 's1')
    expect(() => setArrowAt(session, 0, 0, { value: 4, isX: false }, T1)).toThrow('不适用')
    expect(() => setArrowAt(session, 0, 0, { value: 9, isX: true }, T1)).toThrow('不适用')
    expect(() => setArrowAt(session, 9, 0, { value: 9, isX: false }, T1)).toThrow('组下标')
    expect(() => setArrowAt(session, 0, 9, { value: 9, isX: false }, T1)).toThrow('箭位')
  })
})

describe('环值、组统计与训练统计', () => {
  it('组统计正确计算 X、10、M 与总环值', () => {
    const stats = getEndStats([
      { value: 10, isX: true },
      { value: 10, isX: false },
      { value: 0, isX: false },
      null,
    ])
    expect(stats).toEqual({
      recorded: 3,
      total: 20,
      xCount: 1,
      tenCount: 2,
      missCount: 1,
      isComplete: false,
    })
  })

  it('未记满的训练只统计已记录的箭，未射箭不计 0 分', () => {
    const session = createSession(makeConfig({ arrowsPerEnd: 3, endsCount: 2 }), T0, 's1')
    const partial = fillSession(session, ['X', '10', '9', '8', 'M', null], T1)
    const stats = getSessionStats(partial)

    expect(stats.totalScore).toBe(37)
    expect(stats.recordedArrows).toBe(5)
    expect(stats.plannedArrows).toBe(6)
    expect(stats.remainingArrows).toBe(1)
    expect(stats.xCount).toBe(1)
    expect(stats.tenCount).toBe(2)
    expect(stats.missCount).toBe(1)
    expect(stats.averageArrow).toBeCloseTo(7.4)
    expect(stats.tenPlusRate).toBeCloseTo(0.4)
    expect(stats.completedEnds).toBe(1)
    expect(stats.bestEndIndex).toBe(0)
    expect(stats.bestEndScore).toBe(29)
    expect(stats.isComplete).toBe(false)
    expect(stats.endStats[1].total).toBe(8)
    expect(stats.endStats[1].isComplete).toBe(false)
  })

  it('全部记满后统计与最佳组正确', () => {
    const session = createSession(makeConfig({ arrowsPerEnd: 3, endsCount: 2 }), T0, 's1')
    const full = fillSession(session, ['X', '10', '9', '8', 'M', '7'], T1)
    const stats = getSessionStats(full)

    expect(stats.totalScore).toBe(44)
    expect(stats.recordedArrows).toBe(6)
    expect(stats.completedEnds).toBe(2)
    expect(stats.bestEndScore).toBe(29)
    expect(stats.bestEndIndex).toBe(0)
    expect(stats.isComplete).toBe(true)
    expect(firstIncompleteEnd(full)).toBe(-1)
    expect(firstEmptySlot(full.ends[0])).toBe(-1)
  })

  it('空训练所有统计为 0 且没有最佳组', () => {
    const session = createSession(makeConfig(), T0, 's1')
    const stats = getSessionStats(session)
    expect(stats.totalScore).toBe(0)
    expect(stats.averageArrow).toBe(0)
    expect(stats.tenPlusRate).toBe(0)
    expect(stats.bestEndIndex).toBe(-1)
    expect(stats.bestEndScore).toBe(0)
    expect(stats.completedEnds).toBe(0)
  })

  it('nextIncompleteEnd 优先向后，必要时绕回前面', () => {
    const session = createSession(makeConfig({ arrowsPerEnd: 1, endsCount: 3 }), T0, 's1')
    let next = setArrowAt(session, 0, 0, null, T1)
    next = setArrowAt(next, 1, 0, { value: 9, isX: false }, T1)
    next = setArrowAt(next, 2, 0, { value: 8, isX: false }, T1)
    expect(nextIncompleteEnd(next, 1)).toBe(0)
    expect(nextIncompleteEnd(next, 0)).toBe(0)

    next = setArrowAt(next, 0, 0, { value: 7, isX: false }, T1)
    expect(nextIncompleteEnd(next, 1)).toBe(-1)
  })

  it('环值分布把 X 计入 10 环，M 单独成桶', () => {
    const session = createSession(makeConfig({ arrowsPerEnd: 5, endsCount: 1 }), T0, 's1')
    const filled = fillSession(session, ['X', '10', 'M', '9', null], T1)
    const buckets = getRingDistribution(filled)
    const ten = buckets.find((bucket) => bucket.value === 10)!
    const nine = buckets.find((bucket) => bucket.value === 9)!
    const miss = buckets.find((bucket) => bucket.label === 'M')!

    expect(ten.count).toBe(2)
    expect(ten.xCount).toBe(1)
    expect(nine.count).toBe(1)
    expect(miss.count).toBe(1)
    expect(buckets.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(4)
    expect(buckets[buckets.length - 1].label).toBe('M')
  })
})

describe('结束与删除', () => {
  it('未记满结束属于提前结束，不计入历史统计', () => {
    const session = createSession(makeConfig(), T0, 's1')
    const partial = fillSession(session, ['X', '9', null, null, null, null], T1)
    const finished = finishSession(partial, T1)

    expect(finished.status).toBe('finished')
    expect(finished.finishedAt).toBe(T1.toISOString())
    expect(isSessionComplete(finished)).toBe(false)
    expect(isCountedSession(finished)).toBe(false)
    expect(finishSession(finished, new Date('2026-12-28T00:00:00.000Z')).finishedAt).toBe(T1.toISOString())
  })

  it('记满并结束后才计入历史统计', () => {
    const session = createSession(makeConfig(), T0, 's1')
    const full = fillSession(session, ['X', '9', '8', '7', '6', '5'], T1)
    expect(isCountedSession(full)).toBe(false)
    expect(isCountedSession(finishSession(full, T1))).toBe(true)
  })

  it('软删除会记录 deletedAt 并排除在统计之外', () => {
    const session = createSession(makeConfig(), T0, 's1')
    const full = finishSession(fillSession(session, ['X', '9', '8', '7', '6', '5'], T1), T1)
    const deleted = softDeleteSession(full, new Date('2026-12-27T10:00:00.000Z'))
    expect(deleted.deletedAt).toBe('2026-12-27T10:00:00.000Z')
    expect(deleted.status).toBe('finished')
    expect(isCountedSession(deleted)).toBe(false)
  })
})
