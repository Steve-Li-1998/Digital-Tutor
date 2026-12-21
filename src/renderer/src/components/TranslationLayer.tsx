import katex from 'katex'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { LayoutBlock } from '../../../shared/layout'
import { evenSizes, readTable, splitFormulas, type BlockColours, type ReadLine, type TableCell } from '../translation'

interface Props {
  blocks: LayoutBlock[]
  /** The translation of each block by its id. A block that is not in it stays as it is on the page. */
  translated: Record<string, string>
  colours: Record<string, BlockColours>
  /** The height the page is drawn at, in CSS pixels. */
  height: number
  /** The page is shown as it was written: a block shows its translation only once it is turned. */
  original?: boolean
}

/**
 * The translation, laid over the page block by block: each covers its original and is written in its place,
 * in its colours and about its size. Ctrl+click on a block puts its original back, and the translation again.
 */
export function TranslationLayer({ blocks, translated, colours, height, original: page = false }: Props) {
  // The blocks the reader turned the other way than the page is shown. Forgotten with the page.
  const [original, setOriginal] = useState<ReadonlySet<string>>(new Set())
  const [ctrl, setCtrl] = useState(false)

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => setCtrl(event.ctrlKey || event.metaKey)
    const off = (): void => setCtrl(false)
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    window.addEventListener('blur', off)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', off)
    }
  }, [])

  const toggle = (id: string): void =>
    setOriginal((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })

  // The height of each block's lines, as a share of the page's: what the size of its writing is taken from.
  const lineHeights = useMemo(
    () =>
      evenSizes(
        blocks.map((block) => {
          // A table and a formula have no lines: they are sized by their room, and take no part in this.
          if (block.kind === 'table' || block.kind === 'formula') return 0
          const heights = block.lines.map(({ box: [, top, , bottom] }) => bottom - top).sort((a, b) => a - b)
          // Where the analysis did not tell the lines apart, their height was measured on the page.
          return heights.length ? heights[Math.floor(heights.length / 2)] : (colours[block.id]?.lineHeight ?? block.box[3] - block.box[1])
        }),
      ),
    [blocks, colours],
  )

  return (
    <div className={ctrl ? 'tr-layer ctrl' : 'tr-layer'}>
      {blocks.map((block, index) => {
        const text = translated[block.id]
        if (!text) return null
        return (
          <Block
            key={block.id}
            block={block}
            text={text}
            colours={colours[block.id]}
            lineHeight={lineHeights[index] * height}
            height={height}
            original={original.has(block.id) !== page}
            onToggle={() => toggle(block.id)}
          />
        )
      })}
    </div>
  )
}

/**
 * Widens what is marked so that a formula is in it whole or not at all: where it begins or ends inside one,
 * it takes in all of that one. The browser's own way of marking a thing whole does not hold when the pointer
 * is dragged from one formula to the next.
 */
function markWhole(): void {
  const marked = document.getSelection()
  if (!marked || marked.isCollapsed || marked.rangeCount === 0) return
  const range = marked.getRangeAt(0)
  const formulaAt = (node: Node): Element | null => (node instanceof Element ? node : node.parentElement)?.closest('.read-layer .whole') ?? null
  const first = formulaAt(range.startContainer)
  const last = formulaAt(range.endContainer)
  if (!first && !last) return
  const wider = range.cloneRange()
  if (first) wider.setStart(first, 0)
  if (last) wider.setEnd(last, last.childNodes.length)
  if (wider.compareBoundaryPoints(Range.START_TO_START, range) === 0 && wider.compareBoundaryPoints(Range.END_TO_END, range) === 0) return
  marked.removeAllRanges()
  marked.addRange(wider)
}

/**
 * Text a layout analysis read where the PDF holds only a picture of it, laid over the page invisibly and
 * line by line, so that the original can be selected, quoted and copied there too.
 */
export function ReadTextLayer({ lines, width, height }: { lines: ReadLine[]; width: number; height: number }) {
  const ref = useRef<HTMLDivElement>(null)
  // Each line is stretched to the width it has on the page: what is marked then matches what is seen.
  useLayoutEffect(() => {
    for (const child of Array.from(ref.current?.children ?? [])) {
      const span = child as HTMLElement
      span.style.transform = ''
      const natural = span.offsetWidth
      if (natural <= 0) continue
      const across = (Number(span.dataset.width) * width) / natural
      // What is marked whole is written small on one line and stretched both ways over all of its place.
      span.style.transform = span.dataset.height ? `scale(${across}, ${(Number(span.dataset.height) * height) / span.offsetHeight})` : `scaleX(${across})`
    }
  }, [lines, width, height])
  // Before anything else looks at what was marked: the pointer let go, or a key that moves the end of it.
  useEffect(() => {
    document.addEventListener('pointerup', markWhole, true)
    document.addEventListener('keyup', markWhole, true)
    return () => {
      document.removeEventListener('pointerup', markWhole, true)
      document.removeEventListener('keyup', markWhole, true)
    }
  }, [])
  return (
    <div className="read-layer" ref={ref}>
      {lines.map(({ key, box: [left, top, right, bottom], text, whole }) => (
        <Fragment key={key}>
          {/* Copied with what stands before it, a formula begins a line of its own. */}
          {whole && <br />}
          <span
            className={whole ? 'whole' : undefined}
            data-width={right - left}
            data-height={whole ? bottom - top : undefined}
            style={
              whole
                ? { left: `${left * 100}%`, top: `${top * 100}%` }
                : { left: `${left * 100}%`, top: `${top * 100}%`, fontSize: (bottom - top) * height * 0.86, lineHeight: `${(bottom - top) * height}px` }
            }
          >
            {text}
          </span>
        </Fragment>
      ))}
    </div>
  )
}

