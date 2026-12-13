import { memo, useEffect, useRef, useState } from 'react'
import type { Pdf } from '../pdf'
import { usePageCanvas } from '../usePageCanvas'

const THUMB_WIDTH = 104

interface Props {
  pdf: Pdf
  numPages: number
  current: number
  /** Pages 1..generated have an explanation. */
  generated: number
  generating: number | null
  /** Page height / width, used to reserve space before a thumbnail is drawn. */
  aspect: number
  onSelect: (page: number) => void
}

export function Thumbnails({ pdf, numPages, current, generated, generating, aspect, onSelect }: Props) {
  return (
    <nav className="rail" aria-label="页面缩略图">
      {Array.from({ length: numPages }, (_, i) => i + 1).map((page) => (
        <Thumb
          key={page}
          pdf={pdf}
          page={page}
          active={page === current}
          state={page <= generated ? 'done' : page === generating ? 'busy' : 'waiting'}
          aspect={aspect}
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
  onSelect: (page: number) => void
}

const Thumb = memo(function Thumb({ pdf, page, active, state, aspect, onSelect }: ThumbProps) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [seen, setSeen] = useState(false)
  const canvasRef = usePageCanvas(pdf, page, THUMB_WIDTH, seen)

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

  const label = state === 'done' ? '已讲解' : state === 'busy' ? '讲解生成中' : '等待生成'
  return (
    <button
      ref={buttonRef}
      className={active ? 'thumb active' : 'thumb'}
      onClick={() => onSelect(page)}
      aria-label={`第 ${page} 页，${label}`}
      aria-current={active ? 'page' : undefined}
    >
      <span className="thumb-page" style={{ width: THUMB_WIDTH, height: Math.round(THUMB_WIDTH * aspect) }}>
        <canvas ref={canvasRef} />
      </span>
      <span className="thumb-foot">
        <span className={`dot ${state}`} />
        <span className="thumb-num">{page}</span>
      </span>
    </button>
  )
})
