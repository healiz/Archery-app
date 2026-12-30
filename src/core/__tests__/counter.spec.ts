import { describe, expect, it } from 'vitest'
import {
  applyCounterDelta,
  computeCounterVolume,
  COUNTER_COUNT_MAX,
  COUNTER_DEFAULT_ARROWS_PER_END,
  COUNTER_DEFAULT_NAME,
  COUNTER_NAME_MAX,
  COUNTER_RECORD_MAX,
  createDefaultCounter,
  normalizeCounter,
  normalizeCounterArrowsPerEnd,
  normalizeCounterName,
  removeCounterRecord,
  resetCounter,
  saveCounterRecord,
  setCounterArrowsPerEnd,
  summarizeCounterRecords,
  type CounterRecord,
  type CounterState,
} from '../counter'

const T0 = new Date('2026-12-28T08:00:00.000Z')
const T1 = new Date('2026-12-28T08:05:00.000Z')

function makeState(overrides: Partial<CounterState> = {}): CounterState {
  return { ...createDefaultCounter(), ...overrides }
}

function makeRecord(overrides: Partial<CounterRecord> = {}): CounterRecord {
  return {
    id: 'rec-1',
    name: '今日箭数',
    count: 12,
    arrowsPerEnd: 6,
    savedAt: T0.toISOString(),
    ...overrides,
  }
}

