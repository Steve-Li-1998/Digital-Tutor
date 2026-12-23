import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { hasMarks } from '../svgFormulas'

/** The drawing in a fenced block, or null when the block is not one whole SVG (which it is not while still being written). */
export function svgIn(code: string): string | null {
  const text = code.trim().replace(/^<\?xml[^>]*\?>\s*/i, '').replace(/^<!DOCTYPE[^>]*>\s*/i, '')
  if (!/^<svg[\s>]/i.test(text) || !/<\/svg>$/i.test(text)) return null
  // A picture loaded on its own must name its namespace, which drawings written into a page often leave out.
  return /^<svg[^>]*\sxmlns=/i.test(text) ? text : text.replace(/^<svg/i, () => '<svg xmlns="http://www.w3.org/2000/svg"')
}

/**
 * Shows an SVG drawing. It is loaded as a picture, not put into the page: the text comes from the
 * model or a web page, and a picture cannot run scripts, load anything from outside or reach the page.
 * Formulas in its texts are set first; until they are, and if that does not work, it is shown as written.
 * A drawing that does not load is shown as `fallback`, its source as a code block.
 */
export function SvgFigure({ svg, fallback }: { svg: string; fallback: React.ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null)
  /** The drawing with its formulas set, by the drawing as written. `set` null: it stays as written. */
  const [formulas, setFormulas] = useState<{ svg: string; set: string | null } | null>(null)

  useEffect(() => {
    if (!hasMarks(svg)) return
    let current = true
    void import('../svgMath')
      .then(({ withFormulas }) => withFormulas(svg))
      .then(
        (set) => current && setFormulas({ svg, set }),
        () => current && setFormulas({ svg, set: null }),
      )
    return () => {
      current = false
    }
  }, [svg])

  if (failed === svg) {
    return (
      <>
        {fallback}
        <p className="figure-error muted">{t('这段 SVG 有错误，无法显示，以上是它的源码。')}</p>
      </>
    )
  }
  const set = formulas?.svg === svg ? formulas.set : null
  return (
    <div className="svg-figure">
      <img
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(set ?? svg)}`}
        alt={t('图表')}
        onError={() => (set ? setFormulas({ svg, set: null }) : setFailed(svg))}
      />
    </div>
  )
}
