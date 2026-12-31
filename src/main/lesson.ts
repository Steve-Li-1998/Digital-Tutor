import { randomUUID } from 'node:crypto'
import type Anthropic from '@anthropic-ai/sdk'
import type { CacheSettings, Effort, ImageAttachment, ReplyUsage, StoreLine } from '../shared/types'
import { TTL_MS } from '../shared/cache'
import { MarkReader, SentenceCutter, characterTimes, readMarks, withPoints, type LessonEntry, type LessonEvent, type LessonProgress, type PlacedMark, type Sentence, type TimedPoint, type TimedWord } from '../shared/lesson'
import type { Backend, NativeWeb } from './backend'
import { isStaleThinking, questionContent, type ToolDefinition } from './claude'
import {
  LESSON_BOARD_INTRO, LESSON_DIGEST_CANCELLED, LESSON_DIGEST_INTRO, LESSON_DIGEST_PROMPT, LESSON_GO_ON, LESSON_HEARD, LESSON_PAGES_INTRO, LESSON_SUMMARY_PROMPT, LESSON_TOOL_NOT_RUN, MAX_TOOL_ROUNDS, STOPPED_TOOL,
  isTimeTag, lessonBegins, lessonBoard, lessonInterrupted, lessonLooking, lessonResumes, localZone, timeTag,
} from './config'
import { t } from './i18n'
import { addLessonLines, loadLesson, saveLesson, setHeard, type LessonLine, type StoredLesson } from './lessonStore'
import { Stopped, readReply, replyOf, type Call } from './replies'
import { durationOf, silenceFor, type Synthesizer } from './speech'
import { roleOf } from './store'

/**
 * A spoken lesson: the model teaches, what it writes is read out sentence by sentence, and the reader speaks
 * up when they like. It is one long conversation of its own, kept apart from the explanations of the pages.
 *
 * What the model writes is ahead of what the reader hears. Three things follow from that:
 *
 * - The model looks at the next page with a tool. That call is answered only once the reading has nearly
 *   caught up, so the model never teaches far ahead of the reader's ears.
 * - When the reader speaks up, whatever was not read out yet is given up. The messages stay as the API gave
 *   them (they cannot be cut: a provider wants its own messages back whole), and each says how much of it
 *   was heard. The reader's words then begin with a note that tells the model how far they heard.
 * - What the transcript and the board show is what was heard, worked out from the messages and those numbers.
 */

/**
 * How much sound a lesson makes ahead of what the reader hears, in milliseconds. What is made and then not
 * heard, because the reader broke in, was paid for in vain; with too little made ahead, a service that is slow
 * for a moment leaves a gap between two sentences.
 */
export const LESSON_AHEAD_MS = 30_000

/** What a lesson is given by the session of its PDF. */
export interface LessonHost {
  /** The model that teaches, as chosen now. */
  model(): { profile: string; model: string; effort: Effort | null; cache: CacheSettings }
  /** The system prompt of a lesson, filled in. */
  prompt(): string
  /** The sizes, in tokens, at which the conversation is replaced by a digest: while the lesson goes on, and when it rests. */
  limits(): { during: number; atRest: number }
  /**
   * How much sound, in milliseconds, is made ahead of what the reader hears. A sentence is made into sound only
   * once less than this is waiting to be read, so that little is made in vain when the reader breaks in.
   */
  ahead(): number
  now(): Date
  /** How many pages the PDF has. */
  pages(): number
  /** What each explained page is about, in page order. */
  summaries(): Array<{ page: number; summary: string }>
  /** The tools a request with these messages offers. */
  offered(client: Backend, sending: StoreLine[]): { native: NativeWeb; tools: ToolDefinition[] }
  runTool(call: Call, visible: StoreLine[], signal: AbortSignal): Promise<Anthropic.ToolResultBlockParam>
  /** The messages with the time each was sent written in, as a request carries them. */
  stamped(lines: StoreLine[], now: string): StoreLine[]
  usage(model: string, usage: ReplyUsage): void
  /** What to tell the reader of a request that failed. */
  explain(error: unknown): string
  /** What a tool call is shown as while it runs. Null: it is not shown. */
  action(call: Call): { kind: string; detail: string } | null
}

type Content = Array<{ type: string; text?: string; tool_use_id?: string; source?: { type?: string; media_type?: string; data?: string } }>

const tokensOf = (usage: ReplyUsage | undefined): number => (usage ? usage.input + usage.cacheRead + usage.cacheWrite5m + usage.cacheWrite1h + usage.output : 0)

/** What a message of the reader's says, without what the app wrote ahead of it. */
function readerText(line: StoreLine): string {
  const content = (line.raw as { content?: unknown }).content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return (content as Content).filter((part) => part.type === 'text' && part.text && !isTimeTag(part.text) && !/^\(.*\)$/s.test(part.text)).map((part) => part.text).join('\n')
}

