import type { StoreVector } from '../shared/types'
import { unitText, type Finder, type Unit } from './qa'

// The vectors a search by meaning compares. They are worked out from the questions and answers and stand in the
// context file beside them, each by the id of the line it was made from: deleting a line takes its vector along,
// and a vector that is missing is simply worked out again. A document can have the vectors of several embedding
// models, a set for each.

/** Turns texts into vectors with one embedding model, one for each, in their order. */
export interface Embedder {
  embed(texts: string[], signal: AbortSignal): Promise<number[][]>
}

/** A vector at length one, so that two of them compare by their product alone. */
export function normalized(vector: ArrayLike<number>): Float32Array {
  let sum = 0
  for (let i = 0; i < vector.length; i++) sum += vector[i] * vector[i]
  const norm = Math.sqrt(sum) || 1
  return Float32Array.from(vector as ArrayLike<number>, (value) => value / norm)
}

function product(a: Float32Array, b: Float32Array): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i]
  return sum
}

/**
 * A vector as the record the context file holds it in: at length one, each number as a signed byte, with the
 * one factor that turns the bytes back into numbers. A quarter of the room 32-bit floats take, and what is
 * lost of the numbers does not change which vectors are close.
 */
export function vectorRecord(of: string, set: string, vector: ArrayLike<number>): StoreVector {
  const unit = normalized(vector)
  let max = 0
  for (const value of unit) max = Math.max(max, Math.abs(value))
  const scale = max / 127 || 1
  const bytes = Int8Array.from(unit, (value) => Math.max(-127, Math.min(127, Math.round(value / scale))))
  return { type: 'vector', of, set, vector: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'), scale }
}

function restore(record: StoreVector): Float32Array | null {
  const bytes = Buffer.from(record.vector, 'base64')
  if (bytes.byteLength === 0 || !Number.isFinite(record.scale)) return null
  return Float32Array.from(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), (value) => value * record.scale)
}

/** One set of a document's vectors as its context file holds them: those of one embedding model. */
export class Vectors {
  private readonly read = new Map<string, Float32Array | null>()

  constructor(
    /** The key the file names the set by. */
    readonly set: string,
    private readonly stored: Map<string, StoreVector> = new Map(),
  ) {}

  get size(): number {
    return this.stored.size
  }

  /** What a file written anew is to hold of them. */
  get kept(): Iterable<StoreVector> {
    return this.stored.values()
  }

  has(id: string): boolean {
    return this.stored.has(id)
  }

  get(id: string): Float32Array | undefined {
    if (!this.read.has(id)) {
      const record = this.stored.get(id)
      this.read.set(id, record ? restore(record) : null)
    }
    return this.read.get(id) ?? undefined
  }

  keep(records: StoreVector[]): void {
    for (const record of records) {
      this.stored.set(record.of, record)
      this.read.delete(record.of)
    }
  }
}

/** How much of a unit is sent to be embedded, in characters: what the models with the shortest input still take. */
export const EMBED_CHARS = 4000

/** How many texts go into one request. */
const BATCH = 32

/** Where the vectors of a source are, and how new ones get into its file. `write` throws when they cannot be written. */
export interface VectorPlace {
  vectors: Vectors
  write(records: StoreVector[]): void
}

/**
 * Works out the vectors that units do not have yet, and keeps them. `dimensions`: the length the model's vectors
 * have now, when that is known; one of another length is worked out again.
 */
export async function embedMissing(embedder: Embedder, place: VectorPlace, units: Unit[], signal: AbortSignal, dimensions?: number): Promise<void> {
  const missing = units.filter((u) => {
    const vector = place.vectors.get(u.id)
    return !vector || (dimensions !== undefined && vector.length !== dimensions)
  })
  for (let i = 0; i < missing.length; i += BATCH) {
    const batch = missing.slice(i, i + BATCH)
    const vectors = await embedder.embed(batch.map((u) => unitText(u, EMBED_CHARS)), signal)
    if (vectors.length !== batch.length || vectors.some((v) => !v?.length)) throw new Error('The endpoint did not answer with one vector for each text.')
    const records = batch.map((u, k) => vectorRecord(u.id, place.vectors.set, vectors[k]))
    // Kept only once they are in the file: what is here and what is there stay the same.
    place.write(records)
    place.vectors.keep(records)
  }
}

/** Finds by meaning: how close the vector of the query is to that of each unit. `placeOf`: the vectors of a source. */
export function byEmbeddings(embedder: Embedder, placeOf: (source: string) => VectorPlace): Finder {
  return async (query, units, signal) => {
    const [asked] = await embedder.embed([query.slice(0, EMBED_CHARS)], signal)
    if (!asked?.length) throw new Error('The endpoint answered with no vector for the query.')
    const wanted = normalized(asked)
    for (const source of new Set(units.map((u) => u.source))) {
      await embedMissing(embedder, placeOf(source), units.filter((u) => u.source === source), signal, wanted.length)
    }
    return units.flatMap((u) => {
      const vector = placeOf(u.source).vectors.get(u.id)
      return vector && vector.length === wanted.length ? [{ unit: u, score: product(wanted, vector) }] : []
    })
  }
}
