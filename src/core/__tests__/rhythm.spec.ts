import { describe, expect, it } from 'vitest'
import {
  adjustRhythmBetweenSeconds,
  adjustRhythmPhaseSecond,
  buildRhythmCycleTimeline,
  buildRhythmPhaseTimeline,
  createDefaultRhythmSettings,
  describeRhythmSettings,
  formatRhythmClock,
  getRhythmActionTotalSeconds,
  getRhythmCycleTotalSeconds,
  getRhythmIntervalCycleTotalSeconds,
  getRhythmLoopCycleTotalSeconds,
  getRhythmPhaseCue,
  getRhythmPhasePresetSeconds,
  getRhythmPhaseTotalSeconds,
  locateRhythmInterval,
  locateRhythmPhase,
  normalizeRhythmBetweenSeconds,
  normalizeRhythmIntervalSeconds,
  normalizeRhythmPhaseSecond,
  normalizeRhythmPhaseSeconds,
  normalizeRhythmRestSeconds,
  normalizeRhythmSettings,
  RHYTHM_INTERVAL_PRESETS,
  RHYTHM_PHASE_DEFS,
  RHYTHM_PHASE_PRESETS,
  RHYTHM_REST_PRESETS,
  selectRhythmIntervalPreset,
  selectRhythmPhasePreset,
  selectRhythmRestPreset,
  setRhythmBetweenSeconds,
  setRhythmIntervalSeconds,
  setRhythmMode,
  setRhythmPhaseSecond,
  setRhythmRestSeconds,
  setRhythmSoundEnabled,
  type RhythmSettings,
} from '../rhythm'

function makeSettings(overrides: Partial<RhythmSettings> = {}): RhythmSettings {
  return { ...createDefaultRhythmSettings(), ...overrides }
}

