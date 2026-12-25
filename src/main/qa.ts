import type { StoreLine } from '../shared/types'
import { isAssistant, toDisplay } from './claude'
import { brokenOff, roleOf } from './store'

// What was asked under the pages, as the model can look it up. A page's questions and answers are one text:
// every question and every answer there is, also those another version took the place of, in the order they
// were written. A place in it is a page and a position within that text, so nothing has to be remembered
// between two calls of the tool.

/** A question, or all the model said in one reply. */
export interface Entry {
  /** A question: its line. An answer: the first line of the reply. */
  id: string
  role: 'question' | 'answer'
  text: string
  /** An answer: the questions it answers, the one asked last at the end. Several when more was asked meanwhile. */
  asked: string[]
}

const isQuestion = (line: StoreLine): boolean => roleOf(line) === 'user' && !line.meta.step

/** The pages something was asked under, in page order. */
export function askedPages(lines: StoreLine[]): number[] {
  const pages = new Set<number>()
  for (const line of lines) if (line.meta.lane === 'branch' && line.meta.page !== null && isQuestion(line)) pages.add(line.meta.page)
  return [...pages].sort((a, b) => a - b)
}

/** The questions and answers of a page in the order they were written. What the tools did is left out. */
export function entriesOf(lines: StoreLine[], page: number): Entry[] {
  const mine = lines.filter((l) => l.meta.lane === 'branch' && l.meta.page === page)
  const byId = new Map(mine.map((l) => [l.id, l]))
  const entries: Entry[] = []
  /** By line: the answer it is part of. */
  const part = new Map<string, Entry>()
  for (const line of mine) {
    if (isQuestion(line)) {
      const view = toDisplay(line)
      const images = view.images?.length ? `(${view.images.length} ${view.images.length === 1 ? 'image' : 'images'} attached)` : ''
      entries.push({ id: line.id, role: 'question', text: [view.text.trim(), images].filter(Boolean).join('\n'), asked: [] })
      continue
    }
    const parent = line.parent ? byId.get(line.parent) : undefined
    // A reply is the messages that follow one another up to the next question.
    let entry = parent && !isQuestion(parent) ? part.get(parent.id) : undefined
    if (!entry) {
      const asked: string[] = []
      for (let before = parent; before && isQuestion(before); before = before.parent ? byId.get(before.parent) : undefined) asked.unshift(before.id)
      entry = { id: line.id, role: 'answer', text: '', asked }
      entries.push(entry)
    }
    part.set(line.id, entry)
    const text = isAssistant(line) ? toDisplay(line).text.trim() : ''
    if (text) entry.text += (entry.text ? '\n\n' : '') + text
    if (brokenOff(line)) entry.text += `${entry.text ? '\n\n' : ''}(This answer was not finished.)`
  }
  return entries.filter((entry) => entry.text)
}

/** Where an entry stands in the text of its page. */
export interface Piece {
  entry: Entry
  start: number
  end: number
}

const short = (text: string, length: number): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > length ? `${line.slice(0, length)}…` : line
}

/** A page's questions and answers as one text. An answer that does not follow its question says which one it answers. */
export function pageText(entries: Entry[]): { text: string; pieces: Piece[] } {
  const byId = new Map(entries.map((e) => [e.id, e]))
  const pieces: Piece[] = []
  let text = ''
  for (const [i, entry] of entries.entries()) {
    let head = entry.role === 'question' ? '[Question]' : '[Answer]'
    const question = byId.get(entry.asked.at(-1) ?? '')
    // Another answer to a question asked earlier, written after the thread had gone on.
    if (entry.role === 'answer' && question && entries[i - 1] !== question) head += ` (answers the earlier question: “${short(question.text, 40)}”)`
    const start = text.length
    text += `${head}\n${entry.text}`
    pieces.push({ entry, start, end: text.length })
    text += '\n\n'
  }
  return { text: text.trimEnd(), pieces }
}

/**
 * What is looked for as one: an answer with the questions it answers, or a question nothing was answered to.
 * `source` says which document it is from: empty for the one that is open.
 */
export interface Unit {
  source: string
  id: string
  page: number
  /** Where it stands in the text of its page. */
  offset: number
  length: number
  question: string
  answer: string
}

