import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import type { LayoutBlock, PageLayout } from '../shared/layout'
import { FORMER_LOCALES } from '../shared/i18n'
import { fileFor, ready } from './files'
import { layoutIn } from './mineru'
import type { TranslationState } from '../shared/types'
import type { Backend } from './backend'
import { readReply } from './replies'
import { archiveStore, newLine, storePathFor, withDatabase } from './store'
import type { CacheSettings, Effort, ReplyUsage } from '../shared/types'

// The translation of a PDF. One file in the folder kept for the PDF is what MinerU's analysis gave, kept as it
// came (the archive from its service): where the text sits is read out of it whenever it is needed, so nothing
// of the analysis is lost and a better reading needs no new analysis. What each block says in the reader's
// language is in the PDF's database, page by page, in a table for each language: so going from one language to
// another and back loses nothing. Neither is part of what the model is sent with the explanations: a
// translation is asked for in a request of its own.

/**
 * Where the pages translated into one language were kept before the database: `translation.zh-Hans.json`, say,
 * in the folder kept for the PDF. Such a file is taken into the database when its language is next asked for.
 */
export function legacyTranslationPathFor(pdfPath: string, locale: string): string {
  return fileFor(pdfPath, `translation.${locale}.json`)
}

/**
 * The table that holds the pages translated into one language: `translation-zh-Hans`, say. The language is
 * part of a name here, so it is taken only when it is made of what the codes of languages are made of.
 */
export function translationTable(locale: string): string {
  if (!/^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/.test(locale)) throw new Error(`Not the code of a language: ${locale}`)
  return `"translation-${locale}"`
}

/**
 * The table of a language, made when there is none. A translated page is a row that says which model translated
 * it and what its blocks said then (`block` is empty there), and a row for every block with its translation.
 * A page without text is the first of these alone: translated, with nothing to say.
 */
function ensureTable(db: DatabaseSync, locale: string): string {
  const table = translationTable(locale)
  db.exec(`CREATE TABLE IF NOT EXISTS ${table} (page INTEGER NOT NULL, block TEXT NOT NULL DEFAULT '', text TEXT, model TEXT, of TEXT, PRIMARY KEY (page, block))`)
  return table
}

/** Writes a translated page in place of what the table holds of that page. Inside a step of the database's that is begun already. */
function writePage(db: DatabaseSync, table: string, page: number, translated: TranslatedPage): void {
  db.prepare(`DELETE FROM ${table} WHERE page = ?`).run(page)
  db.prepare(`INSERT INTO ${table} (page, block, model, of) VALUES (?, '', ?, ?)`).run(page, translated.model, translated.of)
  const add = db.prepare(`INSERT INTO ${table} (page, block, text) VALUES (?, ?, ?)`)
  for (const [block, text] of Object.entries(translated.blocks)) if (block) add.run(page, block, text)
}

/** Runs `work` so that the database takes all of what it writes or nothing. */
function inOneStep(db: DatabaseSync, work: () => void): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    work()
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/**
 * Takes what a file from before the database holds of a language into the database, and moves the file to the
 * folder `old` beside it: the one named for the language, or one named as the language was called before.
 * A page the database has already is left as it is.
 */
function takeLegacy(pdfPath: string, locale: string): void {
  const names = [locale, ...Object.entries(FORMER_LOCALES).flatMap(([former, now]) => (now === locale ? [former] : []))]
  for (const name of names) {
    const path = legacyTranslationPathFor(pdfPath, name)
    if (!existsSync(path)) continue
    let pages: Record<string, TranslatedPage> = {}
    try {
      const file = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown; pages?: unknown }
      if (file.version === 1 && typeof file.pages === 'object' && file.pages !== null) pages = file.pages as Record<string, TranslatedPage>
    } catch {
      // Damaged: nothing of it is taken.
    }
    withDatabase(storePathFor(pdfPath), (db) => {
      const table = ensureTable(db, locale)
      const there = db.prepare(`SELECT 1 FROM ${table} WHERE page = ? AND block = ''`)
      inOneStep(db, () => {
        for (const [page, translated] of Object.entries(pages)) {
          if (!Number.isInteger(Number(page)) || typeof translated?.of !== 'string' || typeof translated.blocks !== 'object' || translated.blocks === null) continue
          if (!there.get(Number(page))) writePage(db, table, Number(page), { model: String(translated.model ?? ''), of: translated.of, blocks: translated.blocks })
        }
      })
    })
    archiveStore(path)
  }
}

/** MinerU's analysis of a PDF: `mineru.zip` in the folder kept for it, the archive as the service gave it. */
export function analysisPathFor(pdfPath: string): string {
  return fileFor(pdfPath, 'mineru.zip')
}

/** The layout of the PDF, from the analysis kept for it. Null when there is none. */
export function layoutFor(pdfPath: string): PageLayout[] | null {
  const path = analysisPathFor(pdfPath)
  if (!existsSync(path)) return null
  try {
    return layoutIn(readFileSync(path))
  } catch {
    // Unreadable: as if it were not there.
    return null
  }
}

/** Keeps the archive of an analysis for the PDF, as it is. It takes the place of the one before. */
export function saveAnalysis(pdfPath: string, archive: Uint8Array): void {
  writeFileSync(ready(analysisPathFor(pdfPath)), archive)
}

interface TranslatedPage {
  model: string
  /** Stands for the blocks the page had when it was translated: with other blocks the translation no longer fits. */
  of: string
  /** The translation of each block by its id. */
  blocks: Record<string, string>
}

