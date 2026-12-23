// Formulas in the text of an SVG drawing, written as in the text around it: $...$, $$...$$ or \(...\).

/** A stretch of a text: as it is written, or the LaTeX of a formula. */
export type TextPart = { text: string } | { tex: string }

// A lone dollar sign is money: a formula does not begin or end with a space, and no digit follows it. Nor does it
// begin at a dollar sign with a backslash before it, which is how one that is money is written to be sure.
const FORMULA = /(?<!\\)\$\$([^$]+?)\$\$|(?<!\\)\$(?!\s)((?:\\.|[^$\\])+?)(?<!\s)\$(?!\d)|\\\((.+?)\\\)/g

/** Whether a text holds a formula. */
export const hasFormula = (text: string): boolean => text.search(FORMULA) >= 0

/** Whether a text holds something that is not shown as it is written: a formula, or a dollar sign marked as money. */
export const hasMarks = (text: string): boolean => hasFormula(text) || text.includes('\\$')

/** Writing as it is shown: a dollar sign marked as money is one. */
export const plain = (text: string): string => text.replace(/\\\$/g, '$')

/** A text as its stretches of writing and its formulas, in order. */
export function textParts(text: string): TextPart[] {
  const parts: TextPart[] = []
  let at = 0
  for (const match of text.matchAll(FORMULA)) {
    if (match.index > at) parts.push({ text: plain(text.slice(at, match.index)) })
    parts.push({ tex: (match[1] ?? match[2] ?? match[3]).trim() })
    at = match.index + match[0].length
  }
  if (at < text.length) parts.push({ text: plain(text.slice(at)) })
  return parts
}
