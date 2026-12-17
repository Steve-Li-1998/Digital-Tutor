/** Cuts Markdown into its fenced code blocks and what stands between them. A block still being written goes to the end. */
function splitFences(text: string): Array<{ code: boolean; text: string }> {
  const parts: Array<{ code: boolean; text: string }> = []
  const add = (code: boolean, line: string): void => {
    const last = parts.at(-1)
    if (last && last.code === code) last.text += line
    else parts.push({ code, text: line })
  }
  let fence = ''
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    if (fence) {
      add(true, line)
      const mark = /^[ \t>]*(`{3,}|~{3,})\s*$/.exec(line)?.[1]
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = ''
      continue
    }
    // A block can stand in a quote or a list item.
    fence = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(`{3,}(?=[^`]*$)|~{3,})/.exec(line)?.[1] ?? ''
    add(fence !== '', line)
  }
  return parts
}

/** A formula in one of the forms models write, or code inside a line: whichever begins first. */
const MATH_OR_CODE = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!`)(`+)(?!`)[^\n]*?[^`\n]\4(?!`)/g

/**
 * Brings the math a model writes into the form the Markdown math parser reads:
 * - `\[...\]` and `\(...\)` become `$$...$$` and `$...$`;
 * - every `$$...$$` is put on its own lines, because the parser treats
 *   `$$x$$` written inside a line as inline math, not a display formula.
 * Code is left as it was written.
 */
export function normalizeMath(text: string): string {
  const inProse = (whole: string, dollars?: string, brackets?: string, inline?: string): string => {
    if (inline !== undefined) return `$${inline}$`
    const body = dollars ?? brackets
    return body === undefined ? whole : `\n\n$$\n${body.trim()}\n$$\n\n`
  }
  return splitFences(text)
    .map((part) => (part.code ? part.text : part.text.replace(MATH_OR_CODE, inProse)))
    .join('')
}

/**
 * A Mermaid diagram with its formulas in the one form Mermaid draws, `$$...$$`. Models also write `$...$`. That
 * is taken for a formula only when it looks like one: two prices in a label are none. Mermaid also turns the `\\`
 * that ends a row of a matrix into a single backslash, so rows are ended with `\cr`, which means the same.
 */
export function mermaidMath(code: string): string {
  return code
    .replace(/(?<![\\$])\$(?!\$)([^$\n]*[\\^_][^$\n]*)\$(?!\$)/g, (_whole, body: string) => `$$${body.trim()}$$`)
    .replace(/\$\$.+?\$\$/g, (formula) => formula.replace(/\\\\/g, '\\cr '))
}

/**
 * While text is still streaming, a display formula may be half-written
 * (`$$\frac{1}{`). Returns the part that is safe to render as Markdown and
 * the unfinished tail, which is shown as plain text until it closes.
 */
export function splitUnfinishedMath(text: string): { ready: string; pending: string } {
  const last = splitFences(text).at(-1)
  if (!last || last.code) return { ready: text, pending: '' }
  // What is complete is blanked out, so that a `$$` still found opens something.
  const at = last.text.replace(MATH_OR_CODE, (whole) => ' '.repeat(whole.length)).indexOf('$$')
  if (at < 0) return { ready: text, pending: '' }
  const cut = text.length - last.text.length + at
  return { ready: text.slice(0, cut), pending: text.slice(cut) }
}

/** A piece of text that is either plain or meant to be bold. */
export interface StrongPart {
  strong: boolean
  text: string
}

/**
 * Finds `**bold**` that the Markdown parser left as plain text.
 *
 * The Markdown rules decide whether `**` opens or closes emphasis by looking
 * for spaces and punctuation around it, which suits English. In Chinese text
 * there are no spaces, so `**神经元（Neuron）**只做` is not recognised: the
 * closing `**` sits between a bracket and a character. This picks those up.
 */
export function splitLooseStrong(text: string): StrongPart[] {
  const parts: StrongPart[] = []
  const pattern = /\*\*(?=\S)([^*\n]*?\S)\*\*/g
  let last = 0
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (match.index > last) parts.push({ strong: false, text: text.slice(last, match.index) })
    parts.push({ strong: true, text: match[1] })
    last = match.index + match[0].length
  }
  if (last < text.length) parts.push({ strong: false, text: text.slice(last) })
  return parts
}

/**
 * The text without a link still being written at its end. One in brackets is held back until the bracket is
 * closed, since it is shown without them (see shared/citations).
 */
export function withoutUnfinishedLink(text: string): string {
  return text.replace(/(?:\s*[（(]\[[^\[\]\n]*\]\([^)\s]*\)?|\s*[（(]\[[^\[\]\n]{0,40}\]?|\[[^\[\]\n]*\]\([^)\s]*)$/, '')
}
