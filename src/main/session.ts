import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import type {
  Effort, ReplyUsage,
  ApiResult, CacheSettings, DocState, ImageAttachment, OpenResult, OpenStatus, PageView, QaView, Question, Source, StoreHeader, StoreLine, StreamEvent,
  NotesChange, PartKind, SegmentState, StoreEmbedder, SummarySettings, VectorNotices, VectorSets,
} from '../shared/types'
import { hasNativeFetch, hasNativeSearch, type Backend } from './backend'
import { actionOf, classifyError, errorForModel, isAssistant, isStaleThinking, keepable, questionContent, toDisplay, type FailureCode } from './claude'
import { t } from './i18n'
import { Stopped, apiOf, replyOf } from './replies'
import {
  ASKED_TOOL, NOTES_CLOSED, NOTES_REFUSED, NOTES_TOO_LONG, NOTES_TOOL, TOO_MANY_TOOLS, TIME_TOOL, describeTime, timeTag,
  FAILED_NOTE, MORE_ASKED, STOPPED_NOTE, STOPPED_TOOL, MAX_TOOL_ROUNDS, REQUEST, SUMMARY_INTRO, isFetchTool, isSearchTool, VIEW_PAGE_TOOL, carriedNote, DEFAULT_LANGUAGE, fillSystemPrompt, fillPagePrompt, fillSummaryPrompt, toolsFor,
} from './config'
import { urlKey } from '../shared/citations'
import { formatHits, formatPage, sourcesIn, type SearchHit } from './sources'
import { MAX_NOTES_READ, NotesTooLong, mergeSave, notesPathFor, readNotes, writeNotes } from './notes'
import { appendTo, applyPatch } from './notesPatch'
import { VECTOR_FILE, VectorFile, Vectors, byEmbeddings, embedMissing, type Embedder, type VectorPlace } from './embeddings'
import { fileFor } from './files'
import { SIFT_FACTOR, askedPages, byKeywords, find, formatFound, formatRead, limitOf, sift, unitsOf, type AskOnce, type Unit } from './qa'
import {
  STORE_VERSION, appendRecords, archiveStore, canUpgrade, chainTo, loadStore, newLine, rewriteStore, skipsRecord, roleOf, segmentsOf, stepsBefore, storePathFor, threadOf, upgradeStore,
  pagesIn, partsOf, trunkReplies, type Segment,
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

/** Where a page goes that is explained again: the message it follows, and the one that is to follow it. */
type Place = { after: StoreLine; next: StoreLine | null }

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

/** The summaries that open a segment, where they stand in the message of its first page. */
const summariesIn = (line: StoreLine): Array<{ block: unknown; kind: PartKind }> => pieces(line).filter((p) => p.kind === 'summaries')

/** Gives a page's message the summaries another one has. They come after the time, ahead of the screenshot. */
function copySummaries(from: StoreLine, to: StoreLine): void {
  const summaries = summariesIn(from)
  const own = pieces(to)
  if (summaries.length && own.length) setPieces(to, [...own.slice(0, 1), ...summaries, ...own.slice(1)])
}

function dropSummaries(line: StoreLine): void {
  if (summariesIn(line).length) setPieces(line, pieces(line).filter((p) => p.kind !== 'summaries'))
}

/** What a new stretch of the file is written with: the header for a new file, and the segment's system line. */
type Start = { header: StoreHeader | null; system: StoreLine; carried?: StoreLine[] }

/** Called with the token counts of every completed request. */
export type UsageSink = (model: string, usage: ReplyUsage) => void

/**
 * The settings a session generates with, read fresh for every request. The
 * model can change between requests: the context file is append-only, so a
 * new model simply continues it, and each reply records which model wrote it.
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
  private header: StoreHeader | null = null
  private lines: StoreLine[] = []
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
  /** The file is written whole next time: it could not be written and lacks messages that are here. */
  private behind = false
  private readonly aborter = new AbortController()
  /** Stops only the page being explained right now; questions are not affected. */
  /** The segment (by its system line) whose last request the API refused over stale thinking, until the reader decides. */
  private refusedSegment: string | null = null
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

  private get notesPath(): string {
    return notesPathFor(this.pdfPath)
  }

  /** The vectors of this document's questions and answers, in their file beside the context file. Read whenever the context file is. */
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
    try {
      this.vectorFile.prune(new Set(this.lines.map((line) => line.id)))
    } catch {
      // They stand for nothing and are never found; the next time the file is written they go.
    }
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
    return { ok: false, code: 'error', message: t('没能写入课件的向量文件：{detail}', { detail: error instanceof Error ? error.message : String(error) }) }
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
    const { header, lines, heads, skipped } = loadStore(this.storePath)
    this.vectorFile = new VectorFile(fileFor(this.pdfPath, VECTOR_FILE))
    this.skipped = skipped
    this.header = header
    this.lines = lines
    this.heads = heads
    this.totalPages = header?.pdf.pages ?? 0
    if (!header) this.status = 'new'
    else if (header.version > STORE_VERSION) this.status = 'newer'
    else if (header.version < STORE_VERSION) this.status = 'older'
    else if (header.pdf.sha256 !== this.sha256) this.status = 'pdf-changed'
    else this.status = 'ok'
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
      ...(this.status === 'older' ? { convertible: canUpgrade(this.header?.version ?? 0) } : {}),
      model: this.config().model,
      trunk,
      skipped: [...this.skipped],
      branches,
      ...lost,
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
      if (last.meta.stopped) view.stopped = true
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
    // A cache entry lives from the start of the request that used it, not from the end of the reply: the time
    // of the message the request ended with (the page or question, or what the tools handed back).
    if (view.cache) view.cache.at = this.lines.find((l) => l.id === line.parent)?.at ?? view.cache.at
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
  }

  /**
   * Stops the answer being written. The question and what there is of the answer are kept, so that what is
   * asked next can refer to them.
   */
  stopAnswer(): void {
    this.askAborter.abort()
  }

  /**
   * Brings a context file of an earlier format to the one this app writes, when the reader asks for it. The
   * file as it was is kept in a folder beside it. Throws when it cannot be done: the file is as it was then.
   */
  convert(): DocState {
    if (this.status === 'older') upgradeStore(this.storePath)
    this.load()
    return this.state()
  }

  reset(): DocState {
    archiveStore(this.storePath)
    this.load()
    // What was asked is gone from here, and its vectors with it.
    this.pruneVectors()
    return this.state()
  }

  /**
   * The header and system-prompt line for a file that has nothing in it yet.
   * They are only written together with the first successful reply, so a
   * failed first request leaves no file behind.
   */
  private startRecords(pages: number): Start {
    const header: StoreHeader = {
      type: 'header',
      version: STORE_VERSION,
      request: REQUEST,
      pdf: { sha256: this.sha256, pages },
      createdAt: new Date().toISOString(),
    }
    return { header, system: this.systemLine(1) }
  }

  /** The system prompt as the settings have it now, filled in. Like the tools, it is part of every request and of no file. */
  private systemMessage(): { role: 'system'; content: string } {
    const { systemPrompt, language } = this.config()
    return { role: 'system', content: fillSystemPrompt(systemPrompt, language ?? DEFAULT_LANGUAGE) }
  }

  /** The line that starts a segment. It only marks the place: what is sent there is worked out for each request. */
  private systemLine(segment: number): StoreLine {
    const line = newLine(null, 'system', null, null)
    if (segment > 1) line.meta.segment = segment
    return line
  }

  /**
   * Has the model describe each page of a full segment in a line or two. The
   * request continues the segment, so it reads the cached pages; the reply is
   * kept beside the trunk and stands in for these pages in later segments.
   */
  private async summarize(client: Backend, segment: Segment): Promise<ApiResult<StoreLine>> {
    const last = segment.replies[segment.replies.length - 1]
    const from = segment.replies[0].meta.page ?? 1
    const to = last.meta.page ?? from
    const there = new Set(segment.replies.map((reply) => reply.meta.page))
    const missing = Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((page) => !there.has(page))
    const note = missing.length ? `\n\nNot explained, and to be left out without making anything up: page ${missing.join(', ')}.` : ''
    const user = newLine(last.id, 'summary', to, { role: 'user', content: fillSummaryPrompt(from, to) + note })
    return this.complete(client, [...chainTo(this.lines, last.id), user], 'summary', to, () => {})
  }

  /** The summaries of all closed segments, each covering only its own pages, as the text that opens a new segment. */
  private summariesText(): string {
    const parts = segmentsOf(this.lines).flatMap((s) => (s.summary ? [toDisplay(s.summary).text] : []))
    return [SUMMARY_INTRO, ...parts].join('\n\n')
  }

  /**
   * The last `keep` pages of a closed segment as the messages that open the next one, after `summaries`:
   * each page as it was sent, answered by the text of its explanation. The thinking is left out, since it
   * belongs to the conversation it was written in, and so is whatever the model looked up on the way.
   */
  private carriedPages(system: StoreLine, segment: Segment, keep: number, summaries: string): StoreLine[] {
    const pages = (keep > 0 ? segment.replies.slice(-keep) : []).flatMap((reply) => {
      const asked = this.lines.find((l) => l.id === this.replyStart(reply).parent)
      const text = toDisplay(reply).text
      // A page that opened its own segment was sent with the summaries of that time: those are not part of the page.
      const blocks = asked ? pieces(asked).filter((p) => p.kind !== 'summaries') : []
      if (!blocks.length || !text) return []
      return [{ page: reply.meta.page, blocks, text }]
    })
    const lines: StoreLine[] = []
    for (const [i, { page, blocks, text }] of pages.entries()) {
      const note = `${summaries}\n\n${carriedNote(pages[0].page ?? 0, pages[pages.length - 1].page ?? 0)}`
      const user = newLine((lines.at(-1) ?? system).id, 'carried', page, { role: 'user', content: [] })
      setPieces(user, i === 0 ? [{ block: { type: 'text', text: note }, kind: 'summaries' }, ...blocks] : blocks)
      const answer = newLine(user.id, 'carried', page, { role: 'assistant', content: [{ type: 'text', text }] })
      // Written here as plain text in Anthropic's shape, whichever API the explanation first came from.
      answer.meta.api_type = 'anthropic-messages'
      lines.push(user, answer)
    }
    return lines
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
    else if (!visible.includes(explanation)) note += `\n\nThe explanation given for this page at the time:\n\n${this.display(explanation).text}`
    return {
      type: 'tool_result',
      tool_use_id: call.id,
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } },
        { type: 'text', text: note },
      ],
    }
  }

  segmentState(): SegmentState {
    const { summary } = this.config()
    const current = segmentsOf(this.lines).at(-1)
    return {
      enabled: summary.enabled, every: summary.every, pages: current ? pagesIn(current) : 0,
      first: current?.replies[0]?.meta.page ?? 0, summarized: Boolean(current?.summary),
    }
  }

  /**
   * Summarises the segment that has just been filled, unless that was done. Asking for the next page does the
   * same; this is for stopping at the end of a segment with nothing left to do for it.
   */
  async summarizeSegment(client: Backend, emit: Emit): Promise<ApiResult<true>> {
    if (this.readonly) return { ok: false, code: 'error', message: t('这份讲解是只读的。') }
    if (this.generating) return { ok: false, code: 'busy', message: t('正在生成中。') }
    const { summary } = this.config()
    const current = segmentsOf(this.lines).at(-1)
    if (!summary.enabled || !current || current.summary || pagesIn(current) < summary.every) return { ok: true, value: true }
    this.generating = true
    try {
      const summarized = await this.summarizeNoting(client, current, this.nextPage(), emit)
      return summarized.ok ? { ok: true, value: true } : summarized
    } finally {
      this.generating = false
    }
  }

  /** Summarises a segment, telling the interface so on the page that comes after it. */
  private async summarizeNoting(client: Backend, segment: Segment, page: number, emit: Emit): Promise<ApiResult<StoreLine>> {
    const from = segment.replies[0].meta.page ?? 1
    const to = segment.replies.at(-1)?.meta.page ?? from
    emit({ lane: 'trunk', page, kind: 'summary', delta: from === to ? t('第 {from} 页', { from }) : t('第 {from}–{to} 页', { from, to }) })
    const summarized = await this.summarize(client, segment)
    emit({ lane: 'trunk', page, kind: 'summary', delta: '' })
    return summarized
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
    // A PDF nothing was explained of yet has no file; it begins with its header.
    const header = this.header ? null : this.startRecords(total).header
    appendRecords(this.storePath, [...(header ? [header] : []), skipsRecord(skipped)])
    if (header) {
      this.header = header
      this.totalPages = total
      this.status = 'ok'
    }
    this.skipped = skipped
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
   * The pages after a removed one follow on the page before it. A segment left without any page goes
   * altogether, its system prompt included, so what is explained there next starts afresh.
   */
  removeExplanation(args: { page: number; following: boolean }): ApiResult<DocState> {
    if (this.readonly) return { ok: false, code: 'error', message: t('这份讲解是只读的。') }
    if (this.generating) return { ok: false, code: 'busy', message: t('正在生成中。') }
    if (this.asking) return { ok: false, code: 'busy', message: t('上一个问题还在回答中。') }
    if (!this.header || !this.explanationOf(args.page)) return { ok: false, code: 'error', message: t('这一页的讲解还没有生成。') }
    const before = { lines: this.lines, heads: this.heads }
    // Worked on copies: should the file not take the change, nothing has changed here either.
    this.lines = this.lines.map((l) => ({ ...l, meta: { ...l.meta } }))
    this.heads = new Map(this.heads)
    try {
      const pages = trunkReplies(this.lines).map((reply) => reply.meta.page ?? 0)
      // From the last one back, so that each is the end of the trunk when its turn comes.
      for (const page of pages.reverse()) if (page === args.page || (args.following && page > args.page)) this.cut(page)
      rewriteStore(this.storePath, this.header, this.lines, this.heads, this.skipped)
      this.pruneVectors()
    } catch (error) {
      this.lines = before.lines
      this.heads = before.heads
      throw error
    }
    return { ok: true, value: this.state() }
  }

  /** Takes one page out of the lines in memory. */
  private cut(page: number): void {
    const segments = segmentsOf(this.lines)
    const segment = segments.find((s) => s.replies.some((reply) => reply.meta.page === page))
    const reply = segment?.replies.find((r) => r.meta.page === page)
    if (!segment || !reply) return
    const asked = this.askedWith(reply)
    const gone = new Set<string>()
    if (segment.replies.length === 1) {
      gone.add(segment.system.id)
      for (const line of this.lines) if (line.parent && gone.has(line.parent)) gone.add(line.id)
    } else {
      for (const line of chainTo(this.lines, reply.id)) if (line.meta.lane === 'trunk' && line.meta.page === page) gone.add(line.id)
      // The summary of the segment still being written would cover the page that goes. One that later segments
      // were begun with stays.
      const reopened = segment === segments.at(-1) && reply === segment.replies.at(-1)
      for (const line of this.lines) {
        if (line.parent && gone.has(line.parent) && (line.meta.lane === 'branch' || (reopened && line.meta.lane === 'summary'))) gone.add(line.id)
      }
      const after = this.lines.filter((l) => !gone.has(l.id) && l.parent && gone.has(l.parent))
      for (const line of after) {
        line.parent = asked.parent
        if (line.meta.lane === 'trunk') copySummaries(asked, line)
        this.prefixChanged(segment.system, line)
      }
    }
    this.lines = this.lines.filter((l) => !gone.has(l.id))
    for (const [at, leaf] of this.heads) if (gone.has(leaf)) this.heads.delete(at)
  }

  /**
   * Notes that what comes before `line` is not what it was. Anthropic then no longer accepts the thinking in
   * the replies from there on, and is asked to leave it out (see `dropStaleThinking`).
   */
  private prefixChanged(system: StoreLine, line: StoreLine): void {
    const later = new Set([line.id])
    for (const l of this.lines) {
      if (l.parent && later.has(l.parent)) later.add(l.id)
      if (later.has(l.id) && isAssistant(l) && apiOf(l) === 'anthropic-messages') {
        system.meta.dropStaleThinking = true
        return
      }
    }
  }

  /**
   * Where a removed page belongs when it is explained again: the message it follows, and the page after it
   * when that one then has to follow it. Between two segments, the pages repeated at the start of the later
   * one tell which of the two it was part of.
   */
  private placeOf(page: number): Place {
    const replies = trunkReplies(this.lines)
    const previous = replies.filter((reply) => (reply.meta.page ?? 0) < page).at(-1)
    const next = replies.find((reply) => (reply.meta.page ?? 0) > page)
    if (!next) throw new Error(t('这一页的讲解还没有生成。'))
    const asked = this.askedWith(next)
    const opening = asked.parent ? chainTo(this.lines, asked.parent) : []
    const repeated = Math.max(0, ...opening.filter((l) => l.meta.lane === 'carried').map((l) => l.meta.page ?? 0))
    if (previous && !opening.includes(previous) && page <= repeated) return { after: previous, next: null }
    const after = opening.at(-1)
    if (!after) throw new Error(t('找不到这条消息。'))
    return { after, next: asked }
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
      const { summary, pagePrompt, language } = this.config()
      const current = segmentsOf(this.lines).at(-1)
      const content: Array<{ block: Anthropic.ContentBlockParam; kind: PartKind }> = [
        { block: { type: 'text', text: timeTag(this.now()) }, kind: 'time' },
        { block: { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: args.imageBase64 } }, kind: 'own' },
        { block: { type: 'text', text: fillPagePrompt(pagePrompt, args.page, args.total, language) }, kind: 'own' },
      ]
      if (missing) {
        const place = this.placeOf(args.page)
        const before = chainTo(this.lines, place.after.id)
        const user = newLine(place.after.id, 'trunk', args.page, { role: 'user', content: [] })
        setPieces(user, content)
        if (place.next) copySummaries(place.next, user)
        const reply = await this.complete(client, [...before, user], 'trunk', args.page, emit, null, place)
        return reply.ok ? { ok: true, value: { page: args.page, ...this.display(reply.value) } } : reply
      }
      let start: Start | null = null
      let trunk: StoreLine[]
      if (!this.header) {
        start = this.startRecords(args.total)
        trunk = [start.system]
      } else if (!current) {
        start = { header: null, system: this.systemLine(1) }
        trunk = [start.system]
      } else if (current.summary || (summary.enabled && pagesIn(current) >= summary.every)) {
        // The segment is closed, or full: the next one starts from the summaries. A segment that has its summary
        // is closed for good, whatever the settings say by now: a longer segment length does not reopen it, and
        // the summary that was paid for is used. A full one is summarised first.
        if (!current.summary) {
          // The reader waits for this page meanwhile: say what is being done.
          const summarized = await this.summarizeNoting(client, current, args.page, emit)
          if (!summarized.ok) return summarized
        }
        const summaries = this.summariesText()
        const system = this.systemLine((current.system.meta.segment ?? 1) + 1)
        const carried = this.carriedPages(system, current, summary.keep, summaries)
        start = { header: null, system, carried }
        trunk = [system, ...carried]
        // The summaries open the segment: ahead of the repeated pages when there are any, else ahead of this page.
        if (carried.length === 0) content.splice(1, 0, { block: { type: 'text', text: summaries }, kind: 'summaries' })
      } else {
        trunk = chainTo(this.lines, (current.replies.at(-1) ?? current.system).id)
      }
      const user = newLine(trunk[trunk.length - 1].id, 'trunk', args.page, { role: 'user', content: [] })
      setPieces(user, content)
      const reply = await this.complete(client, [...trunk, user], 'trunk', args.page, emit, start)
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
      const reply = await this.complete(client, chainTo(this.lines, question.id), 'branch', args.page, emit)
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
    if (!question?.parent || !this.header) return { ok: false, code: 'error', message: t('找不到这个问题。') }

    return this.discard(this.header, args.page, question, question.parent)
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
    if (!answer || !parent || !this.header || this.versionsOf(answer).length < 2) return { ok: false, code: 'error', message: t('找不到这条消息。') }
    return this.discard(this.header, args.page, answer, parent)
  }

  /** Removes a message of a page's thread and all that follows it from the file. Without another version the thread ends at `parent`. */
  private discard(header: StoreHeader, page: number, message: StoreLine, parent: string): ApiResult<QaView[]> {
    const versions = this.versionsOf(message)
    const index = versions.indexOf(message)
    const fallback = versions[index - 1] ?? versions[index + 1]

    // The message, from its first step on, and everything that descends from it.
    const doomed = new Set([this.replyStart(message).id])
    for (const line of this.lines) if (line.parent && doomed.has(line.parent)) doomed.add(line.id)
    const kept = this.lines.filter((l) => !doomed.has(l.id))
    const heads = new Map(this.heads)

    this.lines = kept
    heads.set(page, fallback ? this.leafUnder(fallback).id : parent)
    rewriteStore(this.storePath, header, kept, heads, this.skipped)
    this.heads = heads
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
    const leaf = this.leafUnder(target).id
    if (!this.readonly) {
      appendRecords(this.storePath, [{ type: 'head', page: args.page, leaf, at: new Date().toISOString() }])
    }
    this.heads.set(args.page, leaf)
    return { ok: true, value: this.thread(args.page) }
  }

  /** A message on the page's current thread, by id and whose it is. */
  private find(page: number, id: string, role: 'user' | 'assistant'): StoreLine | undefined {
    return threadOf(this.lines, this.heads.get(page)).find((l) => l.id === id && isQuestion(l) === (role === 'user'))
  }

  /** A question as it is sent and stored. Throws when an image is not one the API accepts. */
  private questionLine(parent: string, page: number, { text, images }: Question): StoreLine {
    const asked = questionContent(text, images)
    // Every question says when it was asked: see `timeTag`.
    const content = [{ type: 'text' as const, text: timeTag(this.now()) }, ...(typeof asked === 'string' ? [{ type: 'text' as const, text: asked }] : asked)]
    const line = newLine(parent, 'branch', page, { role: 'user', content })
    line.meta.parts = content.map((_, i) => (i === 0 ? 'time' : 'own'))
    return line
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
    const reply = await this.complete(client, [...chainTo(this.lines, parent), ...asked], 'branch', page, emit)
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
   * Sends `chain` (which ends with the user messages to answer) and, on
   * success, appends the reply, together with those user messages that are new
   * and preceded by `start` when the reply opens a new file or segment. While
   * the model asks to look at pages, the pages are handed to it and the request
   * is repeated; those in-between messages are stored as steps of the reply.
   * Nothing is written for a page or a summary that failed. A question is kept
   * whatever became of it, since another model may well answer it: an answer
   * that was stopped, refused or failed is written as far as it got, ending
   * with a note that says so. Only another answer to a question that has one
   * leaves no trace when nothing came of it.
   *
   * Questions the reader writes in the meantime join the next request there is:
   * they follow the results of the tools the model has just used.
   */
  private async complete(
    client: Backend,
    asStored: StoreLine[],
    lane: 'trunk' | 'branch' | 'summary',
    page: number,
    emit: Emit,
    start: Start | null = null,
    /** Set when the reply does not go to the end of the file. */
    place: Place | null = null,
  ): Promise<ApiResult<StoreLine>> {
    const user = asStored[asStored.length - 1]
    const stored = asStored[0]
    // None when a question is answered again.
    const fresh = asStored.filter((l) => l.meta.lane === lane && !this.lines.includes(l))
    const added: StoreLine[] = []
    // What went wrong with an answer that is kept as far as it got.
    let failed: { code: FailureCode | 'refusal' | 'stale-thinking'; message: string } | null = null
    const chain = [{ ...stored, raw: this.systemMessage() }, ...asStored.slice(1)]
    // The model may look something up while it answers: the vectors that are missing are worked out meanwhile.
    if (lane === 'branch') this.indexAsked()
    try {
      const { profile, model, effort, cache, web } = this.config()
      // Set once the reader agreed to go on without thinking the API no longer accepts in this segment.
      const dropStale = stored.meta.dropStaleThinking === true
      // An answer can be stopped by the reader; a page, once asked for, is always finished.
      const signal = lane === 'branch' ? AbortSignal.any([this.aborter.signal, this.askAborter.signal]) : this.aborter.signal
      for (let round = 0; ; round++) {
        // Worked out for every request: a tool the model has just called must be defined in the next one.
        const sent = [...chain, ...added]
        // The API's own web tools take the place of the app's, which have the same names. An API without a
        // reader of its own keeps the app's; one without a search of its own has none.
        const native = { search: web.native === true && hasNativeSearch(client.api), fetch: web.native === true && web.fetch !== null && hasNativeFetch(client.api) }
        const tools = toolsFor({ search: web.search !== null && !web.native, fetch: web.fetch !== null && !native.fetch, clock: usesTool(sent, TIME_TOOL) })
        const breakOff = (): void => {
          const note = newLine((added.at(-1) ?? user).id, lane, page, { role: 'user', content: failed ? FAILED_NOTE : STOPPED_NOTE })
          note.meta.step = true
          note.meta.stopped = true
          if (failed) note.meta.failed = failed.message
          added.push(note)
        }
        const written = (raw: unknown): StoreLine => {
          const line = newLine((added.at(-1) ?? user).id, lane, page, raw)
          // The reply has the shape of the API that wrote it, and says which.
          line.meta.api_type = client.api
          line.meta.by = effort ? { profile, model, effort } : { profile, model }
          added.push(line)
          return line
        }
        const turn = await client.send({
          model, effort, cache, chain: sent, tools, native, dropStaleThinking: dropStale, signal,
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
            const { usage } = replyOf(line)
            if (usage) this.onUsage(model, usage)
          }
          // Another answer to a question that has one already, stopped before it began: nothing to keep.
          if (added.length === 0 && fresh.length === 0) throw turn.cause ?? turn
          if (turn.cause) failed = this.failureOf(turn.cause, stored)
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
        if (calls.length === 0 && !turn.paused) break
        if (round >= MAX_TOOL_ROUNDS) {
          if (lane === 'branch') {
            failed = { code: 'error', message: t('模型连续使用工具的次数过多，已停止。') }
            line.meta.step = true
            // The calls it ended with still need a result, or the conversation could not go on from here.
            if (calls.length) {
              const unanswered = newLine(line.id, lane, page, { role: 'user', content: calls.map((call) => ({ type: 'tool_result', tool_use_id: call.id, is_error: true, content: TOO_MANY_TOOLS })) })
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
        const handed = newLine(line.id, lane, page, { role: 'user', content: more.length ? [...results, { type: 'text', text: MORE_ASKED }] : results })
        handed.meta.step = true
        added.push(handed)
        added.push(...this.questionLines(handed.id, page, more))
      }
      const reply = added[added.length - 1]
      // Explained after all: no longer a page to leave out.
      const unskipped = lane === 'trunk' && this.skipped.delete(page)
      if (place && this.header) {
        this.insert(this.header, [...fresh, ...added], place)
        return { ok: true, value: reply }
      }
      const records = [...(start ? [start.system, ...(start.carried ?? [])] : []), ...fresh, ...added]
      // A page marked to be left out meanwhile may have begun the file already.
      const header = this.header ? null : start?.header
      const whole = this.behind && this.header
      const write = (): void => {
        if (whole) rewriteStore(this.storePath, whole, [...this.lines, ...records], new Map([...this.heads, ...(lane === 'branch' ? [[page, reply.id] as const] : [])]), this.skipped)
        else appendRecords(this.storePath, [...(header ? [header] : []), ...records, ...(unskipped ? [skipsRecord(this.skipped)] : [])])
        this.behind = false
      }
      let unwritten: string | null = null
      try {
        write()
      } catch (error) {
        if (lane !== 'branch') throw error
        // A question is not lost for that: it stays here, and goes into the file with the next one.
        this.behind = true
        unwritten = error instanceof Error ? error.message : String(error)
      }
      if (header) {
        this.header = header
        this.status = 'ok'
      }
      this.lines.push(...records)
      if (lane === 'branch') {
        this.heads.set(page, reply.id)
        this.indexAsked()
      }
      if (unwritten !== null) return { ok: false, code: 'error', message: t('没能写入课件的记录文件：{detail}', { detail: unwritten }), thread: this.thread(page) }
      if (failed) return { ok: false, ...failed, thread: this.thread(page) }
      return { ok: true, value: reply }
    } catch (error) {
      return { ok: false, ...this.failureOf(error instanceof Stopped ? (error.cause ?? error) : error, stored) }
    }
  }

  /** What to tell of a request that failed. `system`: the line its segment begins with. */
  private failureOf(error: unknown, system: StoreLine): { code: FailureCode | 'stale-thinking'; message: string } {
    // The prompt and the tools are whatever the app has now. When they differ from what this segment's thinking was
    // written under, the API refuses. Going on means losing that thinking, so the reader is asked first.
    if (isStaleThinking(error) && system.meta.dropStaleThinking !== true && this.lines.some((l) => l.id === system.id)) {
      this.refusedSegment = system.id
      return { code: 'stale-thinking', message: t('接口拒绝了这次请求：这一段对话里已有的思考内容是在不同的系统提示词或工具设置下生成的。') }
    }
    return classifyError(error)
  }

  /** Puts the messages of a page between those already there, in memory and in the file. */
  private insert(header: StoreHeader, written: StoreLine[], { after, next }: Place): void {
    const at = next ? this.lines.indexOf(next) : this.lines.indexOf(after) + 1
    const lines = [...this.lines.slice(0, at), ...written, ...this.lines.slice(at)]
    if (next) {
      next.parent = written[written.length - 1].id
      dropSummaries(next)
      this.prefixChanged(chainTo(lines, after.id)[0], next)
    }
    this.lines = lines
    rewriteStore(this.storePath, header, lines, this.heads, this.skipped)
  }

  /**
   * The reader's yes after a `stale-thinking` refusal: marks the refused segment in the file, so this and
   * every later request of it ask the API to drop the thinking it no longer accepts.
   */
  dropStaleThinking(): ApiResult<true> {
    const system = this.lines.find((l) => l.id === this.refusedSegment)
    if (this.readonly || !this.header || !system) return { ok: false, code: 'error', message: t('没有需要处理的请求。') }
    system.meta.dropStaleThinking = true
    rewriteStore(this.storePath, this.header, this.lines, this.heads, this.skipped)
    this.refusedSegment = null
    return { ok: true, value: true }
  }
}
