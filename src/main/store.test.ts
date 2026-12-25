import { mkdtempSync, readFileSync, readdirSync, appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { StoreHeader, StoreInfo, StoreLine } from '../shared/types'
import { DatabaseSync } from 'node:sqlite'
import {
  MIGRATIONS, NewerStore, OlderStore, STORE_VERSION, Store, UPGRADES, UnversionedStore, addVectors, archiveStore, canMigrate, databaseVersion, upgradeDatabase, withDatabase, canUpgrade, chainTo, fromLegacy, legacyPathFor, loadLegacy, loadStore, newLine, partsOf, storePathFor, threadOf, trunkReplies, upgradeStore,
  type StoreRecord,
} from './store'
import { ready } from './files'

const info: StoreInfo = {
  pdf: { sha256: 'abc', pages: 2 }, createdAt: '2026-01-01T00:00:00.000Z',
  dropStaleOutside: false, skipped: [],
}

/** As a file of lines began. */
const header: StoreHeader = {
  type: 'header', version: 1, provider: 'anthropic', request: {},
  pdf: { sha256: 'abc', pages: 2 }, createdAt: '2026-01-01T00:00:00.000Z',
}

function tmpPdf(): string {
  return join(mkdtempSync(join(tmpdir(), 'tutor-')), 'lecture.pdf')
}

function tmpDb(): string {
  return storePathFor(tmpPdf())
}

/** A file of lines, as the formats before the database had it, holding these records. */
function legacyFile(records: unknown[], pdf: string = tmpPdf()): string {
  const path = ready(legacyPathFor(pdf))
  writeFileSync(path, records.map((r) => JSON.stringify(r) + '\n').join(''), 'utf8')
  return path
}

/** page1 user -> page1 reply -> page2 user -> page2 reply, plus a Q&A on page 1. */
function sample() {
  const u1 = newLine(null, 'trunk', 1, { role: 'user', content: 'p1' })
  const a1 = newLine(u1.id, 'trunk', 1, { role: 'assistant', content: [{ type: 'text', text: 'e1' }] })
  const u2 = newLine(a1.id, 'trunk', 2, { role: 'user', content: 'p2' })
  const a2 = newLine(u2.id, 'trunk', 2, { role: 'assistant', content: [{ type: 'text', text: 'e2' }] })
  const q1 = newLine(a1.id, 'branch', 1, { role: 'user', content: 'q' })
  const r1 = newLine(q1.id, 'branch', 1, { role: 'assistant', content: [{ type: 'text', text: 'r' }] })
  return { u1, a1, u2, a2, q1, r1, all: [u1, a1, u2, a2, q1, r1] }
}

/** The same as a file of lines had it: one segment, begun by its system line. */
function legacySample() {
  const sys = newLine(null, 'system', null, null)
  const s = sample()
  s.u1.parent = sys.id
  return { ...s, sys, all: [sys, ...s.all] }
}

describe('store path', () => {
  it('is in the folder kept for the PDF, inside the one folder its directory has for that', () => {
    expect(storePathFor(join('course', '第3讲 梯度下降.pdf'))).toBe(join('course', '.tutor', '第3讲 梯度下降', 'context.db'))
    expect(storePathFor(join('a', 'b.PDF'))).toBe(join('a', '.tutor', 'b', 'context.db'))
    // A name no folder can have on Windows.
    expect(storePathFor(join('a', 'Lecture 1..pdf'))).toBe(join('a', '.tutor', 'Lecture 1._', 'context.db'))
    expect(legacyPathFor(join('a', 'b.pdf'))).toBe(join('a', '.tutor', 'b', 'context.jsonl'))
  })
})

describe('the database', () => {
  it('keeps raw messages byte-identical', () => {
    const path = tmpDb()
    const signature = 'EqQBCkgIAxABGAIiQL+/=='.repeat(50)
    const raw = {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: '摘要\n第二行 "引号" \\frac{1}{2}', signature },
        { type: 'text', text: '讲解 $\\theta$\n\n$$J(\\theta)$$' },
      ],
      unknown_future_field: { kept: true },
    }
    const line = newLine(null, 'trunk', 1, raw)
    line.summary = 'What page 1 holds.'
    const store = new Store(path)
    const segments = [
      { id: 's1', created: '2026-01-01T00:00:00.000Z', profile: 'P', model: 'm', closed: true, dropStaleThinking: true, pages: [{ line: line.id, full: true }, { line: 'another', full: false }] },
      { id: 's2', created: '2026-01-01T00:00:00.000Z', profile: 'Q', model: 'n', closed: false, dropStaleThinking: false, pages: [] },
      { id: 's0', created: '2026-01-02T00:00:00.000Z', profile: 'Q', model: 'n', closed: false, dropStaleThinking: false, pages: [] },
    ]
    store.save({ ...info, dropStaleOutside: true, skipped: [5, 3] }, [line], new Map([[1, line.id]]), segments)

    const loaded = loadStore(path)
    expect(loaded.info).toEqual({ ...info, dropStaleOutside: true, skipped: [3, 5] })
    // The segments come back by when they were begun, each with its pages in their order. Two begun at the
    // same moment stay as they were handed over.
    expect(loaded.segments).toEqual(segments)
    store.save(info, [line], new Map(), [segments[2], segments[1], segments[0]])
    expect(store.load().segments.map((s) => s.id)).toEqual(['s2', 's1', 's0'])
    expect(loaded.lines).toEqual([line])
    expect(loaded.heads).toEqual(new Map([[1, line.id]]))
    expect(JSON.stringify(loaded.lines[0].raw)).toBe(JSON.stringify(raw))
  })

  it('gives back all a line says of itself, each in a column of its own', () => {
    const path = tmpDb()
    const page = newLine(null, 'trunk', 3, { role: 'user', content: [] })
    const step = newLine(page.id, 'trunk', 3, { role: 'assistant', content: [] })
    step.meta = { ...step.meta, api_type: 'openai-responses', by: { profile: 'P, with a comma', model: 'm' }, sent: '2026-01-01T10:00:00.000Z', zone: 'Europe/Berlin', step: true }
    const reply = newLine(step.id, 'branch', 3, { role: 'assistant', content: [] })
    reply.meta = { ...reply.meta, api_type: 'anthropic-messages', by: { profile: 'P', model: 'm', effort: 'high' } }
    const note = newLine(reply.id, 'branch', 3, { role: 'user', content: 'broken off' })
    note.meta = { ...note.meta, step: true, finish: 'error', failed: 'why' }
    reply.meta.finish = 'stop'
    step.meta.finish = 'tool_calls'
    const none = newLine(null, 'branch', null, { role: 'user', content: 'plain' })
    const lines = [page, step, reply, note, none]
    const store = new Store(path)
    store.save(info, lines, new Map())
    expect(loadStore(path).lines).toEqual(lines)
    // What a line does not say is not there, rather than there and empty.
    expect(loadStore(path).lines.map((l) => Object.keys(l.meta))).toEqual([
      ['lane', 'page'], ['lane', 'page', 'api_type', 'by', 'sent', 'zone', 'step', 'finish'], ['lane', 'page', 'api_type', 'by', 'finish'], ['lane', 'page', 'step', 'finish', 'failed'], ['lane', 'page'],
    ])
    // What the pieces of a message are is not kept: the database holds nothing of a message but its own.
    page.meta.parts = ['own']
    store.save(info, lines, new Map())
    expect(loadStore(path).lines[0].meta).toEqual({ lane: 'trunk', page: 3 })
    // The columns can be read without the app: which page, which model, when it was asked for.
    const rows = withDatabase(path, (db) => db.prepare('SELECT lane, page, api_type, profile, model, effort, sent, zone, step, finish_reason, failed FROM lines ORDER BY pos').all())
    expect(rows[0]).toMatchObject({ lane: 'trunk', page: 3, profile: null, zone: null, step: 0 })
    expect(rows[1]).toMatchObject({ sent: '2026-01-01T10:00:00.000Z', zone: 'Europe/Berlin' })
    expect(rows[2]).toMatchObject({ lane: 'branch', api_type: 'anthropic-messages', profile: 'P', model: 'm', effort: 'high', sent: null })
    expect(rows.map((r) => r['finish_reason'])).toEqual([null, 'tool_calls', 'stop', 'error', null])
    expect(rows[3]).toMatchObject({ step: 1, failed: 'why' })
    expect(rows[4]).toMatchObject({ page: null })
  })

  it('is empty where there is no file, and makes none by being asked', () => {
    const path = tmpDb()
    expect(loadStore(path)).toEqual({ version: 0, info: null, lines: [], heads: new Map(), segments: [] })
    expect(existsSync(path)).toBe(false)
  })

  it('holds exactly what was saved last: lines that went are gone, new ones stand where they were put', () => {
    const path = tmpDb()
    const s = sample()
    const store = new Store(path)
    store.save(info, s.all, new Map([[1, s.r1.id]]))
    // A page between the two, the question gone, a summary written, the page after it moved behind the new one.
    const u = newLine(s.a1.id, 'trunk', 2, { role: 'user', content: 'between' })
    const a = newLine(u.id, 'trunk', 2, { role: 'assistant', content: [{ type: 'text', text: 'e' }] })
    s.u2.parent = a.id
    s.a1.summary = 'One.'
    s.a1.meta.by = { profile: 'P', model: 'm' }
    const next = [s.u1, s.a1, u, a, s.u2, s.a2]
    const segment = { id: 's', created: '2026-01-01T00:00:00.000Z', profile: 'P', model: 'm', closed: false, dropStaleThinking: false, pages: [{ line: s.u2.id, full: true }] }
    store.save({ ...info, skipped: [2] }, next, new Map(), [segment])
    expect(store.load()).toEqual({ version: STORE_VERSION, info: { ...info, skipped: [2] }, lines: next, heads: new Map(), segments: [segment] })
    // A segment that is not handed over any more is gone, with the pages it listed.
    store.save({ ...info, skipped: [2] }, next, new Map())
    expect(store.load().segments).toEqual([])
    expect(loadStore(path).lines).toEqual(next)
    expect(readFileSync(path).includes(s.q1.id)).toBe(false)
  })

  it('writes a message again only when it is another object', () => {
    const path = tmpDb()
    const s = sample()
    const store = new Store(path)
    store.save(info, s.all, new Map())
    // Changed in place: taken for the same message, as nothing in the app changes one that way.
    ;(s.u1.raw as { content: string }).content = 'changed in place'
    store.save(info, s.all, new Map())
    expect((store.load().lines[0].raw as { content: string }).content).toBe('p1')
    const loaded = store.load().lines
    loaded[0].raw = { role: 'user', content: 'another object' }
    store.save(info, loaded, new Map())
    expect((loadStore(path).lines[0].raw as { content: string }).content).toBe('another object')
  })

  it('takes all of a save or nothing', () => {
    const path = tmpDb()
    const s = sample()
    const store = new Store(path)
    store.save(info, s.all, new Map())
    // The same id twice: the second cannot be written.
    expect(() => store.save({ ...info, skipped: [9] }, [...s.all.slice(0, 2), { ...s.q1, id: 'new' }, { ...s.r1, id: 'new' }], new Map())).toThrow()
    expect(store.load()).toEqual({ version: STORE_VERSION, info, lines: s.all, heads: new Map(), segments: [] })
    // And goes on as if it had not been tried.
    store.save(info, s.all.slice(0, 4), new Map())
    expect(loadStore(path).lines).toEqual(s.all.slice(0, 4))
  })

  it('archives instead of deleting', () => {
    const path = tmpDb()
    new Store(path).save(info, [], new Map())
    const backup = archiveStore(path)
    expect(existsSync(path)).toBe(false)
    expect(backup && existsSync(backup)).toBe(true)
    // In the folder `old` beside it, like what an upgrade leaves behind.
    expect(backup && dirname(backup)).toBe(join(dirname(path), 'old'))
    expect(backup).toMatch(/context\.[^\\/]+\.db$/)
    expect(archiveStore(path)).toBeNull()
  })
})

