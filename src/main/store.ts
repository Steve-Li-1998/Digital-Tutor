import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { FINISH_REASONS, apiTypeOf, type FinishReason, type Lane, type PartKind, type StoreEmbedder, type StoreHead, type StoreSkips, type StoreHeader, type StoreInfo, type StoreLine, type StoreSegment, type StoreVector } from '../shared/types'
import { fileFor, ready } from './files'
import { LEGACY_SUMMARY_INTRO, isTimeTag, zoneOfTag } from './config'

/**
 * The database of a PDF: `context.db` in the folder kept for it. It holds the context (what the PDF's
 * explanations say of themselves, the messages, the segments), the vectors of the questions and answers, which
 * a search by meaning goes by, and the translation of the pages, a table for each language.
 */
export function storePathFor(pdfPath: string): string {
  return fileFor(pdfPath, 'context.db')
}

/**
 * Where the context of a PDF was kept up to format 5, one JSON document per line. Since then a file of that
 * name only says that the context is elsewhere (see `writeStub`).
 */
export function legacyPathFor(pdfPath: string): string {
  return fileFor(pdfPath, 'context.jsonl')
}

export interface LoadedStore {
  /** The format of the database the context was read from. 0 where there is none. */
  version: number
  info: StoreInfo | null
  lines: StoreLine[]
  /** For each page with questions: the id its thread currently ends at. */
  heads: Map<number, string>
  /** The segments there are, oldest first. */
  segments: StoreSegment[]
}

/** A context with nothing in it. */
export const emptyStore = (): LoadedStore => ({ version: 0, info: null, lines: [], heads: new Map(), segments: [] })

/**
 * The format this app writes. Raised whenever a table of the database changes, or what a column means, and
 * whenever an app that knows the format before would misread a file or lose something of it: such an app opens
 * the file read-only. With every raise goes a step that brings what there is to the new format: an entry in
 * `MIGRATIONS` for a database, as there was one in `UPGRADES` for every format of a file of lines, and
 * `fromLegacy` from the last of those to the first database.
 *
 * 6: a database. The trunk is one chain of pages, each explanation has a summary of its own, the segments say
 * which pages each of them holds, and what opens a segment is worked out for every request and kept nowhere.
 * The vectors and the translations are in tables of the same database.
 *
 * Tables that came later without a new format, which an app from before them never reads and loses nothing
 * by: `lessons` and `lesson_lines`, the spoken lessons (see `lessonStore.ts`). Opening a database of this
 * format makes them where they are missing.
 *
 * A database says its format in the number SQLite keeps for the app in the head of the file (`user_version`):
 * it holds for all tables at once, and is there whether or not anything was explained yet.
 */
export const STORE_VERSION = 6

/** The first format that is a database. Everything before it is a file of lines. */
export const DB_SINCE = 6

// ---- the database ----

