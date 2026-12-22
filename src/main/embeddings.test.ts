import { describe, expect, it } from 'vitest'
import type { StoreVector } from '../shared/types'
import { Vectors, byEmbeddings, embedMissing, vectorRecord, type Embedder, type VectorPlace } from './embeddings'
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

describe('finding by meaning', () => {
  it('works out only the vectors that are not there yet, and writes them', async () => {
    const model = fake()
    const there = place()
    const units = [unit('a', 'gradient'), unit('b', 'momentum')]
    await embedMissing(model, there, [units[0]], never)
    await embedMissing(model, there, units, never)
    expect(model.sent).toEqual([['问：\n\n答：gradient'], ['问：\n\n答：momentum']])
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