/** The pictures the reader put to a message of theirs. */
function readerImages(line: StoreLine): ImageAttachment[] {
  const content = (line.raw as { content?: unknown }).content
  if (!Array.isArray(content)) return []
  return (content as Content).flatMap((part) =>
    part.type === 'image' && part.source?.type === 'base64' && part.source.data ? [{ mediaType: part.source.media_type as ImageAttachment['mediaType'], data: part.source.data }] : [],
  )
}

/** What the transcript shows of the messages of a lesson: what was said and heard, in order. */
export function lessonEntries(lines: readonly LessonLine[]): LessonEntry[] {
  const entries: LessonEntry[] = []
  for (const line of lines) {
    if (roleOf(line) === 'assistant') {
      const spoken = readMarks(replyOf(line).text)
      const heard = line.heard ?? spoken.text.length
      const marks = spoken.marks.filter((mark) => mark.at <= heard && (heard > 0 || line.heard === undefined))
      const text = spoken.text.slice(0, heard)
      if (text.trim() || marks.length) entries.push({ id: line.id, by: 'teacher', text, marks })
    } else if (roleOf(line) === 'user' && !line.meta.step) {
      const said = readMarks(readerText(line), { cites: false })
      const images = readerImages(line)
      if (said.text.trim() || images.length) entries.push({ id: line.id, by: 'reader', text: said.text, marks: said.marks, ...(images.length ? { images } : {}) })
    }
  }
  return entries
}

/** What stands on the board after these messages. */
export function boardOf(lines: readonly LessonLine[]): string[] {
  return lessonEntries(lines).flatMap((entry) => (entry.by === 'teacher' ? entry.marks.flatMap((placed) => (placed.mark.kind === 'board' ? [placed.mark.markdown] : [])) : []))
}

/** A reply while it is read out. */
interface Reading {
  line: string
  reader: MarkReader
  cutter: SentenceCutter
  /** The marks not yet given out with a sentence, by their place in everything spoken of this reply. */
  marks: PlacedMark[]
  /** How many spoken characters the reply has so far. */
  length: number
  /** The last sentence of it that was given out to be made into sound. */
  last: number | null
  /** It says that the teacher waits for the reader. */
  waits: boolean
}

/** How a turn came to its end. `looked`: a tool was used in it; `spoke`: its last reply had something to say. */
interface TurnEnd {
  waits: boolean
  spoke: boolean
  looked: boolean
}

/** After this many turns on end that the app asked for and that used no tool, the teacher is not asked to go on again. */
const IDLE_TURNS = 3

export class Lesson {
  private lines: LessonLine[] = []
  /** Written by the turn that runs, and not in the database yet. */
  private pending: LessonLine[] = []
  private aborter = new AbortController()
  /** Settles when the turn that runs is over. */
  private running: Promise<void> = Promise.resolve()
  private busy = false
  private closed = false
  /** What is made into sound, one sentence after the other. */
  private voice: Promise<void> = Promise.resolve()
  private sentences = 0
  /** The sentences given to the window, by their numbers: the reply each belongs to and where it stands in it. */
  private readonly placed = new Map<number, { line: string; at: number; length: number }>()
  private started = 0
  private done = 0
  /** How long the sound of each sentence is that was given to the window and has not begun to be read, in milliseconds. */
  private readonly unread = new Map<number, number>()
  /** How much of each reply was heard, for those not heard to their end. */
  private readonly heardOf = new Map<string, number>()
  /** How long each reply being read out is, in spoken characters. */
  private readonly lengthOf = new Map<string, number>()
  private readonly waiters = new Set<() => void>()
  /** How many tokens the last request held. */
  private tokens = 0
  /** When the last request was sent, which the cache is counted from. Null: none in this run of the app. */
  private lastSent: number | null = null
  /**
   * The API refused thinking of this lesson as written under another prompt: until a digest stands for the
   * messages that hold it, requests ask for such thinking to be left out. Not kept: a lesson taken up again
   * finds it out anew, with a request that is refused and costs nothing.
   */
  private dropStale = false
  private since = Date.now()
  private rest: ReturnType<typeof setTimeout> | null = null
  private voiceFailed = false
  /** The reader wants no sound: sentences are shown at the pace of reading, and none is sent to be spoken. */
  private silent = false
  /** The digest being written just now. */
  private digesting: Promise<boolean> | null = null
  /** The lesson is being ended: whatever runs stops once the digest being written is there. */
  private leaving = false
  /**
   * Taken up, and not gone on with yet: nothing is asked of the model until the reader has it go on or says
   * something. Left like this, the lesson stays as it was found.
   */
  private waiting = false