describe('the format of a database', () => {
  /** A database as an app of an earlier format left it: with a table that format had and this one has not. */
  const earlier = (version: number): { path: string; s: ReturnType<typeof sample> } => {
    const path = tmpDb()
    const s = sample()
    new Store(path).save({ ...info, skipped: [3] }, s.all, new Map([[1, s.r1.id]]))
    const db = new DatabaseSync(path)
    db.exec(`CREATE TABLE old_notes (text TEXT); INSERT INTO old_notes VALUES ('kept from before'); PRAGMA user_version = ${version}`)
    db.close()
    return { path, s }
  }
  /** Steps as later formats would bring them: each moves what the format before kept elsewhere, and says that it ran. */
  const steps = {
    6: (db: DatabaseSync) => db.exec("ALTER TABLE old_notes RENAME TO notes_5; INSERT INTO notes_5 VALUES ('step 6')"),
    7: (db: DatabaseSync) => db.exec("UPDATE info SET skipped = '[9]'; INSERT INTO notes_5 VALUES ('step 7')"),
  }
  const tables = (path: string): string[] => {
    const db = new DatabaseSync(path)
    try {
      return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name)
    } finally {
      db.close()
    }
  }

  it('is said in the head of the file, for all of its tables, whether or not anything was explained yet', () => {
    const path = tmpDb()
    expect(databaseVersion(path)).toBe(0)
    // A table of something else than a context is enough to make the database: it has its format from then on.
    withDatabase(path, (db) => db.exec('CREATE TABLE "translation-de" (page INTEGER)'))
    expect(databaseVersion(path)).toBe(STORE_VERSION)
    expect(loadStore(path)).toEqual({ version: STORE_VERSION, info: null, lines: [], heads: new Map(), segments: [] })
    expect(tables(path)).not.toContain('version')
    expect(withDatabase(path, (db) => (db.prepare('PRAGMA table_info(info)').all() as Array<{ name: string }>).map((c) => c.name))).not.toContain('version')
  })

  it('is refused when the database names none: one left by a build from before formats were numbered', () => {
    const { path } = earlier(0)
    expect(() => loadStore(path)).toThrow(UnversionedStore)
    expect(() => new Store(path).save(info, [], new Map())).toThrow(UnversionedStore)
  })

  it('lets a database of a later format be read, and never written', () => {
    const { path, s } = earlier(STORE_VERSION + 1)
    const before = readFileSync(path)
    expect(loadStore(path)).toMatchObject({ version: STORE_VERSION + 1, info: { skipped: [3] }, lines: s.all })
    expect(() => new Store(path).save(info, [], new Map())).toThrow(NewerStore)
    expect(() => addVectors(path, [])).toThrow(NewerStore)
    expect(readFileSync(path).equals(before)).toBe(true)
    expect(canMigrate(STORE_VERSION + 1)).toBe(false)
  })

  it('reads a database of an earlier format as it would be once converted, and leaves it as it is', () => {
    const { path, s } = earlier(6)
    const before = readFileSync(path)
    const read = withDatabase(path, (db) => ({
      notes: (db.prepare('SELECT text FROM notes_5').all() as Array<{ text: string }>).map((r) => r.text),
      skipped: (db.prepare('SELECT skipped FROM info').get() as { skipped: string }).skipped,
      lines: (db.prepare('SELECT id FROM lines ORDER BY pos').all() as Array<{ id: string }>).map((r) => r.id),
    }), { read: true, target: 8, migrations: steps })
    expect(read).toEqual({ notes: ['kept from before', 'step 6', 'step 7'], skipped: '[9]', lines: s.all.map((l) => l.id) })
    // The database itself was not touched, and nothing is left beside it of the copy that was read.
    expect(readFileSync(path).equals(before)).toBe(true)
    expect(readdirSync(dirname(path))).toEqual(['context.db'])
    // It is not written before it is converted.
    expect(() => withDatabase(path, () => 0, { target: 8, migrations: steps })).toThrow(OlderStore)
  })

  it('converts a database step by step when asked to, and keeps it as it was in a folder beside it', () => {
    const { path } = earlier(6)
    const before = readFileSync(path)
    expect(canMigrate(6, 8, steps)).toBe(true)
    expect(upgradeDatabase(path, 8, steps)).toBe(true)
    expect(databaseVersion(path)).toBe(8)
    expect(tables(path)).toContain('notes_5')
    expect(tables(path)).not.toContain('old_notes')
    expect(loadStore(path).info?.skipped).toEqual([9])
    expect(readdirSync(join(dirname(path), 'old'))).toEqual(['context.v6.db'])
    expect(readFileSync(join(dirname(path), 'old', 'context.v6.db')).equals(before)).toBe(true)
    // Done once; and one kept from an earlier time is not written over.
    expect(upgradeDatabase(path, 8, steps)).toBe(false)
    const again = earlier(7)
    ready(join(dirname(again.path), 'old', 'context.v7.db'))
    writeFileSync(join(dirname(again.path), 'old', 'context.v7.db'), 'kept before')
    expect(upgradeDatabase(again.path, 8, { 7: () => {} })).toBe(true)
    expect(readdirSync(join(dirname(again.path), 'old'))).toHaveLength(2)
  })

  it('changes nothing when a step fails or is missing', () => {
    const failing = { 6: steps[6], 7: (): void => { throw new Error('broken') } }
    const { path } = earlier(6)
    const before = readFileSync(path)
    expect(() => upgradeDatabase(path, 8, failing)).toThrow('broken')
    // The first step was taken back with the second: the database is of the format it had, table for table.
    expect(databaseVersion(path)).toBe(6)
    expect(tables(path)).toContain('old_notes')
    expect(tables(path)).not.toContain('notes_5')
    expect(() => withDatabase(path, () => 0, { read: true, target: 8, migrations: failing })).toThrow('broken')
    expect(readdirSync(dirname(path)).sort()).toEqual(['context.db', 'old'])
    // Without a step from every format on the way it is not converted at all, and nothing is kept for it.
    const other = earlier(6)
    expect(canMigrate(6, 8, { 6: steps[6] })).toBe(false)
    expect(upgradeDatabase(other.path, 8, { 6: steps[6] })).toBe(false)
    expect(readdirSync(dirname(other.path))).toEqual(['context.db'])
    expect(readFileSync(path).length).toBe(before.length)
    // This app has no step yet: 6 is the first format of a database.
    expect(Object.keys(MIGRATIONS)).toEqual([])
    expect(canMigrate(STORE_VERSION)).toBe(false)
  })
})