const SCHEMA = `
CREATE TABLE IF NOT EXISTS info (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pdf_sha256 TEXT NOT NULL,
  pdf_pages INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  declined_profile_id TEXT,
  declined_model TEXT,
  drop_stale_outside INTEGER NOT NULL DEFAULT 0,
  skipped TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS lines (
  id TEXT PRIMARY KEY,
  pos INTEGER NOT NULL,
  parent TEXT,
  at TEXT NOT NULL,
  lane TEXT NOT NULL,
  page INTEGER,
  api_type TEXT,
  profile TEXT,
  model TEXT,
  effort TEXT,
  sent TEXT,
  zone TEXT,
  step INTEGER NOT NULL DEFAULT 0,
  finish_reason TEXT,
  failed TEXT,
  raw TEXT NOT NULL,
  summary TEXT
);
CREATE INDEX IF NOT EXISTS lines_pos ON lines (pos);
CREATE TABLE IF NOT EXISTS heads (
  page INTEGER PRIMARY KEY,
  leaf TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS segments (
  id TEXT PRIMARY KEY,
  created TEXT NOT NULL,
  profile TEXT NOT NULL,
  model TEXT NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0,
  drop_stale_thinking INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS vector_sets (
  key TEXT PRIMARY KEY,
  pos INTEGER NOT NULL,
  profile_id TEXT NOT NULL,
  profile TEXT NOT NULL,
  model TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vectors (
  line TEXT NOT NULL,
  vector_set TEXT NOT NULL,
  vector BLOB NOT NULL,
  scale REAL NOT NULL,
  PRIMARY KEY (line, vector_set)
);
CREATE TABLE IF NOT EXISTS segment_pages (
  segment TEXT NOT NULL,
  seq INTEGER NOT NULL,
  line TEXT NOT NULL,
  full INTEGER NOT NULL,
  PRIMARY KEY (segment, seq)
);
CREATE TABLE IF NOT EXISTS lessons (
  id TEXT PRIMARY KEY,
  created TEXT NOT NULL,
  zone TEXT,
  ended TEXT,
  seconds INTEGER NOT NULL DEFAULT 0,
  first_page INTEGER,
  last_page INTEGER,
  summary TEXT,
  digest TEXT,
  digest_upto INTEGER
);
CREATE TABLE IF NOT EXISTS lesson_lines (
  id TEXT PRIMARY KEY,
  lesson TEXT NOT NULL,
  pos INTEGER NOT NULL,
  at TEXT NOT NULL,
  api_type TEXT,
  profile TEXT,
  model TEXT,
  effort TEXT,
  sent TEXT,
  zone TEXT,
  step INTEGER NOT NULL DEFAULT 0,
  finish_reason TEXT,
  raw TEXT NOT NULL,
  heard INTEGER
);
CREATE INDEX IF NOT EXISTS lesson_lines_pos ON lesson_lines (lesson, pos);
`

/** What a line says of itself, as the columns of its row, in the order `META_COLUMNS` names them. */
const META_COLUMNS = 'lane, page, api_type, profile, model, effort, sent, zone, step, finish_reason, failed'

function metaValues(meta: StoreLine['meta']): Array<string | number | null> {
  return [
    meta.lane, meta.page, meta.api_type ?? null, meta.by?.profile ?? null, meta.by?.model ?? null, meta.by?.effort ?? null, meta.sent ?? null, meta.zone ?? null,
    meta.step ? 1 : 0, meta.finish ?? null, meta.failed ?? null,
  ]
}

function metaOf(r: Record<string, unknown>): StoreLine['meta'] {
  const text = (name: string): string | undefined => (r[name] === null || r[name] === undefined ? undefined : String(r[name]))
  const meta: StoreLine['meta'] = { lane: String(r['lane']) as Lane, page: r['page'] === null ? null : Number(r['page']) }
  const api = apiTypeOf(text('api_type'))
  if (api) meta.api_type = api
  const profile = text('profile')
  const model = text('model')
  const effort = text('effort')
  if (profile !== undefined && model !== undefined) meta.by = { profile, model, ...(effort ? { effort: effort as NonNullable<StoreLine['meta']['by']>['effort'] } : {}) }
  const sent = text('sent')
  if (sent) meta.sent = sent
  const zone = text('zone')
  if (zone) meta.zone = zone
  if (Number(r['step']) === 1) meta.step = true
  const finish = text('finish_reason')
  if (finish && FINISH_REASONS.includes(finish as FinishReason)) meta.finish = finish as FinishReason
  const failed = text('failed')
  if (failed !== undefined) meta.failed = failed
  return meta
}

/**
 * How a database gets from one format to the next: the entry under 6 brings one of format 6 to format 7, with
 * the statements that change its tables and what they hold. Run inside one step of the database's, so a
 * database is of the one format or the other and never between. None yet: 6 is the first format of a database.
 */
export const MIGRATIONS: Readonly<Record<number, (db: DatabaseSync) => void>> = {}

/** The database is of a later format than this app writes: it is only read, as far as that works, and never written. */
export class NewerStore extends Error {}
/** The database is of an earlier format: it is read as it would be once converted, and written only after it was. */
export class OlderStore extends Error {}
/** The database holds tables and names no format: left by a build from before formats were numbered. */
export class UnversionedStore extends Error {}

const versionOf = (db: DatabaseSync): number => Number((db.prepare('PRAGMA user_version').get() as { user_version?: unknown } | undefined)?.user_version ?? 0)
const hasTables = (db: DatabaseSync): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' LIMIT 1").get() !== undefined

