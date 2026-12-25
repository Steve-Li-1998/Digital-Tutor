import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { LayoutBlock } from '../shared/layout'
import type { Backend, SendArgs } from './backend'
import { zipOf } from './zipOf'
import { analysisPathFor, layoutFor, legacyTranslationPathFor, readTranslation, saveAnalysis, translatePage, translationRequest, translationState, translationTable } from './translation'
import { STORE_VERSION, Store, loadStore, storePathFor, withDatabase } from './store'
import { ready } from './files'

const block = (id: string, text: string): LayoutBlock => ({ id, kind: 'text', box: [0, 0, 1, 1], lines: [{ box: [0, 0, 1, 1], text }], text, bullet: false })
const blocks = [block('3-1', 'Forward Kinematics'), block('3-2', 'TU Dortmund'), block('3-3', 'matrix $S(t)$ is anti symmetric')]
const pdf = (): string => join(mkdtempSync(join(tmpdir(), 'tutor-tr-')), 'lecture.pdf')
const third = ['Forward Kinematics', 'TU Dortmund', 'matrix $S(t)$ is anti symmetric']

/** The archive MinerU gives for three pages: none, one and (by default) three paragraphs. */
const analysis = (onThird: string[] = third): Uint8Array => {
  const page = (texts: string[]): object => ({
    page_size: [100, 100],
    para_blocks: texts.map((text) => ({ type: 'text', bbox: [0, 0, 100, 100], lines: [{ bbox: [0, 0, 100, 100], spans: [{ type: 'text', content: text, bbox: [0, 0, 100, 100] }] }] })),
  })
  return zipOf({ 'full.md': '# lecture', 'layout.json': JSON.stringify({ pdf_info: [page([]), page(['Jacobian']), page(onThird)], _version_name: '3.4.4' }) })
}

/** A backend that answers every request with `text`, in Anthropic's form, and keeps what it was sent. */
function answering(text: string, sent: SendArgs[] = []): Backend {
  return {
    api: 'anthropic-messages',
    models: async () => [],
    send: async (args) => {
      sent.push(args)
      return { raw: { role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'end_turn' }, calls: [], paused: false, refused: false, usage: { input: 10, output: 5, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, requests: 1 } }
    },
  }
}
const args = (pdfPath: string, page: number) => ({
  pdfPath, page, imageBase64: 'AAAA', prompt: 'Translate into Chinese.', locale: 'zh-Hans', model: 'm', effort: null, cache: { enabled: true, ttl: '5m' as const },
  signal: new AbortController().signal, onUsage: () => {},
})
const failed = { noLayout: 'no layout', unreadable: 'unreadable' }

describe('the answer to a translation request', () => {
  it('asks with short numbers in place of the ids', () => {
    expect(JSON.parse(translationRequest(blocks))).toEqual([{ id: '1', text: 'Forward Kinematics' }, { id: '2', text: 'TU Dortmund' }, { id: '3', text: 'matrix $S(t)$ is anti symmetric' }])
  })
  it('says which blocks are tables and formulas', () => {
    const special = [{ ...block('1-1', '<table><tr><td>Property</td></tr></table>'), kind: 'table' as const }, { ...block('1-2', 'x \\text{ if } y'), kind: 'formula' as const }]
    expect(JSON.parse(translationRequest(special))).toEqual([{ id: '1', kind: 'table', text: '<table><tr><td>Property</td></tr></table>' }, { id: '2', kind: 'formula', text: 'x \\text{ if } y' }])
  })
  it('is read by block id, also from inside a code fence', () => {
    expect(readTranslation('```json\n{"1": "正运动学", "2": "", "3": "矩阵 $S(t)$ 是反对称的"}\n```', blocks)).toEqual({ '3-1': '正运动学', '3-3': '矩阵 $S(t)$ 是反对称的' })
  })
  it('has nothing for a block given back unchanged or left out', () => {
    expect(readTranslation('{"1": "Forward Kinematics"}', blocks)).toEqual({})
  })
  it('is refused when it holds no object', () => {
    expect(readTranslation('I cannot do that.', blocks)).toBeNull()
    expect(readTranslation('{"1": "a"', blocks)).toBeNull()
  })
})

/** The tables of translations a PDF's database holds, and the rows of one of them. */
const tables = (path: string): string[] =>
  existsSync(storePathFor(path)) ? withDatabase(storePathFor(path), (db) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'translation-%' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name)) : []
const rows = (path: string, locale: string): Array<Record<string, unknown>> =>
  withDatabase(storePathFor(path), (db) => (db.prepare(`SELECT * FROM ${translationTable(locale)} ORDER BY page, block`).all() as Array<Record<string, unknown>>).map((r) => ({ ...r })))

