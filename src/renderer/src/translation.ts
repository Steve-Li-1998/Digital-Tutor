// What laying a translation over a page needs beside the text: the colours to write it in, and the
// formulas inside a sentence taken apart from the words around them.

import type { LayoutBlock } from '../../shared/layout'
import type { Pdf } from './pdf'

export interface BlockColours {
  /** What the text stands on: covers the original. */
  paper: string
  /** What the text is written in. */
  ink: string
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

type Rgb = [number, number, number]
const css = ([r, g, b]: Rgb): string => `rgb(${r}, ${g}, ${b})`
const distance = (a: Rgb, b: Rgb): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/**
 * The two colours of a block of text, from its pixels (RGBA): the one most of it has is the paper, and the
 * most common one clearly apart from that is the ink. Text too thin to show a colour of its own gets black
 * or white, whichever stands out.
 */
export function coloursOf(pixels: Uint8ClampedArray): BlockColours {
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
  return { paper: css(paper), ink: css(strongest?.rgb ?? (light ? [20, 20, 20] : [245, 245, 245])) }
}

/** The colours of every block of a page, read from a drawing of the page made for this. */
export async function pageColours(pdf: Pdf, pageNumber: number, blocks: LayoutBlock[]): Promise<Record<string, BlockColours>> {
  const page = await pdf.getPage(pageNumber)
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: 1400 / Math.max(base.width, base.height) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  await page.render({ canvas, viewport }).promise
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const colours: Record<string, BlockColours> = {}
  if (!context) return colours
  for (const block of blocks) {
    const [left, top, right, bottom] = block.box
    const x = Math.floor(left * canvas.width)
    const y = Math.floor(top * canvas.height)
    const width = Math.max(1, Math.ceil((right - left) * canvas.width))
    const height = Math.max(1, Math.ceil((bottom - top) * canvas.height))
    colours[block.id] = coloursOf(context.getImageData(x, y, width, height).data)
  }
  return colours
}