/** The format of the database at `path`. 0 when there is none, or one that holds nothing yet. */
export function databaseVersion(path: string): number {
  if (!existsSync(path)) return 0
  const db = new DatabaseSync(path)
  try {
    return versionOf(db)
  } finally {
    db.close()
  }
}

/** Brings an open database from format `from` to `target`, in one step. Throws when a step is missing; nothing has changed then. */
function migrate(db: DatabaseSync, from: number, target: number, migrations: typeof MIGRATIONS): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    for (let version = from; version < target; version++) {
      const step = migrations[version]
      if (!step) throw new Error(`No step from format ${version}.`)
      step(db)
    }
    db.exec(`PRAGMA user_version = ${Math.trunc(target)}`)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/**
 * Opens the database at `path` for one piece of work, and closes it again: the file is open only while it is
 * read or written, and in between it can be moved or copied like any other. A database that is not there is
 * made, with the tables of the format this app writes.
 *
 * `read`: nothing is written. A database of a later format is read as far as its tables are still what this
 * app knows. One of an earlier format is read as it would be once converted: a copy is brought to the format
 * of this app and read in its place, and the database itself is not touched. Without `read`, either of the two
 * is refused: `NewerStore`, `OlderStore`.
 */
export function withDatabase<T>(path: string, work: (db: DatabaseSync) => T, { read = false, target = STORE_VERSION, migrations = MIGRATIONS } = {}): T {
  let db = new DatabaseSync(ready(path))
  let copy: string | null = null
  try {
    // What is deleted is deleted for good: without this its bytes would stay in the file until they are written over.
    db.exec('PRAGMA secure_delete = ON')
    const version = versionOf(db)
    if (!hasTables(db)) {
      db.exec(SCHEMA)
      db.exec(`PRAGMA user_version = ${Math.trunc(target)}`)
    } else if (version === 0) throw new UnversionedStore('This database names no format.')
    else if (version === target) db.exec(SCHEMA)
    else if (!read) throw version > target ? new NewerStore(`This database is of format ${version}.`) : new OlderStore(`This database is of format ${version}.`)
    else if (version < target) {
      db.close()
      copy = `${path}.reading-${randomUUID()}`
      copyFileSync(path, copy)
      db = new DatabaseSync(copy)
      migrate(db, version, target, migrations)
    }
    return work(db)
  } finally {
    if (db.isOpen) db.close()
    if (copy) rmSync(copy, { force: true })
  }
}

/** Whether a database of format `from` can be brought to the format this app writes: there is a step from every format on the way. */
export function canMigrate(from: number, target: number = STORE_VERSION, migrations = MIGRATIONS): boolean {
  if (from < DB_SINCE || from >= target) return false
  for (let version = from; version < target; version++) if (!migrations[version]) return false
  return true
}

/**
 * Brings the database of a PDF from an earlier format to the one this app writes, when the reader asks for it.
 * The database as it was is kept in the folder `old` beside it, as `context.v6.db`. Returns whether it was
 * converted; throws when that does not work, and the database is then as it was.
 */
export function upgradeDatabase(path: string, target: number = STORE_VERSION, migrations = MIGRATIONS): boolean {
  const version = databaseVersion(path)
  if (!canMigrate(version, target, migrations)) return false
  const folder = join(dirname(path), OLD_FOLDER)
  mkdirSync(folder, { recursive: true })
  const kept = join(folder, `context.v${version}.db`)
  copyFileSync(path, existsSync(kept) ? join(folder, `context.v${version}.${stamp()}.db`) : kept, constants.COPYFILE_EXCL)
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA secure_delete = ON')
    migrate(db, version, target, migrations)
  } finally {
    db.close()
  }
  return true
}

/** What the database holds of a line, to tell what of it has changed since. The message itself is told by being the same object. */
interface Known {
  pos: number
  parent: string | null
  /** What the line says of itself, as its columns have it. */
  meta: string
  summary: string | null
  raw: unknown
}

/**
 * The context of one PDF in its database: what describes it as a whole (one row), its messages in their order,
 * and where each page's thread ends. Read once; from then on what is in memory is written over it, and only
 * what differs is touched, so that a page's screenshot is written once and never again. The vectors of the
 * lines are not its matter: they are written as they are worked out (see below). It only sees to it that none
 * is left of a line that is gone.
 */
