import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { LayoutBlock, PageLayout } from '../shared/layout'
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

/** The translated pages of a PDF: `translation.json` in the folder kept for it. */
export function translationPathFor(pdfPath: string): string {
  return fileFor(pdfPath, 'translation.json')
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
export function saveAnalysis(pdfPath: string, archive: Uint8Array): TranslationState {
  writeFileSync(ready(analysisPathFor(pdfPath)), archive)
  return translationState(pdfPath)
}

interface TranslatedPage {
  language: string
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

const fingerprint = (page: PageLayout | undefined): string => createHash('sha256').update(JSON.stringify(page?.blocks ?? [])).digest('hex').slice(0, 16)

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

/** The layout and the pages translated so far. A page translated for other blocks than it has now does not count. */
export function translationState(pdfPath: string): TranslationState {
  const layout = layoutFor(pdfPath)
  if (!layout) return { layout: null, pages: {} }
  const pages: TranslationState['pages'] = {}
  for (const [page, translated] of Object.entries(read(translationPathFor(pdfPath)).pages)) {
    if (translated?.of === fingerprint(layout[Number(page) - 1])) pages[Number(page)] = translated.blocks
  }
  return { layout, pages }
}

function savePage(pdfPath: string, page: number, translated: TranslatedPage): void {
  const path = translationPathFor(pdfPath)
  const file = read(path)
  file.pages[String(page)] = translated
  writeFileSync(ready(path), JSON.stringify(file))
}

export const TRANSLATION_PROMPT = `You translate the text on one lecture slide into {language}.

You get an image of the slide, and its text blocks as a JSON array of {"id", "text"}. The text was read from the slide by a program and may hold reading errors: the image shows what is really written. A block can also have a "kind": "table" (its text is the HTML of a table) or "formula" (its text is the LaTeX of a formula).

Answer with one JSON object and nothing else: every id as a key, its translation as the value.

- Translate the meaning in the wording a lecturer writing in {language} would use. Keep technical terms as they are commonly used in {language}; where a term is usually left in the original language, leave it.
- Formulas are written between dollar signs: keep them at the place where they belong in the translated sentence. Keep their LaTeX exactly as it is, except for words written inside commands like \\text{…}: translate those. Write no other LaTeX and no Markdown.
- A table: give back the same HTML, tag for tag, with the text in its cells translated. Formulas in it stand between <eq> and </eq>, and follow the same rule as formulas between dollar signs. Use no other tags and no attributes the original did not have.
- A formula: give back the same LaTeX with the words inside \\text{…} and the like translated, and nothing else changed. Names of functions and operators, such as rank or sin, stay as they are.
- Keep the translation about as short as the original: it is put in the same place on the slide.
- Give an empty string for a block that should stay as it is: one already in {language}, a name of a person or an institution, a citation, code, or text that makes no sense.`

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
  language: string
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
    savePage(args.pdfPath, args.page, { language: args.language, model: args.model, of, blocks: {} })
    return {}
  }
  const system = newLine(null, 'system', null, { role: 'system', content: TRANSLATION_PROMPT.replaceAll('{language}', args.language) })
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
  savePage(args.pdfPath, args.page, { language: args.language, model: args.model, of, blocks: translated })
  return translated
}
