import { describe, expect, it } from 'vitest'
import { cacheActivityAt, cacheStatus, formatIdle, formatRemaining } from './cacheStatus'

const at = (iso: string, read = 1, write = 0) => ({ at: iso, read, write })

describe('cacheActivityAt', () => {
  const using = { profile: 'Anthropic', model: 'm1' }
  const by = { profile: 'Anthropic', model: 'm1' }
  const reply = (page: number, iso: string, who: { profile?: string; model: string } = by) => ({ page, thinking: '', text: 'x', ...who, cache: at(iso) })
  const trunk = [reply(1, '2026-12-13T10:00:00.000Z'), reply(2, '2026-12-13T10:01:00.000Z'), reply(3, '2026-12-13T10:30:00.000Z'), reply(4, '2026-12-13T10:31:00.000Z')]

  it('counts the page and the questions asked on it, and no other page', () => {
    expect(cacheActivityAt(1, trunk, {}, using)?.at).toBe('2026-12-13T10:00:00.000Z')
    expect(cacheActivityAt(2, trunk, {}, using)?.at).toBe('2026-12-13T10:01:00.000Z')
    expect(cacheActivityAt(4, trunk, {}, using)?.at).toBe('2026-12-13T10:31:00.000Z')
    const answer = { id: 'r', role: 'assistant' as const, thinking: '', text: 'r', ...by, cache: at('2026-12-13T11:00:00.000Z', 5, 2) }
    const branches = { 1: [{ id: 'q', role: 'user' as const, thinking: '', text: 'q' }, answer] }
    expect(cacheActivityAt(1, trunk, branches, using)).toEqual(at('2026-12-13T11:00:00.000Z', 5, 2))
    // A question on page 1 does nothing for what page 3 would read.
    expect(cacheActivityAt(3, trunk, branches, using)?.at).toBe('2026-12-13T10:30:00.000Z')
  })

  it('takes the last explanation on a page that has none yet', () => {
    expect(cacheActivityAt(9, trunk, {}, using)?.at).toBe('2026-12-13T10:31:00.000Z')
    expect(cacheActivityAt(1, [], {}, using)).toBeNull()
  })

  it('counts only replies of the model in use', () => {
    const mixed = [reply(1, '2026-12-13T10:00:00.000Z'), reply(2, '2026-12-13T10:05:00.000Z', { profile: 'Anthropic', model: 'm2' })]
    expect(cacheActivityAt(1, mixed, {}, using)?.at).toBe('2026-12-13T10:00:00.000Z')
    expect(cacheActivityAt(2, mixed, {}, using)).toBeNull()
    expect(cacheActivityAt(2, mixed, {}, { profile: 'Anthropic', model: 'm2' })?.at).toBe('2026-12-13T10:05:00.000Z')
    // Another profile's model of the same name has its own cache; a reply from before profiles were recorded is told by its model.
    expect(cacheActivityAt(1, mixed, {}, { profile: 'Other', model: 'm1' })).toBeNull()
    expect(cacheActivityAt(1, [reply(1, '2026-12-13T10:00:00.000Z', { model: 'm1' })], {}, { profile: 'Other', model: 'm1' })?.at).toBe('2026-12-13T10:00:00.000Z')
    expect(cacheActivityAt(1, [{ page: 1, thinking: '', text: 'a', ...by }], {}, using)).toBeNull()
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
  it('says how long nothing was asked by its two largest parts', () => {
    expect(formatIdle((2 * 24 + 19) * 3_600_000 + 5 * 60_000)).toBe('2 天 19 小时')
    expect(formatIdle(75 * 60_000 + 20_000)).toBe('1 小时 15 分')
    expect(formatIdle(7 * 60_000 + 59_000)).toBe('7 分')
  })
})
