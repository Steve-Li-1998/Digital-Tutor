/**
 * Brings the math a model writes into the form the Markdown math parser reads:
 * - `\[...\]` and `\(...\)` become `$$...$$` and `$...$`;
 * - every `$$...$$` is put on its own lines, because the parser treats
 *   `$$x$$` written inside a line as inline math, not a display formula.
 */
export function normalizeMath(text: string): string {
  return text
    .replace(/\\\[([\s\S]+?)\\\]/g, (_m, body: string) => `$$${body}$$`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_m, body: string) => `$${body}$`)
    .replace(/\$\$([\s\S]+?)\$\$/g, (_m, body: string) => `\n\n$$\n${body.trim()}\n$$\n\n`)
}

/**
 * While text is still streaming, a display formula may be half-written
 * (`$$\frac{1}{`). Returns the part that is safe to render as Markdown and
 * the unfinished tail, which is shown as plain text until it closes.
 */
export function splitUnfinishedMath(text: string): { ready: string; pending: string } {
  const marks = text.split('$$').length - 1
  if (marks % 2 === 0) return { ready: text, pending: '' }
  const cut = text.lastIndexOf('$$')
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
