import katex from 'katex'
import { useEffect, useId, useState } from 'react'
import { t } from '../i18n'
import { mermaidMath } from '../markdown'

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
      // Formulas are set by KaTeX with its own fonts, like those in the text around the diagram. (Not only where
      // MathML is missing, as the name has it: MathML needs a font for formulas that not every computer has.)
      forceLegacyMathML: true,
    })
    return mermaid
  })
  return loading
}

/** Waits for KaTeX's fonts: Mermaid makes its boxes as large as the labels are at that moment. */
async function formulaFonts(code: string): Promise<void> {
  if (!code.includes('$$')) return
  await Promise.allSettled([...document.fonts].filter((font) => font.family.includes('KaTeX')).map((font) => font.load()))
}

async function draw(id: string, code: string): Promise<string> {
  const mermaid = await loadMermaid()
  const text = mermaidMath(code)
  await formulaFonts(text)
  return withFormulaSources((await mermaid.render(id, text)).svg, text)
}

/**
 * What KaTeX wrote of a formula for MathML, without the source it adds and the element that holds the two
 * together, which Mermaid's cleaning takes out as well: the same for the same formula.
 */
function mathOf(formula: Element): string | null {
  const math = formula.querySelector('.katex-mathml')?.cloneNode(true) as Element | undefined
  if (!math) return null
  for (const source of Array.from(math.querySelectorAll('annotation'))) source.remove()
  for (const both of Array.from(math.querySelectorAll('semantics'))) both.replaceWith(...Array.from(both.childNodes))
  return math.innerHTML
}

/**
 * A drawn diagram with the source of each formula put back into it. Mermaid takes it out of what KaTeX
 * wrote, and a formula marked in a diagram could then not be quoted or copied as LaTeX. The formulas of the
 * diagram's text are set once more, in the way Mermaid has them set, and each one in the drawing gets the source of the one it
 * is the same as. A formula in a label stands in its sentence, whatever KaTeX was told: it is marked as one.
 */
function withFormulaSources(svg: string, text: string): string {
  const sources = Array.from(text.matchAll(/\$\$(.*?)\$\$/g), (match) => match[1])
  if (sources.length === 0) return svg
  const holder = document.createElement('template')
  const withSource = new Map<string, Element>()
  for (const tex of sources) {
    try {
      holder.innerHTML = katex.renderToString(tex, { throwOnError: true, displayMode: true, output: 'htmlAndMathml' }).replace(/\n/g, ' ')
    } catch {
      continue
    }
    const set = holder.content.querySelector('.katex')
    const key = set && mathOf(set)
    const math = set?.querySelector('.katex-mathml')
    if (key && math) withSource.set(key, math)
  }
  holder.innerHTML = svg
  for (const drawn of Array.from(holder.content.querySelectorAll('.katex'))) {
    const key = mathOf(drawn)
    const math = key ? withSource.get(key) : undefined
    if (!math) continue
    drawn.querySelector('.katex-mathml')?.replaceWith(math.cloneNode(true))
    drawn.setAttribute('data-inline', '')
  }
  return holder.innerHTML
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
      void draw(id, code).then(
        (svg) => current && setDrawn({ code, svg }),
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