export class Store {
  private known = new Map<string, Known>()
  /** Whether the database holds a context: it can be there for a translation alone. */
  hasInfo = false

  constructor(readonly path: string) {}

  /** The format of the database, as it was when it was last read or written. */
  version = 0


  load(): LoadedStore {
    this.version = databaseVersion(this.path)
    const loaded = { ...withDatabase(this.path, (db) => this.read(db), { read: true }), version: this.version }
    this.hasInfo = loaded.info !== null
    return loaded
  }

  private read(db: DatabaseSync): Omit<LoadedStore, 'version'> {
    const row = db.prepare('SELECT * FROM info WHERE id = 1').get() as Record<string, unknown> | undefined
    const info: StoreInfo | null = row
      ? {
          pdf: { sha256: String(row['pdf_sha256']), pages: Number(row['pdf_pages']) },
          createdAt: String(row['created_at']),
          dropStaleOutside: Number(row['drop_stale_outside']) === 1,
          skipped: JSON.parse(String(row['skipped'])) as number[],
        }
      : null
    const lines: StoreLine[] = []
    this.known = new Map()
    for (const r of db.prepare(`SELECT id, pos, parent, at, ${META_COLUMNS}, raw, summary FROM lines ORDER BY pos`).all() as Array<Record<string, unknown>>) {
      const line: StoreLine = {
        id: String(r['id']),
        parent: r['parent'] === null ? null : String(r['parent']),
        at: String(r['at']),
        meta: metaOf(r),
        raw: JSON.parse(String(r['raw'])) as unknown,
      }
      // As the columns say it: what of it changes later is told by comparing with this.
      const meta = JSON.stringify(metaValues(line.meta))
      const summary = r['summary'] === null ? null : String(r['summary'])
      if (summary !== null) line.summary = summary
      this.known.set(line.id, { pos: Number(r['pos']), parent: line.parent, meta, summary, raw: line.raw })
      lines.push(line)
    }
    const heads = new Map<number, string>()
    for (const r of db.prepare('SELECT page, leaf FROM heads ORDER BY page').all() as Array<Record<string, unknown>>) heads.set(Number(r['page']), String(r['leaf']))
    const segments: StoreSegment[] = []
    const byId = new Map<string, StoreSegment>()
    for (const r of db.prepare('SELECT id, created, profile, model, closed, drop_stale_thinking FROM segments ORDER BY created, rowid').all() as Array<Record<string, unknown>>) {
      const segment: StoreSegment = { id: String(r['id']), created: String(r['created']), profile: String(r['profile']), model: String(r['model']), closed: Number(r['closed']) === 1, dropStaleThinking: Number(r['drop_stale_thinking']) === 1, pages: [] }
      byId.set(segment.id, segment)
      segments.push(segment)
    }
    for (const r of db.prepare('SELECT segment, line, full FROM segment_pages ORDER BY segment, seq').all() as Array<Record<string, unknown>>) {
      byId.get(String(r['segment']))?.pages.push({ line: String(r['line']), full: Number(r['full']) === 1 })
    }
    return { info, lines, heads, segments }
  }

  /**
   * Makes the database hold exactly this, in one step: either all of it is written or nothing is. A line is
   * told by its id; one whose message is another object than the one last read or written has its message
   * written anew.
   */
  save(info: StoreInfo, lines: readonly StoreLine[], heads: ReadonlyMap<number, string>, segments: readonly StoreSegment[] = []): void {
    this.known = withDatabase(this.path, (db) => this.write(db, info, lines, heads, segments))
    this.version = STORE_VERSION
    this.hasInfo = true
  }

