import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { basename } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import type {
  Effort, ReplyUsage,
  ApiResult, CacheSettings, DocState, ImageAttachment, OpenResult, OpenStatus, PageView, QaView, Question, Source, StoreInfo, StoreLine, StoreSegment, StreamEvent, SummaryState,
  NotesChange, PartKind, SegmentState, StoreEmbedder, SummarySettings, VectorNotices, VectorSets,
} from '../shared/types'
import { LESSON_PAGE, fitConcurrency } from '../shared/types'
import { TTL_MS } from '../shared/cache'
import { hasNativeFetch, hasNativeSearch, type Backend, type NativeWeb } from './backend'
import { actionOf, classifyError, errorForModel, isAssistant, isStaleThinking, keepable, questionContent, toDisplay, type FailureCode } from './claude'
import { t } from './i18n'
import type { LessonHost } from './lesson'
import { Stopped, Unsendable, replyOf } from './replies'
import {
  ASKED_TOOL, NOTES_CLOSED, NOTES_REFUSED, NOTES_TOO_LONG, NOTES_TOOL, TOO_MANY_TOOLS, TIME_TOOL, describeTime, localZone, timeTag,
  FAILED_NOTE, MORE_ASKED, STOPPED_NOTE, STOPPED_TOOL, MAX_TOOL_ROUNDS, SUMMARY_INTRO, isFetchTool, isSearchTool, VIEW_PAGE_TOOL, carriedNote, DEFAULT_LANGUAGE, fillSystemPrompt, fillPagePrompt, fillSummaryPrompt, toolsFor,
  LONE_SUMMARY_SYSTEM, loneSummaryPrompt,
} from './config'
import { urlKey } from '../shared/citations'
import { formatHits, formatPage, sourcesIn, type SearchHit } from './sources'
import { MAX_NOTES_READ, NotesTooLong, mergeSave, notesPathFor, readNotes, writeNotes } from './notes'
import { appendTo, applyPatch } from './notesPatch'
import { LEGACY_VECTOR_FILE, VectorFile, Vectors, byEmbeddings, embedMissing, importVectorFile, type Embedder, type VectorPlace } from './embeddings'
import { fileFor } from './files'
import { SIFT_FACTOR, askedPages, byKeywords, find, formatFound, formatRead, limitOf, sift, unitsOf, type AskOnce, type Unit } from './qa'
import {
  DB_SINCE, STORE_VERSION, Store, UnversionedStore, archiveStore, brokenOff, canUpgrade, chainTo, emptyStore, upgradeDatabase, legacyPathFor, loadLegacy, newLine, roleOf, stepsBefore, storePathFor, threadOf, upgradeStore, writeStub,
  partsOf, trunkReplies, type LoadedStore,
} from './store'

type Emit = (event: StreamEvent) => void

/** Renders a page of the open PDF as a JPEG (base64), or resolves with null when it cannot. */
export type PageRenderer = (page: number) => Promise<string | null>

/** Hands over what the reader wrote for a page while its answer is being worked on. It is then no longer waiting. */
export type TakeWaiting = (page: number) => Promise<Question[]>

/** Asks the reader whether the model may change the notes. Resolves with false once `signal` aborts. */
export type ApproveNotes = (page: number, change: NotesChange, signal: AbortSignal) => Promise<boolean>

/** Whether a line is a question of the reader's. Every other line of a thread is part of a reply. */
const isQuestion = (line: StoreLine): boolean => roleOf(line) === 'user' && !line.meta.step

/** Where a page goes that is explained after pages behind it were: ahead of the message the next page was asked with. */
type Place = { next: StoreLine }

/**
 * What goes to the model for one request: the messages, the system prompt first, and the segment they are of.
 * A segment is sent as it was before, which is what the cache holds. The thinking in it is accepted until
 * something in it changes, or it holds a page that was written elsewhere: not every API minds, and one that
 * refuses a request for its thinking is asked to drop such thinking (`dropStale`) only once the reader agreed,
 * for that segment. `segment` is null where the PDF is not cut into segments and all of it is one conversation.
 */
type Sent = { lines: StoreLine[]; dropStale: boolean; segment: StoreSegment | null }

type Content = { content?: unknown }

/** The pieces of a message's content with what each is. Empty when the content is not a list. */
const pieces = (line: StoreLine): Array<{ block: unknown; kind: PartKind }> => {
  const content = (line.raw as Content).content
  const parts = partsOf(line)
  return Array.isArray(content) ? content.map((block: unknown, i) => ({ block, kind: parts[i] ?? 'own' })) : []
}

/** Gives a message other pieces. What each is goes with it, so the two never say different things. */
function setPieces(line: StoreLine, to: Array<{ block: unknown; kind: PartKind }>): void {
  line.raw = { ...(line.raw as object), content: to.map((p) => p.block) }
  line.meta.parts = to.map((p) => p.kind)
}

/** The longest any API keeps what it cached: a segment nobody used for that long is in no cache any more. */
const LONGEST_TTL_MS = Math.max(...Object.values(TTL_MS))

/** Called with the token counts of every completed request. */
export type UsageSink = (model: string, usage: ReplyUsage) => void

/**
 * The settings a session generates with, read fresh for every request. The
 * model can change between requests: a new model simply goes on where the one
 * before left off, and each reply records which model wrote it.
 */
export interface RunConfig {
  /** Name of the API profile in use, recorded with every reply. */
  profile: string
  model: string
  /** Null: send no effort and let the model use its default. */
  effort: Effort | null
  systemPrompt: string
  pagePrompt: string
  /** What `{language}` in the two prompts stands for. Left out: the default language. */
  language?: string
  cache: CacheSettings
  /** How many requests that do not wait for one another are sent at the same time. Left out: the usual number. */
  concurrency?: number
  summary: SummarySettings
  web: WebTools
  /** The embedding models the questions and answers can be searched with. Left out: they are searched by their words. */
  lookup?: Lookup
  /** The clock messages are stamped with; the computer's own when left out. */
  now?: () => Date
}

/**
 * The embedding models a search by meaning can use. A document goes on with the model its vectors were made
 * with, whatever is chosen in the settings since: vectors of two models cannot be compared.
 */
export interface Lookup {
  /** The profile and embedding model chosen in the settings. Null: none, and nothing is searched by meaning. */
  current: { profileId: string; profile: string; model: string } | null
  /** The embedding model of a profile. Null when the profile is gone or its endpoint has no such models. */
  open(profileId: string, model: string): Embedder | null
  /** The most places one search answers with, however it is done. Left out: the usual limit. */
  maxResults?: number
  /** Asks the model that says which of the places found are about the query. Left out or null: all of them go back. */
  sift?: AskOnce | null
}

/**
 * The tools that reach the internet, as far as the reader switched them on. Each resolves with what it
 * found and rejects with a message for the model.
 */
export interface WebTools {
  /** `count`: how many results the model asked for, if it said. */
  search: ((query: string, count: number | null, signal: AbortSignal) => Promise<SearchHit[]>) | null
  fetch: ((url: string, signal: AbortSignal) => Promise<{ url: string; text: string }>) | null
  /** Use the API's own search (and page reader) where the API has one, in place of the app's. */
  native?: boolean
}

/** Whether the model already called `tool` somewhere in a conversation. */
function usesTool(chain: StoreLine[], tool: string): boolean {
  return chain.some((line) => roleOf(line) === 'assistant' && replyOf(line).calls.some((call) => call.name === tool))
}

/** One open PDF and its context file. */
export class Session {
  /** What the context says of itself as a whole. Null while there is none yet. */
  private info: StoreInfo | null = null
  /** The format of what was read: of the database, or of a file of lines from before it. 0 where there is neither. */
  private version = 0
  /** The database, once there is one. A context of a format before it is only read, and has none. */
  private store: Store | null = null
  private closed = false
  private lines: StoreLine[] = []
  /** The segments there are, oldest first. */
  private segments: StoreSegment[] = []
  /** For each page with questions: the id its thread currently ends at. */
  private heads = new Map<number, string>()
  private status: OpenStatus = 'new'
  private generating = false
  /** The page being written, while one is. */
  private writing: number | null = null
  /** Pages the reader wants left out of generation. One that is explained after all is taken off. */
  private skipped = new Set<number>()
  private asking = false
  /** Settles when the question being answered is done with. */
  private answering: Promise<unknown> = Promise.resolve()
  /** The pages explained since the document was opened: one of them that lacks its summary gets it where it stands. */
  private recent = new Set<number>()
  /** The summaries being written, while they are: there is one such run at a time, and whoever asks meanwhile gets this one. */
  private filling: Promise<ApiResult<true>> | null = null
  /** How many pages the summaries being written began with, when they catch up on pages left without one. Else 0. */
  private fillTotal = 0
  /** Called with every summary that is kept: by the questions that wait for the summaries of the pages before theirs. */
  private readonly summaryWatchers = new Set<() => void>()
  /** Tells the window how things stand with the summaries, whenever that changes. */
  tellSummaries: (state: SummaryState) => void = () => {}
  /**
   * When this session last sent a request that read a segment without leaving a message there (one for a
   * summary): by the segment's id, and by its id with the page (`id:page`).
   */
  private touched = new Map<string, number>()
  /** What the API counted for a request it was asked the size of, by a digest of that request (see `rewriteTokens`). */
  private readonly counted = new Map<string, number>()
  private readonly aborter = new AbortController()
  /**
   * The API refused a request over stale thinking, and the reader has not decided yet: one of a segment, by
   * its id, or one outside the segments.
   */
  private refused: string | null = null
    /** Stops only the question being answered right now; generation of pages is not affected. */
  private askAborter = new AbortController()
  /** Page count of the PDF, known from the header or from the first page generated. */
  private totalPages = 0

  private constructor(
    readonly pdfPath: string,
    private readonly storePath: string,
    private readonly sha256: string,
    private readonly config: () => RunConfig,
    private readonly onUsage: UsageSink,
    private readonly renderPage: PageRenderer,
    /** Told the new text whenever the model changed the notes. */
    private readonly onNotes: (text: string) => void,
    private readonly takeWaiting: TakeWaiting,
    private readonly approveNotes: ApproveNotes,
  ) {}

  /** The time messages are stamped with. */
  private now(): Date {
    return this.config().now?.() ?? new Date()
  }

  /** A new message, made at the time the session goes by. */
  private line(parent: string | null, lane: Parameters<typeof newLine>[1], page: number | null, raw: unknown): StoreLine {
    return { ...newLine(parent, lane, page, raw), at: this.now().toISOString() }
  }

  private get notesPath(): string {
    return notesPathFor(this.pdfPath)
  }

  /** The vectors of this document's questions and answers, in a table of the database. Read whenever the context is. */
  private vectorFile!: VectorFile
  /** Settles when the vectors being worked out are there. */
  private indexing: Promise<unknown> = Promise.resolve()

  /** The embedding models this document has vectors of, oldest first. */
  private get embedders(): StoreEmbedder[] {
    return this.vectorFile.embedders
  }

  /**
   * The set searches go by: that of the embedding model chosen in the settings when the document has one,
   * and else the newest whose model can still be asked. Null when nothing is searched by meaning, or none
   * of the sets can be used.
   */
  private setInUse(lookup: Lookup | undefined): StoreEmbedder | null {
    const current = lookup?.current
    if (!lookup || !current) return null
    const usable = this.embedders.filter((e) => lookup.open(e.profileId, e.model))
    return usable.find((e) => e.profileId === current.profileId && e.model === current.model) ?? usable.at(-1) ?? null
  }

