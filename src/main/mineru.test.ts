import { deflateRawSync } from 'node:zlib'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { analysisPathFor, layoutFor, saveAnalysis } from './translation'
import type { LayoutProgress } from '../shared/types'
import { analyse, layoutIn, zipEntries, type MinerUTexts } from './mineru'

/** A ZIP archive of the given files, packed (deflate) or stored as they are. */
function zipOf(files: Record<string, string>, packed = true): Uint8Array {
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text)
    const data = packed ? deflateRawSync(raw) : raw
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(packed ? 8 : 0, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(Buffer.byteLength(name), 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(packed ? 8 : 0, 10)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(Buffer.byteLength(name), 28)
    central.writeUInt32LE(offset, 42)
    parts.push(local, Buffer.from(name), data)
    directory.push(central, Buffer.from(name))
    offset += 30 + Buffer.byteLength(name) + data.length
  }
  const dir = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...parts, dir, end]))
}

const middle = JSON.stringify({
  pdf_info: [{ page_size: [100, 100], para_blocks: [{ type: 'text', bbox: [10, 10, 50, 20], lines: [{ bbox: [10, 10, 50, 20], spans: [{ type: 'text', content: 'Jacobian', bbox: [10, 10, 50, 20] }] }] }] }],
})

const texts: MinerUTexts = { refused: (d) => `refused: ${d}`, badToken: 'bad token', failed: (d) => `failed: ${d}`, tooLong: 'too long', unreadable: 'unreadable' }
const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })

/** The service, as far as the app talks to it: answers the poll with `states` one after the other. */
function service(states: unknown[], archive: Uint8Array = zipOf({ 'full.md': '# x', 'layout.json': middle })) {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = []
  const fake = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: init.body })
    if (url.endsWith('/api/v4/file-urls/batch')) return json({ code: 0, msg: 'ok', data: { batch_id: 'b1', file_urls: ['https://upload.test/put'] } })
    if (url === 'https://upload.test/put') return new Response(null, { status: 200 })
    if (url.endsWith('/api/v4/extract-results/batch/b1')) return json({ code: 0, data: { extract_result: [states.shift() ?? { state: 'pending' }] } })
    if (url === 'https://cdn.test/result.zip') return new Response(archive as BodyInit, { status: 200 })
    return new Response('not found', { status: 404 })
  }) as typeof fetch
  return { fake, calls }
}
const run = (fake: typeof fetch, more: Partial<Parameters<typeof analyse>[0]> = {}, seen: LayoutProgress[] = []) =>
  analyse({ token: 'tok', pdf: new Uint8Array([1, 2, 3]), signal: new AbortController().signal, onProgress: (p) => seen.push(p), texts, base: 'https://mineru.test', fetch: fake, pause: async () => {}, ...more })

describe('zipEntries', () => {
  it('reads packed and stored files', () => {
    for (const packed of [true, false]) {
      const entries = zipEntries(zipOf({ 'a.txt': 'hello', 'dir/b.json': '{"x":1}' }, packed))
      expect(entries.map((e) => [e.name, e.size, Buffer.from(e.read()).toString()])).toEqual([['a.txt', 5, 'hello'], ['dir/b.json', 7, '{"x":1}']])
    }
  })
  it('finds nothing in what is no archive', () => {
    expect(zipEntries(new Uint8Array(Buffer.from('not a zip at all, just some text')))).toEqual([])
  })
})

describe('layoutIn', () => {
  it('takes layout.json, and failing that another JSON of the form', () => {
    expect(layoutIn(zipOf({ 'x_content_list.json': '[]', 'layout.json': middle }))?.[0].blocks[0].text).toBe('Jacobian')
    expect(layoutIn(zipOf({ 'x_content_list.json': '[]', 'abc_middle.json': middle }))?.[0].blocks[0].text).toBe('Jacobian')
    expect(layoutIn(zipOf({ 'full.md': '# x', 'x_content_list.json': '[]' }))).toBeNull()
  })
})

describe('analyse', () => {
  it('uploads the PDF, waits for the task and reads the layout from its archive', async () => {
    const seen: LayoutProgress[] = []
    const archive = zipOf({ 'full.md': '# x', 'layout.json': middle })
    const { fake, calls } = service([{ state: 'waiting-file' }, { state: 'running', extract_progress: { extracted_pages: 3, total_pages: 9 } }, { state: 'done', full_zip_url: 'https://cdn.test/result.zip' }], archive)
    const result = await run(fake, {}, seen)
    expect(result.layout[0].blocks[0].text).toBe('Jacobian')
    // The archive is handed on as it came, to be kept.
    expect(Buffer.from(result.archive).equals(Buffer.from(archive))).toBe(true)
    expect(seen).toEqual([{ stage: 'uploading' }, { stage: 'waiting' }, { stage: 'parsing', done: 3, total: 9 }, { stage: 'downloading' }])
    expect(calls[0]).toMatchObject({ url: 'https://mineru.test/api/v4/file-urls/batch', method: 'POST', headers: { Authorization: 'Bearer tok' } })
    // The file's name is not sent, and neither upload nor download carries the token.
    expect(JSON.parse(String(calls[0].body)).files).toEqual([{ name: 'document.pdf' }])
    expect(calls[1]).toMatchObject({ url: 'https://upload.test/put', method: 'PUT', headers: {} })
    expect(calls.at(-1)).toMatchObject({ url: 'https://cdn.test/result.zip', headers: {} })
  })
  it('says so when the token is not taken', async () => {
    const refusing = (async () => json({ code: 'A0202', msg: 'token error' }, 401)) as typeof fetch
    await expect(run(refusing)).rejects.toThrow('bad token')
    const coded = (async () => json({ code: 'A0211', msg: 'Token expired' })) as typeof fetch
    await expect(run(coded)).rejects.toThrow('bad token (Token expired)')
  })
  it('passes on why the service refused or failed', async () => {
    const full = (async () => json({ code: -60018, msg: 'daily limit reached' })) as typeof fetch
    await expect(run(full)).rejects.toThrow('refused: daily limit reached')
    await expect(run(service([{ state: 'failed', err_msg: 'file is broken' }]).fake)).rejects.toThrow('failed: file is broken')
  })
  it('gives up on an archive without a layout, and on a task that never ends', async () => {
    const done = { state: 'done', full_zip_url: 'https://cdn.test/result.zip' }
    await expect(run(service([done], zipOf({ 'full.md': '# x' })).fake)).rejects.toThrow('unreadable')
    await expect(run(service([]).fake, { limit: -1 })).rejects.toThrow('too long')
  })
  it('stops when it is called off', async () => {
    const off = new AbortController()
    const { fake } = service([{ state: 'pending' }])
    await expect(run(fake, { signal: off.signal, pause: async () => off.abort() })).rejects.toThrow()
  })
})

describe('an analysis kept next to the PDF', () => {
  it('is the archive as it came, and takes the place of an imported JSON', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'tutor-mu-')), 'lecture.pdf')
    saveAnalysis(path, new Uint8Array(Buffer.from(middle)))
    expect(existsSync(analysisPathFor(path, 'json'))).toBe(true)
    const archive = zipOf({ 'full.md': '# x', 'images/a.jpg': 'not really a picture', 'layout.json': middle })
    expect(saveAnalysis(path, archive).layout?.[0].blocks[0].text).toBe('Jacobian')
    expect(readFileSync(analysisPathFor(path, 'zip')).equals(Buffer.from(archive))).toBe(true)
    expect(existsSync(analysisPathFor(path, 'json'))).toBe(false)
    expect(layoutFor(path)?.[0].blocks[0].text).toBe('Jacobian')
  })
})