  private write(db: DatabaseSync, info: StoreInfo, lines: readonly StoreLine[], heads: ReadonlyMap<number, string>, segments: readonly StoreSegment[]): Map<string, Known> {
    const next = new Map<string, Known>()
    db.exec('BEGIN IMMEDIATE')
    try {
      db
        .prepare(
          `INSERT INTO info (id, pdf_sha256, pdf_pages, created_at, drop_stale_outside, skipped) VALUES (1, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET pdf_sha256 = excluded.pdf_sha256, pdf_pages = excluded.pdf_pages,
             created_at = excluded.created_at, drop_stale_outside = excluded.drop_stale_outside, skipped = excluded.skipped`,
        )
        .run(info.pdf.sha256, info.pdf.pages, info.createdAt, info.dropStaleOutside ? 1 : 0, JSON.stringify([...info.skipped].sort((a, b) => a - b)))
      const columns = META_COLUMNS.split(', ')
      const insert = db.prepare(`INSERT INTO lines (id, pos, parent, at, ${META_COLUMNS}, raw, summary) VALUES (?, ?, ?, ?, ${columns.map(() => '?').join(', ')}, ?, ?)`)
      const update = db.prepare(`UPDATE lines SET pos = ?, parent = ?, ${columns.map((name) => `${name} = ?`).join(', ')}, summary = ? WHERE id = ?`)
      const rewrite = db.prepare('UPDATE lines SET raw = ? WHERE id = ?')
      const remove = db.prepare('DELETE FROM lines WHERE id = ?')
      lines.forEach((line, pos) => {
        const values = metaValues(line.meta)
        const meta = JSON.stringify(values)
        const summary = line.summary ?? null
        const known = this.known.get(line.id)
        if (!known) insert.run(line.id, pos, line.parent, line.at, ...values, JSON.stringify(line.raw ?? null), summary)
        else {
          if (known.pos !== pos || known.parent !== line.parent || known.meta !== meta || known.summary !== summary) update.run(pos, line.parent, ...values, summary, line.id)
          if (known.raw !== line.raw) rewrite.run(JSON.stringify(line.raw ?? null), line.id)
        }
        next.set(line.id, { pos, parent: line.parent, meta, summary, raw: line.raw })
      })
      for (const id of this.known.keys()) if (!next.has(id)) remove.run(id)
      // A vector goes with the line it was made from.
      db.exec('DELETE FROM vectors WHERE line NOT IN (SELECT id FROM lines)')
      db.exec('DELETE FROM heads')
      const head = db.prepare('INSERT INTO heads (page, leaf) VALUES (?, ?)')
      for (const [page, leaf] of heads) head.run(page, leaf)
      // The segments are few and small: written anew every time.
      db.exec('DELETE FROM segment_pages')
      db.exec('DELETE FROM segments')
      const segment = db.prepare('INSERT INTO segments (id, created, profile, model, closed, drop_stale_thinking) VALUES (?, ?, ?, ?, ?, ?)')
      const page = db.prepare('INSERT INTO segment_pages (segment, seq, line, full) VALUES (?, ?, ?, ?)')
      // Oldest first, which is the order they come back in: by when each was begun.
      for (const s of [...segments].sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : 0))) {
        segment.run(s.id, s.created, s.profile, s.model, s.closed ? 1 : 0, s.dropStaleThinking ? 1 : 0)
        s.pages.forEach((entry, seq) => page.run(s.id, seq, entry.line, entry.full ? 1 : 0))
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return next
  }
}

// ---- vectors ----

/** What a database holds of vectors: the embedding models there are sets of, the one the reader did not want, and the vectors. */
export interface StoredVectors {
  embedders: StoreEmbedder[]
  declined: { profileId: string; model: string } | null
  vectors: StoreVector[]
}

/** The vectors of a PDF's questions and answers: one row for each, by the line it was made from and the key of its set. */
export function loadVectors(path: string): StoredVectors {
  if (!existsSync(path)) return { embedders: [], declined: null, vectors: [] }
  return withDatabase(path, (db) => {
    const embedders = (db.prepare('SELECT key, profile_id, profile, model FROM vector_sets ORDER BY pos').all() as Array<Record<string, unknown>>).map(
      (r): StoreEmbedder => ({ key: String(r['key']), profileId: String(r['profile_id']), profile: String(r['profile']), model: String(r['model']) }),
    )
    const row = db.prepare('SELECT declined_profile_id, declined_model FROM info WHERE id = 1').get() as Record<string, unknown> | undefined
    const declined = row && row['declined_profile_id'] !== null && row['declined_model'] !== null ? { profileId: String(row['declined_profile_id']), model: String(row['declined_model']) } : null
    const vectors = (db.prepare('SELECT v.line, v.vector_set, v.vector, v.scale FROM vectors v JOIN lines l ON l.id = v.line ORDER BY l.pos, v.vector_set').all() as Array<Record<string, unknown>>).map(
      (r): StoreVector => ({ type: 'vector', of: String(r['line']), set: String(r['vector_set']), vector: Buffer.from(r['vector'] as Uint8Array).toString('base64'), scale: Number(r['scale']) }),
    )
    return { embedders, declined, vectors }
  }, { read: true })
}