  /**
   * The embedding model this document is searched with, and where its vectors go. A document without any
   * vectors begins a set with the model chosen in the settings; one whose sets can no longer be asked waits
   * for the reader to say so. Null when nothing is to be searched by meaning, or the file cannot take
   * vectors now.
   */
  private searching(): { embedder: Embedder; place: VectorPlace } | null {
    const lookup = this.config().lookup
    if (!lookup?.current || this.readonly) return null
    const file = this.vectorFile
    const set = this.setInUse(lookup)
    if (set) {
      const embedder = lookup.open(set.profileId, set.model)
      const vectors = file.set(set.key)
      if (!embedder || !vectors) return null
      return {
        embedder,
        place: {
          vectors,
          write: (records) => {
            // The document was started over, or the set deleted, while these were worked out.
            if (file !== this.vectorFile || file.set(set.key) !== vectors) throw new Error('The vectors were given up meanwhile.')
            file.append(records)
          },
        },
      }
    }
    if (this.embedders.length) return null
    const embedder = lookup.open(lookup.current.profileId, lookup.current.model)
    if (!embedder) return null
    // The set is begun with its first vectors: until then the file says nothing of it.
    const begun: StoreEmbedder = { key: file.newKey(), ...lookup.current }
    const vectors = new Vectors(begun.key)
    return {
      embedder,
      place: {
        vectors,
        write: (records) => {
          if (file !== this.vectorFile) throw new Error('The vectors were given up meanwhile.')
          if (file.set(begun.key) !== vectors) {
            if (file.embedders.length) throw new Error('Another set of vectors was begun meanwhile.')
            file.begin(begun, vectors)
          }
          file.append(records)
        },
      },
    }
  }

  /** Vectors go with the lines they were made from: those whose lines were deleted are given up. */
  private pruneVectors(): void {
    this.vectorFile.prune(new Set(this.lines.map((line) => line.id)))
  }

  /**
   * What there is to tell the reader of this document's vectors. `lostEmbedder`: it has sets, and none of
   * their models can be asked any more; names the newest. `otherEmbedder`: the settings name a model it has no
   * set of, while it goes on with another, and the reader has not been asked about that model yet.
   */
  vectorNotices(): VectorNotices {
    const lookup = this.config().lookup
    const current = lookup?.current
    const newest = this.embedders.at(-1)
    if (!lookup || !current || !newest) return { lostEmbedder: null, otherEmbedder: null }
    const inUse = this.setInUse(lookup)
    if (!inUse) return { lostEmbedder: { profile: newest.profile, model: newest.model }, otherEmbedder: null }
    const declined = this.vectorFile.declined
    const asked = declined?.profileId === current.profileId && declined.model === current.model
    const mine = inUse.profileId === current.profileId && inUse.model === current.model
    if (mine || asked || this.readonly) return { lostEmbedder: null, otherEmbedder: null }
    return { lostEmbedder: null, otherEmbedder: { has: { profile: inUse.profile, model: inUse.model }, chosen: { profile: current.profile, model: current.model } } }
  }

  /**
   * The reader's no to a set of the embedding model chosen in the settings: noted in the file, so that they
   * are not asked about that model again. The document goes on with the set it has.
   */
  keepVectors(): ApiResult<DocState> {
    const current = this.config().lookup?.current
    const problem = this.unwritable()
    if (problem) return problem
    try {
      if (current) this.vectorFile.decline(current)
    } catch (error) {
      return this.unwritten(error)
    }
    return { ok: true, value: this.state() }
  }

  /**
   * Works out, behind everything else, the vectors of the questions and answers that have none yet. One that
   * cannot be worked out now is tried again with the next answer, or when something is looked for.
   */
  private indexAsked(): void {
    this.indexing = this.indexing
      .then(() => {
        const searching = this.searching()
        return searching ? embedMissing(searching.embedder, searching.place, unitsOf('', this.lines), this.aborter.signal) : undefined
      })
      .catch(() => {})
  }

  /**
   * Sees to it that the set of vectors in use holds all that was asked: called when the document is opened and
   * when the settings change. Does nothing when no embedding model is chosen or nothing is missing.
   */
  syncVectors(): void {
    this.indexAsked()
  }

  private unwritable(): { ok: false; code: 'error'; message: string } | null {
    return this.readonly ? { ok: false, code: 'error', message: t('这份讲解是只读的。') } : null
  }

  private unwritten(error: unknown): { ok: false; code: 'error'; message: string } {
    return { ok: false, code: 'error', message: t('没能写入课件的向量：{detail}', { detail: error instanceof Error ? error.message : String(error) }) }
  }

  /**
   * Begins a set of vectors with the embedding model chosen in the settings, when the document has none of
   * that model, and works the vectors out. The sets there are stay.
   */
  renewVectors(): ApiResult<DocState> {
    const current = this.config().lookup?.current
    const problem = this.unwritable()
    if (problem) return problem
    if (!current) return { ok: false, code: 'error', message: t('设置里还没有选嵌入模型。') }
    try {
      if (!this.embedders.some((e) => e.profileId === current.profileId && e.model === current.model)) this.vectorFile.begin({ key: this.vectorFile.newKey(), ...current })
    } catch (error) {
      return this.unwritten(error)
    }
    this.indexAsked()
    return { ok: true, value: this.state() }
  }

  /** The sets of vectors this document has, as the settings show them. */
  vectorSets(): VectorSets {
    const lookup = this.config().lookup
    const current = lookup?.current ?? null
    const units = unitsOf('', this.lines)
    const inUse = this.setInUse(lookup)
    return {
      chosen: current ? { profile: current.profile, model: current.model } : null,
      sets: this.embedders.map((e) => ({
        key: e.key,
        profile: e.profile,
        model: e.model,
        count: units.filter((u) => this.vectorFile.set(e.key)?.has(u.id)).length,
        total: units.length,
        usable: Boolean(lookup?.open(e.profileId, e.model)),
        inUse: inUse?.key === e.key,
        chosen: current !== null && e.profileId === current.profileId && e.model === current.model,
      })),
    }
  }

  /** Deletes one set of vectors. */
  removeVectors(key: string): ApiResult<VectorSets> {
    const problem = this.unwritable()
    if (problem) return problem
    try {
      this.vectorFile.remove(key)
    } catch (error) {
      return this.unwritten(error)
    }
    return { ok: true, value: this.vectorSets() }
  }