describe('a file of lines', () => {
  it('skips a line cut off mid-write and keeps the rest', () => {
    const line = newLine(null, 'trunk', 1, { role: 'user', content: 'p1' })
    const path = legacyFile([header, line])
    appendFileSync(path, '{"id":"x","parent":null,"raw":{"role":"assis', 'utf8')
    const loaded = loadLegacy(path)
    expect(loaded.header).toEqual(header)
    expect(loaded.lines).toEqual([line])
  })

  it('is empty when it is missing', () => {
    expect(loadLegacy(join(tmpdir(), 'does-not-exist.jsonl'))).toEqual({ header: null, lines: [], heads: new Map(), skipped: new Set() })
  })

  it('still loads when the header carries the model field that is no longer written', () => {
    const line = newLine(null, 'trunk', 1, { role: 'user', content: 'p1' })
    const loaded = loadLegacy(legacyFile([{ ...header, model: 'claude-opus-5-5' }, line]))
    expect(loaded.header?.pdf).toEqual(header.pdf)
    expect(loaded.lines).toEqual([line])
  })

  it('does not give what an earlier build left of vectors in it', () => {
    const { all, r1 } = legacySample()
    const old = { ...header, embedders: [{ key: 'e1', profileId: 'p', profile: 'P', model: 'm' }], embedderDeclined: { profileId: 'q', model: 'n' } }
    const loaded = loadLegacy(legacyFile([old, ...all, { type: 'vector', of: r1.id, set: 'e1', vector: 'AAAA', scale: 0.01 }]))
    expect(loaded.lines).toHaveLength(all.length)
    expect(loaded.header).toEqual(header)
  })

  it('ends a thread at the newest message of the page, unless a head record moves it', () => {
    const s = legacySample()
    const again = newLine(s.q1.id, 'branch', 1, { role: 'assistant', content: [{ type: 'text', text: 'r2' }] })
    expect(loadLegacy(legacyFile([header, ...s.all])).heads).toEqual(new Map([[1, s.r1.id]]))
    // A regenerated answer was appended under the same question and became the end.
    let loaded = loadLegacy(legacyFile([header, ...s.all, again]))
    expect(threadOf(loaded.lines, loaded.heads.get(1))).toEqual([s.q1, again])
    // Deleting the question moved the end back to the explanation: the thread is empty.
    loaded = loadLegacy(legacyFile([header, ...s.all, again, { type: 'head', page: 1, leaf: s.a1.id, at: '2026-01-01T00:00:00.000Z' }, { type: 'skips', pages: [4], at: 't' }]))
    expect(threadOf(loaded.lines, loaded.heads.get(1))).toEqual([])
    expect(loaded.skipped).toEqual(new Set([4]))
  })
})

