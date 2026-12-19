// What laying a translation over a page needs beside the text: the colours to write it in, and the
// formulas inside a sentence taken apart from the words around them.

import type { Box, LayoutBlock } from '../../shared/layout'
import type { Pdf } from './pdf'

export interface BlockColours {
  /** What the text stands on: covers the original. */
  paper: string
  /** What the text is written in. */
  ink: string
  /**
   * How high a line of the block's text is, as a fraction of the page's height: measured on the page for
   * blocks whose analysis did not tell their lines apart.
   */
  lineHeight?: number
}

/** A sentence as its words and its formulas (`$…$`), in order. */
export function splitFormulas(text: string): Array<{ text: string } | { formula: string }> {
  const parts: Array<{ text: string } | { formula: string }> = []
  let last = 0
  for (const match of text.matchAll(/\$([^$\n]+)\$/g)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index) })
    parts.push({ formula: match[1].trim() })
    last = match.index + match[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return parts
}

/**
 * Sizes that are nearly the same made the same: the height of a line is measured anew for every block, and
 * writing of one size comes out a little different each time. Sizes within a sixth of each other are taken
 * for one, and get the middle one of them.
 */
export function evenSizes(sizes: number[]): number[] {
  const order = sizes.map((size, index) => ({ size, index })).sort((a, b) => a.size - b.size)
  const even = [...sizes]
  for (let from = 0; from < order.length; ) {
    let to = from + 1
    while (to < order.length && order[to].size <= order[from].size * 1.17) to += 1
    const middle = order[from + Math.floor((to - from) / 2)].size
    for (let i = from; i < to; i++) even[order[i].index] = middle
    from = to
  }
  return even
}

/** One cell of a table: what is written in it, and how many columns and rows it spans. */
export interface TableCell {
  head: boolean
  columns: number
  rows: number
  /** Its words and formulas, in order. */
  parts: Array<{ text: string } | { formula: string }>
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decoded = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole
    const code = name[1].toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })

/**
 * The rows of a table from its HTML, as the model gave it back. Only what a table is made of is taken from
 * it: rows, cells, how far a cell spans, text and formulas (`<eq>…</eq>`). Every other tag is passed over,
 * so nothing in it reaches the page as markup. Null when it holds no table.
 */
export function readTable(html: string): TableCell[][] | null {
  const rows: TableCell[][] = []
  let row: TableCell[] | null = null
  let cell: TableCell | null = null
  const endCell = (): void => {
    if (cell && row) row.push(cell)
    cell = null
  }
  const endRow = (): void => {
    endCell()
    if (row?.length) rows.push(row)
    row = null
  }
  const span = (attributes: string, name: string): number => {
    const value = new RegExp(`\\b${name}\\s*=\\s*["']?(\\d+)`, 'i').exec(attributes)?.[1]
    return Math.min(50, Math.max(1, Number.parseInt(value ?? '1', 10) || 1))
  }
  const say = (part: TableCell['parts'][number]): void => void cell?.parts.push(part)
  // A formula first, whole: the signs of LaTeX are not tags.
  for (const token of html.matchAll(/<eq>([\s\S]*?)<\/eq>|<(\/?)([a-z][a-z0-9]*)\b([^>]*)>|([^<]+)|</gi)) {
    const [, latex, closing, tag, attributes, text] = token
    if (latex !== undefined) say({ formula: decoded(latex).trim() })
    else if (text !== undefined) say({ text: decoded(text).replace(/\s+/g, ' ') })
    else if (tag === undefined) say({ text: '<' })
    else {
      const name = tag.toLowerCase()
      if (name === 'tr') {
        endRow()
        if (!closing) row = []
      } else if (name === 'td' || name === 'th') {
        endCell()
        if (!closing) {
          row ??= []
          cell = { head: name === 'th', columns: span(attributes, 'colspan'), rows: span(attributes, 'rowspan'), parts: [] }
        }
      } else if (name === 'br') say({ text: '\n' })
    }
  }
  endRow()
  return rows.length ? rows : null
}

/** A line of text to lay over the page, invisible, so that it can be selected. */
export interface ReadLine {
  key: string
  box: Box
  text: string
  /** It is marked whole or not at all: half of a formula's source says nothing. */
  whole?: boolean
}

