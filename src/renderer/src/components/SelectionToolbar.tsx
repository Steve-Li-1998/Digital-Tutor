import { useEffect, useState, type RefObject } from 'react'
import { selectionToText } from '../quote'
import { Icon } from './Icon'

interface Props {
  /** Selections inside this element get the toolbar. */
  containerRef: RefObject<HTMLElement | null>
  /** Selector of the elements whose text counts, e.g. rendered answers or the PDF's text layer. */
  scope: string
  canAsk: boolean
  onAsk: (text: string) => void
}

/**
 * A small bar that appears above selected text, to quote the selection in a
 * question or copy it. Rendered formulas are taken as LaTeX source.
 */
export function SelectionToolbar({ containerRef, scope, canAsk, onAsk }: Props) {
  const [at, setAt] = useState<{ x: number; y: number; text: string } | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const update = (): void => {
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
      setAt({ x, y, text })
    }
    const hide = (): void => setAt(null)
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

  if (!at) return null
  return (
    <div
      className="selection-bar"
      style={{ left: at.x, top: at.y }}
      role="toolbar"
      aria-label="对选中的文字"
      // Keep the selection when a button is pressed.
      onMouseDown={(event) => event.preventDefault()}
    >
      <button
        disabled={!canAsk}
        onClick={() => {
          onAsk(at.text)
          window.getSelection()?.removeAllRanges()
          setAt(null)
        }}
      >
        <Icon name="message" size={15} />
        提问
      </button>
      <button onClick={() => void window.tutor.copyText(at.text).then(() => setCopied(true))}>
        <Icon name={copied ? 'check' : 'copy'} size={15} />
        {copied ? '已复制' : '复制'}
      </button>
    </div>
  )
}