/**
 * Notes which sets of vectors a PDF has, and the embedding model the reader did not want one of. Throws when
 * the PDF has no context yet: there is nothing to have vectors of.
 */
export function saveVectorSets(path: string, embedders: readonly StoreEmbedder[], declined: { profileId: string; model: string } | null): void {
  if (!existsSync(path)) throw new Error('These slides have no explanations yet.')
  withDatabase(path, (db) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const done = db.prepare('UPDATE info SET declined_profile_id = ?, declined_model = ? WHERE id = 1').run(declined?.profileId ?? null, declined?.model ?? null)
      if (Number(done.changes) === 0) throw new Error('These slides have no explanations yet.')
      db.exec('DELETE FROM vector_sets')
      const add = db.prepare('INSERT INTO vector_sets (key, pos, profile_id, profile, model) VALUES (?, ?, ?, ?, ?)')
      embedders.forEach((e, pos) => add.run(e.key, pos, e.profileId, e.profile, e.model))
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  })
}

/** Keeps vectors, each by the line it was made from. One whose line is gone is not kept. */
export function addVectors(path: string, records: readonly StoreVector[]): void {
  withDatabase(path, (db) => {
    const add = db.prepare('INSERT OR REPLACE INTO vectors (line, vector_set, vector, scale) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM lines WHERE id = ?)')
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const record of records) add.run(record.of, record.set, Buffer.from(record.vector, 'base64'), record.scale, record.of)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  })
}

/** Gives up the vectors of one set. */
export function dropVectors(path: string, set: string): void {
  if (!existsSync(path)) return
  withDatabase(path, (db) => void db.prepare('DELETE FROM vectors WHERE vector_set = ?').run(set))
}

/** Reads the context of a PDF. Empty when there is none. */
export function loadStore(path: string): LoadedStore {
  if (!existsSync(path)) return emptyStore()
  return new Store(path).load()
}

/**
 * Leaves, where the context was kept up to format 5, a file that holds nothing but a header of the format in
 * use. An app from before the database finds it, takes the context for one of a later version and leaves it
 * alone: without it, it would find no context and begin one of its own beside the database.
 */
export function writeStub(pdfPath: string, info: StoreInfo): void {
  // With everything a header had then, so that such an app reads it as one.
  const stub = { type: 'header', version: STORE_VERSION, request: {}, pdf: info.pdf, createdAt: info.createdAt, movedTo: basename(storePathFor(pdfPath)) }
  writeFileSync(ready(legacyPathFor(pdfPath)), JSON.stringify(stub) + '\n', 'utf8')
}

/** Where the files a newer one took the place of are kept, within the folder of the PDF. */
export const OLD_FOLDER = 'old'

/** The time as it stands in the name of a backup. */
const stamp = (): string => new Date().toISOString().replace(/[:.]/g, '-')

/** Moves a context file out of the way, to the folder `old` beside it, instead of deleting it. Returns the backup path. */
export function archiveStore(path: string): string | null {
  if (!existsSync(path)) return null
  const [, name, ending] = /^(.*?)(\.[^.]+)$/.exec(basename(path)) ?? [null, basename(path), '']
  const backup = ready(join(dirname(path), OLD_FOLDER, `${name}.${stamp()}${ending}`))
  renameSync(path, backup)
  return backup
}

export function newLine(parent: string | null, lane: Lane, page: number | null, raw: unknown): StoreLine {
  return { id: randomUUID(), parent, at: new Date().toISOString(), meta: { lane, page }, raw }
}

// ---- files of the formats before the database ----

