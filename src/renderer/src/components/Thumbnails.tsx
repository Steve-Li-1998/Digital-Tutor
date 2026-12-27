import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import type { Pdf } from '../pdf'
import { usePageCanvas } from '../usePageCanvas'

/** Room left and right of a thumbnail inside its column. */
const THUMB_MARGIN = 28

interface Props {
  pdf: Pdf
  numPages: number
  current: number
  /** The pages that have an explanation. */
  explained: ReadonlySet<number>
  /** The pages generation leaves out. */
  skipped: ReadonlySet<number>
  /** The first page that can still be marked to be left out; Infinity when none can. */
  skippableFrom: number
  /** Leaves pages out of generation, or takes that back. */
  onSkip: (pages: number[], skip: boolean) => void
  generating: number | null
  /** Page height / width, used to reserve space before a thumbnail is drawn. */
  aspect: number
  onSelect: (page: number) => void
  /** Width of the column, which the thumbnails fill. */
  width: number
}

export function Thumbnails({ pdf, numPages, current, explained, skipped, skippableFrom, onSkip, generating, aspect, onSelect, width }: Props) {
  // Drawing every thumbnail again is slow, so they follow the column's width only once it has stopped changing.
  const [thumbWidth, setThumbWidth] = useState(width - THUMB_MARGIN)
  useEffect(() => {
    const timer = window.setTimeout(() => setThumbWidth(width - THUMB_MARGIN), 150)
    return () => window.clearTimeout(timer)
  }, [width])
  // A dot pressed with Shift does to all pages since the last one pressed what it does to its own.
  const now = useRef({ skipped, skippableFrom, onSkip })
  now.current = { skipped, skippableFrom, onSkip }
  const lastPressed = useRef<number | null>(null)
  const toggle = useCallback((page: number, range: boolean): void => {
    const { skipped, skippableFrom, onSkip } = now.current
    const skip = !skipped.has(page)
    const from = range && lastPressed.current !== null ? lastPressed.current : page
    lastPressed.current = page
    const pages: number[] = []
    for (let p = Math.max(skippableFrom, Math.min(from, page)); p <= Math.max(from, page); p++) if (skipped.has(p) !== skip) pages.push(p)
    onSkip(pages, skip)
  }, [])
  return (
    <nav className="rail" aria-label={t('页面缩略图')} style={{ width }}>
      {Array.from({ length: numPages }, (_, i) => i + 1).map((page) => (
        <Thumb
          key={page}
          pdf={pdf}
          page={page}
          active={page === current}
          // A page whose summary is being written has its explanation, and is not done yet.
          state={page === generating ? 'busy' : explained.has(page) ? 'done' : skipped.has(page) ? 'skipped' : 'waiting'}
          summing={page === generating && explained.has(page)}
          aspect={aspect}
          width={thumbWidth}
          onSelect={onSelect}
          onToggle={page >= skippableFrom ? toggle : undefined}
        />
      ))}
    </nav>
  )
}

interface ThumbProps {
  pdf: Pdf
  page: number
  active: boolean
  state: 'done' | 'busy' | 'skipped' | 'waiting'
  /** Busy with its summary: the explanation is there. */
  summing: boolean
  aspect: number
  width: number
  onSelect: (page: number) => void
  /** Marks the page to be left out, or takes that back. Missing once generation has come to it. */
  onToggle?: (page: number, range: boolean) => void
}

const Thumb = memo(function Thumb({ pdf, page, active, state, summing, aspect, width, onSelect, onToggle }: ThumbProps) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [seen, setSeen] = useState(false)
  const canvasRef = usePageCanvas(pdf, page, width, seen)

  // Draw a thumbnail only once it scrolls near the visible area.
  useEffect(() => {
    const el = buttonRef.current
    if (!el || seen) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setSeen(true)
      },
      { rootMargin: '300px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [seen])

  useEffect(() => {
    if (active) buttonRef.current?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const label = state === 'done' ? t('已讲解') : state === 'busy' ? (summing ? t('概述生成中') : t('讲解生成中')) : state === 'skipped' ? t('跳过') : t('等待生成')
  const dotLabel = state === 'skipped' ? t('取消跳过') : t('跳过这一页')
  return (
    <div className={`thumb${active ? ' active' : ''}${state === 'skipped' ? ' skipped' : ''}`}>
    <button
      ref={buttonRef}
      className="thumb-open"
      onClick={() => onSelect(page)}
      aria-label={t('第 {page} 页，{label}', { page, label })}
      aria-current={active ? 'page' : undefined}
    >
      <span className="thumb-page" style={{ width: width, height: Math.round(width * aspect) }}>
        <canvas ref={canvasRef} />
      </span>
      <span className="thumb-num">{page}</span>
    </button>
    {onToggle ? (
      <button
        className="thumb-dot"
        onClick={(event) => onToggle(page, event.shiftKey)}
        aria-label={t('第 {page} 页，{label}', { page, label: dotLabel })}
        title={t('{label}（按住 Shift 选一段）', { label: dotLabel })}
      >
        <span className={`dot ${state}`} />
      </button>
    ) : (
      <span className="thumb-dot">
        <span className={`dot ${state}`} />
      </span>
    )}
    </div>
  )
})