describe('the translation of a PDF', () => {
  it('holds nothing before an analysis is given', () => {
    expect(translationState(pdf(), 'zh-Hans')).toEqual({ layout: null, pages: {} })
  })
  it('keeps the analysis as it came, and reads the layout out of it', () => {
    const path = pdf()
    const given = analysis()
    saveAnalysis(path, given)
    expect(translationState(path, 'zh-Hans').layout?.map((p) => p.blocks.map((b) => b.text))).toEqual([[], ['Jacobian'], third])
    expect(readFileSync(analysisPathFor(path)).equals(Buffer.from(given))).toBe(true)
    expect(layoutFor(path)?.[2].blocks).toEqual(blocks)
    // No translation holds any of it, and none is made for the asking.
    expect(existsSync(storePathFor(path))).toBe(false)
  })
  it('keeps a translated page, sent as a request of its own without tools or cache', async () => {
    const path = pdf()
    saveAnalysis(path, analysis())
    const sent: SendArgs[] = []
    const usage: string[] = []
    const translated = await translatePage(answering('{"1":"正运动学","2":"","3":"矩阵 $S(t)$ 是反对称的"}', sent), { ...args(path, 3), onUsage: (model) => usage.push(model) }, failed)
    expect(translated).toEqual({ '3-1': '正运动学', '3-3': '矩阵 $S(t)$ 是反对称的' })
    expect(translationState(path, 'zh-Hans').pages).toEqual({ 3: translated })
    expect(sent).toHaveLength(1)
    expect(sent[0].tools).toEqual([])
    expect(sent[0].cache.enabled).toBe(false)
    expect((sent[0].chain[0].raw as { content: string }).content).toBe('Translate into Chinese.')
    expect(usage).toEqual(['m'])
    // A table of the PDF's database holds it, named for the language: a row for the page, which says what
    // translated it and what its blocks said then, and a row for each block that was translated.
    expect(tables(path)).toEqual(['translation-zh-Hans'])
    expect(rows(path, 'zh-Hans')).toEqual([
      { page: 3, block: '', text: null, model: 'm', of: expect.stringMatching(/^[0-9a-f]{16}$/) },
      { page: 3, block: '3-1', text: '正运动学', model: null, of: null },
      { page: 3, block: '3-3', text: '矩阵 $S(t)$ 是反对称的', model: null, of: null },
    ])
    // The database holds no context for it: the PDF is one nothing was explained of yet.
    expect(loadStore(storePathFor(path))).toEqual({ version: STORE_VERSION, info: null, lines: [], heads: new Map(), segments: [] })
  })
  it('stands beside a context in the same database, and neither is touched when the other is written', async () => {
    const path = pdf()
    saveAnalysis(path, analysis())
    const store = new Store(storePathFor(path))
    const info = { pdf: { sha256: 'abc', pages: 3 }, createdAt: '2026-01-01T00:00:00.000Z', dropStaleOutside: false, skipped: [] }
    store.save(info, [], new Map())
    await translatePage(answering('{"1":"雅可比"}'), args(path, 2), failed)
    store.save({ ...info, skipped: [2] }, [], new Map())
    expect(translationState(path, 'zh-Hans').pages).toEqual({ 2: { '2-1': '雅可比' } })
    expect(loadStore(storePathFor(path)).info).toEqual({ ...info, skipped: [2] })
  })
  it('takes no language whose code could not be part of a name', async () => {
    const path = pdf()
    saveAnalysis(path, analysis())
    for (const locale of ['zh"; DROP TABLE lines; --', 'a b', '', 'zh-']) {
      await expect(translatePage(answering('{"1":"x"}'), { ...args(path, 2), locale }, failed)).rejects.toThrow('Not the code of a language')
    }
    expect(tables(path)).toEqual([])
  })
  it('takes a file from before the database along when its language is next asked for, also one named as the language was called before', async () => {
    const path = pdf()
    saveAnalysis(path, analysis())
    await translatePage(answering('{"1":"雅可比"}'), args(path, 2), failed)
    const [row] = rows(path, 'zh-Hans')
    // As it was kept then: a file for each language, the pages by their number.
    const file = (locale: string, pages: Record<string, unknown>): void => writeFileSync(ready(legacyTranslationPathFor(path, locale)), JSON.stringify({ version: 1, pages }))
    file('zh', { '3': { model: 'old', of: row['of'], blocks: { '3-1': '旧译' } }, '2': { model: 'old', of: 'x', blocks: { '2-1': '旧的第二页' } } })
    file('de', { '2': { model: 'old', of: row['of'], blocks: { '2-1': 'Jacobi-Matrix' } } })
    expect(translationState(path, 'zh-Hans').pages).toEqual({ 2: { '2-1': '雅可比' } })
    // What the database had of a page stays; the pages it did not have are taken. The file is kept beside it.
    expect(rows(path, 'zh-Hans').map((r) => [r['page'], r['block'], r['model'] ?? r['text']])).toEqual([[2, '', 'm'], [2, '2-1', '雅可比'], [3, '', 'old'], [3, '3-1', '旧译']])
    expect(existsSync(legacyTranslationPathFor(path, 'zh'))).toBe(false)
    expect(readdirSync(join(dirname(legacyTranslationPathFor(path, 'zh')), 'old'))).toHaveLength(1)
    // Another language's file waits until that language is asked for.
    expect(existsSync(legacyTranslationPathFor(path, 'de'))).toBe(true)
    expect(translationState(path, 'de').pages).toEqual({ 2: { '2-1': 'Jacobi-Matrix' } })
    expect(existsSync(legacyTranslationPathFor(path, 'de'))).toBe(false)
    expect(tables(path)).toEqual(['translation-de', 'translation-zh-Hans'])
  })
  it('keeps every language in a table of its own', async () => {
    const path = pdf()
    saveAnalysis(path, analysis())
    await translatePage(answering('{"1":"雅可比"}'), args(path, 2), failed)
    await translatePage(answering('{"1":"Jacobi-Matrix"}'), { ...args(path, 2), locale: 'de' }, failed)
    expect(tables(path)).toEqual(['translation-de', 'translation-zh-Hans'])
    expect(translationState(path, 'zh-Hans').pages).toEqual({ 2: { '2-1': '雅可比' } })
    expect(translationState(path, 'de').pages).toEqual({ 2: { '2-1': 'Jacobi-Matrix' } })
    expect(translationState(path, 'en').pages).toEqual({})
    // Asking about a language makes no table for it.
    expect(tables(path)).toEqual(['translation-de', 'translation-zh-Hans'])
    // A page translated again takes the place of what was there.
    await translatePage(answering('{"1":"雅可比矩阵"}'), args(path, 2), failed)
    expect(translationState(path, 'zh-Hans').pages).toEqual({ 2: { '2-1': '雅可比矩阵' } })
    expect(rows(path, 'zh-Hans')).toHaveLength(2)
  })
  it('sends nothing for a page without text', async () => {
    const path = pdf()
    saveAnalysis(path, analysis())
    const sent: SendArgs[] = []
    expect(await translatePage(answering('{}', sent), args(path, 1), failed)).toEqual({})
    expect(sent).toEqual([])
    expect(translationState(path, 'zh-Hans').pages).toEqual({ 1: {} })
    // Translated, with nothing to say: the page's own row and no other.
    expect(rows(path, 'zh-Hans').map((r) => [r['page'], r['block']])).toEqual([[1, '']])
  })
  it('fails without a layout, and on an answer it cannot read, and saves nothing then', async () => {
    const path = pdf()
    await expect(translatePage(answering('{}'), args(path, 3), failed)).rejects.toThrow('no layout')
    saveAnalysis(path, analysis())
    await expect(translatePage(answering('sorry'), args(path, 3), failed)).rejects.toThrow('unreadable')
    expect(translationState(path, 'zh-Hans').pages).toEqual({})
  })
  it('keeps the translated pages whose text a new analysis leaves the same', async () => {
    const path = pdf()
    saveAnalysis(path, analysis())
    await translatePage(answering('{"1":"雅可比"}'), args(path, 2), failed)
    await translatePage(answering('{"1":"正运动学"}'), args(path, 3), failed)
    saveAnalysis(path, analysis(['Other text']))
    expect(Object.keys(translationState(path, 'zh-Hans').pages)).toEqual(['2'])
    // The page is only passed over, not thrown away: the analysis from before brings it back.
    saveAnalysis(path, analysis())
    expect(Object.keys(translationState(path, 'zh-Hans').pages)).toEqual(['2', '3'])
  })
  it('reads a damaged file from before the database as none, and a damaged analysis as no layout', () => {
    const path = pdf()
    saveAnalysis(path, analysis())
    writeFileSync(ready(legacyTranslationPathFor(path, 'zh-Hans')), '{"version":1,')
    expect(translationState(path, 'zh-Hans').pages).toEqual({})
    writeFileSync(analysisPathFor(path), 'PK not an archive')
    expect(translationState(path, 'zh-Hans')).toEqual({ layout: null, pages: {} })
  })
})