/** The units of one page, or of every page when none is given. */
export function unitsOf(source: string, lines: StoreLine[], page?: number): Unit[] {
  const units: Unit[] = []
  for (const each of page === undefined ? askedPages(lines) : [page]) {
    const entries = entriesOf(lines, each)
    const { pieces } = pageText(entries)
    const answered = new Set<string>()
    for (const [i, piece] of pieces.entries()) {
      if (piece.entry.role !== 'answer') continue
      const asked = piece.entry.asked.flatMap((id) => pieces.filter((p) => p.entry.id === id))
      for (const question of asked) answered.add(question.entry.id)
      // The questions belong to the place when they stand right before the answer.
      let first = i
      for (let k = asked.length - 1; k >= 0 && pieces[first - 1] === asked[k]; k--) first--
      const offset = pieces[first].start
      units.push({ source, id: piece.entry.id, page: each, offset, length: piece.end - offset, question: asked.map((q) => q.entry.text).join('\n'), answer: piece.entry.text })
    }
    for (const piece of pieces) {
      if (piece.entry.role !== 'question' || answered.has(piece.entry.id)) continue
      units.push({ source, id: piece.entry.id, page: each, offset: piece.start, length: piece.end - piece.start, question: piece.entry.text, answer: '' })
    }
  }
  return units
}

/** A unit as the text that stands for it when it is compared with what is looked for. The question is kept whole first. */
export function unitText(unit: Unit, limit: number): string {
  const question = unit.question.slice(0, Math.ceil(limit / 2))
  const text = unit.answer ? `Q: ${question}\n\nA: ${unit.answer}` : `Q: ${question}`
  return text.slice(0, limit)
}

export interface Scored {
  unit: Unit
  score: number
}

/** One way of finding what a query is about: gives every unit that fits a score, the better the higher. */
export type Finder = (query: string, units: Unit[], signal: AbortSignal) => Promise<Scored[]>

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/

/**
 * Finds by the words of the query. A word counts when it stands in the text; a longer stretch of Chinese,
 * Japanese or Korean, which has no spaces between its words, also counts in part when some of its pairs of
 * characters do.
 */
