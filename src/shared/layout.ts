// Where the text sits on the pages of a PDF, as a layout analysis found it: the paragraphs with their
// boxes. A translation is laid over the page block by block, so this is what it is tied to.

/** Left, top, right, bottom, each as a fraction of the page's width or height, from the top left corner. */
export type Box = [number, number, number, number]

/**
 * One piece of a page that is translated as a whole: a paragraph, heading or caption; a table; or a formula
 * on a line of its own that has words in it.
 */
export interface LayoutBlock {
  /** Unique within the document, and the same every time the same analysis is read. */
  id: string
  kind: 'title' | 'text' | 'table' | 'formula'
  box: Box
  /**
   * Its lines, top to bottom, each with its box and what it says. The size of the writing is taken from the
   * boxes; the text makes the original selectable where the PDF holds it only as a picture. Empty where the
   * analysis does not tell the lines apart.
   */
  lines: Array<{ box: Box; text: string }>
  /**
   * Its text, with formulas inside it as `$…$`. For a table: its HTML, with formulas as `<eq>…</eq>`. For a
   * formula: its LaTeX.
   */
  text: string
  /** It began with a list bullet, which is not part of `text`. */
  bullet: boolean
}

export interface PageLayout {
  blocks: LayoutBlock[]
  /**
   * Where the things lie that are left as they stand: formulas without words, pictures, charts, code. They
   * are no part of a translation, and are known only so that they can be pointed at like the blocks.
   */
  kept: Box[]
  /**
   * What was read of the things that say the same in every language: each formula on a line of its own as
   * `$$…$$`, with words in it or without, and text without a letter. Laid over the page unseen, it lets them
   * be selected where the PDF holds only their picture.
   */
  formulas: Array<{ box: Box; text: string }>
}

/** A formula on a line of its own as it is quoted, on one line. */
const displayed = (latex: string): string => `$$${latex.replace(/\s+/g, ' ').trim()}$$`

/** The blocks whose own text is not for translating: they are left as they stand on the page. */
const LEFT_ALONE = new Set(['image_body', 'chart_body', 'code', 'code_body'])

/** Words written inside a formula: `\text{if}` and its kin, holding two letters or more in a row. */
const WORDS_IN_FORMULA = /\\(?:text[a-z]*|mbox|mathrm|operatorname)\s*\{[^{}]*\p{L}{2}[^{}]*\}/u

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const numbers = (value: unknown): number[] | null =>
  Array.isArray(value) && value.length === 4 && value.every((n) => typeof n === 'number' && Number.isFinite(n)) ? (value as number[]) : null

/** Characters a font uses for its own symbols (the usual source of list bullets), and the common bullets. */
const BULLET = /^[\s\uE000-\uF8FF•◦▪▫■□●○·‣⁃∙➢➤►▶✓✔-]+\s*/u
/** What a PDF's broken character tables leave behind. */
const UNPRINTABLE = /[\u0000-\u0008\u000B-\u001F\uE000-\uF8FF\uFFFD]/gu

/**
 * Reads the result of MinerU's analysis (its "middle" JSON: `pdf_info`, one entry per page) into one layout
 * per page. Null when the data is not of that form. Headers, footers and page numbers are not in it; neither
 * are pictures and code, which stay as they are, formulas on their own line that hold no words, and text
 * without a single letter, which has nothing to translate.
 */
