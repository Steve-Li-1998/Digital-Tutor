import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { appendTo, mergeSave, notesPathFor, readNotes, replaceIn, writeNotes } from './notes'

describe('notes file', () => {
  it('lives next to the PDF and is empty until written', () => {
    const path = notesPathFor(join(mkdtempSync(join(tmpdir(), 'tutor-notes-')), 'Lecture 3.PDF'))
    expect(path.endsWith('Lecture 3.notes.md')).toBe(true)
    expect(readNotes(path)).toBe('')
    expect(existsSync(path)).toBe(false)
    writeNotes(path, '# 笔记\n')
    expect(readNotes(path)).toBe('# 笔记\n')
  })
  it('refuses notes that are too long', () => {
    const path = notesPathFor(join(mkdtempSync(join(tmpdir(), 'tutor-notes-')), 'a.pdf'))
    expect(() => writeNotes(path, 'x'.repeat(200_001))).toThrow('太长')
  })
})

describe('appendTo', () => {
  it('adds a block of its own at the end', () => {
    expect(appendTo('', ' 第一条 ')).toBe('第一条\n')
    expect(appendTo('# 标题\n\n旧内容\n\n\n', '新内容')).toBe('# 标题\n\n旧内容\n\n新内容\n')
    expect(() => appendTo('x', '  ')).toThrow('空')
  })
})

describe('replaceIn', () => {
  it('changes the one place that matches', () => {
    expect(replaceIn('学习率是 0.1。\n别的。', '0.1', '0.01')).toBe('学习率是 0.01。\n别的。')
    expect(replaceIn('删掉这句。留下这句。', '删掉这句。', '')).toBe('留下这句。')
  })
  it('refuses when the text is missing or matches more than once', () => {
    expect(() => replaceIn('abc', 'x', 'y')).toThrow('找不到')
    expect(() => replaceIn('a a', 'a', 'b')).toThrow('不止一次')
    expect(() => replaceIn('abc', '', 'y')).toThrow('没有给出')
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
