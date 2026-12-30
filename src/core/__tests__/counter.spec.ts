import { describe, expect, it } from 'vitest'
import {
  applyCounterDelta,
  computeCounterVolume,
  COUNTER_ARROWS_PER_END_OPTIONS,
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
    name: '今日组数',
    groups: 2,
    arrowsPerEnd: 6,
    savedAt: T0.toISOString(),
    ...overrides,
  }
}

describe('计数器核心逻辑', () => {
  it('默认计数器为 0 组、每组 6 箭且无保存记录', () => {
    expect(createDefaultCounter()).toEqual({
      name: COUNTER_DEFAULT_NAME,
      groups: 0,
      updatedAt: '',
      arrowsPerEnd: COUNTER_DEFAULT_ARROWS_PER_END,
      records: [],
    })
  })

  it('以组为计数单位增减，不能低于 0 或超过上限', () => {
    const start = makeState({ name: '今日组数', groups: 0 })
    expect(applyCounterDelta(start, 1, T0)).toEqual({
      ...start,
      groups: 1,
      updatedAt: T0.toISOString(),
    })
    expect(applyCounterDelta(start, -1, T0)).toBe(start)

    const atMax = makeState({ name: '今日组数', groups: COUNTER_COUNT_MAX })
    expect(applyCounterDelta(atMax, 1, T0)).toBe(atMax)

    const at3 = applyCounterDelta(start, 3, T0)
    expect(applyCounterDelta(at3, -1, T1)).toMatchObject({
      groups: 2,
      updatedAt: T1.toISOString(),
    })
    expect(applyCounterDelta(at3, 0, T1)).toBe(at3)
    expect(applyCounterDelta(at3, Number.NaN, T1)).toBe(at3)
    expect(applyCounterDelta(at3, 1.9, T1).groups).toBe(4)
    expect(start.groups).toBe(0)
  })

  it('清零保留名称、每组箭数与历史记录并更新时间', () => {
    const record = makeRecord()
    const state = makeState({
      name: '命中数',
      groups: 8,
      updatedAt: T0.toISOString(),
      arrowsPerEnd: 8,
      records: [record],
    })
    expect(resetCounter(state, T1)).toEqual({
      ...state,
      groups: 0,
      updatedAt: T1.toISOString(),
    })

    const empty = makeState({ name: '命中数', groups: 0, updatedAt: '' })
    expect(resetCounter(empty, T1)).toEqual({
      ...empty,
      groups: 0,
      updatedAt: T1.toISOString(),
    })

    const alreadyReset = resetCounter(state, T1)
    expect(resetCounter(alreadyReset, T0)).toBe(alreadyReset)
  })

  it('每组箭数只提供 6/8/10/12 四档，已去掉 3 箭/组并回退非法值', () => {
    expect(JSON.stringify(COUNTER_ARROWS_PER_END_OPTIONS)).toBe(JSON.stringify([6, 8, 10, 12]))
    expect(normalizeCounterArrowsPerEnd(undefined)).toBe(COUNTER_DEFAULT_ARROWS_PER_END)
    expect(normalizeCounterArrowsPerEnd(6)).toBe(6)
    expect(normalizeCounterArrowsPerEnd(8)).toBe(8)
    expect(normalizeCounterArrowsPerEnd(10)).toBe(10)
    expect(normalizeCounterArrowsPerEnd(12)).toBe(12)
    expect(normalizeCounterArrowsPerEnd(3)).toBe(COUNTER_DEFAULT_ARROWS_PER_END)
    expect(normalizeCounterArrowsPerEnd(7)).toBe(COUNTER_DEFAULT_ARROWS_PER_END)
    expect(normalizeCounterArrowsPerEnd(0)).toBe(COUNTER_DEFAULT_ARROWS_PER_END)
    expect(normalizeCounterArrowsPerEnd(31)).toBe(COUNTER_DEFAULT_ARROWS_PER_END)
    const start = makeState()
    expect(setCounterArrowsPerEnd(start, 10)).toEqual({ ...start, arrowsPerEnd: 10 })
    expect(setCounterArrowsPerEnd(start, 6)).toBe(start)
    expect(setCounterArrowsPerEnd(start, 3)).toBe(start)
  })

  it('按组数与每组箭数换算箭支数', () => {
    expect(computeCounterVolume(0, 6)).toEqual({
      groups: 0,
      arrowsPerEnd: 6,
      arrows: 0,
    })
    expect(computeCounterVolume(2, 6)).toEqual({
      groups: 2,
      arrowsPerEnd: 6,
      arrows: 12,
    })
    expect(computeCounterVolume(3, 8)).toEqual({
      groups: 3,
      arrowsPerEnd: 8,
      arrows: 24,
    })
    expect(computeCounterVolume(-3, 8).groups).toBe(0)
    expect(computeCounterVolume(-3, 8).arrows).toBe(0)
    expect(computeCounterVolume(100000, 10).groups).toBe(COUNTER_COUNT_MAX)
    expect(computeCounterVolume(2, 3).arrowsPerEnd).toBe(COUNTER_DEFAULT_ARROWS_PER_END)
  })

  it('手动保存当前组数为训练量记录并清零，组数为 0 时不产生记录', () => {
    const state = makeState({
      name: '晨练',
      groups: 3,
      updatedAt: T0.toISOString(),
      arrowsPerEnd: 8,
    })
    const saved = saveCounterRecord(state, { id: 'rec-1', now: T1 })
    expect(saved.record).toEqual({
      id: 'rec-1',
      name: '晨练',
      groups: 3,
      arrowsPerEnd: 8,
      savedAt: T1.toISOString(),
    })
    expect(saved.state).toEqual({
      ...state,
      groups: 0,
      updatedAt: T1.toISOString(),
      records: [saved.record],
    })

    const empty = makeState({ groups: 0, updatedAt: T0.toISOString() })
    const skipped = saveCounterRecord(empty, { id: 'rec-x', now: T1 })
    expect(skipped.record).toBeNull()
    expect(skipped.state).toBe(empty)
  })

  it('手动保存记录最新在前，并限制最多保留条数', () => {
    let state = makeState({ groups: 1, arrowsPerEnd: 10 })
    for (let i = 0; i < COUNTER_RECORD_MAX + 2; i += 1) {
      const result = saveCounterRecord(
        { ...state, groups: i + 1 },
        { id: `rec-${i}`, now: new Date(T0.getTime() + i * 1000) },
      )
      state = result.state
    }
    expect(state.records).toHaveLength(COUNTER_RECORD_MAX)
    expect(state.records[0].id).toBe(`rec-${COUNTER_RECORD_MAX + 1}`)
    expect(state.records[COUNTER_RECORD_MAX - 1].id).toBe('rec-2')
    expect(state.groups).toBe(0)
  })

  it('删除指定记录，保留其余记录', () => {
    const a = makeRecord({ id: 'a' })
    const b = makeRecord({ id: 'b' })
    const state = makeState({ records: [a, b] })
    const next = removeCounterRecord(state, 'a')
    expect(next.records).toEqual([b])
    expect(removeCounterRecord(state, 'missing')).toBe(state)
  })

  it('汇总已保存记录的组数与箭支数（各记录按保存时的每组箭数换算）', () => {
    const records = [
      makeRecord({ id: 'a', groups: 2, arrowsPerEnd: 6 }),
      makeRecord({ id: 'b', groups: 2, arrowsPerEnd: 6 }),
      makeRecord({ id: 'c', groups: 2, arrowsPerEnd: 8, savedAt: T1.toISOString() }),
    ]
    expect(summarizeCounterRecords(records)).toEqual({
      recordCount: 3,
      totalGroups: 6,
      totalArrows: 40,
      latestSavedAt: T1.toISOString(),
    })
    expect(summarizeCounterRecords([])).toEqual({
      recordCount: 0,
      totalGroups: 0,
      totalArrows: 0,
      latestSavedAt: '',
    })
  })

  it('规整本地存储数据：非法字段回退，负数与小数修正，名称去空白并截断', () => {
    expect(normalizeCounter(null)).toEqual(createDefaultCounter())
    expect(normalizeCounter({ name: '   ', groups: -5, updatedAt: 123 })).toEqual({
      name: COUNTER_DEFAULT_NAME,
      groups: 0,
      updatedAt: '',
      arrowsPerEnd: COUNTER_DEFAULT_ARROWS_PER_END,
      records: [],
    })
    expect(
      normalizeCounter({
        name: '  今日组数  ',
        groups: 12.9,
        updatedAt: T0.toISOString(),
        arrowsPerEnd: 10,
        records: [
          { id: 'r1', name: ' 晨练 ', groups: 3, arrowsPerEnd: 10, savedAt: T0.toISOString() },
          { id: 'r1', name: '重复', groups: 5, arrowsPerEnd: 6, savedAt: T1.toISOString() },
          { id: 'zero', groups: 0, arrowsPerEnd: 6, savedAt: T1.toISOString() },
          null,
          { id: 'r2', name: '', groups: 7.8, arrowsPerEnd: 99, savedAt: 12 },
        ],
      }),
    ).toEqual({
      name: '今日组数',
      groups: 12,
      updatedAt: T0.toISOString(),
      arrowsPerEnd: 10,
      records: [
        { id: 'r1', name: '晨练', groups: 3, arrowsPerEnd: 10, savedAt: T0.toISOString() },
        {
          id: 'r2',
          name: COUNTER_DEFAULT_NAME,
          groups: 7,
          arrowsPerEnd: COUNTER_DEFAULT_ARROWS_PER_END,
          savedAt: '',
        },
      ],
    })
    expect(normalizeCounter({ groups: 'abc' }).groups).toBe(0)
    expect(normalizeCounter({ groups: 1e9 }).groups).toBe(COUNTER_COUNT_MAX)
    expect(normalizeCounterName('长'.repeat(50))).toHaveLength(COUNTER_NAME_MAX)
    expect(normalizeCounterName(undefined)).toBe(COUNTER_DEFAULT_NAME)
  })

  it('兼容迁移旧版以箭计数的持久化数据：按完整组折算，不足一组不计', () => {
    const migrated = normalizeCounter({
      name: '旧版计数',
      count: 14,
      arrowsPerEnd: 6,
      updatedAt: T0.toISOString(),
      records: [
        { id: 'old-1', name: '旧轮次', count: 14, arrowsPerEnd: 6, savedAt: T0.toISOString() },
        { id: 'old-2', name: '不足一组', count: 5, arrowsPerEnd: 6, savedAt: T1.toISOString() },
      ],
    })
    expect(migrated.groups).toBe(2)
    expect(migrated.arrowsPerEnd).toBe(6)
    expect(migrated.records).toEqual([
      { id: 'old-1', name: '旧轮次', groups: 2, arrowsPerEnd: 6, savedAt: T0.toISOString() },
    ])

    const legacyThree = normalizeCounter({
      name: '旧版三箭组',
      count: 12,
      arrowsPerEnd: 3,
    })
    expect(legacyThree.arrowsPerEnd).toBe(COUNTER_DEFAULT_ARROWS_PER_END)
    expect(legacyThree.groups).toBe(2)
  })
})