  private constructor(
    private readonly path: string,
    private lesson: StoredLesson,
    private readonly host: LessonHost,
    private readonly client: Backend,
    private readonly synth: Synthesizer,
    private readonly emit: (event: LessonEvent) => void,
  ) {}

  get id(): string {
    return this.lesson.id
  }

  /** Begins a new lesson with the reader on `page`. */
  static begin(path: string, host: LessonHost, client: Backend, synth: Synthesizer, emit: (event: LessonEvent) => void, page: number): Lesson {
    const lesson = new Lesson(path, { id: randomUUID(), created: host.now().toISOString(), zone: localZone(), seconds: 0, pages: null }, host, client, synth, emit)
    saveLesson(path, lesson.lesson)
    const known = host.summaries()
    const directory = known.length ? `\n\n${LESSON_PAGES_INTRO}\n${known.map((entry) => `Page ${entry.page}: ${entry.summary}`).join('\n')}` : ''
    lesson.take([lesson.app(`${lesson.timeNow()}\n${lessonBegins(page, host.pages())}${directory}`)])
    return lesson
  }

  /**
   * Takes up a lesson there is, without going on with it: the reader may only want to look, or to ask
   * something first. Null when there is none of that id.
   */
  static resume(path: string, id: string, host: LessonHost, client: Backend, synth: Synthesizer, emit: (event: LessonEvent) => void): Lesson | null {
    const stored = loadLesson(path, id)
    if (!stored) return null
    const lesson = new Lesson(path, stored.lesson, host, client, synth, emit)
    lesson.lines = stored.lines
    lesson.waiting = true
    return lesson
  }

  /** The reader has a lesson that was taken up go on, with `page` open. Nothing where it goes on already. */
  go(page: number): void {
    if (!this.waiting || this.closed) return
    this.begun()
    // What the board holds goes first: the lesson may have ended on a passage that was never read out.
    const board = boardOf(this.lines)
    this.take([this.app([this.timeNow(), ...(board.length ? [lessonBoard(board)] : []), lessonResumes(page)].join('\n'))])
  }

  /** A lesson that was taken up goes on from here: how long it lasts is counted from now. */
  private begun(): void {
    this.waiting = false
    this.since = Date.now()
  }

  /** What was said so far, as the transcript shows it. */
  entries(): LessonEntry[] {
    return lessonEntries([...this.lines, ...this.pending])
  }

  private newLine(raw: unknown): LessonLine {
    return { id: randomUUID(), parent: null, at: this.host.now().toISOString(), meta: { lane: 'branch', page: null }, raw }
  }

  /** A message that is neither the reader's words nor a reply to them: what the app says, the results of tools. */
  private step(raw: unknown): LessonLine {
    const line = this.newLine(raw)
    line.meta.step = true
    return line
  }

  /**
   * The moment as a message of the reader's says it. What they say has it put before it whenever it is sent;
   * what the app says when a lesson begins or is taken up says it too, in its own words, kept with them: the
   * model is to know what time it is, and how long a lesson lay, before the reader has said anything.
   */
  private timeNow(): string {
    return timeTag(this.host.now())
  }

  /** A message the app writes into the conversation. */
  private app(text: string): LessonLine {
    return this.step({ role: 'user', content: text })
  }

  // ---- what a request holds ----

  /** The conversation as it is sent: the system prompt, a digest in place of what it stands for, and the rest. */
  private chain(tail: readonly LessonLine[]): StoreLine[] {
    const system: StoreLine = { id: 'system', parent: null, at: this.lesson.created, meta: { lane: 'system', page: null }, raw: { role: 'system', content: this.host.prompt() } }
    const { digest, digestUpto = 0 } = this.lesson
    const opening: StoreLine[] = []
    if (digest !== undefined) {
      const board = boardOf(this.lines.slice(0, digestUpto))
      // Numbered as they are counted where one of them is pointed at.
      const text = [LESSON_DIGEST_INTRO, digest, ...(board.length ? [LESSON_BOARD_INTRO, ...board.map((passage, i) => `${i + 1}.\n${passage}`)] : [])].join('\n\n')
      opening.push({ id: `digest-${digestUpto}`, parent: null, at: this.lesson.created, meta: { lane: 'branch', page: null, step: true }, raw: { role: 'user', content: text } })
    }
    return [system, ...opening, ...this.lines.slice(digest === undefined ? 0 : digestUpto), ...this.pending, ...tail]
  }

