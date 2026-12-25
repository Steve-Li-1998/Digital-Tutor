import { existsSync, readFileSync } from 'node:fs'
import type { StoreEmbedder, StoreVector } from '../shared/types'
import { unitText, type Finder, type Unit } from './qa'
import { addVectors, archiveStore, dropVectors, loadVectors, saveVectorSets, type StoredVectors } from './store'

// The vectors a search by meaning compares. They are worked out from the questions and answers and can be worked
// out again at any time: nothing of the conversation depends on them. They have a table of their own in the
// document's database, a row for each, by the id of the line it was made from: one whose line is deleted goes
// with it, and one that is missing is simply worked out. Writing one touches no message. A document can have
// the vectors of several embedding models, a set for each.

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
 * A vector as the record the database holds it in: at length one, each number as a signed byte, with the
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

/** One set of a document's vectors: those of one embedding model. */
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

  /** Gives up the vectors of lines that are not `there` any more. Answers with how many went. */
  prune(there: ReadonlySet<string>): number {
    let gone = 0
    for (const of of [...this.stored.keys()]) {
      if (there.has(of)) continue
      this.stored.delete(of)
      this.read.delete(of)
      gone++
    }
    return gone
  }
}

/** Where a document's vectors were kept before the database: a file of their own, within the folder kept for the document. */
export const LEGACY_VECTOR_FILE = 'embeddings.jsonl'

const VECTOR_VERSION = 1

/**
 * What such a file holds: a first line that names the sets, then a line for every vector. One that cannot be
 * read, or is of a later format, counts as empty.
 */
export function readVectorFile(path: string): StoredVectors {
  const none: StoredVectors = { embedders: [], declined: null, vectors: [] }
  if (!existsSync(path)) return none
  const read: StoredVectors = { embedders: [], declined: null, vectors: [] }
  for (const text of readFileSync(path, 'utf8').split('\n')) {
    if (!text.trim()) continue
    let parsed: { type?: unknown; version?: unknown; embedders?: unknown; declined?: { profileId?: unknown; model?: unknown } | null; of?: unknown; set?: unknown; vector?: unknown; scale?: unknown }
    try {
      parsed = JSON.parse(text) ?? {}
    } catch {
      // A write that was cut off.
      continue
    }
    if (parsed.type === 'header') {
      if (parsed.version !== VECTOR_VERSION || !Array.isArray(parsed.embedders)) return none
      read.embedders = (parsed.embedders as unknown[]).filter(
        (v): v is StoreEmbedder => typeof v === 'object' && v !== null && ['key', 'profileId', 'profile', 'model'].every((name) => typeof (v as Record<string, unknown>)[name] === 'string'),
      )
      const declined = parsed.declined
      read.declined = typeof declined?.profileId === 'string' && typeof declined.model === 'string' ? { profileId: declined.profileId, model: declined.model } : null
    } else if (parsed.type === 'vector' && typeof parsed.of === 'string' && typeof parsed.set === 'string' && typeof parsed.vector === 'string' && typeof parsed.scale === 'number') {
      read.vectors.push({ type: 'vector', of: parsed.of, set: parsed.set, vector: parsed.vector, scale: parsed.scale })
    }
  }
  const sets = new Set(read.embedders.map((e) => e.key))
  return { ...read, vectors: read.vectors.filter((v) => sets.has(v.set)) }
}

/**
 * Takes the vectors of a file of their own into the database, and moves the file to the folder `old` beside it. Those whose lines the database does not hold are not taken. Does nothing
 * when there is no such file, or the database has no context to keep them with.
 */
export function importVectorFile(path: string, database: string): void {
  if (!existsSync(path)) return
  const { embedders, declined, vectors } = readVectorFile(path)
  saveVectorSets(database, embedders, declined)
  addVectors(database, vectors)
  archiveStore(path)
}

/**
 * The vectors of one document, in its database: a table names the sets, another holds the vectors. Read once;
 * what is worked out since is written as it comes.
 */
export class VectorFile {
  /** The embedding models there are sets of, oldest first. */
  embedders: StoreEmbedder[] = []
  declined: { profileId: string; model: string } | null = null
  private readonly sets = new Map<string, Vectors>()

  constructor(private readonly path: string) {
    const { embedders, declined, vectors } = loadVectors(path)
    this.embedders = embedders
    this.declined = declined
    const found = new Map<string, Map<string, StoreVector>>()
    for (const vector of vectors) {
      let set = found.get(vector.set)
      if (!set) found.set(vector.set, (set = new Map()))
      set.set(vector.of, vector)
    }
    for (const embedder of this.embedders) this.sets.set(embedder.key, new Vectors(embedder.key, found.get(embedder.key)))
  }

  /** The vectors of one set. */
  set(key: string): Vectors | undefined {
    return this.sets.get(key)
  }

  /** A key no set has. */
  newKey(): string {
    for (let n = 1; ; n++) if (!this.sets.has(`e${n}`)) return `e${n}`
  }

  /** Notes which sets there are, and which model was declined. */
  private save(): void {
    saveVectorSets(this.path, this.embedders, this.declined)
  }

  /** Keeps vectors. Their set has been begun. */
  append(records: StoreVector[]): void {
    addVectors(this.path, records)
  }

  /** Begins a set for an embedding model. Throws when it cannot be noted; nothing is begun then. */
  begin(embedder: StoreEmbedder, vectors = new Vectors(embedder.key)): Vectors {
    const before = this.embedders
    this.embedders = [...before, { key: embedder.key, profileId: embedder.profileId, profile: embedder.profile, model: embedder.model }]
    this.sets.set(embedder.key, vectors)
    try {
      this.save()
    } catch (error) {
      this.embedders = before
      this.sets.delete(embedder.key)
      throw error
    }
    return vectors
  }

  /** Deletes a set with its vectors. Throws when that cannot be written; the set stays then. */
  remove(key: string): void {
    const before = this.embedders
    const vectors = this.sets.get(key)
    if (!vectors) return
    this.embedders = before.filter((e) => e.key !== key)
    this.sets.delete(key)
    try {
      this.save()
      dropVectors(this.path, key)
    } catch (error) {
      this.embedders = before
      this.sets.set(key, vectors)
      throw error
    }
  }

  /** Notes the embedding model the reader did not want a set of. */
  decline(model: { profileId: string; model: string }): void {
    const before = this.declined
    this.declined = { profileId: model.profileId, model: model.model }
    try {
      this.save()
    } catch (error) {
      this.declined = before
      throw error
    }
  }

  /** Forgets the vectors whose lines are not `there` any more. In the database they went with their lines. */
  prune(there: ReadonlySet<string>): void {
    for (const vectors of this.sets.values()) vectors.prune(there)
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