export function readMinerU(data: unknown): PageLayout[] | null {
  if (!isRecord(data) || !Array.isArray(data.pdf_info)) return null
  const pages: PageLayout[] = []
  for (const [index, page] of data.pdf_info.entries()) {
    if (!isRecord(page)) return null
    const size = Array.isArray(page.page_size) ? page.page_size : []
    const [width, height] = [Number(size[0]), Number(size[1])]
    const blocks: LayoutBlock[] = []
    const kept: Box[] = []
    const formulas: PageLayout['formulas'] = []
    if (width > 0 && height > 0 && Array.isArray(page.para_blocks)) {
      const fraction = ([left, top, right, bottom]: number[]): Box => [
        clamp(left / width), clamp(top / height), clamp(right / width), clamp(bottom / height),
      ]
      const take = (block: unknown): void => {
        if (!isRecord(block)) return
        // A picture, table or chart holds its caption and footnotes as blocks of their own.
        if (Array.isArray(block.blocks)) block.blocks.forEach(take)
        const type = typeof block.type === 'string' ? block.type : ''
        const box = numbers(block.bbox)
        if (box && LEFT_ALONE.has(type)) kept.push(fraction(box))
        if (!box || LEFT_ALONE.has(type) || !Array.isArray(block.lines)) return
        // A table comes as one piece of HTML, and a formula on its own line as one piece of LaTeX.
        if (type === 'table_body' || type === 'interline_equation') {
          const spans = block.lines.flatMap((line) => (isRecord(line) && Array.isArray(line.spans) ? line.spans : [])).filter(isRecord)
          const add = (kind: 'table' | 'formula', text: string): void => {
            blocks.push({ id: `${index + 1}-${blocks.length + 1}`, kind, box: fraction(box), lines: [], text, bullet: false })
          }
          if (type === 'table_body') {
            const html = spans.find((span) => typeof span.html === 'string')?.html as string | undefined
            if (html && /\p{L}/u.test(html.replace(/<eq>[\s\S]*?<\/eq>|<[^>]*>/g, ''))) add('table', html.trim())
            else kept.push(fraction(box))
          } else {
            const latex = spans.find((span) => span.type === 'interline_equation' && typeof span.content === 'string')?.content as string | undefined
            if (latex?.trim()) formulas.push({ box: fraction(box), text: displayed(latex) })
            if (latex && WORDS_IN_FORMULA.test(latex)) add('formula', latex.trim())
            else kept.push(fraction(box))
          }
          return
        }
        const lines: LayoutBlock['lines'] = []
        const pieces: string[] = []
        for (const line of block.lines) {
          if (!isRecord(line) || !Array.isArray(line.spans)) continue
          const lineBox = numbers(line.bbox)
          const said: string[] = []
          for (const span of line.spans) {
            if (!isRecord(span) || typeof span.content !== 'string') continue
            if (span.type === 'text') said.push(span.content)
            else if (span.type === 'inline_equation') said.push(`$${span.content.trim()}$`)
          }
          pieces.push(...said)
          if (said.length && lineBox) lines.push({ box: fraction(lineBox), text: said.join(' ').replace(UNPRINTABLE, '').replace(/\s+/g, ' ').trim() })
        }
        const joined = pieces.join(' ').replace(/\s+/g, ' ').trim()
        const bullet = BULLET.test(joined) && joined.replace(BULLET, '') !== ''
        const text = (bullet ? joined.replace(BULLET, '') : joined).replace(UNPRINTABLE, '').trim()
        // Outside of the formulas there has to be a letter: digits and signs alone read the same in every language.
        if (!/\p{L}/u.test(text.replace(/\$[^$]*\$/g, ''))) {
          if (text) {
            kept.push(fraction(box))
            formulas.push({ box: fraction(box), text })
          }
          return
        }
        blocks.push({ id: `${index + 1}-${blocks.length + 1}`, kind: type === 'title' ? 'title' : 'text', box: fraction(box), lines, text, bullet })
      }
      page.para_blocks.forEach(take)
    }
    pages.push({ blocks, kept, formulas })
  }
  return pages
}

/** What a block of the newer format says, from its spans: text, formulas inside it as `$…$`, links by their text. */
function said(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content
    .map((span): string => {
      if (!isRecord(span)) return ''
      if (span.type === 'hyperlink') return said(span.content)
      if (typeof span.content !== 'string') return ''
      return span.type === 'equation_inline' ? `$${span.content.trim()}$` : span.content
    })
    .join('')
}

/** The blocks of the newer format that hold a paragraph of text, and which of them are headings. */
const PARAGRAPHS = new Set([
  'text', 'ref_text', 'doc_title', 'paragraph_title', 'page_footnote',
  'image_caption', 'image_footnote', 'table_caption', 'table_footnote', 'chart_caption', 'chart_footnote', 'code_caption', 'code_footnote',
])
/** The blocks that are made of other blocks. */
const HOLDERS = new Set(['list', 'index', 'image', 'table', 'chart', 'code'])

/**
 * Reads the result of MinerU 4's analysis (its Middle JSON, `"schema": "docvortex.middle"`: pages of blocks,
 * each with a box given as fractions of the page) into one layout per page. Null when the data is not of
 * that form. What is left out is the same as in `readMinerU`. This format says where a block is, but not
 * where its lines are: `lines` stays empty, and the size of the writing has to be found another way.
 */
