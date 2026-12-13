import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { UsageDay } from '../shared/types'

/** One request's token counts, as written to usage.jsonl. */
export interface UsageRecord {
  at: string
  model: string
  /** Input tokens billed at the normal price (not read from or written to the cache). */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** The usage block of an API response; any field may be missing on third-party gateways. */
export interface ApiUsage {
  input_tokens?: number | null
  output_tokens?: number | null
  cache_read_input_tokens?: number | null
  cache_creation_input_tokens?: number | null
}

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

export function toRecord(model: string, usage: ApiUsage | null | undefined, at: Date = new Date()): UsageRecord {
  return {
    at: at.toISOString(),
    model,
    input: count(usage?.input_tokens),
    output: count(usage?.output_tokens),
    cacheRead: count(usage?.cache_read_input_tokens),
    cacheWrite: count(usage?.cache_creation_input_tokens),
  }
}

/** A request's usage as the session reports it, whichever API it came from. */
export function recordOf(model: string, usage: { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number }, at: Date = new Date()): UsageRecord {
  return {
    at: at.toISOString(),
    model,
    input: count(usage.input),
    output: count(usage.output),
    cacheRead: count(usage.cacheRead),
    cacheWrite: count(usage.cacheWrite5m) + count(usage.cacheWrite1h),
  }
}

/** The calendar day of a timestamp in this computer's time zone, as YYYY-MM-DD. */
export function localDate(iso: string): string {
  const d = new Date(iso)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Sums records per local day and model, oldest day first. */
export function aggregate(records: UsageRecord[]): UsageDay[] {
  const byKey = new Map<string, UsageDay>()
  for (const r of records) {
    if (Number.isNaN(new Date(r.at).getTime())) continue
    const date = localDate(r.at)
    const key = `${date}\n${r.model}`
    const day = byKey.get(key) ?? { date, model: r.model, requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    day.requests += 1
    day.input += count(r.input)
    day.output += count(r.output)
    day.cacheRead += count(r.cacheRead)
    day.cacheWrite += count(r.cacheWrite)
    byKey.set(key, day)
  }
  return [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date) || a.model.localeCompare(b.model))
}

/** Append-only log of token usage on this computer. */
export class UsageLog {
  constructor(private readonly file: string) {}

  add(record: UsageRecord): void {
    try {
      appendFileSync(this.file, JSON.stringify(record) + '\n', 'utf8')
    } catch (error) {
      // Statistics must never get in the way of the reply itself.
      console.error('[usage] could not record usage:', error)
    }
  }

  /** Deletes the recorded usage of one model, or of every model when none is given. */
  reset(model?: string): void {
    if (!existsSync(this.file)) return
    const kept = model
      ? readFileSync(this.file, 'utf8')
          .split('\n')
          .filter((line) => {
            if (!line.trim()) return false
            try {
              return (JSON.parse(line) as UsageRecord).model !== model
            } catch {
              return false
            }
          })
      : []
    const temp = `${this.file}.tmp`
    writeFileSync(temp, kept.map((line) => line + '\n').join(''), 'utf8')
    renameSync(temp, this.file)
  }

  days(): UsageDay[] {
    if (!existsSync(this.file)) return []
    const records: UsageRecord[] = []
    for (const line of readFileSync(this.file, 'utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        const parsed = JSON.parse(line) as UsageRecord
        if (typeof parsed.at === 'string' && typeof parsed.model === 'string') records.push(parsed)
      } catch {
        // A line cut off mid-write is skipped.
      }
    }
    return aggregate(records)
  }
}