  /**
   * Answers a call of the tool for what was asked under the pages: a stretch of one page's questions and
   * answers, or the places that fit a query. Those are found by meaning when there is an embedding model,
   * and by their words when there is none or it fails.
   */
  private async lookUp(call: { id: string; input: unknown }, signal: AbortSignal): Promise<Anthropic.ToolResultBlockParam> {
    const input = (call.input ?? {}) as { query?: unknown; count?: unknown; page?: unknown; offset?: unknown; length?: unknown }
    const fail = (content: string): Anthropic.ToolResultBlockParam => ({ type: 'tool_result', tool_use_id: call.id, is_error: true, content })
    const number = (value: unknown): number | undefined => (value != null && Number.isFinite(Number(value)) ? Number(value) : undefined)
    const page = number(input.page)
    if (page !== undefined && (!Number.isInteger(page) || page < 1)) return fail('The page number must be a whole number, counting from 1.')
    const query = typeof input.query === 'string' ? input.query.trim() : ''
    if (!query) {
      if (page === undefined) return fail('Give a query (to search) or a page (to read the questions and answers under it).')
      return { type: 'tool_result', tool_use_id: call.id, content: formatRead(this.lines, page, number(input.offset), number(input.length)) }
    }
    // One source for now: the document that is open. A search across documents hands over the units of each.
    const units = unitsOf('', this.lines, page)
    const searching = this.searching()
    const lookup = this.config().lookup
    const limit = limitOf(number(input.count), lookup?.maxResults)
    // With a model to sift them, more places are found than wanted, so that it has something to choose from.
    const looked = lookup?.sift ? limit * SIFT_FACTOR : limit
    let found: Unit[] | null = null
    let note = ''
    if (searching && units.length) {
      try {
        // Vectors may be on their way already. The reader can stop the answer while they are.
        await Promise.race([this.indexing, new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))])
        if (signal.aborted) return fail(STOPPED_TOOL)
        found = await find(byEmbeddings(searching.embedder, () => searching.place), query, units, signal, looked)
      } catch (error) {
        if (signal.aborted) return fail(STOPPED_TOOL)
        note = `\n\n(The search by meaning did not work: ${errorForModel(error)}. The places above were found by keywords.)`
      }
    }
    found ??= await find(byKeywords, query, units, signal, looked)
    if (lookup?.sift && found.length) {
      try {
        found = await sift(lookup.sift, query, found, signal)
      } catch (error) {
        if (signal.aborted) return fail(STOPPED_TOOL)
        // Better too much than nothing: the model is told that it has to judge these itself.
        note += `\n\n(These results could not be sifted: ${errorForModel(error)}. Some of them may have nothing to do with the query.)`
      }
    }
    found = found.slice(0, limit)
    return { type: 'tool_result', tool_use_id: call.id, content: formatFound(found, askedPages(this.lines), page) + note }
  }

  static open(
    pdfPath: string,
    config: () => RunConfig,
    onUsage: UsageSink = () => {},
    renderPage: PageRenderer = async () => null,
    onNotes: (text: string) => void = () => {},
    takeWaiting: TakeWaiting = async () => [],
    approveNotes: ApproveNotes = async () => false,
  ): { session: Session; result: OpenResult } {
    const data = readFileSync(pdfPath)
    const sha256 = createHash('sha256').update(data).digest('hex')
    const session = new Session(pdfPath, storePathFor(pdfPath), sha256, config, onUsage, renderPage, onNotes, takeWaiting, approveNotes)
    session.load()
    // With an embedding model chosen, what was asked earlier is brought up to date as soon as the document is open.
    session.syncVectors()
    return { session, result: { state: session.state(), pdfData: new Uint8Array(data), paused: false, notes: readNotes(session.notesPath) } }
  }

  private load(): void {
    this.store = null
    this.vectorFile = new VectorFile(this.storePath)
    let loaded: LoadedStore = emptyStore()
    if (existsSync(this.storePath)) {
      this.store = new Store(this.storePath)
      try {
        loaded = this.store.load()
      } catch (error) {
        if (error instanceof UnversionedStore) throw new Error(t('这份课件的记录数据库是开发中的测试版本留下的，这个版本读不了。请删除它后重新打开：{path}', { path: this.storePath }))
        throw error
      }
    }
    // A database can be there without a context: it holds the translation of a PDF nothing was explained of yet.
    if (!loaded.info) {
      // From before the database: shown as it is, and written nowhere until the reader has it converted.
      const legacy = loadLegacy(legacyPathFor(this.pdfPath))
      if (legacy.header && legacy.header.version < DB_SINCE) {
        const { type: _type, provider: _provider, request: _request, version, ...header } = legacy.header
        loaded = { version, info: { ...header, dropStaleOutside: false, skipped: [...legacy.skipped] }, lines: legacy.lines, heads: legacy.heads, segments: [] }
      }
    }
    this.take(loaded)
    // What ran out while the document was closed is given up here, and in the database with the next thing written.
    this.purge()
    this.recent = new Set()
    this.touched = new Map()
    this.refused = null
    this.version = loaded.version
    const info = this.info
    // A database of another format is not written, whether or not anything was explained in it yet.
    if (this.version > STORE_VERSION) this.status = 'newer'
    else if (this.version >= DB_SINCE && this.version < STORE_VERSION) this.status = 'older'
    else if (!info) this.status = 'new'
    else if (this.version < STORE_VERSION) this.status = 'older'
    else if (info.pdf.sha256 !== this.sha256) this.status = 'pdf-changed'
    else this.status = 'ok'
  }

  private take({ info, lines, heads, segments }: LoadedStore): void {
    this.info = info
    this.lines = lines
    this.heads = heads
    this.segments = segments
    this.skipped = new Set(info?.skipped ?? [])
    this.totalPages = info?.pdf.pages || this.totalPages
  }

  /** Writes what is here to the database, which is made with the first thing there is to write. */
  private persist(): void {
    if (!this.info) return
    if (this.closed || this.readonly) throw new Error(t('这份讲解是只读的。'))
    this.info.skipped = [...this.skipped].sort((a, b) => a - b)
    const began = !this.store?.hasInfo
    if (this.store) this.store.save(this.info, this.lines, this.heads, this.segments)
    else {
      const store = new Store(this.storePath)
      try {
        store.save(this.info, this.lines, this.heads, this.segments)
      } catch (error) {
        // Nothing is left behind of a database that could not be begun. Something else may stand in its place.
        try {
          rmSync(this.storePath, { force: true })
        } catch {
          // Not a file of ours.
        }
        throw error
      }
      this.store = store
    }
    if (!began) return
    try {
      writeStub(this.pdfPath, this.info)
    } catch {
      // Only there for apps from before the database.
    }
  }

  /** Writes what is here. Should the database not take it, what is here becomes what the database holds again. */
  private write(): void {
    try {
      this.persist()
    } catch (error) {
      this.restore()
      throw error
    }
  }

  private restore(): void {
    if (this.closed || this.readonly) return
    const total = this.totalPages
    this.take(this.store ? this.store.load() : emptyStore())
    this.totalPages = this.info?.pdf.pages || total
    if (!this.info) this.status = 'new'
  }

  /** A context made for another version of the PDF, or by another version of the app, can be read but not continued. */
  private get readonly(): boolean {
    return this.status === 'pdf-changed' || this.status === 'newer' || this.status === 'older'
  }

  state(): DocState {
    const trunk: PageView[] = trunkReplies(this.lines).map((line) => ({ page: line.meta.page ?? 0, ...this.display(line) }))
    const branches: Record<number, QaView[]> = {}
    for (const page of this.heads.keys()) {
      const thread = this.thread(page)
      if (thread.length) branches[page] = thread
    }
    const { lostEmbedder, otherEmbedder } = this.vectorNotices()
    const lost = { ...(lostEmbedder ? { lostEmbedder } : {}), ...(otherEmbedder ? { otherEmbedder } : {}) }
    return {
      pdfPath: this.pdfPath,
      name: basename(this.pdfPath),
      storePath: this.storePath,
      status: this.status,
      ...(this.status === 'older' ? { convertible: canUpgrade(this.version) } : {}),
      model: this.config().model,
      trunk,
      skipped: [...this.skipped],
      branches,
      ...lost,
      summaries: this.summaryState(),
    }
  }

  /** The page's question thread as the interface shows it. */
  private thread(page: number): QaView[] {
    // An answer during which the model used tools is several messages, shown as one. It need not have an end:
    // the reader can have stopped it, or asked more while it was being worked on.
    const thread = threadOf(this.lines, this.heads.get(page))
    const shown = thread.filter((l, i) => isQuestion(l) || i === thread.length - 1 || isQuestion(thread[i + 1]))
    return shown.map((last) => {
      const line = isQuestion(last) ? last : this.replyEnd(this.replyStart(last))
      const view: QaView = isQuestion(line) || isAssistant(line)
        ? { id: line.id, role: isAssistant(line) ? 'assistant' : 'user', ...this.display(line) }
        : { id: line.id, role: 'assistant', thinking: '', text: '', at: line.at }
      if (brokenOff(last)) view.stopped = true
      if (last.meta.failed) view.failed = last.meta.failed
      const versions = this.versionsOf(line)
      if (versions.length > 1) view.versions = { index: versions.indexOf(line) + 1, count: versions.length }
      return view
    })
  }

  /**
   * The versions of a thread message, oldest first: the answers written to the
   * same question, or the questions asked at the same place in the thread.
   */
  private versionsOf(line: StoreLine): StoreLine[] {
    const first = this.replyStart(line)
    return this.lines
      .filter((l) => l.parent === first.parent && l.meta.lane === 'branch' && l.meta.page === line.meta.page && isQuestion(l) === isQuestion(line))
      .map((l) => this.replyEnd(l))
  }

  /** A reply as the interface shows it: its last message, with the page-viewing messages before it folded in. */
  private display(line: StoreLine): ReturnType<typeof toDisplay> {
    const results = line.meta.step ? this.lines.find((l) => l.parent === line.id && l.meta.step && !isAssistant(l)) : undefined
    const view = toDisplay(line, stepsBefore(this.lines, line), results)
    // A cache entry lives from the start of the request that used it, not from the end of the reply. A reply
    // from before that was noted goes by the time of the message its request ended with (the page or question,
    // or what the tools handed back).
    if (view.cache) view.cache.at = line.meta.sent ?? this.lines.find((l) => l.id === line.parent)?.at ?? view.cache.at
    if (isAssistant(line)) {
      const cited = this.linked(view.text, line)
      if (cited.length) view.sources = cited
    }
    return view
  }

  /**
   * The sources a reply links to: pages some search in this file really came across. Those of the reply's own
   * search come first, since they say what was cited. A link to anything else is only what the model wrote.
   */
  private linked(text: string, line: StoreLine): Source[] {
    const links = new Set([...text.matchAll(/\]\(<?(https?:[^\s>]+?)>?\)/g)].map((match) => urlKey(match[1])))
    if (links.size === 0) return []
    const known = new Map<string, Source>()
    const own = [...stepsBefore(this.lines, line), line].filter(isAssistant).flatMap((l) => replyOf(l).sources)
    for (const { title, url, quotes } of [...own, ...this.foundOnline()]) {
      const key = urlKey(url)
      if (links.has(key) && !known.has(key)) known.set(key, { title, url, ...(quotes ? { quotes } : {}) })
    }
    return [...known.values()]
  }

  private online: { key: string; sources: Source[] } | null = null

  /** Every page a search in this file came across, or that was read. Kept until the file has other lines. */
  private foundOnline(): Source[] {
    const key = `${this.lines.length}:${this.lines.at(-1)?.id ?? ''}`
    if (this.online?.key !== key) {
      // What was quoted from a page belongs to the reply that quoted it.
      const native = this.lines.filter(isAssistant).flatMap((l) => replyOf(l).sources.map(({ title, url }) => ({ title, url })))
      this.online = { key, sources: [...sourcesIn(this.lines), ...native] }
    }
    return this.online.sources
  }

  /** The first message of the reply `line` is part of. */
  private replyStart(line: StoreLine): StoreLine {
    // A question can follow on the tools of a reply that was still being worked on. It is not part of it.
    if (isQuestion(line)) return line
    return stepsBefore(this.lines, line)[0] ?? line
  }

  /** The last message of the model's in the reply that starts at `line`: the one the reply is shown as. */
  private replyEnd(line: StoreLine): StoreLine {
    let current = line
    let said = line
    while (current.meta.step) {
      const next = this.lines.find((l) => l.parent === current.id && !isQuestion(l))
      if (!next) break
      current = next
      if (isAssistant(next)) said = next
    }
    return said
  }

  /** Where the thread ends when it goes through `line`: follows the newest continuation down to its last message. */
  private leafUnder(line: StoreLine): StoreLine {
    let current = line
    for (;;) {
      const next = this.lines.filter((l) => l.parent === current.id && l.meta.lane === 'branch')
      if (next.length === 0) return current
      current = next[next.length - 1]
    }
  }

  /** Ends whatever is being written. Resolves once an answer is stored as far as it got. */
  async close(): Promise<void> {
    this.aborter.abort()
    await this.answering
    this.closed = true
  }

  /**
   * Stops the answer being written. The question and what there is of the answer are kept, so that what is
   * asked next can refer to them.
   */
  stopAnswer(): void {
    this.askAborter.abort()
  }

  /**
   * Brings a context of an earlier format to the one this app writes, when the reader asks for it. The
   * file as it was is kept in a folder beside it. Throws when it cannot be done: the file is as it was then.
   */
  convert(): DocState {
    // A database of an earlier format is brought to this one where it stands.
    if (this.status === 'older' && this.version >= DB_SINCE) upgradeDatabase(this.storePath)
    // A file of lines becomes a database. What was asked had its vectors in a file of their own then: they are taken along.
    else if (this.status === 'older' && upgradeStore(this.pdfPath)) importVectorFile(fileFor(this.pdfPath, LEGACY_VECTOR_FILE), this.storePath)
    this.load()
    return this.state()
  }

  reset(): DocState {
    this.store = null
    archiveStore(this.storePath)
    const legacy = legacyPathFor(this.pdfPath)
    const header = loadLegacy(legacy).header
    // A context from before the database is kept like any other; what only points to the database goes with it.
    if (header && header.version < DB_SINCE) archiveStore(legacy)
    else rmSync(legacy, { force: true })
    this.load()
    // What was asked is gone from here, and its vectors with it.
    this.pruneVectors()
    return this.state()
  }

  /** What a context that has nothing in it yet says of itself. Written with the first thing there is to keep. */
  private newInfo(pages: number): StoreInfo {
    return {
      pdf: { sha256: this.sha256, pages },
      createdAt: new Date().toISOString(),
      dropStaleOutside: false,
      skipped: [],
    }
  }

  /** The system prompt as the settings have it now, filled in. Like the tools, it is part of every request and kept nowhere. */
  private systemLine(): StoreLine {
    const { systemPrompt, language } = this.config()
    return newLine(null, 'system', null, { role: 'system', content: fillSystemPrompt(systemPrompt, language ?? DEFAULT_LANGUAGE) })
  }

  /** The messages of one page of the trunk, in order: what it was asked with, the model looking at pages, the explanation. */
  private pageLines(page: number): StoreLine[] {
    return this.lines.filter((l) => l.meta.lane === 'trunk' && l.meta.page === page)
  }

  /** The page a segment lists by the message it was asked with. Null when that message is gone. */
  private pageOfEntry(entry: { line: string }): number | null {
    return this.lines.find((l) => l.id === entry.line)?.meta.page ?? null
  }

  /** The page a segment begins with: the pages before it are what it opens with. 0 for one that lists nothing. */
  private startOf(segment: StoreSegment): number {
    return (segment.pages[0] && this.pageOfEntry(segment.pages[0])) || 0
  }

  /** The segments that hold a page as it was written, oldest first: the one it was explained in, and those begun for it alone since. */
  private holding(page: number): StoreSegment[] {
    const asked = this.pageLines(page)[0]
    return asked ? this.segments.filter((s) => s.pages.some((entry) => entry.full && entry.line === asked.id)) : []
  }

  /** Whether a segment is one of the profile and model in use: a cache is kept for each. */
  private mine(segment: StoreSegment): boolean {
    const { profile, model } = this.config()
    return segment.profile === profile && segment.model === model
  }

  /**
   * When a request last read a segment, or with `page` what that page of it was sent for: the time of the
   * newest message sent there. A request about a page belongs to the newest segment that held the page as it
   * was written when the request was sent, and to the profile and model its reply names. A cache entry lives
   * from the start of the request that used it, and the pages before the one a request was about are not
   * counted as read again by it, though they may have been: rather too little than a cache that is gone.
   */
  private lastSent(segment: StoreSegment, page?: number): number {
    let last = this.touched.get(page === undefined ? segment.id : `${segment.id}:${page}`) ?? 0
    const from = new Date(segment.created).getTime()
    for (const entry of segment.pages) {
      const at = entry.full ? this.pageOfEntry(entry) : null
      if (at === null || (page !== undefined && at !== page)) continue
      // From when the page has a newer segment of this model, what is sent for it is sent there.
      const until = Math.min(...this.holding(at).filter((s) => s.profile === segment.profile && s.model === segment.model && s.created > segment.created).map((s) => new Date(s.created).getTime()))
      const answered = new Set<string>()
      for (const line of this.lines) {
        if (line.meta.page !== at) continue
        // A reply says when its request was sent. One from before that was noted leaves it to the message before
        // it, except another answer to a question, which was asked for without a new message: that goes by when
        // it was kept, some time after its request was sent; near enough, where nothing else is known.
        const again = isAssistant(line) && line.parent !== null && answered.has(line.parent)
        if (isAssistant(line) && line.parent !== null) answered.add(line.parent)
        if (isAssistant(line) && !line.meta.sent && !again) continue
        const sent = new Date(line.meta.sent ?? line.at).getTime()
        const by = isAssistant(line) ? line.meta.by : this.lines.find((l) => l.parent === line.id && isAssistant(l))?.meta.by
        if (sent < from || sent >= until || (by && (by.profile !== segment.profile || by.model !== segment.model))) continue
        last = Math.max(last, sent)
      }
    }
    return last
  }

  /** Notes that a request is about to read a segment for one of its pages, without leaving a message there. */
  private touch(segment: StoreSegment, page: number): void {
    const now = this.now().getTime()
    this.touched.set(segment.id, now)
    this.touched.set(`${segment.id}:${page}`, now)
  }

  /**
   * Whether what was sent of a segment (or, with `page`, for that page of it) can still be in the cache of the
   * model in use. Without caching nothing runs out: a segment is then as good as it was.
   */
  private cached(segment: StoreSegment, page?: number): boolean {
    const { cache } = this.config()
    if (!this.mine(segment)) return false
    return !cache.enabled || this.now().getTime() - this.lastSent(segment, page) < TTL_MS[cache.ttl]
  }

  /**
   * Gives up the segments nothing can be left of in any cache: those of the profile and model in use by the
   * time its cache lasts, those of another by the longest any cache lasts. And those that list no page any more.
   */
  private purge(): void {
    const now = this.now().getTime()
    this.segments = this.segments.filter((segment) => {
      segment.pages = segment.pages.filter((entry) => this.pageOfEntry(entry) !== null)
      if (!segment.pages.length) return false
      return this.mine(segment) ? this.cached(segment) : now - this.lastSent(segment) < LONGEST_TTL_MS
    })
  }

  /** Gives up the segments that begin after `page`: they open with what the pages before them held, and this one has changed. */
  private forget(page: number): void {
    this.segments = this.segments.filter((segment) => this.startOf(segment) <= page)
  }

  /**
   * The segment the next page goes into: the one of the profile and model in use that still takes pages, when
   * something of it can still be in the cache. Null when there is none: the next page begins one. A model that
   * comes back to its segment in time goes on with it, unless pages were explained meanwhile that it does not
   * hold (see `missingFrom`): they would have to be sent in full and written to the cache anew with every one
   * of them, while a segment begun now has them among the summaries it opens with.
   */
  private openSegment(): StoreSegment | null {
    const { summary } = this.config()
    const open = this.segments.filter((s) => !s.closed && this.mine(s)).at(-1)
    if (!open || !this.cached(open)) return null
    return open.pages.length < summary.every && !this.missingFrom(open) ? open : null
  }

  /**
   * The messages as they go to the model: a page's message and a question say, ahead of what they hold, when
   * they were sent, in the local time of where the reader was. That is no part of what is kept of them. It is
   * worked out here from what the reply to the message notes: when its request was sent, and in which time
   * zone. So a message reads the same every time it is sent, wherever that is, which is what the cache and the
   * thinking that follows it go by. A message that is being sent for the first time, or for another answer,
   * has no reply yet: it is stamped with `now`, which the reply then notes. One that never got a reply, because
   * the reader wrote on before there was one, goes by when it was written.
   */
  private stamped(lines: StoreLine[], now: string): StoreLine[] {
    return lines.map((line, i) => {
      if (roleOf(line) !== 'user' || line.meta.step || (line.meta.lane !== 'trunk' && line.meta.lane !== 'branch')) return line
      let reply: StoreLine | undefined
      let open = true
      for (const next of lines.slice(i + 1)) {
        if (isAssistant(next)) reply = next
        // Another message of the reader's came first: this one has no reply of its own.
        if (isAssistant(next) || !next.meta.step) {
          open = false
          break
        }
      }
      const zone = reply?.meta.zone ?? lines.slice(i + 1).find((l) => isAssistant(l) && l.meta.zone)?.meta.zone ?? localZone()
      const at = reply ? (reply.meta.sent ?? line.at) : open ? now : line.at
      const content = (line.raw as Content).content
      const own = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []
      return { ...line, raw: { ...(line.raw as object), content: [{ type: 'text', text: timeTag(new Date(at), zone) }, ...own] } }
    })
  }

  /** A page of the trunk as it is repeated where it was not explained: as it was sent, answered by the text of its explanation. */
  private repeated(reply: StoreLine): StoreLine[] {
    const text = toDisplay(reply).text
    const blocks = pieces(this.stamped([this.askedWith(reply), reply], reply.at)[0])
    if (!blocks.length || !text) return []
    const user = newLine(null, 'carried', reply.meta.page, { role: 'user', content: [] })
    setPieces(user, blocks)
    const answer = newLine(user.id, 'carried', reply.meta.page, { role: 'assistant', content: [{ type: 'text', text }] })
    // Written here as plain text in Anthropic's shape, whichever API the explanation first came from.
    answer.meta.api_type = 'anthropic-messages'
    return [user, answer]
  }

  /**
   * What opens a conversation that begins with page `first`, in place of the pages before it: their summaries,
   * and the last few of them in full, each as it was sent and answered by the text of its explanation. The
   * thinking is left out, since it belongs to the conversation it was written in, and so is whatever the model
   * looked up on the way. Made for each request from what the pages hold, and kept nowhere: when a page before
   * `first` changes, the segments that begin after it are given up (see `forget`).
   */
  private opening(first: number): StoreLine[] {
    const { summary } = this.config()
    if (!summary.enabled) return []
    const before = trunkReplies(this.lines).filter((reply) => (reply.meta.page ?? 0) < first)
    const summarised = before.flatMap((reply) => (reply.summary ? [`Page ${reply.meta.page}: ${reply.summary}`] : []))
    const pages = (summary.keep > 0 ? before.slice(-summary.keep) : []).map((reply) => this.repeated(reply)).filter((lines) => lines.length)
    const note = [
      ...(summarised.length ? [SUMMARY_INTRO, ...summarised] : []),
      ...(pages.length ? [carriedNote(pages[0][0].meta.page ?? 0, pages[pages.length - 1][0].meta.page ?? 0)] : []),
    ].join('\n\n')
    if (!note) return []
    const said = { block: { type: 'text', text: note }, kind: 'summaries' as const }
    if (!pages.length) {
      const user = newLine(null, 'carried', null, { role: 'user', content: [] })
      setPieces(user, [said])
      return [user]
    }
    setPieces(pages[0][0], [said, ...pieces(pages[0][0])])
    return pages.flat()
  }

  /**
   * The messages of a segment as they are sent: what opens it, then its pages in the order it lists them, up
   * to the one asked with `upTo` (or all of them). A page explained in it goes as it was written; one explained
   * elsewhere goes as its screenshot and the text of its explanation.
   */
  private conversation(segment: StoreSegment, upTo?: string): StoreLine[] {
    const lines = this.opening(this.startOf(segment))
    for (const entry of segment.pages) {
      const page = this.pageOfEntry(entry)
      const reply = page === null ? undefined : this.explanationOf(page)
      if (page !== null) lines.push(...(entry.full ? this.pageLines(page) : reply ? this.repeated(reply) : []))
      if (entry.line === upTo) break
    }
    return lines
  }

  /** A request of a segment: what it holds up to the page asked with `upTo`, then `tail`. */
  private within(segment: StoreSegment, upTo: string | undefined, tail: StoreLine[]): Sent {
    return { lines: [this.systemLine(), ...this.conversation(segment, upTo), ...tail], dropStale: segment.dropStaleThinking, segment }
  }

  /** A request where the PDF is not cut into segments: everything up to the page is one conversation, and that is what is sent. */
  private whole(page: number, tail: StoreLine[]): Sent {
    const lines = this.lines.filter((l) => l.meta.lane === 'trunk' && (l.meta.page ?? 0) <= page)
    return { lines: [this.systemLine(), ...lines, ...tail], dropStale: this.info?.dropStaleOutside === true, segment: null }
  }

  /**
   * The segment a request about an explained page is sent in: the newest that holds the page as it was written,
   * as long as what was sent for the page there can still be in the cache of the model in use. Null when there
   * is none: sending an older one again would cost all of it, and a segment is begun for the page alone.
   */
  private segmentFor(page: number): StoreSegment | null {
    const newest = this.holding(page).filter((s) => this.mine(s)).at(-1)
    return newest && this.cached(newest, page) ? newest : null
  }

  /**
   * A segment begun for one explained page, which takes no other: it opens with the summaries of the pages
   * before it, like any segment, and holds the page as it was written. It is not among the segments yet.
   */
  private alone(page: number, since?: string): StoreSegment {
    const segment = this.newSegment(true, since)
    segment.pages.push({ line: this.pageLines(page)[0].id, full: true })
    return segment
  }

  /**
   * What is sent for a question on `page`: `chain` is all it follows on, from the first page of the trunk.
   * `begun`: the segment was begun for this request, and is kept with what is kept of the request.
   */
  private asked(page: number, chain: StoreLine[]): { sent: Sent; begun: StoreSegment | null } {
    const thread = chain.filter((l) => l.meta.lane !== 'trunk')
    if (!this.config().summary.enabled) return { sent: this.whole(page, thread), begun: null }
    const found = this.segmentFor(page)
    // Begun with the first message that is new here, when there is one: what is sent from then on is sent in it.
    const known = new Set(this.lines.map((l) => l.id))
    const segment = found ?? this.alone(page, thread.find((l) => !known.has(l.id))?.at)
    // Another answer to a question leaves no message of the reader's to tell the time by.
    this.touch(segment, page)
    return { sent: this.within(segment, this.pageLines(page)[0].id, thread), begun: found ? null : segment }
  }

  /** Takes a segment that was begun for a request among the segments. Those nothing can be left of are given up on the occasion. */
  private begin(segment: StoreSegment | null): void {
    if (!segment) return
    // Among them first: what is sent for its page from now on is sent in it, and no longer counts for an older one.
    this.segments.push(segment)
    this.purge()
  }

  /** A segment of the profile and model in use, with nothing in it yet. `since`: the time of the first message sent in it, when that is written already. */
  /**
   * What the requests of a PDF that is not cut into segments go on from, for an API that keeps its cache by
   * such a name: one for each profile and model, as a segment is. Nothing is stored of it: it follows from the PDF.
   */
  private wholeSession(profile: string, model: string): string {
    const hex = createHash('sha256').update([this.sha256, profile, model].join('\n')).digest('hex')
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-')
  }

  private newSegment(closed: boolean, since: string = this.now().toISOString()): StoreSegment {
    const { profile, model } = this.config()
    return { id: randomUUID(), created: since, profile, model, closed, dropStaleThinking: false, pages: [] }
  }

  /**
   * Whether there are explained pages a segment does not hold though they come after its first: explained by
   * another model, or after later pages, since it last gained a page. What the model reads there would have a gap.
   */
  private missingFrom(segment: StoreSegment): boolean {
    const start = this.startOf(segment)
    const held = new Set(segment.pages.map((entry) => entry.line))
    return trunkReplies(this.lines).some((reply) => (reply.meta.page ?? 0) > start && !held.has(this.askedWith(reply).id))
  }

  /** The explained pages that have no summary. */
  private lacking(): StoreLine[] {
    // The last page of the PDF has nothing after it that its summary could open.
    return trunkReplies(this.lines).filter((reply) => !reply.summary && (reply.meta.page ?? 0) < this.totalPages)
  }

  /** The explained pages that are to have a summary and have none. */
  private unsummarized(): StoreLine[] {
    return this.config().summary.enabled ? this.lacking() : []
  }

  /** How things stand with the summaries, as the window is told. */
  summaryState(): SummaryState {
    const state: SummaryState = { lacking: this.lacking().map((reply) => reply.meta.page ?? 0), filling: this.filling !== null }
    if (this.filling && this.fillTotal) state.progress = { done: Math.max(0, this.fillTotal - this.unsummarized().length), total: this.fillTotal }
    return state
  }

  /** Keeps the summary of a page with its explanation. The segments that begin after the page open with it from now on. */
  private setSummary(id: string, text: string): void {
    const line = this.lines.find((l) => l.id === id)
    if (!line) return
    line.summary = text
    this.forget(line.meta.page ?? 0)
    this.write()
    this.tellSummaries(this.summaryState())
    for (const look of [...this.summaryWatchers]) look()
  }

  /**
   * Has every explained page that lacks its summary summarised. `shownOn`: the page the reader is told on that
   * this is being done, which is one that waits for it: a page about to be written. Null when nothing waits:
   * each page is then told of on itself, where its explanation stands, and those caught up on apart from the
   * others on the last page. The last page, and one explained since the document was opened, is summarised where
   * it stands in the conversation, which is in the cache then. A page left without a summary longer ago (one of
   * a context from before pages had summaries, say) is summarised apart from the others, several at a time.
   *
   * There is one such run at a time, whoever asks for it: the reader, the next page, a page just written, a
   * question that needs the summaries. Asked for while one is under way, this answers with that one.
   */
  private fillSummaries(client: Backend, emit: Emit, shownOn: number | null): Promise<ApiResult<true>> {
    if (this.filling) return this.filling
    const lacking = this.unsummarized()
    if (!lacking.length) return Promise.resolve({ ok: true, value: true })
    // The one page just explained is not something to count through.
    const last = trunkReplies(this.lines).at(-1)
    this.fillTotal = lacking.some((reply) => reply !== last) ? lacking.length : 0
    const run: Promise<ApiResult<true>> = this.writeSummaries(client, emit, shownOn).finally(() => {
      if (this.filling === run) this.filling = null
      this.tellSummaries(this.summaryState())
    })
    this.filling = run
    this.tellSummaries(this.summaryState())
    return run
  }

  private async writeSummaries(client: Backend, emit: Emit, shownOn: number | null): Promise<ApiResult<true>> {
    const lacking = this.unsummarized()
    if (!lacking.length) return { ok: true, value: true }
    const last = trunkReplies(this.lines).at(-1)
    const where = (reply: StoreLine): boolean => reply === last || this.recent.has(reply.meta.page ?? 0)
    const apart = lacking.filter((reply) => !where(reply))
    // The pages it was said on, each of which is told when there is no more to say.
    const told = new Set<number>()
    const say = (page: number, delta: string): void => {
      told.add(page)
      emit({ lane: 'trunk', page, kind: 'summary', delta })
    }
    try {
      if (apart.length) {
        const on = shownOn ?? last?.meta.page ?? 0
        const done = await this.summarizeApart(client, apart, (left) => say(on, t('前面 {count} 页', { count: left })))
        if (!done.ok) return done
      }
      for (const reply of lacking.filter(where)) {
        const page = reply.meta.page ?? 0
        say(shownOn ?? page, t('第 {from} 页', { from: page }))
        const done = await this.summarizeInPlace(client, reply)
        if (!done.ok) return done
      }
      return { ok: true, value: true }
    } catch (error) {
      return { ok: false, ...classifyError(error) }
    } finally {
      for (const page of told) emit({ lane: 'trunk', page, kind: 'summary', delta: '' })
    }
  }

  /**
   * Has the model sum up a page right where it stands: the request goes on from the page's explanation in its
   * segment, so it reads what the cache holds, and only the text of the reply is kept. The last page, when
   * nothing of its segment is cached for this model any more, is sent in the segment the next page goes into,
   * or begins one: what is sent for its summary is then there for the page that follows.
   */
  private async summarizeInPlace(client: Backend, reply: StoreLine): Promise<ApiResult<true>> {
    const page = reply.meta.page ?? 0
    const asked = this.askedWith(reply)
    const user = this.line(reply.id, 'summary', page, { role: 'user', content: fillSummaryPrompt(page) })
    let segment = this.segmentFor(page)
    if (!segment && this.info) {
      this.purge()
      if (reply !== trunkReplies(this.lines).at(-1)) {
        segment = this.alone(page)
        this.segments.push(segment)
      } else if (!(segment = this.openSegment())) {
        for (const other of this.segments) if (!other.closed && this.mine(other)) other.closed = true
        segment = this.newSegment(false)
        segment.pages.push({ line: asked.id, full: false })
        this.segments.push(segment)
      }
      this.write()
    }
    if (!segment) return { ok: false, code: 'error', message: t('这一页的讲解还没有生成。') }
    this.touch(segment, page)
    const sent = this.within(segment, asked.id, [user])
    const answer = await this.complete(client, sent, 'summary', page, () => {})
    if (!answer.ok) return answer
    const text = toDisplay(answer.value).text.trim()
    if (!text) return { ok: false, code: 'error', message: t('模型没有写出第 {page} 页的概述。', { page }) }
    this.setSummary(reply.id, text)
    return { ok: true, value: true }
  }

  /**
   * Has the model sum up pages each in a request of its own, several at a time: the page's screenshot and the
   * explanation given for it, and nothing of the conversation they were part of.
   */
  private async summarizeApart(client: Backend, replies: StoreLine[], progress: (left: number) => void): Promise<ApiResult<true>> {
    const { model, effort, cache, concurrency } = this.config()
    const waiting = [...replies]
    let left = waiting.length
    let failure: unknown = null
    progress(left)
    const work = async (): Promise<void> => {
      for (let reply = waiting.shift(); reply && !failure; reply = waiting.shift()) {
        const page = reply.meta.page ?? 0
        try {
          const image = this.storedImage(page)
          const system = newLine(null, 'system', null, { role: 'system', content: LONE_SUMMARY_SYSTEM })
          const asked = newLine(system.id, 'summary', page, {
            role: 'user',
            content: [
              ...(image ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } }] : []),
              { type: 'text', text: loneSummaryPrompt(page, this.display(reply).text) },
            ],
          })
          const turn = await client.send({
            model, effort, cache: { ...cache, enabled: false }, chain: [system, asked], tools: [],
            native: { search: false, fetch: false }, dropStaleThinking: false, signal: this.aborter.signal, onDelta: () => {},
          })
          if (turn.usage) this.onUsage(model, turn.usage)
          if (turn.refused) throw new Error(t('模型拒绝了这次请求。'))
          const answer = newLine(asked.id, 'summary', page, turn.raw)
          answer.meta.api_type = client.api
          const text = toDisplay(answer).text.trim()
          if (!text) throw new Error(t('模型没有写出第 {page} 页的概述。', { page }))
          this.setSummary(reply.id, text)
          if (--left > 0) progress(left)
        } catch (error) {
          failure ??= error
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(fitConcurrency(concurrency), waiting.length) }, work))
    return failure ? { ok: false, ...classifyError(failure) } : { ok: true, value: true }
  }

  /** The screenshot that was sent when this page was explained, if it was. */
  private storedImage(page: number): string | null {
    const line = this.lines.find((l) => l.meta.lane === 'trunk' && l.meta.page === page && roleOf(l) === 'user' && !l.meta.step)
    const content = (line?.raw as { content?: unknown } | undefined)?.content
    if (!Array.isArray(content)) return null
    const image = content.find((b: { type?: string }) => b.type === 'image') as { source?: { data?: string } } | undefined
    return image?.source?.data ?? null
  }

  /**
   * Answers one tool call. A tool that fails tells the model so; it never fails the request.
   */
  private async runTool(
    call: { id: string; name: string; input: unknown },
    visible: StoreLine[],
    web: WebTools,
    signal: AbortSignal,
    /** The page whose question is being answered; null while pages are explained. */
    asked: number | null,
  ): Promise<Anthropic.ToolResultBlockParam> {
    if (call.name === VIEW_PAGE_TOOL) return this.viewPage(call, visible)
    if (call.name === ASKED_TOOL) return this.lookUp(call, signal)
    if (call.name === NOTES_TOOL) return this.useNotes(call, asked, signal)
    if (call.name === TIME_TOOL) return { type: 'tool_result', tool_use_id: call.id, content: describeTime(new Date()) }
    const input = (call.input ?? {}) as { query?: unknown; count?: unknown; url?: unknown }
    const count = Number.isFinite(Number(input.count)) && input.count != null ? Math.round(Number(input.count)) : null
    const result = (content: string): Anthropic.ToolResultBlockParam => ({ type: 'tool_result', tool_use_id: call.id, content })
    try {
      if (isSearchTool(call.name) && web.search) {
        const hits = await web.search(String(input.query ?? ''), count, signal)
        return result(hits.length ? formatHits(hits) : 'Nothing was found.')
      }
      if (isFetchTool(call.name) && web.fetch) {
        const page = await web.fetch(String(input.url ?? ''), signal)
        return result(formatPage(page.url, page.text))
      }
      throw new Error('This tool is not available now.')
    } catch (error) {
      // Stopped by the reader: the call still needs a result, or the conversation could not go on from here.
      const message = signal.aborted ? STOPPED_TOOL : error instanceof Error ? error.message : String(error)
      return { type: 'tool_result', tool_use_id: call.id, is_error: true, content: message }
    }
  }

  /** Answers a call of the notes tool. A change is shown to the reader first, and written only with their yes. */
  private async useNotes(call: { id: string; input: unknown }, asked: number | null, signal: AbortSignal): Promise<Anthropic.ToolResultBlockParam> {
    const input = (call.input ?? {}) as { action?: unknown; text?: unknown; patch?: unknown }
    const action = input.action
    const text = (value: unknown): string => (typeof value === 'string' ? value : '')
    try {
      const current = readNotes(this.notesPath)
      if (action !== 'read' && action !== 'append' && action !== 'edit') throw new Error('action must be read, append or edit.')
      if (action === 'read') {
        const shown = current.length > MAX_NOTES_READ ? `${current.slice(0, MAX_NOTES_READ)}\n\n(The notes are long; the rest is left out.)` : current
        return { type: 'tool_result', tool_use_id: call.id, content: current.trim() ? shown : 'The notes are still empty.' }
      }
      if (asked === null) throw new Error(NOTES_CLOSED)
      const work = (notes: string) => (action === 'append' ? appendTo(notes, text(input.text)) : applyPatch(notes, text(input.patch)))
      const approved = await this.approveNotes(asked, work(current).change, signal)
      if (signal.aborted) throw new Error(STOPPED_TOOL)
      if (!approved) throw new Error(NOTES_REFUSED)
      // The file can have been changed in another editor while the reader was deciding.
      const { text: next, places } = work(readNotes(this.notesPath))
      writeNotes(this.notesPath, next)
      this.onNotes(next)
      return { type: 'tool_result', tool_use_id: call.id, content: action === 'append' ? 'Added at the end of the notes.' : `The notes were changed. This is how the changed places read now; check them, and change them again if they are not right:\n\n${places}` }
    } catch (error) {
      // In words for the model. The reader is told of the same thing in theirs: see `saveNotes`.
      const message = error instanceof NotesTooLong ? NOTES_TOO_LONG : error instanceof Error ? error.message : String(error)
      return { type: 'tool_result', tool_use_id: call.id, is_error: true, content: message }
    }
  }

  /** Saves the notes from the reader's editor; see `mergeSave`. */
  saveNotes(args: { text: string; base: string }): ApiResult<{ text: string; kept: boolean }> {
    try {
      const disk = readNotes(this.notesPath)
      const merged = mergeSave(disk, args.base, args.text)
      if (merged === null) return { ok: true, value: { text: disk, kept: false } }
      if (merged !== disk) writeNotes(this.notesPath, merged)
      return { ok: true, value: { text: merged, kept: true } }
    } catch (error) {
      // In the reader's language.
      if (error instanceof NotesTooLong) return { ok: false, code: 'error', message: t('笔记太长了，无法保存。') }
      return { ok: false, code: 'error', message: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Answers one call of the page-viewing tool: the page's screenshot, and the
   * explanation written for it when that is not part of the conversation asking.
   */
  private async viewPage(call: { id: string; input: unknown }, visible: StoreLine[]): Promise<Anthropic.ToolResultBlockParam> {
    const page = Number((call.input as { page?: unknown } | null)?.page)
    const total = this.totalPages
    const fail = (text: string): Anthropic.ToolResultBlockParam => ({
      type: 'tool_result', tool_use_id: call.id, is_error: true, content: text,
    })
    if (!Number.isInteger(page) || page < 1 || (total > 0 && page > total)) {
      return fail(`There is no such page. The slides have ${total} pages, counted from 1.`)
    }
    const data = this.storedImage(page) ?? (await this.renderPage(page).catch(() => null))
    if (!data) return fail(`The screenshot of page ${page} could not be got.`)
    const explanation = this.explanationOf(page)
    let note = `The screenshot of page ${page}.`
    if (!explanation) note += ' This page has not been explained yet.'
    else if (!visible.some((line) => line.id === explanation.id)) note += `\n\nThe explanation given for this page at the time:\n\n${this.display(explanation).text}`
    return {
      type: 'tool_result',
      tool_use_id: call.id,
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } },
        { type: 'text', text: note },
      ],
    }
  }

  /**
   * The tools a request with the messages `sending` offers. The API's own web tools take the place of the
   * app's, which have the same names. An API without a reader of its own keeps the app's; one without a search
   * of its own has none.
   */
  private offered(client: Backend, sending: StoreLine[]): { native: NativeWeb; tools: ReturnType<typeof toolsFor> } {
    const { web } = this.config()
    const native = { search: web.native === true && hasNativeSearch(client.api), fetch: web.native === true && web.fetch !== null && hasNativeFetch(client.api) }
    return { native, tools: toolsFor({ search: web.search !== null && !web.native, fetch: web.fetch !== null && !native.fetch, clock: usesTool(sending, TIME_TOOL) }) }
  }

  /**
   * How many tokens the next request from `page` would send, as the API counts them: about what it has to write
   * to the cache when nothing is cached for the page, or nothing any more. On an explained page that request is
   * a question; on one that is not, the request for its explanation, as long as the page can be explained now
   * (the next one, or one left out between others). Asked of the API where it can be asked (see `Backend.count`),
   * and null wherever that comes to nothing, which whoever asks has to be content with.
   * Only where the PDF is cut into segments: there such a request begins a segment, which is small, or goes on
   * with one. Without them it sends everything up to the page, and what the last request read and wrote says
   * how much that is. Nothing is changed by asking: what is made up here is not kept.
   */
  async rewriteTokens(client: Backend, page: number): Promise<number | null> {
    const { profile, model, effort, cache, summary } = this.config()
    // Where summaries are missing they are written first, and the request would open with more than it does now.
    if (!client.count || this.readonly || !cache.enabled || !summary.enabled || this.lacksBefore(page)) return null
    const explanation = this.explanationOf(page)
    const sent = explanation ? this.questionOn(page, explanation) : await this.requestFor(page)
    if (!sent) return null
    const lines = sent.lines
    const { native, tools } = this.offered(client, lines)
    // The same request is asked of once: the reader comes back to a page more often than it changes.
    const key = createHash('sha1').update(JSON.stringify([client.api, profile, model, effort, cache, native, tools.map((tool) => tool.name), sent.dropStale, lines.map((l) => l.raw)])).digest('hex')
    const known = this.counted.get(key)
    if (known !== undefined) return known
    const tokens = await client.count({ model, effort, cache, chain: this.stamped(lines, this.now().toISOString()), tools, native, dropStaleThinking: sent.dropStale, signal: this.aborter.signal })
    if (tokens !== null) this.counted.set(key, tokens)
    return tokens
  }

  /** What a question on an explained page would send, with a question of one sign standing for the one to come. */
  private questionOn(page: number, explanation: StoreLine): Sent {
    const head = this.heads.get(page) ?? explanation.id
    const thread = chainTo(this.lines, head).filter((l) => l.meta.lane !== 'trunk')
    return this.within(this.segmentFor(page) ?? this.alone(page), this.pageLines(page)[0].id, [...thread, newLine(head, 'branch', page, { role: 'user', content: '?' })])
  }

  /**
   * What the request for the explanation of `page` would send, were it made now (see `generatePage`). Null for a
   * page that cannot be explained now: one being written, or one beyond the next, which is explained after the
   * pages before it and goes where they leave things. And where the page cannot be drawn.
   */
  private async requestFor(page: number): Promise<Sent | null> {
    const missing = page >= 1 && page < this.reach()
    if (this.writing === page || (page !== this.nextPage() && !missing)) return null
    const data = await this.renderPage(page).catch(() => null)
    // It may have been explained, or begun, while it was drawn.
    if (!data || this.explanationOf(page) || this.writing === page) return null
    const { pagePrompt, language } = this.config()
    const user = newLine(null, 'trunk', page, {
      role: 'user',
      content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } }, { type: 'text', text: fillPagePrompt(pagePrompt, page, this.totalPages, language) }],
    })
    // One left out between others begins a segment of its own. So does the next page where no segment takes it.
    const open = missing ? null : this.openSegment()
    return open ? this.within(open, undefined, [user]) : { lines: [this.systemLine(), ...this.opening(page), user], dropStale: false, segment: null }
  }

  segmentState(): SegmentState {
    const { summary } = this.config()
    const kept = trunkReplies(this.lines).map((reply) => reply.meta.page ?? 0).filter((page) => this.holding(page).length > 0)
    const open = summary.enabled ? this.openSegment() : null
    return { enabled: summary.enabled, every: summary.every, pages: open ? open.pages.length : 0, kept: summary.enabled ? kept : [] }
  }

  /**
   * Has the pages summarised that were explained and lack their summary: after every page, while what was sent
   * for it is still in the cache. Asking for the next page does the same first. The reader is told on the page
   * that is being summarised: it is that page which is not done yet, not the one after it. Only while a page
   * is being written is it said there, where the reader is told of everything else that goes on.
   */
  async summarizePages(client: Backend, emit: Emit): Promise<ApiResult<true>> {
    if (this.readonly) return { ok: false, code: 'error', message: t('这份讲解是只读的。') }
    try {
      return await this.fillSummaries(client, emit, this.writing)
    } finally {
      // Also when there was nothing to write: the window learns here of a page explained since it was last told.
      this.tellSummaries(this.summaryState())
    }
  }

  /** Whether an explained page before `page` is to have a summary and has none. */
  private lacksBefore(page: number): boolean {
    return this.unsummarized().some((reply) => (reply.meta.page ?? 0) < page)
  }

  /**
   * Waits until every explained page before `page` has its summary: what is sent for a question there may open
   * with them. Summaries being written are waited for, and written when they are not. Null once the pages have
   * them; else what kept them from it: the reader stopped the answer, or the summaries could not be written.
   */
  private async summariesBefore(client: Backend, emit: Emit, page: number): Promise<null | 'stopped' | { code: FailureCode; message: string }> {
    const lacks = (): boolean => this.lacksBefore(page)
    const signal = AbortSignal.any([this.aborter.signal, this.askAborter.signal])
    while (lacks()) {
      if (signal.aborted) return 'stopped'
      const run = this.fillSummaries(client, emit, this.writing)
      const outcome = await new Promise<ApiResult<true> | 'enough' | 'stopped'>((resolve) => {
        // The pages after this one may take longer: they are not waited for.
        const look = (): void => {
          if (!lacks()) resolve('enough')
        }
        const stop = (): void => resolve('stopped')
        this.summaryWatchers.add(look)
        signal.addEventListener('abort', stop, { once: true })
        void run
          .then(resolve, (error: unknown) => resolve({ ok: false, ...classifyError(error) }))
          .finally(() => {
            this.summaryWatchers.delete(look)
            signal.removeEventListener('abort', stop)
          })
      })
      if (outcome === 'stopped') return 'stopped'
      if (outcome !== 'enough' && !outcome.ok) return { code: outcome.code === 'auth' ? 'auth' : outcome.code === 'aborted' ? 'aborted' : 'error', message: outcome.message }
    }
    return null
  }

  /** A stand-in for the API that sends nothing: the request it is handed ends as `why` says, and is kept that way. */
  private unsent(client: Backend, why: 'stopped' | { code: FailureCode; message: string }): Backend {
    return {
      ...client,
      send: async () => {
        if (why === 'stopped' || why.code === 'aborted') throw new Stopped(null)
        throw new Unsendable(why.code === 'auth' ? 'auth' : 'error', t('前面页面的概述没有补齐：{error}', { error: why.message }))
      },
    }
  }

  /** The last explained page, or 0. Pages before it can be missing, when the reader removed them. */
  private reach(): number {
    return trunkReplies(this.lines).at(-1)?.meta.page ?? 0
  }

  /** The page generation goes on with: the first after the last explained one that is not to be left out. */
  private nextPage(): number {
    let page = this.reach() + 1
    while (this.skipped.has(page)) page++
    return page
  }

  /**
   * Leaves a page out of generation, or takes that back. Once a later page is explained, or the page itself is
   * being written, it is too late for either.
   */
  skipPage(args: { page: number; skip: boolean; total: number }): ApiResult<number[]> {
    if (this.readonly) return { ok: false, code: 'error', message: t('这份讲解是只读的。') }
    const { page, skip, total } = args
    if (!Number.isInteger(page) || page > total || page <= this.reach() || page <= (this.writing ?? 0)) {
      return { ok: false, code: 'error', message: t('讲解已经到了这一页或它后面，不能再改是否跳过。') }
    }
    const skipped = new Set(this.skipped)
    if (skip) skipped.add(page)
    else skipped.delete(page)
    // A PDF nothing was explained of yet has no context; it begins with this.
    if (!this.info) {
      this.info = this.newInfo(total)
      this.totalPages = total
    }
    this.skipped = skipped
    this.write()
    this.status = 'ok'
    return { ok: true, value: [...skipped] }
  }

  private explanationOf(page: number): StoreLine | undefined {
    return trunkReplies(this.lines).find((reply) => reply.meta.page === page)
  }

  /** The message a page was asked with. */
  private askedWith(reply: StoreLine): StoreLine {
    const asked = this.lines.find((l) => l.id === this.replyStart(reply).parent)
    if (!asked) throw new Error(t('找不到这条消息。'))
    return asked
  }

  /**
   * Removes a page's explanation for good, or that of every page from it on, with the questions asked there.
   * The page after a removed one follows on the page before it.
   */
  removeExplanation(args: { page: number; following: boolean }): ApiResult<DocState> {
    if (this.readonly) return { ok: false, code: 'error', message: t('这份讲解是只读的。') }
    if (this.generating || this.filling) return { ok: false, code: 'busy', message: t('正在生成中。') }
    if (this.asking) return { ok: false, code: 'busy', message: t('上一个问题还在回答中。') }
    if (!this.info || !this.explanationOf(args.page)) return { ok: false, code: 'error', message: t('这一页的讲解还没有生成。') }
    const pages = trunkReplies(this.lines).map((reply) => reply.meta.page ?? 0)
    // From the last one back, so that each is the end of the trunk when its turn comes.
    for (const page of pages.reverse()) if (page === args.page || (args.following && page > args.page)) this.cut(page)
    this.write()
    this.pruneVectors()
    return { ok: true, value: this.state() }
  }

  /** Takes one page out of the lines in memory, and out of the segments that hold it. */
  private cut(page: number): void {
    const reply = this.explanationOf(page)
    if (!reply) return
    const asked = this.askedWith(reply)
    // The segments that begin after it opened with what it held.
    this.forget(page)
    const gone = new Set<string>()
    for (const line of chainTo(this.lines, reply.id)) if (line.meta.lane === 'trunk' && line.meta.page === page) gone.add(line.id)
    for (const line of this.lines) if (line.parent && gone.has(line.parent) && line.meta.lane === 'branch') gone.add(line.id)
    // The page after it, if there is one, follows the page before it.
    const next = this.lines.find((l) => !gone.has(l.id) && l.parent !== null && gone.has(l.parent))
    if (next) next.parent = asked.parent
    this.lines = this.lines.filter((l) => !gone.has(l.id))
    for (const [at, leaf] of this.heads) if (gone.has(leaf)) this.heads.delete(at)
    this.recent.delete(page)
    for (const segment of this.segments) {
      const at = segment.pages.findIndex((entry) => entry.line === asked.id)
      if (at < 0) continue
      segment.pages.splice(at, 1)
      // What stood after it follows on other messages now: Anthropic no longer accepts the thinking written there.
      if (at < segment.pages.length) segment.dropStaleThinking = true
    }
    this.segments = this.segments.filter((segment) => segment.pages.length > 0)
    // Without segments everything is one conversation: the same holds for all that came after the page.
    if (next && this.info && !this.config().summary.enabled) this.info.dropStaleOutside = true
  }

  /** Extends the trunk by one page: page screenshot in, explanation out. Also explains a removed page again, in its place. */
  async generatePage(
    client: Backend,
    args: { page: number; total: number; imageBase64: string },
    emit: Emit,
  ): Promise<ApiResult<PageView>> {
    if (this.readonly) return { ok: false, code: 'error', message: t('这份讲解是只读的。') }
    if (this.generating) return { ok: false, code: 'busy', message: t('正在生成中。') }
    const expected = this.nextPage()
    const missing = args.page >= 1 && args.page < this.reach() && !this.explanationOf(args.page)
    if (args.page !== expected && !missing) {
      return { ok: false, code: 'error', message: t('应生成第 {expected} 页，收到的是第 {page} 页。', { expected, page: args.page }) }
    }
    this.generating = true
    this.writing = args.page
    try {
      if (!this.totalPages) this.totalPages = args.total
      // Every page explained so far has its summary before another page is written: it may open what is sent now.
      const summarized = await this.fillSummaries(client, emit, args.page)
      if (!summarized.ok) return summarized
      const { pagePrompt, language } = this.config()
      // What is kept of the page's message: the screenshot and the prompt. When it was sent is said ahead of them
      // each time it is sent (see `stamped`).
      const content: Anthropic.ContentBlockParam[] = [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: args.imageBase64 } },
        { type: 'text', text: fillPagePrompt(pagePrompt, args.page, args.total, language) },
      ]
      const replies = trunkReplies(this.lines)
      // The trunk is one chain: a page follows the explanation of the page before it.
      const before = replies.filter((reply) => (reply.meta.page ?? 0) < args.page).at(-1)
      const user = this.line(before?.id ?? null, 'trunk', args.page, { role: 'user', content })
      const cutUp = this.config().summary.enabled
      if (missing) {
        const after = replies.find((reply) => (reply.meta.page ?? 0) > args.page)
        if (!after) return { ok: false, code: 'error', message: t('这一页的讲解还没有生成。') }
        // Explained after later pages: a segment of its own, which takes no other page. The segments that begin
        // after it open with what the pages before them hold, and hold that no more: they are given up.
        const segment = this.newSegment(true, user.at)
        const sent: Sent = cutUp ? { lines: [this.systemLine(), ...this.opening(args.page), user], dropStale: false, segment } : this.whole(args.page, [user])
        const reply = await this.complete(client, sent, 'trunk', args.page, emit, {
          place: { next: this.askedWith(after) },
          commit: () => {
            this.forget(args.page)
            // Without segments it stands between the others of one conversation: what follows it there follows other messages now.
            if (!cutUp && this.info) this.info.dropStaleOutside = true
            if (!cutUp) return
            segment.pages.push({ line: user.id, full: true })
            this.segments.push(segment)
          },
        })
        return reply.ok ? { ok: true, value: { page: args.page, ...this.display(reply.value) } } : reply
      }
      if (!cutUp) {
        const reply = await this.complete(client, this.whole(args.page, [user]), 'trunk', args.page, emit, { total: args.total })
        return reply.ok ? { ok: true, value: { page: args.page, ...this.display(reply.value) } } : reply
      }
      // The segment of this model that still takes pages, or a new one, which this page begins.
      this.purge()
      const open = this.openSegment()
      const segment = open ?? this.newSegment(false, user.at)
      const sent: Sent = open
        ? { ...this.within(open, undefined, [user]), segment }
        : { lines: [this.systemLine(), ...this.opening(args.page), user], dropStale: false, segment }
      const reply = await this.complete(client, sent, 'trunk', args.page, emit, {
        total: args.total,
        commit: () => {
          if (!open) {
            // One segment of a profile and model takes pages at a time.
            for (const other of this.segments) if (!other.closed && this.mine(other)) other.closed = true
            this.segments.push(segment)
          }
          segment.pages.push({ line: user.id, full: true })
          if (segment.pages.length >= this.config().summary.every) segment.closed = true
        },
      })
      if (!reply.ok) return reply
      return { ok: true, value: { page: args.page, ...this.display(reply.value) } }
    } finally {
      this.generating = false
      this.writing = null
    }
  }

  /** Adds a question, or several written one after the other, to the end of one page's thread. The thread only sees the trunk up to that page. */
  async ask(
    client: Backend,
    args: { page: number; questions: Question[] },
    emit: Emit,
  ): Promise<ApiResult<QaView[]>> {
    return this.inThread(args.page, async (explanation) => {
      const parent = this.heads.get(args.page) ?? explanation.id
      return this.question(client, parent, args.page, args.questions, emit)
    })
  }

  /** Writes another answer to the same question. The earlier answer, and what followed it, stay as another version. */
  async regenerateAnswer(
    client: Backend,
    args: { page: number; answerId: string },
    emit: Emit,
  ): Promise<ApiResult<QaView[]>> {
    return this.inThread(args.page, async () => {
      const answer = this.find(args.page, args.answerId, 'assistant')
      const question = answer && this.lines.find((l) => l.id === this.replyStart(answer).parent)
      if (!question) return { ok: false, code: 'error', message: t('找不到这个回答。') }
      // Nothing new to keep: what the summaries did not come to is all there is to say.
      const held = this.lacksBefore(args.page) ? await this.summariesBefore(client, emit, args.page) : null
      if (held === 'stopped' || held?.code === 'aborted') return { ok: false, code: 'aborted', message: t('已取消') }
      if (held) return { ok: false, code: 'summaries', message: held.message }
      const { sent, begun } = this.asked(args.page, chainTo(this.lines, question.id))
      const reply = await this.complete(client, sent, 'branch', args.page, emit, { commit: () => this.begin(begun) })
      return reply.ok ? { ok: true, value: this.thread(args.page) } : reply
    })
  }

  /** Asks a reworded question in place of an earlier one. The earlier wording, and what followed it, stay as another version. */
  async editQuestion(
    client: Backend,
    args: { page: number; questionId: string; text: string; images?: ImageAttachment[] },
    emit: Emit,
  ): Promise<ApiResult<QaView[]>> {
    return this.inThread(args.page, async () => {
      const question = this.find(args.page, args.questionId, 'user')
      if (!question?.parent) return { ok: false, code: 'error', message: t('找不到这个问题。') }
      return this.question(client, question.parent, args.page, [{ text: args.text, images: args.images ?? [] }], emit)
    })
  }

  /**
   * Deletes a question and everything after it for good: the messages are
   * removed from the file, not just hidden. Other versions of the question
   * are kept, and the thread falls back to the nearest one. Nothing is sent to the model.
   */
  deleteQuestion(args: { page: number; questionId: string }): ApiResult<QaView[]> {
    if (this.readonly) return { ok: false, code: 'error', message: t('这份讲解是只读的。') }
    if (this.asking) return { ok: false, code: 'busy', message: t('上一个问题还在回答中。') }
    const question = this.find(args.page, args.questionId, 'user')
    if (!question?.parent || !this.info) return { ok: false, code: 'error', message: t('找不到这个问题。') }

    return this.discard(args.page, question, question.parent)
  }

  /**
   * Deletes one version of an answer for good, with the questions that were asked after it. The thread goes
   * on with the nearest other version. An only answer is not deleted: that is done with its question.
   */
  deleteAnswer(args: { page: number; messageId: string }): ApiResult<QaView[]> {
    if (this.readonly) return { ok: false, code: 'error', message: t('这份讲解是只读的。') }
    if (this.asking) return { ok: false, code: 'busy', message: t('上一个问题还在回答中。') }
    const answer = this.find(args.page, args.messageId, 'assistant')
    const parent = answer && this.replyStart(answer).parent
    if (!answer || !parent || !this.info || this.versionsOf(answer).length < 2) return { ok: false, code: 'error', message: t('找不到这条消息。') }
    return this.discard(args.page, answer, parent)
  }

  /** Removes a message of a page's thread and all that follows it from the file. Without another version the thread ends at `parent`. */
  private discard(page: number, message: StoreLine, parent: string): ApiResult<QaView[]> {
    const versions = this.versionsOf(message)
    const index = versions.indexOf(message)
    const fallback = versions[index - 1] ?? versions[index + 1]

    // The message, from its first step on, and everything that descends from it.
    const doomed = new Set([this.replyStart(message).id])
    for (const line of this.lines) if (line.parent && doomed.has(line.parent)) doomed.add(line.id)
    this.lines = this.lines.filter((l) => !doomed.has(l.id))
    this.heads.set(page, fallback ? this.leafUnder(fallback).id : parent)
    this.write()
    this.pruneVectors()
    return { ok: true, value: this.thread(page) }
  }

  /** Shows the previous or next version of a regenerated answer or an edited question. */
  switchVersion(args: { page: number; messageId: string; direction: -1 | 1 }): ApiResult<QaView[]> {
    if (this.asking) return { ok: false, code: 'busy', message: t('上一个问题还在回答中。') }
    const current = threadOf(this.lines, this.heads.get(args.page)).find((l) => l.id === args.messageId)
    if (!current) return { ok: false, code: 'error', message: t('找不到这条消息。') }
    const versions = this.versionsOf(current)
    const target = versions[versions.indexOf(current) + args.direction]
    if (!target) return { ok: true, value: this.thread(args.page) }
    this.heads.set(args.page, this.leafUnder(target).id)
    // A context that is only read shows the other version without noting it.
    if (!this.readonly) this.write()
    return { ok: true, value: this.thread(args.page) }
  }

  /** A message on the page's current thread, by id and whose it is. */
  private find(page: number, id: string, role: 'user' | 'assistant'): StoreLine | undefined {
    return threadOf(this.lines, this.heads.get(page)).find((l) => l.id === id && isQuestion(l) === (role === 'user'))
  }

  /** A question as it is kept. When it was asked is said ahead of it each time it is sent (see `stamped`). Throws when an image is not one the API accepts. */
  private questionLine(parent: string, page: number, { text, images }: Question): StoreLine {
    return this.line(parent, 'branch', page, { role: 'user', content: questionContent(text, images) })
  }

  /** Questions that follow on one another, each a message of its own, the first after `parent`. */
  private questionLines(parent: string, page: number, questions: Question[]): StoreLine[] {
    const lines: StoreLine[] = []
    for (const question of questions) lines.push(this.questionLine(lines.at(-1)?.id ?? parent, page, question))
    return lines
  }

  /** Sends new questions after `parent` and returns the thread with them and their answer at the end. */
  private async question(
    client: Backend,
    parent: string,
    page: number,
    questions: Question[],
    emit: Emit,
  ): Promise<ApiResult<QaView[]>> {
    let asked: StoreLine[]
    try {
      asked = this.questionLines(parent, page, questions)
    } catch (error) {
      return { ok: false, code: 'error', message: error instanceof Error ? error.message : String(error) }
    }
    const held = this.lacksBefore(page) ? await this.summariesBefore(client, emit, page) : null
    if (held) {
      // The questions are kept as they are whenever they were not answered: here with nothing sent at all.
      const kept = await this.complete(this.unsent(client, held), { lines: [...chainTo(this.lines, parent), ...asked], dropStale: false, segment: null }, 'branch', page, emit)
      if (kept.ok) return { ok: true, value: this.thread(page) }
      return held === 'stopped' || held.code === 'aborted' ? kept : { ...kept, code: 'summaries', message: held.message }
    }
    const { sent, begun } = this.asked(page, [...chainTo(this.lines, parent), ...asked])
    const reply = await this.complete(client, sent, 'branch', page, emit, { commit: () => this.begin(begun) })
    return reply.ok ? { ok: true, value: this.thread(page) } : reply
  }

  /** Runs one thread operation at a time, on a page that has an explanation. */
  private async inThread(
    page: number,
    run: (explanation: StoreLine) => Promise<ApiResult<QaView[]>>,
  ): Promise<ApiResult<QaView[]>> {
    if (this.readonly) return { ok: false, code: 'error', message: t('这份讲解是只读的。') }
    if (this.asking) return { ok: false, code: 'busy', message: t('上一个问题还在回答中。') }
    const explanation = this.explanationOf(page)
    if (!explanation) return { ok: false, code: 'error', message: t('这一页的讲解还没有生成。') }
    this.asking = true
    this.askAborter = new AbortController()
    try {
      const running = run(explanation)
      this.answering = running.catch(() => {})
      return await running
    } finally {
      this.asking = false
    }
  }

  /**
   * Sends `sent` (which ends with the user messages to answer) and, on
   * success, keeps the reply, together with those user messages that are new.
   * While the model asks to look at pages, the pages are handed to it and the request
   * is repeated; those in-between messages are stored as steps of the reply.
   * Nothing is written for a page that failed. A question is kept
   * whatever became of it, since another model may well answer it: an answer
   * that was stopped, refused or failed is written as far as it got, ending
   * with a note that says so. Only another answer to a question that has one
   * leaves no trace when nothing came of it. Of a summary nothing is kept here:
   * the reply goes back to whoever asked for it.
   *
   * Questions the reader writes in the meantime join the next request there is:
   * they follow the results of the tools the model has just used.
   */
  private async complete(
    client: Backend,
    sent: Sent,
    lane: 'trunk' | 'branch' | 'summary',
    page: number,
    emit: Emit,
    /**
     * `place`: the reply does not go to the end of the trunk. `commit`: what else changes with a page that was
     * written, run once its messages are in place and before all of it is written down together. `total`: the
     * pages of the PDF, for a context that begins here.
     */
    { place = null, commit, total = this.totalPages }: { place?: Place | null; commit?: () => void; total?: number } = {},
  ): Promise<ApiResult<StoreLine>> {
    const chain = sent.lines
    const user = chain[chain.length - 1]
    // None when a question is answered again.
    const known = new Set(this.lines.map((l) => l.id))
    const fresh = chain.filter((l) => l.meta.lane === lane && !known.has(l.id))
    const added: StoreLine[] = []
    // What went wrong with an answer that is kept as far as it got.
    let failed: { code: FailureCode | 'refusal' | 'stale-thinking'; message: string } | null = null
    // The model may look something up while it answers: the vectors that are missing are worked out meanwhile.
    if (lane === 'branch') this.indexAsked()
    try {
      const { profile, model, effort, cache, web } = this.config()
      const dropStale = sent.dropStale
      // An answer can be stopped by the reader; a page, once asked for, is always finished.
      const signal = lane === 'branch' ? AbortSignal.any([this.aborter.signal, this.askAborter.signal]) : this.aborter.signal
      for (let round = 0; ; round++) {
        // Worked out for every request: a tool the model has just called must be defined in the next one.
        const sending = [...chain, ...added]
        const { native, tools } = this.offered(client, sending)
        const breakOff = (): void => {
          const note = this.line((added.at(-1) ?? user).id, lane, page, { role: 'user', content: failed ? FAILED_NOTE : STOPPED_NOTE })
          note.meta.step = true
          note.meta.finish = !failed ? 'interrupted' : failed.code === 'refusal' ? 'refusal' : 'error'
          if (failed) note.meta.failed = failed.message
          added.push(note)
        }
        const sentAt = this.now().toISOString()
        const zone = localZone()
        const written = (raw: unknown): StoreLine => {
          const line = this.line((added.at(-1) ?? user).id, lane, page, raw)
          // The reply has the shape of the API that wrote it, and says which, and when it was asked for.
          line.meta.api_type = client.api
          line.meta.by = effort ? { profile, model, effort } : { profile, model }
          line.meta.sent = sentAt
          line.meta.zone = zone
          added.push(line)
          return line
        }
        const turn = await client.send({
          model, effort, cache, chain: this.stamped(sending, sentAt), tools, native, dropStaleThinking: dropStale, signal,
          session: sent.segment?.id ?? this.wholeSession(profile, model),
          // What asks for a summary is in no request after this one: the page that follows goes on from the explanation.
          ...(lane === 'summary' && chain.length > 1 ? { cacheEnd: chain[chain.length - 2].id } : {}),
          onDelta: (d) => {
            if (lane !== 'summary') emit({ lane, page, ...d })
          },
        }).catch((error: unknown) => {
          if (lane !== 'branch') throw error
          return error instanceof Stopped ? error : new Stopped(null, error)
        })
        if (turn instanceof Stopped) {
          // A turn the API had broken off is not resumed any more: what it left open cannot be sent back.
          const open = added.at(-1)
          if (open && isAssistant(open)) {
            const content = keepable((open.raw as Content).content, turn.partial?.content)
            if (content.length) open.raw = { ...(open.raw as object), content }
            else added.pop()
          }
          if (turn.partial) {
            const line = written(turn.partial)
            line.meta.step = true
            // It did not come to an end of its own.
            line.meta.finish = turn.cause ? 'error' : 'interrupted'
            const { usage } = replyOf(line)
            if (usage) this.onUsage(model, usage)
          }
          // Another answer to a question that has one already, stopped before it began: nothing to keep.
          if (added.length === 0 && fresh.length === 0) throw turn.cause ?? turn
          if (turn.cause) failed = this.failureOf(turn.cause, sent)
          breakOff()
          break
        }
        // A refused request was still billed, so it counts too.
        if (turn.usage) this.onUsage(model, turn.usage)
        if (turn.refused) {
          if (lane !== 'branch' || (added.length === 0 && fresh.length === 0)) return { ok: false, code: 'refusal', message: t('模型拒绝了这次请求，没有保存任何内容。') }
          failed = { code: 'refusal', message: t('模型拒绝了这次请求。') }
          breakOff()
          break
        }
        const line = written(turn.raw)
        const calls = turn.calls
        // What the API said of how the turn ended, in one wording whichever API it is.
        line.meta.finish = turn.refused ? 'refusal' : calls.length ? 'tool_calls' : turn.paused ? 'pause' : replyOf(line).cutOff ? 'length' : 'stop'
        if (calls.length === 0 && !turn.paused) break
        if (round >= MAX_TOOL_ROUNDS) {
          if (lane === 'branch') {
            failed = { code: 'error', message: t('模型连续使用工具的次数过多，已停止。') }
            line.meta.step = true
            // The calls it ended with still need a result, or the conversation could not go on from here.
            if (calls.length) {
              const unanswered = this.line(line.id, lane, page, { role: 'user', content: calls.map((call) => ({ type: 'tool_result', tool_use_id: call.id, is_error: true, content: TOO_MANY_TOOLS })) })
              unanswered.meta.step = true
              added.push(unanswered)
            }
            breakOff()
            break
          }
          return { ok: false, code: 'error', message: t('模型连续查看页面的次数过多，已停止，没有保存任何内容。') }
        }
        line.meta.step = true
        // Broken off by the API in the middle of its own tools: sent back as it is, the turn goes on.
        if (calls.length === 0) continue
        // The reader sees what is being done while it is done.
        if (lane !== 'summary') {
          for (const call of calls) {
            const action = actionOf(call)
            // Whether the notes are changed is only known once the reader has decided.
            if (action && action.kind !== 'notes-write') emit({ lane, page, kind: 'action', action })
          }
        }
        // The model can ask for several things in one reply; they run side by side and go back together, in its order.
        // Only the uses of the notes wait for one another: each change is made to what the one before it left.
        let notes: Promise<unknown> = Promise.resolve()
        const results = await Promise.all(
          calls.map((call) => {
            const run = () => this.runTool(call, chain, web, signal, lane === 'branch' ? page : null)
            if (call.name !== NOTES_TOOL) return run()
            const used = notes.then(run).then((result) => {
              const action = actionOf(call, result.is_error === true)
              if (lane !== 'summary' && action && action.kind !== 'notes-read') emit({ lane, page, kind: 'action', action })
              return result
            })
            notes = used
            return used
          }),
        )
        // What the reader wrote meanwhile goes along with the results.
        const more = lane === 'branch' && !signal.aborted ? await this.takeWaiting(page) : []
        const handed = this.line(line.id, lane, page, { role: 'user', content: more.length ? [...results, { type: 'text', text: MORE_ASKED }] : results })
        handed.meta.step = true
        added.push(handed)
        added.push(...this.questionLines(handed.id, page, more))
      }
      const reply = added[added.length - 1]
      if (lane === 'summary') return { ok: true, value: reply }
      const records = [...fresh, ...added]
      const began = !this.info
      this.info ??= this.newInfo(total)
      // Explained after all: no longer a page to leave out.
      if (lane === 'trunk') this.skipped.delete(page)
      if (place) this.insert(records, place)
      else this.lines.push(...records)
      commit?.()
      if (lane === 'branch') this.heads.set(page, reply.id)
      let unwritten: string | null = null
      try {
        if (lane === 'branch') this.persist()
        else this.write()
      } catch (error) {
        if (lane !== 'branch') throw error
        // A question is not lost for that: it stays here, and goes into the database with the next thing written.
        unwritten = error instanceof Error ? error.message : String(error)
      }
      if (began) this.status = 'ok'
      if (lane === 'trunk') this.recent.add(page)
      if (lane === 'branch') this.indexAsked()
      if (unwritten !== null) return { ok: false, code: 'error', message: t('没能写入课件的记录文件：{detail}', { detail: unwritten }), thread: this.thread(page) }
      if (failed) return { ok: false, ...failed, thread: this.thread(page) }
      return { ok: true, value: reply }
    } catch (error) {
      return { ok: false, ...this.failureOf(error instanceof Stopped ? (error.cause ?? error) : error, sent) }
    }
  }

  /** What to tell of a request that failed. */
  private failureOf(error: unknown, sent: Sent): { code: FailureCode | 'stale-thinking'; message: string } {
    // The prompt and the tools are whatever the app has now. When they differ from what this segment's thinking was
    // written under, the API refuses; and it can refuse thinking that is sent after other messages than it was
    // written after. Going on means losing that thinking, so the reader is asked first.
    if (isStaleThinking(error) && !sent.dropStale && this.info) {
      this.refused = sent.segment?.id ?? 'outside'
      return { code: 'stale-thinking', message: t('接口拒绝了这次请求：对话里已有的思考内容是在不同的系统提示词、工具设置或前文下生成的。') }
    }
    return classifyError(error)
  }

  /**
   * What a spoken lesson on this PDF is given of the session: where its lessons are kept, the tools, the clock,
   * and what the pages are about. Null where the context is only read: a lesson is written into the same database.
   * `total`: how many pages the PDF has, for a PDF of which nothing was explained yet.
   */
  forLesson(total: number): (Pick<LessonHost, 'now' | 'pages' | 'summaries' | 'offered' | 'runTool' | 'stamped' | 'usage' | 'explain' | 'action'> & { path: string }) | null {
    if (this.readonly) return null
    return {
      path: this.storePath,
      now: () => this.now(),
      pages: () => this.totalPages || total,
      summaries: () => trunkReplies(this.lines).flatMap((line) => (line.summary && line.meta.page !== null ? [{ page: line.meta.page, summary: line.summary }] : [])),
      offered: (client, sending) => this.offered(client, sending),
      // A change of the notes waits for the reader's yes like any other, asked for as coming from the lesson.
      runTool: (call, visible, signal) => this.runTool(call, visible, this.config().web, signal, LESSON_PAGE),
      stamped: (lines, now) => this.stamped(lines, now),
      usage: (model, usage) => this.onUsage(model, usage),
      explain: (error) => classifyError(error).message,
      action: (call) => actionOf(call),
    }
  }

  /** Puts the messages of a page between those already there: ahead of the page that then follows it. */
  private insert(written: StoreLine[], { next }: Place): void {
    this.lines.splice(this.lines.indexOf(next), 0, ...written)
    next.parent = written[written.length - 1].id
  }

  /**
   * The reader's yes after a `stale-thinking` refusal: noted in the context, so this and every later request of
   * the same kind ask the API to drop the thinking it no longer accepts: those of that segment, or those
   * outside the segments.
   */
  dropStaleThinking(): ApiResult<true> {
    if (this.readonly || !this.info || !this.refused) return { ok: false, code: 'error', message: t('没有需要处理的请求。') }
    const segment = this.segments.find((s) => s.id === this.refused)
    if (segment) segment.dropStaleThinking = true
    // Not cut into segments: the yes is for the one conversation there is. A segment that is gone needs none.
    else if (this.refused === 'outside') this.info.dropStaleOutside = true
    this.write()
    this.refused = null
    return { ok: true, value: true }
  }
}
