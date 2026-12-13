import { useEffect, useRef } from 'react'
import type { RenderTask } from 'pdfjs-dist'
import { isCancelled, renderPage, type Pdf } from './pdf'

/**
 * Keeps a canvas showing `page` of `pdf` at `width` CSS pixels. Renders are
 * queued one after another because pdf.js refuses two renders on one canvas.
 */
export function usePageCanvas(pdf: Pdf, page: number, width: number, enabled = true) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    const canvas = canvasRef.current
    if (!enabled || !canvas || width <= 0) return
    let stale = false
    let task: RenderTask | null = null
    queue.current = queue.current.then(async () => {
      if (stale) return
      try {
        task = await renderPage(pdf, page, canvas, width)
        if (stale) task.cancel()
        await task.promise
      } catch (error) {
        if (!isCancelled(error)) console.error(error)
      }
    })
    return () => {
      stale = true
      task?.cancel()
    }
  }, [pdf, page, width, enabled])

  return canvasRef
}
