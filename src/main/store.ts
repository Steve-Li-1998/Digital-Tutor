import { appendFileSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { apiTypeOf, type Lane, type PartKind, type StoreHead, type StoreSkips, type StoreHeader, type StoreLine } from '../shared/types'
import { fileFor, ready } from './files'
import { LEGACY_SUMMARY_INTRO, isTimeTag } from './config'

/** The context file of a PDF: `context.jsonl` in the folder kept for it. */
export function storePathFor(pdfPath: string): string {
  return fileFor(pdfPath, 'context.jsonl')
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
 * The format this app writes. Raised only when an app that knows the format before would misread a file or
 * lose something of it: such an app opens the file read-only. With every raise goes an entry in `UPGRADES`.
 */
export const STORE_VERSION = 5

/** A line of a file as it was parsed, whatever format it has. */
export type StoreRecord = Record<string, unknown>

/**
 * How a file gets from one format to the next: the entry under 3 turns the lines of a file of format 3 into
 * those of format 4. The number in the header is changed by `upgradeStore`. Formats 1 and 2 are not converted:
 * their files can only be read.
 */
export const UPGRADES: Readonly<Record<number, (records: StoreRecord[]) => StoreRecord[]>> = {
  // Every reply says which API wrote it, by the name the API has now. One that said nothing was Anthropic's.
  3: (records) =>
    records.map((record) => {
      const meta = record['meta'] as Record<string, unknown> | undefined
      if (typeof meta !== 'object' || meta === null || (record['raw'] as { role?: unknown } | null)?.role !== 'assistant') return record
      return { ...record, meta: { ...meta, api_type: apiTypeOf(meta['api_type']) ?? 'anthropic-messages' } }
    }),
  // Every message the app wrote says what its pieces are: from here on they are not told by their wording, which
  // was Chinese up to this format. What a build of one day left of vectors in the file goes: they have a file of
  // their own.
  4: (records) =>
    records.flatMap((record) => {
      if (record['type'] === 'vector') return []
      if (isHeader(record)) {
        const { embedders: _sets, embedderDeclined: _declined, ...header } = record as StoreRecord
        return [header]
      }
      const parts = isLine(record) ? legacyParts(record) : null
      return [parts ? { ...record, meta: { ...(record['meta'] as object), parts } } : record]
    }),
}

/** Whether a file of format `from` can be brought to the one this app writes. */
export function canUpgrade(from: number, target: number = STORE_VERSION, upgrades = UPGRADES): boolean {
  if (from < 3 || from >= target) return false
  for (let version = from; version < target; version++) if (!upgrades[version]) return false
  return true
}

/**
 * Brings a file of an earlier format to the one this app writes, step by step. The file as it was goes to the
 * folder `old` beside it, as `context.v3.jsonl`. Returns whether it was converted; throws when that does not work, and the file is then
 * as it was.
 */
export function upgradeStore(path: string, target: number = STORE_VERSION, upgrades = UPGRADES): boolean {
  if (!existsSync(path)) return false
  const text = readFileSync(path, 'utf8')
  let records: StoreRecord[] = []
  for (const line of text.split('\n')) {
    try {
      if (line.trim()) records.push(JSON.parse(line) as StoreRecord)
    } catch {
      // A write that was cut off: see `loadStore`.
    }
  }
  const from = (records as unknown[]).find(isHeader)?.version
  if (from === undefined || from < 3 || from >= target) return false
  for (let version = from; version < target; version++) {
    const upgrade = upgrades[version]
    if (!upgrade) throw new Error(`No upgrade from format ${version}.`)
    records = upgrade(records).map((record) => (isHeader(record) ? { ...record, version: version + 1 } : record))
  }
  if (!records.some(isHeader)) throw new Error('The upgrade lost the header.')
  const temp = `${path}.tmp`
  writeFileSync(temp, records.map((record) => JSON.stringify(record) + '\n').join(''), 'utf8')
  // Copied, not moved: at no moment is there no file in its place.
  const folder = join(dirname(path), OLD_FOLDER)
  mkdirSync(folder, { recursive: true })
  const name = basename(path).replace(/\.jsonl$/, '')
  const kept = join(folder, `${name}.v${from}.jsonl`)
  copyFileSync(path, existsSync(kept) ? join(folder, `${name}.v${from}.${stamp()}.jsonl`) : kept, constants.COPYFILE_EXCL)
  renameSync(temp, path)
  return true
}

/** Where the files a newer one took the place of are kept, within the folder of the PDF. */
export const OLD_FOLDER = 'old'

/** The time as it stands in the name of a backup. */
const stamp = (): string => new Date().toISOString().replace(/[:.]/g, '-')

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
    if (isHeader(parsed)) {
      header = parsed
      // For a day vectors stood in this file, and its header named their models. They have a file of their own
      // now: what is left of them here is not read, and goes the next time this file is written anew.
      delete (header as { embedders?: unknown }).embedders
      delete (header as { embedderDeclined?: unknown }).embedderDeclined
    }
    else if (isSkips(parsed)) skipped = new Set(parsed.pages)
    else if (isHead(parsed)) heads.set(parsed.page, parsed.leaf)
    else if (isLine(parsed)) {
      lines.push(parsed)
      // Replayed in file order: the newest message of a page's thread is its end, until a head record says otherwise.
      if (parsed.meta.lane === 'branch' && parsed.meta.page !== null) heads.set(parsed.meta.page, parsed.id)
    }
  }
  // A file from before lines said what their pieces are is shown as it always was: here, where it is read, the
  // pieces are told by their looks once. Only what is in memory is given the result; converting writes it down.
  if (header && header.version < PARTS_SINCE) {
    for (const line of lines) {
      const parts = legacyParts(line as unknown as StoreRecord)
      if (parts) line.meta.parts = parts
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
  appendFileSync(ready(path), records.map((r) => JSON.stringify(r) + '\n').join(''), 'utf8')
}

/**
 * Replaces the whole file: used only when messages are deleted for good.
 * Written to a temporary file first, so a crash cannot leave half a file.
 */
export function rewriteStore(path: string, header: StoreHeader, lines: StoreLine[], heads: Map<number, string>, skipped: ReadonlySet<number> = new Set()): void {
  const now = new Date().toISOString()
  const headRecords: StoreHead[] = [...heads].map(([page, leaf]) => ({ type: 'head', page, leaf, at: now }))
  const temp = `${ready(path)}.tmp`
  writeFileSync(temp, [header, ...lines, ...headRecords, ...(skipped.size ? [skipsRecord(skipped)] : [])].map((r) => JSON.stringify(r) + '\n').join(''), 'utf8')
  renameSync(temp, path)
}

export function skipsRecord(skipped: ReadonlySet<number>): StoreSkips {
  return { type: 'skips', pages: [...skipped].sort((a, b) => a - b), at: new Date().toISOString() }
}

export function newLine(parent: string | null, lane: Lane, page: number | null, raw: unknown): StoreLine {
  return { id: randomUUID(), parent, at: new Date().toISOString(), meta: { lane, page }, raw }
}

/** Moves a context file out of the way, to the folder `old` beside it, instead of deleting it. Returns the backup path. */
export function archiveStore(path: string): string | null {
  if (!existsSync(path)) return null
  const backup = ready(join(dirname(path), OLD_FOLDER, `${basename(path).replace(/\.jsonl$/, '')}.${stamp()}.jsonl`))
  renameSync(path, backup)
  return backup
}

// ---- tree queries (pure) ----

/**
 * What each piece of a message's content is, in order: as the line says. A piece the line says nothing of is
 * the message's own, whatever it holds: nothing is told by its wording. Empty when the content is not a list.
 */
export function partsOf(line: StoreLine): PartKind[] {
  const content = (line.raw as { content?: unknown } | null)?.content
  if (!Array.isArray(content)) return []
  return content.map((_, i) => line.meta.parts?.[i] ?? 'own')
}

/**
 * The pieces of a message in a file of a format before 5, where no line said what they are and they had to be
 * told by their looks: the time by its tag, the summaries that open a segment by the words they began with
 * then. Used for nothing but such files: to show one that is not converted, and to convert it. Null for a line
 * that is no message of the app's with a list for its content.
 */
function legacyParts(record: StoreRecord): PartKind[] | null {
  const raw = record['raw'] as { role?: unknown; content?: unknown } | null
  if (!raw || raw.role === 'assistant' || !Array.isArray(raw.content)) return null
  return (raw.content as Array<{ type?: string; text?: string }>).map((block) => {
    if (block.type !== 'text') return 'own'
    if (isTimeTag(block.text ?? '')) return 'time'
    return (block.text ?? '').startsWith(LEGACY_SUMMARY_INTRO) ? 'summaries' : 'own'
  })
}

/** The first format in which every message of the app's says what its pieces are. */
const PARTS_SINCE = 5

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
