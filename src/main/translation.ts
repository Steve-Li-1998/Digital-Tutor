import { createHash } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { LayoutBlock, PageLayout } from '../shared/layout'
import { FORMER_LOCALES } from '../shared/i18n'
import { fileFor, ready } from './files'
import { layoutIn } from './mineru'
import type { TranslationState } from '../shared/types'
import type { Backend } from './backend'
import { readReply } from './replies'
import { newLine } from './store'
import type { CacheSettings, Effort, ReplyUsage } from '../shared/types'

// The translation of a PDF. Two files in the folder kept for the PDF hold it. One is what MinerU's analysis gave, kept as it
// came (the archive from its service): where the text sits is read out of it
// whenever it is needed, so nothing of the analysis is lost and a better reading needs no new analysis. The
// other holds, page by page, what each block says in the reader's language. Neither is part of what the
// model is sent with the explanations: a translation is asked for in a request of its own.

/**
 * The pages of a PDF translated into one language: `translation.zh-Hans.json`, say, in the folder kept for it. Each
 * language has a file of its own, so going from one to another and back loses nothing.
 */
export function translationPathFor(pdfPath: string, locale: string): string {
  return fileFor(pdfPath, `translation.${locale}.json`)
}

/**
 * The file that holds the translation into `locale` now: the one named for it, or else one named as the
 * language was called before. Such a one is read as it is, and takes its new name when it is next written.
 */
function translationHeld(pdfPath: string, locale: string): string {
  const path = translationPathFor(pdfPath, locale)
  if (existsSync(path)) return path
  for (const [former, now] of Object.entries(FORMER_LOCALES)) {
    const old = translationPathFor(pdfPath, former)
    if (now === locale && existsSync(old)) return old
  }
  return path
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

interface TranslationFile {
  version: 1
  /** By page number. */
  pages: Record<string, TranslatedPage>
}

/** Stands for what a page's blocks say, not for where they are: only another text makes a translation stale. */
const fingerprint = (page: PageLayout | undefined): string =>
  createHash('sha256').update(JSON.stringify((page?.blocks ?? []).map((block) => [block.id, block.kind, block.text]))).digest('hex').slice(0, 16)

function read(path: string): TranslationFile {
  if (existsSync(path)) {
    try {
      const file = JSON.parse(readFileSync(path, 'utf8')) as TranslationFile
      if (file.version === 1 && typeof file.pages === 'object' && file.pages !== null) return file
    } catch {
      // Damaged: begun anew.
    }
  }
  return { version: 1, pages: {} }
}

/**
 * The layout and the pages translated into the language `locale` stands for. A page translated for other
 * blocks than it has now does not count.
 */
export function translationState(pdfPath: string, locale: string): TranslationState {
  const layout = layoutFor(pdfPath)
  if (!layout) return { layout: null, pages: {} }
  const pages: TranslationState['pages'] = {}
  for (const [page, translated] of Object.entries(read(translationHeld(pdfPath, locale)).pages)) {
    if (translated?.of === fingerprint(layout[Number(page) - 1])) pages[Number(page)] = translated.blocks
  }
  return { layout, pages }
}

function savePage(pdfPath: string, locale: string, page: number, translated: TranslatedPage): void {
  const path = translationPathFor(pdfPath, locale)
  const held = translationHeld(pdfPath, locale)
  // Named as the language was called before: renamed, so the PDF never has its translation in two files.
  if (held !== path) renameSync(held, path)
  const file = read(path)
  file.pages[String(page)] = translated
  writeFileSync(ready(path), JSON.stringify(file))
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
  /** Which language's file the translation goes to: `zh`, `en`, … */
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
