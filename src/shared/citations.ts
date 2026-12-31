// A reply cites what was found on the web as a link alone in brackets, `([site](address))`, whoever searched:
// OpenAI writes it so by itself, the app does for Anthropic, and other models are asked to. It is ordinary
// Markdown, so it keeps its meaning wherever the text goes.

/** What two addresses of the same page have in common: no fragment, no trailing slash, not who sent the visitor. */
export function urlKey(url: string): string {
  try {
    const parsed = new URL(url)
    parsed.hash = ''
    // Searches add these to the addresses they give out; the model often leaves them off (Kimi: originReferrer).
    for (const name of [...parsed.searchParams.keys()]) if (/^(utm_\w+|originReferrer)$/i.test(name)) parsed.searchParams.delete(name)
    return parsed.href.replace(/\/$/, '')
  } catch {
    return url
  }
}

/** The widest text a pill can have, in Latin letters. A source with a longer one goes by the name of its site. */
const MAX_PILL = 24

/** About how wide a text is, in Latin letters: a Chinese character takes the room of two. */
const widthOf = (text: string): number => [...text].reduce((sum, c) => sum + (c.charCodeAt(0) > 0x2e7f ? 2 : 1), 0)

/** What the pill of a source says: what the link to it was called, or the name of its site where that says no more or is too long. */
export function pillLabel(written: string, url: string): string {
  const name = linkName(written, url)
  return widthOf(name) > MAX_PILL ? siteName(url) : name
}

/** What a link is called: what it was written as, or the name of its site where that is nothing or an address. */
export function linkName(written: string, url: string): string {
  const name = written.trim()
  // An address says no more than the name of its site does.
  const isAddress = /^(https?:\/\/|www\.)/.test(name) || /^[\w-]+(\.[\w-]+)+$/.test(name)
  return !name || isAddress ? siteName(url) : name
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