  private async ask(tail: readonly LessonLine[], signal: AbortSignal, onText: (delta: string) => void): Promise<{ raw: unknown; calls: Call[]; paused: boolean; refused: boolean; sent: string }> {
    const { model, effort, cache } = this.host.model()
    const sending = this.chain(tail)
    const { native, tools } = this.host.offered(this.client, sending)
    const send = (): Promise<Awaited<ReturnType<Backend['send']>>> => {
      const now = this.host.now()
      sent = now.toISOString()
      this.lastSent = now.getTime()
      return this.client.send({
        model, effort, cache, chain: this.host.stamped(sending, sent), tools, native, dropStaleThinking: this.dropStale, signal,
        // One for the whole lesson, so that a plan that keeps its cache by it finds the lesson again.
        session: this.lesson.id,
        onDelta: (delta) => {
          if (delta.kind === 'text') onText(delta.delta)
        },
      })
    }
    let sent = ''
    const turn = await send().catch((error: unknown) => {
      // The prompt of a lesson is whatever the settings have now. Where it is no longer the one the thinking in the
      // conversation was written under, the API refuses the request: it is sent once more, asking the API to
      // leave that thinking out. A lesson is spoken, so the reader is not asked first.
      if (!isStaleThinking(error) || this.dropStale || signal.aborted) throw error
      this.dropStale = true
      return send()
    })
    if (turn.usage) {
      this.host.usage(model, turn.usage)
      this.tokens = tokensOf(turn.usage)
    }
    return { ...turn, sent }
  }

  private written(id: string, raw: unknown, sent: string): LessonLine {
    const { profile, model, effort } = this.host.model()
    const line = this.newLine(raw)
    line.id = id
    line.meta.api_type = this.client.api
    line.meta.by = effort ? { profile, model, effort } : { profile, model }
    line.meta.sent = sent
    line.meta.zone = localZone()
    return line
  }

  // ---- a turn ----

  /** Runs a turn with these messages of the reader's or the app's. The turn before it has to be over. */
  private take(first: LessonLine[]): void {
    this.busy = true
    this.aborter = new AbortController()
    const signal = this.aborter.signal
    this.pending.push(...first)
    this.running = this.turns(signal)
      .catch((error: unknown) => {
        if (!signal.aborted) this.emit({ type: 'problem', message: this.host.explain(error instanceof Stopped ? (error.cause ?? error) : error) })
      })
      .then(() => {
        this.busy = false
        this.keep()
        if (!signal.aborted && !this.closed) {
          this.restLater()
          // The reader's turn is told once all that was said has its sound: until then there is more to come.
          const tell = (): void => {
            if (!signal.aborted && !this.closed && !this.busy) this.emit({ type: 'state', state: 'listening' })
          }
          void this.voice.then(tell, tell)
        }
      })
  }

  /**
   * Turn after turn: a turn that ends without the teacher waiting for the reader is followed by the next, once
   * the reader has heard all of it but the sentence being read. So the lesson goes on by itself, and what it
   * says is always the end of a reply: what a model writes ahead of a tool call may not come back as written.
   */
  private async turns(signal: AbortSignal): Promise<void> {
    for (let idle = 0; ; ) {
      const end = await this.turn(signal)
      idle = end.looked ? 0 : idle + 1
      // Nothing said, or turn after turn with nothing looked at: asking again would bring the same.
      if (end.waits || !end.spoke || idle >= IDLE_TURNS || signal.aborted || this.closed) return
      this.keep()
      const rested = await this.heardOut(signal)
      if (signal.aborted) return
      // Long enough by now: the model writes down where the lesson stands, and goes on from that.
      const fresh = rested || (this.tokens >= this.host.limits().during && (await this.digest(signal)))
      if (signal.aborted) return
      this.pending.push(this.app(fresh ? LESSON_GO_ON : LESSON_HEARD))
    }
  }

