import { describe, expect, it } from 'vitest'
import {
  MATCH_LIMITS,
  buildMatchSessionConfig,
  buildRankInfo,
  canJoinMatchAt,
  canSubmitMatchAt,
  compareScoreSummaries,
  describeRankGap,
  formatCountdown,
  getLeaderboardModeName,
  getPhotoPolicyName,
  graceEndsAt,
  normalizeInvalidReason,
  normalizeJoinInput,
  normalizeMatchCreateInput,
  normalizeSubmittedEnds,
  rankScorecards,
  resolveMatchPhase,
  summarizeArrows,
  type MatchCreateInput,
  type ScorecardSummary,
} from '../match'
import type { Arrow } from '../types'

const NOW = '2026-12-28T08:00:00.000Z'
const START = '2026-12-28T09:00:00.000Z'
const CLOSE = '2026-12-28T10:00:00.000Z'

function makeInput(overrides: Partial<MatchCreateInput> = {}): MatchCreateInput {
  return {
    title: '  元旦线上排位赛  ',
    description: '  线上异步射箭比赛  ',
    hostName: '  城南箭馆  ',
    config: {
      bowType: 'recurve',
      distanceM: 70,
      faceId: 'wa122',
      arrowsPerEnd: 6,
      endsCount: 2,
    },
    startsAt: START,
    closesAt: CLOSE,
    participantLimit: 20,
    leaderboardMode: 'immediate',
    photoPolicy: 'none',
    ...overrides,
  }
}

function summaryOf(totalScore: number, xCount: number, tenCount: number, ring9: number): ScorecardSummary {
  const ringCounts = Array.from({ length: 11 }, () => 0)
  ringCounts[9] = ring9
  return {
    totalScore,
    xCount,
    tenCount,
    missCount: 0,
    ringCounts,
  }
}

describe('线上赛创建校验', () => {
  it('规整文本与时间并输出标准 ISO', () => {
    const result = normalizeMatchCreateInput(makeInput(), NOW)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.title).toBe('元旦线上排位赛')
    expect(result.value.description).toBe('线上异步射箭比赛')
    expect(result.value.hostName).toBe('城南箭馆')
    expect(result.value.startsAt).toBe(START)
    expect(result.value.closesAt).toBe(CLOSE)
    expect(result.value.config).toEqual({
      bowType: 'recurve',
      distanceM: 70,
      faceId: 'wa122',
      arrowsPerEnd: 6,
      endsCount: 2,
    })
  })

  it('允许未开赛创建与默认关闭描述', () => {
    const result = normalizeMatchCreateInput(
      makeInput({ startsAt: '2026-12-28T08:30:00.000Z', description: undefined }),
      NOW,
    )
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value.description).toBe('')
  })

  it('校验标题、主办方、简介长度与人数上限', () => {
    expect(normalizeMatchCreateInput(makeInput({ title: 'a' }), NOW).ok).toBe(false)
    expect(normalizeMatchCreateInput(makeInput({ title: 'x'.repeat(MATCH_LIMITS.titleMax + 1) }), NOW).ok).toBe(false)
    expect(normalizeMatchCreateInput(makeInput({ hostName: '' }), NOW).ok).toBe(false)
    expect(
      normalizeMatchCreateInput(makeInput({ description: 'd'.repeat(MATCH_LIMITS.descriptionMax + 1) }), NOW).ok,
    ).toBe(false)
    expect(normalizeMatchCreateInput(makeInput({ participantLimit: 1 }), NOW).ok).toBe(false)
    expect(normalizeMatchCreateInput(makeInput({ participantLimit: 201 }), NOW).ok).toBe(false)
    expect(normalizeMatchCreateInput(makeInput({ participantLimit: 2.5 }), NOW).ok).toBe(false)
    expect(normalizeMatchCreateInput(makeInput({ leaderboardMode: 'weird' as never }), NOW).ok).toBe(false)
    expect(normalizeMatchCreateInput(makeInput({ photoPolicy: 'weird' as never }), NOW).ok).toBe(false)
  })

  it('校验项目配置与时间窗口', () => {
    expect(
      normalizeMatchCreateInput(makeInput({ config: { ...makeInput().config, faceId: 'wa80-6', arrowsPerEnd: 6 } }), NOW).ok,
    ).toBe(true)
    expect(normalizeMatchCreateInput(makeInput({ config: { ...makeInput().config, distanceM: 0 } }), NOW).ok).toBe(false)
    expect(normalizeMatchCreateInput(makeInput({ config: { ...makeInput().config, bowType: 'bad' as never } }), NOW).ok).toBe(false)
    expect(normalizeMatchCreateInput(makeInput({ closesAt: START }), NOW).ok).toBe(false)
    expect(normalizeMatchCreateInput(makeInput({ closesAt: '2026-12-28T07:00:00.000Z' }), NOW).ok).toBe(false)
    expect(normalizeMatchCreateInput(makeInput({ startsAt: 'bad' }), NOW).ok).toBe(false)
    const tooLongClose = new Date(Date.parse(START) + MATCH_LIMITS.durationMaxMs + 1000).toISOString()
    expect(normalizeMatchCreateInput(makeInput({ closesAt: tooLongClose }), NOW).ok).toBe(false)
  })
})