describe('节奏训练核心逻辑', () => {
  it('默认设置为固定节拍 12 秒、标准分阶段、休息 2 分钟、提示音开启', () => {
    expect(createDefaultRhythmSettings()).toEqual({
      mode: 'interval',
      intervalPresetId: 'standard',
      intervalSec: 12,
      phasePresetId: 'standard',
      phaseSeconds: [3, 2, 3, 3, 1, 2],
      betweenSec: 6,
      restPresetId: 'two',
      restSec: 120,
      soundEnabled: true,
    })
  })

  it('提供三档固定节拍、三套分阶段、三档休息预设与六个阶段名称', () => {
    expect(RHYTHM_INTERVAL_PRESETS.map((item) => [item.id, item.seconds])).toEqual([
      ['quick', 8],
      ['standard', 12],
      ['slow', 20],
    ])
    expect(RHYTHM_PHASE_PRESETS.map((item) => [item.id, item.label, item.seconds.join(',')])).toEqual([
      ['fast', '快节奏', '2,1,2,2,1,1'],
      ['standard', '标准', '3,2,3,3,1,2'],
      ['steady', '稳节奏', '4,2,4,4,1,3'],
    ])
    expect(RHYTHM_REST_PRESETS.map((item) => [item.id, item.seconds])).toEqual([
      ['one', 60],
      ['two', 120],
      ['three', 180],
    ])
    expect(RHYTHM_PHASE_DEFS.map((item) => item.name)).toEqual(['准备', '举弓', '拉满', '瞄准', '松手', '跟随'])
    expect(getRhythmPhasePresetSeconds('fast')).toEqual([2, 1, 2, 2, 1, 1])
    // 返回副本，修改不影响预设常量
    const copy = getRhythmPhasePresetSeconds('standard')
    copy[0] = 99
    expect(RHYTHM_PHASE_PRESETS[1].seconds[0]).toBe(3)
  })

  it('规整秒数：限制上下限、小数四舍五入、非法值回退', () => {
    expect(normalizeRhythmIntervalSeconds(1)).toBe(3)
    expect(normalizeRhythmIntervalSeconds(61)).toBe(60)
    expect(normalizeRhythmIntervalSeconds(12.6)).toBe(13)
    expect(normalizeRhythmIntervalSeconds('20')).toBe(12)
    expect(normalizeRhythmIntervalSeconds(Number.NaN, 15)).toBe(15)

    expect(normalizeRhythmPhaseSecond(0)).toBe(1)
    expect(normalizeRhythmPhaseSecond(16)).toBe(15)
    expect(normalizeRhythmPhaseSecond(undefined, 4)).toBe(4)

    expect(normalizeRhythmBetweenSeconds(0)).toBe(0)
    expect(normalizeRhythmBetweenSeconds(-5)).toBe(0)
    expect(normalizeRhythmBetweenSeconds(30)).toBe(30)
    expect(normalizeRhythmBetweenSeconds(60)).toBe(60)
    expect(normalizeRhythmBetweenSeconds(61)).toBe(60)
    expect(normalizeRhythmBetweenSeconds(8.6)).toBe(9)
    expect(normalizeRhythmBetweenSeconds('12')).toBe(6)
    expect(normalizeRhythmBetweenSeconds(undefined, 10)).toBe(10)

    expect(normalizeRhythmRestSeconds(5)).toBe(15)
    expect(normalizeRhythmRestSeconds(999)).toBe(600)
    expect(normalizeRhythmRestSeconds(180)).toBe(180)
    expect(normalizeRhythmRestSeconds(null, 90)).toBe(90)

    expect(normalizeRhythmPhaseSeconds([0, 2, 99, 3, 1, 2])).toEqual([1, 2, 15, 3, 1, 2])
    expect(normalizeRhythmPhaseSeconds('bad')).toEqual([3, 2, 3, 3, 1, 2])
    expect(normalizeRhythmPhaseSeconds([1, 1], [4, 4, 4, 4, 4, 4])).toEqual([1, 1, 4, 4, 4, 4])
  })

  it('规整持久化设置：合法预设强制使用预设秒数，非法字段回退默认值', () => {
    expect(normalizeRhythmSettings(null)).toEqual(createDefaultRhythmSettings())
    expect(normalizeRhythmSettings('bad')).toEqual(createDefaultRhythmSettings())

    expect(
      normalizeRhythmSettings({
        mode: 'phases',
        intervalPresetId: 'quick',
        intervalSec: 50,
        phasePresetId: 'fast',
        phaseSeconds: [9, 9, 9, 9, 9, 9],
        restPresetId: 'three',
        restSec: 5,
        soundEnabled: false,
      }),
    ).toEqual({
      mode: 'phases',
      intervalPresetId: 'quick',
      intervalSec: 8,
      phasePresetId: 'fast',
      phaseSeconds: [2, 1, 2, 2, 1, 1],
      betweenSec: 6,
      restPresetId: 'three',
      restSec: 180,
      soundEnabled: false,
    })

    const custom = normalizeRhythmSettings({
      mode: 'rest',
      intervalPresetId: 'custom',
      intervalSec: 999,
      phasePresetId: 'custom',
      phaseSeconds: [0, 20, 5, 5, 1, 1],
      betweenSec: 99,
      restPresetId: 'custom',
      restSec: 2,
    })
    expect(custom.mode).toBe('rest')
    expect(custom.intervalPresetId).toBe('custom')
    expect(custom.intervalSec).toBe(60)
    expect(custom.phasePresetId).toBe('custom')
    expect(custom.phaseSeconds).toEqual([1, 15, 5, 5, 1, 1])
    expect(custom.betweenSec).toBe(60)
    expect(custom.restPresetId).toBe('custom')
    expect(custom.restSec).toBe(15)
    expect(custom.soundEnabled).toBe(true)

    // 缺少 preset id 时按秒数匹配预设；匹配不到则视为自定义
    const inferred = normalizeRhythmSettings({
      mode: 'unknown',
      intervalSec: 20,
      phaseSeconds: [2, 1, 2, 2, 1, 1],
      betweenSec: 12,
      restSec: 180,
    })
    expect(inferred.mode).toBe('interval')
    expect(inferred.intervalPresetId).toBe('slow')
    expect(inferred.intervalSec).toBe(20)
    expect(inferred.phasePresetId).toBe('fast')
    expect(inferred.phaseSeconds).toEqual([2, 1, 2, 2, 1, 1])
    expect(inferred.betweenSec).toBe(12)
    expect(inferred.restPresetId).toBe('three')
    expect(inferred.restSec).toBe(180)

    const inferredCustom = normalizeRhythmSettings({
      intervalSec: 33,
      phaseSeconds: [1, 1, 1, 1, 1, 2],
      restSec: 45,
    })
    expect(inferredCustom.intervalPresetId).toBe('custom')
    expect(inferredCustom.intervalSec).toBe(33)
    expect(inferredCustom.phasePresetId).toBe('custom')
    expect(inferredCustom.phaseSeconds).toEqual([1, 1, 1, 1, 1, 2])
    expect(inferredCustom.betweenSec).toBe(6)
    expect(inferredCustom.restPresetId).toBe('custom')
    expect(inferredCustom.restSec).toBe(45)
  })

  it('切换模式与预设：相同值返回原对象，自定义保留当前秒数', () => {
    const base = createDefaultRhythmSettings()
    expect(setRhythmMode(base, 'interval')).toBe(base)
    const phases = setRhythmMode(base, 'phases')
    expect(phases.mode).toBe('phases')
    expect(setRhythmMode(phases, 'rest').mode).toBe('rest')

    const quick = selectRhythmIntervalPreset(base, 'quick')
    expect(quick.intervalPresetId).toBe('quick')
    expect(quick.intervalSec).toBe(8)
    expect(selectRhythmIntervalPreset(quick, 'quick')).toBe(quick)
    const intervalCustom = selectRhythmIntervalPreset(quick, 'custom')
    expect(intervalCustom.intervalPresetId).toBe('custom')
    expect(intervalCustom.intervalSec).toBe(8)
    expect(selectRhythmIntervalPreset(intervalCustom, 'custom')).toBe(intervalCustom)

    const fast = selectRhythmPhasePreset(base, 'fast')
    expect(fast.phasePresetId).toBe('fast')
    expect(fast.phaseSeconds).toEqual([2, 1, 2, 2, 1, 1])
    const fastCopy = fast.phaseSeconds
    fastCopy[0] = 9
    expect(fast.phaseSeconds[0]).toBe(9)
    const phaseCustom = selectRhythmPhasePreset(fast, 'custom')
    expect(phaseCustom.phasePresetId).toBe('custom')
    expect(phaseCustom.phaseSeconds).toEqual([9, 1, 2, 2, 1, 1])
    expect(selectRhythmPhasePreset(phaseCustom, 'custom')).toBe(phaseCustom)
    const steady = selectRhythmPhasePreset(base, 'steady')
    expect(steady.phaseSeconds).toEqual([4, 2, 4, 4, 1, 3])

    const oneMin = selectRhythmRestPreset(base, 'one')
    expect(oneMin.restPresetId).toBe('one')
    expect(oneMin.restSec).toBe(60)
    expect(selectRhythmRestPreset(oneMin, 'one')).toBe(oneMin)
    const restCustom = selectRhythmRestPreset(oneMin, 'custom')
    expect(restCustom.restPresetId).toBe('custom')
    expect(restCustom.restSec).toBe(60)

    expect(setRhythmSoundEnabled(base, true)).toBe(base)
    expect(setRhythmSoundEnabled(base, false).soundEnabled).toBe(false)
  })

  it('修改自定义秒数与分阶段单段秒数：自动切到自定义并限制范围', () => {
    const base = createDefaultRhythmSettings()
    const customInterval = setRhythmIntervalSeconds(base, 30)
    expect(customInterval.intervalPresetId).toBe('custom')
    expect(customInterval.intervalSec).toBe(30)
    expect(setRhythmIntervalSeconds(customInterval, 30)).toBe(customInterval)
    expect(setRhythmIntervalSeconds(customInterval, 1).intervalSec).toBe(3)
    expect(setRhythmIntervalSeconds(customInterval, 999).intervalSec).toBe(60)
    expect(setRhythmIntervalSeconds(customInterval, 12.6).intervalSec).toBe(13)

    const customRest = setRhythmRestSeconds(base, 300)
    expect(customRest.restPresetId).toBe('custom')
    expect(customRest.restSec).toBe(300)
    expect(setRhythmRestSeconds(customRest, 300)).toBe(customRest)
    expect(setRhythmRestSeconds(customRest, 10).restSec).toBe(15)
    expect(setRhythmRestSeconds(customRest, 1000).restSec).toBe(600)

    const customPhase = setRhythmPhaseSecond(base, 1, 5)
    expect(customPhase.phasePresetId).toBe('custom')
    expect(customPhase.phaseSeconds).toEqual([3, 5, 3, 3, 1, 2])
    expect(setRhythmPhaseSecond(customPhase, 1, 5)).toBe(customPhase)
    expect(setRhythmPhaseSecond(customPhase, 0, 0).phaseSeconds[0]).toBe(1)
    expect(setRhythmPhaseSecond(customPhase, 0, 99).phaseSeconds[0]).toBe(15)
    expect(setRhythmPhaseSecond(customPhase, 9, 5)).toBe(customPhase)
    expect(setRhythmPhaseSecond(customPhase, -1, 5)).toBe(customPhase)
    expect(setRhythmPhaseSecond(customPhase, 1.5, 5)).toBe(customPhase)

    const adjusted = adjustRhythmPhaseSecond(customPhase, 2, -2)
    expect(adjusted.phasePresetId).toBe('custom')
    expect(adjusted.phaseSeconds[2]).toBe(1)
    expect(adjustRhythmPhaseSecond(adjusted, 2, -5).phaseSeconds[2]).toBe(1)
    expect(adjustRhythmPhaseSecond(adjusted, 2, 20).phaseSeconds[2]).toBe(15)
    expect(adjustRhythmPhaseSecond(adjusted, 2, Number.NaN)).toBe(adjusted)
    expect(adjustRhythmPhaseSecond(adjusted, 99, 1)).toBe(adjusted)

    const betweenMore = setRhythmBetweenSeconds(base, 9)
    expect(betweenMore.betweenSec).toBe(9)
    expect(betweenMore.phasePresetId).toBe('standard')
    expect(setRhythmBetweenSeconds(betweenMore, 9)).toBe(betweenMore)
    expect(setRhythmBetweenSeconds(betweenMore, 99).betweenSec).toBe(60)
    expect(setRhythmBetweenSeconds(betweenMore, -3).betweenSec).toBe(0)
    const adjustedBetween = adjustRhythmBetweenSeconds(betweenMore, 2)
    expect(adjustedBetween.betweenSec).toBe(11)
    expect(adjustRhythmBetweenSeconds(adjustedBetween, -99).betweenSec).toBe(0)
    expect(adjustRhythmBetweenSeconds(adjustedBetween, Number.NaN)).toBe(adjustedBetween)
  })

  it('构建分阶段时间轴：首轮准备、射箭动作过程与恢复休息', () => {
    const phaseTimeline = buildRhythmPhaseTimeline([3, 2, 3, 3, 1, 2])
    expect(
      phaseTimeline.map((item) => [item.id, item.name, item.seconds, item.startMs, item.endMs]),
    ).toEqual([
      ['prepare', '准备', 3, 0, 3000],
      ['draw', '举弓', 2, 3000, 5000],
      ['full', '拉满', 3, 5000, 8000],
      ['aim', '瞄准', 3, 8000, 11000],
      ['release', '松手', 1, 11000, 12000],
      ['follow', '跟随', 2, 12000, 14000],
    ])
    expect(getRhythmPhaseTotalSeconds([3, 2, 3, 3, 1, 2])).toBe(14)
    expect(getRhythmPhaseTotalSeconds('bad')).toBe(14)
    expect(getRhythmPhaseTotalSeconds([0, 99, 1, 1, 1, 1])).toBe(20)
    expect(getRhythmActionTotalSeconds([3, 2, 3, 3, 1, 2])).toBe(11)
    expect(getRhythmActionTotalSeconds('bad')).toBe(11)

    const timeline = buildRhythmCycleTimeline([3, 2, 3, 3, 1, 2], 6)
    expect(
      timeline.map((item) => [
        item.id,
        item.name,
        item.kind,
        item.seconds,
        item.startMs,
        item.endMs,
        Boolean(item.firstOnly),
      ]),
    ).toEqual([
      ['prepare', '准备', 'prepare', 3, 0, 3000, true],
      ['draw', '举弓', 'action', 2, 3000, 5000, false],
      ['full', '拉满', 'action', 3, 5000, 8000, false],
      ['aim', '瞄准', 'action', 3, 8000, 11000, false],
      ['release', '松手', 'action', 1, 11000, 12000, false],
      ['follow', '跟随', 'action', 2, 12000, 14000, false],
      ['between', '恢复休息', 'between', 6, 14000, 20000, false],
    ])
    expect(buildRhythmCycleTimeline([3, 2, 3, 3, 1, 2], 0).length).toBe(6)
    expect(getRhythmCycleTotalSeconds([3, 2, 3, 3, 1, 2], 6)).toBe(20)
    expect(getRhythmCycleTotalSeconds([3, 2, 3, 3, 1, 2], 0)).toBe(14)
    expect(getRhythmCycleTotalSeconds([3, 2, 3, 3, 1, 2], 99)).toBe(74)
    expect(getRhythmLoopCycleTotalSeconds([3, 2, 3, 3, 1, 2], 6)).toBe(17)
    expect(getRhythmLoopCycleTotalSeconds([3, 2, 3, 3, 1, 2], 0)).toBe(11)
    expect(getRhythmIntervalCycleTotalSeconds(12, 6)).toBe(18)
    expect(getRhythmIntervalCycleTotalSeconds(12, 0)).toBe(12)
  })

  it('按毫秒定位首轮与后续循环阶段：只有第一轮包含准备', () => {
    const timeline = buildRhythmCycleTimeline([3, 2, 3, 3, 1, 2], 6)
    expect(locateRhythmPhase(timeline, 0)).toMatchObject({
      index: 0,
      id: 'prepare',
      name: '准备',
      kind: 'prepare',
      cycle: 0,
      elapsedMs: 0,
      durationMs: 3000,
      remainingMs: 3000,
      cycleRemainingMs: 20000,
    })
    expect(locateRhythmPhase(timeline, 2999)).toMatchObject({ index: 0, remainingMs: 1 })
    expect(locateRhythmPhase(timeline, 3000)).toMatchObject({
      index: 1,
      id: 'draw',
      kind: 'action',
      elapsedMs: 0,
      durationMs: 2000,
      remainingMs: 2000,
      cycleRemainingMs: 17000,
    })
    expect(locateRhythmPhase(timeline, 7999)).toMatchObject({ index: 2, id: 'full', remainingMs: 1 })
    expect(locateRhythmPhase(timeline, 8000)).toMatchObject({ index: 3, id: 'aim' })
    expect(locateRhythmPhase(timeline, 11000)).toMatchObject({ index: 4, id: 'release', durationMs: 1000 })
    expect(locateRhythmPhase(timeline, 12000)).toMatchObject({ index: 5, id: 'follow', durationMs: 2000 })
    expect(locateRhythmPhase(timeline, 14000)).toMatchObject({
      index: 6,
      id: 'between',
      name: '恢复休息',
      kind: 'between',
      cycle: 0,
      elapsedMs: 0,
      durationMs: 6000,
      remainingMs: 6000,
      cycleRemainingMs: 6000,
    })
    expect(locateRhythmPhase(timeline, 17000)).toMatchObject({
      id: 'between',
      kind: 'between',
      elapsedMs: 3000,
      remainingMs: 3000,
      cycleRemainingMs: 3000,
    })
    expect(locateRhythmPhase(timeline, 19999)).toMatchObject({ id: 'between', remainingMs: 1 })

    // 第 2 轮直接进入举弓（动作过程），不再重复首轮准备；循环时长为 11 + 6 = 17 秒。
    expect(locateRhythmPhase(timeline, 20000)).toMatchObject({
      index: 1,
      id: 'draw',
      kind: 'action',
      cycle: 1,
      elapsedMs: 0,
      remainingMs: 2000,
      cycleRemainingMs: 17000,
    })
    expect(locateRhythmPhase(timeline, 21500)).toMatchObject({
      index: 1,
      id: 'draw',
      cycle: 1,
      elapsedMs: 1500,
      remainingMs: 500,
      cycleRemainingMs: 15500,
    })
    expect(locateRhythmPhase(timeline, 23500)).toMatchObject({
      index: 2,
      id: 'full',
      cycle: 1,
      elapsedMs: 1500,
      remainingMs: 1500,
      cycleRemainingMs: 13500,
    })
    expect(locateRhythmPhase(timeline, 37000)).toMatchObject({
      index: 1,
      id: 'draw',
      kind: 'action',
      cycle: 2,
      elapsedMs: 0,
      remainingMs: 2000,
      cycleRemainingMs: 17000,
    })
    expect(locateRhythmPhase(timeline, 36000)).toMatchObject({
      id: 'between',
      kind: 'between',
      cycle: 1,
      elapsedMs: 5000,
      remainingMs: 1000,
      cycleRemainingMs: 1000,
    })
    expect(locateRhythmPhase(timeline, -100)).toMatchObject({ index: 0, cycle: 0, elapsedMs: 0 })
    expect(locateRhythmPhase(timeline, Number.NaN)).toMatchObject({ index: 0, cycle: 0 })
    expect(locateRhythmPhase([], 0)).toMatchObject({ id: 'prepare', durationMs: 1 })

    // 恢复休息为 0 时紧跟跟随进入下一轮举弓，循环时长为 11 秒
    const noBetween = buildRhythmCycleTimeline([3, 2, 3, 3, 1, 2], 0)
    expect(locateRhythmPhase(noBetween, 13999)).toMatchObject({ id: 'follow', remainingMs: 1 })
    expect(locateRhythmPhase(noBetween, 14000)).toMatchObject({
      index: 1,
      id: 'draw',
      kind: 'action',
      cycle: 1,
      remainingMs: 2000,
      cycleRemainingMs: 11000,
    })
  })

  it('固定节拍按动作过程与恢复休息定位当前阶段与循环', () => {
    expect(locateRhythmInterval(12, 6, 0)).toMatchObject({
      kind: 'action',
      cycle: 0,
      elapsedMs: 0,
      durationMs: 12000,
      remainingMs: 12000,
      cycleRemainingMs: 18000,
    })
    expect(locateRhythmInterval(12, 6, 11999)).toMatchObject({
      kind: 'action',
      remainingMs: 1,
      cycleRemainingMs: 6001,
    })
    expect(locateRhythmInterval(12, 6, 12000)).toMatchObject({
      kind: 'between',
      cycle: 0,
      elapsedMs: 0,
      durationMs: 6000,
      remainingMs: 6000,
      cycleRemainingMs: 6000,
    })
    expect(locateRhythmInterval(12, 6, 17999)).toMatchObject({ kind: 'between', remainingMs: 1 })
    expect(locateRhythmInterval(12, 6, 18000)).toMatchObject({
      kind: 'action',
      cycle: 1,
      elapsedMs: 0,
      remainingMs: 12000,
      cycleRemainingMs: 18000,
    })
    // 恢复休息为 0 时整轮都是动作过程
    expect(locateRhythmInterval(12, 0, 12000)).toMatchObject({
      kind: 'action',
      cycle: 1,
      elapsedMs: 0,
      remainingMs: 12000,
    })
    expect(locateRhythmInterval(12, 6, -500)).toMatchObject({ kind: 'action', cycle: 0 })
    expect(locateRhythmInterval(12, 6, Number.NaN)).toMatchObject({ kind: 'action', cycle: 0 })
  })

  it('阶段提示类型、时间格式化与方案摘要', () => {
    expect(getRhythmPhaseCue('release')).toBe('release')
    expect(getRhythmPhaseCue('between')).toBe('rest')
    expect(getRhythmPhaseCue('prepare')).toBe('phase')
    expect(getRhythmPhaseCue('aim')).toBe('phase')

    expect(formatRhythmClock(0)).toBe('00:00')
    expect(formatRhythmClock(9.2)).toBe('00:10')
    expect(formatRhythmClock(60)).toBe('01:00')
    expect(formatRhythmClock(125)).toBe('02:05')
    expect(formatRhythmClock(600)).toBe('10:00')
    expect(formatRhythmClock(-5)).toBe('00:00')
    expect(formatRhythmClock(Number.NaN)).toBe('00:00')

    expect(describeRhythmSettings(makeSettings())).toBe('固定节拍 · 动作 12 秒 / 恢复 6 秒')
    expect(describeRhythmSettings(makeSettings({ betweenSec: 0 }))).toBe('固定节拍 · 每 12 秒一拍')
    expect(describeRhythmSettings(makeSettings({ mode: 'phases' }))).toBe('分阶段节奏 · 每箭 17 秒')
    expect(
      describeRhythmSettings(
        makeSettings({ mode: 'phases', phaseSeconds: [2, 1, 2, 2, 1, 1], betweenSec: 0 }),
      ),
    ).toBe('分阶段节奏 · 每箭 7 秒')
    expect(
      describeRhythmSettings(
        makeSettings({ mode: 'phases', phaseSeconds: [2, 1, 2, 2, 1, 1], betweenSec: 4 }),
      ),
    ).toBe('分阶段节奏 · 每箭 11 秒')
    expect(describeRhythmSettings(makeSettings({ mode: 'rest', restSec: 180 }))).toBe('组间休息 · 03:00')
  })
})
