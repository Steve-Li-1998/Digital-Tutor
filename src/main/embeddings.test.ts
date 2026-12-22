import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { StoreVector } from '../shared/types'
import { VectorFile, Vectors, byEmbeddings, embedMissing, vectorRecord, type Embedder, type VectorPlace } from './embeddings'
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
    // Read again from what a file would hold.
    const again = new Vectors('e1', new Map([...vectors.kept].map((r) => [r.of, r])))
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

describe('the file of a document\'s vectors', () => {
  const tmp = (): string => join(mkdtempSync(join(tmpdir(), 'tutor-vec-')), 'kept', 'embeddings.jsonl')
  const one = { key: 'e1', profileId: 'p1', profile: 'One', model: 'embed-a' }
  const two = { key: 'e2', profileId: 'p2', profile: 'Two', model: 'embed-b' }

  it('is not there until a set is begun, and then names the set in its first line', () => {
    const path = tmp()
    const file = new VectorFile(path)
    expect(file.embedders).toEqual([])
    expect(existsSync(path)).toBe(false)
    expect(file.newKey()).toBe('e1')
    file.begin(one)
    expect(readFileSync(path, 'utf8')).toBe('{"type":"header","version":1,"embedders":[{"key":"e1","profileId":"p1","profile":"One","model":"embed-a"}]}\n')
    expect(file.newKey()).toBe('e2')
  })

  it('takes vectors at its end and gives them back, each in its set', () => {
    const path = tmp()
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
  })

  it('loses a set with its vectors when the set is deleted, and keeps the others', () => {
    const path = tmp()
    const file = new VectorFile(path)
    file.begin(one).keep([vectorRecord('a', 'e1', [1, 0])])
    file.begin(two).keep([vectorRecord('a', 'e2', [0, 1])])
    file.remove('e1')
    const again = new VectorFile(path)
    expect(again.embedders).toEqual([two])
    expect(again.set('e1')).toBeUndefined()
    expect(again.set('e2')!.has('a')).toBe(true)
    expect(readFileSync(path, 'utf8')).not.toContain('"set":"e1"')
    // A key that was used is taken again only once it is free.
    expect(again.newKey()).toBe('e1')
  })

  it('gives up the vectors whose lines are gone, and is left alone when none are', () => {
    const path = tmp()
    const file = new VectorFile(path)
    file.begin(one).keep([vectorRecord('a', 'e1', [1, 0]), vectorRecord('b', 'e1', [0, 1])])
    file.prune(new Set(['a', 'b']))
    // Nothing went, so nothing was written: the vectors kept above are only in memory.
    expect(readFileSync(path, 'utf8').split('\n').filter(Boolean)).toHaveLength(1)
    file.prune(new Set(['b']))
    const again = new VectorFile(path)
    expect(again.set('e1')!.has('a')).toBe(false)
    expect(again.set('e1')!.has('b')).toBe(true)
  })

  it('remembers the model the reader did not want a set of', () => {
    const path = tmp()
    const file = new VectorFile(path)
    file.begin(one)
    expect(file.declined).toBeNull()
    file.decline({ profileId: 'p2', model: 'embed-b' })
    expect(new VectorFile(path).declined).toEqual({ profileId: 'p2', model: 'embed-b' })
  })

  it('reads past a line that was cut off, and takes a file it cannot read for empty', () => {
    const path = tmp()
    const file = new VectorFile(path)
    file.begin(one)
    file.append([vectorRecord('a', 'e1', [1, 0])])
    writeFileSync(path, readFileSync(path, 'utf8') + '{"type":"vector","of":"b","se', 'utf8')
    expect(new VectorFile(path).set('e1')!.has('a')).toBe(true)
    writeFileSync(path, '{"type":"header","version":99,"embedders":[]}\n', 'utf8')
    expect(new VectorFile(path).embedders).toEqual([])
    // A vector of a set the first line does not name stands for nothing.
    writeFileSync(path, '{"type":"header","version":1,"embedders":[]}\n' + JSON.stringify(vectorRecord('a', 'e1', [1, 0])) + '\n', 'utf8')
    expect(new VectorFile(path).set('e1')).toBeUndefined()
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
