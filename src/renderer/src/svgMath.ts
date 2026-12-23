import katex from 'katex'
import katexCss from 'katex/dist/katex.min.css?inline'
import { hasFormula, plain, textParts } from './svgFormulas'

// Sets the formulas in the text of an SVG drawing. The drawing stays a picture, which can load nothing from
// outside and has none of the page's styles: a text with a formula becomes a piece of HTML inside the drawing,
// set by KaTeX, and the drawing carries KaTeX's styles and the fonts its formulas use along with it.

const SVG = 'http://www.w3.org/2000/svg'

/** KaTeX's fonts as data: each is loaded when the first formula needs it. */
const FONTS = import.meta.glob<string>('../../../node_modules/katex/dist/fonts/*.woff2', { query: '?inline', import: 'default' })
const fontFile = (name: string): string | undefined => Object.keys(FONTS).find((path) => path.endsWith(`/${name}.woff2`))

/** KaTeX's styles without its fonts, which a picture could not load from where they are. */
const STYLES = katexCss.replace(/@font-face\s*\{[^}]*\}/g, '')

/** What a style rule or an attribute says of an element, its own or the nearest above it. Inline style first, then the drawing's rules, then the attribute. */
function styleOf(element: Element, name: string, rules: CSSStyleRule[]): string | null {
  for (let each: Element | null = element; each; each = each.parentElement) {
    const inline = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(each.getAttribute('style') ?? '')?.[1]
    let value = inline?.trim()
    if (!value) {
      for (const rule of rules) {
        const said = rule.style.getPropertyValue(name)
        try {
          if (said && each.matches(rule.selectorText)) value = said
        } catch {
          // A selector this element cannot be asked about.
        }
      }
    }
    value ||= each.getAttribute(name)?.trim()
    if (value && value !== 'inherit') return value
  }
  return null
}

function rulesOf(doc: Document): CSSStyleRule[] {
  const rules: CSSStyleRule[] = []
  for (const style of Array.from(doc.querySelectorAll('style'))) {
    try {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(style.textContent ?? '')
      for (const rule of Array.from(sheet.cssRules)) if (rule instanceof CSSStyleRule) rules.push(rule)
    } catch {
      // Styles that cannot be read are done without.
    }
  }
  return rules
}

/** A length of the drawing in its own units. `em`: the font size it is said in. */
function lengthOf(value: string | null | undefined, em: number): number | null {
  const match = /^\s*(-?[\d.]+(?:e-?\d+)?)\s*(px|pt|em|%)?/i.exec(value ?? '')
  if (!match) return null
  const number = Number(match[1])
  if (!Number.isFinite(number)) return null
  const unit = match[2]?.toLowerCase()
  return unit === 'em' ? number * em : unit === '%' ? (number / 100) * em : unit === 'pt' ? (number * 4) / 3 : number
}

/** One text to set: where it stands, and what takes its place. */
interface Place {
  /** The `<text>` it belongs to. */
  text: Element
  /** The part of it that is replaced: the whole text, or one line of it. */
  node: Element
  x: number
  y: number
}

/** The texts of a drawing that hold a formula. A text of several lines, each placed by itself, is taken line by line. */
function placesOf(doc: Document, sizeOf: (element: Element) => number): Place[] {
  const places: Place[] = []
  for (const text of Array.from(doc.querySelectorAll('text'))) {
    if (!hasFormula(text.textContent ?? '')) continue
    const em = sizeOf(text)
    const x = (lengthOf(text.getAttribute('x'), em) ?? 0) + (lengthOf(text.getAttribute('dx'), em) ?? 0)
    let y = (lengthOf(text.getAttribute('y'), em) ?? 0) + (lengthOf(text.getAttribute('dy'), em) ?? 0)
    const lines = Array.from(text.children).filter((child) => child.localName === 'tspan' && ['x', 'y', 'dy'].some((name) => child.hasAttribute(name)))
    if (lines.length === 0) {
      places.push({ text, node: text, x, y })
      continue
    }
    for (const line of lines) {
      y = (lengthOf(line.getAttribute('y'), em) ?? y) + (lengthOf(line.getAttribute('dy'), sizeOf(line)) ?? 0)
      const lineX = lengthOf(line.getAttribute('x'), em)
      // A line that goes on where the one before ended has no place that could be told without drawing it.
      if (lineX !== null && hasFormula(line.textContent ?? '')) places.push({ text, node: line, x: lineX + (lengthOf(line.getAttribute('dx'), em) ?? 0), y })
    }
  }
  return places
}

/** The file of the KaTeX font an element is written in, if it is one. */
function fontOf(element: Element): string | null {
  const style = getComputedStyle(element)
  const family = /KaTeX_\w+/.exec(style.fontFamily)?.[0]
  if (!family) return null
  const bold = Number(style.fontWeight) >= 600
  const italic = style.fontStyle === 'italic'
  return `${family}-${bold ? 'Bold' : ''}${italic ? 'Italic' : ''}${bold || italic ? '' : 'Regular'}`
}

async function fontFaces(names: Set<string>): Promise<string> {
  const faces = await Promise.all(
    [...names].map(async (name) => {
      const file = fontFile(name)
      if (!file) return ''
      const [family, cut] = name.split('-')
      const data = await FONTS[file]()
      return `@font-face{font-family:${family};src:url(${data}) format("woff2");font-weight:${cut.includes('Bold') ? 'bold' : 'normal'};font-style:${cut.includes('Italic') ? 'italic' : 'normal'}}`
    }),
  )
  return faces.join('')
}

