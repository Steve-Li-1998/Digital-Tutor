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

  it('finds nothing cached on a page that falls into a later segment', () => {
    const open = { enabled: true, every: 6, pages: 4, kept: [1, 2, 3, 4] }
    // Pages 5 and 6 are still written into the segment of pages 1 to 4, page 7 begins the next one.
    expect(cacheActivityAt(5, trunk, {}, using, open)?.at).toBe('2026-12-13T10:31:00.000Z')
    expect(cacheActivityAt(6, trunk, {}, using, open)?.at).toBe('2026-12-13T10:31:00.000Z')
    expect(cacheActivityAt(7, trunk, {}, using, open)).toBeNull()
    expect(cacheActivityAt(9, trunk, {}, using, open)).toBeNull()
    // A skipped page does not fill the segment: with page 6 skipped, page 7 still comes after page 5, within it.
    expect(cacheActivityAt(7, trunk, {}, using, open, new Set([6]))?.at).toBe('2026-12-13T10:31:00.000Z')
    expect(cacheActivityAt(8, trunk, {}, using, open, new Set([6]))).toBeNull()
    // A longer segment takes more pages, and without segments every page is in the one conversation there is.
    expect(cacheActivityAt(9, trunk, {}, using, { ...open, every: 30 })?.at).toBe('2026-12-13T10:31:00.000Z')
    expect(cacheActivityAt(9, trunk, {}, using, { ...open, enabled: false })?.at).toBe('2026-12-13T10:31:00.000Z')
    // Where no segment takes pages, the next page begins one, whichever it is.
    expect(cacheActivityAt(5, trunk, {}, using, { ...open, pages: 0 })).toBeNull()
    // A page with an explanation stays where it is.
    expect(cacheActivityAt(4, trunk, {}, using, open)?.at).toBe('2026-12-13T10:31:00.000Z')
    // What a page without one finds is the request of the page before: once that has run out, it begins a segment.
    expect(cacheActivityAt(5, trunk, {}, using, open)?.ahead).toBe(true)
    expect(cacheActivityAt(4, trunk, {}, using, open)?.ahead).toBeUndefined()
    expect(cacheActivityAt(9, trunk, {}, using, { ...open, enabled: false })?.ahead).toBeUndefined()
  })

  it('finds on a page whose segment is gone what was asked under it, or its explanation as lost, and nothing on one explained after later ones', () => {
    // The segment of pages 1 and 2 is gone: they were explained in a conversation that is not sent any more.
    const later = { enabled: true, every: 6, pages: 2, kept: [3, 4] }
    expect(cacheActivityAt(2, trunk, {}, using, later)).toMatchObject({ at: '2026-12-13T10:01:00.000Z', lost: true })
    expect(cacheActivityAt(2, trunk, {}, { profile: 'Other', model: 'm9' }, later)).toBeNull()
    expect(cacheActivityAt(3, trunk, {}, using, later)?.at).toBe('2026-12-13T10:30:00.000Z')
    const answer = { id: 'a', role: 'assistant' as const, thinking: '', text: 'a', ...by, cache: at('2026-12-13T11:00:00.000Z', 5, 2) }
    expect(cacheActivityAt(2, trunk, { 2: [answer] }, using, later)).toEqual(at('2026-12-13T11:00:00.000Z', 5, 2))
    // A removed page among the others is explained in a segment of its own: nothing of that is cached.
    expect(cacheActivityAt(2, [trunk[0], trunk[2], trunk[3]], {}, using, later)).toBeNull()
    // Without segments everything is one conversation.
    expect(cacheActivityAt(2, trunk, {}, using, { ...later, enabled: false })?.at).toBe('2026-12-13T10:01:00.000Z')
    expect(cacheActivityAt(3, [trunk[0], trunk[1], trunk[3]], {}, using, { ...later, enabled: false })?.at).toBe('2026-12-13T10:01:00.000Z')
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
  it('is expired at any time where the segment is gone', () => {
    expect(cacheStatus({ ...activity, lost: true }, '1h', t(1)).state).toBe('expired')
  })
  it('is "none" for a page ahead once the segment it would be written into has run out: it begins one then', () => {
    expect(cacheStatus({ ...activity, ahead: true }, '5m', t(1)).state).toBe('warm')
    expect(cacheStatus({ ...activity, ahead: true }, '5m', t(5))).toEqual({ state: 'none' })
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