  private async turn(signal: AbortSignal): Promise<TurnEnd> {
    for (let round = 0; ; round++) {
      this.emit({ type: 'state', state: 'thinking' })
      const reading: Reading = { line: randomUUID(), reader: new MarkReader(), cutter: new SentenceCutter(), marks: [], length: 0, last: null, waits: false }
      let turn: Awaited<ReturnType<Lesson['ask']>>
      try {
        turn = await this.ask([], signal, (delta) => this.read(reading, delta, signal))
      } catch (error) {
        // What had come of a reply that broke off is kept as far as it was heard.
        const partial = error instanceof Stopped ? error.partial : null
        if (partial) {
          this.finish(reading, signal)
          const line = this.written(reading.line, partial, this.host.now().toISOString())
          line.meta.step = true
          line.meta.finish = error instanceof Stopped && error.cause ? 'error' : 'interrupted'
          this.pending.push(line)
        }
        throw error
      }
      this.finish(reading, signal)
      const line = this.written(reading.line, turn.raw, turn.sent)
      const reply = readReply(this.client.api, turn.raw)
      line.meta.finish = turn.refused ? 'refusal' : turn.calls.length ? 'tool_calls' : turn.paused ? 'pause' : reply.cutOff ? 'length' : 'stop'
      this.pending.push(line)
      if (turn.refused) throw new Error(t('模型拒绝了这次请求。'))
      if (turn.calls.length === 0 && !turn.paused) return { waits: reading.waits, spoke: reading.length > 0, looked: round > 0 }
      line.meta.step = true
      if (turn.calls.length === 0) continue
      // The page after this one is only looked at once the reader has nearly heard this one out. Where the
      // lesson is brought down to a digest before that, the calls are not run: the model is told so, writes
      // it into the digest, and asks again once it goes on. A digest that did not come leaves the calls
      // answered that way all the same, so the model is told of that as well.
      const rested = await this.heardOut(signal, () => this.closeCalls(LESSON_TOOL_NOT_RUN))
      if (signal.aborted) throw new Stopped(null)
      if (rested !== null) {
        this.pending.push(this.app(rested ? LESSON_GO_ON : LESSON_DIGEST_CANCELLED))
        continue
      }
      const over = round >= MAX_TOOL_ROUNDS * 20
      for (const call of turn.calls) {
        const action = this.host.action(call)
        if (action) this.emit({ type: 'action', ...action })
      }
      const sending = this.chain([])
      const results = await Promise.all(
        turn.calls.map((call): Promise<Anthropic.ToolResultBlockParam> =>
          over ? Promise.resolve({ type: 'tool_result', tool_use_id: call.id, is_error: true, content: 'The lesson has gone on for very long without the student saying anything. Ask them whether to go on.' }) : this.host.runTool(call, sending, signal),
        ),
      )
      this.pending.push(this.step({ role: 'user', content: results }))
      this.keep()
      // Long enough by now: the model writes down where the lesson stands, and goes on from that.
      if (this.tokens >= this.host.limits().during) {
        const fresh = await this.digest(signal)
        if (signal.aborted) throw new Stopped(null)
        if (fresh) this.pending.push(this.app(LESSON_GO_ON))
      }
    }
  }

  /** Every tool call of the messages not kept yet has its result: one left open is answered as stopped. */
  private closeCalls(why: string = STOPPED_TOOL): void {
    const last = this.pending.at(-1)
    if (!last || roleOf(last) !== 'assistant') return
    const calls = readReply(this.client.api, last.raw).calls
    if (!calls.length) return
    last.meta.step = true
    const results = calls.map((call) => ({ type: 'tool_result', tool_use_id: call.id, is_error: true, content: why }))
    this.pending.push(this.step({ role: 'user', content: results }))
  }

  /** Writes what the turn has brought so far into the database. */
  private keep(): void {
    this.closeCalls()
    const lines = this.pending
    this.pending = []
    this.lines.push(...lines)
    try {
      addLessonLines(this.path, this.lesson.id, lines)
    } catch (error) {
      this.emit({ type: 'problem', message: this.host.explain(error) })
    }
  }

  // ---- reading out ----

  /** More of a reply has come: what of it is a whole sentence by now is made into sound. */
  private read(reading: Reading, delta: string, signal: AbortSignal): void {
    const got = reading.reader.feed(delta)
    this.marked(reading, got.marks)
    reading.length += got.text.length
    this.lengthOf.set(reading.line, reading.length)
    for (const sentence of reading.cutter.feed(got.text)) this.speak(reading, sentence, signal, false)
  }

  /** The marks that came with more of a reply. That the teacher waits is for this side to know, not to show. */
  private marked(reading: Reading, marks: PlacedMark[]): void {
    for (const placed of marks) {
      if (placed.mark.kind === 'wait') reading.waits = true
      else reading.marks.push(placed)
    }
  }

  /** The reply is all there. */
  private finish(reading: Reading, signal: AbortSignal): void {
    const got = reading.reader.end()
    this.marked(reading, got.marks)
    reading.length += got.text.length
    this.lengthOf.set(reading.line, reading.length)
    const rest = [...reading.cutter.feed(got.text), ...reading.cutter.end()]
    rest.forEach((sentence, i) => this.speak(reading, sentence, signal, i === rest.length - 1))
    // Marks with nothing spoken after them: they come into effect once everything before them was read.
    if (reading.marks.length) this.speak(reading, { at: reading.length, text: '' }, signal, true)
  }

  /** Whether the lesson is read out, or only shown. Holds from the next sentence that would be spoken. */
  setSilent(silent: boolean): void {
    this.silent = silent
  }

