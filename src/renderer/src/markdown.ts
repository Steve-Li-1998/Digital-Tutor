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
 * A short name for the site a link goes to, for a citation label: the main part
 * of the host name, without `www.` and the ending. `https://www.bilibili.com/x`
 * is `bilibili`, `https://zh.wikipedia.org/` is `wikipedia`.
 */
export function siteName(url: string): string {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return url
  }
  const labels = host.replace(/^www\./, '').split('.')
  if (labels.length < 2 || labels.every((label) => /^\d+$/.test(label))) return host
  // Endings such as .com.cn or .co.uk take up two labels.
  const double = labels.length >= 3 && labels[labels.length - 1].length === 2 && /^(com|co|net|org|edu|gov|ac)$/.test(labels[labels.length - 2])
  return labels[labels.length - (double ? 3 : 2)]
}

/** One piece of text that may contain citations: plain text, or the number of a known source. */
export type CitationPart = { text: string } | { cite: number }

/**
 * Cuts text at the `[3]`-style numbers that name one of `known`. A number
 * that is not a known source, or that is glued to a word like `a[3]`, stays text.
 */
export function splitCitations(text: string, known: ReadonlySet<number>): CitationPart[] {
  const parts: CitationPart[] = []
  let last = 0
  for (const match of text.matchAll(/\[(\d+)\]/g)) {
    const id = Number(match[1])
    const before = text[match.index - 1] ?? ''
    if (!known.has(id) || /[A-Za-z0-9_]/.test(before)) continue
    if (match.index > last) parts.push({ text: text.slice(last, match.index) })
    parts.push({ cite: id })
    last = match.index + match[0].length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return parts
}
