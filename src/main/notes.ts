import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

// The reader's notes for one PDF: a Markdown file next to it. The reader
// edits it in the app (or in any editor), and the model reads and changes it
// through its tools. The file is the only copy; nothing about it is cached.

/** `lecture.pdf` -> `lecture.notes.md`, next to the PDF. */
export function notesPathFor(pdfPath: string): string {
  return pdfPath.replace(/\.pdf$/i, '') + '.notes.md'
}

/** The most the notes may hold, in characters. Keeps one tool call from filling the disk or the context. */
export const MAX_NOTES_CHARS = 200_000
/** How much of the notes one read hands to the model. */
export const MAX_NOTES_READ = 40_000

/** The notes as they are on disk; empty when there is no file yet. */
export function readNotes(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

/** Replaces the file. Written to a temporary file first, so a crash cannot leave half the notes. */
export function writeNotes(path: string, text: string): void {
  if (text.length > MAX_NOTES_CHARS) throw new Error('笔记太长了，无法保存。')
  const temp = `${path}.tmp`
  writeFileSync(temp, text, 'utf8')
  renameSync(temp, path)
}

/** The notes with `addition` put at the end as a block of its own. */
export function appendTo(current: string, addition: string): string {
  const added = addition.trim()
  if (!added) throw new Error('要追加的内容是空的。')
  const before = current.trimEnd()
  return `${before}${before ? '\n\n' : ''}${added}\n`
}

/** The notes with the one place that reads `oldText` changed to `newText`. Throws when that place is not exactly one. */
export function replaceIn(current: string, oldText: string, newText: string): string {
  if (!oldText) throw new Error('没有给出要替换的原文。')
  const first = current.indexOf(oldText)
  if (first < 0) throw new Error('笔记里找不到这段原文。请先读取笔记，按其中的原样文字给出要替换的部分。')
  if (current.indexOf(oldText, first + 1) >= 0) throw new Error('这段原文在笔记里出现了不止一次。请多带一些上下文，使它只匹配一处。')
  return current.slice(0, first) + newText + current.slice(first + oldText.length)
}

/**
 * What to save when the reader's editor sends `mine`, having started from
 * `base`, while the file now holds `disk`. Usually `disk` is still `base`.
 * If the model added to the end in the meantime, both are kept. Any other
 * change underneath cannot be combined: null, and the reader's text is not saved.
 */
export function mergeSave(disk: string, base: string, mine: string): string | null {
  if (disk === base || disk === mine) return mine
  if (disk.startsWith(base)) return mine + disk.slice(base.length)
  return null
}
