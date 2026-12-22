import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import type { SearchProvider } from '../shared/types'
import type { SearchHit } from './sources'

// The two web tools the model can call: a search through a search API the
// reader has a key for, and reading one page. Both hand back plain text.

type Fetch = typeof fetch

/** How much of a page is handed to the model, in characters. */
export const MAX_PAGE_CHARS = 20000
/** How much of a response is downloaded at most, in bytes. */
const MAX_BYTES = 2 * 1024 * 1024
const MAX_REDIRECTS = 5
const TIMEOUT_MS = 20000

/** Runs a web search and returns the hits. Throws with a message meant for the model. */
export async function searchWeb(
  provider: SearchProvider,
  key: string,
  query: string,
  /** How many results to ask for. */
  count: number,
  signal: AbortSignal,
  fetcher: Fetch = fetch,
): Promise<SearchHit[]> {
  const text = query.trim()
  if (!text) throw new Error('The search terms are empty.')
  const hits = provider === 'tavily' ? await tavily(key, text, count, signal, fetcher) : await brave(key, text, count, signal, fetcher)
  return hits.filter((hit) => hit.url).slice(0, count)
}

async function tavily(key: string, query: string, count: number, signal: AbortSignal, fetcher: Fetch): Promise<SearchHit[]> {
  const response = await connect(() =>
    fetcher('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ query, max_results: count }),
      signal: withTimeout(signal),
    }),
  )
  if (!response.ok) throw new Error(`The search service answered with an error (HTTP ${response.status}).`)
  const data = (await response.json()) as { results?: Array<{ title?: unknown; url?: unknown; content?: unknown }> }
  return (data.results ?? []).map((r) => ({ title: clean(r.title), url: clean(r.url), snippet: clean(r.content) }))
}

