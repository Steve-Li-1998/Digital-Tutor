/**
 * What a spoken lesson is made of, apart from the services that speak and listen: the marks in what the
 * teacher writes (a pointer, a highlight, a turn of the page, a passage for the board), the sentences it is spoken in, and when
 * each character of a sentence is heard.
 *
 * A mark is written where it is meant, between words too:
 *
 *   The core is this formula, <point page="14" x="0.46" y="0.62"/>mind the term on the right.
 *
 * Marks are taken out of what is spoken and shown. Each remembers where in the spoken text it stood, and comes
 * into effect when the reading gets there. The reader points the same way: where they pointed while speaking
 * is written into what they said with the same mark.
 *
 * A line is drawn with several points, each written where the drawing has got to in what is said:
 *
 *   From here <point page="3" x="0.2" y="0.31" line="start"/>all the way <point page="3" x="0.48" y="0.31" line="end"/>to here.
 *
 * so that it is drawn while it is spoken of. One that is never ended is over with the message it is in, with
 * the turn to another page, and when the speaker is broken off, whichever comes first.
 */

import { linkName } from './citations'

/** A place on a page: both from 0 to 1, from the left and from the top. */
export interface PointMark {
  kind: 'point'
  page: number
  x: number
  y: number
  /** The point is one of a line: where it begins, a place it goes through, or where it ends. Left out: a point by itself. */
  line?: LinePart
}

export type LinePart = 'start' | 'to' | 'end'
const LINE_PARTS: readonly string[] = ['start', 'to', 'end']

/** An area of a page, in the same measure. */
export interface HighlightMark {
  kind: 'highlight'
  page: number
  x: number
  y: number
  w: number
  h: number
}

/** A passage of Markdown for the board. */
export interface BoardMark {
  kind: 'board'
  markdown: string
}

/** Takes the highlight away. */
export interface ClearMark {
  kind: 'clear'
}

/** The teacher waits for the reader to speak: the lesson does not go on by itself after this turn. */
export interface WaitMark {
  kind: 'wait'
}

/** Turns to a page, and nothing else. */
export interface PageMark {
  kind: 'page'
  page: number
}

/**
 * A place on the board: one of the passages written there, counted from 1 in the order they were written, and
 * within it, where that is said, the part that holds these words. The reader's says what they pointed at in
 * full, since they point at what they see; the teacher's names a passage, since it wrote them.
 */
export interface BoardPointMark {
  kind: 'board-point'
  /** 0: not said, and told by the words alone. */
  passage: number
  text?: string
}

/**
 * A source on the web that what was just said rests on: written as a link alone in brackets,
 * `([site](address))`, the way every reply cites (see shared/citations). It is not spoken; the transcript shows
 * it where it stood.
 */
export interface CiteMark {
  kind: 'cite'
  /** What the link was called. May be empty. */
  name: string
  url: string
}

/**
 * A link in what is said, `[name](address)`: only its name is spoken and shown, and the transcript makes of
 * those words a link. The mark stands where the name begins.
 */
export interface LinkMark {
  kind: 'link'
  /** The words that are spoken for it. */
  name: string
  url: string
}

export type Mark = PointMark | HighlightMark | BoardMark | ClearMark | BoardPointMark | PageMark | WaitMark | CiteMark | LinkMark

/** A mark and the place it stood at: the number of spoken characters before it. */
export interface PlacedMark {
  at: number
  mark: Mark
}

/** What is spoken, and the marks that were in it. */
export interface Spoken {
  text: string
  marks: PlacedMark[]
}

const TAGS = ['<point', '<highlight', '<clear', '<page', '<wait', '<board>'] as const
/** A tag that has not closed after this much is not one. */
const LONGEST_TAG = 160

/**
 * Any other tag that stands alone, such as `<view_page page="4"/>`: a model may write a tool it means to use
 * that way. It is no mark, and nothing to say or show either: it is dropped. Only what is written as a tag in
 * full counts, with every attribute given a value in quotes, so that `a < b` and `x<y` stay what they are.
 */