/** Stands for what a page's blocks say, not for where they are: only another text makes a translation stale. */
const fingerprint = (page: PageLayout | undefined): string =>
  createHash('sha256').update(JSON.stringify((page?.blocks ?? []).map((block) => [block.id, block.kind, block.text]))).digest('hex').slice(0, 16)

/** The pages translated into one language, by page number. Empty when there are none. */
function read(pdfPath: string, locale: string): Record<number, TranslatedPage> {
  takeLegacy(pdfPath, locale)
  const path = storePathFor(pdfPath)
  if (!existsSync(path)) return {}
  return withDatabase(path, (db) => {
    const pages: Record<number, TranslatedPage> = {}
    // Asked of a database that has no table of this language yet: none is made for the asking.
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(`translation-${locale}`)) return pages
    // A page's own row comes before those of its blocks: `block` is empty there.
    for (const r of db.prepare(`SELECT page, block, text, model, of FROM ${translationTable(locale)} ORDER BY page, block`).all() as Array<Record<string, unknown>>) {
      const page = Number(r['page'])
      if (r['block'] === '') pages[page] = { model: String(r['model'] ?? ''), of: String(r['of'] ?? ''), blocks: {} }
      else if (pages[page]) pages[page].blocks[String(r['block'])] = String(r['text'] ?? '')
    }
    return pages
  }, { read: true })
}

/**
 * The layout and the pages translated into the language `locale` stands for. A page translated for other
 * blocks than it has now does not count.
 */
export function translationState(pdfPath: string, locale: string): TranslationState {
  const layout = layoutFor(pdfPath)
  if (!layout) return { layout: null, pages: {} }
  const pages: TranslationState['pages'] = {}
  for (const [page, translated] of Object.entries(read(pdfPath, locale))) {
    if (translated.of === fingerprint(layout[Number(page) - 1])) pages[Number(page)] = translated.blocks
  }
  return { layout, pages }
}

function savePage(pdfPath: string, locale: string, page: number, translated: TranslatedPage): void {
  // What a file from before held of this language is in the table first: the page then takes the place of its own.
  takeLegacy(pdfPath, locale)
  withDatabase(storePathFor(pdfPath), (db) => {
    const table = ensureTable(db, locale)
    inOneStep(db, () => writePage(db, table, page, translated))
  })
}

/** What is asked about one page: the blocks, numbered from 1 so the answer need not repeat their ids. */
export function translationRequest(blocks: LayoutBlock[]): string {
  return JSON.stringify(
    blocks.map((block, index) => ({
      id: String(index + 1),
      ...(block.kind === 'table' || block.kind === 'formula' ? { kind: block.kind } : {}),
      text: block.text,
    })),
  )
}

/**
 * Reads the model's answer: the translations by block id. Blocks the model left out or gave back empty, or
 * unchanged, have none. Null when the answer holds no such object.
 */
export function readTranslation(answer: string, blocks: LayoutBlock[]): Record<string, string> | null {
  const from = answer.indexOf('{')
  const to = answer.lastIndexOf('}')
  if (from < 0 || to < from) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(answer.slice(from, to + 1))
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  const translated: Record<string, string> = {}
  for (const [index, block] of blocks.entries()) {
    const value = (parsed as Record<string, unknown>)[String(index + 1)]
    if (typeof value === 'string' && value.trim() && value.trim() !== block.text) translated[block.id] = value.trim()
  }
  return translated
}

export interface TranslateArgs {
  pdfPath: string
  page: number
  imageBase64: string
  /** The prompt to translate with, the language already written into it. */
  prompt: string
  /** Which language's table the translation goes to: `zh-Hans`, `en`, … */
  locale: string
  model: string
  effort: Effort | null
  cache: CacheSettings
  signal: AbortSignal
  onUsage: (model: string, usage: ReplyUsage) => void
}

/** Why a page was not translated, when it is not the request itself that failed. */
export class Untranslated extends Error {}

/** Translates one page in a request of its own, and saves what came back. Throws when it could not be done. */
export async function translatePage(client: Backend, args: TranslateArgs, failed: { noLayout: string; unreadable: string }): Promise<Record<string, string>> {
  const layout = layoutFor(args.pdfPath)?.[args.page - 1]
  if (!layout) throw new Untranslated(failed.noLayout)
  const { blocks } = layout
  const of = fingerprint(layout)
  if (blocks.length === 0) {
    savePage(args.pdfPath, args.locale, args.page, { model: args.model, of, blocks: {} })
    return {}
  }
  const system = newLine(null, 'system', null, { role: 'system', content: args.prompt })
  const user = newLine(system.id, 'trunk', args.page, {
    role: 'user',
    content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: args.imageBase64 } },
      { type: 'text', text: translationRequest(blocks) },
    ],
  })
  const turn = await client.send({
    model: args.model, effort: args.effort, cache: { ...args.cache, enabled: false }, chain: [system, user], tools: [],
    native: { search: false, fetch: false }, dropStaleThinking: false, signal: args.signal, onDelta: () => {},
  })
  if (turn.usage) args.onUsage(args.model, turn.usage)
  const translated = turn.refused ? null : readTranslation(readReply(client.api, turn.raw).text, blocks)
  if (!translated) throw new Untranslated(failed.unreadable)
  savePage(args.pdfPath, args.locale, args.page, { model: args.model, of, blocks: translated })
  return translated
}
