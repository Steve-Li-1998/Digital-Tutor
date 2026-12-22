import { mkdtempSync, readFileSync, readdirSync, appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, basename } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { StoreHeader, StoreLine } from '../shared/types'
import {
  STORE_VERSION, UPGRADES, appendRecords, archiveStore, chainTo, loadStore, newLine, partsOf, rewriteStore, storePathFor, threadOf, trunkReplies, upgradeStore, type StoreRecord,
} from './store'

const header: StoreHeader = {
  type: 'header', version: 1, provider: 'anthropic', request: {},
  pdf: { sha256: 'abc', pages: 2 }, createdAt: '2026-01-01T00:00:00.000Z',
}

function tmpFile(): string {
  return join(mkdtempSync(join(tmpdir(), 'tutor-')), 'lecture.tutor.jsonl')
}

/** system -> page1 user -> page1 reply -> page2 user -> page2 reply, plus a Q&A on page 1. */
function sample() {
  const sys = newLine(null, 'system', null, { role: 'system', content: 'S' })
  const u1 = newLine(sys.id, 'trunk', 1, { role: 'user', content: 'p1' })
  const a1 = newLine(u1.id, 'trunk', 1, { role: 'assistant', content: [{ type: 'text', text: 'e1' }] })
  const u2 = newLine(a1.id, 'trunk', 2, { role: 'user', content: 'p2' })
  const a2 = newLine(u2.id, 'trunk', 2, { role: 'assistant', content: [{ type: 'text', text: 'e2' }] })
  const q1 = newLine(a1.id, 'branch', 1, { role: 'user', content: 'q' })
  const r1 = newLine(q1.id, 'branch', 1, { role: 'assistant', content: [{ type: 'text', text: 'r' }] })
  return { sys, u1, a1, u2, a2, q1, r1, all: [sys, u1, a1, u2, a2, q1, r1] }
}

describe('store path', () => {
  it('is in the folder kept for the PDF, inside the one folder its directory has for that', () => {
    expect(storePathFor(join('course', '第3讲 梯度下降.pdf'))).toBe(join('course', '.tutor', '第3讲 梯度下降', 'context.jsonl'))
    expect(storePathFor(join('a', 'b.PDF'))).toBe(join('a', '.tutor', 'b', 'context.jsonl'))
    // A name no folder can have on Windows.
    expect(storePathFor(join('a', 'Lecture 1..pdf'))).toBe(join('a', '.tutor', 'Lecture 1._', 'context.jsonl'))
  })
})

describe('jsonl round trip', () => {
  it('keeps raw messages byte-identical, one per line', () => {
    const path = tmpFile()
    const signature = 'EqQBCkgIAxABGAIiQL+/=='.repeat(50)
    const raw = {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: '摘要\n第二行 "引号" \\frac{1}{2}', signature },
        { type: 'text', text: '讲解 $\\theta$\n\n$$J(\\theta)$$' },
      ],
      unknown_future_field: { kept: true },
    }
    const line = newLine(null, 'trunk', 1, raw)
    appendRecords(path, [header, line])

    expect(readFileSync(path, 'utf8').trimEnd().split('\n')).toHaveLength(2)
    const loaded = loadStore(path)
    expect(loaded.header).toEqual(header)
    expect(loaded.lines).toEqual([line])
    expect(JSON.stringify(loaded.lines[0].raw)).toBe(JSON.stringify(raw))
  })

  it('skips a line cut off mid-write and keeps the rest', () => {
    const path = tmpFile()
    const line = newLine(null, 'trunk', 1, { role: 'user', content: 'p1' })
    appendRecords(path, [header, line])
    appendFileSync(path, '{"id":"x","parent":null,"raw":{"role":"assis', 'utf8')
    const loaded = loadStore(path)
    expect(loaded.header).toEqual(header)
    expect(loaded.lines).toEqual([line])
  })

  it('returns an empty store for a missing file', () => {
    expect(loadStore(join(tmpdir(), 'does-not-exist.tutor.jsonl'))).toEqual({ header: null, lines: [], heads: new Map(), skipped: new Set() })
  })

  it('archives instead of deleting', () => {
    const path = tmpFile()
    appendRecords(path, [header])
    const backup = archiveStore(path)
    expect(existsSync(path)).toBe(false)
    expect(backup && existsSync(backup)).toBe(true)
    // In the folder `old` beside it, like what an upgrade leaves behind.
    expect(backup && dirname(backup)).toBe(join(dirname(path), 'old'))
    expect(archiveStore(path)).toBeNull()
  })
})