async function brave(key: string, query: string, count: number, signal: AbortSignal, fetcher: Fetch): Promise<SearchHit[]> {
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${count}`
  const response = await connect(() =>
    fetcher(url, { headers: { accept: 'application/json', 'x-subscription-token': key }, signal: withTimeout(signal) }),
  )
  if (!response.ok) throw new Error(`The search service answered with an error (HTTP ${response.status}).`)
  const data = (await response.json()) as {
    web?: { results?: Array<{ title?: unknown; url?: unknown; description?: unknown }> }
  }
  return (data.web?.results ?? []).map((r) => ({
    title: clean(r.title),
    url: clean(r.url),
    // Brave marks the matched words with tags.
    snippet: htmlToText(clean(r.description)),
  }))
}

const clean = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** Sends a request, turning a network failure into a message that says what went wrong. */
async function connect(send: () => Promise<Response>): Promise<Response> {
  try {
    return await send()
  } catch (error) {
    const e = error as { name?: string; message?: string; cause?: { code?: string; message?: string } }
    if (e.name === 'TimeoutError') throw new Error('The connection timed out.')
    // Stopped on purpose: not a failure to describe.
    if (e.name === 'AbortError') throw error
    throw new Error(`The connection failed (${e.cause?.code ?? e.cause?.message ?? e.message ?? 'unknown reason'}).`)
  }
}

function withTimeout(signal: AbortSignal): AbortSignal {
  return AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
}

/**
 * Reads one web page and returns its text, with the address it was finally read from. The address comes from the model,
 * which may have taken it from a page it read, so only public http(s)
 * addresses are fetched: nothing on this computer or its local network.
 * Redirects are followed by hand and checked the same way.
 */
export async function fetchPage(
  address: string,
  signal: AbortSignal,
  fetcher: Fetch = fetch,
  resolve: (host: string) => Promise<string[]> = resolveHost,
): Promise<{ url: string; text: string }> {
  let url = parsePublicUrl(address)
  for (let hop = 0; ; hop++) {
    await assertPublicHost(url.hostname, resolve)
    const response = await connect(() =>
      fetcher(url, {
        redirect: 'manual',
        headers: { accept: 'text/html,text/plain;q=0.9,*/*;q=0.5', 'user-agent': 'Mozilla/5.0 (compatible; page-reader)' },
        signal: withTimeout(signal),
      }),
    )
    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get('location')
      if (!next || hop >= MAX_REDIRECTS) throw new Error('This address redirects too often, or to nowhere valid.')
      url = parsePublicUrl(new URL(next, url).toString())
      continue
    }
    if (!response.ok) throw new Error(`This address answered with an error (HTTP ${response.status}).`)
    const type = (response.headers.get('content-type') ?? '').toLowerCase()
    const isHtml = type.includes('html')
    if (!isHtml && !/^text\/|json|xml/.test(type)) throw new Error(`This address is neither a web page nor text (${type || 'unknown type'}) and cannot be read.`)
    const body = await readLimited(response)
    const text = isHtml ? htmlToText(body) : body.trim()
    if (!text) throw new Error('This page has no text that can be read (it may need scripts to show any).')
    const cut = text.length > MAX_PAGE_CHARS ? `${text.slice(0, MAX_PAGE_CHARS)}\n\n(The page is long; the rest is left out.)` : text
    return { url: url.toString(), text: cut }
  }
}

function parsePublicUrl(address: string): URL {
  let url: URL
  try {
    url = new URL(address.trim())
  } catch {
    throw new Error('This is not a valid address.')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http and https addresses can be read.')
  if (url.username || url.password) throw new Error('An address with a user name or a password cannot be read.')
  return url
}

async function resolveHost(host: string): Promise<string[]> {
  return (await lookup(host, { all: true })).map((entry) => entry.address)
}

async function assertPublicHost(hostname: string, resolve: (host: string) => Promise<string[]>): Promise<void> {
  const host = hostname.replace(/^\[|\]$/g, '')
  let addresses: string[]
  try {
    addresses = isIP(host) ? [host] : await resolve(host)
  } catch {
    throw new Error('The server of this address cannot be found.')
  }
  if (addresses.length === 0 || addresses.some((address) => !isPublicAddress(address))) {
    throw new Error('Addresses of this computer or of an internal network cannot be read.')
  }
}

/** Whether an IP address is one on the public internet: not this computer, a private network or another special range. */
export function isPublicAddress(address: string): boolean {
  const kind = isIP(address)
  if (kind === 4) return isPublicV4(address.split('.').map(Number))
  if (kind !== 6) return false
  const text = address.toLowerCase()
  // IPv4 written as IPv6, in dotted or hex form.
  const dotted = /^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (dotted) return isPublicV4(dotted[1].split('.').map(Number))
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(text)
  if (hex) {
    const high = parseInt(hex[1], 16)
    const low = parseInt(hex[2], 16)
    return isPublicV4([high >> 8, high & 255, low >> 8, low & 255])
  }
  if (text === '::' || text === '::1') return false
  const first = parseInt(text.split(':')[0] || '0', 16)
  // fc00::/7 unique local, fe80::/10 link-local, ff00::/8 multicast.
  if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00) return false
  return true
}

function isPublicV4([a, b]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  return true
}

/** Reads a response body as text, stopping at the size limit. */
async function readLimited(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.byteLength
  }
  if (size >= MAX_BYTES) void reader.cancel().catch(() => {})
  const bytes = Buffer.concat(chunks).subarray(0, MAX_BYTES)
  const charset = /charset=["']?([\w-]+)/i.exec(response.headers.get('content-type') ?? '')?.[1]
  const head = bytes.subarray(0, 2048).toString('latin1')
  const declared = charset ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8'
  try {
    return new TextDecoder(declared).decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** The readable text of an HTML document: no markup, scripts or styles, one block per line. */
export function htmlToText(html: string): string {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? ''
  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|head|title|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/(p|div|section|article|header|footer|li|ul|ol|tr|table|h[1-6]|blockquote|pre|dd|dt)\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<\/(td|th)\s*>/gi, ' | ')
    .replace(/<[^>]+>/g, '')
  const lines = decodeEntities(body)
    .split('\n')
    .map((line) => line.replace(/[ \t\r\f\v ]+/g, ' ').trim())
    .filter((line, i, all) => line !== '' || (i > 0 && all[i - 1].trim() !== ''))
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  const heading = decodeEntities(title).replace(/\s+/g, ' ').trim()
  return heading && !text.startsWith(heading) ? `${heading}\n\n${text}`.trim() : text
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole
    const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
    return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole
  })
}
