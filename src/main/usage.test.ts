import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { UsageLog, toRecord } from './usage'

const fresh = (): string => join(mkdtempSync(join(tmpdir(), 'tutor-usage-')), 'usage.db')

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

describe('UsageLog.days', () => {
  it('sums per local day and model', () => {
    const noon = (day: number): string => new Date(2026, 10, day, 12).toISOString()
    const log = new UsageLog(fresh())
    for (const record of [
      { at: noon(20), model: 'a', input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
      { at: noon(20), model: 'a', input: 10, output: 20, cacheRead: 30, cacheWrite: 40 },
      { at: noon(20), model: 'b', input: 5, output: 5, cacheRead: 0, cacheWrite: 0 },
      { at: noon(21), model: 'a', input: 7, output: 0, cacheRead: 0, cacheWrite: 0 },
      { at: 'not a date', model: 'a', input: 999, output: 0, cacheRead: 0, cacheWrite: 0 },
    ]) log.add(record)
    expect(log.days()).toEqual([
      { date: '2026-11-20', model: 'a', requests: 2, input: 11, output: 22, cacheRead: 33, cacheWrite: 44 },
      { date: '2026-11-20', model: 'b', requests: 1, input: 5, output: 5, cacheRead: 0, cacheWrite: 0 },
      { date: '2026-11-21', model: 'a', requests: 1, input: 7, output: 0, cacheRead: 0, cacheWrite: 0 },
    ])
  })

  it('uses the local calendar day', () => {
    const log = new UsageLog(fresh())
    log.add(toRecord('a', { input_tokens: 1 }, new Date(2026, 0, 5, 0, 30)))
    log.add(toRecord('a', { input_tokens: 1 }, new Date(2026, 11, 31, 23, 59)))
    expect(log.days().map((d) => d.date)).toEqual(['2026-01-05', '2026-12-31'])
  })
})

describe('UsageLog.reset', () => {
  const seeded = (): UsageLog => {
    const log = new UsageLog(fresh())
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
  it('does nothing when nothing is recorded', () => {
    const log = new UsageLog(fresh())
    log.reset('a')
    expect(log.days()).toEqual([])
  })
})

describe('UsageLog', () => {
  it('keeps what it recorded when opened again', () => {
    const file = fresh()
    const at = new Date(2026, 10, 20, 12)
    const log = new UsageLog(file)
    expect(log.days()).toEqual([])
    log.add(toRecord('a', { input_tokens: 1, output_tokens: 2 }, at))
    log.close()
    const again = new UsageLog(file)
    again.add(toRecord('a', { input_tokens: 3, output_tokens: 4 }, at))
    expect(again.days()).toEqual([{ date: '2026-11-20', model: 'a', requests: 2, input: 4, output: 6, cacheRead: 0, cacheWrite: 0 }])
  })

  it('takes over the log from before the database once, skipping a broken line, and removes it', () => {
    const file = fresh()
    const legacy = join(file, '..', 'usage.jsonl')
    const at = new Date(2026, 10, 20, 12)
    writeFileSync(
      legacy,
      [JSON.stringify(toRecord('a', { input_tokens: 1, output_tokens: 2 }, at)), '{"at":"2026-11-2', JSON.stringify(toRecord('b', { input_tokens: 5 }, at)), ''].join('\n'),
      'utf8',
    )
    const log = new UsageLog(file, legacy)
    const expected = [
      { date: '2026-11-20', model: 'a', requests: 1, input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
      { date: '2026-11-20', model: 'b', requests: 1, input: 5, output: 0, cacheRead: 0, cacheWrite: 0 },
    ]
    expect(log.days()).toEqual(expected)
    expect(existsSync(legacy)).toBe(false)
    expect(existsSync(`${legacy}.importing`)).toBe(false)
    log.close()
    expect(new UsageLog(file, legacy).days()).toEqual(expected)
  })

  it('does not take over again what was taken over but could not be removed, and adds a log written since', () => {
    const file = fresh()
    const legacy = join(file, '..', 'usage.jsonl')
    const at = new Date(2026, 10, 20, 12)
    const line = (model: string): string => JSON.stringify(toRecord(model, { input_tokens: 1 }, at)) + '\n'
    new UsageLog(file).close()
    writeFileSync(`${legacy}.importing`, line('a'), 'utf8')
    const log = new UsageLog(file, legacy)
    expect(log.days()).toEqual([])
    log.close()
    writeFileSync(legacy, line('b'), 'utf8')
    const again = new UsageLog(file, legacy)
    expect(again.days().map((d) => d.model)).toEqual(['b'])
    expect(existsSync(legacy)).toBe(false)
  })
})
