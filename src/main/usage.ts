import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { UsageDay } from '../shared/types'

/** One request's token counts, a row of the table `usage`. */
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

const SCHEMA = `
CREATE TABLE IF NOT EXISTS usage (
  at TEXT NOT NULL,
  model TEXT NOT NULL,
  input INTEGER NOT NULL,
  output INTEGER NOT NULL,
  cache_read INTEGER NOT NULL,
  cache_write INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS usage_model ON usage (model);
`

/** The records of the log from before the database (`usage.jsonl`, one a line); a line cut off mid-write is skipped. */
function legacyRecords(file: string): UsageRecord[] {
  const records: UsageRecord[] = []
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try {
      const parsed = JSON.parse(line) as UsageRecord
      if (typeof parsed.at === 'string' && typeof parsed.model === 'string') records.push(parsed)
    } catch {
      // Skipped.
    }
  }
  return records
}

/**
 * The token usage on this computer, a row for each request, in a database of its own (`usage.db`).
 *
 * Statistics must never get in the way of the reply itself: where the database cannot be opened or written,
 * nothing is recorded and nothing is thrown.
 */
export class UsageLog {
  private db: DatabaseSync | null = null

  /** `legacy` is the log from before the database; what it holds is taken over once, and the file removed. */
  constructor(file: string, legacy?: string) {
    try {
      this.db = new DatabaseSync(file)
      this.db.exec(SCHEMA)
    } catch (error) {
      console.error('[usage] could not open the usage database:', error)
      this.db = null
      return
    }
    if (legacy && existsSync(legacy)) this.takeOver(legacy)
  }

  /**
   * The file is given another name before it is read, so that it is never taken over twice: should removing
   * it fail once its records are in, what is left does not have the name that is looked for.
   */
  private takeOver(legacy: string): void {
    const db = this.db!
    const taking = `${legacy}.importing`
    try {
      renameSync(legacy, taking)
    } catch (error) {
      // The file stays, and is tried again the next time.
      console.error('[usage] could not take over the earlier usage log:', error)
      return
    }
    try {
      const records = legacyRecords(taking)
      db.exec('BEGIN')
      try {
        for (const record of records) this.insert(record)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    } catch (error) {
      console.error('[usage] could not take over the earlier usage log:', error)
      try {
        // Under its own name again, to be tried the next time.
        renameSync(taking, legacy)
      } catch {
        // Left as it is.
      }
      return
    }
    try {
      rmSync(taking)
    } catch (error) {
      console.error('[usage] could not remove the earlier usage log:', error)
    }
  }

  private insert(record: UsageRecord): void {
    this.db!
      .prepare('INSERT INTO usage (at, model, input, output, cache_read, cache_write) VALUES (?, ?, ?, ?, ?, ?)')
      .run(record.at, record.model, count(record.input), count(record.output), count(record.cacheRead), count(record.cacheWrite))
  }

  add(record: UsageRecord): void {
    if (!this.db) return
    try {
      this.insert(record)
    } catch (error) {
      console.error('[usage] could not record usage:', error)
    }
  }

  /** Deletes the recorded usage of one model, or of every model when none is given. */
  reset(model?: string): void {
    if (!this.db) return
    if (model === undefined) this.db.exec('DELETE FROM usage')
    else this.db.prepare('DELETE FROM usage WHERE model = ?').run(model)
  }

  /** The sums per day and model, oldest day first; the day is the calendar day in this computer's time zone. */
  days(): UsageDay[] {
    if (!this.db) return []
    const rows = this.db
      .prepare(
        `SELECT date(at, 'localtime') AS date, model, count(*) AS requests, sum(input) AS input, sum(output) AS output,
                sum(cache_read) AS cacheRead, sum(cache_write) AS cacheWrite
         FROM usage WHERE date(at, 'localtime') IS NOT NULL
         GROUP BY 1, model ORDER BY 1, model`,
      )
      .all() as Record<string, unknown>[]
    return rows.map((row) => ({
      date: String(row.date),
      model: String(row.model),
      requests: Number(row.requests),
      input: Number(row.input),
      output: Number(row.output),
      cacheRead: Number(row.cacheRead),
      cacheWrite: Number(row.cacheWrite),
    }))
  }

  close(): void {
    this.db?.close()
    this.db = null
  }
}
