import { existsSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { FINISH_REASONS, apiTypeOf, type FinishReason, type StoreLine } from '../shared/types'
import type { LessonInfo } from '../shared/lesson'
import { withDatabase } from './store'

/**
 * The spoken lessons of a PDF, in two tables of its database: one row for each lesson, and the messages of
 * each in their order. They stand apart from the explanations of the pages: no segment holds them, and nothing
 * of a lesson is a line of the context.
 *
 * A message is kept as the provider gave it, like a line of the context. Of a reply the reader may have heard
 * only the start, having spoken up while it was read out: `heard` says how many of its spoken characters. What
 * is shown of a lesson afterwards, and what the board holds, is worked out from the messages and this number.
 */

/** A lesson as the database has it: what the list shows of it, and what it goes on from. */
export interface StoredLesson extends LessonInfo {
  /**
   * What was said so far, written down by the model for itself to go on from. The messages it covers are no
   * longer sent: a request opens with this in their place.
   */
  digest?: string
  /** How many of the lesson's messages the digest stands for, from the first. */
  digestUpto?: number
}

/** A message of a lesson. */
export type LessonLine = StoreLine & {
  /** On a reply that was not heard to its end: the number of spoken characters that were. */
  heard?: number
}

const text = (value: unknown): string | undefined => (value === null || value === undefined ? undefined : String(value))
const number = (value: unknown): number | undefined => (value === null || value === undefined ? undefined : Number(value))

function lessonOf(r: Record<string, unknown>): StoredLesson {
  const first = number(r['first_page'])
  const last = number(r['last_page'])
  const lesson: StoredLesson = { id: String(r['id']), created: String(r['created']), seconds: Number(r['seconds']), pages: first !== undefined && last !== undefined ? [first, last] : null }
  const zone = text(r['zone'])
  if (zone) lesson.zone = zone
  const ended = text(r['ended'])
  if (ended) lesson.ended = ended
  const summary = text(r['summary'])
  if (summary) lesson.summary = summary
  const digest = text(r['digest'])
  const upto = number(r['digest_upto'])
  if (digest && upto !== undefined) {
    lesson.digest = digest
    lesson.digestUpto = upto
  }
  return lesson
}

function lineOf(r: Record<string, unknown>): LessonLine {
  // A lesson is one chain, and none of its messages belongs to a page: the two say so for the code that reads lines.
  const meta: StoreLine['meta'] = { lane: 'branch', page: null }
  const api = apiTypeOf(text(r['api_type']))
  if (api) meta.api_type = api
  const profile = text(r['profile'])
  const model = text(r['model'])
  const effort = text(r['effort'])
  if (profile !== undefined && model !== undefined) meta.by = { profile, model, ...(effort ? { effort: effort as NonNullable<StoreLine['meta']['by']>['effort'] } : {}) }
  const sent = text(r['sent'])
  if (sent) meta.sent = sent
  const zone = text(r['zone'])
  if (zone) meta.zone = zone
  if (Number(r['step']) === 1) meta.step = true
  const finish = text(r['finish_reason'])
  if (finish && FINISH_REASONS.includes(finish as FinishReason)) meta.finish = finish as FinishReason
  const line: LessonLine = { id: String(r['id']), parent: null, at: String(r['at']), meta, raw: JSON.parse(String(r['raw'])) as unknown }
  const heard = number(r['heard'])
  if (heard !== undefined) line.heard = heard
  return line
}

/** Each message follows the one before it. */
function chained(lines: LessonLine[]): LessonLine[] {
  lines.forEach((line, i) => (line.parent = i ? lines[i - 1]!.id : null))
  return lines
}

const LESSON_COLUMNS = 'id, created, zone, ended, seconds, first_page, last_page, summary, digest, digest_upto'

/** The lessons of a PDF, the latest first. */
export function listLessons(path: string): StoredLesson[] {
  if (!existsSync(path)) return []
  return withDatabase(path, (db) => (db.prepare(`SELECT ${LESSON_COLUMNS} FROM lessons ORDER BY created DESC, rowid DESC`).all() as Array<Record<string, unknown>>).map(lessonOf), { read: true })
}

/** One lesson and its messages in their order. Null when there is none of that id. */
export function loadLesson(path: string, id: string): { lesson: StoredLesson; lines: LessonLine[] } | null {
  if (!existsSync(path)) return null
  return withDatabase(path, (db) => {
    const row = db.prepare(`SELECT ${LESSON_COLUMNS} FROM lessons WHERE id = ?`).get(id) as Record<string, unknown> | undefined
    if (!row) return null
    const rows = db.prepare('SELECT id, at, api_type, profile, model, effort, sent, zone, step, finish_reason, raw, heard FROM lesson_lines WHERE lesson = ? ORDER BY pos').all(id) as Array<Record<string, unknown>>
    return { lesson: lessonOf(row), lines: chained(rows.map(lineOf)) }
  }, { read: true })
}

function inOneStep<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const done = work()
    db.exec('COMMIT')
    return done
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** Keeps what a lesson says of itself: a new lesson is added, one that is there is brought to this. */
export function saveLesson(path: string, lesson: StoredLesson): void {
  withDatabase(path, (db) => {
    db.prepare(
      `INSERT INTO lessons (${LESSON_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET zone = excluded.zone, ended = excluded.ended, seconds = excluded.seconds, first_page = excluded.first_page,
         last_page = excluded.last_page, summary = excluded.summary, digest = excluded.digest, digest_upto = excluded.digest_upto`,
    ).run(
      lesson.id, lesson.created, lesson.zone ?? null, lesson.ended ?? null, Math.round(lesson.seconds), lesson.pages?.[0] ?? null, lesson.pages?.[1] ?? null,
      lesson.summary ?? null, lesson.digest ?? null, lesson.digest === undefined ? null : (lesson.digestUpto ?? null),
    )
  })
}

/** Adds messages to the end of a lesson. Throws when there is no such lesson. */
export function addLessonLines(path: string, lesson: string, lines: readonly LessonLine[]): void {
  if (!lines.length) return
  withDatabase(path, (db) =>
    inOneStep(db, () => {
      if (!db.prepare('SELECT 1 FROM lessons WHERE id = ?').get(lesson)) throw new Error('There is no such lesson.')
      const last = db.prepare('SELECT MAX(pos) AS pos FROM lesson_lines WHERE lesson = ?').get(lesson) as { pos: number | null }
      let pos = last.pos === null ? 0 : Number(last.pos) + 1
      const add = db.prepare('INSERT INTO lesson_lines (id, lesson, pos, at, api_type, profile, model, effort, sent, zone, step, finish_reason, raw, heard) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      for (const line of lines) {
        const meta = line.meta
        add.run(
          line.id, lesson, pos++, line.at, meta.api_type ?? null, meta.by?.profile ?? null, meta.by?.model ?? null, meta.by?.effort ?? null, meta.sent ?? null, meta.zone ?? null,
          meta.step ? 1 : 0, meta.finish ?? null, JSON.stringify(line.raw ?? null), line.heard ?? null,
        )
      }
    }),
  )
}

/** Notes how much of a reply the reader heard. */
export function setHeard(path: string, line: string, heard: number): void {
  withDatabase(path, (db) => void db.prepare('UPDATE lesson_lines SET heard = ? WHERE id = ?').run(Math.max(0, Math.round(heard)), line))
}

/** Removes a lesson and everything said in it. */
export function deleteLesson(path: string, id: string): void {
  if (!existsSync(path)) return
  withDatabase(path, (db) =>
    inOneStep(db, () => {
      db.prepare('DELETE FROM lesson_lines WHERE lesson = ?').run(id)
      db.prepare('DELETE FROM lessons WHERE id = ?').run(id)
    }),
  )
}