/**
 * The block at a point of the page, both as fractions of it. Where one lies within another, the smaller.
 * A little beside a block still counts as on it: the pointer between two lines of a list stays on the list.
 */
export function blockAt(blocks: Array<{ id: string; box: Box }>, x: number, y: number, reach = 0.004): string | null {
  let found: { id: string; box: Box } | null = null
  const area = ({ box: [left, top, right, bottom] }: { box: Box }): number => (right - left) * (bottom - top)
  for (const block of blocks) {
    const [left, top, right, bottom] = block.box
    if (x < left - reach || x > right + reach || y < top - reach || y > bottom + reach) continue
    if (!found || area(block) < area(found)) found = block
  }
  return found?.id ?? null
}

/**
 * The lines a layout analysis read that the PDF itself has no text for: the ones written as a picture or as
 * drawn shapes. `texts` are the middles of the PDF's own pieces of text, as fractions of the page; a line one
 * of them falls in can be selected already.
 */
export function linesOnlyRead(blocks: LayoutBlock[], texts: Array<[number, number]>): ReadLine[] {
  const lines: ReadLine[] = []
  for (const block of blocks) {
    for (const [index, line] of block.lines.entries()) {
      const [left, top, right, bottom] = line.box
      const margin = (bottom - top) * 0.25
      const has = texts.some(([x, y]) => x >= left - margin && x <= right + margin && y >= top - margin && y <= bottom + margin)
      if (!has && line.text) lines.push({ key: `${block.id}:${index}`, box: line.box, text: line.text })
    }
  }
  return lines
}

type Rgb = [number, number, number]
const css = ([r, g, b]: Rgb): string => `rgb(${r}, ${g}, ${b})`
const distance = (a: Rgb, b: Rgb): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/**
 * The two colours of a block of text, from its pixels (RGBA): the one most of it has is the paper, and the
 * most common one clearly apart from that is the ink. Text too thin to show a colour of its own gets black
 * or white, whichever stands out.
 */
export function coloursOf(pixels: Uint8ClampedArray): BlockColours {
  const { paper, ink } = paperAndInk(pixels)
  return { paper: css(paper), ink: css(ink) }
}

function paperAndInk(pixels: Uint8ClampedArray): { paper: Rgb; ink: Rgb } {
  // Counted in steps of 8 per channel, so the shades of one colour fall together.
  const buckets = new Map<number, { count: number; sum: Rgb }>()
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const key = ((pixels[i] >> 3) << 10) | ((pixels[i + 1] >> 3) << 5) | (pixels[i + 2] >> 3)
    const bucket = buckets.get(key) ?? { count: 0, sum: [0, 0, 0] }
    bucket.count += 1
    bucket.sum[0] += pixels[i]
    bucket.sum[1] += pixels[i + 1]
    bucket.sum[2] += pixels[i + 2]
    buckets.set(key, bucket)
  }
  const colours = [...buckets.values()]
    .sort((a, b) => b.count - a.count)
    .map(({ count, sum }) => ({ count, rgb: sum.map((s) => Math.round(s / count)) as Rgb }))
  const paper: Rgb = colours[0]?.rgb ?? [255, 255, 255]
  // The edges of letters blend into the paper: only what is well apart from it counts as ink, and of that
  // the colour furthest in is the letters' own.
  const apart = colours.filter((c) => distance(c.rgb, paper) > 90)
  const total = apart.reduce((n, c) => n + c.count, 0)
  const strongest = apart.filter((c) => c.count >= total * 0.05).sort((a, b) => distance(b.rgb, paper) - distance(a.rgb, paper))[0]
  const light = paper[0] * 0.299 + paper[1] * 0.587 + paper[2] * 0.114 > 140
  return { paper, ink: strongest?.rgb ?? (light ? [20, 20, 20] : [245, 245, 245]) }
}

/** A line of writing found in a block's pixels: the rows it takes up, and how far its ink reaches sideways. */
interface WrittenLine {
  top: number
  bottom: number
  left: number
  right: number
}

/**
 * The lines of a block of text, from the block's pixels (RGBA, `width` to a row): rows that hold writing
 * follow one another for the height of a line, and rows of bare paper part the lines.
 */
