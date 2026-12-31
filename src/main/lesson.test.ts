import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LessonEvent, LessonSentence } from '../shared/lesson'
import type { StoreLine } from '../shared/types'
import type { Backend, SendArgs, Turn } from './backend'
import { timeTag } from './config'
import { Lesson, boardOf, lessonEntries, type LessonHost } from './lesson'
import { listLessons, loadLesson } from './lessonStore'
import { Stopped, readReply } from './replies'
import type { Synthesizer } from './speech'
import { storePathFor } from './store'

const tmpDb = (): string => storePathFor(join(mkdtempSync(join(tmpdir(), 'tutor-')), 'lecture.pdf'))

type Block = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown }
const reply = (...content: Block[]) => ({ role: 'assistant', content, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn', usage: { input_tokens: 100, output_tokens: 10 } })
const text = (t: string): Block => ({ type: 'text', text: t })
const view = (id: string, page: number): Block => ({ type: 'tool_use', id, name: 'view_page', input: { page } })

/** The time a message of the app's begins with, on a line of its own. */
const TIMED = /^<current_time>.*<\/current_time>\n/

/** The times the app's own messages in a request say, in their order. */
const timesIn = (chain: StoreLine[]): string[] =>
  chain.flatMap((line) => {
    const content = (line.raw as { content: unknown }).content
    return typeof content === 'string' && TIMED.test(content) ? [content.split('\n')[0]!] : []
  })

/** What a request held, as the model would read it: the role and the text of each message, without the time the app's own begin with. */
const seen = (chain: StoreLine[]): string[] =>
  chain.map((line) => {
    const raw = line.raw as { role: string; content: unknown }
    const said = typeof raw.content === 'string' ? raw.content.replace(TIMED, '') : (raw.content as Array<{ type: string; text?: string; content?: unknown }>).map((part) => part.text ?? (part.type === 'tool_result' ? `[result ${String(part.content)}]` : `[${part.type}]`)).join(' | ')
    return `${raw.role}: ${said}`
  })

function setup(script: Array<(args: SendArgs) => Promise<unknown> | unknown>, limits = { during: 1e9, atRest: 1e9 }) {
  const path = tmpDb()
  const asked: string[][] = []
  const times: string[][] = []
  const events: LessonEvent[] = []
  const tokens = { next: 100 }
  /** How much sound is made ahead: all there is, unless a test says less. */
  const ahead = { ms: Infinity }
  const client: Backend = {
    api: 'anthropic-messages',
    async send(args): Promise<Turn> {
      asked.push(seen(args.chain))
      times.push(timesIn(args.chain))
      const step = script.shift()
      if (!step) throw new Error('nothing more was expected to be asked')
      const raw = await step(args)
      const read = readReply('anthropic-messages', raw)
      for (const part of read.text.match(/.{1,7}/gs) ?? []) args.onDelta({ kind: 'text', delta: part })
      return { raw, calls: read.wantsTools ? read.calls : [], paused: false, refused: false, usage: { requests: 1, input: tokens.next, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 } }
    },
    models: async () => [],
  }
  const host: LessonHost = {
    model: () => ({ profile: 'p', model: 'm', effort: null, cache: { enabled: true, ttl: '5m' } }),
    prompt: () => 'SYSTEM',
    limits: () => limits,
    ahead: () => ahead.ms,
    now: () => new Date('2026-12-28T10:00:00.000Z'),
    pages: () => 9,
    summaries: () => [{ page: 1, summary: 'Title.' }],
    offered: () => ({ native: { search: false, fetch: false }, tools: [] }),
    runTool: async (call) => ({ type: 'tool_result', tool_use_id: call.id, content: `PAGE ${(call.input as { page: number }).page}` }),
    stamped: (lines) => lines,
    usage: () => {},
    explain: (error) => (error instanceof Error ? error.message : String(error)),
    action: (call) => ({ kind: 'page', detail: String((call.input as { page: number }).page) }),
  }
  const synth: Synthesizer = { speak: async (said) => ({ pcm: new Uint8Array(said.length * 320), rate: 16000 }) }
  const sentences = (): LessonSentence[] => events.flatMap((e) => (e.type === 'sentence' ? [e.sentence] : []))
  const until = async (test: () => boolean): Promise<void> => {
    for (let i = 0; i < 500 && !test(); i++) await new Promise((resolve) => setTimeout(resolve, 2))
    if (!test()) throw new Error('waited in vain')
  }
  const state = (): string | undefined => events.flatMap((e) => (e.type === 'state' ? [e.state] : [])).at(-1)
  /** The window reads everything out that has come, to the end. */
  const hearAll = (lesson: Lesson): void => {
    for (const sentence of sentences()) {
      lesson.progress({ sentence: sentence.id, at: 'started' })
      lesson.progress({ sentence: sentence.id, at: 'done' })
    }
  }
  return { path, asked, times, events, host, client, synth, sentences, until, state, hearAll, tokens, ahead, emit: (e: LessonEvent) => void events.push(e) }
}

describe('a lesson', () => {
  it('begins by telling the model where the reader is, and reads the reply out sentence by sentence', async () => {
    const s = setup([() => reply(text('你好。<point page="3" x="0.5" y="0.25"/>看这里！<board>$$E=mc^2$$</board><wait/>'))])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 3)
    await s.until(() => s.state() === 'listening' && s.sentences().length === 2)
    expect(s.asked[0]).toEqual([
      'system: SYSTEM',
      'user: (The lesson begins. The slides have 9 pages. The student has page 3 open. Greet them in a sentence, then start teaching from that page.)\n\nWhat the pages of the slides are about, as far as they have been explained in writing before:\nPage 1: Title.',
    ])
    const sentences = s.sentences()
    expect(sentences.map((x) => x.text)).toEqual(['你好。', '看这里！'])
    expect(sentences[0]!.times).toHaveLength(4)
    // The point stands before the second sentence; the board comes once everything was read.
    expect(sentences[1]!.marks).toEqual([{ at: 0, mark: { kind: 'point', page: 3, x: 0.5, y: 0.25 } }, { at: 4, mark: { kind: 'board', markdown: '$$E=mc^2$$' } }])
    expect(lesson.entries()).toEqual([{ id: expect.any(String), by: 'teacher', text: '你好。看这里！', marks: expect.any(Array) }])
    const stored = loadLesson(s.path, lesson.id)!
    expect(stored.lines.map((l) => (l.raw as { role: string }).role)).toEqual(['user', 'assistant'])
    expect(stored.lines[1]!.meta).toMatchObject({ api_type: 'anthropic-messages', by: { profile: 'p', model: 'm' }, finish: 'stop' })
  })

  it('makes only so much sound ahead of what the reader hears', async () => {
    // A character lasts 10 ms here: each sentence 40 ms, and no more than 50 ms are to wait.
    const s = setup([() => reply(text('一二三。四五六。七八九。十百千。<wait/>'))])
    s.ahead.ms = 50
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 3)
    const settled = async (): Promise<number> => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return s.sentences().length
    }
    // Two wait to be read, 80 ms of sound: the third is not made.
    expect(await settled()).toBe(2)
    lesson.progress({ sentence: 1, at: 'started' })
    expect(await settled()).toBe(3)
    lesson.progress({ sentence: 1, at: 'done' })
    expect(await settled()).toBe(3)
    lesson.progress({ sentence: 2, at: 'started' })
    expect(await settled()).toBe(4)
    // The reader breaks in: what was not made is not made after all.
    const again = setup([() => reply(text('一二三。四五六。七八九。十百千。<wait/>')), () => reply(text('好。<wait/>'))])
    again.ahead.ms = 50
    const broken = Lesson.begin(again.path, again.host, again.client, again.synth, again.emit, 3)
    await again.until(() => again.sentences().length === 2)
    await broken.say({ text: '等一下', page: 3 })
    await again.until(() => again.state() === 'listening' && again.sentences().some((x) => x.text === '好。'))
    expect(again.sentences().map((x) => x.text)).toEqual(['一二三。', '四五六。', '好。'])
  })

  it('looks at the next page only once the reader has nearly heard this one out', async () => {
    const s = setup([() => reply(text('第一页讲完。'), view('c1', 4)), () => reply(text('这是第四页。<wait/>'))])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 3)
    await s.until(() => s.sentences().length === 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    // Not read out yet: the call waits.
    expect(s.asked).toHaveLength(1)
    lesson.progress({ sentence: 1, at: 'started' })
    await s.until(() => s.asked.length === 2)
    expect(s.asked[1]!.slice(-2)).toEqual(['assistant: 第一页讲完。 | [tool_use]', 'user: [result PAGE 4]'])
    expect(s.events.filter((e) => e.type === 'action')).toEqual([{ type: 'action', kind: 'page', detail: '4' }])
    await s.until(() => s.state() === 'listening')
    expect(loadLesson(s.path, lesson.id)!.lines.map((l) => l.meta.step ?? false)).toEqual([true, true, true, false])
  })

  it('goes on by itself once the reader has nearly heard a turn that waits for nothing', async () => {
    const s = setup([() => reply(view('c1', 2)), () => reply(text('第二页讲完。')), () => reply(view('c2', 3)), () => reply(text('第三页。你来说说看？<wait/>'))])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 2)
    await s.until(() => s.sentences().length === 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    // Not read out yet: the teacher is not asked to go on.
    expect(s.asked).toHaveLength(2)
    expect(s.state()).toBe('thinking')
    lesson.progress({ sentence: 1, at: 'started' })
    await s.until(() => s.asked.length === 4 && s.state() === 'listening')
    expect(s.asked[2]!.slice(-2)).toEqual(['assistant: 第二页讲完。', 'user: (The student is listening and has not spoken up. Go on with the lesson.)'])
    // The turn that waits is the last: nothing more is asked however much is heard.
    s.hearAll(lesson)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(s.asked).toHaveLength(4)
    expect(s.sentences().map((x) => x.text)).toEqual(['第二页讲完。', '第三页。', '你来说说看？'])
    expect(s.sentences().flatMap((x) => x.marks)).toEqual([])
    expect(s.events.filter((e) => e.type === 'problem')).toEqual([])
  })

  it('stops asking the teacher to go on when turn after turn looks at nothing', async () => {
    const s = setup([() => reply(text('一。')), () => reply(text('二。')), () => reply(text('三。'))])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 1)
    for (const n of [1, 2, 3]) {
      await s.until(() => s.sentences().length === n)
      s.hearAll(lesson)
    }
    await s.until(() => s.state() === 'listening')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(s.asked).toHaveLength(3)
    expect(s.events.filter((e) => e.type === 'problem')).toEqual([])
  })

  it('gives up what was not heard when the reader speaks, and tells the model how far they heard', async () => {
    const s = setup([() => reply(text('一二三四五。六七八九十。<wait/>')), () => reply(text('好的。<wait/>'))])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 3)
    await s.until(() => s.state() === 'listening' && s.sentences().length === 2)
    lesson.progress({ sentence: 1, at: 'started' })
    lesson.progress({ sentence: 1, at: 'done' })
    lesson.progress({ sentence: 2, at: 'started' })
    lesson.progress({ sentence: 2, at: 'cut', heard: 2 })
    const entry = await lesson.say({ text: '这一项是什么', page: 5, duration: 1200, points: [{ time: 600, mark: { kind: 'point', page: 5, x: 0.25, y: 0.5 } }] })
    expect(entry).toMatchObject({ by: 'reader', text: '这一项是什么', marks: [{ at: 3, mark: { kind: 'point', page: 5 } }] })
    await s.until(() => s.asked.length === 2 && s.state() === 'listening')
    expect(s.events.some((e) => e.type === 'flush')).toBe(true)
    expect(s.asked[1]!.slice(-2)).toEqual([
      'assistant: 一二三四五。六七八九十。<wait/>',
      'user: (The student is looking at page 5.) | (The student interrupted you. They heard you only up to "一二三四五。六七"; nothing after that was spoken.) | 这一项<point page="5" x="0.25" y="0.5"/>是什么',
    ])
    const { lines } = loadLesson(s.path, lesson.id)!
    expect(lines[1]!.heard).toBe(8)
    expect(lessonEntries(lines).map((e) => e.text)).toEqual(['一二三四五。六七', '这一项是什么', '好的。'])
  })

  it('takes pictures with what the reader writes, or by themselves, and shows them in the transcript again', async () => {
    const s = setup([() => reply(text('讲完了。<wait/>')), () => reply(text('好。<wait/>')), () => reply(text('看到了。<wait/>'))])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 3)
    await s.until(() => s.state() === 'listening' && s.sentences().length === 1)
    s.hearAll(lesson)
    const picture = { mediaType: 'image/jpeg' as const, data: 'AAAA' }
    const entry = await lesson.say({ text: '这是什么', page: 3, images: [picture] })
    expect(entry).toMatchObject({ by: 'reader', text: '这是什么', images: [picture] })
    await s.until(() => s.asked.length === 2 && s.state() === 'listening')
    s.hearAll(lesson)
    expect(await lesson.say({ text: ' ', page: 3, images: [picture] })).toMatchObject({ by: 'reader', text: '', images: [picture] })
    await s.until(() => s.asked.length === 3 && s.state() === 'listening')
    const { lines } = loadLesson(s.path, lesson.id)!
    expect((lines[2]!.raw as { content: unknown }).content).toEqual([
      { type: 'text', text: '(The student is looking at page 3.)' },
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } },
      { type: 'text', text: '这是什么' },
    ])
    expect(lessonEntries(lines).filter((e) => e.by === 'reader').map((e) => e.images?.length)).toEqual([1, 1])
    await expect(lesson.say({ text: '', page: 3, images: [{ mediaType: 'image/bmp' as never, data: 'AAAA' }] })).rejects.toThrow()
    expect(await lesson.say({ text: '', page: 3 })).toBeNull()
  })

  it('tells the model what the board holds when the reader speaks: only what was read out of it', async () => {
    const s = setup([() => reply(text('先写。<board>第一步：$a=1$</board>再写。<board>第二步</board>讲完。<wait/>')), () => reply(text('好。<wait/>')), () => reply(text('好。<wait/>'))])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 3)
    await s.until(() => s.state() === 'listening' && s.sentences().length === 3)
    lesson.progress({ sentence: 1, at: 'started' })
    lesson.progress({ sentence: 1, at: 'done' })
    lesson.progress({ sentence: 2, at: 'started' })
    lesson.progress({ sentence: 2, at: 'cut', heard: 1 })
    await lesson.say({ text: '等等', page: 3 })
    await s.until(() => s.asked.length === 2 && s.state() === 'listening')
    expect(s.asked[1]!.at(-1)).toBe('user: (The student is looking at page 3.) | (The board holds 1 passage; the last one ends with "第一步：$a=1$".) | (The student interrupted you. They heard you only up to "先写。再"; nothing after that was spoken.) | 等等')
    expect(lessonEntries(loadLesson(s.path, lesson.id)!.lines).map((e) => e.text)).toEqual(['先写。再', '等等', '好。'])
  })

  it('says nothing of an interruption when everything was heard', async () => {
    const s = setup([() => reply(text('讲完了。<wait/>')), () => reply(text('好。<wait/>'))])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 3)
    await s.until(() => s.state() === 'listening' && s.sentences().length === 1)
    s.hearAll(lesson)
    await lesson.say({ text: '继续', page: 3 })
    await s.until(() => s.asked.length === 2)
    expect(s.asked[1]!.at(-1)).toBe('user: (The student is looking at page 3.) | 继续')
    expect(loadLesson(s.path, lesson.id)!.lines[1]!.heard).toBeUndefined()
  })

  it('keeps what had come of a reply the reader broke into, and answers a call it left open', async () => {
    const s = setup([
      (args) => new Promise((_resolve, reject) => {
        args.onDelta({ kind: 'text', delta: '刚开始说。然后' })
        args.signal.addEventListener('abort', () => reject(new Stopped({ role: 'assistant', content: [{ type: 'text', text: '刚开始说。然后' }, { type: 'tool_use', id: 'c9', name: 'view_page', input: { page: 2 } }] })))
      }),
      () => reply(text('请讲。<wait/>')),
    ])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 3)
    await s.until(() => s.sentences().length === 1)
    await lesson.say({ text: '等一下', page: 3 })
    await s.until(() => s.asked.length === 2)
    expect(s.asked[1]!.slice(1)).toEqual([
      expect.stringContaining('user: (The lesson begins.'),
      'assistant: 刚开始说。然后 | [tool_use]',
      'user: [result The reader stopped the answer; this tool did not finish.]',
      'user: (The student is looking at page 3.) | (The student spoke up before any of what you last wrote was spoken.) | 等一下',
    ])
    await s.until(() => s.state() === 'listening')
    expect(loadLesson(s.path, lesson.id)!.lines[1]).toMatchObject({ heard: 0, meta: { finish: 'interrupted', step: true } })
  })

  it('goes on from a digest once the conversation has grown long', async () => {
    const s = setup([() => reply(text('第一页。'), view('c1', 2)), () => reply(text('DIGEST OF IT')), () => reply(text('第二页。<board>B2</board><wait/>'))], { during: 500, atRest: 1e9 })
    s.tokens.next = 600
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 1)
    await s.until(() => s.sentences().length === 1)
    s.hearAll(lesson)
    await s.until(() => s.state() === 'listening')
    expect(s.asked[1]!.at(-1)).toContain('about to be replaced by a digest')
    expect(s.asked[2]).toEqual([
      'system: SYSTEM',
      'user: (The lesson so far, in a digest you wrote yourself. The messages it stands for are no longer here.)\n\nDIGEST OF IT',
      'user: (Go on with the lesson from where it stands. Look at the page again first if you need it.)',
    ])
    const stored = loadLesson(s.path, lesson.id)!
    expect(stored.lesson).toMatchObject({ digest: 'DIGEST OF IT', digestUpto: 3 })
    // The messages are still there for the transcript.
    expect(lessonEntries(stored.lines).map((e) => e.text)).toEqual(['第一页。', '第二页。'])
    expect(boardOf(stored.lines)).toEqual(['B2'])
  })

  describe('left standing with a turn not heard out', () => {
    afterEach(() => void vi.useRealTimers())

    /** A lesson whose first turn waits for nothing, read to the middle of its first sentence and left there. */
    async function paused(script: Parameters<typeof setup>[0], takes = 0) {
      vi.useFakeTimers()
      const s = setup(script, { during: 1e9, atRest: 500 })
      s.host.model = () => ({ profile: 'p', model: 'm', effort: null, cache: { enabled: true, ttl: '1h' } })
      s.host.now = () => new Date()
      s.tokens.next = 600
      const until = async (test: () => boolean): Promise<void> => {
        for (let i = 0; i < 500 && !test(); i++) await vi.advanceTimersByTimeAsync(1)
        if (!test()) throw new Error('waited in vain')
      }
      const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 1)
      // The first reply takes this many minutes to come.
      await vi.advanceTimersByTimeAsync(takes * 60_000)
      await until(() => s.sentences().length === 2)
      lesson.progress({ sentence: 1, at: 'started' })
      return { ...s, lesson, until }
    }

    it('is brought down to a digest in time for the cache, and goes on from it once the reader has heard the turn', async () => {
      const s = await paused([() => reply(text('一二三四五。六七八九十。')), () => reply(text('DIGEST OF IT')), () => reply(text('接着讲。<wait/>'))])
      await vi.advanceTimersByTimeAsync(54 * 60_000)
      expect(s.asked).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(60_000)
      await s.until(() => s.asked.length === 2 && s.state() === 'thinking')
      expect(s.asked[1]!.at(-1)).toContain('about to be replaced by a digest')
      // Nothing is asked until the reader is back and has heard the turn.
      await vi.advanceTimersByTimeAsync(3 * 60 * 60_000)
      expect(s.asked).toHaveLength(2)
      s.hearAll(s.lesson)
      await s.until(() => s.asked.length === 3 && s.state() === 'listening')
      expect(s.asked[2]).toEqual([
        'system: SYSTEM',
        'user: (The lesson so far, in a digest you wrote yourself. The messages it stands for are no longer here.)\n\nDIGEST OF IT',
        'user: (Go on with the lesson from where it stands. Look at the page again first if you need it.)',
      ])
      expect(s.events.filter((e) => e.type === 'problem')).toEqual([])
    })

    /** A reply that takes this long to come. */
    const slow = (minutes: number, raw: unknown) => (): Promise<unknown> => new Promise((resolve) => setTimeout(() => resolve(raw), minutes * 60_000))

    it('counts the cache from when the request was sent, not from when the reply had come', async () => {
      const s = await paused([slow(10, reply(text('一二三四五。六七八九十。'))), () => reply(text('DIGEST OF IT'))], 10)
      // Sent 10 minutes ago: the digest is due 55 minutes after that.
      await vi.advanceTimersByTimeAsync(44 * 60_000)
      expect(s.asked).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(60_000)
      await s.until(() => s.asked.length === 2)
    })

    it('asks for the digest at once when a reply came with less than five minutes of the cache left, and not at all once it has run out', async () => {
      const late = await paused([slow(57, reply(text('一二三四五。六七八九十。'))), () => reply(text('DIGEST OF IT'))], 57)
      await late.until(() => late.asked.length === 2)
      vi.useRealTimers()
      const gone = await paused([slow(61, reply(text('一二三四五。六七八九十。')))], 61)
      await vi.advanceTimersByTimeAsync(3 * 60 * 60_000)
      expect(gone.asked).toHaveLength(1)
      expect(gone.events.filter((e) => e.type === 'problem')).toEqual([])
    })

    it('tells the model what was never spoken when the reader speaks up after that digest', async () => {
      const s = await paused([() => reply(text('一二三四五。六七八九十。')), () => reply(text('DIGEST OF IT')), () => reply(text('好的。<wait/>'))])
      await vi.advanceTimersByTimeAsync(55 * 60_000)
      await s.until(() => s.asked.length === 2 && s.state() === 'thinking')
      s.lesson.progress({ sentence: 1, at: 'cut', heard: 3 })
      await s.lesson.say({ text: '等一下', page: 1 })
      await s.until(() => s.asked.length === 3 && s.state() === 'listening')
      expect(s.asked[2]!.slice(1)).toEqual([
        expect.stringContaining('DIGEST OF IT'),
        'user: (The student is looking at page 1.) | (The student interrupted you. The digest counts all of what you last said as said, but they heard it only up to "一二三". This part was never spoken: "四五。六七八九十。") | 等一下',
      ])
      expect(loadLesson(s.path, s.lesson.id)!.lines[1]!.heard).toBe(3)
    })

    it('does not run a call the teacher made after speaking, and tells it so for the digest', async () => {
      const s = await paused([() => reply(text('一二三四五。六七八九十。'), view('c1', 2)), () => reply(text('DIGEST OF IT')), () => reply(view('c2', 2)), () => reply(text('第二页。<wait/>'))])
      await vi.advanceTimersByTimeAsync(55 * 60_000)
      await s.until(() => s.asked.length === 2 && s.state() === 'thinking')
      expect(s.asked[1]!.slice(-3)).toEqual([
        'assistant: 一二三四五。六七八九十。 | [tool_use]',
        'user: [result Not run: the conversation of this lesson is about to be replaced by a digest. Call the tool again afterwards if you still need it.]',
        expect.stringContaining('about to be replaced by a digest'),
      ])
      expect(s.events.filter((e) => e.type === 'action')).toEqual([])
      s.hearAll(s.lesson)
      await s.until(() => s.asked.length === 4)
      expect(s.asked[2]!.slice(1)).toEqual([expect.stringContaining('DIGEST OF IT'), 'user: (Go on with the lesson from where it stands. Look at the page again first if you need it.)'])
      // Asked again, the call is run.
      expect(s.asked[3]!.at(-1)).toBe('user: [result PAGE 2]')
      expect(s.events.filter((e) => e.type === 'problem')).toEqual([])
    })

    it('tells the teacher when the digest did not come after its call was answered that way', async () => {
      const s = await paused([() => reply(text('一二三四五。六七八九十。'), view('c1', 2)), () => Promise.reject(new Error('offline')), () => reply(text('好。<wait/>'))])
      await vi.advanceTimersByTimeAsync(55 * 60_000)
      await s.until(() => s.asked.length === 2 && s.state() === 'thinking')
      s.hearAll(s.lesson)
      await s.until(() => s.asked.length === 3 && s.state() === 'listening')
      // The conversation is whole, the request for the digest is not in it.
      expect(s.asked[2]!.slice(1)).toEqual([
        expect.stringContaining('user: (The lesson begins.'),
        'assistant: 一二三四五。六七八九十。 | [tool_use]',
        'user: [result Not run: the conversation of this lesson is about to be replaced by a digest. Call the tool again afterwards if you still need it.]',
        'user: (The digest was cancelled: the conversation stays as it is. Call the tool again if you still need it, and go on with the lesson.)',
      ])
    })
  })

  it('waits for a digest being written when the lesson is ended, and does not write it again', async () => {
    let digest: (raw: unknown) => void = () => {}
    const s = setup([() => reply(text('第一页。'), view('c1', 2)), () => new Promise((resolve) => (digest = resolve)), () => reply(text('About page one.'))], { during: 500, atRest: 500 })
    s.tokens.next = 600
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 1)
    await s.until(() => s.sentences().length === 1)
    s.hearAll(lesson)
    await s.until(() => s.asked.length === 2)
    const ending = lesson.end()
    await new Promise((resolve) => setTimeout(resolve, 20))
    // The digest is much shorter than what it stands for.
    s.tokens.next = 100
    digest(reply(text('DIGEST OF IT')))
    expect(await ending).toMatchObject({ digest: 'DIGEST OF IT', summary: 'About page one.' })
    // Asked for: the reply, the digest, the sentence for the list. Nothing after the digest, and no second digest.
    expect(s.asked).toHaveLength(3)
    expect(s.asked[2]!.slice(-2)).toEqual([expect.stringContaining('DIGEST OF IT'), expect.stringContaining('Say in one sentence')])
    expect(s.events.filter((e) => e.type === 'problem')).toEqual([])
  })

  it('says what the board holds when a lesson is taken up again, without what was never read out', async () => {
    const s = setup([() => reply(text('先写。<board>第一步</board>再写。<board>第二步</board>讲完。<wait/>')), () => reply(text('About steps.')), () => reply(text('接着讲。<wait/>'))])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 4)
    await s.until(() => s.state() === 'listening' && s.sentences().length === 3)
    lesson.progress({ sentence: 1, at: 'started' })
    lesson.progress({ sentence: 1, at: 'done' })
    lesson.progress({ sentence: 2, at: 'started' })
    lesson.progress({ sentence: 2, at: 'cut', heard: 1 })
    await lesson.end()
    Lesson.resume(s.path, lesson.id, s.host, s.client, s.synth, s.emit)!.go(5)
    await s.until(() => s.asked.length === 3)
    expect(s.asked[2]!.at(-1)).toBe('user: (The board holds 1 passage; the last one ends with "第一步".)\n(The student is back to go on with this lesson. They have page 5 open. Pick up where the lesson was.)')
  })

  it('ends with a sentence of what it was about, and can be taken up again', async () => {
    const s = setup([() => reply(text('<highlight page="4" x="0" y="0" w="1" h="0.5"/>内容。<wait/>')), () => reply(text('About linear classifiers.')), () => reply(text('接着讲。<wait/>'))])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 4)
    await s.until(() => s.state() === 'listening' && s.sentences().length === 1)
    s.hearAll(lesson)
    const ended = await lesson.end()
    expect(ended).toMatchObject({ summary: 'About linear classifiers.', pages: [4, 4], ended: '2026-12-28T10:00:00.000Z' })
    expect(listLessons(s.path)[0]).toMatchObject({ id: lesson.id, summary: 'About linear classifiers.' })
    // What was asked for the list is no part of the lesson.
    expect(loadLesson(s.path, lesson.id)!.lines).toHaveLength(2)
    const again = Lesson.resume(s.path, lesson.id, s.host, s.client, s.synth, s.emit)!
    again.go(5)
    await s.until(() => s.asked.length === 3)
    expect(s.asked[2]!.slice(-2)).toEqual(['assistant: <highlight page="4" x="0" y="0" w="1" h="0.5"/>内容。<wait/>', 'user: (The student is back to go on with this lesson. They have page 5 open. Pick up where the lesson was.)'])
    expect(again.id).toBe(lesson.id)
    expect(Lesson.resume(s.path, 'nope', s.host, s.client, s.synth, s.emit)).toBeNull()
  })

  it('asks nothing when a lesson is taken up, until the reader has it go on, and leaves it as it was when they do not', async () => {
    const s = setup([() => reply(text('内容。<wait/>')), () => reply(text('About it.')), () => reply(text('接着讲。<wait/>'))])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 4)
    await s.until(() => s.state() === 'listening' && s.sentences().length === 1)
    s.hearAll(lesson)
    await lesson.end()
    const kept = loadLesson(s.path, lesson.id)!

    // Looked at and left: nothing asked, nothing noted.
    const looked = Lesson.resume(s.path, lesson.id, s.host, s.client, s.synth, s.emit)!
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(await looked.end()).toEqual(kept.lesson)
    expect(s.asked).toHaveLength(2)
    expect(loadLesson(s.path, lesson.id)).toEqual(kept)

    // Gone on with once, however often that is asked for.
    const again = Lesson.resume(s.path, lesson.id, s.host, s.client, s.synth, s.emit)!
    again.go(5)
    again.go(5)
    await s.until(() => s.state() === 'listening' && s.asked.length === 3)
    expect(s.asked).toHaveLength(3)
    // What began the lesson says when that was, and so does what takes it up: the model sees how long it lay.
    expect(s.times[0]).toEqual([timeTag(new Date('2026-12-28T10:00:00.000Z'))])
    expect(s.times[2]).toEqual([s.times[0]![0], timeTag(s.host.now())])
  })

  it('goes on with what the reader says when a lesson that was taken up is asked something first', async () => {
    const s = setup([() => reply(text('内容。<wait/>')), () => reply(text('About it.')), () => reply(text('回答。<wait/>'))])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 4)
    await s.until(() => s.state() === 'listening' && s.sentences().length === 1)
    s.hearAll(lesson)
    await lesson.end()
    const again = Lesson.resume(s.path, lesson.id, s.host, s.client, s.synth, s.emit)!
    await again.say({ text: '为什么？', page: 6 })
    // Having it go on after that asks nothing more.
    again.go(6)
    await s.until(() => s.state() === 'listening' && s.asked.length === 3)
    expect(s.asked[2]!.at(-1)).toContain('为什么？')
    expect(s.asked[2]!.join('\n')).not.toContain('The student is back')
    expect(s.asked).toHaveLength(3)
  })

  it('shows a sentence in silence, for as long as it takes to read, when the voice fails, and says so once', async () => {
    const s = setup([() => reply(text('一二三四五。Hello there.'))])
    s.synth.speak = async () => {
      throw new Error('no voice')
    }
    Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 1)
    await s.until(() => s.sentences().length === 2)
    expect(s.sentences().every((x) => x.pcm.every((byte) => byte === 0))).toBe(true)
    // Five characters at a fifth of a second each and the full stop at a fifteenth; eleven at a fifteenth.
    expect(s.sentences().map((x) => Math.round((x.pcm.byteLength / 2 / x.rate) * 1000))).toEqual([1067, 733])
    expect(s.sentences()[0]!.times.at(-1)).toBeCloseTo(1067, 0)
    expect(s.events.filter((e) => e.type === 'problem')).toEqual([{ type: 'problem', message: 'no voice' }])
  })

  it('asks for no voice while the reader wants none, and shows the sentences at the same pace', async () => {
    const s = setup([() => reply(text('一二三四五。Hello there.'))])
    let spoken = 0
    s.synth.speak = async (said) => {
      spoken++
      return { pcm: new Uint8Array(said.length * 320).fill(1), rate: 16000 }
    }
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 1)
    lesson.setSilent(true)
    await s.until(() => s.sentences().length === 2)
    expect(spoken).toBe(0)
    expect(s.sentences().every((x) => x.pcm.every((byte) => byte === 0))).toBe(true)
    expect(s.sentences().map((x) => Math.round((x.pcm.byteLength / 2 / x.rate) * 1000))).toEqual([1067, 733])
    expect(s.events.filter((e) => e.type === 'problem')).toEqual([])
  })

  it('tells of a request that failed, and listens again', async () => {
    const s = setup([() => Promise.reject(new Error('no network')), () => reply(text('好。'))])
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 1)
    await s.until(() => s.state() === 'listening')
    expect(s.events.filter((e) => e.type === 'problem')).toEqual([{ type: 'problem', message: 'no network' }])
    await lesson.say({ text: '再试一次', page: 1 })
    await s.until(() => s.asked.length === 2)
    expect(s.asked[1]!.slice(1).map((m) => m.slice(0, 22))).toEqual(['user: (The lesson begi', 'user: (The student is '])
  })

  it('asks again without the thinking the API no longer takes, until a digest has taken its place', async () => {
    const dropped: boolean[] = []
    const stale = Object.assign(new Error('400 Invalid `signature` in `thinking` block. The block is bound to a different conversation.'), { status: 400 })
    const noting = (raw: unknown) => (args: SendArgs) => {
      dropped.push(args.dropStaleThinking)
      return raw
    }
    const s = setup(
      [
        (args) => {
          dropped.push(args.dropStaleThinking)
          return Promise.reject(stale)
        },
        noting(reply(text('第一页。'), view('c1', 2))),
        noting(reply(text('DIGEST OF IT'))),
        noting(reply(text('第二页。<wait/>'))),
      ],
      { during: 500, atRest: 1e9 },
    )
    s.tokens.next = 600
    const lesson = Lesson.begin(s.path, s.host, s.client, s.synth, s.emit, 1)
    await s.until(() => s.sentences().length === 1)
    s.hearAll(lesson)
    await s.until(() => s.state() === 'listening')
    // Refused, sent again as it was, the digest asked for the same way, and after the digest as ever.
    expect(dropped).toEqual([false, true, true, false])
    expect(s.asked[1]).toEqual(s.asked[0])
    expect(s.events.filter((e) => e.type === 'problem')).toEqual([])
  })
})