/** A file of lines as it was read. */
export interface LegacyStore {
  header: StoreHeader | null
  lines: StoreLine[]
  heads: Map<number, string>
  skipped: Set<number>
}

/** A line of a file as it was parsed, whatever format it has. */
export type StoreRecord = Record<string, unknown>

/**
 * How a file of lines gets from one format to the next: the entry under 3 turns the lines of a file of format 3
 * into those of format 4. The number in the header is changed by `upgradeRecords`. Formats 1 and 2 are not
 * converted: their files can only be read. From 5 on the context is a database: see `fromLegacy`.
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

/** Whether a context of format `from` can be brought to the one this app writes: a file of lines, or a database of an earlier format. */
export function canUpgrade(from: number, upgrades = UPGRADES): boolean {
  if (from >= DB_SINCE) return canMigrate(from)
  if (from < 3) return false
  for (let version = from; version < DB_SINCE - 1; version++) if (!upgrades[version]) return false
  return true
}

/** The records of a file of lines. A line that does not parse is skipped: see `loadLegacy`. */
function recordsOf(path: string): StoreRecord[] {
  const records: StoreRecord[] = []
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    try {
      if (line.trim()) records.push(JSON.parse(line) as StoreRecord)
    } catch {
      // A write that was cut off.
    }
  }
  return records
}

/** Brings the records of a file of lines to the last format such files had, step by step. */
function upgradeRecords(records: StoreRecord[], from: number, upgrades = UPGRADES): StoreRecord[] {
  for (let version = from; version < DB_SINCE - 1; version++) {
    const upgrade = upgrades[version]
    if (!upgrade) throw new Error(`No upgrade from format ${version}.`)
    records = upgrade(records).map((record) => (isHeader(record) ? { ...record, version: version + 1 } : record))
  }
  return records
}

/**
 * Brings the context of a PDF from a file of lines to the database this app writes. The file as it was goes to
 * the folder `old` beside it, as `context.v3.jsonl`. Returns whether it was converted; throws when that does
 * not work, and the file is then as it was and the database holds no context.
 */
export function upgradeStore(pdfPath: string, upgrades = UPGRADES): boolean {
  const from = legacyPathFor(pdfPath)
  const to = storePathFor(pdfPath)
  if (!existsSync(from)) return false
  // A database can be there already, holding translations and no context. One with a context is not written over.
  const made = !existsSync(to)
  if (!made && loadStore(to).info) return false
  const read = recordsOf(from)
  const version = (read as unknown[]).find(isHeader)?.version
  if (version === undefined || !canUpgrade(version, upgrades)) return false
  const records = upgradeRecords(read, version, upgrades)
  if (!records.some(isHeader)) throw new Error('The upgrade lost the header.')
  const converted = fromLegacy(parseLegacy(records))
  if (!converted.info) throw new Error('The upgrade lost the header.')
  try {
    // In one step: the database holds all of the context or nothing of it.
    new Store(to).save(converted.info, converted.lines, converted.heads, converted.segments)
  } catch (error) {
    if (made) rmSync(to, { force: true })
    throw error
  }
  // Copied, not moved: at no moment is there no file in its place.
  const folder = join(dirname(from), OLD_FOLDER)
  mkdirSync(folder, { recursive: true })
  const kept = join(folder, `context.v${version}.jsonl`)
  copyFileSync(from, existsSync(kept) ? join(folder, `context.v${version}.${stamp()}.jsonl`) : kept, constants.COPYFILE_EXCL)
  writeStub(pdfPath, converted.info)
  return true
}

/**
 * What a file of lines of format 5 holds, as the database has it. There the trunk is one chain from the first
 * page to the last, and what opens a segment is worked out for each request: so the lines that marked a
 * segment's start, the pages repeated there and the summaries of whole segments go, the summaries a segment's
 * first page was sent with are taken off it, and every page follows the one before it. No page has a summary
 * of its own yet, and there is no segment: both come with the next page that is explained. A message held the
 * stamp of its time there; that is taken off too, and the zone it names is noted on the reply to the message,
 * from which the stamp is worked out again when the message is sent.
 */