function writtenLines(pixels: Uint8ClampedArray, width: number): WrittenLine[] {
  if (width <= 0) return []
  const { paper } = paperAndInk(pixels)
  const rows = Math.floor(pixels.length / 4 / width)
  // A speck is not writing: a row counts when a little of it is clearly apart from the paper.
  const enough = Math.max(2, Math.round(width * 0.004))
  const written: boolean[] = []
  const reach: Array<[number, number]> = []
  for (let y = 0; y < rows; y++) {
    let count = 0
    let first = width
    let last = -1
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (distance([pixels[i], pixels[i + 1], pixels[i + 2]], paper) <= 90) continue
      count += 1
      if (x < first) first = x
      last = x
    }
    written.push(count >= enough)
    reach.push([first, last])
  }
  return linesAmong(written, reach)
}

/** The lines among rows of pixels: `written` says which rows hold writing, `reach` from where to where in each. */
function linesAmong(written: boolean[], reach: Array<[number, number]>): WrittenLine[] {
  const rows = written.length
  const lines: WrittenLine[] = []
  for (let y = 0; y < rows; ) {
    if (!written[y]) {
      y += 1
      continue
    }
    let end = y
    // The dot of an i, an accent or a fraction bar stands a row or two apart from its line: still one line.
    while (end + 1 < rows && (written[end + 1] || (end + 2 < rows && written[end + 2]))) end += 1
    if (end - y + 1 >= 4) {
      let left = Infinity
      let right = -1
      for (let row = y; row <= end; row++) {
        if (!written[row]) continue
        left = Math.min(left, reach[row][0])
        right = Math.max(right, reach[row][1])
      }
      lines.push({ top: y, bottom: end + 1, left, right: right + 1 })
    }
    y = end + 1
  }
  return lines
}

/** How high the lines of a block of text are, in rows of pixels: the middle one of their heights; null when no writing is found. */
export function lineHeightOf(pixels: Uint8ClampedArray, width: number): number | null {
  const heights = writtenLines(pixels, width).map(({ top, bottom }) => bottom - top).sort((a, b) => a - b)
  return heights.length ? heights[Math.floor(heights.length / 2)] : null
}

/** Stretches along one side of a table, in pixels: its rows from top to bottom, or its columns from the left. */
type Bands = Array<[number, number]>

/**
 * `count` stretches of `size` pixels. `ruled` marks the pixels a ruling runs along: where the rulings part
 * just that many stretches, those are taken, and so are the widest where the rest are far narrower. Otherwise the widest runs of `bare` pixels, which hold no
 * writing, are taken for what parts them; and where there are too few of those, the stretches are made even.
 */
function bandsOf(size: number, count: number, ruled: boolean[], bare: boolean[]): Bands {
  const between: Bands = []
  for (let at = 0; at < size; ) {
    if (ruled[at]) {
      at += 1
      continue
    }
    let end = at
    while (end + 1 < size && !ruled[end + 1]) end += 1
    if (end - at + 1 >= 3) between.push([at, end + 1])
    at = end + 1
  }
  if (between.length === count) return between
  // A table framed twice, or with a line under its heading drawn double, has narrow stretches between
  // those lines that are no row or column: the widest ones are the rows or columns then.
  if (between.length > count && count > 0) {
    const widest = [...between].sort((x, y) => y[1] - y[0] - (x[1] - x[0]))
    const least = widest[count - 1][1] - widest[count - 1][0]
    const next = widest[count][1] - widest[count][0]
    if (next * 3 <= least) return widest.slice(0, count).sort((x, y) => x[0] - y[0])
  }

  let first = 0
  let last = size - 1
  while (first < size && bare[first]) first += 1
  while (last > first && bare[last]) last -= 1
  const gaps: Bands = []
  for (let at = first; at <= last; ) {
    if (!bare[at]) {
      at += 1
      continue
    }
    let end = at
    while (end + 1 <= last && bare[end + 1]) end += 1
    if (end - at + 1 >= 2) gaps.push([at, end + 1])
    at = end + 1
  }
  if (count > 1 && gaps.length >= count - 1) {
    const cuts = gaps
      .sort((a, b) => b[1] - b[0] - (a[1] - a[0]))
      .slice(0, count - 1)
      .map(([from, to]) => Math.round((from + to) / 2))
      .sort((a, b) => a - b)
    return [0, ...cuts].map((from, index) => [from, cuts[index] ?? size])
  }
  return Array.from({ length: count }, (_, index) => [Math.round((index * size) / count), Math.round(((index + 1) * size) / count)])
}

