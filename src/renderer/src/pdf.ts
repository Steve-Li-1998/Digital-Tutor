import * as pdfjs from 'pdfjs-dist'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export type Pdf = PDFDocumentProxy

export function loadPdf(data: Uint8Array): Promise<Pdf> {
  return pdfjs.getDocument({ data }).promise
}

/**
 * Draws one page into `canvas` at `cssWidth` CSS pixels wide (sharp on
 * high-DPI screens). Returns the render task so the caller can cancel it.
 */
export async function renderPage(
  pdf: Pdf,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  cssWidth: number,
): Promise<RenderTask> {
  const page = await pdf.getPage(pageNumber)
  const base = page.getViewport({ scale: 1 })
  const ratio = window.devicePixelRatio || 1
  const viewport = page.getViewport({ scale: (cssWidth / base.width) * ratio })
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  canvas.style.width = `${Math.round(viewport.width / ratio)}px`
  canvas.style.height = `${Math.round(viewport.height / ratio)}px`
  return page.render({ canvas, viewport })
}

/**
 * Lays the page's text over the canvas as invisible, selectable text, at the
 * same `cssWidth` as the canvas. A scanned page has no text, so nothing is added.
 */
export async function renderTextLayer(
  pdf: Pdf,
  pageNumber: number,
  container: HTMLElement,
  cssWidth: number,
): Promise<pdfjs.TextLayer> {
  const page = await pdf.getPage(pageNumber)
  const scale = cssWidth / page.getViewport({ scale: 1 }).width
  container.replaceChildren()
  // pdf.js sizes the layer and its text from this variable.
  container.style.setProperty('--total-scale-factor', String(scale))
  // pdf.js measures each piece of text in the language the PDF names, to stretch it to the width it has on
  // the page. The layer has to be written in that language too: under a Chinese interface the same family
  // is another typeface with wider letters, and what is marked would run ahead of what is seen.
  const content = await page.getTextContent()
  container.lang = content.lang ?? ''
  const layer = new pdfjs.TextLayer({
    textContentSource: content,
    container,
    viewport: page.getViewport({ scale }),
  })
  await layer.render()
  return layer
}

/** Renders a page off-screen and returns it as base64 JPEG, long edge `longEdge` pixels. */
export async function pageToJpegBase64(pdf: Pdf, pageNumber: number, longEdge = 1568): Promise<string> {
  const page = await pdf.getPage(pageNumber)
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: longEdge / Math.max(base.width, base.height) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  await page.render({ canvas, viewport }).promise
  const dataUrl = canvas.toDataURL('image/jpeg', 0.9)
  return dataUrl.slice(dataUrl.indexOf(',') + 1)
}

/** True for the error pdf.js throws when a render is cancelled on purpose. */
export function isCancelled(error: unknown): boolean {
  return error instanceof Error && (error.name === 'RenderingCancelledException' || error.name === 'AbortException')
}
