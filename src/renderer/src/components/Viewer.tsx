import { useEffect, useRef, useState } from 'react'
import { isCancelled, renderTextLayer, type Pdf } from '../pdf'
import { fitPage } from '../layout'
import type { QuoteItem } from '../quote'
import { usePageCanvas } from '../usePageCanvas'
import { t } from '../i18n'
import { Icon } from './Icon'
import { SelectionToolbar } from './SelectionToolbar'

interface Props {
  pdf: Pdf
  page: number
  numPages: number
  onPage: (page: number) => void
  /** Whether a selection can be sent to the question box right now. */
  canAsk: boolean
  onQuote: (item: QuoteItem, send: boolean) => void
  /** Whether the column of page thumbnails is showing, and the button that switches it. */
  thumbsShown: boolean
  onToggleThumbs: () => void
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2]
const MIN_ZOOM = ZOOMS[0]
const MAX_ZOOM = 3
/** Above and below the page, and for the line under it; the same numbers are in styles.css (.canvas-area, .page-caption). */
const AROUND_PAGE = 2 * 20 + 12 + 18
/** Shortest time between two page turns by wheel, so one flick turns one page. */
const WHEEL_PAGE_GAP_MS = 350

export function Viewer({ pdf, page, numPages, onPage, canAsk, onQuote, thumbsShown, onToggleThumbs }: Props) {
  const areaRef = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState({ width: 0, height: 0 })
  const [shape, setShape] = useState<{ pdf: Pdf; page: number; ratio: number } | null>(null)
  const [zoom, setZoom] = useState(1)
  const [draft, setDraft] = useState(String(page))

  useEffect(() => setDraft(String(page)), [page])

  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    // The height is taken from the outside: a zoomed-in page brings a horizontal scrollbar, and if that
    // took height away the page would shrink, lose the scrollbar, grow again, and so on.
    const observer = new ResizeObserver(([entry]) =>
      setRoom({ width: entry.contentRect.width, height: entry.borderBoxSize[0].blockSize - AROUND_PAGE }),
    )
    observer.observe(el, { box: 'border-box' })
    return () => observer.disconnect()
  }, [])

  // Pages of one file can differ in shape, so it is looked up for each.
  useEffect(() => {
    let stale = false
    pdf
      .getPage(page)
      .then((loaded) => {
        const { width, height } = loaded.getViewport({ scale: 1 })
        if (!stale) setShape({ pdf, page, ratio: width / height })
      })
      .catch((error: unknown) => {
        if (!stale) console.error(error)
      })
    return () => {
      stale = true
    }
  }, [pdf, page])

  // At 100% the whole page is in view. Until its shape is known the width is 0, which leaves the last page standing.
  const known = shape?.pdf === pdf && shape.page === page
  const width = known ? Math.round(fitPage(room, shape.ratio) * zoom) : 0
  const canvasRef = usePageCanvas(pdf, page, width)

  // Wheel: turn pages; with Ctrl held: zoom. Registered by hand because the
  // handler must be able to cancel the event, which React's onWheel cannot.
  const wheel = useRef({ page, numPages, onPage, lastTurn: 0, landAtBottom: false })
  wheel.current.page = page
  wheel.current.numPages = numPages
  wheel.current.onPage = onPage
  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey) {
        event.preventDefault()
        // One wheel notch is about 16%; a trackpad pinch sends many small steps and zooms smoothly.
        setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((z * Math.exp(-event.deltaY * 0.0015)).toFixed(3)))))
        return
      }
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.deltaY === 0) return
      // A zoomed-in page scrolls first; the page turns only at its top or bottom edge.
      const atTop = area.scrollTop <= 0
      const atBottom = area.scrollTop + area.clientHeight >= area.scrollHeight - 1
      const direction = event.deltaY > 0 ? 1 : -1
      if ((direction > 0 && !atBottom) || (direction < 0 && !atTop)) return
      const state = wheel.current
      const target = state.page + direction
      if (target < 1 || target > state.numPages) return
      event.preventDefault()
      const now = Date.now()
      if (now - state.lastTurn < WHEEL_PAGE_GAP_MS) return
      state.lastTurn = now
      state.landAtBottom = direction < 0
      state.onPage(target)
    }
    area.addEventListener('wheel', onWheel, { passive: false })
    return () => area.removeEventListener('wheel', onWheel)
  }, [])

  // Arriving from the next page lands at the bottom of the previous one, as if the pages were continuous.
  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    area.scrollTop = wheel.current.landAtBottom ? area.scrollHeight : 0
    wheel.current.landAtBottom = false
  }, [page])

  // Selectable text on top of the page image.
  const textRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const container = textRef.current
    if (!container || width <= 0) return
    let stale = false
    let layer: { cancel(): void } | null = null
    renderTextLayer(pdf, page, container, width)
      .then((rendered) => {
        layer = rendered
        if (stale) rendered.cancel()
      })
      .catch((error: unknown) => {
        if (!stale && !isCancelled(error)) console.error(error)
      })
    return () => {
      stale = true
      layer?.cancel()
      container.replaceChildren()
    }
  }, [pdf, page, width])

  const commitDraft = (): void => {
    const n = Number.parseInt(draft, 10)
    if (Number.isFinite(n)) onPage(Math.min(numPages, Math.max(1, n)))
    else setDraft(String(page))
  }
  // The buttons go to the next preset above or below the current zoom, which Ctrl+wheel may have left in between.
  const step = (direction: 1 | -1): void => {
    const next = direction > 0 ? ZOOMS.find((z) => z > zoom + 0.001) : [...ZOOMS].reverse().find((z) => z < zoom - 0.001)
    if (next) setZoom(next)
  }

  return (
    <section className="viewer">
      <div className="toolbar">
        <div className="tool-group">
          <button
            className={thumbsShown ? 'icon-btn on' : 'icon-btn'}
            onClick={onToggleThumbs}
            aria-pressed={thumbsShown}
            aria-label={thumbsShown ? t('隐藏页面缩略图') : t('显示页面缩略图')}
            title={thumbsShown ? t('隐藏页面缩略图') : t('显示页面缩略图')}
          >
            <Icon name="sidebar" />
          </button>
          <button className="icon-btn" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label={t('上一页')}>
            <Icon name="chevron-left" />
          </button>
          <input
            className="page-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            inputMode="numeric"
            aria-label={t('页码')}
          />
          <span className="muted">/ {numPages}</span>
          <button className="icon-btn" onClick={() => onPage(page + 1)} disabled={page >= numPages} aria-label={t('下一页')}>
            <Icon name="chevron-right" />
          </button>
        </div>
        <div className="tool-group">
          <button className="icon-btn" onClick={() => step(-1)} disabled={zoom <= MIN_ZOOM + 0.001} aria-label={t('缩小')}>
            <Icon name="minus" />
          </button>
          <span className="zoom-label">{Math.round(zoom * 100)}%</span>
          <button className="icon-btn" onClick={() => step(1)} disabled={zoom >= ZOOMS[ZOOMS.length - 1] - 0.001} aria-label={t('放大')}>
            <Icon name="plus" />
          </button>
        </div>
      </div>
      <div className="canvas-area" ref={areaRef}>
        <div className="page-sheet">
          <canvas ref={canvasRef} />
          <div className="textLayer" ref={textRef} />
        </div>
        <div className="page-caption">
          {t('第 {page} 页，共 {numPages} 页', { page, numPages })}
        </div>
      </div>
      <SelectionToolbar containerRef={areaRef} scope=".textLayer" canAsk={canAsk} onAsk={onQuote} />
    </section>
  )
}