describe('rewriteStore', () => {
  it('replaces the file with exactly the given lines and thread ends', () => {
    const path = tmpFile()
    const s = sample()
    appendRecords(path, [header, ...s.all])
    const kept = s.all.filter((l) => l !== s.q1 && l !== s.r1)
    rewriteStore(path, header, kept, new Map([[1, s.a1.id]]))
    const loaded = loadStore(path)
    expect(loaded.header).toEqual(header)
    expect(loaded.lines).toEqual(kept)
    expect(loaded.heads).toEqual(new Map([[1, s.a1.id]]))
    expect(readFileSync(path, 'utf8')).not.toContain(s.q1.id)
    expect(existsSync(`${path}.tmp`)).toBe(false)
  })
})

describe('what an earlier build left of vectors in a context file', () => {
  it('is not read, and is gone once the file is written anew', () => {
    const path = tmpFile()
    const { all, r1 } = sample()
    const old = { ...header, embedders: [{ key: 'e1', profileId: 'p', profile: 'P', model: 'm' }], embedderDeclined: { profileId: 'q', model: 'n' } }
    writeFileSync(path, [old, ...all, { type: 'vector', of: r1.id, set: 'e1', vector: 'AAAA', scale: 0.01 }].map((r) => JSON.stringify(r) + '\n').join(''), 'utf8')
    const loaded = loadStore(path)
    expect(loaded.lines).toHaveLength(all.length)
    expect(loaded.header).toEqual(header)
    rewriteStore(path, loaded.header!, loaded.lines, loaded.heads)
    expect(readFileSync(path, 'utf8')).not.toMatch(/embedder|"vector"/)
  })
})

describe('the pieces of a message', () => {
  const stamp = '<current_time>2026-01-01 星期四 10:00 UTC+01:00 Europe/Berlin</current_time>'
  const content = [{ type: 'text', text: stamp }, { type: 'text', text: 'What came before, in any words.' }, { type: 'image', source: {} }, { type: 'text', text: 'page 31' }]

  it('are what the line says they are, whatever they hold', () => {
    const line = newLine(null, 'trunk', 31, { role: 'user', content })
    line.meta.parts = ['time', 'summaries', 'own', 'own']
    expect(partsOf(line)).toEqual(['time', 'summaries', 'own', 'own'])
    // A question that looks like a time stamp is still the reader's.
    const question = newLine(null, 'branch', 1, { role: 'user', content: [{ type: 'text', text: stamp }, { type: 'text', text: stamp }] })
    question.meta.parts = ['time', 'own']
    expect(partsOf(question)).toEqual(['time', 'own'])
  })

  it('are the message\'s own where the line says nothing, whatever they hold', () => {
    const old = [{ type: 'text', text: stamp }, { type: 'text', text: '以下是这份课件前面各页的概述。这些页的截图……\n\n第 1 页：……' }, { type: 'image', source: {} }, { type: 'text', text: '第 31 页，共 60 页。' }]
    expect(partsOf(newLine(null, 'trunk', 31, { role: 'user', content: old }))).toEqual(['own', 'own', 'own', 'own'])
    // A list that is too short says nothing of the rest.
    const short = newLine(null, 'trunk', 31, { role: 'user', content: old })
    short.meta.parts = ['time']
    expect(partsOf(short)).toEqual(['time', 'own', 'own', 'own'])
    expect(partsOf(newLine(null, 'branch', 1, { role: 'user', content: 'plain' }))).toEqual([])
  })

  it('are told by their looks only in a file of a format before 5, where it is read, and nothing is written for it', () => {
    const old = [{ type: 'text', text: stamp }, { type: 'text', text: '以下是这份课件前面各页的概述。这些页的截图……\n\n第 1 页：……' }, { type: 'image', source: {} }, { type: 'text', text: '第 31 页，共 60 页。' }]
    const lines = (): StoreLine[] => {
      const sys = newLine(null, 'system', null, null)
      const first = newLine(sys.id, 'trunk', 31, { role: 'user', content: old })
      const reply = newLine(first.id, 'trunk', 31, { role: 'assistant', content: [{ type: 'text', text: 'E31' }] })
      const question = newLine(reply.id, 'branch', 31, { role: 'user', content: [{ type: 'text', text: stamp }, { type: 'text', text: 'Q' }] })
      return [sys, first, reply, question]
    }
    const earlier = tmpFile()
    appendRecords(earlier, [{ ...header, version: 4 }, ...lines()])
    const text = readFileSync(earlier, 'utf8')
    expect(loadStore(earlier).lines.map((l) => l.meta.parts)).toEqual([undefined, ['time', 'summaries', 'own', 'own'], undefined, ['time', 'own']])
    expect(readFileSync(earlier, 'utf8')).toBe(text)
    // In a file of this format the same words are just words.
    const current = tmpFile()
    appendRecords(current, [{ ...header, version: 5 }, ...lines()])
    expect(loadStore(current).lines.map((l) => l.meta.parts)).toEqual([undefined, undefined, undefined, undefined])
  })
})

