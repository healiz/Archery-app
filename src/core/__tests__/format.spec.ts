import { describe, expect, it } from 'vitest'
import {
  formatAvg,
  formatDateTime,
  formatDuration,
  formatMonthDay,
  formatPercent,
  formatSigned,
  formatWeekday,
  greetingByHour,
} from '../format'

describe('格式化工具', () => {
  const iso = new Date(2026, 11, 27, 14, 5).toISOString()

  it('本地日期与时间格式', () => {
    expect(formatMonthDay(iso)).toBe('12月27日')
    expect(formatWeekday(iso)).toBe('周日')
    expect(formatDateTime(iso)).toBe('2026-12-27 14:05')
    expect(formatMonthDay('')).toBe('—')
  })

  it('时长格式', () => {
    const base = new Date(2026, 11, 27, 14, 0).toISOString()
    expect(formatDuration(base, new Date(2026, 11, 27, 14, 0, 30).toISOString())).toBe('不到 1 分钟')
    expect(formatDuration(base, new Date(2026, 11, 27, 14, 25).toISOString())).toBe('25 分钟')
    expect(formatDuration(base, new Date(2026, 11, 27, 15, 0).toISOString())).toBe('1 小时')
    expect(formatDuration(base, new Date(2026, 11, 27, 15, 12).toISOString())).toBe('1 小时 12 分钟')
    expect(formatDuration(base, null)).toBe('进行中')
  })

  it('数值格式', () => {
    expect(formatAvg(8.5)).toBe('8.50')
    expect(formatPercent(0.5)).toBe('50%')
    expect(formatPercent(1)).toBe('100%')
    expect(formatPercent(0.5234)).toBe('52.3%')
    expect(formatSigned(0.21)).toBe('+0.21')
    expect(formatSigned(-0.1)).toBe('-0.10')
    expect(formatSigned(0)).toBe('0.00')
  })

  it('问候语随小时变化', () => {
    expect(greetingByHour(7)).toBe('早上好')
    expect(greetingByHour(13)).toBe('中午好')
    expect(greetingByHour(20)).toBe('晚上好')
  })
})
