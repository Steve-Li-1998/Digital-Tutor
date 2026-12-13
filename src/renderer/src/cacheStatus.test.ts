import { describe, expect, it } from 'vitest'
import { cacheStatus, formatRemaining, lastCacheActivity } from './cacheStatus'

const at = (iso: string, read = 1, write = 0) => ({ at: iso, read, write })

describe('lastCacheActivity', () => {
  it('finds the newest reply that touched the cache, in the trunk or any branch', () => {
    const trunk = [
      { page: 1, thinking: '', text: 'a', cache: at('2026-12-13T10:00:00.000Z') },
      { page: 2, thinking: '', text: 'b' },
    ]
    const branches = { 1: [{ id: 'q', role: 'user' as const, thinking: '', text: 'q' }, { id: 'r', role: 'assistant' as const, thinking: '', text: 'r', cache: at('2026-12-13T10:07:00.000Z', 5, 2) }] }
    expect(lastCacheActivity(trunk, branches)).toEqual(at('2026-12-13T10:07:00.000Z', 5, 2))
    expect(lastCacheActivity(trunk, {})).toEqual(at('2026-12-13T10:00:00.000Z'))
    expect(lastCacheActivity([{ page: 1, thinking: '', text: 'a' }], {})).toBeNull()
  })
})

describe('cacheStatus', () => {
  const activity = at('2026-12-13T10:00:00.000Z')
  const t = (minutes: number): number => new Date('2026-12-13T10:00:00.000Z').getTime() + minutes * 60_000
  it('is "none" without any cache activity', () => expect(cacheStatus(null, '5m', t(0))).toEqual({ state: 'none' }))
  it('counts down within the retention time', () => {
    expect(cacheStatus(activity, '5m', t(1))).toEqual({ state: 'warm', activity, remainingMs: 240_000, fraction: 0.8 })
    expect(cacheStatus(activity, '1h', t(30))).toMatchObject({ state: 'warm', remainingMs: 1_800_000, fraction: 0.5 })
  })
  it('expires at the end of the retention time', () => {
    expect(cacheStatus(activity, '5m', t(5))).toEqual({ state: 'expired', activity })
    expect(cacheStatus(activity, '1h', t(5)).state).toBe('warm')
  })
})

describe('formatRemaining', () => {
  it('formats minutes and seconds', () => {
    expect(formatRemaining(252_000)).toBe('4 分 12 秒')
    expect(formatRemaining(45_000)).toBe('45 秒')
    expect(formatRemaining(400)).toBe('1 秒')
  })
})
