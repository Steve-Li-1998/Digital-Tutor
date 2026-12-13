import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import type {
  ApiResult, CacheSettings, DocState, ImageAttachment, OpenResult, OpenStatus, PageView, QaView, StoreHeader, StoreLine, StreamEvent,
} from '../shared/types'
import { classifyError, isAssistant, questionContent, streamReply, toDisplay, toRequest } from './claude'
import { REQUEST, fillPagePrompt } from './config'
import type { ApiUsage } from './usage'
import {
  appendRecords, archiveStore, chainTo, loadStore, newLine, roleOf, storePathFor, threadOf, trunkChain, trunkReplies,
} from './store'

type Emit = (event: StreamEvent) => void

/** Called with the token counts of every completed request. */
export type UsageSink = (model: string, usage: ApiUsage) => void

/**
 * The settings a session generates with, read fresh for every request. The
 * model can change between requests: the context file is append-only, so a
 * new model simply continues it, and each reply records which model wrote it.
 */
export interface RunConfig {
  model: string
  systemPrompt: string
  pagePrompt: string
  cache: CacheSettings
}

/** One open PDF and its context file. */
export class Session {
  private header: StoreHeader | null = null
  private lines: StoreLine[] = []
  /** For each page with questions: the id its thread currently ends at. */
  private heads = new Map<number, string>()
  private status: OpenStatus = 'new'
  private generating = false
  private asking = false
  private readonly aborter = new AbortController()

  private constructor(
    private readonly pdfPath: string,
    private readonly storePath: string,
    private readonly sha256: string,
    private readonly config: () => RunConfig,
    private readonly onUsage: UsageSink,
  ) {}

  static open(pdfPath: string, config: () => RunConfig, onUsage: UsageSink = () => {}): { session: Session; result: OpenResult } {
    const data = readFileSync(pdfPath)
    const sha256 = createHash('sha256').update(data).digest('hex')
    const session = new Session(pdfPath, storePathFor(pdfPath), sha256, config, onUsage)
    session.load()
    return { session, result: { state: session.state(), pdfData: new Uint8Array(data) } }
  }

  private load(): void {
    const { header, lines, heads } = loadStore(this.storePath)
    this.header = header
    this.lines = lines
    this.heads = heads
    if (!header) this.status = 'new'
    else if (header.pdf.sha256 !== this.sha256) this.status = 'pdf-changed'
    else this.status = 'ok'
  }

  /** A context made for another version of the PDF can be read but not continued. */
  private get readonly(): boolean {
    return this.status === 'pdf-changed'
  }