/**
 * The cells of a table that is only drawn on the page, each with the place its writing has there: so that a
 * table of shapes or a picture of one can be selected cell by cell. `pixels` (RGBA, `width` to a row) are
 * the table's own, and `box` is where it lies on the page. The rows and columns are found by the table's
 * rulings, or else by the bare paper between them; the text comes from the analysis. A cell is one piece, as
 * large as its writing and marked whole: nothing says which of its words stands in which of its lines.
 */
export function tableLines(block: LayoutBlock, pixels: Uint8ClampedArray, width: number): ReadLine[] {
  const rows = readTable(block.text)
  const height = width > 0 ? Math.floor(pixels.length / 4 / width) : 0
  if (!rows || height < 3 || width < 3) return []

  // Where every cell stands among the rows and columns, counting the ones that span several.
  const placed: Array<{ cell: TableCell; row: number; column: number }> = []
  const taken = new Set<string>()
  let columns = 0
  for (const [row, cells] of rows.entries()) {
    let column = 0
    for (const cell of cells) {
      while (taken.has(`${row},${column}`)) column += 1
      for (let r = 0; r < cell.rows; r++) for (let c = 0; c < cell.columns; c++) taken.add(`${row + r},${column + c}`)
      placed.push({ cell, row, column })
      column += cell.columns
      columns = Math.max(columns, column)
    }
  }

  const { paper } = paperAndInk(pixels)
  const ink = new Uint8Array(width * height)
  const inRow = new Array<number>(height).fill(0)
  const inColumn = new Array<number>(width).fill(0)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (distance([pixels[i], pixels[i + 1], pixels[i + 2]], paper) <= 60) continue
      ink[y * width + x] = 1
    }
  }
  // A ruling runs unbroken along much of the table. Writing never does: a line of dense print may be ink
  // for most of its length, but in pieces no longer than a letter.
  const longest = (length: number, at: (index: number) => number): number => {
    let best = 0
    let run = 0
    for (let index = 0; index < length; index++) {
      run = at(index) ? run + 1 : 0
      if (run > best) best = run
    }
    return best
  }
  for (let y = 0; y < height; y++) inRow[y] = longest(width, (x) => ink[y * width + x])
  for (let x = 0; x < width; x++) inColumn[x] = longest(height, (y) => ink[y * width + x])
  const ruledRows = inRow.map((run) => run > width * 0.5)
  const ruledColumns = inColumn.map((run) => run > height * 0.5)
  const bareRows = inRow.map((_, y) => {
    if (ruledRows[y]) return true
    for (let x = 0; x < width; x++) if (ink[y * width + x] && !ruledColumns[x]) return false
    return true
  })
  const bareColumns = inColumn.map((_, x) => {
    if (ruledColumns[x]) return true
    for (let y = 0; y < height; y++) if (ink[y * width + x] && !ruledRows[y]) return false
    return true
  })
  const rowBands = bandsOf(height, rows.length, ruledRows, bareRows)
  const columnBands = bandsOf(width, columns, ruledColumns, bareColumns)

  // A ruling fades out at its sides over a pixel or two, in specks too scattered to be taken for a ruling
  // themselves: what lies that close beside one is no writing either.
  const beside = (ruled: boolean[], reach: number): boolean[] =>
    ruled.map((_, at) => {
      for (let near = Math.max(0, at - reach); near <= Math.min(ruled.length - 1, at + reach); near++) if (ruled[near]) return true
      return false
    })
  const reach = Math.max(1, Math.round(Math.min(width, height) * 0.004))
  const atRuledRow = beside(ruledRows, reach)
  const atRuledColumn = beside(ruledColumns, reach)

  const [left, top, right, bottom] = block.box
  const lines: ReadLine[] = []
  for (const [index, { cell, row, column }] of placed.entries()) {
    const text = cell.parts.map((part) => ('formula' in part ? `$${part.formula}$` : part.text)).join('').replace(/\s+/g, ' ').trim()
    const lastRow = rowBands[Math.min(rowBands.length - 1, row + cell.rows - 1)]
    const lastColumn = columnBands[Math.min(columnBands.length - 1, column + cell.columns - 1)]
    if (!text || !rowBands[row] || !columnBands[column]) continue
    // The writing of the cell: everything in it that is neither paper nor ruling.
    let x0 = width
    let y0 = height
    let x1 = -1
    let y1 = -1
    for (let y = rowBands[row][0]; y < lastRow[1]; y++) {
      if (atRuledRow[y]) continue
      for (let x = columnBands[column][0]; x < lastColumn[1]; x++) {
        if (!ink[y * width + x] || atRuledColumn[x]) continue
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        y1 = y
      }
    }
    if (x1 < 0) continue
    lines.push({
      key: `${block.id}:cell${index}`,
      box: [
        left + (x0 / width) * (right - left), top + (y0 / height) * (bottom - top),
        left + ((x1 + 1) / width) * (right - left), top + ((y1 + 1) / height) * (bottom - top),
      ],
      text,
      whole: true,
    })
  }
  return lines
}

