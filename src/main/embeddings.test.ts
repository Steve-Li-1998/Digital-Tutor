import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { StoreInfo, StoreVector } from '../shared/types'
import { VectorFile, Vectors, byEmbeddings, embedMissing, importVectorFile, readVectorFile, vectorRecord, type Embedder, type VectorPlace } from './embeddings'
import { STORE_VERSION, Store, loadStore, loadVectors, newLine } from './store'
import { find, type Unit } from './qa'

const never = new AbortController().signal
const unit = (id: string, answer: string): Unit => ({ source: '', id, page: 1, offset: 0, length: 1, question: '', answer })

/** Stands for a model: a text's vector says how often it holds each of the words. */
function fake(words = ['gradient', 'momentum', 'loss']): Embedder & { sent: string[][] } {
  const sent: string[][] = []
  return {
    sent,
    async embed(texts) {
      sent.push(texts)
      return texts.map((text) => words.map((word) => text.split(word).length - 1))
    },
  }
}

function place(vectors = new Vectors('e1')): VectorPlace & { written: StoreVector[] } {
  const written: StoreVector[] = []
  return { vectors, written, write: (records) => void written.push(...records) }
}

describe('the vectors of a document', () => {
  it('are kept at length one, a byte for each number, and say which set they are in', () => {
    const record = vectorRecord('a', 'e1', [3, 4])
    expect(record).toMatchObject({ type: 'vector', of: 'a', set: 'e1' })
    expect(Buffer.from(record.vector, 'base64')).toHaveLength(2)
    const vectors = new Vectors('e1')
    vectors.keep([record])
    expect([...vectors.get('a')!]).toEqual([expect.closeTo(0.6, 2), expect.closeTo(0.8, 2)])
    // Read again from what the database would hold.
    const again = new Vectors('e1', new Map([[record.of, record]]))
    expect([...again.get('a')!]).toEqual([expect.closeTo(0.6, 2), expect.closeTo(0.8, 2)])
    expect(again.has('a')).toBe(true)
    expect(again.get('b')).toBeUndefined()
  })

  it('stay close to the numbers they were made from', () => {
    const numbers = Array.from({ length: 256 }, (_, i) => Math.sin(i * 1.7) * (1 + (i % 7)))
    const vectors = new Vectors('e1')
    vectors.keep([vectorRecord('a', 'e1', numbers)])
    const kept = vectors.get('a')!
    const norm = Math.hypot(...numbers)
    const product = numbers.reduce((sum, value, i) => sum + (value / norm) * kept[i], 0)
    expect(product).toBeGreaterThan(0.999)
  })

  it('read nothing from what is no vector', () => {
    expect(new Vectors('e1', new Map([['a', { type: 'vector' as const, of: 'a', set: 'e1', vector: '', scale: 1 }]])).get('a')).toBeUndefined()
  })
})