describe('比赛阶段与资格', () => {
  const base = { status: 'open' as const, startsAt: START, closesAt: CLOSE }

  it('按服务器时间推导未开赛、进行中、宽限、已截止阶段', () => {
    expect(resolveMatchPhase(base, '2026-12-28T08:59:59.000Z')).toBe('upcoming')
    expect(resolveMatchPhase(base, START)).toBe('open')
    expect(resolveMatchPhase(base, CLOSE)).toBe('grace')
    expect(resolveMatchPhase(base, CLOSE, 0)).toBe('closed')
    expect(resolveMatchPhase(base, CLOSE, 60_000)).toBe('grace')
    expect(resolveMatchPhase(base, '2026-12-28T10:00:59.000Z', 60_000)).toBe('grace')
    expect(resolveMatchPhase(base, '2026-12-28T10:01:00.000Z', 60_000)).toBe('closed')
    expect(resolveMatchPhase({ ...base, status: 'closed' }, '2026-12-28T10:05:00.000Z')).toBe('grace')
    expect(resolveMatchPhase({ ...base, status: 'closed' }, '2026-12-28T10:20:00.000Z')).toBe('closed')
    expect(resolveMatchPhase({ ...base, status: 'published' }, START)).toBe('published')
    expect(resolveMatchPhase({ ...base, status: 'cancelled' }, START)).toBe('cancelled')
  })

  it('提交资格：开始后可提交，宽限结束即不可提交，公布或取消不可提交', () => {
    expect(canSubmitMatchAt(base, '2026-12-28T08:59:59.000Z')).toBe(false)
    expect(canSubmitMatchAt(base, START)).toBe(true)
    expect(canSubmitMatchAt(base, CLOSE)).toBe(true)
    expect(canSubmitMatchAt(base, '2026-12-28T10:14:59.000Z')).toBe(true)
    expect(canSubmitMatchAt(base, '2026-12-28T10:15:00.000Z')).toBe(false)
    expect(canSubmitMatchAt(base, '2026-12-28T10:00:30.000Z', 30_000)).toBe(false)
    expect(canSubmitMatchAt({ ...base, status: 'closed' }, '2026-12-28T10:05:00.000Z')).toBe(true)
    expect(canSubmitMatchAt({ ...base, status: 'published' }, START)).toBe(false)
    expect(canSubmitMatchAt({ ...base, status: 'cancelled' }, START)).toBe(false)
  })

  it('加入资格：未开赛/进行中/宽限期可加入，满员或截止后不可加入', () => {
    expect(canJoinMatchAt(base, 0, 20, '2026-12-28T08:00:00.000Z')).toBe(true)
    expect(canJoinMatchAt(base, 19, 20, START)).toBe(true)
    expect(canJoinMatchAt(base, 20, 20, START)).toBe(false)
    expect(canJoinMatchAt(base, 0, 20, CLOSE)).toBe(true)
    expect(canJoinMatchAt(base, 0, 20, '2026-12-28T10:15:00.000Z')).toBe(false)
    expect(canJoinMatchAt({ ...base, status: 'published' }, 0, 20, START)).toBe(false)
    expect(canJoinMatchAt({ ...base, status: 'cancelled' }, 0, 20, START)).toBe(false)
  })

  it('graceEndsAt 可指定宽限时长', () => {
    expect(graceEndsAt(CLOSE)).toBe('2026-12-28T10:15:00.000Z')
    expect(graceEndsAt(CLOSE, 60_000)).toBe('2026-12-28T10:01:00.000Z')
  })
})

