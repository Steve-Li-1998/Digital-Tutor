import { createContext } from 'react'
import { t } from './i18n'

// A link to a page of the open PDF is written `[第 3 页](#page=3)`: an ordinary
// Markdown link whose address is the same `#page=N` that PDF viewers understand.

/** Shows a page of the open PDF. Provided by the app; does nothing where there is no PDF. */
export const PageLinkContext = createContext<(page: number) => void>(() => {})

/** The page a link address points to, or null when it is not a page link. */
export function pageOfLink(href: string | undefined): number | null {
  const match = /^#page=(\d+)$/.exec(href ?? '')
  return match ? Number(match[1]) : null
}

/** A Markdown link to a page. */
export function pageLink(page: number): string {
  return `[${t('第 {page} 页', { page })}](#page=${page})`
}

/**
 * Puts a link into text at a selection. With something selected a web link
 * wraps it; a page link replaces nothing and is put after it. Returns the new
 * text and where the caret (or the part to type over) should be.
 */
export function insertLink(
  text: string,
  start: number,
  end: number,
  link: { page: number } | 'web',
): { text: string; select: [number, number] } {
  const selected = text.slice(start, end)
  if (link === 'web') {
    const label = selected || t('链接文字')
    const inserted = `[${label}](https://)`
    const before = text.slice(0, start)
    const urlAt = before.length + label.length + 3
    // Leave the address selected, ready to be typed or pasted over.
    return { text: before + inserted + text.slice(end), select: [urlAt, urlAt + 'https://'.length] }
  }
  const inserted = pageLink(link.page)
  const at = end
  return { text: text.slice(0, at) + inserted + text.slice(at), select: [at + inserted.length, at + inserted.length] }
}