describe('the vectors a document\'s database holds', () => {
  const info: StoreInfo = { version: STORE_VERSION, pdf: { sha256: 'abc', pages: 2 }, createdAt: '2026-01-01T00:00:00.000Z', dropStaleOutside: false, skipped: [] }
  const line = (id: string) => ({ ...newLine(null, 'branch', 1, { role: 'user', content: id }), id })
  /** A database with a context and the lines `a`, `b` and `c`. */
  const tmp = (): { path: string; store: Store; lines: ReturnType<typeof line>[] } => {
    const path = join(mkdtempSync(join(tmpdir(), 'tutor-vec-')), 'kept', 'context.db')
    const store = new Store(path)
    const lines = ['a', 'b', 'c'].map(line)
    store.save(info, lines, new Map())
    return { path, store, lines }
  }
  const one = { key: 'e1', profileId: 'p1', profile: 'One', model: 'embed-a' }
  const two = { key: 'e2', profileId: 'p2', profile: 'Two', model: 'embed-b' }

  it('are none until a set is begun, which the database then names', () => {
    const { path } = tmp()
    const file = new VectorFile(path)
    expect(file.embedders).toEqual([])
    expect(file.newKey()).toBe('e1')
    file.begin(one)
    expect(loadVectors(path)).toEqual({ embedders: [one], declined: null, vectors: [] })
    expect(file.newKey()).toBe('e2')
    // Where there is no database, or none with a context, there is nothing to have vectors of: no set is begun.
    const nowhere = join(mkdtempSync(join(tmpdir(), 'tutor-vec-')), 'context.db')
    const none = new VectorFile(nowhere)
    expect(() => none.begin(one)).toThrow()
    expect(none.embedders).toEqual([])
    expect(existsSync(nowhere)).toBe(false)
  })

  it('are kept by the lines they were made from, each in its set, and come back from there', () => {
    const { path } = tmp()
    const file = new VectorFile(path)
    file.begin(one)
    file.begin(two)
    const records = [vectorRecord('a', 'e1', [3, 4]), vectorRecord('a', 'e2', [1, 0, 0]), vectorRecord('b', 'e2', [0, 1, 0])]
    file.append(records)
    const again = new VectorFile(path)
    expect(again.embedders).toEqual([one, two])
    expect([...again.set('e1')!.get('a')!]).toEqual([expect.closeTo(0.6, 2), expect.closeTo(0.8, 2)])
    expect(again.set('e2')!.has('b')).toBe(true)
    expect(again.set('e1')!.has('b')).toBe(false)
    // One whose line the database does not hold is not kept.
    file.append([vectorRecord('gone', 'e1', [1, 0])])
    expect(new VectorFile(path).set('e1')!.has('gone')).toBe(false)
  })

  it('go with their lines, and are untouched when the messages are written anew', () => {
    const { path, store, lines } = tmp()
    const file = new VectorFile(path)
    file.begin(one)
    file.append([vectorRecord('a', 'e1', [1, 0]), vectorRecord('b', 'e1', [0, 1])])
    // Another line, one line gone: what the database holds of the others is as it was, vectors included.
    store.save(info, [lines[1], lines[2], line('d')], new Map())
    const again = new VectorFile(path)
    expect(again.embedders).toEqual([one])
    expect(again.set('e1')!.has('a')).toBe(false)
    expect(again.set('e1')!.has('b')).toBe(true)
    expect(loadStore(path).lines.map((l) => l.id)).toEqual(['b', 'c', 'd'])
    // What is in memory of a line that is gone is forgotten when told so.
    file.set('e1')!.keep([vectorRecord('a', 'e1', [1, 0])])
    file.prune(new Set(['b', 'c', 'd']))
    expect(file.set('e1')!.has('a')).toBe(false)
  })

  it('lose a set with its vectors when the set is deleted, and keep the others', () => {
    const { path } = tmp()
    const file = new VectorFile(path)
    file.begin(one)
    file.begin(two)
    file.append([vectorRecord('a', 'e1', [1, 0]), vectorRecord('a', 'e2', [0, 1]), vectorRecord('b', 'e1', [0, 1])])
    file.remove('e1')
    const again = new VectorFile(path)
    expect(again.embedders).toEqual([two])
    expect(again.set('e1')).toBeUndefined()
    expect(again.set('e2')!.has('a')).toBe(true)
    expect(loadVectors(path).vectors.map((v) => [v.of, v.set])).toEqual([['a', 'e2']])
    // A key that was used is taken again only once it is free.
    expect(again.newKey()).toBe('e1')
  })

  it('remember the model the reader did not want a set of', () => {
    const { path } = tmp()
    const file = new VectorFile(path)
    file.begin(one)
    expect(file.declined).toBeNull()
    file.decline({ profileId: 'p2', model: 'embed-b' })
    expect(new VectorFile(path).declined).toEqual({ profileId: 'p2', model: 'embed-b' })
  })
})

