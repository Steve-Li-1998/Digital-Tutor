import { memo, useEffect, useRef, useState } from 'react'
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
  generating: number | null
  /** Page height / width, used to reserve space before a thumbnail is drawn. */
  aspect: number
  onSelect: (page: number) => void
  /** Width of the column, which the thumbnails fill. */
  width: number
}

export function Thumbnails({ pdf, numPages, current, explained, generating, aspect, onSelect, width }: Props) {
  // Drawing every thumbnail again is slow, so they follow the column's width only once it has stopped changing.
  const [thumbWidth, setThumbWidth] = useState(width - THUMB_MARGIN)
  useEffect(() => {
    const timer = window.setTimeout(() => setThumbWidth(width - THUMB_MARGIN), 150)
    return () => window.clearTimeout(timer)
  }, [width])
  return (
    <nav className="rail" aria-label={t('页面缩略图')} style={{ width }}>
      {Array.from({ length: numPages }, (_, i) => i + 1).map((page) => (
        <Thumb
          key={page}
          pdf={pdf}
          page={page}
          active={page === current}
          state={explained.has(page) ? 'done' : page === generating ? 'busy' : 'waiting'}
          aspect={aspect}
          width={thumbWidth}
          onSelect={onSelect}
        />
      ))}
    </nav>
  )
}

interface ThumbProps {
  pdf: Pdf
  page: number
  active: boolean
  state: 'done' | 'busy' | 'waiting'
  aspect: number
  width: number
  onSelect: (page: number) => void
}

const Thumb = memo(function Thumb({ pdf, page, active, state, aspect, width, onSelect }: ThumbProps) {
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

  const label = state === 'done' ? t('已讲解') : state === 'busy' ? t('讲解生成中') : t('等待生成')
  return (
    <button
      ref={buttonRef}
      className={active ? 'thumb active' : 'thumb'}
      onClick={() => onSelect(page)}
      aria-label={t('第 {page} 页，{label}', { page, label })}
      aria-current={active ? 'page' : undefined}
    >
      <span className="thumb-page" style={{ width: width, height: Math.round(width * aspect) }}>
        <canvas ref={canvasRef} />
      </span>
      <span className="thumb-foot">
        <span className={`dot ${state}`} />
        <span className="thumb-num">{page}</span>
      </span>
    </button>
  )
})