  state(): DocState {
    const trunk: PageView[] = trunkReplies(this.lines).map((line, i) => ({ page: i + 1, ...toDisplay(line) }))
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
      branches,
    }
  }

  /** The page's question thread as the interface shows it. */
  private thread(page: number): QaView[] {
    return threadOf(this.lines, this.heads.get(page)).map((line) => ({
      id: line.id,
      role: isAssistant(line) ? 'assistant' : 'user',
      ...toDisplay(line),
    }))
  }

  close(): void {
    this.aborter.abort()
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
  private startRecords(pages: number): { header: StoreHeader; system: StoreLine } {
    const { model, systemPrompt } = this.config()
    const header: StoreHeader = {
      type: 'header',
      version: 1,
      provider: 'anthropic',
      model,
      request: REQUEST,
      pdf: { sha256: this.sha256, pages },
      createdAt: new Date().toISOString(),
    }
    return { header, system: newLine(null, 'system', null, { role: 'system', content: systemPrompt }) }
  }

  /** Extends the trunk by one page: page screenshot in, explanation out. */
  async generatePage(
    client: Anthropic,
    args: { page: number; total: number; imageBase64: string },
    emit: Emit,
  ): Promise<ApiResult<PageView>> {
    if (this.readonly) return { ok: false, code: 'error', message: '这份讲解是只读的。' }
    if (this.generating) return { ok: false, code: 'busy', message: '正在生成中。' }
    const expected = trunkReplies(this.lines).length + 1
    if (args.page !== expected) {
      return { ok: false, code: 'error', message: `应生成第 ${expected} 页，收到的是第 ${args.page} 页。` }
    }
    this.generating = true
    try {
      const start = this.header ? null : this.startRecords(args.total)
      const trunk = start ? [start.system] : trunkChain(this.lines)
      const user = newLine(trunk[trunk.length - 1].id, 'trunk', args.page, {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: args.imageBase64 } },
          { type: 'text', text: fillPagePrompt(this.config().pagePrompt, args.page, args.total) },
        ],
      })
      const reply = await this.complete(client, [...trunk, user], 'trunk', args.page, emit, start)
      if (!reply.ok) return reply
      return { ok: true, value: { page: args.page, ...toDisplay(reply.value) } }
    } finally {
      this.generating = false
    }
  }

  /** Adds a question to the end of one page's thread. The thread only sees the trunk up to that page. */
  async ask(
    client: Anthropic,
    args: { page: number; text: string; images?: ImageAttachment[] },
    emit: Emit,
  ): Promise<ApiResult<QaView[]>> {
    return this.inThread(args.page, async (explanation) => {
      const parent = this.heads.get(args.page) ?? explanation.id
      return this.question(client, parent, args.page, args.text, args.images, emit)
    })
  }

  /** Writes a new answer to the same question. The old answer and everything after it leave the thread. */
  async regenerateAnswer(
    client: Anthropic,
    args: { page: number; answerId: string },
    emit: Emit,
  ): Promise<ApiResult<QaView[]>> {
    return this.inThread(args.page, async () => {
      const answer = this.find(args.page, args.answerId, 'assistant')
      const question = answer && this.lines.find((l) => l.id === answer.parent)
      if (!question) return { ok: false, code: 'error', message: '找不到这个回答。' }
      const reply = await this.complete(client, chainTo(this.lines, question.id), 'branch', args.page, emit, null, false)
      return reply.ok ? { ok: true, value: this.thread(args.page) } : reply
    })
  }

  /** Asks a reworded question in place of an earlier one. That question and everything after it leave the thread. */
  async editQuestion(
    client: Anthropic,
    args: { page: number; questionId: string; text: string; images?: ImageAttachment[] },
    emit: Emit,
  ): Promise<ApiResult<QaView[]>> {
    return this.inThread(args.page, async () => {
      const question = this.find(args.page, args.questionId, 'user')
      if (!question?.parent) return { ok: false, code: 'error', message: '找不到这个问题。' }
      return this.question(client, question.parent, args.page, args.text, args.images, emit)
    })
  }

  /** Removes a question and everything after it from the thread. Nothing is sent to the model. */
  deleteQuestion(args: { page: number; questionId: string }): ApiResult<QaView[]> {
    if (this.readonly) return { ok: false, code: 'error', message: '这份讲解是只读的。' }
    if (this.asking) return { ok: false, code: 'busy', message: '上一个问题还在回答中。' }
    const question = this.find(args.page, args.questionId, 'user')
    if (!question?.parent) return { ok: false, code: 'error', message: '找不到这个问题。' }
    appendRecords(this.storePath, [{ type: 'head', page: args.page, leaf: question.parent, at: new Date().toISOString() }])
    this.heads.set(args.page, question.parent)
    return { ok: true, value: this.thread(args.page) }
  }

  /** A message on the page's current thread, by id and role. */
  private find(page: number, id: string, role: 'user' | 'assistant'): StoreLine | undefined {
    return threadOf(this.lines, this.heads.get(page)).find((l) => l.id === id && roleOf(l) === role)
  }

  /** Sends a new question after `parent` and returns the thread with it and its answer at the end. */
  private async question(
    client: Anthropic,
    parent: string,
    page: number,
    text: string,
    images: ImageAttachment[] | undefined,
    emit: Emit,
  ): Promise<ApiResult<QaView[]>> {
    let content: Anthropic.MessageParam['content']
    try {
      content = questionContent(text, images)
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
    if (this.readonly) return { ok: false, code: 'error', message: '这份讲解是只读的。' }
    if (this.asking) return { ok: false, code: 'busy', message: '上一个问题还在回答中。' }
    const explanation = trunkReplies(this.lines)[page - 1]
    if (!explanation) return { ok: false, code: 'error', message: '这一页的讲解还没有生成。' }
    this.asking = true
    try {
      return await run(explanation)
    } finally {
      this.asking = false
    }
  }

  /**
   * Sends `chain` (whose last line is the user message to answer) and, on
   * success, appends the reply, together with that user message when it is new
   * and preceded by the header and system line if this is the file's first
   * reply. Nothing is written for a failed or refused request, so the file
   * never holds an unanswered message and a failed regeneration changes nothing.
   */
  private async complete(
    client: Anthropic,
    chain: StoreLine[],
    lane: 'trunk' | 'branch',
    page: number,
    emit: Emit,
    start: { header: StoreHeader; system: StoreLine } | null = null,
    userIsNew = true,
  ): Promise<ApiResult<StoreLine>> {
    const user = chain[chain.length - 1]
    try {
      const { model, cache } = this.config()
      const message = await streamReply(client, model, cache, toRequest(chain), this.aborter.signal, (d) =>
        emit({ lane, page, ...d }),
      )
      // A refused request was still billed, so it counts too.
      this.onUsage(model, message.usage)
      if (message.stop_reason === 'refusal') {
        return { ok: false, code: 'refusal', message: '模型拒绝了这次请求，没有保存任何内容。' }
      }
      const reply = newLine(user.id, lane, page, message)
      if (start) {
        appendRecords(this.storePath, [start.header, start.system, user, reply])
        this.header = start.header
        this.lines.push(start.system)
        this.status = 'ok'
      } else appendRecords(this.storePath, userIsNew ? [user, reply] : [reply])
      if (userIsNew) this.lines.push(user)
      this.lines.push(reply)
      if (lane === 'branch') this.heads.set(page, reply.id)
      return { ok: true, value: reply }
    } catch (error) {
      return { ok: false, ...classifyError(error) }
    }
  }
}