  private speak(reading: Reading, sentence: Sentence, signal: AbortSignal, last: boolean): void {
    const end = sentence.at + sentence.text.length
    const mine = reading.marks.filter((mark) => last || mark.at < end)
    reading.marks = reading.marks.filter((mark) => !mine.includes(mark))
    const marks = mine.map((mark) => ({ at: Math.min(Math.max(mark.at - sentence.at, 0), sentence.text.length), mark: mark.mark }))
    for (const { mark } of marks) {
      if (mark.kind === 'board' || mark.kind === 'clear' || mark.kind === 'board-point' || mark.kind === 'wait' || mark.kind === 'cite' || mark.kind === 'link') continue
      const [first, lastPage] = this.lesson.pages ?? [mark.page, mark.page]
      this.lesson.pages = [Math.min(first, mark.page), Math.max(lastPage, mark.page)]
    }
    const id = ++this.sentences
    this.placed.set(id, { line: reading.line, at: sentence.at, length: sentence.text.length })
    // Until a sentence of a reply is reported heard, nothing of the reply was.
    if (!this.heardOf.has(reading.line)) this.heardOf.set(reading.line, 0)
    this.voice = this.voice.then(async () => {
      await this.room(signal)
      if (signal.aborted) return
      let pcm: Uint8Array = new Uint8Array()
      let rate = 16000
      let words: TimedWord[] | undefined
      if (sentence.text.trim() && this.silent) ({ pcm, rate } = silenceFor(sentence.text))
      else if (sentence.text.trim()) {
        try {
          const spoken = await this.synth.speak(sentence.text, signal)
          ;({ pcm, rate, words } = spoken)
        } catch (error) {
          if (signal.aborted) return
          // Without its sound a sentence is still shown, for as long as it takes to read: the lesson keeps its
          // pace, and does not run ahead of the reader. They are told once, not for every sentence.
          if (!this.voiceFailed) this.emit({ type: 'problem', message: this.host.explain(error) })
          this.voiceFailed = true
          ;({ pcm, rate } = silenceFor(sentence.text))
        }
      }
      if (signal.aborted) return
      const lasts = pcm.byteLength ? durationOf({ pcm, rate }) : 0
      this.unread.set(id, lasts)
      const times = characterTimes(sentence.text, lasts, words)
      this.emit({ type: 'sentence', sentence: { id, line: reading.line, text: sentence.text, pcm, rate, times, marks } })
    })
  }

  /**
   * Resolves once the next sentence may be made into sound: when less sound than the host allows waits to be
   * read. A sentence that is being read does not count, so there is always one made ahead of it.
   */
  private async room(signal: AbortSignal): Promise<void> {
    const there = (): boolean => {
      if (signal.aborted) return true
      let ahead = 0
      for (const [id, lasts] of this.unread) {
        if (id <= this.started) this.unread.delete(id)
        else ahead += lasts
      }
      return this.unread.size === 0 || ahead < this.host.ahead()
    }
    if (there()) return
    await new Promise<void>((resolve) => {
      const check = (): void => {
        if (!there()) return
        this.waiters.delete(check)
        signal.removeEventListener('abort', check)
        resolve()
      }
      this.waiters.add(check)
      signal.addEventListener('abort', check)
    })
  }

  /** What the window reports of the reading. */
  progress(report: LessonProgress): void {
    const sentence = this.placed.get(report.sentence)
    if (!sentence) return
    if (report.at === 'started') this.started = Math.max(this.started, report.sentence)
    else {
      const heard = sentence.at + (report.at === 'done' ? sentence.length : Math.min(Math.max(report.heard ?? 0, 0), sentence.length))
      this.heardOf.set(sentence.line, Math.max(this.heardOf.get(sentence.line) ?? 0, heard))
      if (report.at === 'done') {
        this.done = Math.max(this.done, report.sentence)
        this.placed.delete(report.sentence)
        // Heard to its end: the reply says nothing of how much was heard.
        if (heard >= (this.lengthOf.get(sentence.line) ?? Infinity) && ![...this.placed.values()].some((other) => other.line === sentence.line)) this.heardWhole(sentence.line)
      }
    }
    for (const waiter of [...this.waiters]) waiter()
  }

  private heardWhole(line: string): void {
    // Only once the reply is all there: until then more of it may come.
    if (this.pending.some((l) => l.id === line) || this.lines.some((l) => l.id === line)) {
      this.heardOf.delete(line)
      this.lengthOf.delete(line)
    }
  }

