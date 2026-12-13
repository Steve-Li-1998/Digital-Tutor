import type { UsageDay } from '../../shared/types'

export interface Totals {
  requests: number
  /** All input tokens: normal-price input plus cache reads and cache writes. */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** input + output */
  total: number
}

export function sum(days: UsageDay[]): Totals {
  const t: Totals = { requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  for (const d of days) {
    t.requests += d.requests
    t.input += d.input + d.cacheRead + d.cacheWrite
    t.output += d.output
    t.cacheRead += d.cacheRead
    t.cacheWrite += d.cacheWrite
  }
  t.total = t.input + t.output
  return t
}

/** Which part of the usage to look at. Empty model = all models; year 0 = all time; month 0 = whole year. */
export interface Scope {
  model: string
  year: number
  /** 1..12, or 0 for the whole year. Ignored when `year` is 0. */
  month: number
}

export function inScope(day: UsageDay, scope: Scope): boolean {
  if (scope.model && day.model !== scope.model) return false
  if (scope.year === 0) return true
  const prefix = scope.month ? `${scope.year}-${String(scope.month).padStart(2, '0')}-` : `${scope.year}-`
  return day.date.startsWith(prefix)
}

/** Share of all input tokens that was served from the cache, 0..1. */
export function cacheHitRate(t: Totals): number {
  return t.input > 0 ? t.cacheRead / t.input : 0
}

/** 950 -> "950", 116900 -> "116.9K", 2500000 -> "2.5M" */
export function formatTokens(n: number): string {
  const short = (value: number, unit: string): string => `${Number(value.toFixed(1))}${unit}`
  if (n >= 1_000_000) return short(n / 1_000_000, 'M')
  if (n >= 1_000) return short(n / 1_000, 'K')
  return String(Math.round(n))
}

export function dateKey(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export interface Cell {
  date: string
  /** Week column, starting at 0. */
  col: number
  /** Day of week, 0 = Sunday. */
  row: number
}

export interface YearGrid {
  cells: Cell[]
  columns: number
  /** Column in which each month (0..11) starts. */
  monthColumns: number[]
}

/** Lays a year out as a calendar grid: one column per week, one row per weekday. */
export function yearGrid(year: number): YearGrid {
  const cells: Cell[] = []
  const monthColumns: number[] = []
  const offset = new Date(year, 0, 1).getDay()
  for (let d = new Date(year, 0, 1), i = 0; d.getFullYear() === year; d.setDate(d.getDate() + 1), i++) {
    const col = Math.floor((i + offset) / 7)
    if (d.getDate() === 1) monthColumns.push(col)
    cells.push({ date: dateKey(d), col, row: d.getDay() })
  }
  return { cells, columns: cells[cells.length - 1].col + 1, monthColumns }
}

/** 0 for no activity, otherwise 1..4 by share of the busiest day. */
export function level(value: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0 || max <= 0) return 0
  return Math.min(4, Math.max(1, Math.ceil((value / max) * 4))) as 1 | 2 | 3 | 4
}