describe('the pieces of a message', () => {
  const stamp = '<current_time>2026-01-01 星期四 10:00 UTC+01:00 Europe/Berlin</current_time>'
  const content = [{ type: 'text', text: stamp }, { type: 'text', text: 'What came before, in any words.' }, { type: 'image', source: {} }, { type: 'text', text: 'page 31' }]

  it('are what the line says they are, whatever they hold', () => {
    const line = newLine(null, 'trunk', 31, { role: 'user', content })
    line.meta.parts = ['time', 'summaries', 'own', 'own']
    expect(partsOf(line)).toEqual(['time', 'summaries', 'own', 'own'])
    // A question that looks like a time stamp is still the reader's.
    const question = newLine(null, 'branch', 1, { role: 'user', content: [{ type: 'text', text: stamp }, { type: 'text', text: stamp }] })
    question.meta.parts = ['time', 'own']
    expect(partsOf(question)).toEqual(['time', 'own'])
  })

  it('are the message\'s own where the line says nothing, whatever they hold', () => {
    const old = [{ type: 'text', text: stamp }, { type: 'text', text: '以下是这份课件前面各页的概述。这些页的截图……\n\n第 1 页：……' }, { type: 'image', source: {} }, { type: 'text', text: '第 31 页，共 60 页。' }]
    expect(partsOf(newLine(null, 'trunk', 31, { role: 'user', content: old }))).toEqual(['own', 'own', 'own', 'own'])
    // A list that is too short says nothing of the rest.
    const short = newLine(null, 'trunk', 31, { role: 'user', content: old })
    short.meta.parts = ['time']
    expect(partsOf(short)).toEqual(['time', 'own', 'own', 'own'])
    expect(partsOf(newLine(null, 'branch', 1, { role: 'user', content: 'plain' }))).toEqual([])
  })

  it('are told by their looks only in a file of a format before 5, where it is read, and nothing is written for it', () => {
    const old = [{ type: 'text', text: stamp }, { type: 'text', text: '以下是这份课件前面各页的概述。这些页的截图……\n\n第 1 页：……' }, { type: 'image', source: {} }, { type: 'text', text: '第 31 页，共 60 页。' }]
    const lines = (): StoreLine[] => {
      const sys = newLine(null, 'system', null, null)
      const first = newLine(sys.id, 'trunk', 31, { role: 'user', content: old })
      const reply = newLine(first.id, 'trunk', 31, { role: 'assistant', content: [{ type: 'text', text: 'E31' }] })
      const question = newLine(reply.id, 'branch', 31, { role: 'user', content: [{ type: 'text', text: stamp }, { type: 'text', text: 'Q' }] })
      return [sys, first, reply, question]
    }
    const earlier = legacyFile([{ ...header, version: 4 }, ...lines()])
    const text = readFileSync(earlier, 'utf8')
    expect(loadLegacy(earlier).lines.map((l) => l.meta.parts)).toEqual([undefined, ['time', 'summaries', 'own', 'own'], undefined, ['time', 'own']])
    expect(readFileSync(earlier, 'utf8')).toBe(text)
    // In a file of the last format of lines the same words are just words.
    const current = legacyFile([{ ...header, version: 5 }, ...lines()])
    expect(loadLegacy(current).lines.map((l) => l.meta.parts)).toEqual([undefined, undefined, undefined, undefined])
  })
})

