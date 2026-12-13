import { appendFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { UsageLog, aggregate, localDate, toRecord } from './usage'

describe('toRecord', () => {
  it('reads the API usage block and tolerates missing fields', () => {
    const at = new Date('2026-11-20T10:00:00Z')
    expect(
      toRecord('m', { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 }, at),
    ).toEqual({ at: '2026-11-20T10:00:00.000Z', model: 'm', input: 10, output: 5, cacheRead: 100, cacheWrite: 20 })
    expect(toRecord('m', { input_tokens: 3, cache_read_input_tokens: null }, at)).toMatchObject({ input: 3, output: 0, cacheRead: 0, cacheWrite: 0 })
    expect(toRecord('m', undefined, at)).toMatchObject({ input: 0, output: 0 })
  })
})

describe('aggregate', () => {
  it('sums per local day and model', () => {
    const noon = (day: number): string => new Date(2026, 10, day, 12).toISOString()
    const days = aggregate([
      { at: noon(20), model: 'a', input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
      { at: noon(20), model: 'a', input: 10, output: 20, cacheRead: 30, cacheWrite: 40 },
      { at: noon(20), model: 'b', input: 5, output: 5, cacheRead: 0, cacheWrite: 0 },
      { at: noon(21), model: 'a', input: 7, output: 0, cacheRead: 0, cacheWrite: 0 },
      { at: 'not a date', model: 'a', input: 999, output: 0, cacheRead: 0, cacheWrite: 0 },
    ])
    expect(days).toEqual([
      { date: '2026-11-20', model: 'a', requests: 2, input: 11, output: 22, cacheRead: 33, cacheWrite: 44 },
      { date: '2026-11-20', model: 'b', requests: 1, input: 5, output: 5, cacheRead: 0, cacheWrite: 0 },
      { date: '2026-11-21', model: 'a', requests: 1, input: 7, output: 0, cacheRead: 0, cacheWrite: 0 },
    ])
  })

  it('uses the local calendar day', () => {
    expect(localDate(new Date(2026, 0, 5, 0, 30).toISOString())).toBe('2026-01-05')
    expect(localDate(new Date(2026, 11, 31, 23, 59).toISOString())).toBe('2026-12-31')
  })
})

describe('UsageLog.reset', () => {
  const seeded = (): UsageLog => {
    const log = new UsageLog(join(mkdtempSync(join(tmpdir(), 'tutor-usage-')), 'usage.jsonl'))
    const at = new Date(2026, 10, 20, 12)
    log.add(toRecord('a', { input_tokens: 1 }, at))
    log.add(toRecord('b', { input_tokens: 2 }, at))
    log.add(toRecord('a', { input_tokens: 4 }, at))
    return log
  }
  it('removes one model and keeps the others', () => {
    const log = seeded()
    log.reset('a')
    expect(log.days()).toEqual([{ date: '2026-11-20', model: 'b', requests: 1, input: 2, output: 0, cacheRead: 0, cacheWrite: 0 }])
    // New usage of the cleared model is counted from zero.
    log.add(toRecord('a', { input_tokens: 9 }, new Date(2026, 10, 20, 13)))
    expect(log.days().find((d) => d.model === 'a')?.input).toBe(9)
  })
  it('removes everything', () => {
    const log = seeded()
    log.reset()
    expect(log.days()).toEqual([])
  })
  it('does nothing when there is no file', () => {
    const log = new UsageLog(join(mkdtempSync(join(tmpdir(), 'tutor-usage-')), 'usage.jsonl'))
    log.reset('a')
    expect(log.days()).toEqual([])
  })
})

describe('UsageLog', () => {
  it('appends records and reads them back, skipping a broken line', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'tutor-usage-')), 'usage.jsonl')
    const log = new UsageLog(file)
    expect(log.days()).toEqual([])
    const at = new Date(2026, 10, 20, 12)
    log.add(toRecord('a', { input_tokens: 1, output_tokens: 2 }, at))
    appendFileSync(file, '{"at":"2026-11-2', 'utf8')
    appendFileSync(file, '\n', 'utf8')
    log.add(toRecord('a', { input_tokens: 3, output_tokens: 4 }, at))
    expect(log.days()).toEqual([{ date: '2026-11-20', model: 'a', requests: 2, input: 4, output: 6, cacheRead: 0, cacheWrite: 0 }])
  })
})