describe('a file of vectors from before the database', () => {
  const one = { key: 'e1', profileId: 'p1', profile: 'One', model: 'embed-a' }
  const header = (embedders: unknown[], version = 1): string => JSON.stringify({ type: 'header', version, embedders, declined: { profileId: 'p2', model: 'embed-b' } }) + '\n'
  const file = (text: string): string => {
    const path = join(mkdtempSync(join(tmpdir(), 'tutor-vec-')), 'embeddings.jsonl')
    writeFileSync(path, text, 'utf8')
    return path
  }

  it('is read past a line that was cut off, and taken for empty when it cannot be read', () => {
    const a = vectorRecord('a', 'e1', [1, 0])
    expect(readVectorFile(file(header([one]) + JSON.stringify(a) + '\n{"type":"vector","of":"b","se'))).toEqual({ embedders: [one], declined: { profileId: 'p2', model: 'embed-b' }, vectors: [a] })
    expect(readVectorFile(file(header([one], 99) + JSON.stringify(a) + '\n'))).toEqual({ embedders: [], declined: null, vectors: [] })
    // A vector of a set the first line does not name stands for nothing.
    expect(readVectorFile(file(header([]) + JSON.stringify(a) + '\n')).vectors).toEqual([])
    expect(readVectorFile(join(tmpdir(), 'no-such-file.jsonl')).embedders).toEqual([])
  })

  it('is taken into the database, and kept in a folder beside it', () => {
    const path = file(header([one]) + [vectorRecord('a', 'e1', [1, 0]), vectorRecord('gone', 'e1', [0, 1])].map((r) => JSON.stringify(r) + '\n').join(''))
    const database = join(dirname(path), 'context.db')
    const info: StoreInfo = { version: STORE_VERSION, pdf: { sha256: 'abc', pages: 2 }, createdAt: '2026-01-01T00:00:00.000Z', dropStaleOutside: false, skipped: [] }
    new Store(database).save(info, [{ ...newLine(null, 'branch', 1, { role: 'user', content: 'a' }), id: 'a' }], new Map())
    importVectorFile(path, database)
    const taken = new VectorFile(database)
    expect(taken.embedders).toEqual([one])
    expect(taken.declined).toEqual({ profileId: 'p2', model: 'embed-b' })
    expect(taken.set('e1')!.has('a')).toBe(true)
    expect(taken.set('e1')!.has('gone')).toBe(false)
    expect(existsSync(path)).toBe(false)
    expect(readdirSync(join(dirname(path), 'old'))).toHaveLength(1)
    expect(readFileSync(join(dirname(path), 'old', readdirSync(join(dirname(path), 'old'))[0]), 'utf8')).toContain('"embed-a"')
    // Nothing happens where there is no such file.
    expect(() => importVectorFile(path, database)).not.toThrow()
  })
})

describe('finding by meaning', () => {
  it('works out only the vectors that are not there yet, and writes them', async () => {
    const model = fake()
    const there = place()
    const units = [unit('a', 'gradient'), unit('b', 'momentum')]
    await embedMissing(model, there, [units[0]], never)
    await embedMissing(model, there, units, never)
    expect(model.sent).toEqual([['Q: \n\nA: gradient'], ['Q: \n\nA: momentum']])
    expect(there.written.map((r) => r.of)).toEqual(['a', 'b'])
  })

  it('keeps nothing that could not be written', async () => {
    const vectors = new Vectors('e1')
    const failing: VectorPlace = { vectors, write: () => { throw new Error('disk full') } }
    await expect(embedMissing(fake(), failing, [unit('a', 'gradient')], never)).rejects.toThrow('disk full')
    expect(vectors.get('a')).toBeUndefined()
  })

  it('puts the closest first', async () => {
    const there = place()
    const units = [unit('a', 'gradient gradient loss'), unit('b', 'momentum'), unit('c', 'gradient momentum')]
    const found = await find(byEmbeddings(fake(), () => there), 'momentum', units, never)
    expect(found.map((u) => u.id)).toEqual(['b', 'c', 'a'])
    expect(there.vectors.get('c')).toBeDefined()
  })

  it('works a vector out again when the model now gives another length', async () => {
    const there = place()
    await embedMissing(fake(['gradient', 'momentum']), there, [unit('a', 'gradient')], never)
    expect(there.vectors.get('a')).toHaveLength(2)
    const found = await find(byEmbeddings(fake(), () => there), 'gradient', [unit('a', 'gradient')], never)
    expect(found.map((u) => u.id)).toEqual(['a'])
    expect(there.vectors.get('a')).toHaveLength(3)
  })
})