describe('tree queries', () => {
  it('separates trunk and branches', () => {
    const s = sample()
    expect(chainTo(s.all, s.a2.id)).toEqual([s.u1, s.a1, s.u2, s.a2])
    expect(trunkReplies(s.all)).toEqual([s.a1, s.a2])
    expect(threadOf(s.all, s.r1.id)).toEqual([s.q1, s.r1])
    // A thread that ends at the page's explanation is empty.
    expect(threadOf(s.all, s.a1.id)).toEqual([])
    expect(threadOf(s.all, undefined)).toEqual([])
  })

  it('a branch chain contains the trunk only up to its own page', () => {
    const s = sample()
    expect(chainTo(s.all, s.r1.id)).toEqual([s.u1, s.a1, s.q1, s.r1])
  })

  it('a trunk chain never contains branch messages', () => {
    const s = sample()
    expect(chainTo(s.all, s.a2.id)).toEqual([s.u1, s.a1, s.u2, s.a2])
  })
})

describe('fromLegacy', () => {
  it('makes one chain of the pages, and leaves out what only opened and closed the segments', () => {
    const stamp = { type: 'text', text: '<current_time>2026-01-01 Thursday 10:00 UTC+01:00 Europe/Berlin</current_time>' }
    const page = (parent: string | null, n: number, pieces?: StoreLine['meta']['parts']): [StoreLine, StoreLine] => {
      const user = newLine(parent, 'trunk', n, { role: 'user', content: pieces ? [stamp, { type: 'text', text: 'summaries' }, { type: 'text', text: `p${n}` }] : [stamp, { type: 'text', text: `p${n}` }] })
      user.meta.parts = pieces ?? ['time', 'own']
      return [user, newLine(user.id, 'trunk', n, { role: 'assistant', content: [{ type: 'text', text: `e${n}` }] })]
    }
    const sys1 = newLine(null, 'system', null, null)
    const [u1, a1] = page(sys1.id, 1)
    const [u2, a2] = page(a1.id, 2)
    const q = newLine(a1.id, 'branch', 1, { role: 'user', content: 'q' })
    const r = newLine(q.id, 'branch', 1, { role: 'assistant', content: [{ type: 'text', text: 'r' }] })
    const asked = newLine(a2.id, 'summary', 2, { role: 'user', content: 'sum up' })
    const summary = newLine(asked.id, 'summary', 2, { role: 'assistant', content: [{ type: 'text', text: 'Page 1: …' }] })
    const sys2 = newLine(null, 'system', null, null)
    sys2.meta.segment = 2
    sys2.meta.dropStaleThinking = true
    const c1 = newLine(sys2.id, 'carried', 2, { role: 'user', content: 'p2 again' })
    const c2 = newLine(c1.id, 'carried', 2, { role: 'assistant', content: [{ type: 'text', text: 'e2' }] })
    // Without repeated pages the summaries stood in the page's own message.
    const [u3, a3] = page(c2.id, 3, ['time', 'summaries', 'own'])
    const legacy = { header: { ...header, version: 5 }, lines: [sys1, u1, a1, u2, a2, q, r, asked, summary, sys2, c1, c2, u3, a3], heads: new Map([[1, r.id], [2, summary.id]]), skipped: new Set([7, 4]) }

    const { info: made, lines, heads, version } = fromLegacy(legacy)
    expect(version).toBe(STORE_VERSION)
    // What the file said of the request parameters of its time is not taken along: nothing ever read it.
    expect(made).toEqual({ pdf: header.pdf, createdAt: header.createdAt, dropStaleOutside: false, skipped: [4, 7] })
    expect(fromLegacy(legacy).segments).toEqual([])
    expect(lines.map((l) => l.id)).toEqual([u1, a1, u2, a2, q, r, u3, a3].map((l) => l.id))
    // Every page follows the explanation of the one before it.
    expect(lines.filter((l) => l.meta.lane === 'trunk').map((l) => l.parent)).toEqual([null, u1.id, a1.id, u2.id, a2.id, u3.id])
    expect(chainTo(lines, a3.id).map((l) => l.id)).toEqual([u1, a1, u2, a2, u3, a3].map((l) => l.id))
    // What the page was sent with ahead of itself is no part of it: neither the summaries nor the stamp of its time.
    const third = lines.find((l) => l.id === u3.id)
    expect(third?.raw).toEqual({ role: 'user', content: [{ type: 'text', text: 'p3' }] })
    expect(lines.every((l) => l.meta.parts === undefined)).toBe(true)
    // The zone the stamp named is noted on the reply, from which the stamp is worked out again. A message that
    // had no stamp says nothing of a zone.
    expect(lines.map((l) => [l.id, l.meta.zone])).toEqual([[u1.id, undefined], [a1.id, 'Europe/Berlin'], [u2.id, undefined], [a2.id, 'Europe/Berlin'], [q.id, undefined], [r.id, undefined], [u3.id, undefined], [a3.id, 'Europe/Berlin']])
    expect(lines.every((l) => l.summary === undefined)).toBe(true)
    expect(heads).toEqual(new Map([[1, r.id]]))
    // The file of lines as it was read is not changed by it.
    expect(u3.meta.parts).toEqual(['time', 'summaries', 'own'])
    expect(u3.parent).toBe(c2.id)
  })
})

