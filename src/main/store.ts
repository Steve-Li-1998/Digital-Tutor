import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { Lane, StoreHead, StoreSkips, StoreHeader, StoreLine } from '../shared/types'

/** `lecture.pdf` -> `lecture.tutor.jsonl`, next to the PDF. */
export function storePathFor(pdfPath: string): string {
  return pdfPath.replace(/\.pdf$/i, '') + '.tutor.jsonl'
}

export interface LoadedStore {
  header: StoreHeader | null
  lines: StoreLine[]
  /** For each page with questions: the id its thread currently ends at. */
  heads: Map<number, string>
  /** The pages generation leaves out. */
  skipped: Set<number>
}

/**
 * Reads a context file. A line that does not parse is skipped: the only way
 * to get one is a write cut off mid-line, and that message was never used.
 */
export function loadStore(path: string): LoadedStore {
  const heads = new Map<number, string>()
  let skipped = new Set<number>()
  if (!existsSync(path)) return { header: null, lines: [], heads, skipped }
  let header: StoreHeader | null = null
  const lines: StoreLine[] = []
  for (const text of readFileSync(path, 'utf8').split('\n')) {
    if (!text.trim()) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      continue
    }
    if (isHeader(parsed)) header = parsed
    else if (isSkips(parsed)) skipped = new Set(parsed.pages)
    else if (isHead(parsed)) heads.set(parsed.page, parsed.leaf)
    else if (isLine(parsed)) {
      lines.push(parsed)
      // Replayed in file order: the newest message of a page's thread is its end, until a head record says otherwise.
      if (parsed.meta.lane === 'branch' && parsed.meta.page !== null) heads.set(parsed.meta.page, parsed.id)
    }
  }
  return { header, lines, heads, skipped }
}

function isHeader(value: unknown): value is StoreHeader {
  return typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'header'
}

function isHead(value: unknown): value is StoreHead {
  const v = value as Partial<StoreHead> | null
  return typeof v === 'object' && v !== null && v.type === 'head' && typeof v.page === 'number' && typeof v.leaf === 'string'
}

function isSkips(value: unknown): value is StoreSkips {
  const v = value as Partial<StoreSkips> | null
  return typeof v === 'object' && v !== null && v.type === 'skips' && Array.isArray(v.pages)
}

function isLine(value: unknown): value is StoreLine {
  const v = value as Partial<StoreLine> | null
  return typeof v === 'object' && v !== null && typeof v.id === 'string' && 'raw' in v && typeof v.meta === 'object'
}

/** Appends records, one JSON document per line. Existing lines are never rewritten. */
export function appendRecords(path: string, records: Array<StoreHeader | StoreLine | StoreHead | StoreSkips>): void {
  appendFileSync(path, records.map((r) => JSON.stringify(r) + '\n').join(''), 'utf8')
}

/**
 * Replaces the whole file: used only when messages are deleted for good.
 * Written to a temporary file first, so a crash cannot leave half a file.
 */
export function rewriteStore(path: string, header: StoreHeader, lines: StoreLine[], heads: Map<number, string>, skipped: ReadonlySet<number> = new Set()): void {
  const now = new Date().toISOString()
  const headRecords: StoreHead[] = [...heads].map(([page, leaf]) => ({ type: 'head', page, leaf, at: now }))
  const temp = `${path}.tmp`
  writeFileSync(temp, [header, ...lines, ...headRecords, ...(skipped.size ? [skipsRecord(skipped)] : [])].map((r) => JSON.stringify(r) + '\n').join(''), 'utf8')
  renameSync(temp, path)
}

export function skipsRecord(skipped: ReadonlySet<number>): StoreSkips {
  return { type: 'skips', pages: [...skipped].sort((a, b) => a - b), at: new Date().toISOString() }
}

export function newLine(parent: string | null, lane: Lane, page: number | null, raw: unknown): StoreLine {
  return { id: randomUUID(), parent, at: new Date().toISOString(), meta: { lane, page }, raw }
}