describe('older files', () => {
  it('still load when the header carries the model field that is no longer written', () => {
    const path = tmpFile()
    const line = newLine(null, 'trunk', 1, { role: 'user', content: 'p1' })
    appendFileSync(path, JSON.stringify({ ...header, model: 'claude-opus-5-5' }) + '\n' + JSON.stringify(line) + '\n', 'utf8')
    const loaded = loadStore(path)
    expect(loaded.header?.pdf).toEqual(header.pdf)
    expect(loaded.lines).toEqual([line])
  })
})

describe('thread heads', () => {
  it('end at the newest message of the page, unless a head record moves them', () => {
    const path = tmpFile()
    const s = sample()
    appendRecords(path, [header, ...s.all])
    expect(loadStore(path).heads).toEqual(new Map([[1, s.r1.id]]))

    // A regenerated answer is appended under the same question and becomes the end.
    const again = newLine(s.q1.id, 'branch', 1, { role: 'assistant', content: [{ type: 'text', text: 'r2' }] })
    appendRecords(path, [again])
    let loaded = loadStore(path)
    expect(loaded.heads.get(1)).toBe(again.id)
    expect(threadOf(loaded.lines, loaded.heads.get(1))).toEqual([s.q1, again])

    // Deleting the question moves the end back to the explanation: the thread is empty.
    appendRecords(path, [{ type: 'head', page: 1, leaf: s.a1.id, at: '2026-01-01T00:00:00.000Z' }])
    loaded = loadStore(path)
    expect(threadOf(loaded.lines, loaded.heads.get(1))).toEqual([])
    // Nothing was removed from the file.
    expect(loaded.lines).toHaveLength(s.all.length + 1)
  })
})

describe('tree queries', () => {
  it('separates trunk and branches', () => {
    const s = sample()
    expect(chainTo(s.all, s.a2.id)).toEqual([s.sys, s.u1, s.a1, s.u2, s.a2])
    expect(trunkReplies(s.all)).toEqual([s.a1, s.a2])
    expect(threadOf(s.all, s.r1.id)).toEqual([s.q1, s.r1])
    // A thread that ends at the page's explanation is empty.
    expect(threadOf(s.all, s.a1.id)).toEqual([])
    expect(threadOf(s.all, undefined)).toEqual([])
  })

  it('a branch chain contains the trunk only up to its own page', () => {
    const s = sample()
    expect(chainTo(s.all, s.r1.id)).toEqual([s.sys, s.u1, s.a1, s.q1, s.r1])
  })

  it('a trunk chain never contains branch messages', () => {
    const s = sample()
    expect(chainTo(s.all, s.a2.id)).toEqual([s.sys, s.u1, s.a1, s.u2, s.a2])
  })
})

