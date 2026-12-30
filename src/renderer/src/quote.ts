/** Turns selected text into a Markdown quote that opens a question. */
export function formatQuote(selection: string): string {
  const lines = selection.trim().split('\n')
  return lines.map((line) => (line.trim() ? `> ${line}` : '>')).join('\n') + '\n\n'
}

/** A question as it is sent and stored: the quote (if any) as a Markdown quote, then the question. */
export function withQuote(quote: string, body: string): string {
  return quote.trim() ? (formatQuote(quote) + body).trim() : body
}

/** A passage picked out to ask about, and what the reader said about it (possibly nothing). */
export interface QuoteItem {
  quote: string
  note: string
  /** The page it was picked on: from the page itself, or (`from`) from what the column says of that page. */
  page?: number
  from?: 'explanation'
}

/** Opens the line that holds the reader's remark on the quote above it. */
const NOTE = '↳ '

/** The last line of a quote that says where it is from: `— p. 4`, or `— explanation of p. 4`. */
const SOURCE = /^— (explanation of )?p\. (\d+)$/
const sourceLine = (item: QuoteItem): string => (item.page ? `\n> — ${item.from === 'explanation' ? 'explanation of ' : ''}p. ${item.page}` : '')

/**
 * A question as it is sent and stored: each quoted passage as a Markdown quote, followed by the remark on it
 * when there is one, then the question itself. A quote that has a page ends with a line saying which. A
 * question with one quote, no remark and no page is exactly what `withQuote` writes, so questions stored
 * before several quotes were possible read the same.
 */
export function composeQuestion(items: QuoteItem[], body: string): string {
  const blocks = items
    .filter((item) => item.quote.trim())
    .map((item) => formatQuote(item.quote).trimEnd() + sourceLine(item) + (item.note.trim() ? `\n\n${NOTE}${item.note.replace(/\s+/g, ' ').trim()}` : ''))
  return [...blocks, body.trim()].filter(Boolean).join('\n\n')
}

/** The quoted passages a question opens with, each with its remark, and the question that follows them. */
export function parseQuestion(text: string): { items: QuoteItem[]; body: string } {
  const lines = text.split('\n')
  const items: QuoteItem[] = []
  let at = 0
  for (;;) {
    let start = at
    while (start < lines.length && !lines[start].trim()) start++
    if (start >= lines.length || !lines[start].startsWith('>')) break
    let end = start
    while (end < lines.length && lines[end].startsWith('>')) end++
    const quoted = lines.slice(start, end).map((line) => line.replace(/^> ?/, ''))
    const source = quoted.length > 1 ? SOURCE.exec(quoted.at(-1)!) : null
    if (source) quoted.pop()
    const quote = quoted.join('\n')
    let next = end
    while (next < lines.length && !lines[next].trim()) next++
    const noted = next < lines.length && lines[next].startsWith(NOTE)
    items.push({ quote, note: noted ? lines[next].slice(NOTE.length).trim() : '', ...(source ? { page: Number(source[2]), ...(source[1] ? { from: 'explanation' as const } : {}) } : {}) })
    at = noted ? next + 1 : end
  }
  return { items, body: lines.slice(at).join('\n').replace(/^\n+/, '') }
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
    // A formula in a diagram's label is set as a display formula, and stands in its sentence all the same.
    const display = katex.hasAttribute('data-inline') ? null : katex.closest('.katex-display')
    const source = display ? '\n$$\n' + tex.trim() + '\n$$\n' : '$' + tex + '$'
    ;(katex.closest('.katex-display') ?? katex).replaceWith(document.createTextNode(source))
  }
  // innerText needs the node to be laid out to keep line breaks between blocks.
  holder.style.cssText = 'position:fixed;left:-99999px;top:0;width:600px;white-space:pre-wrap;'
  document.body.append(holder)
  const text = holder.innerText
  holder.remove()
  return text.replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * For a copy event: Ctrl+C on a selection with formulas copies their LaTeX source, like the toolbar does.
 * A selection without any is left to the browser.
 */
export function copyFormulasAsSource(event: { clipboardData: DataTransfer; preventDefault(): void }): void {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return
  const range = selection.getRangeAt(0)
  if (!range.cloneContents().querySelector('.katex') && !range.commonAncestorContainer.parentElement?.closest('.katex')) return
  event.preventDefault()
  event.clipboardData.setData('text/plain', selectionToText(range))
}