export const byKeywords: Finder = async (query, units) => {
  const terms = [...new Set(query.toLowerCase().split(/[\s,，。；;、？?！!：:"“”'‘’()（）]+/).filter(Boolean))]
  if (terms.length === 0) return []
  return units.flatMap((unit) => {
    const text = `${unit.question}\n${unit.answer}`.toLowerCase()
    let score = 0
    for (const term of terms) {
      const times = text.split(term).length - 1
      if (times > 0) score += 1 + Math.min(times, 5) * 0.1
      else if (term.length >= 3 && CJK.test(term)) {
        const pairs = Array.from({ length: term.length - 1 }, (_, i) => term.slice(i, i + 2))
        const found = pairs.filter((pair) => text.includes(pair)).length
        // One pair alone is too often a word of its own that says nothing.
        if (found >= 2) score += (found / pairs.length) * 0.6
      }
    }
    return score > 0 ? [{ unit, score: score / terms.length }] : []
  })
}

/** How many places a search answers with when the model does not say, and at most when the reader set no other limit. */
export const DEFAULT_HITS = 5
export const MAX_HITS = 10

/** How many places a search answers with. `count`: how many the model asked for, if it said. `most`: the reader's limit. */
export function limitOf(count?: number, most = MAX_HITS): number {
  const wanted = Math.round(Number(count))
  return Math.min(Math.max(1, most), Number.isFinite(wanted) && count != null ? Math.max(1, wanted) : DEFAULT_HITS)
}

/** The best places for a query, best first, `limit` of them at most. */
export async function find(finder: Finder, query: string, units: Unit[], signal: AbortSignal, limit = DEFAULT_HITS): Promise<Unit[]> {
  const scored = await finder(query, units, signal)
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.unit)
}

// A search by meaning gives the closest there is, close or not, and what it gives stays in the conversation for
// every request after. So the places found can be put before a model of their own first, which says which of
// them are about what was looked for: only those go back.

/** Sends one question to a model, with what it is to go by, and resolves with the text of its answer. */
export type AskOnce = (system: string, text: string, signal: AbortSignal) => Promise<string>

export const SIFT_PROMPT = `You check search results for a tutor that helps a student read lecture slides. The tutor searched the questions the student asked earlier and the answers they got.

You get a JSON object: "query" is what the tutor looked for, and "candidates" are the places the search found, each with an "id", a "question" and an "answer". Long answers are cut short.

Answer with one JSON object and nothing else: {"relevant": [...]}, the ids of the candidates that are about what was looked for, the most relevant first.

- A candidate counts when its question or its answer deals with the subject of the query, also in other words or in another language.
- Leave out a candidate that is about something else, however many of them there are: the search always finds something, and most of what it finds may have nothing to do with the query.
- When none of them fits, answer {"relevant": []}.`

/** How much of an answer the model that sifts gets to see, in characters. */
const SIFT_ANSWER = 1200

/** How many more places are looked at than are wanted, so that there is something to choose from. */
export const SIFT_FACTOR = 2

/** What is asked about the places a search found: numbered from 1, so the answer need not repeat their ids. */
export function siftRequest(query: string, units: Unit[]): string {
  return JSON.stringify({
    query,
    candidates: units.map((unit, index) => ({ id: String(index + 1), question: unit.question, answer: unit.answer.length > SIFT_ANSWER ? `${unit.answer.slice(0, SIFT_ANSWER)}…` : unit.answer })),
  })
}

/** Reads the model's answer: the places it found to fit, in its order. Null when the answer holds no such list. */
export function readSift(answer: string, units: Unit[]): Unit[] | null {
  const from = answer.indexOf('{')
  const to = answer.lastIndexOf('}')
  if (from < 0 || to < from) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(answer.slice(from, to + 1))
  } catch {
    return null
  }
  const ids = (parsed as { relevant?: unknown } | null)?.relevant
  if (!Array.isArray(ids)) return null
  const kept: Unit[] = []
  for (const id of ids) {
    const unit = units[Number(id) - 1]
    if (Number.isInteger(Number(id)) && unit && !kept.includes(unit)) kept.push(unit)
  }
  return kept
}

/** Of the places a search found, those a model says are about the query. Throws when the model cannot be asked or says nothing usable. */
export async function sift(ask: AskOnce, query: string, units: Unit[], signal: AbortSignal): Promise<Unit[]> {
  if (units.length === 0) return []
  const kept = readSift(await ask(SIFT_PROMPT, siftRequest(query, units), signal), units)
  if (!kept) throw new Error('The answer of the model that sifts could not be read')
  return kept
}

/** How much of a page's text is handed over when the model does not say, and at most. */
export const DEFAULT_READ = 6000
export const MAX_READ = 12000

const listed = (pages: number[]): string => (pages.length ? `Pages with questions: ${pages.join(', ')}.` : 'No page of these slides has questions yet.')

/** What a search answers the model with. */
export function formatFound(units: Unit[], pages: number[], page?: number): string {
  if (units.length === 0) return `${page === undefined ? 'Nothing relevant was found among the questions and answers.' : `Nothing relevant was found among the questions and answers of page ${page}.`} ${listed(pages)}`
  const places = units.map((unit, i) => {
    const where = unit.source ? `Source ${unit.source}, page ${unit.page}` : `Page ${unit.page}`
    const lines = [`${i + 1}. ${where}, position ${unit.offset}, length ${unit.length}`]
    if (unit.question) lines.push(`   Q: ${short(unit.question, 100)}`)
    if (unit.answer) lines.push(`   A: ${short(unit.answer, 200)}`)
    return lines.join('\n')
  })
  return `Found ${units.length} ${units.length === 1 ? 'place' : 'places'}, the most relevant first. Only the beginnings are shown; to read one in full, use page, offset and length.\n\n${places.join('\n\n')}`
}

/** What reading a page answers the model with: the stretch asked for, and how long the whole is. */
export function formatRead(lines: StoreLine[], page: number, offset?: number, length?: number): string {
  const { text } = pageText(entriesOf(lines, page))
  if (!text) return `There are no questions under page ${page}. ${listed(askedPages(lines))}`
  const start = Math.min(Math.max(0, Math.trunc(offset ?? 0) || 0), text.length)
  const wanted = Math.trunc(length ?? DEFAULT_READ) || DEFAULT_READ
  const end = Math.min(text.length, start + Math.min(MAX_READ, Math.max(1, wanted)))
  if (start === 0 && end === text.length) return `The questions and answers of page ${page}, in full (${text.length} characters):\n\n${text}`
  const rest = end < text.length ? `\n\n(There is more: go on with offset=${end}.)` : ''
  return `The questions and answers of page ${page} are ${text.length} characters long. This is the stretch from position ${start} to ${end}:\n\n${text.slice(start, end)}${rest}`
}