  /**
   * Waits for the reader to have nearly heard what was said, before the teacher is asked to go on. Where that
   * takes until the cache is about to run out, as it does when the reading is paused and left, a lesson that
   * is long enough is brought down to a digest meanwhile, like one that stands still with nothing being read.
   * `before`: what has to be done to the conversation ahead of the digest. Returns whether there is a new
   * digest; null when none was tried.
   */
  private async heardOut(signal: AbortSignal, before?: () => void): Promise<boolean | null> {
    const after = this.restAfter()
    if (after === null) {
      await this.caughtUp(signal)
      return null
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), after)
      timer.unref?.()
    })
    const first = await Promise.race([this.caughtUp(signal).then(() => 'heard' as const), late])
    clearTimeout(timer)
    if (first === 'heard' || signal.aborted) return null
    before?.()
    const fresh = await this.digest(signal)
    // What the window shows is the reading again, not the writing of the digest.
    if (!signal.aborted && !this.closed) this.emit({ type: 'state', state: 'thinking' })
    await this.caughtUp(signal)
    return fresh
  }

  /** Resolves once every sentence given out so far is heard, but for the one being read. */
  private async caughtUp(signal: AbortSignal): Promise<void> {
    await this.voice
    const there = (): boolean => signal.aborted || this.sentences === 0 || (this.done >= this.sentences - 1 && this.started >= this.sentences) || this.done >= this.sentences
    if (there()) return
    await new Promise<void>((resolve) => {
      const check = (): void => {
        if (!there()) return
        this.waiters.delete(check)
        signal.removeEventListener('abort', check)
        resolve()
      }
      this.waiters.add(check)
      signal.addEventListener('abort', check)
    })
  }

  // ---- the reader ----

  /**
   * The reader has begun to speak, or the lesson is left: what runs is stopped, and what was not heard is
   * given up. Resolves once the turn has come to rest. What was heard has to be reported before this.
   */
  private async interrupt(): Promise<void> {
    if (this.rest) clearTimeout(this.rest)
    this.rest = null
    this.aborter.abort()
    this.emit({ type: 'flush' })
    for (const waiter of [...this.waiters]) waiter()
    await this.running
    await this.voice.catch(() => {})
    // Whatever was not heard to its end says how much of it was.
    for (const [line, heard] of this.heardOf) {
      const kept = this.lines.find((l) => l.id === line)
      if (!kept) continue
      const length = this.lengthOf.get(line) ?? readMarks(replyOf(kept).text).text.length
      if (heard >= length) continue
      kept.heard = heard
      try {
        setHeard(this.path, line, heard)
      } catch (error) {
        this.emit({ type: 'problem', message: this.host.explain(error) })
      }
    }
    this.placed.clear()
    this.unread.clear()
    this.started = this.done = this.sentences
  }

  /**
   * How far the reader heard the teacher, for the note their words begin with. Undefined: to the end. `tail`:
   * the last of what they heard, null when they heard nothing. `unsaid`: what they did not hear of replies a
   * digest stands for by now, which the model no longer has before it and the digest counts as said.
   */
  private brokenOff(): { tail: string | null; unsaid?: string } | undefined {
    const unheard = [...this.heardOf].filter(([line]) => this.lines.some((l) => l.id === line && l.heard !== undefined))
    this.heardOf.clear()
    this.lengthOf.clear()
    if (!unheard.length) return undefined
    const { digest, digestUpto = 0 } = this.lesson
    const spoken = (id: string): string => readMarks(replyOf(this.lines.find((l) => l.id === id)!).text).text
    const gone = unheard.filter(([id]) => digest !== undefined && this.lines.findIndex((l) => l.id === id) < digestUpto)
    const unsaid = gone.map(([id, heard]) => spoken(id).slice(Math.max(0, heard)).trim()).filter(Boolean).join('\n')
    // The last reply of which anything was heard says where the reader stopped hearing.
    const last = unheard.reverse().find(([, heard]) => heard > 0)
    const tail = last ? spoken(last[0]).slice(Math.max(0, last[1] - 40), last[1]).trim() : null
    return unsaid ? { tail, unsaid } : { tail }
  }

  /**
   * What the reader said. `points`: where they pointed while saying it; `duration` and `words` place those in
   * the words. `page`: the page they have open. `images`: pictures they put to what they wrote, which stand
   * before it. Whatever the teacher was doing is broken off. Throws on a picture the API does not take.
   */
  async say(args: { text: string; page: number; duration?: number; words?: TimedWord[]; points?: TimedPoint[]; images?: ImageAttachment[] }): Promise<LessonEntry | null> {
    const text = args.text.trim()
    const images = args.images ?? []
    if ((!text && !images.length) || this.closed) return null
    const pictures = images.length ? (questionContent('', images) as Content) : []
    await this.interrupt()
    if (this.closed) return null
    // A lesson taken up goes on with what the reader says, which is answered at once.
    if (this.waiting) this.begun()
    const tail = this.brokenOff()
    const said = withPoints(text, args.duration ?? 0, args.words, args.points ?? [])
    // What stands on the board is what was read out of it: a passage in what was broken off is not there.
    const board = boardOf(this.lines)
    const notes = [lessonLooking(args.page), ...(board.length ? [lessonBoard(board)] : []), ...(tail === undefined ? [] : [lessonInterrupted(tail.tail, tail.unsaid)])]
    const line = this.newLine({ role: 'user', content: [...notes.map((note) => ({ type: 'text', text: note })), ...pictures, ...(said ? [{ type: 'text', text: said }] : [])] })
    this.take([line])
    return lessonEntries([line])[0] ?? null
  }

  // ---- digests ----

  /**
   * Has the model write down where the lesson stands, and keeps that in place of the messages so far. Only a
   * digest that came whole is kept. Returns whether there is a new one.
   */
  private digest(signal: AbortSignal): Promise<boolean> {
    const made = this.write(signal).finally(() => {
      this.digesting = null
      // The lesson was waiting for this to be over with: nothing more is asked after it.
      if (this.leaving) this.aborter.abort()
    })
    this.digesting = made
    return made
  }

  private async write(signal: AbortSignal): Promise<boolean> {
    if (this.pending.length) this.keep()
    this.emit({ type: 'state', state: 'compacting' })
    try {
      const turn = await this.ask([this.app(LESSON_DIGEST_PROMPT)], signal, () => {})
      const text = readReply(this.client.api, turn.raw).text.trim()
      if (!text || signal.aborted) return false
      this.lesson = { ...this.lesson, digest: readMarks(text).text.trim() || text, digestUpto: this.lines.length }
      saveLesson(this.path, this.lesson)
      this.tokens = 0
      // What is sent from here on holds none of the thinking from before.
      this.dropStale = false
      return true
    } catch {
      // Not made up for: the lesson goes on with the messages themselves.
      return false
    }
  }

  /** While the cache is still warm and nobody speaks: a lesson that is long enough is brought down to a digest. */
  private restLater(): void {
    if (this.rest) clearTimeout(this.rest)
    this.rest = null
    const after = this.restAfter()
    if (after === null) return
    this.rest = setTimeout(() => {
      this.rest = null
      if (this.busy || this.closed) return
      this.busy = true
      this.running = this.digest(this.aborter.signal).then(() => {
        this.busy = false
        if (!this.closed) this.emit({ type: 'state', state: 'listening' })
      })
    }, after)
    this.rest.unref?.()
  }

  /**
   * How long from now a lesson standing still is brought down to a digest, in time for its cache. The cache
   * is counted from when the last request was sent, which is no later than the API counts it from, and the
   * digest is asked for five minutes before it runs out: at once where that is past already. Null: it is
   * not brought down, also where the cache has run out, since the digest would then cost what it is to save.
   */
  private restAfter(): number | null {
    const { cache } = this.host.model()
    const ttl = TTL_MS[cache.ttl]
    if (!cache.enabled || ttl < 30 * 60_000 || this.tokens < this.host.limits().atRest || this.lastSent === null) return null
    const left = this.lastSent + ttl - this.host.now().getTime()
    return left <= 0 ? null : Math.max(0, left - 5 * 60_000)
  }

  /** The lesson stops where it is, with nothing more asked of the model: its window is gone. */
  async leave(): Promise<StoredLesson> {
    if (this.closed) return this.lesson
    if (this.waiting) return this.untouched()
    await this.interrupt()
    this.closed = true
    this.brokenOff()
    return this.rested()
  }

  /** A lesson that was taken up and never gone on with is left as it was found: nothing is asked, nothing noted. */
  private untouched(): StoredLesson {
    this.closed = true
    return this.lesson
  }

  /** Notes when the lesson was left and how long it has gone on. */
  private rested(): StoredLesson {
    this.lesson = { ...this.lesson, ended: this.host.now().toISOString(), seconds: this.lesson.seconds + (Date.now() - this.since) / 1000 }
    saveLesson(this.path, this.lesson)
    return this.lesson
  }

  /**
   * The lesson is left. What was not heard is given up; a lesson that is long enough is brought down to a
   * digest, and the model says in a sentence what it was about, both while the cache is warm.
   */
  async end(): Promise<StoredLesson> {
    if (this.closed) return this.lesson
    if (this.waiting) return this.untouched()
    // A digest being written is waited for and kept: broken off, it would be written again from the start below.
    if (this.digesting) {
      this.leaving = true
      await this.digesting
      if (this.closed) return this.lesson
    }
    await this.interrupt()
    this.closed = true
    this.brokenOff()
    this.emit({ type: 'state', state: 'ending' })
    const signal = new AbortController().signal
    const taught = this.lines.some((line) => roleOf(line) === 'assistant' && (line.heard === undefined || line.heard > 0))
    if (taught) {
      try {
        const turn = await this.ask([this.app(LESSON_SUMMARY_PROMPT)], signal, () => {})
        const summary = readMarks(readReply(this.client.api, turn.raw).text).text.trim()
        if (summary) this.lesson = { ...this.lesson, summary }
      } catch {
        // A lesson without its sentence is listed without one.
      }
      if (this.tokens >= this.host.limits().atRest) await this.digest(signal)
    }
    return this.rested()
  }
}
