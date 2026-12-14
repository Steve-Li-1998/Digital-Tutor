import { useEffect, useId, useState } from 'react'
import { t } from '../i18n'

type Mermaid = (typeof import('mermaid'))['default']
let loading: Promise<Mermaid> | null = null

/** The diagram library is large, so it is only loaded when the first diagram shows up. */
function loadMermaid(): Promise<Mermaid> {
  loading ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      // The diagram text comes from the model or a web page: no scripts, no click handlers, labels as text.
      securityLevel: 'strict',
      theme: 'neutral',
      // A diagram that does not parse is shown as its source here, not as the library's error picture.
      suppressErrorRendering: true,
      fontFamily: 'inherit',
    })
    return mermaid
  })
  return loading
}

/**
 * Draws a Mermaid diagram. Until it is drawn, and whenever the text does not parse (which is also
 * the case while it is still being written), `fallback` is shown: the diagram's source as a code block.
 */
export function MermaidDiagram({ code, fallback }: { code: string; fallback: React.ReactNode }) {
  const id = `mermaid-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const [drawn, setDrawn] = useState<{ code: string; svg: string } | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let current = true
    setFailed(false)
    // Wait for the text to stop changing: while a reply streams in, every half-written diagram would fail.
    const timer = window.setTimeout(() => {
      void loadMermaid()
        .then((mermaid) => mermaid.render(id, code))
        .then(
          ({ svg }) => current && setDrawn({ code, svg }),
          () => current && setFailed(true),
        )
    }, 400)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [code, id])

  if (drawn?.code === code) {
    return <div className="mermaid-diagram" role="img" aria-label={t('图表')} dangerouslySetInnerHTML={{ __html: drawn.svg }} />
  }
  return (
    <>
      {fallback}
      {failed && <p className="mermaid-error muted">{t('这段 Mermaid 图表的语法有误，无法绘制，以上是它的源码。')}</p>}
    </>
  )
}