export function fromLegacy(legacy: LegacyStore): LoadedStore {
  if (!legacy.header) return emptyStore()
  const kept = new Set<string>()
  const lines: StoreLine[] = []
  let last: StoreLine | null = null
  // The zone the message being answered was stamped in, until the reader's next message.
  let zone: string | null = null
  for (const line of legacy.lines) {
    if (line.meta.lane !== 'trunk' && line.meta.lane !== 'branch') continue
    // What hung off something that is gone has nothing to follow.
    if (line.meta.lane === 'branch' && !(line.parent && kept.has(line.parent))) continue
    const { segment: _segment, dropStaleThinking: _drop, ...meta } = line.meta
    const next: StoreLine = { ...line, meta }
    if (line.meta.lane === 'trunk' && !(line.parent && kept.has(line.parent))) next.parent = last?.id ?? null
    const content = (next.raw as { content?: unknown } | null)?.content
    if (roleOf(next) === 'user' && !meta.step) zone = null
    if (Array.isArray(content) && meta.parts) {
      const parts = partsOf(next)
      const stamp = (content as Array<{ text?: unknown }>).find((_, i) => parts[i] === 'time')
      if (typeof stamp?.text === 'string') zone = zoneOfTag(stamp.text)
      // Only what the message itself holds is kept.
      next.raw = { ...(next.raw as object), content: content.filter((_, i) => parts[i] === 'own') }
    }
    delete next.meta.parts
    if (roleOf(next) === 'assistant' && zone) next.meta.zone = zone
    kept.add(next.id)
    lines.push(next)
    if (next.meta.lane === 'trunk' && roleOf(next) === 'assistant' && !next.meta.step) last = next
  }
  const heads = new Map([...legacy.heads].filter(([, leaf]) => kept.has(leaf)))
  const { version: _version, type: _type, provider: _provider, request: _request, ...header } = legacy.header
  return {
    version: STORE_VERSION,
    info: { ...header, dropStaleOutside: false, skipped: [...legacy.skipped].sort((a, b) => a - b) },
    lines,
    heads,
    segments: [],
  }
}

/**
 * Reads a context file of lines. A line that does not parse is skipped: the only way to get one is a write cut
 * off mid-line, and that message was never used.
 */
export function loadLegacy(path: string): LegacyStore {
  if (!existsSync(path)) return { header: null, lines: [], heads: new Map(), skipped: new Set() }
  return parseLegacy(recordsOf(path))
}

function parseLegacy(records: StoreRecord[]): LegacyStore {
  const heads = new Map<number, string>()
  let skipped = new Set<number>()
  let header: StoreHeader | null = null
  const lines: StoreLine[] = []
  for (const parsed of records as unknown[]) {
    if (isHeader(parsed)) {
      header = parsed
      // For a day vectors stood in this file, and its header named their models. They have a file of their own
      // now: what is left of them here is not read.
      delete (header as { embedders?: unknown }).embedders
      delete (header as { embedderDeclined?: unknown }).embedderDeclined
    }
    else if (isSkips(parsed)) skipped = new Set(parsed.pages)
    else if (isHead(parsed)) heads.set(parsed.page, parsed.leaf)
    else if (isLine(parsed)) {
      // A reply that was broken off was marked so, with nothing but that it was: how is told by what went wrong, if anything did.
      const meta = parsed.meta as StoreLine['meta'] & { stopped?: unknown }
      if (meta.stopped) meta.finish = meta.failed ? 'error' : 'interrupted'
      delete meta.stopped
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

/** Whether a line is the app's note that a reply was broken off there, by the reader or by an error. */
export function brokenOff(line: StoreLine): boolean {
  return roleOf(line) !== 'assistant' && line.meta.finish !== undefined
}

export function roleOf(line: StoreLine): string {
  return (line.raw as { role?: string } | null)?.role ?? ''
}

/** Trunk explanations, one per explained page, in page order: the message each explanation ends with. Removed pages are missing. */
export function trunkReplies(lines: StoreLine[]): StoreLine[] {
  return lines.filter((l) => l.meta.lane === 'trunk' && roleOf(l) === 'assistant' && !l.meta.step)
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
 * The messages a line follows on, from the first page of the trunk down to it: walk `parent` pointers from
 * `leafId` back to the root. What of them is sent is another matter: see `Session.sent`.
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
