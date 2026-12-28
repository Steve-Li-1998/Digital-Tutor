import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { HighlightMark } from '../../../shared/lesson'
import { t } from '../i18n'
import type { Laser } from '../laser'
import type { Pdf } from '../pdf'
import { usePageCanvas } from '../usePageCanvas'

/** The teacher's pointer is red, the reader's blue. */
const TEACHER = '229, 51, 42'
const READER = '42, 111, 229'

/**
 * Draws a laser pointer over a page: the dot, the tail behind it and the lines it draws. It draws again for
 * as long as something moves or fades, and then rests until the pointer says that something changed.
 */
function LaserCanvas({ laser, page, colour }: { laser: Laser; page: number; colour: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let frame = 0
    const draw = (): void => {
      frame = 0
      const scale = window.devicePixelRatio || 1
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
        canvas.width = Math.round(width * scale)
        canvas.height = Math.round(height * scale)
      }
      const context = canvas.getContext('2d')
      if (!context) return
      context.setTransform(scale, 0, 0, scale, 0, 0)
      context.clearRect(0, 0, width, height)
      const state = laser.at(performance.now())
      if (state.page === page) {
        context.lineCap = 'round'
        context.lineJoin = 'round'
        context.shadowColor = `rgba(${colour}, 0.75)`
        for (const piece of state.pieces) {
          // A line is as wide as it is to the end and only grows fainter; the tail grows thinner as it goes.
          context.lineWidth = piece.line ? 3.5 : 1 + 4 * piece.strength
          context.shadowBlur = piece.line ? 8 : 4
          context.strokeStyle = `rgba(${colour}, ${piece.line ? 0.9 * piece.strength : 0.55 * piece.strength})`
          context.beginPath()
          context.moveTo(piece.x1 * width, piece.y1 * height)
          context.lineTo(piece.x2 * width, piece.y2 * height)
          context.stroke()
        }
        if (state.dot) {
          const x = state.dot.x * width
          const y = state.dot.y * height
          context.shadowBlur = 14
          context.fillStyle = `rgba(${colour}, 0.28)`
          context.beginPath()
          context.arc(x, y, 11 * state.dot.size, 0, Math.PI * 2)
          context.fill()
          context.fillStyle = `rgb(${colour})`
          context.beginPath()
          context.arc(x, y, 6 * state.dot.size, 0, Math.PI * 2)
          context.fill()
        }
      }
      if (state.live) frame = requestAnimationFrame(draw)
    }
    const ask = (): void => {
      if (!frame) frame = requestAnimationFrame(draw)
    }
    const stop = laser.watch(ask)
    const sized = new ResizeObserver(ask)
    sized.observe(canvas)
    ask()
    return () => {
      stop()
      sized.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [laser, page, colour])
  return <canvas ref={ref} className="lesson-laser" />
}

/** What a lesson draws over a page: the teacher's pointer and highlight, and the reader's own pointer. */
export function LessonMarks({ page, teacher, own, highlight }: { page: number; teacher: Laser; own?: Laser; highlight: HighlightMark | null }) {
  return (
    <div className="lesson-marks" aria-hidden="true">
      {highlight?.page === page && (
        <div className="lesson-highlight" style={{ left: `${highlight.x * 100}%`, top: `${highlight.y * 100}%`, width: `${highlight.w * 100}%`, height: `${highlight.h * 100}%` }} />
      )}
      <LaserCanvas laser={teacher} page={page} colour={TEACHER} />
      {own && <LaserCanvas laser={own} page={page} colour={READER} />}
    </div>
  )
}

const FLOAT_WIDTH = 300

/**
 * The page the teacher is on, small, in a corner of the viewer: shown while the reader looks at another page,
 * so that what is pointed at can still be seen. A click on it goes back to following the teacher.
 */
export function LessonFloat({ pdf, page, teacher, highlight, onFollow }: { pdf: Pdf; page: number; teacher: Laser; highlight: HighlightMark | null; onFollow: () => void }) {
  const canvasRef = usePageCanvas(pdf, page, FLOAT_WIDTH)
  const [ratio, setRatio] = useState<number | null>(null)
  useLayoutEffect(() => {
    let stale = false
    void pdf.getPage(page).then((loaded) => {
      const view = loaded.getViewport({ scale: 1 })
      if (!stale) setRatio(view.width / view.height)
    })
    return () => {
      stale = true
    }
  }, [pdf, page])
  return (
    <button
      className="lesson-float"
      style={{ width: FLOAT_WIDTH, height: ratio ? Math.round(FLOAT_WIDTH / ratio) : undefined }}
      onClick={onFollow}
      title={t('讲解正在第 {page} 页。点击回到那一页并跟随讲解翻页', { page })}
      aria-label={t('讲解正在第 {page} 页。点击回到那一页并跟随讲解翻页', { page })}
    >
      <canvas ref={canvasRef} />
      <LessonMarks page={page} teacher={teacher} highlight={highlight} />
      <span className="lesson-float-page">{t('第 {page} 页', { page })}</span>
    </button>
  )
}
