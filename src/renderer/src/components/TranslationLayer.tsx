import katex from 'katex'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { LayoutBlock } from '../../../shared/layout'
import { evenSizes, splitFormulas, type BlockColours } from '../translation'

interface Props {
  blocks: LayoutBlock[]
  /** The translation of each block by its id. A block that is not in it stays as it is on the page. */
  translated: Record<string, string>
  colours: Record<string, BlockColours>
  /** The height the page is drawn at, in CSS pixels. */
  height: number
}

/**
 * The translation, laid over the page block by block: each covers its original and is written in its place,
 * in its colours and about its size. Ctrl+click on a block puts its original back, and the translation again.
 */
export function TranslationLayer({ blocks, translated, colours, height }: Props) {
  // The blocks the reader turned back to the original. Forgotten with the page.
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
          const heights = block.lines.map(([, top, , bottom]) => bottom - top).sort((a, b) => a - b)
          return heights.length ? heights[Math.floor(heights.length / 2)] : block.box[3] - block.box[1]
        }),
      ),
    [blocks],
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
            original={original.has(block.id)}
            onToggle={() => toggle(block.id)}
          />
        )
      })}
    </div>
  )
}

/** The smallest the writing is made, as a share of the size of the original, before it is let run over. */
const SMALLEST = 0.55

function Block({ block, text, colours, lineHeight, height, original, onToggle }: {
  block: LayoutBlock
  text: string
  colours: BlockColours | undefined
  /** The height of a line of the original, in pixels. */
  lineHeight: number
  height: number
  original: boolean
  onToggle: () => void
}) {
  const [left, top, right, bottom] = block.box
  const boxHeight = (bottom - top) * height
  const size = Math.max(4, lineHeight * 0.86)
  // A block standing in the middle of the page was centred; everything else starts at its left edge.
  const centred = Math.abs((left + right) / 2 - 0.5) < 0.025 && left > 0.08

  const html = useMemo(
    () =>
      splitFormulas((block.bullet ? '• ' : '') + text)
        .map((part) =>
          'formula' in part
            ? katex.renderToString(part.formula, { throwOnError: false, output: 'html' })
            : part.text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ?? c),
        )
        .join(''),
    [block.bullet, text],
  )

  // Made smaller until it fits the room the original had, but not below what can still be read.
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fits = (px: number): boolean => {
      el.style.fontSize = `${px}px`
      return el.scrollHeight <= boxHeight + 1 && el.scrollWidth <= el.clientWidth + 1
    }
    if (fits(size)) return
    let low = size * SMALLEST
    let high = size
    for (let i = 0; i < 7; i++) {
      const middle = (low + high) / 2
      if (fits(middle)) low = middle
      else high = middle
    }
    fits(low)
  }, [html, size, boxHeight])

  return (
    <div
      className={original ? 'tr-block original' : 'tr-block'}
      style={{
        left: `${left * 100}%`, top: `${top * 100}%`, width: `${(right - left) * 100}%`, minHeight: boxHeight,
        background: colours?.paper ?? '#fff', color: colours?.ink ?? '#111',
        // A little beyond the box: the edges of letters reach past it.
        boxShadow: `0 0 0 ${Math.max(1, lineHeight * 0.08)}px ${colours?.paper ?? '#fff'}`,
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
