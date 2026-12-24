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

/** The tags of a part that folds away. */
const DETAILS_TAG = /<details(?:\s+open)?\s*>|<\/details\s*>|<\/?summary>/gi
/** Code inside a line, where a tag is only written about. */
const CODE_SPAN = /(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g

/**
 * Puts `<details>`, `<summary>` and their closing tags on lines of their own, with empty lines around them,
 * however the model wrote them: only then is what stands between them read as Markdown. A tag outside such a
 * part is left where it is.
 */
export function spacedDetails(text: string): string {
  if (!/<details/i.test(text)) return text
  const spaced = (prose: string): string => {
    const out: string[] = []
    // How many parts are open, and whether an empty line is owed before the next line with something on it.
    let depth = 0
    let owed = false
    const plain = (line: string): void => {
      if (owed && line.trim()) out.push('')
      owed = false
      out.push(line)
    }
    for (const line of prose.split('\n')) {
      if (depth === 0 && !/^[ \t]*<details(?:\s+open)?\s*>/i.test(line)) {
        plain(line)
        continue
      }
      const indent = /^[ \t]*/.exec(line)![0]
      const masked = line.replace(CODE_SPAN, (code) => ' '.repeat(code.length))
      let from = 0
      const words = (to: number): void => {
        const piece = line.slice(from, to).trim()
        if (piece) plain(indent + piece)
        else if (from === 0 && to === line.length) plain(line)
      }
      for (const tag of masked.matchAll(DETAILS_TAG)) {
        const name = tag[0].toLowerCase()
        if (depth === 0 && !name.startsWith('<details')) continue
        words(tag.index)
        from = tag.index + tag[0].length
        if (out.length && out[out.length - 1].trim()) out.push('')
        out.push(indent + tag[0])
        owed = true
        if (name.startsWith('<details')) depth++
        else if (name.startsWith('</details')) depth--
      }
      if (from > 0) {
        const rest = line.slice(from).trim()
        if (rest) plain(indent + rest)
      } else words(line.length)
    }
    return out.join('\n')
  }
  return splitFences(text)
    .map((part) => (part.code ? part.text : spaced(part.text)))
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

/**
 * The text without a link still being written at its end. One in brackets is held back until the bracket is
 * closed, since it is shown without them (see shared/citations).
 */
export function withoutUnfinishedLink(text: string): string {
  return text.replace(/(?:\s*[（(]\[[^\[\]\n]*\]\([^)\s]*\)?|\s*[（(]\[[^\[\]\n]{0,40}\]?|\[[^\[\]\n]*\]\([^)\s]*)$/, '')
}