export function readMiddle(data: unknown): PageLayout[] | null {
  if (!isRecord(data) || data.schema !== 'docvortex.middle' || !Array.isArray(data.pages)) return null
  const sized = isRecord(data.extensions) && isRecord(data.extensions.docvortex_layout) && Array.isArray(data.extensions.docvortex_layout.pages) ? data.extensions.docvortex_layout.pages.length : 0
  const pages: PageLayout[] = []
  const pageAt = (index: number): PageLayout => {
    while (pages.length <= index) pages.push({ blocks: [], kept: [], formulas: [] })
    return pages[index]
  }
  // Pages without a block may not be listed at all: the page sizes say how many there are.
  if (sized > 0) pageAt(sized - 1)
  for (const page of data.pages) {
    if (!isRecord(page) || !Number.isInteger(page.page_idx) || (page.page_idx as number) < 0 || (page.page_idx as number) > 100000) return null
    const index = page.page_idx as number
    const { blocks, kept, formulas } = pageAt(index)
    const add = (kind: LayoutBlock['kind'], box: Box, text: string, bullet = false): void => {
      blocks.push({ id: `${index + 1}-${blocks.length + 1}`, kind, box, lines: [], text, bullet })
    }
    const boxOf = (block: Record<string, unknown>, parent?: Box): Box | null => {
      const own = numbers(block.bbox)
      return own && own[2] > own[0] && own[3] > own[1] ? [clamp(own[0]), clamp(own[1]), clamp(own[2]), clamp(own[3])] : (parent ?? null)
    }
    const take = (block: unknown, parent?: Box): void => {
      if (!isRecord(block) || typeof block.type !== 'string') return
      const type = block.type
      if (HOLDERS.has(type)) {
        // The parts of a list often have no box of their own: the list is then one block.
        const parts = Array.isArray(block.content) ? block.content.filter(isRecord) : []
        const box = boxOf(block)
        if ((type === 'list' || type === 'index') && box && parts.some((part) => !boxOf(part))) {
          const flat = (part: Record<string, unknown>): string => (HOLDERS.has(String(part.type)) && Array.isArray(part.content) ? part.content.filter(isRecord).map(flat).join(' ') : said(part.content))
          const text = parts.map(flat).join(' ').replace(UNPRINTABLE, '').replace(/\s+/g, ' ').trim()
          if (/\p{L}/u.test(text.replace(/\$[^$]*\$/g, ''))) add('text', box, text)
          return
        }
        // A table's body may leave its box to the table.
        for (const part of parts) take(part, type === 'list' || type === 'index' ? undefined : (box ?? undefined))
        return
      }
      if (type === 'table_body') {
        const box = boxOf(block, parent)
        const html = typeof block.content === 'string' ? block.content.trim() : ''
        if (box && /<t[dh]\b/i.test(html) && /\p{L}/u.test(html.replace(/<eq>[\s\S]*?<\/eq>|<[^>]*>/g, ''))) add('table', box, html)
        else if (box) kept.push(box)
        return
      }
      if (type === 'equation') {
        const box = boxOf(block)
        const latex = typeof block.content === 'string' ? block.content.trim() : ''
        if (box && latex) formulas.push({ box, text: displayed(latex) })
        if (box && WORDS_IN_FORMULA.test(latex)) add('formula', box, latex)
        else if (box) kept.push(box)
        return
      }
      if (LEFT_ALONE.has(type) || type === 'algorithm_body') {
        const box = boxOf(block, parent)
        if (box) kept.push(box)
        return
      }
      if (!PARAGRAPHS.has(type)) return
      // A caption has a box of its own or none: the picture's is not where it stands.
      const box = boxOf(block)
      if (!box) return
      const joined = said(block.content).replace(/\s+/g, ' ').trim()
      const bullet = BULLET.test(joined) && joined.replace(BULLET, '') !== ''
      const text = (bullet ? joined.replace(BULLET, '') : joined).replace(UNPRINTABLE, '').trim()
      if (!/\p{L}/u.test(text.replace(/\$[^$]*\$/g, ''))) {
        if (text) {
          kept.push(box)
          formulas.push({ box, text })
        }
        return
      }
      add(type === 'doc_title' || type === 'paragraph_title' ? 'title' : 'text', box, text, bullet)
    }
    if (Array.isArray(page.blocks)) page.blocks.forEach((block) => take(block))
  }
  return pages
}

/** Reads a layout in either form MinerU gives it: the one of its hosted service, or the one of MinerU 4. */
export function readLayout(data: unknown): PageLayout[] | null {
  return readMinerU(data) ?? readMiddle(data)
}

const clamp = (value: number): number => Math.min(1, Math.max(0, Number(value.toFixed(5))))
