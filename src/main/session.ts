import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import type {
  Effort, ReplyUsage,
  ApiResult, CacheSettings, DocState, ImageAttachment, OpenResult, OpenStatus, PageView, QaView, Source, StoreHeader, StoreLine, StreamEvent,
  SegmentState, SummarySettings,
} from '../shared/types'
import { hasNativeFetch, hasNativeSearch, type Backend } from './backend'
import { actionOf, classifyError, isAssistant, isStaleThinking, questionContent, toDisplay } from './claude'
import { t } from './i18n'
import { apiOf, replyOf } from './replies'
import {
  NOTES_TOOL, TIME_TOOL, describeTime, timeTag,
  MAX_TOOL_ROUNDS, REQUEST, SUMMARY_INTRO, isFetchTool, isSearchTool, VIEW_PAGE_TOOL, carriedNote, DEFAULT_LANGUAGE, fillSystemPrompt, fillPagePrompt, fillSummaryPrompt, toolsFor,
} from './config'
import { urlKey } from '../shared/citations'
import { formatHits, formatPage, sourcesIn, type SearchHit } from './sources'
import { MAX_NOTES_READ, appendTo, mergeSave, notesPathFor, readNotes, replaceIn, writeNotes } from './notes'
import {
  appendRecords, archiveStore, chainTo, loadStore, newLine, rewriteStore, skipsRecord, roleOf, segmentsOf, stepsBefore, storePathFor, threadOf,
  pagesIn, trunkReplies, type Segment,
} from './store'

type Emit = (event: StreamEvent) => void

/** Renders a page of the open PDF as a JPEG (base64), or resolves with null when it cannot. */
export type PageRenderer = (page: number) => Promise<string | null>

/** Where a page goes that is explained again: the message it follows, and the one that is to follow it. */
type Place = { after: StoreLine; next: StoreLine | null }

type Content = { content?: unknown }

/** The summaries that open a segment, where they stand in the message of its first page. */
const summariesIn = (line: StoreLine): Anthropic.TextBlockParam[] => {
  const content = (line.raw as Content).content
  return Array.isArray(content) ? (content as Anthropic.TextBlockParam[]).filter((b) => b.type === 'text' && b.text.startsWith(SUMMARY_INTRO)) : []
}

/** Gives a page's message the summaries another one has. They come after the time, ahead of the screenshot. */
function copySummaries(from: StoreLine, to: StoreLine): void {
  const summaries = summariesIn(from)
  const content = (to.raw as Content).content
  if (summaries.length && Array.isArray(content)) to.raw = { ...(to.raw as object), content: [...content.slice(0, 1), ...summaries, ...content.slice(1)] }
}

