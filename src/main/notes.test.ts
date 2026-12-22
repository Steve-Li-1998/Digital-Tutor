import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NotesTooLong, mergeSave, notesPathFor, readNotes, writeNotes } from './notes'

describe('notes file', () => {
  it('lives in the folder kept for the PDF and is empty until written', () => {
    const path = notesPathFor(join(mkdtempSync(join(tmpdir(), 'tutor-notes-')), 'Lecture 3.PDF'))
    expect(path.endsWith(join('.tutor', 'Lecture 3', 'notes.md'))).toBe(true)
    expect(readNotes(path)).toBe('')
    expect(existsSync(path)).toBe(false)
    writeNotes(path, '# 笔记\n')
    expect(readNotes(path)).toBe('# 笔记\n')
  })
  it('refuses notes that are too long', () => {
    const path = notesPathFor(join(mkdtempSync(join(tmpdir(), 'tutor-notes-')), 'a.pdf'))
    expect(() => writeNotes(path, 'x'.repeat(200_001))).toThrow(NotesTooLong)
  })
})

describe('mergeSave', () => {
  it('saves the editor text when nothing changed underneath', () => {
    expect(mergeSave('old', 'old', 'mine')).toBe('mine')
  })
  it('keeps what the model appended while the reader was typing', () => {
    expect(mergeSave('old\n\nfrom model\n', 'old', 'old edited')).toBe('old edited\n\nfrom model\n')
  })
  it('cannot combine any other change', () => {
    expect(mergeSave('rewritten', 'old', 'old edited')).toBeNull()
  })
})