describe('成绩数据校验与汇总', () => {
  const setup = {
    bowType: 'recurve' as const,
    distanceM: 70,
    faceId: 'wa122' as const,
    arrowsPerEnd: 2,
    endsCount: 2,
  }

  it('接受符合配置的逐箭数据并只保留 value / isX', () => {
    const result = normalizeSubmittedEnds(
      [
        [
          { value: 10, isX: true, extra: 'ignored' },
          { value: 9, isX: false },
        ],
        [
          { value: 10, isX: false },
          { value: 0, isX: false },
        ],
      ],
      setup,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value).toEqual([
      [
        { value: 10, isX: true },
        { value: 9, isX: false },
      ],
      [
        { value: 10, isX: false },
        { value: 0, isX: false },
      ],
    ])
  })

  it('拒绝组数、箭数不符、空位、非法格式与不适用当前靶面的箭', () => {
    expect(normalizeSubmittedEnds(null, setup).ok).toBe(false)
    expect(normalizeSubmittedEnds([[{ value: 10, isX: false }]], setup).ok).toBe(false)
    expect(
      normalizeSubmittedEnds(
        [
          [{ value: 10, isX: false }],
          [{ value: 10, isX: false }],
        ],
        setup,
      ).ok,
    ).toBe(false)
    expect(
      normalizeSubmittedEnds(
        [
          [null, { value: 10, isX: false }],
          [{ value: 10, isX: false }, { value: 10, isX: false }],
        ],
        setup,
      ).ok,
    ).toBe(false)
    expect(
      normalizeSubmittedEnds(
        [
          [{ value: 10, isX: 'yes' }, { value: 10, isX: false }],
          [{ value: 10, isX: false }, { value: 10, isX: false }],
        ],
        setup,
      ).ok,
    ).toBe(false)
    expect(
      normalizeSubmittedEnds(
        [
          [{ value: 11, isX: false }, { value: 10, isX: false }],
          [{ value: 10, isX: false }, { value: 10, isX: false }],
        ],
        setup,
      ).ok,
    ).toBe(false)
    // wa80-6 半环靶不设 3 环及以下。
    expect(
      normalizeSubmittedEnds(
        [
          [{ value: 3, isX: false }],
          [{ value: 10, isX: false }],
        ],
        { ...setup, faceId: 'wa80-6', arrowsPerEnd: 1 },
      ).ok,
    ).toBe(false)
  })

  it('summarizeArrows 统计总分、X 数、10+ 数（含 X）、脱靶与环值分布', () => {
    const arrows: Arrow[][] = [
      [
        { value: 10, isX: true },
        { value: 10, isX: false },
      ],
      [
        { value: 9, isX: false },
        { value: 0, isX: false },
      ],
    ]
    const summary = summarizeArrows(arrows)
    expect(summary.totalScore).toBe(29)
    expect(summary.xCount).toBe(1)
    expect(summary.tenCount).toBe(2)
    expect(summary.missCount).toBe(1)
    expect(summary.ringCounts[10]).toBe(2)
    expect(summary.ringCounts[9]).toBe(1)
    expect(summary.ringCounts[0]).toBe(1)
    expect(summary.ringCounts.reduce((a, b) => a + b, 0)).toBe(4)
  })
})

