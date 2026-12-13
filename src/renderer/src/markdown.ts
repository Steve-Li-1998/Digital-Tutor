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