/** Writes the dollar signs marked as money as they are shown, in the texts without a formula. Says whether there were any. */
function moneyIn(doc: Document): boolean {
  let found = false
  for (const text of Array.from(doc.querySelectorAll('text'))) {
    if (hasFormula(text.textContent ?? '')) continue
    const walker = doc.createTreeWalker(text, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const shown = plain(node.nodeValue ?? '')
      if (shown === node.nodeValue) continue
      node.nodeValue = shown
      found = true
    }
  }
  return found
}

const done = new Map<string, string | null>()

/**
 * A drawing with the formulas in its texts set, and the dollar signs marked as money written as they are shown.
 * Null when it has neither, or when it cannot be read: it is then shown as it was written.
 */
export async function withFormulas(svg: string): Promise<string | null> {
  const known = done.get(svg)
  if (known !== undefined) return known
  const result = await set(svg).catch(() => null)
  if (done.size >= 50) done.delete(done.keys().next().value as string)
  done.set(svg, result)
  return result
}

async function set(svg: string): Promise<string | null> {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') return null
  const rules = rulesOf(doc)
  const sizeOf = (element: Element): number => lengthOf(styleOf(element, 'font-size', rules), 16) ?? 16
  const places = placesOf(doc, sizeOf)
  let changed = moneyIn(doc)
  if (places.length === 0) return changed ? new XMLSerializer().serializeToString(doc.documentElement) : null

  // The formulas are as large as their fonts make them, so those are waited for.
  await Promise.allSettled([...document.fonts].filter((font) => font.family.includes('KaTeX')).map((font) => font.load()))

  // Each text is set in the page first, out of sight, to learn how large it comes out.
  const bench = document.createElement('div')
  bench.style.cssText = 'position:absolute;left:-99999px;top:0;visibility:hidden;'
  document.body.append(bench)
  const fonts = new Set<string>()
  let set = false
  try {
    for (const place of places) {
      const box = document.createElement('div')
      const fill = styleOf(place.node, 'fill', rules)
      const anchor = styleOf(place.node, 'text-anchor', rules) ?? 'start'
      const baseline = styleOf(place.node, 'dominant-baseline', rules) ?? styleOf(place.node, 'alignment-baseline', rules) ?? 'auto'
      box.style.cssText = 'display:inline-block;white-space:nowrap;margin:0;padding:0;line-height:1.2;letter-spacing:normal;text-align:left;box-sizing:content-box;'
      box.style.fontSize = `${sizeOf(place.node)}px`
      box.style.fontFamily = styleOf(place.node, 'font-family', rules) ?? 'serif'
      box.style.fontWeight = styleOf(place.node, 'font-weight', rules) ?? 'normal'
      box.style.fontStyle = styleOf(place.node, 'font-style', rules) ?? 'normal'
      box.style.color = fill && !/^(url\(|none$)/i.test(fill) ? fill : '#000'
      let failed = false
      for (const part of textParts(place.node.textContent ?? '')) {
        if ('text' in part) {
          box.append(part.text)
          continue
        }
        try {
          const formula = document.createElement('span')
          formula.innerHTML = katex.renderToString(part.tex, { throwOnError: true, output: 'html' })
          box.append(formula)
        } catch {
          failed = true
        }
      }
      // A formula KaTeX cannot read stays as it was written, with its text.
      if (failed) continue
      // Something empty in a line stands on the line the writing stands on.
      const mark = document.createElement('span')
      mark.style.cssText = 'display:inline-block;width:0;height:0;'
      box.append(mark)
      bench.append(box)
      const size = box.getBoundingClientRect()
      const line = mark.getBoundingClientRect().bottom - size.top
      for (const element of Array.from(box.querySelectorAll('*'))) {
        const font = fontOf(element)
        if (font) fonts.add(font)
      }
      mark.remove()

      const object = doc.createElementNS(SVG, 'foreignObject')
      const left = anchor === 'middle' ? place.x - size.width / 2 : anchor === 'end' ? place.x - size.width : place.x
      const top = /middle|central/.test(baseline) ? place.y - size.height / 2 : /hanging|before-edge|top/.test(baseline) ? place.y : place.y - line
      object.setAttribute('x', String(left))
      object.setAttribute('y', String(top))
      object.setAttribute('width', String(Math.ceil(size.width) + 2))
      object.setAttribute('height', String(Math.ceil(size.height) + 2))
      object.setAttribute('overflow', 'visible')
      for (const name of ['transform', 'opacity']) {
        const value = place.text.getAttribute(name)
        if (value) object.setAttribute(name, value)
      }
      object.append(doc.importNode(box, true))
      if (place.node === place.text) place.text.replaceWith(object)
      else {
        // The line keeps its place among the others of its text, empty.
        place.node.textContent = '\u00a0'
        place.text.after(object)
      }
      set = true
      changed = true
    }
  } finally {
    bench.remove()
  }
  if (!changed) return null
  if (!set) return new XMLSerializer().serializeToString(doc.documentElement)

  const style = doc.createElementNS(SVG, 'style')
  style.textContent = (await fontFaces(fonts)) + STYLES
  doc.documentElement.prepend(style)
  return new XMLSerializer().serializeToString(doc.documentElement)
}