describe('计数器核心逻辑', () => {
  it('默认计数器为 0、每组 6 箭且无保存记录', () => {
    expect(createDefaultCounter()).toEqual({
      name: COUNTER_DEFAULT_NAME,
      count: 0,
      updatedAt: '',
      arrowsPerEnd: COUNTER_DEFAULT_ARROWS_PER_END,
      records: [],
    })
  })

  it('加减计数并更新时间，不能低于 0 或超过上限', () => {
    const start = makeState({ name: '今日箭数', count: 0 })
    expect(applyCounterDelta(start, 1, T0)).toEqual({
      ...start,
      count: 1,
      updatedAt: T0.toISOString(),
    })
    expect(applyCounterDelta(start, -1, T0)).toBe(start)

    const atMax = makeState({ name: '今日箭数', count: COUNTER_COUNT_MAX })
    expect(applyCounterDelta(atMax, 1, T0)).toBe(atMax)

    const at3 = applyCounterDelta(start, 3, T0)
    expect(applyCounterDelta(at3, -1, T1)).toMatchObject({
      count: 2,
      updatedAt: T1.toISOString(),
    })
    expect(applyCounterDelta(at3, 0, T1)).toBe(at3)
    expect(applyCounterDelta(at3, Number.NaN, T1)).toBe(at3)
    expect(applyCounterDelta(at3, 1.9, T1).count).toBe(4)
    expect(start.count).toBe(0)
  })

  it('清零保留名称、每组箭数与历史记录并更新时间', () => {
    const record = makeRecord()
    const state = makeState({
      name: '命中数',
      count: 8,
      updatedAt: T0.toISOString(),
      arrowsPerEnd: 8,
      records: [record],
    })
    expect(resetCounter(state, T1)).toEqual({
      ...state,
      count: 0,
      updatedAt: T1.toISOString(),
    })

    const empty = makeState({ name: '命中数', count: 0, updatedAt: '' })
    expect(resetCounter(empty, T1)).toEqual({
      ...empty,
      count: 0,
      updatedAt: T1.toISOString(),
    })

    const alreadyReset = resetCounter(state, T1)
    expect(resetCounter(alreadyReset, T0)).toBe(alreadyReset)
  })

  it('每组箭数可切换并限制在 1–30，非法值回退到默认', () => {
    const start = makeState()
    expect(normalizeCounterArrowsPerEnd(undefined)).toBe(COUNTER_DEFAULT_ARROWS_PER_END)
    expect(normalizeCounterArrowsPerEnd(10)).toBe(10)
    expect(normalizeCounterArrowsPerEnd(7.9)).toBe(7)
    expect(normalizeCounterArrowsPerEnd(0)).toBe(COUNTER_DEFAULT_ARROWS_PER_END)
    expect(normalizeCounterArrowsPerEnd(31)).toBe(COUNTER_DEFAULT_ARROWS_PER_END)
    expect(setCounterArrowsPerEnd(start, 10)).toEqual({ ...start, arrowsPerEnd: 10 })
    expect(setCounterArrowsPerEnd(start, 6)).toBe(start)
    expect(setCounterArrowsPerEnd(start, 99)).toBe(start)
  })

  it('按每组箭数把计数换算成完整组数与剩余箭数', () => {
    expect(computeCounterVolume(0, 6)).toEqual({
      arrows: 0,
      arrowsPerEnd: 6,
      fullEnds: 0,
      remainderArrows: 0,
    })
    expect(computeCounterVolume(14, 6)).toEqual({
      arrows: 14,
      arrowsPerEnd: 6,
      fullEnds: 2,
      remainderArrows: 2,
    })
    expect(computeCounterVolume(12, 6)).toEqual({
      arrows: 12,
      arrowsPerEnd: 6,
      fullEnds: 2,
      remainderArrows: 0,
    })
    expect(computeCounterVolume(-3, 8).arrows).toBe(0)
    expect(computeCounterVolume(100000, 10).arrows).toBe(COUNTER_COUNT_MAX)
  })

  it('手动保存当前计数为训练量记录并清零，计数为 0 时不产生记录', () => {
    const state = makeState({
      name: '晨练',
      count: 14,
      updatedAt: T0.toISOString(),
      arrowsPerEnd: 6,
    })
    const saved = saveCounterRecord(state, { id: 'rec-1', now: T1 })
    expect(saved.record).toEqual({
      id: 'rec-1',
      name: '晨练',
      count: 14,
      arrowsPerEnd: 6,
      savedAt: T1.toISOString(),
    })
    expect(saved.state).toEqual({
      ...state,
      count: 0,
      updatedAt: T1.toISOString(),
      records: [saved.record],
    })

    const empty = makeState({ count: 0, updatedAt: T0.toISOString() })
    const skipped = saveCounterRecord(empty, { id: 'rec-x', now: T1 })
    expect(skipped.record).toBeNull()
    expect(skipped.state).toBe(empty)
  })

  it('手动保存记录最新在前，并限制最多保留条数', () => {
    let state = makeState({ count: 5, arrowsPerEnd: 10 })
    for (let i = 0; i < COUNTER_RECORD_MAX + 2; i += 1) {
      const result = saveCounterRecord(
        { ...state, count: i + 1 },
        { id: `rec-${i}`, now: new Date(T0.getTime() + i * 1000) },
      )
      state = result.state
    }
    expect(state.records).toHaveLength(COUNTER_RECORD_MAX)
    expect(state.records[0].id).toBe(`rec-${COUNTER_RECORD_MAX + 1}`)
    expect(state.records[COUNTER_RECORD_MAX - 1].id).toBe('rec-2')
    expect(state.count).toBe(0)
  })

  it('删除指定记录，保留其余记录', () => {
    const a = makeRecord({ id: 'a' })
    const b = makeRecord({ id: 'b' })
    const state = makeState({ records: [a, b] })
    const next = removeCounterRecord(state, 'a')
    expect(next.records).toEqual([b])
    expect(removeCounterRecord(state, 'missing')).toBe(state)
  })

  it('汇总已保存记录的训练量：箭数与按各自每组箭数换算的完整组', () => {
    const records = [
      makeRecord({ id: 'a', count: 14, arrowsPerEnd: 6 }),
      makeRecord({ id: 'b', count: 12, arrowsPerEnd: 6 }),
      makeRecord({ id: 'c', count: 9, arrowsPerEnd: 8, savedAt: T1.toISOString() }),
    ]
    expect(summarizeCounterRecords(records)).toEqual({
      recordCount: 3,
      totalArrows: 35,
      totalFullEnds: 5,
      totalRemainderArrows: 3,
      latestSavedAt: T1.toISOString(),
    })
    expect(summarizeCounterRecords([])).toEqual({
      recordCount: 0,
      totalArrows: 0,
      totalFullEnds: 0,
      totalRemainderArrows: 0,
      latestSavedAt: '',
    })
  })

  it('规整本地存储数据：非法字段回退，负数与小数修正，名称去空白并截断', () => {
    expect(normalizeCounter(null)).toEqual(createDefaultCounter())
    expect(normalizeCounter({ name: '   ', count: -5, updatedAt: 123 })).toEqual({
      name: COUNTER_DEFAULT_NAME,
      count: 0,
      updatedAt: '',
      arrowsPerEnd: COUNTER_DEFAULT_ARROWS_PER_END,
      records: [],
    })
    expect(
      normalizeCounter({
        name: '  今日箭数  ',
        count: 12.9,
        updatedAt: T0.toISOString(),
        arrowsPerEnd: 10,
        records: [
          { id: 'r1', name: ' 晨练 ', count: 20, arrowsPerEnd: 10, savedAt: T0.toISOString() },
          { id: 'r1', name: '重复', count: 5, arrowsPerEnd: 6, savedAt: T1.toISOString() },
          { id: 'zero', count: 0, arrowsPerEnd: 6, savedAt: T1.toISOString() },
          null,
          { id: 'r2', name: '', count: 7.8, arrowsPerEnd: 99, savedAt: 12 },
        ],
      }),
    ).toEqual({
      name: '今日箭数',
      count: 12,
      updatedAt: T0.toISOString(),
      arrowsPerEnd: 10,
      records: [
        { id: 'r1', name: '晨练', count: 20, arrowsPerEnd: 10, savedAt: T0.toISOString() },
        {
          id: 'r2',
          name: COUNTER_DEFAULT_NAME,
          count: 7,
          arrowsPerEnd: COUNTER_DEFAULT_ARROWS_PER_END,
          savedAt: '',
        },
      ],
    })
    expect(normalizeCounter({ count: 'abc' }).count).toBe(0)
    expect(normalizeCounter({ count: 1e9 }).count).toBe(COUNTER_COUNT_MAX)
    expect(normalizeCounterName('长'.repeat(50))).toHaveLength(COUNTER_NAME_MAX)
    expect(normalizeCounterName(undefined)).toBe(COUNTER_DEFAULT_NAME)
  })
})
