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
   * boxes; the text makes the original selectable where the PDF holds it only as a picture.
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
}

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
          } else {
            const latex = spans.find((span) => span.type === 'interline_equation' && typeof span.content === 'string')?.content as string | undefined
            if (latex && WORDS_IN_FORMULA.test(latex)) add('formula', latex.trim())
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
        if (!/\p{L}/u.test(text.replace(/\$[^$]*\$/g, ''))) return
        blocks.push({ id: `${index + 1}-${blocks.length + 1}`, kind: type === 'title' ? 'title' : 'text', box: fraction(box), lines, text, bullet })
      }
      page.para_blocks.forEach(take)
    }
    pages.push({ blocks })
  }
  return pages
}

const clamp = (value: number): number => Math.min(1, Math.max(0, Number(value.toFixed(5))))
