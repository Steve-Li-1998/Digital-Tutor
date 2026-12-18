import { inflateRawSync } from 'node:zlib'
import { readMinerU, type PageLayout } from '../shared/layout'
import type { LayoutProgress } from '../shared/types'

// MinerU's hosted service: it takes a PDF and gives back where its text sits. The PDF is uploaded to
// MinerU's servers, which is why this only ever runs when the reader asks for it.

export const MINERU_URL = 'https://mineru.net'

/** The texts for what can go wrong, in the reader's language. */
export interface MinerUTexts {
  refused: (detail: string) => string
  badToken: string
  failed: (detail: string) => string
  tooLong: string
  unreadable: string
}

export interface AnalyseArgs {
  token: string
  pdf: Uint8Array
  signal: AbortSignal
  onProgress: (progress: LayoutProgress) => void
  texts: MinerUTexts
  /** Where the service is: another address only in tests. */
  base?: string
  fetch?: typeof fetch
  /** Waits between two looks at the task. */
  pause?: (ms: number) => Promise<void>
  /** How long the analysis may take in all, in milliseconds. */
  limit?: number
}

const POLL_MS = 3000
const LIMIT_MS = 20 * 60 * 1000

/**
 * Has MinerU analyse a PDF and answers with its layout, page by page: asks for a place to upload to, uploads,
 * waits for the task the service starts by itself, and fetches the archive it produces. Answers with that
 * archive as it came, and the layout read out of it.
 */
export async function analyse(args: AnalyseArgs): Promise<{ archive: Uint8Array; layout: PageLayout[] }> {
  const { token, signal, texts, onProgress } = args
  const base = (args.base ?? MINERU_URL).replace(/\/+$/, '')
  const request = args.fetch ?? fetch
  const pause = args.pause ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

  /** One call of the service's API: its answers carry a code of their own beside the HTTP status. */
  const call = async (path: string, init: RequestInit): Promise<Record<string, unknown>> => {
    const response = await request(base + path, { ...init, headers, signal })
    if (response.status === 401 || response.status === 403) throw new Error(texts.badToken)
    const body = (await response.json().catch(() => null)) as { code?: unknown; msg?: unknown; data?: unknown } | null
    if (!response.ok || !body || body.code !== 0 || typeof body.data !== 'object' || body.data === null) {
      const detail = typeof body?.msg === 'string' && body.msg ? body.msg : `HTTP ${response.status}`
      // The service answers a wrong or expired token with a code of its own, not with a status.
      throw new Error(/token/i.test(detail) ? `${texts.badToken} (${detail})` : texts.refused(detail))
    }
    return body.data as Record<string, unknown>
  }

  onProgress({ stage: 'uploading' })
  // The file's own name stays here: the service needs none to do its work.
  const asked = await call('/api/v4/file-urls/batch', {
    method: 'POST',
    body: JSON.stringify({ files: [{ name: 'document.pdf' }], model_version: 'vlm', enable_formula: true, enable_table: true }),
  })
  const target = Array.isArray(asked.file_urls) ? asked.file_urls[0] : undefined
  if (typeof asked.batch_id !== 'string' || typeof target !== 'string') throw new Error(texts.refused('no upload address'))
  const uploaded = await request(target, { method: 'PUT', body: args.pdf as BodyInit, signal })
  if (!uploaded.ok) throw new Error(texts.refused(`upload: HTTP ${uploaded.status}`))

  onProgress({ stage: 'waiting' })
  const started = Date.now()
  let archive: string | null = null
  while (!archive) {
    if (Date.now() - started > (args.limit ?? LIMIT_MS)) throw new Error(texts.tooLong)
    await pause(POLL_MS)
    signal.throwIfAborted()
    const batch = await call(`/api/v4/extract-results/batch/${encodeURIComponent(asked.batch_id)}`, { method: 'GET' })
    const result = (Array.isArray(batch.extract_result) ? batch.extract_result[0] : null) as Record<string, unknown> | null
    if (!result) continue
    if (result.state === 'failed') throw new Error(texts.failed(typeof result.err_msg === 'string' && result.err_msg ? result.err_msg : '?'))
    if (result.state === 'done' && typeof result.full_zip_url === 'string') archive = result.full_zip_url
    else if (result.state === 'running' || result.state === 'converting') {
      const progress = (result.extract_progress ?? {}) as { extracted_pages?: unknown; total_pages?: unknown }
      const total = Number(progress.total_pages)
      if (total > 0) onProgress({ stage: 'parsing', done: Math.min(total, Number(progress.extracted_pages) || 0), total })
    }
  }

  onProgress({ stage: 'downloading' })
  const download = await request(archive, { signal })
  if (!download.ok) throw new Error(texts.refused(`download: HTTP ${download.status}`))
  const data = new Uint8Array(await download.arrayBuffer())
  const layout = layoutIn(data)
  if (!layout) throw new Error(texts.unreadable)
  return { archive: data, layout }
}

/** The most one file of the archive may hold unpacked: a layout is a few megabytes at the very most. */
const MAX_JSON_BYTES = 200 * 1024 * 1024

/**
 * The layout in the archive the service produces. It is the file `layout.json`; should that be named
 * otherwise one day, any other JSON in it that has the form will do.
 */
export function layoutIn(zip: Uint8Array): PageLayout[] | null {
  const entries = zipEntries(zip).filter((entry) => /\.json$/i.test(entry.name) && entry.size <= MAX_JSON_BYTES)
  const rank = (name: string): number => (/(^|\/)layout\.json$/i.test(name) ? 0 : /middle/i.test(name) ? 1 : /content_list|model/i.test(name) ? 3 : 2)
  for (const entry of entries.sort((a, b) => rank(a.name) - rank(b.name))) {
    try {
      const layout = readMinerU(JSON.parse(new TextDecoder().decode(entry.read())))
      if (layout) return layout
    } catch {
      // Not this one.
    }
  }
  return null
}

interface ZipEntry {
  name: string
  /** Its size unpacked, in bytes. */
  size: number
  read(): Uint8Array
}

/** The files of a ZIP archive, from its directory at the end. Enough for what the service sends: no ZIP64, no encryption. */
export function zipEntries(zip: Uint8Array): ZipEntry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  // The directory's end is the last thing in the file, but for a comment of up to 64 KB.
  let end = -1
  for (let at = zip.byteLength - 22; at >= Math.max(0, zip.byteLength - 22 - 0xffff); at--) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at
      break
    }
  }
  if (end < 0) return []
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  const entries: ZipEntry[] = []
  for (let i = 0; i < count && at + 46 <= zip.byteLength && view.getUint32(at, true) === 0x02014b50; i++) {
    const method = view.getUint16(at + 10, true)
    const packed = view.getUint32(at + 20, true)
    const size = view.getUint32(at + 24, true)
    const nameLength = view.getUint16(at + 28, true)
    const local = view.getUint32(at + 42, true)
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength))
    entries.push({
      name,
      size,
      read() {
        const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
        const data = zip.subarray(start, start + packed)
        if (method === 0) return data
        if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_JSON_BYTES })
        throw new Error(`unsupported compression ${method}`)
      },
    })
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  return entries
}