/** Letters and signs that reach below the line they stand on. */
const REACHES_BELOW = /[gjpqyQ,;()[\]{}|$]/
/** Writing whose signs fill the whole height of a line. */
const FILLS_THE_LINE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/

/**
 * The height of a line as an analysis that tells lines apart would give it, from the height its ink was
 * measured at. Latin writing without a letter reaching below the line is only as high as its capitals,
 * about seven tenths of the size it is written in; with one, or in Chinese, Japanese or Korean, the ink
 * takes up nearly all of it. The box an analysis draws around a line is a little less than that size.
 */
export function lineBoxOf(inkHeight: number, text: string): number {
  const share = FILLS_THE_LINE.test(text) || REACHES_BELOW.test(text) ? 0.92 : 0.72
  return (inkHeight / share) * 0.95
}

/** A drawing of a page made to read its pixels from, and the pixels of a block on it. */
async function drawn(pdf: Pdf, pageNumber: number, longEdge = 1400): Promise<((block: LayoutBlock) => { data: Uint8ClampedArray; width: number; pageHeight: number }) | null> {
  const page = await pdf.getPage(pageNumber)
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: longEdge / Math.max(base.width, base.height) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  await page.render({ canvas, viewport }).promise
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  return ({ box: [left, top, right, bottom] }) => {
    const x = Math.floor(left * canvas.width)
    const y = Math.floor(top * canvas.height)
    const width = Math.max(1, Math.ceil((right - left) * canvas.width))
    const height = Math.max(1, Math.ceil((bottom - top) * canvas.height))
    return { data: context.getImageData(x, y, width, height).data, width, pageHeight: canvas.height }
  }
}

/** The cells of the given tables, each where it is written on the page, measured on a drawing of it (see `tableLines`). */
export async function pageTableLines(pdf: Pdf, pageNumber: number, tables: LayoutBlock[]): Promise<ReadLine[]> {
  const pixelsOf = await drawn(pdf, pageNumber, 2800)
  if (!pixelsOf) return []
  return tables.flatMap((table) => {
    const { data, width } = pixelsOf(table)
    return tableLines(table, data, width)
  })
}

/** The colours of every block of a page, read from a drawing of the page made for this. */
export async function pageColours(pdf: Pdf, pageNumber: number, blocks: LayoutBlock[]): Promise<Record<string, BlockColours>> {
  const pixelsOf = await drawn(pdf, pageNumber)
  const colours: Record<string, BlockColours> = {}
  if (!pixelsOf) return colours
  for (const block of blocks) {
    const { data, width, pageHeight } = pixelsOf(block)
    colours[block.id] = coloursOf(data)
    if (block.lines.length === 0 && (block.kind === 'text' || block.kind === 'title')) {
      const rows = lineHeightOf(data, width)
      if (rows) colours[block.id].lineHeight = lineBoxOf(rows, block.text) / pageHeight
    }
  }
  return colours
}
