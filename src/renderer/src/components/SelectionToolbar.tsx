import { useEffect, useRef, useState, type RefObject } from 'react'
import { inlineQuote, selectionToText, type QuoteItem } from '../quote'
import { Icon } from './Icon'
import { t } from '../i18n'

interface Props {
  /** Selections inside this element get the toolbar. */
  containerRef: RefObject<HTMLElement | null>
  /** Selector of the elements whose text counts, e.g. rendered answers or the PDF's text layer. */
  scope: string
  canAsk: boolean
  /** Hands a quoted passage and the remark on it to the question box. `send`: ask at once, with whatever is there. */
  onAsk: (item: QuoteItem, send: boolean) => void
}

/** The name the passage being remarked on is highlighted under (see `::highlight` in the styles). */
const PENDING = 'quote-pending'

/** Keeps a passage marked after the real selection has moved on, where the browser can do that. */
function mark(range: Range | null): void {
  const highlights = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
  const Highlight = (window as unknown as { Highlight?: new (range: Range) => unknown }).Highlight
  if (!highlights || !Highlight) return
  if (range) highlights.set(PENDING, new Highlight(range))
  else highlights.delete(PENDING)
}

/**
 * A small bar that appears above selected text, to ask about the selection or copy it. "提问" opens a box
 * for a remark on the passage: from there it is added to the question being written, so that several
 * passages can be gathered, or sent at once. Rendered formulas are taken as LaTeX source.
 */
export function SelectionToolbar({ containerRef, scope, canAsk, onAsk }: Props) {
  const [at, setAt] = useState<{ x: number; y: number; text: string; range: Range; top: number; bottom: number } | null>(null)
  const [copied, setCopied] = useState(false)
  // The passage a remark is being written on. While it is set the selection no longer moves the bar.
  const [noting, setNoting] = useState<{ x: number; y: number; above: boolean; text: string } | null>(null)
  const [note, setNote] = useState('')
  const busy = useRef(false)
  busy.current = noting !== null
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const update = (): void => {
      if (busy.current) return
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) return setAt(null)
      const range = selection.getRangeAt(0)
      const inside = (node: Node): boolean =>
        container.contains(node) && !!(node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement)?.closest(scope)
      if (!inside(range.startContainer) || !inside(range.endContainer)) return setAt(null)
      const text = selectionToText(range)
      if (!text) return setAt(null)
      const box = range.getBoundingClientRect()
      const x = Math.min(window.innerWidth - 90, Math.max(90, box.left + box.width / 2))
      // Above the selection, or below it when there is no room above.
      const y = box.top > 56 ? box.top - 44 : box.bottom + 8
      setCopied(false)
      setAt({ x, y, text, range: range.cloneRange(), top: box.top, bottom: box.bottom })
    }
    const hide = (): void => {
      if (!busy.current) setAt(null)
    }
    // Wait for the selection to be final: showing the bar while dragging gets in the way.
    const onMouseUp = (): void => void window.setTimeout(update, 0)
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.shiftKey || event.key === 'Shift') update()
    }
    const onSelectionChange = (): void => {
      if (window.getSelection()?.isCollapsed) hide()
    }

    document.addEventListener('mouseup', onMouseUp)
    document.addEventListener('keyup', onKeyUp)
    document.addEventListener('selectionchange', onSelectionChange)
    container.addEventListener('scroll', hide)
    return () => {
      document.removeEventListener('mouseup', onMouseUp)
      document.removeEventListener('keyup', onKeyUp)
      document.removeEventListener('selectionchange', onSelectionChange)
      container.removeEventListener('scroll', hide)
    }
  }, [containerRef, scope])

  const close = (): void => {
    mark(null)
    setNoting(null)
    setNote('')
    setAt(null)
  }

  // The remark box goes away with a click anywhere else, and with the page it belongs to.
  useEffect(() => {
    if (!noting) return
    const onDown = (event: MouseEvent): void => {
      if (!boxRef.current?.contains(event.target as Node)) close()
    }
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('mousedown', onDown)
      mark(null)
    }
  }, [noting])

  if (noting) {
    const hand = (send: boolean): void => {
      onAsk({ quote: noting.text, note: note.trim() }, send)
      close()
    }
    return (
      <div
        className={noting.above ? 'quote-note above' : 'quote-note'}
        ref={boxRef}
        style={{ left: noting.x, top: noting.y }}
        role="dialog"
        aria-label={t('对选中的文字提问')}
      >
        <p className="quote-note-text" title={noting.text}>
          {inlineQuote(noting.text)}
        </p>
        <div className="quote-note-row">
          <input
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close()
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              e.preventDefault()
              // Enter gathers it; with Ctrl (or Cmd) it is asked at once.
              hand(e.ctrlKey || e.metaKey)
            }}
            placeholder={t('针对这段说点什么（可留空）')}
            aria-label={t('对这段文字的备注')}
          />
          <button onClick={() => hand(false)} aria-label={t('加入消息')} title={t('加入消息（Enter）：可以再选别的段落，一起提问')}>
            <Icon name="plus" size={15} />
          </button>
          <button onClick={() => hand(true)} aria-label={t('直接发送')} title={t('直接发送（Ctrl+Enter）')}>
            <Icon name="reply" size={15} />
          </button>
        </div>
      </div>
    )
  }

  if (!at) return null
  return (
    <div
      className="selection-bar"
      style={{ left: at.x, top: at.y }}
      role="toolbar"
      aria-label={t('对选中的文字')}
      // Keep the selection when a button is pressed.
      onMouseDown={(event) => event.preventDefault()}
    >
      <button
        disabled={!canAsk}
        onClick={() => {
          // The box takes the focus, and with it the selection: the passage stays marked by other means.
          mark(at.range)
          busy.current = true
          setNote('')
          // The box is taller than the bar: it sits clear of the passage, above it where there is room.
          const above = at.top > 110
          setNoting({ x: Math.min(window.innerWidth - 180, Math.max(180, at.x)), y: above ? at.top - 8 : at.bottom + 8, above, text: at.text })
          window.getSelection()?.removeAllRanges()
        }}
      >
        <Icon name="message" size={15} />
        {t('提问')}
      </button>
      <button onClick={() => void window.tutor.copyText(at.text).then(() => setCopied(true))}>
        <Icon name={copied ? 'check' : 'copy'} size={15} />
        {copied ? t('已复制') : t('复制')}
      </button>
    </div>
  )
}