function dropSummaries(line: StoreLine): void {
  const summaries = new Set<unknown>(summariesIn(line))
  if (summaries.size) line.raw = { ...(line.raw as object), content: ((line.raw as Content).content as unknown[]).filter((b) => !summaries.has(b)) }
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
  /** The clock messages are stamped with; the computer's own when left out. */
  now?: () => Date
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
  ) {}

  /** The time messages are stamped with. */
  private now(): Date {
    return this.config().now?.() ?? new Date()
  }

  private get notesPath(): string {
    return notesPathFor(this.pdfPath)
  }

  static open(
    pdfPath: string,
    config: () => RunConfig,
    onUsage: UsageSink = () => {},
    renderPage: PageRenderer = async () => null,
    onNotes: (text: string) => void = () => {},
  ): { session: Session; result: OpenResult } {
    const data = readFileSync(pdfPath)
    const sha256 = createHash('sha256').update(data).digest('hex')
    const session = new Session(pdfPath, storePathFor(pdfPath), sha256, config, onUsage, renderPage, onNotes)
    session.load()
    return { session, result: { state: session.state(), pdfData: new Uint8Array(data), paused: false, notes: readNotes(session.notesPath) } }
  }

  private load(): void {
    const { header, lines, heads, skipped } = loadStore(this.storePath)
    this.skipped = skipped
    this.header = header
    this.lines = lines
    this.heads = heads
    this.totalPages = header?.pdf.pages ?? 0
    if (!header) this.status = 'new'
    else if (header.pdf.sha256 !== this.sha256) this.status = 'pdf-changed'
    else this.status = 'ok'
  }

  /** A context made for another version of the PDF can be read but not continued. */
  private get readonly(): boolean {
    return this.status === 'pdf-changed'
  }

  state(): DocState {
    const trunk: PageView[] = trunkReplies(this.lines).map((line) => ({ page: line.meta.page ?? 0, ...this.display(line) }))
    const branches: Record<number, QaView[]> = {}
    for (const page of this.heads.keys()) {
      const thread = this.thread(page)
      if (thread.length) branches[page] = thread
    }
    return {
      pdfPath: this.pdfPath,
      name: basename(this.pdfPath),
      storePath: this.storePath,
      status: this.status,
      model: this.config().model,
      trunk,
      skipped: [...this.skipped],
      branches,
    }
  }

  /** The page's question thread as the interface shows it. */
  private thread(page: number): QaView[] {
    // An answer during which the model looked at pages is several messages; it is shown as its last one.
    const shown = threadOf(this.lines, this.heads.get(page)).filter((l) => !l.meta.step)
    return shown.map((line) => {
      const view: QaView = { id: line.id, role: isAssistant(line) ? 'assistant' : 'user', ...this.display(line) }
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
    const role = roleOf(line)
    return this.lines
      .filter(
        (l) =>
          l.parent === first.parent && l.meta.lane === 'branch' && l.meta.page === line.meta.page && roleOf(l) === role &&
          // A page handed back to the model is a user message too, but not a question.
          (role === 'assistant' || !l.meta.step),
      )
      .map((l) => this.replyEnd(l))
  }

  /** A reply as the interface shows it: its last message, with the page-viewing messages before it folded in. */
  private display(line: StoreLine): ReturnType<typeof toDisplay> {
    const view = toDisplay(line, stepsBefore(this.lines, line))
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

  /** The first message of the reply that ends at `line`. */
  private replyStart(line: StoreLine): StoreLine {
    return stepsBefore(this.lines, line)[0] ?? line
  }

  /** The last message of the reply that starts at `line`. */
  private replyEnd(line: StoreLine): StoreLine {
    let current = line
    while (current.meta.step) {
      const next = this.lines.find((l) => l.parent === current.id)
      if (!next) break
      current = next
    }
    return current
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

  close(): void {
    this.aborter.abort()
  }

  /**
   * Stops the answer being written. Like a page stopped half way, nothing of it is saved: the thread stays
   * as it was before the question was sent.
   */
  stopAnswer(): void {
    this.askAborter.abort()
  }

  reset(): DocState {
    archiveStore(this.storePath)
    this.load()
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
      version: 2,
      request: REQUEST,
      pdf: { sha256: this.sha256, pages },
      createdAt: new Date().toISOString(),
    }
    return { header, system: this.systemLine(1) }
  }

  /** The line that starts a segment. */
  private systemLine(segment: number): StoreLine {
    const { systemPrompt, language } = this.config()
    // Filled in here, so the file holds the prompt as it is sent, and a segment keeps the language it began in.
    const line = newLine(null, 'system', null, { role: 'system', content: fillSystemPrompt(systemPrompt, language ?? DEFAULT_LANGUAGE) })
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
    const note = missing.length ? `\n\n其中第 ${missing.join('、')} 页没有讲解过，跳过，不要编写。` : ''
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
      const content = (asked?.raw as { content?: unknown } | undefined)?.content
      const text = toDisplay(reply).text
      if (!Array.isArray(content) || !text) return []
      // A page that opened its own segment was sent with the summaries of that time: those are not part of the page.
      const blocks = (content as Anthropic.ContentBlockParam[]).filter((b) => !(b.type === 'text' && b.text.startsWith(SUMMARY_INTRO)))
      return [{ page: reply.meta.page, blocks, text }]
    })
    const lines: StoreLine[] = []
    for (const [i, { page, blocks, text }] of pages.entries()) {
      const note = `${summaries}\n\n${carriedNote(pages[0].page ?? 0, pages[pages.length - 1].page ?? 0)}`
      const content = i === 0 ? [{ type: 'text' as const, text: note }, ...blocks] : blocks
      const user = newLine((lines.at(-1) ?? system).id, 'carried', page, { role: 'user', content })
      const answer = newLine(user.id, 'carried', page, { role: 'assistant', content: [{ type: 'text', text }] })
      // Written here as plain text in Anthropic's shape, whichever API the explanation first came from.
      answer.meta.api_type = 'anthropic'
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
  ): Promise<Anthropic.ToolResultBlockParam> {
    if (call.name === VIEW_PAGE_TOOL) return this.viewPage(call, visible)
    if (call.name === NOTES_TOOL) return this.useNotes(call)
    if (call.name === TIME_TOOL) return { type: 'tool_result', tool_use_id: call.id, content: describeTime(new Date()) }
    const input = (call.input ?? {}) as { query?: unknown; count?: unknown; url?: unknown }
    const count = Number.isFinite(Number(input.count)) && input.count != null ? Math.round(Number(input.count)) : null
    const result = (content: string): Anthropic.ToolResultBlockParam => ({ type: 'tool_result', tool_use_id: call.id, content })
    try {
      if (isSearchTool(call.name) && web.search) {
        const hits = await web.search(String(input.query ?? ''), count, signal)
        return result(hits.length ? formatHits(hits) : '没有找到结果。')
      }
      if (isFetchTool(call.name) && web.fetch) {
        const page = await web.fetch(String(input.url ?? ''), signal)
        return result(formatPage(page.url, page.text))
      }
      throw new Error('这个工具现在不可用。')
    } catch (error) {
      // Stopping the request is not a tool failure.
      if (signal.aborted) throw error
      const message = error instanceof Error ? error.message : String(error)
      return { type: 'tool_result', tool_use_id: call.id, is_error: true, content: message }
    }
  }

  /** Answers a call of the notes tool. Reading and writing happen in one go, so calls cannot interleave. */
  private useNotes(call: { id: string; name: string; input: unknown }): Anthropic.ToolResultBlockParam {
    const input = (call.input ?? {}) as { action?: unknown; text?: unknown; old_text?: unknown; new_text?: unknown }
    const action = input.action
    const text = (value: unknown): string => (typeof value === 'string' ? value : '')
    try {
      const current = readNotes(this.notesPath)
      if (action !== 'read' && action !== 'append' && action !== 'edit') throw new Error('action 必须是 read、append 或 edit。')
      if (action === 'read') {
        const shown = current.length > MAX_NOTES_READ ? `${current.slice(0, MAX_NOTES_READ)}\n\n（笔记较长，后面的内容已省略。）` : current
        return { type: 'tool_result', tool_use_id: call.id, content: current.trim() ? shown : '笔记还是空的。' }
      }
      const next = action === 'append' ? appendTo(current, text(input.text)) : replaceIn(current, text(input.old_text), text(input.new_text))
      writeNotes(this.notesPath, next)
      this.onNotes(next)
      return { type: 'tool_result', tool_use_id: call.id, content: action === 'append' ? '已追加到笔记末尾。' : '已修改笔记。' }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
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
      return fail(`没有这一页。课件共 ${total} 页，页码从 1 开始。`)
    }
    const data = this.storedImage(page) ?? (await this.renderPage(page).catch(() => null))
    if (!data) return fail(`没能取得第 ${page} 页的截图。`)
    const explanation = this.explanationOf(page)
    let note = `第 ${page} 页的截图。`
    if (!explanation) note += '这一页还没有讲解过。'
    else if (!visible.includes(explanation)) note += `\n\n当时对这一页的讲解：\n\n${this.display(explanation).text}`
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
    return { enabled: summary.enabled, every: summary.every, pages: current ? pagesIn(current) : 0, summarized: Boolean(current?.summary) }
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
      if (later.has(l.id) && isAssistant(l) && apiOf(l) === 'anthropic') {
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
      const content: Anthropic.ContentBlockParam[] = [
        { type: 'text', text: timeTag(this.now()) },
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: args.imageBase64 } },
        { type: 'text', text: fillPagePrompt(pagePrompt, args.page, args.total, language) },
      ]
      if (missing) {
        const place = this.placeOf(args.page)
        const before = chainTo(this.lines, place.after.id)
        const user = newLine(place.after.id, 'trunk', args.page, { role: 'user', content })
        if (place.next) copySummaries(place.next, user)
        const reply = await this.complete(client, [...before, user], 'trunk', args.page, emit, null, true, place)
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
        if (carried.length === 0) content.splice(1, 0, { type: 'text', text: summaries })
      } else {
        trunk = chainTo(this.lines, (current.replies.at(-1) ?? current.system).id)
      }
      const user = newLine(trunk[trunk.length - 1].id, 'trunk', args.page, { role: 'user', content })
      const reply = await this.complete(client, [...trunk, user], 'trunk', args.page, emit, start)
      if (!reply.ok) return reply
      return { ok: true, value: { page: args.page, ...this.display(reply.value) } }
    } finally {
      this.generating = false
      this.writing = null
    }
  }

  /** Adds a question to the end of one page's thread. The thread only sees the trunk up to that page. */
  async ask(
    client: Backend,
    args: { page: number; text: string; images?: ImageAttachment[] },
    emit: Emit,
  ): Promise<ApiResult<QaView[]>> {
    return this.inThread(args.page, async (explanation) => {
      const parent = this.heads.get(args.page) ?? explanation.id
      return this.question(client, parent, args.page, args.text, args.images, emit)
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
      const reply = await this.complete(client, chainTo(this.lines, question.id), 'branch', args.page, emit, null, false)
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
      return this.question(client, question.parent, args.page, args.text, args.images, emit)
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

  /** A message on the page's current thread, by id and role. */
  private find(page: number, id: string, role: 'user' | 'assistant'): StoreLine | undefined {
    return threadOf(this.lines, this.heads.get(page)).find((l) => l.id === id && roleOf(l) === role)
  }

  /** Sends a new question after `parent` and returns the thread with it and its answer at the end. */
  private async question(
    client: Backend,
    parent: string,
    page: number,
    text: string,
    images: ImageAttachment[] | undefined,
    emit: Emit,
  ): Promise<ApiResult<QaView[]>> {
    let content: Anthropic.ContentBlockParam[]
    try {
      const asked = questionContent(text, images)
      // Every question says when it was asked: see `timeTag`.
      content = [{ type: 'text', text: timeTag(this.now()) }, ...(typeof asked === 'string' ? [{ type: 'text' as const, text: asked }] : asked)]
    } catch (error) {
      return { ok: false, code: 'error', message: error instanceof Error ? error.message : String(error) }
    }
    const user = newLine(parent, 'branch', page, { role: 'user', content })
    const reply = await this.complete(client, [...chainTo(this.lines, parent), user], 'branch', page, emit)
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
      return await run(explanation)
    } finally {
      this.asking = false
    }
  }

  /**
   * Sends `chain` (whose last line is the user message to answer) and, on
   * success, appends the reply, together with that user message when it is new
   * and preceded by `start` when the reply opens a new file or segment. While
   * the model asks to look at pages, the pages are handed to it and the request
   * is repeated; those in-between messages are stored as steps of the reply.
   * Nothing is written for a failed or refused request, so the file never holds
   * an unanswered message and a failed regeneration changes nothing.
   */
  private async complete(
    client: Backend,
    chain: StoreLine[],
    lane: 'trunk' | 'branch' | 'summary',
    page: number,
    emit: Emit,
    start: Start | null = null,
    userIsNew = true,
    /** Set when the reply does not go to the end of the file. */
    place: Place | null = null,
  ): Promise<ApiResult<StoreLine>> {
    const user = chain[chain.length - 1]
    try {
      const { profile, model, effort, cache, web } = this.config()
      // Set once the reader agreed to go on without thinking the API no longer accepts in this segment.
      const dropStale = chain[0].meta.dropStaleThinking === true
      // An answer can be stopped by the reader; a page, once asked for, is always finished.
      const signal = lane === 'branch' ? AbortSignal.any([this.aborter.signal, this.askAborter.signal]) : this.aborter.signal
      const added: StoreLine[] = []
      for (let round = 0; ; round++) {
        // Worked out for every request: a tool the model has just called must be defined in the next one.
        const sent = [...chain, ...added]
        // The API's own web tools take the place of the app's, which have the same names. An API without a
        // reader of its own keeps the app's; one without a search of its own has none.
        const native = { search: web.native === true && hasNativeSearch(client.api), fetch: web.native === true && web.fetch !== null && hasNativeFetch(client.api) }
        const tools = toolsFor({ search: web.search !== null && !web.native, fetch: web.fetch !== null && !native.fetch, clock: usesTool(sent, TIME_TOOL) })
        const turn = await client.send({
          model, effort, cache, chain: sent, tools, native, dropStaleThinking: dropStale, signal,
          onDelta: (d) => {
            if (lane !== 'summary') emit({ lane, page, ...d })
          },
        })
        // A refused request was still billed, so it counts too.
        if (turn.usage) this.onUsage(model, turn.usage)
        if (turn.refused) {
          return { ok: false, code: 'refusal', message: t('模型拒绝了这次请求，没有保存任何内容。') }
        }
        const line = newLine((added.at(-1) ?? user).id, lane, page, turn.raw)
        // The reply has the shape of the API that wrote it, and says which.
        line.meta.api_type = client.api
        line.meta.by = effort ? { profile, model, effort } : { profile, model }
        added.push(line)
        const calls = turn.calls
        if (calls.length === 0 && !turn.paused) break
        if (round >= MAX_TOOL_ROUNDS) {
          return { ok: false, code: 'error', message: t('模型连续查看页面的次数过多，已停止，没有保存任何内容。') }
        }
        line.meta.step = true
        // Broken off by the API in the middle of its own tools: sent back as it is, the turn goes on.
        if (calls.length === 0) continue
        // The reader sees what is being done while it is done.
        if (lane !== 'summary') {
          for (const call of calls) {
            const action = actionOf(call)
            if (action) emit({ lane, page, kind: 'action', action })
          }
        }
        // The model can ask for several things in one reply; they run side by side and go back together, in its order.
        const results = await Promise.all(calls.map((call) => this.runTool(call, chain, web, signal)))
        const handed = newLine(line.id, lane, page, { role: 'user', content: results })
        handed.meta.step = true
        added.push(handed)
      }
      const reply = added[added.length - 1]
      // Explained after all: no longer a page to leave out.
      const unskipped = lane === 'trunk' && this.skipped.delete(page)
      if (place && this.header) {
        this.insert(this.header, [user, ...added], place)
        return { ok: true, value: reply }
      }
      const written = [...(start ? [start.system, ...(start.carried ?? [])] : []), ...(userIsNew ? [user] : []), ...added]
      // A page marked to be left out meanwhile may have begun the file already.
      const header = this.header ? null : start?.header
      appendRecords(this.storePath, [...(header ? [header] : []), ...written, ...(unskipped ? [skipsRecord(this.skipped)] : [])])
      if (header) {
        this.header = header
        this.status = 'ok'
      }
      this.lines.push(...written)
      if (lane === 'branch') this.heads.set(page, reply.id)
      return { ok: true, value: reply }
    } catch (error) {
      // The tools are whatever the app has now. When they differ from what this segment's thinking was
      // written under, the API refuses. Going on means losing that thinking, so the reader is asked first.
      if (isStaleThinking(error) && chain[0].meta.dropStaleThinking !== true && this.lines.includes(chain[0])) {
        this.refusedSegment = chain[0].id
        return {
          ok: false,
          code: 'stale-thinking',
          message: t('接口拒绝了这次请求：这一段对话里已有的思考内容是在不同的工具设置下生成的。'),
        }
      }
      return { ok: false, ...classifyError(error) }
    }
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
