import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { STORE_VERSION, Store, databaseVersion, storePathFor } from './store'
import { addLessonLines, deleteLesson, listLessons, loadLesson, saveLesson, setHeard, type LessonLine } from './lessonStore'

const tmpDb = (): string => storePathFor(join(mkdtempSync(join(tmpdir(), 'tutor-')), 'lecture.pdf'))

const said = (id: string, raw: unknown, meta: Partial<LessonLine['meta']> = {}): LessonLine => ({ id, parent: null, at: `2026-12-28T10:00:0${id.length}.000Z`, meta: { lane: 'branch', page: null, ...meta }, raw })

describe('the lessons of a PDF', () => {
  it('are none where there is no database, and making one makes the database', () => {
    const path = tmpDb()
    expect(listLessons(path)).toEqual([])
    expect(loadLesson(path, 'a')).toBeNull()
    saveLesson(path, { id: 'a', created: '2026-12-28T10:00:00.000Z', seconds: 0, pages: null })
    expect(databaseVersion(path)).toBe(STORE_VERSION)
    expect(listLessons(path)).toEqual([{ id: 'a', created: '2026-12-28T10:00:00.000Z', seconds: 0, pages: null }])
    // A database with lessons alone holds no context.
    expect(new Store(path).load().info).toBeNull()
  })

  it('come back the latest first, each as it was last kept', () => {
    const path = tmpDb()
    saveLesson(path, { id: 'a', created: '2026-12-27T10:00:00.000Z', seconds: 0, pages: null })
    saveLesson(path, { id: 'b', created: '2026-12-28T10:00:00.000Z', zone: 'Europe/Berlin', seconds: 0, pages: null })
    saveLesson(path, { id: 'a', created: '2026-12-27T10:00:00.000Z', ended: '2026-12-27T10:30:00.000Z', seconds: 1800.4, pages: [3, 9], summary: 'Linear classifiers.', digest: 'SO FAR', digestUpto: 4 })
    expect(listLessons(path)).toEqual([
      { id: 'b', created: '2026-12-28T10:00:00.000Z', zone: 'Europe/Berlin', seconds: 0, pages: null },
      { id: 'a', created: '2026-12-27T10:00:00.000Z', ended: '2026-12-27T10:30:00.000Z', seconds: 1800, pages: [3, 9], summary: 'Linear classifiers.', digest: 'SO FAR', digestUpto: 4 },
    ])
  })

  it('keep their messages in the order they were said, each following the one before', () => {
    const path = tmpDb()
    saveLesson(path, { id: 'a', created: '2026-12-28T10:00:00.000Z', seconds: 0, pages: null })
    saveLesson(path, { id: 'b', created: '2026-12-28T11:00:00.000Z', seconds: 0, pages: null })
    addLessonLines(path, 'a', [said('1', { role: 'user', content: 'begin' }, { sent: '2026-12-28T10:00:01.000Z', zone: 'Europe/Berlin' })])
    addLessonLines(path, 'b', [said('x', { role: 'user', content: 'other' })])
    addLessonLines(path, 'a', [
      said('22', { role: 'assistant', content: [{ type: 'text', text: 'hello' }] }, { api_type: 'anthropic-messages', by: { profile: 'p', model: 'm', effort: 'high' }, finish: 'stop' }),
      said('333', { role: 'user', content: 'why' }, { step: true }),
    ])
    const { lines } = loadLesson(path, 'a')!
    expect(lines.map((l) => [l.id, l.parent])).toEqual([['1', null], ['22', '1'], ['333', '22']])
    expect(lines[0]).toEqual({ ...said('1', { role: 'user', content: 'begin' }, { sent: '2026-12-28T10:00:01.000Z', zone: 'Europe/Berlin' }) })
    expect(lines[1]!.meta).toEqual({ lane: 'branch', page: null, api_type: 'anthropic-messages', by: { profile: 'p', model: 'm', effort: 'high' }, finish: 'stop' })
    expect(lines[2]!.meta.step).toBe(true)
    expect(loadLesson(path, 'b')!.lines.map((l) => l.id)).toEqual(['x'])
  })

  it('note how much of a reply was heard', () => {
    const path = tmpDb()
    saveLesson(path, { id: 'a', created: '2026-12-28T10:00:00.000Z', seconds: 0, pages: null })
    addLessonLines(path, 'a', [said('1', { role: 'assistant', content: 'a long reply' })])
    expect(loadLesson(path, 'a')!.lines[0]!.heard).toBeUndefined()
    setHeard(path, '1', 6)
    expect(loadLesson(path, 'a')!.lines[0]!.heard).toBe(6)
  })

  it('take no message for a lesson that is not there', () => {
    const path = tmpDb()
    saveLesson(path, { id: 'a', created: '2026-12-28T10:00:00.000Z', seconds: 0, pages: null })
    expect(() => addLessonLines(path, 'nope', [said('1', {})])).toThrow()
    expect(loadLesson(path, 'a')!.lines).toEqual([])
  })

  it('go with everything said in them, and leave the others', () => {
    const path = tmpDb()
    for (const id of ['a', 'b']) {
      saveLesson(path, { id, created: `2026-12-28T1${id === 'a' ? 0 : 1}:00:00.000Z`, seconds: 0, pages: null })
      addLessonLines(path, id, [said(`${id}1`, { role: 'user', content: id })])
    }
    deleteLesson(path, 'a')
    expect(listLessons(path).map((l) => l.id)).toEqual(['b'])
    expect(loadLesson(path, 'a')).toBeNull()
    const db = new DatabaseSync(path)
    expect((db.prepare('SELECT COUNT(*) AS n FROM lesson_lines').get() as { n: number }).n).toBe(1)
    db.close()
  })

  it('get their tables in a database made before there were lessons, with nothing else changed', () => {
    const path = tmpDb()
    new Store(path).save({ pdf: { sha256: 'abc', pages: 3 }, createdAt: '2026-12-01T00:00:00.000Z', dropStaleOutside: false, skipped: [] }, [{ id: 'l', parent: null, at: '2026-12-01T00:00:00.000Z', meta: { lane: 'trunk', page: 1 }, raw: { role: 'user', content: 'page' } }], new Map())
    const db = new DatabaseSync(path)
    db.exec('DROP TABLE lesson_lines; DROP TABLE lessons;')
    db.close()
    expect(listLessons(path)).toEqual([])
    saveLesson(path, { id: 'a', created: '2026-12-28T10:00:00.000Z', seconds: 0, pages: null })
    expect(listLessons(path)).toHaveLength(1)
    expect(databaseVersion(path)).toBe(STORE_VERSION)
    expect(new Store(path).load().lines.map((l) => l.id)).toEqual(['l'])
  })

  it('are left alone when the context is written', () => {
    const path = tmpDb()
    saveLesson(path, { id: 'a', created: '2026-12-28T10:00:00.000Z', seconds: 0, pages: null })
    addLessonLines(path, 'a', [said('1', { role: 'user', content: 'hi' })])
    new Store(path).save({ pdf: { sha256: 'abc', pages: 3 }, createdAt: '2026-12-01T00:00:00.000Z', dropStaleOutside: false, skipped: [] }, [], new Map())
    expect(loadLesson(path, 'a')!.lines).toHaveLength(1)
  })
})