describe('排名规则', () => {
  it('依次比较总环、X 数、10+ 数、9 环、8 环…', () => {
    const byTotal = summaryOf(100, 0, 2, 0)
    const byX = summaryOf(99, 5, 5, 0)
    const byTen = summaryOf(90, 1, 1, 0)
    const byNineA = summaryOf(90, 1, 1, 2)
    const byNineB = summaryOf(90, 1, 1, 1)
    expect(compareScoreSummaries(byTotal, byX)).toBeLessThan(0)
    expect(compareScoreSummaries(byX, byTen)).toBeLessThan(0)
    expect(compareScoreSummaries(byNineA, byNineB)).toBeLessThan(0)
    expect(compareScoreSummaries(byNineB, byNineB)).toBe(0)
  })

  it('写入相同但 8 环更多者在前', () => {
    const a = summaryOf(80, 0, 0, 0)
    const b = summaryOf(80, 0, 0, 0)
    a.ringCounts[8] = 1
    b.ringCounts[8] = 3
    expect(compareScoreSummaries(b, a)).toBeLessThan(0)
  })

  it('同分并列按提交时间展示，后续名次跳号：1, 2, 2, 4', () => {
    const items = [
      { id: 'c', summary: summaryOf(80, 0, 0, 0), submittedAt: '2026-12-28T09:30:00.000Z' },
      { id: 'a', summary: summaryOf(90, 0, 0, 0), submittedAt: '2026-12-28T09:20:00.000Z' },
      { id: 'b', summary: summaryOf(80, 0, 0, 0), submittedAt: '2026-12-28T09:10:00.000Z' },
      { id: 'd', summary: summaryOf(70, 0, 0, 0), submittedAt: '2026-12-28T09:05:00.000Z' },
    ]
    const ranked = rankScorecards(items)
    expect(ranked.map((row) => row.item.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(ranked.map((row) => row.rank)).toEqual([1, 2, 2, 4])
    expect(ranked.map((row) => row.tied)).toEqual([false, true, true, false])
  })

  it('buildRankInfo / describeRankGap 给出与上一名的差距', () => {
    const items = [
      { id: 'a', summary: summaryOf(90, 0, 0, 0), submittedAt: '2026-12-28T09:20:00.000Z' },
      { id: 'b', summary: summaryOf(80, 0, 0, 0), submittedAt: '2026-12-28T09:10:00.000Z' },
      { id: 'c', summary: summaryOf(80, 0, 0, 0), submittedAt: '2026-12-28T09:30:00.000Z' },
      { id: 'd', summary: summaryOf(70, 0, 0, 0), submittedAt: '2026-12-28T09:40:00.000Z' },
    ]
    const ranked = rankScorecards(items)
    const rows = ranked.map(({ item, rank, tied }) => ({
      rank,
      tied,
      entryId: item.id,
      totalScore: item.summary.totalScore,
    }))
    const first = buildRankInfo(rows, 'a')!
    expect(first).toMatchObject({ rank: 1, tied: false, rankLabel: '第 1 名', gapToPrevious: null })
    expect(describeRankGap(first)).toBe('暂列第一')

    const second = buildRankInfo(rows, 'b')!
    expect(second).toMatchObject({ rank: 2, tied: true, previousRank: 1, gapToPrevious: 10 })
    expect(describeRankGap(second)).toBe('距上一名（第 1 名）10 环')

    // 第四名上一名是并列第 2，差距 10 环。
    const last = buildRankInfo(rows, 'd')!
    expect(last).toMatchObject({ rank: 4, previousRank: 2, gapToPrevious: 10 })
    expect(buildRankInfo(rows, 'missing')).toBeNull()
  })

  it('并列第一的名次说明', () => {
    const info = buildRankInfo(
      [
        { entryId: 'a', rank: 1, tied: true, totalScore: 100 },
        { entryId: 'b', rank: 1, tied: true, totalScore: 100 },
      ],
      'a',
    )!
    expect(info.rankLabel).toBe('并列第 1 名')
    expect(describeRankGap(info)).toBe('并列第一')
  })

  it('总环相同但按小分排后时，不误称为并列', () => {
    const info = buildRankInfo(
      [
        { entryId: 'a', rank: 1, tied: false, totalScore: 10 },
        { entryId: 'b', rank: 2, tied: false, totalScore: 10 },
      ],
      'b',
    )!
    expect(info).toMatchObject({
      rank: 2,
      tied: false,
      totalScore: 10,
      gapToPrevious: 0,
      previousRank: 1,
      rankLabel: '第 2 名',
    })
    expect(describeRankGap(info)).toBe('与第 1 名总环相同，按小分排定名次')
  })
})

describe('参赛校验与展示辅助', () => {
  it('normalizeJoinInput 校验设备标识、昵称与箭馆', () => {
    const ok = normalizeJoinInput({ deviceId: 'device-123456', nickname: '  小十  ', club: ' 城南箭馆 ' })
    expect(ok).toEqual({ ok: true, value: { deviceId: 'device-123456', nickname: '小十', club: '城南箭馆' } })
    expect(normalizeJoinInput({ deviceId: 'short', nickname: '小十', club: '城南' }).ok).toBe(false)
    expect(normalizeJoinInput({ deviceId: 'device-123456', nickname: '', club: '城南' }).ok).toBe(false)
    expect(normalizeJoinInput({ deviceId: 'device-123456', nickname: '小十', club: '' }).ok).toBe(false)
    expect(normalizeJoinInput({ deviceId: 'device-123456', nickname: 'x'.repeat(17), club: '城南' }).ok).toBe(false)
  })

  it('normalizeInvalidReason 要求 2–80 字', () => {
    expect(normalizeInvalidReason('照片不清晰')).toEqual({ ok: true, value: '照片不清晰' })
    expect(normalizeInvalidReason('')).toMatchObject({ ok: false })
    expect(normalizeInvalidReason(' ')).toMatchObject({ ok: false })
    expect(normalizeInvalidReason('a')).toMatchObject({ ok: false })
    expect(normalizeInvalidReason('错'.repeat(81))).toMatchObject({ ok: false })
  })

  it('buildMatchSessionConfig 复用比赛项目配置并截断过长标题', () => {
    const config = buildMatchSessionConfig({
      title: '超长标题'.repeat(20),
      config: {
        bowType: 'compound',
        distanceM: 50,
        faceId: 'wa80-6',
        arrowsPerEnd: 3,
        endsCount: 6,
      },
    })
    expect(config.bowType).toBe('compound')
    expect(config.distanceM).toBe(50)
    expect(config.faceId).toBe('wa80-6')
    expect(config.arrowsPerEnd).toBe(3)
    expect(config.endsCount).toBe(6)
    expect(config.name.length).toBe(40)
  })

  it('展示名称与倒计时格式', () => {
    expect(getPhotoPolicyName('none')).toBe('不要求')
    expect(getPhotoPolicyName('optional')).toBe('选传')
    expect(getPhotoPolicyName('required')).toBe('必传')
    expect(getLeaderboardModeName('immediate')).toBe('即时可见')
    expect(getLeaderboardModeName('after_close')).toBe('截止后公布')
    expect(formatCountdown(65_000)).toBe('01:05')
    expect(formatCountdown(3_665_000)).toBe('1:01:05')
    expect(formatCountdown(-5000)).toBe('00:00')
  })
})