const ATTRIBUTE = String.raw`\s+[\w-]+\s*=\s*(?:"[^"]*"|“[^”]*”|'[^']*'|‘[^’]*’)`
const OTHER_TAG = new RegExp(String.raw`^<[A-Za-z_][\w-]*(?:${ATTRIBUTE})*\s*/>`)
/**
 * A tool call that came as text: some models write the call they mean to make into their reply, in a markup of
 * their own, a pair of tags with the arguments between them (DeepSeek marks its own with `｜DSML｜`):
 *
 *   <view_page">
 *   <parameter name="page">10</｜DSML｜parameter>
 *   </view_page>
 *
 * Told by the name, which is that of a tool or of such markup. Everything from the tag that opens it to the one
 * that closes it is dropped; one that never closes is dropped to the end.
 */
const CALL_NAMES = 'view_page|page_questions|notes|current_time|web_search|web_fetch|search_web|fetch_url|function_calls|invoke|tool_calls?|parameter'
const CALL_OPEN = new RegExp(String.raw`^<(?:｜DSML｜)?(${CALL_NAMES})(?![\w-])[^<>]{0,200}>`)
const CALL_BEGUN = new RegExp(String.raw`^<(?:｜(?:D(?:S(?:M(?:L(?:｜(?:[a-z_]*|(?:${CALL_NAMES})(?![\w-])[^<>]{0,200}))?)?)?)?)?|(?:${CALL_NAMES})(?![\w-])[^<>]{0,200})$`)
/** A call that has not closed after this much is no call. */
const LONGEST_CALL = 4000
/** What may still become such a tag with what comes next. */
const OTHER_TAG_BEGUN = new RegExp(String.raw`^<(?:[A-Za-z_][\w-]*(?:${ATTRIBUTE})*(?:\s+(?:[\w-]+(?:\s*(?:=\s*(?:["“'‘][^"”'’]*)?)?)?)?)?\s*/?)?$`)

