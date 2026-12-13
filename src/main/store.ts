import { appendFileSync, existsSync, readFileSync, renameSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { Lane, StoreHead, StoreHeader, StoreLine } from '../shared/types'

/** `lecture.pdf` -> `lecture.tutor.jsonl`, next to the PDF. */
export function storePathFor(pdfPath: string): string {
  return pdfPath.replace(/\.pdf$/i, '') + '.tutor.jsonl'
}

export interface LoadedStore {
  header: StoreHeader | null
  lines: StoreLine[]
  /** For each page with questions: the id its thread currently ends at. */
  heads: Map<number, string>
}

/**
 * Reads a context file. A line that does not parse is skipped: the only way
 * to get one is a write cut off mid-line, and that message was never used.
 */
export function loadStore(path: string): LoadedStore {
  const heads = new Map<number, string>()
  if (!existsSync(path)) return { header: null, lines: [], heads }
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
    else if (isHead(parsed)) heads.set(parsed.page, parsed.leaf)
    else if (isLine(parsed)) {
      lines.push(parsed)
      // Replayed in file order: the newest message of a page's thread is its end, until a head record says otherwise.
      if (parsed.meta.lane === 'branch' && parsed.meta.page !== null) heads.set(parsed.meta.page, parsed.id)
    }
  }
  return { header, lines, heads }
}

function isHeader(value: unknown): value is StoreHeader {
  return typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'header'
}

function isHead(value: unknown): value is StoreHead {
  const v = value as Partial<StoreHead> | null
  return typeof v === 'object' && v !== null && v.type === 'head' && typeof v.page === 'number' && typeof v.leaf === 'string'
}

function isLine(value: unknown): value is StoreLine {
  const v = value as Partial<StoreLine> | null
  return typeof v === 'object' && v !== null && typeof v.id === 'string' && 'raw' in v && typeof v.meta === 'object'
}

/** Appends records, one JSON document per line. Existing lines are never rewritten. */
export function appendRecords(path: string, records: Array<StoreHeader | StoreLine | StoreHead>): void {
  appendFileSync(path, records.map((r) => JSON.stringify(r) + '\n').join(''), 'utf8')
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

/** The system line followed by the trunk messages, in order. */
export function trunkChain(lines: StoreLine[]): StoreLine[] {
  return lines.filter((l) => l.meta.lane === 'system' || l.meta.lane === 'trunk')
}

/** Trunk explanations (assistant messages), one per generated page, in page order. */
export function trunkReplies(lines: StoreLine[]): StoreLine[] {
  return lines.filter((l) => l.meta.lane === 'trunk' && roleOf(l) === 'assistant')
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
