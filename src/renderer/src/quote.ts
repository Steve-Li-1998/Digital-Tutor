/** Turns selected text into a Markdown quote that opens a question. */
export function formatQuote(selection: string): string {
  const lines = selection.trim().split('\n')
  return lines.map((line) => (line.trim() ? `> ${line}` : '>')).join('\n') + '\n\n'
}

/** A question as it is sent and stored: the quote (if any) as a Markdown quote, then the question. */
export function withQuote(quote: string, body: string): string {
  return quote.trim() ? (formatQuote(quote) + body).trim() : body
}

/**
 * A quote squeezed onto one line for the chip above the question box:
 * line breaks become spaces and display formulas become inline ones, so they
 * still render.
 */
export function inlineQuote(quote: string): string {
  return quote
    .replace(/\$\$\s*([\s\S]+?)\s*\$\$/g, (_match, tex: string) => '$' + tex.replace(/\s+/g, ' ') + '$')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Splits a question into the quote it opens with (if any) and the question itself. */
export function splitQuote(text: string): { quote: string; body: string } {
  const lines = text.split('\n')
  let end = 0
  while (end < lines.length && lines[end].startsWith('>')) end++
  return {
    quote: lines.slice(0, end).map((line) => line.replace(/^> ?/, '')).join('\n'),
    body: lines.slice(end).join('\n').replace(/^\n+/, ''),
  }
}

/**
 * The text of a selection with every formula written as its LaTeX source
 * (`$...$`, or `$$...$$` on its own lines for display formulas) instead of
 * the characters KaTeX draws it with. A formula that is only partly selected
 * is taken whole.
 */
export function selectionToText(selected: Range): string {
  const range = selected.cloneRange()
  const formulaAt = (node: Node): Element | null => {
    const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
    const katex = element?.closest('.katex') ?? null
    return katex ? (katex.closest('.katex-display') ?? katex) : null
  }
  const first = formulaAt(range.startContainer)
  if (first) range.setStartBefore(first)
  const last = formulaAt(range.endContainer)
  if (last) range.setEndAfter(last)

  const holder = document.createElement('div')
  holder.append(range.cloneContents())
  for (const katex of Array.from(holder.querySelectorAll('.katex'))) {
    const tex = katex.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? ''
    const display = katex.closest('.katex-display')
    const source = display ? '\n$$\n' + tex.trim() + '\n$$\n' : '$' + tex + '$'
    ;(display ?? katex).replaceWith(document.createTextNode(source))
  }
  // innerText needs the node to be laid out to keep line breaks between blocks.
  holder.style.cssText = 'position:fixed;left:-99999px;top:0;width:600px;white-space:pre-wrap;'
  document.body.append(holder)
  const text = holder.innerText
  holder.remove()
  return text.replace(/\n{3,}/g, '\n\n').trim()
}