/** A link as a citation holds it; an address may have brackets of its own, one pair deep. */
const LINK = String.raw`\[[^\[\]\n]{0,200}\]\(\s*https?:\/\/(?:[^\s()]|\([^\s()]*\))+\s*\)`
/** One link or several, alone in brackets, which may be those a Chinese text is typeset with. */
const CITE = new RegExp(String.raw`^[(（]\s*${LINK}(?:\s*[、,，;；]?\s*${LINK})*\s*[)）]`)
const CITE_LINK = /\[([^\[\]\n]*)\]\(\s*(https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\s*\)/g
/** What may still become a citation with what comes next: an open bracket, and after it nothing that a citation could not hold. */
const CITE_BEGUN = new RegExp(String.raw`^[(（]\s*(?:${LINK}\s*[、,，;；]?\s*)*(?:\[(?:[^\[\]\n]{0,200}(?:\](?:\((?:\s*(?:[^\s()]|\([^\s()]*\)?)*\s*\)?)?)?)?)?)?\s*$`)
/** A link by itself, and what may still become one. */
const PLAIN_LINK = /^\[([^\[\]\n]{0,200})\]\(\s*(https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\s*\)/
const LINK_BEGUN = /^\[(?:[^\[\]\n]{0,200}(?:\](?:\((?:\s*(?:[^\s()]|\([^\s()]*\)?)*\s*)?)?)?)?$/
/** A citation that has not closed after this much is none. */
const LONGEST_CITE = 1500

const attributes = (tag: string): Map<string, string> => new Map(Array.from(tag.matchAll(/([a-z]+)\s*=\s*"([^"]*)"/g), (m) => [m[1]!, m[2]!]))

/** What is written into the value of an attribute, so that it cannot end the tag it stands in; and back. */
const sealed = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const unsealed = (value: string): string => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')

function unit(value: string | undefined): number | null {
  if (value === undefined || !/^\d*\.?\d+$/.test(value.trim())) return null
  const number = Number(value)
  return number >= 0 && number <= 1 ? number : null
}

function pageOf(value: string | undefined): number | null {
  if (value === undefined || !/^\d+$/.test(value.trim())) return null
  const page = Number(value)
  return page >= 1 ? page : null
}

/** The mark a tag stands for, or null where it is not written as one is: such a tag is dropped without a word. */
export function readMark(tag: string): PointMark | HighlightMark | ClearMark | BoardPointMark | PageMark | WaitMark | null {
  if (/^<clear\s*\/?>$/.test(tag)) return { kind: 'clear' }
  if (/^<wait\s*\/?>$/.test(tag)) return { kind: 'wait' }
  const turn = /^<page\b([^<>]*?)\/?>$/.exec(tag)
  if (turn) {
    const named = attributes(turn[1]!.replace(/[“”]/g, '"'))
    // The number under the name a model is most likely to give it.
    const to = pageOf(named.get('n') ?? named.get('page') ?? named.get('number'))
    return to === null ? null : { kind: 'page', page: to }
  }
  const found = /^<(point|highlight)\b([^<>]*?)\/?>$/.exec(tag)
  if (!found) return null
  // Quotes as a text is typeset with are quotes all the same.
  const given = attributes(found[2]!.replace(/[“”]/g, '"'))
  const board = given.get('board')
  if (found[1] === 'point' && board !== undefined) {
    // The passage by its number; where the words stand in place of a number, the passage is told by them.
    const numbered = /^\d+$/.test(board.trim())
    const passage = numbered ? Number(board) : 0
    const text = unsealed((numbered ? given.get('text') : board) ?? '').trim()
    if (passage < 1 && !text) return null
    return { kind: 'board-point', passage, ...(text ? { text } : {}) }
  }
  const page = pageOf(given.get('page'))
  const x = unit(given.get('x'))
  const y = unit(given.get('y'))
  if (page === null || x === null || y === null) return null
  if (found[1] === 'point') {
    const line = given.get('line')
    // A line that is named as something else is a point all the same.
    return line !== undefined && LINE_PARTS.includes(line) ? { kind: 'point', page, x, y, line: line as LinePart } : { kind: 'point', page, x, y }
  }
  const w = unit(given.get('w'))
  const h = unit(given.get('h'))
  if (w === null || h === null || w === 0 || h === 0) return null
  return { kind: 'highlight', page, x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) }
}

const short = (n: number): string => String(Math.round(n * 1000) / 1000)

/** A mark as it is written. */
export function writeMark(mark: Mark): string {
  if (mark.kind === 'point') return `<point page="${mark.page}" x="${short(mark.x)}" y="${short(mark.y)}"${mark.line ? ` line="${mark.line}"` : ''}/>`
  if (mark.kind === 'clear') return '<clear/>'
  if (mark.kind === 'wait') return '<wait/>'
  if (mark.kind === 'page') return `<page n="${mark.page}"/>`
  if (mark.kind === 'board-point') return `<point board="${mark.passage}"${mark.text ? ` text="${sealed(mark.text)}"` : ''}/>`
  if (mark.kind === 'cite') return `([${mark.name}](${mark.url}))`
  if (mark.kind === 'link') return `[${mark.name}](${mark.url})`
  if (mark.kind === 'highlight') return `<highlight page="${mark.page}" x="${short(mark.x)}" y="${short(mark.y)}" w="${short(mark.w)}" h="${short(mark.h)}"/>`
  return `<board>${mark.markdown}</board>`
}

/**
 * Takes the marks out of a text as it is written, piece by piece. What `feed` gives back is what has become
 * certain with that piece: the text to speak, and the marks with their places counted from the start of
 * everything spoken so far. A tag that has begun is held back until it has closed.
 */
export class MarkReader {
  private held = ''
  private spoken = 0

  /**
   * `cites`: whether links are read as such: one alone in brackets taken out as a citation, any other spoken by
   * its name. Not in what the reader wrote: that is theirs as it stands.
   */
  constructor(private readonly options: { cites: boolean } = { cites: true }) {}

  /** How many characters have been given out as spoken. */
  get length(): number {
    return this.spoken
  }

  feed(piece: string): Spoken {
    return this.take(this.held + piece, false)
  }

  /** The text has ended: what was held back as the start of a tag and never became one is dropped. */
  end(): Spoken {
    return this.take(this.held, true)
  }

  private take(source: string, last: boolean): Spoken {
    let text = ''
    const marks: PlacedMark[] = []
    let i = 0
    this.held = ''
    while (i < source.length) {
      const found = (this.options.cites ? /[<(（[]/ : /</).exec(source.slice(i))
      if (!found) {
        text += source.slice(i)
        break
      }
      const open = i + found.index
      text += source.slice(i, open)
      const rest = source.slice(open)
      if (found[0] === '[') {
        const link = PLAIN_LINK.exec(rest)
        if (link) {
          const name = linkName(link[1]!, link[2]!)
          marks.push({ at: this.spoken + text.length, mark: { kind: 'link', name, url: link[2]! } })
          text += name
          i = open + link[0].length
          continue
        }
        if (!last && rest.length <= LONGEST_CITE && LINK_BEGUN.test(rest)) {
          this.held = rest
          break
        }
        text += '['
        i = open + 1
        continue
      }
      if (found[0] !== '<') {
        const cite = CITE.exec(rest)
        if (cite) {
          for (const link of cite[0].matchAll(CITE_LINK)) marks.push({ at: this.spoken + text.length, mark: { kind: 'cite', name: link[1]!.trim(), url: link[2]! } })
          i = open + cite[0].length
          continue
        }
        if (!last && rest.length <= LONGEST_CITE && CITE_BEGUN.test(rest)) {
          this.held = rest
          break
        }
        text += found[0]
        i = open + 1
        continue
      }
      const known = TAGS.find((t) => rest.startsWith(t))
      // The name has to end where it does: `<pointer` is not `<point`.
      const tag = known && (known === '<board>' || rest.length === known.length || /[\s/>]/.test(rest[known.length]!)) ? known : undefined
      if (!tag) {
        const other = OTHER_TAG.exec(rest)
        if (other) {
          i = open + other[0].length
          continue
        }
        const call = CALL_OPEN.exec(rest)
        if (call) {
          // Closed in itself: that tag is all of it.
          if (call[0].endsWith('/>')) {
            i = open + call[0].length
            continue
          }
          const closed = new RegExp(String.raw`</(?:｜DSML｜)?${call[1]}\s*>`).exec(rest)
          if (closed) {
            i = open + closed.index + closed[0].length
            continue
          }
          if (last) break
          if (rest.length <= LONGEST_CALL) {
            this.held = rest
            break
          }
        }
        // It may still become a tag with what comes next.
        if (!last && rest.length <= LONGEST_TAG && (TAGS.some((t) => t.startsWith(rest)) || OTHER_TAG_BEGUN.test(rest) || CALL_BEGUN.test(rest))) {
          this.held = rest
          break
        }
        text += '<'
        i = open + 1
        continue
      }
      if (tag === '<board>') {
        const close = rest.indexOf('</board>')
        if (close < 0) {
          // A board that never closes is dropped whole.
          if (!last) this.held = rest
          break
        }
        const markdown = rest.slice(tag.length, close).trim()
        if (markdown) marks.push({ at: this.spoken + text.length, mark: { kind: 'board', markdown } })
        i = open + close + '</board>'.length
        continue
      }
      const close = rest.indexOf('>')
      if ((close < 0 && (last || rest.length > LONGEST_TAG)) || close > LONGEST_TAG) {
        if (close < 0 && last) break
        text += '<'
        i = open + 1
        continue
      }
      if (close < 0) {
        this.held = rest
        break
      }
      const mark = readMark(rest.slice(0, close + 1))
      if (mark) marks.push({ at: this.spoken + text.length, mark })
      i = open + close + 1
    }
    this.spoken += text.length
    return { text, marks }
  }
}

/** A whole text at once. */
export function readMarks(source: string, options?: { cites: boolean }): Spoken {
  const reader = new MarkReader(options)
  const first = reader.feed(source)
  const rest = reader.end()
  return { text: first.text + rest.text, marks: [...first.marks, ...rest.marks] }
}

// ---- sentences ----

/** A sentence to be spoken, and where it begins in everything spoken. */
export interface Sentence {
  at: number
  text: string
}

const ENDS = /[。！？!?；;…\n]|\.(?=\s|$)/
/** What may follow the end of a sentence and still belongs to it. */
const TAIL = /^[。！？!?；;…."'”’）)\]】」』]*[ \t]*\n*/

/**
 * Cuts what is spoken into sentences as it comes. A sentence is given out once the next one has begun, or
 * the text has ended: until then more may belong to it.
 */
export class SentenceCutter {
  private pending = ''
  private at = 0

  feed(text: string): Sentence[] {
    this.pending += text
    return this.cut(false)
  }

  end(): Sentence[] {
    return this.cut(true)
  }

  private cut(last: boolean): Sentence[] {
    const out: Sentence[] = []
    for (;;) {
      const found = ENDS.exec(this.pending)
      if (!found) break
      const tail = TAIL.exec(this.pending.slice(found.index))![0]
      const end = found.index + Math.max(tail.length, 1)
      // Whether more of its tail is coming cannot be told at the very end of what there is.
      if (end >= this.pending.length && !last) break
      this.give(out, end)
    }
    if (last && this.pending) this.give(out, this.pending.length)
    return out
  }

  private give(out: Sentence[], length: number): void {
    const text = this.pending.slice(0, length)
    // Something with nothing to say in it is not spoken, but counts in the places of what follows.
    if (/[\p{L}\p{N}]/u.test(text)) out.push({ at: this.at, text })
    this.at += length
    this.pending = this.pending.slice(length)
  }
}

// ---- when each character is heard ----

/** A word and when it is spoken, in milliseconds from the start of its sentence. */
export interface TimedWord {
  text: string
  start: number
  end: number
}

/**
 * When each character of a sentence is heard, in milliseconds from its start: one entry for every character,
 * and one more for the end. With the words a service timed, by those; without, the length of the sound is
 * shared out evenly.
 */
export function characterTimes(text: string, duration: number, words?: readonly TimedWord[] | null): number[] {
  const count = text.length
  const times = new Array<number>(count + 1)
  const placed = words?.length ? place(text, words) : null
  if (!placed) {
    for (let i = 0; i <= count; i++) times[i] = count ? (duration * i) / count : 0
    return times
  }
  // Between two words that were found, what stands there (spaces, punctuation) is heard as the word before ends.
  let clock = 0
  let next = 0
  for (let i = 0; i <= count; i++) {
    while (next < placed.length && placed[next]!.to <= i) clock = Math.max(clock, placed[next++]!.end)
    const word = placed[next]
    if (word && i >= word.from) {
      const share = (i - word.from) / (word.to - word.from)
      clock = Math.max(clock, word.start + (word.end - word.start) * share)
    }
    times[i] = clock
  }
  times[count] = Math.max(times[count]!, duration)
  return times
}

interface PlacedWord {
  from: number
  to: number
  start: number
  end: number
}

/** Where in the text each timed word stands. Null when they are not the words of this text. */
function place(text: string, words: readonly TimedWord[]): PlacedWord[] | null {
  const lower = text.toLowerCase()
  const placed: PlacedWord[] = []
  let cursor = 0
  let missed = 0
  for (const word of words) {
    const wanted = word.text.trim().toLowerCase()
    if (!wanted) continue
    const from = lower.indexOf(wanted, cursor)
    // A service may write a word otherwise than the text does (a number read out): that one is passed over.
    if (from < 0 || from - cursor > 40) {
      missed++
      continue
    }
    placed.push({ from, to: from + wanted.length, start: word.start, end: Math.max(word.end, word.start) })
    cursor = from + wanted.length
  }
  return placed.length && missed <= placed.length ? placed : null
}

/** The first place in a sentence that is heard at or after a time. */
export function placeAt(times: readonly number[], time: number): number {
  let low = 0
  let high = times.length - 1
  while (low < high) {
    const middle = (low + high) >> 1
    if (times[middle]! < time) low = middle + 1
    else high = middle
  }
  return low
}

/** Where the reader pointed, on a page or on the board, and when: milliseconds from the start of what they said. */
export interface TimedPoint {
  time: number
  mark: PointMark | BoardPointMark
}

/** What the reader said, with where they pointed written in at the words they were saying then. */
export function withPoints(text: string, duration: number, words: readonly TimedWord[] | null | undefined, points: readonly TimedPoint[]): string {
  if (!points.length) return text
  const times = characterTimes(text, duration, words)
  const sorted = [...points].sort((a, b) => a.time - b.time)
  let out = ''
  let from = 0
  for (const point of sorted) {
    // Never inside a word of letters: it moves on to where the word ends.
    let at = Math.max(placeAt(times, point.time), from)
    while (at > 0 && at < text.length && /[A-Za-z0-9]/.test(text[at - 1]!) && /[A-Za-z0-9]/.test(text[at]!)) at++
    out += text.slice(from, at) + writeMark(point.mark)
    from = at
  }
  return out + text.slice(from)
}

// ---- a lesson ----

/** What the list of lessons shows of one. */
export interface LessonInfo {
  id: string
  /** When it was begun. */
  created: string
  /** The reader's time zone then, as a line of the context has it. */
  zone?: string
  /** When it was last left. */
  ended?: string
  /** How long it went on, in seconds, over all the times it was taken up. */
  seconds: number
  /** The first and the last page it pointed at. Null when it pointed at none. */
  pages: [number, number] | null
  /** What it was about, in a sentence, as the model wrote it when the lesson was left. */
  summary?: string
}

/**
 * What a lesson is doing, as the main process knows it. `thinking`: a reply is awaited; `listening`: it is the
 * reader's turn. Whether something is being read out just now is the window's to know: it has the sound.
 */
export type LessonState = 'thinking' | 'listening' | 'compacting' | 'ending'

/** A sentence to read out, with everything needed to show it in time with its sound. */
export interface LessonSentence {
  /** Counts up within a lesson while it is open. */
  id: number
  /** The message it is a part of. */
  line: string
  text: string
  /** The sound: one channel, 16-bit samples, the low byte first. Empty when it could not be made: the text is shown at once. */
  pcm: Uint8Array
  rate: number
  /** When each character is heard (see `characterTimes`). */
  times: number[]
  /** The marks in it, by the number of its characters before each. */
  marks: PlacedMark[]
}

/** One thing said in a lesson, as the transcript shows it. */
export interface LessonEntry {
  id: string
  by: 'teacher' | 'reader'
  /** What was heard of it. */
  text: string
  /** The marks that came into effect: where the teacher pointed, what went on the board; where the reader pointed. */
  marks: PlacedMark[]
  /** The pictures the reader put to what they wrote. */
  images?: import('./types').ImageAttachment[]
}

/** What the reader's side reports of the reading. */
export interface LessonProgress {
  sentence: number
  /** `started`: its sound began; `done`: it was heard to its end; `cut`: the reading was broken off inside it. */
  at: 'started' | 'done' | 'cut'
  /** With `cut`: how many of its characters were heard. */
  heard?: number
}

/** What the main process tells the window of a lesson. */
export type LessonEvent =
  | { type: 'state'; state: LessonState }
  | { type: 'sentence'; sentence: LessonSentence }
  /** Whatever is queued or playing is given up: the reader was heard, or the lesson has ended. */
  | { type: 'flush' }
  /** What the reader is understood to be saying, as it changes, and at last what they said. */
  | { type: 'said'; text: string; final: boolean; entry?: LessonEntry }
  /** A tool the teacher uses, told while it is used. */
  | { type: 'action'; kind: string; detail: string }
  | { type: 'problem'; message: string }
  /** The lesson is over; the lessons there are now. */
  | { type: 'ended'; lessons: LessonInfo[] }
