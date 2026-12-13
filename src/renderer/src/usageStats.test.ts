import { describe, expect, it } from 'vitest'
import type { UsageDay } from '../../shared/types'
import { cacheHitRate, formatTokens, inScope, level, sum, yearGrid } from './usageStats'

const day = (patch: Partial<UsageDay>): UsageDay => ({
  date: '2026-11-20', model: 'a', requests: 1, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...patch,
})

describe('sum', () => {
  it('counts cache reads and writes as input, like the provider bills them', () => {
    const t = sum([day({ input: 100, output: 50, cacheRead: 800, cacheWrite: 100 }), day({ input: 0, output: 10, requests: 2 })])
    expect(t).toEqual({ requests: 3, input: 1000, output: 60, cacheRead: 800, cacheWrite: 100, total: 1060 })
    expect(cacheHitRate(t)).toBe(0.8)
  })
  it('has a zero hit rate with no input', () => expect(cacheHitRate(sum([]))).toBe(0))
})

describe('inScope', () => {
  const d = day({ date: '2026-11-20', model: 'a' })
  it('filters by model, year and month', () => {
    expect(inScope(d, { model: '', year: 0, month: 0 })).toBe(true)
    expect(inScope(d, { model: 'a', year: 2026, month: 11 })).toBe(true)
    expect(inScope(d, { model: 'b', year: 0, month: 0 })).toBe(false)
    expect(inScope(d, { model: '', year: 2025, month: 0 })).toBe(false)
    expect(inScope(d, { model: '', year: 2026, month: 1 })).toBe(false)
    // November must not match month 1 just because "11" starts with "1".
    expect(inScope(day({ date: '2026-01-05' }), { model: '', year: 2026, month: 11 })).toBe(false)
  })
  it('ignores the month when looking at all time', () => {
    expect(inScope(d, { model: '', year: 0, month: 3 })).toBe(true)
  })
})

describe('formatTokens', () => {
  it('shortens large numbers', () => {
    expect(formatTokens(0)).toBe('0')
    expect(formatTokens(950)).toBe('950')
    expect(formatTokens(4300)).toBe('4.3K')
    expect(formatTokens(116_900)).toBe('116.9K')
    expect(formatTokens(2_000_000)).toBe('2M')
    expect(formatTokens(2_450_000)).toBe('2.5M')
  })
})

describe('yearGrid', () => {
  it('lays 2026 out by week and weekday', () => {
    const grid = yearGrid(2026)
    expect(grid.cells).toHaveLength(365)
    // 1 January 2026 is a Thursday.
    expect(grid.cells[0]).toEqual({ date: '2026-01-01', col: 0, row: 4 })
    expect(grid.cells[3]).toEqual({ date: '2026-01-04', col: 1, row: 0 })
    expect(grid.cells[364]).toEqual({ date: '2026-12-31', col: 52, row: 4 })
    expect(grid.columns).toBe(53)
    expect(grid.monthColumns).toHaveLength(12)
    expect(grid.monthColumns[0]).toBe(0)
  })
  it('handles leap years', () => expect(yearGrid(2028).cells).toHaveLength(366))
})

describe('level', () => {
  it('buckets by share of the busiest day', () => {
    expect(level(0, 100)).toBe(0)
    expect(level(1, 100)).toBe(1)
    expect(level(25, 100)).toBe(1)
    expect(level(26, 100)).toBe(2)
    expect(level(75, 100)).toBe(3)
    expect(level(100, 100)).toBe(4)
    expect(level(5, 0)).toBe(0)
  })
})