/** The smallest the writing is made, as a share of the size of the original, before it is let run over. */
const SMALLEST = 0.55

const escaped = (text: string): string => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ?? c)
// With its source beside it, as everywhere in the app: a formula that is selected is quoted as LaTeX.
const formula = (latex: string, display = false): string => katex.renderToString(latex, { throwOnError: false, displayMode: display })
const written = (parts: Array<{ text: string } | { formula: string }>): string =>
  parts.map((part) => ('formula' in part ? formula(part.formula) : escaped(part.text).replaceAll('\n', '<br>'))).join('')

/** A table as HTML made here, from nothing but its cells: what the model wrote is never markup on the page. */
function tableHtml(rows: TableCell[][]): string {
  const cell = (c: TableCell): string => {
    const tag = c.head ? 'th' : 'td'
    return `<${tag}${c.columns > 1 ? ` colspan="${c.columns}"` : ''}${c.rows > 1 ? ` rowspan="${c.rows}"` : ''}>${written(c.parts)}</${tag}>`
  }
  return `<table>${rows.map((row) => `<tr>${row.map(cell).join('')}</tr>`).join('')}</table>`
}

function Block({ block, text, colours, lineHeight, height, original, onToggle }: {
  block: LayoutBlock
  text: string
  colours: BlockColours | undefined
  /** The height of a line of the original, in pixels. Nothing for a table or a formula. */
  lineHeight: number
  height: number
  original: boolean
  onToggle: () => void
}) {
  const [left, top, right, bottom] = block.box
  const boxHeight = (bottom - top) * height
  // A block standing in the middle of the page was centred; everything else starts at its left edge.
  const centred = block.kind === 'formula' || (Math.abs((left + right) / 2 - 0.5) < 0.025 && left > 0.08)

  const table = useMemo(() => (block.kind === 'table' ? readTable(text) : null), [block.kind, text])
  const html = useMemo(
    () =>
      block.kind === 'table'
        ? table ? tableHtml(table) : ''
        : block.kind === 'formula'
          ? formula(text, true)
          : written(splitFormulas((block.bullet ? '• ' : '') + text)),
    [block.kind, block.bullet, text, table],
  )

  // How large the writing may be at most, and how small at least. Text is written about as large as the
  // original, and made smaller only as far as can still be read. For a table and a formula nothing says how
  // large the original was written: they get the largest size that fits their room.
  const rows = table?.length ?? 1
  const [largest, smallest] =
    block.kind === 'table'
      ? [Math.max(5, (boxHeight / rows) * 0.62), 4]
      : block.kind === 'formula'
        ? [Math.max(5, boxHeight * 0.7), 4]
        : [Math.max(4, lineHeight * 0.86), Math.max(4, lineHeight * 0.86) * SMALLEST]

  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fits = (px: number): boolean => {
      el.style.fontSize = `${px}px`
      return el.scrollHeight <= boxHeight + 1 && el.scrollWidth <= el.clientWidth + 1
    }
    if (fits(largest)) return
    let low = smallest
    let high = largest
    for (let i = 0; i < 8; i++) {
      const middle = (low + high) / 2
      if (fits(middle)) low = middle
      else high = middle
    }
    fits(low)
  }, [html, largest, smallest, boxHeight])

  // A table the model gave back as something else cannot be shown: the original stays.
  if (!html) return null
  const paper = colours?.paper ?? '#fff'
  return (
    <div
      className={`tr-block ${block.kind}${original ? ' original' : ''}`}
      style={{
        left: `${left * 100}%`, top: `${top * 100}%`, width: `${(right - left) * 100}%`, minHeight: boxHeight,
        background: paper, color: colours?.ink ?? '#111',
        // A little beyond the box: the edges of letters reach past it.
        boxShadow: `0 0 0 ${Math.max(1, (lineHeight || boxHeight * 0.05) * 0.08)}px ${paper}`,
        textAlign: centred ? 'center' : 'left', fontWeight: block.kind === 'title' ? 600 : 400,
      }}
      onClick={(event) => {
        if (!event.ctrlKey && !event.metaKey) return
        event.preventDefault()
        onToggle()
      }}
    >
      <div className="tr-text" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  )
}