describe('upgradeStore', () => {
  const write = (version: number): { path: string; text: string } => {
    const path = tmpFile()
    const text = [{ ...header, version }, { type: 'kind', old: 1 }, { type: 'kind', old: 2 }].map((r) => JSON.stringify(r) + '\n').join('')
    writeFileSync(path, text)
    return { path, text }
  }
  const files = (path: string): string[] => readdirSync(dirname(path)).sort()
  const read = (path: string): StoreRecord[] => readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as StoreRecord)
  const steps = {
    3: (records: StoreRecord[]) => records.map(({ old, ...rest }) => (old ? { ...rest, middle: old } : rest)),
    4: (records: StoreRecord[]) => records.map(({ middle, ...rest }) => (middle ? { ...rest, now: middle } : rest)),
  }

  it('has a step for every format since 3', () => {
    for (let version = 3; version < STORE_VERSION; version++) expect(UPGRADES[version]).toBeTypeOf('function')
  })
  it('converts step by step and keeps the file as it was in a folder of its own', () => {
    const { path, text } = write(3)
    expect(upgradeStore(path, 5, steps)).toBe(true)
    expect(read(path)).toEqual([{ ...header, version: 5 }, { type: 'kind', now: 1 }, { type: 'kind', now: 2 }])
    const old = join(dirname(path), 'old')
    expect(files(path)).toEqual([basename(path), 'old'])
    const kept = basename(path).replace(/\.jsonl$/, '.v3.jsonl')
    expect(readdirSync(old)).toEqual([kept])
    expect(readFileSync(join(old, kept), 'utf8')).toBe(text)
    // Done once.
    expect(upgradeStore(path, 5, steps)).toBe(false)
    expect(readdirSync(old)).toHaveLength(1)
    // One that is there already is not written over.
    const other = text.replace('"old":1', '"old":9')
    writeFileSync(path, other)
    expect(upgradeStore(path, 5, steps)).toBe(true)
    expect(readdirSync(old)).toHaveLength(2)
    expect(readdirSync(old).map((name) => readFileSync(join(old, name), 'utf8')).sort()).toEqual([text, other].sort())
  })
  it('names the API of every reply as it is called from format 4 on', () => {
    const reply = (api?: string): StoreRecord => ({ id: 'a', parent: null, at: 't', meta: { lane: 'trunk', page: 1, ...(api ? { api_type: api } : {}) }, raw: { role: 'assistant', content: [] } })
    const page: StoreRecord = { id: 'u', parent: null, at: 't', meta: { lane: 'trunk', page: 1 }, raw: { role: 'user', content: 'p' } }
    const head: StoreRecord = { type: 'head', page: 1, leaf: 'a', at: 't' }
    const before = [{ ...header, version: 3 }, page, reply(), reply('anthropic'), reply('openai'), reply('openai-responses'), head]
    expect(UPGRADES[3](before)).toEqual([
      { ...header, version: 3 }, page, reply('anthropic-messages'), reply('anthropic-messages'), reply('openai-chat-completions'), reply('openai-responses'), head,
    ])
  })
  it('writes down what the pieces of every message are from format 5 on, and drops what was left of vectors', () => {
    const stamp = '<current_time>2026-01-01 星期四 10:00 UTC+01:00 Europe/Berlin</current_time>'
    const first: StoreRecord = { id: 'u', parent: null, at: 't', meta: { lane: 'trunk', page: 31 }, raw: { role: 'user', content: [{ type: 'text', text: stamp }, { type: 'text', text: '以下是这份课件前面各页的概述。……\n\n第 1 页：……' }, { type: 'image', source: {} }, { type: 'text', text: '第 31 页，共 60 页。' }] } }
    const reply: StoreRecord = { id: 'a', parent: 'u', at: 't', meta: { lane: 'trunk', page: 31, api_type: 'anthropic-messages' }, raw: { role: 'assistant', content: [{ type: 'text', text: 'E31' }] } }
    const question: StoreRecord = { id: 'q', parent: 'a', at: 't', meta: { lane: 'branch', page: 31 }, raw: { role: 'user', content: [{ type: 'text', text: stamp }, { type: 'text', text: 'Q' }] } }
    const plain: StoreRecord = { id: 'n', parent: 'q', at: 't', meta: { lane: 'branch', page: 31, step: true }, raw: { role: 'user', content: 'a note' } }
    const system: StoreRecord = { id: 's', parent: null, at: 't', meta: { lane: 'system', page: null }, raw: null }
    const head: StoreRecord = { type: 'head', page: 31, leaf: 'q', at: 't' }
    const before = [{ ...header, version: 4, embedders: [{ key: 'e1' }], embedderDeclined: { model: 'm' } }, system, first, reply, question, plain, { type: 'vector', of: 'a', set: 'e1', vector: 'AAAA', scale: 1 }, head]
    expect(UPGRADES[4](before)).toEqual([
      { ...header, version: 4 },
      system,
      { ...first, meta: { lane: 'trunk', page: 31, parts: ['time', 'summaries', 'own', 'own'] } },
      reply,
      { ...question, meta: { lane: 'branch', page: 31, parts: ['time', 'own'] } },
      plain,
      head,
    ])
  })
  it('leaves files of formats 1 and 2, of this format and of later ones alone', () => {
    for (const version of [1, 2, 5, 6]) {
      const { path, text } = write(version)
      expect(upgradeStore(path, 5, steps)).toBe(false)
      expect(readFileSync(path, 'utf8')).toBe(text)
      expect(files(path)).toHaveLength(1)
    }
    expect(upgradeStore(tmpFile(), 5, steps)).toBe(false)
  })
  it('changes nothing when a step fails or is missing', () => {
    const broken = { 3: steps[3], 4: (): StoreRecord[] => { throw new Error('broken') } }
    const unfit: Array<typeof UPGRADES> = [broken, { 3: steps[3] }, { 3: () => [], 4: steps[4] }]
    for (const upgrades of unfit) {
      const { path, text } = write(3)
      expect(() => upgradeStore(path, 5, upgrades)).toThrow()
      expect(readFileSync(path, 'utf8')).toBe(text)
      expect(files(path)).toHaveLength(1)
    }
  })
})