/** Moves a context file out of the way instead of deleting it. Returns the backup path. */
export function archiveStore(path: string): string | null {
  if (!existsSync(path)) return null
  const backup = `${path}.${new Date().toISOString().replace(/[:.]/g, '-')}.bak`
  renameSync(path, backup)
  return backup
}

// ---- tree queries (pure) ----

export function roleOf(line: StoreLine): string {
  return (line.raw as { role?: string } | null)?.role ?? ''
}

/** Trunk explanations, one per explained page, in page order: the message each explanation ends with. Removed pages are missing. */
export function trunkReplies(lines: StoreLine[]): StoreLine[] {
  return lines.filter((l) => l.meta.lane === 'trunk' && roleOf(l) === 'assistant' && !l.meta.step)
}

/**
 * One stretch of the trunk that is sent as a conversation of its own: a system
 * line, the pages explained after it, and the summary that closes it.
 */
export interface Segment {
  system: StoreLine
  /** The explanations of this segment's pages, in page order. */
  replies: StoreLine[]
  /** The summary of exactly these pages, if one was written. */
  summary: StoreLine | null
}

/** How many pages a segment spans, a removed one between others included. */
export function pagesIn(segment: Segment): number {
  const first = segment.replies[0]?.meta.page
  const last = segment.replies.at(-1)?.meta.page
  return first && last ? last - first + 1 : 0
}

/** The trunk's segments, oldest first. A file written before segments existed is one segment. */
export function segmentsOf(lines: StoreLine[]): Segment[] {
  // A line's parent always comes before it in the file.
  const rootOf = new Map<string, string>()
  const byRoot = new Map<string, Segment>()
  const segments: Segment[] = []
  for (const line of lines) {
    const root = line.parent ? rootOf.get(line.parent) : line.id
    if (!root) continue
    rootOf.set(line.id, root)
    if (line.meta.lane === 'system') {
      const segment: Segment = { system: line, replies: [], summary: null }
      byRoot.set(line.id, segment)
      segments.push(segment)
      continue
    }
    const segment = byRoot.get(root)
    if (!segment || roleOf(line) !== 'assistant' || line.meta.step) continue
    if (line.meta.lane === 'trunk') {
      segment.replies.push(line)
      // A summary written before this page no longer covers the segment.
      segment.summary = null
    } else if (line.meta.lane === 'summary') segment.summary = line
  }
  return segments
}

/** The messages of a reply that come before its last one: the model looking at pages. Empty for a plain reply. */
export function stepsBefore(lines: StoreLine[], line: StoreLine): StoreLine[] {
  const byId = new Map(lines.map((l) => [l.id, l]))
  const steps: StoreLine[] = []
  let current = line.parent ? byId.get(line.parent) : undefined
  while (current?.meta.step) {
    steps.push(current)
    current = current.parent ? byId.get(current.parent) : undefined
  }
  return steps.reverse()
}

/**
 * The question/answer messages of one page's thread, in order: the chain that
 * ends at `leaf`, without the trunk it hangs off. Messages that were replaced
 * or deleted are not on that chain, so they are left out.
 */
export function threadOf(lines: StoreLine[], leaf: string | undefined): StoreLine[] {
  return leaf ? chainTo(lines, leaf).filter((l) => l.meta.lane === 'branch') : []
}

/**
 * The exact message sequence a line was (or will be) generated after:
 * walk `parent` pointers from `leafId` back to the root.
 */
export function chainTo(lines: StoreLine[], leafId: string): StoreLine[] {
  const byId = new Map(lines.map((l) => [l.id, l]))
  const chain: StoreLine[] = []
  let current = byId.get(leafId)
  while (current) {
    chain.push(current)
    current = current.parent ? byId.get(current.parent) : undefined
  }
  return chain.reverse()
}