describe('upgradeStore', () => {
  const sampleFile = (version: number): { pdf: string; path: string; text: string; s: ReturnType<typeof legacySample> } => {
    const pdf = tmpPdf()
    const s = legacySample()
    const path = legacyFile([{ ...header, version }, ...s.all], pdf)
    return { pdf, path, text: readFileSync(path, 'utf8'), s }
  }
  const files = (path: string): string[] => readdirSync(dirname(path)).sort()

  it('has a step for every format of lines since 3', () => {
    for (let version = 3; version < 5; version++) expect(UPGRADES[version]).toBeTypeOf('function')
    expect([1, 2, 3, 4, 5, 6, 7].map((version) => canUpgrade(version))).toEqual([false, false, true, true, true, false, false])
  })
  it('makes the database, keeps the file as it was in a folder of its own, and leaves a note for apps from before', () => {
    const { pdf, path, text, s } = sampleFile(3)
    expect(upgradeStore(pdf)).toBe(true)
    const loaded = loadStore(storePathFor(pdf))
    expect(loaded.version).toBe(STORE_VERSION)
    expect(loaded.info).toMatchObject({ pdf: header.pdf })
    expect(loaded.segments).toEqual([])
    expect(loaded.lines.map((l) => l.id)).toEqual(s.all.slice(1).map((l) => l.id))
    expect(loaded.lines[0].parent).toBeNull()
    // The steps between the formats of lines were taken on the way.
    expect(loaded.lines[1].meta.api_type).toBe('anthropic-messages')
    expect(loaded.heads).toEqual(new Map([[1, s.r1.id]]))
    expect(files(path)).toEqual(['context.db', 'context.jsonl', 'old'])
    expect(readdirSync(join(dirname(path), 'old'))).toEqual(['context.v3.jsonl'])
    expect(readFileSync(join(dirname(path), 'old', 'context.v3.jsonl'), 'utf8')).toBe(text)
    // What is left where the file was holds no message: an app from before takes it for a context of a later version.
    const left = readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as StoreRecord)
    expect(left).toEqual([{ type: 'header', version: STORE_VERSION, request: {}, pdf: header.pdf, createdAt: header.createdAt, movedTo: 'context.db' }])
    expect(loadLegacy(path).lines).toEqual([])
    // Done once.
    expect(upgradeStore(pdf)).toBe(false)
    expect(readdirSync(join(dirname(path), 'old'))).toHaveLength(1)
  })
  it('does not write over a file kept from an earlier time', () => {
    const { pdf, path, text } = sampleFile(4)
    ready(join(dirname(path), 'old', 'context.v4.jsonl'))
    writeFileSync(join(dirname(path), 'old', 'context.v4.jsonl'), 'kept before')
    expect(upgradeStore(pdf)).toBe(true)
    const old = join(dirname(path), 'old')
    expect(readdirSync(old)).toHaveLength(2)
    expect(readdirSync(old).map((name) => readFileSync(join(old, name), 'utf8')).sort()).toEqual([text, 'kept before'].sort())
  })
  it('names the API of every reply as it is called from format 4 on', () => {
    const reply = (api?: string): StoreRecord => ({ id: 'a', parent: null, at: 't', meta: { lane: 'trunk', page: 1, ...(api ? { api_type: api } : {}) }, raw: { role: 'assistant', content: [] } })
    const page: StoreRecord = { id: 'u', parent: null, at: 't', meta: { lane: 'trunk', page: 1 }, raw: { role: 'user', content: 'p' } }
    const head: StoreRecord = { type: 'head', page: 1, leaf: 'a', at: 't' }
    const before = [{ ...header, version: 3 }, page, reply(), reply('anthropic'), reply('openai'), reply('openai-responses'), head]
    expect(UPGRADES[3](before)).toEqual([
      { ...header, version: 3 }, page, reply('anthropic-messages'), reply('anthropic-messages'), reply('openai-chat-completions'), reply('openai-responses'), head,
    ])
  })
  it('writes down what the pieces of every message are from format 5 on, and drops what was left of vectors', () => {
    const stamp = '<current_time>2026-01-01 星期四 10:00 UTC+01:00 Europe/Berlin</current_time>'
    const first: StoreRecord = { id: 'u', parent: null, at: 't', meta: { lane: 'trunk', page: 31 }, raw: { role: 'user', content: [{ type: 'text', text: stamp }, { type: 'text', text: '以下是这份课件前面各页的概述。……\n\n第 1 页：……' }, { type: 'image', source: {} }, { type: 'text', text: '第 31 页，共 60 页。' }] } }
    const reply: StoreRecord = { id: 'a', parent: 'u', at: 't', meta: { lane: 'trunk', page: 31, api_type: 'anthropic-messages' }, raw: { role: 'assistant', content: [{ type: 'text', text: 'E31' }] } }
    const question: StoreRecord = { id: 'q', parent: 'a', at: 't', meta: { lane: 'branch', page: 31 }, raw: { role: 'user', content: [{ type: 'text', text: stamp }, { type: 'text', text: 'Q' }] } }
    const plain: StoreRecord = { id: 'n', parent: 'q', at: 't', meta: { lane: 'branch', page: 31, step: true }, raw: { role: 'user', content: 'a note' } }
    const system: StoreRecord = { id: 's', parent: null, at: 't', meta: { lane: 'system', page: null }, raw: null }
    const head: StoreRecord = { type: 'head', page: 31, leaf: 'q', at: 't' }
    const before = [{ ...header, version: 4, embedders: [{ key: 'e1' }], embedderDeclined: { model: 'm' } }, system, first, reply, question, plain, { type: 'vector', of: 'a', set: 'e1', vector: 'AAAA', scale: 1 }, head]
    expect(UPGRADES[4](before)).toEqual([
      { ...header, version: 4 },
      system,
      { ...first, meta: { lane: 'trunk', page: 31, parts: ['time', 'summaries', 'own', 'own'] } },
      reply,
      { ...question, meta: { lane: 'branch', page: 31, parts: ['time', 'own'] } },
      plain,
      head,
    ])
  })
  it('leaves files of formats 1 and 2 and of later ones alone', () => {
    for (const version of [1, 2, 6, 7]) {
      const { pdf, path, text } = sampleFile(version)
      expect(upgradeStore(pdf)).toBe(false)
      expect(readFileSync(path, 'utf8')).toBe(text)
      expect(files(path)).toHaveLength(1)
    }
    expect(upgradeStore(tmpPdf())).toBe(false)
  })
  it('changes nothing when a step fails or is missing', () => {
    const broken = { 3: UPGRADES[3], 4: (): StoreRecord[] => { throw new Error('broken') } }
    const unfit: Array<typeof UPGRADES> = [broken, { 3: () => [], 4: UPGRADES[4] }]
    for (const upgrades of unfit) {
      const { pdf, path, text } = sampleFile(3)
      expect(() => upgradeStore(pdf, upgrades)).toThrow()
      expect(readFileSync(path, 'utf8')).toBe(text)
      expect(files(path)).toHaveLength(1)
    }
    // Without a step from its format there is nothing to convert it with.
    const { pdf, path, text } = sampleFile(3)
    expect(upgradeStore(pdf, { 3: UPGRADES[3] })).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe(text)
  })
})
