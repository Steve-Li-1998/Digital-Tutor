import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../i18n'

/** The page in a fenced block, or null when the block is not one whole HTML document (which it is not while still being written). */
export function htmlDocumentIn(code: string): string | null {
  const text = code.trim()
  if (!/^(<!DOCTYPE html[^>]*>\s*)?<html[\s>]/i.test(text) || !/<\/html>$/i.test(text)) return null
  return text
}

const MIN_HEIGHT = 120
const MAX_HEIGHT = 900

/**
 * What the page may load: only what is written in it. Nothing from the network, nothing from the app.
 * It stands before the page's own text, so nothing the page says can come ahead of it or take it back.
 */
const POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:"

/** Tells the app how tall the page is, so the frame can be made to fit it. */
const REPORT_HEIGHT = `<script>(function () {
  function report() { parent.postMessage({ demoHeight: document.documentElement.scrollHeight }, '*') }
  addEventListener('load', function () { report(); new ResizeObserver(report).observe(document.documentElement) })
})()</script>`

export function demoDocument(html: string): string {
  return (
    `<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta charset="utf-8">` +
    `<style>body { margin: 12px; font-family: system-ui, sans-serif; }</style>${REPORT_HEIGHT}` +
    html.replace(/^<!DOCTYPE html[^>]*>\s*/i, '')
  )
}

/**
 * Runs a page the model wrote, for a demonstration the reader can play with. The text comes from the
 * model or a web page, so it runs in a frame of its own that has no access to the app, to files or to
 * the network (see `POLICY`; leaving the frame for another address is refused in the main process).
 * `fallback` is the page's source as a code block.
 */
export function HtmlDemo({ html, fallback }: { html: string; fallback: React.ReactNode }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [source, setSource] = useState(false)
  const [run, setRun] = useState(0)
  const [height, setHeight] = useState(320)
  const page = useMemo(() => demoDocument(html), [html])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return
      const reported = Number((event.data as { demoHeight?: unknown } | null)?.demoHeight)
      if (Number.isFinite(reported)) setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(reported))))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  return (
    <div className="html-demo">
      <div className="html-demo-bar">
        <span className="muted">{t('交互演示')}</span>
        <span className="html-demo-actions">
          {!source && <button onClick={() => setRun((n) => n + 1)}>{t('重新运行')}</button>}
          <button onClick={() => setSource((shown) => !shown)}>{source ? t('显示演示') : t('查看源码')}</button>
        </span>
      </div>
      {source ? fallback : <iframe key={run} ref={frame} sandbox="allow-scripts" srcDoc={page} title={t('交互演示')} style={{ height }} />}
    </div>
  )
}
