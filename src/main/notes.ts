import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { fileFor, ready } from './files'

// The reader's notes for one PDF: a Markdown file in the folder kept for it. The reader
// edits it in the app (or in any editor), and the model reads and changes it
// through its tools. The file is the only copy; nothing about it is cached.

/** The notes of a PDF: `notes.md` in the folder kept for it. */
export function notesPathFor(pdfPath: string): string {
  return fileFor(pdfPath, 'notes.md')
}

/** The most the notes may hold, in characters. Keeps one tool call from filling the disk or the context. */
export const MAX_NOTES_CHARS = 200_000
/** How much of the notes one read hands to the model. */
export const MAX_NOTES_READ = 40_000

/** The notes as they are on disk; empty when there is no file yet. */
export function readNotes(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}

/**
 * Thrown when the notes would grow beyond what they may hold. It says what happened and nothing more: who is
 * told, the reader or the model, puts it in their own words.
 */
export class NotesTooLong extends Error {
  constructor() {
    super('The notes would be longer than they may be.')
  }
}

/** Replaces the file. Written to a temporary file first, so a crash cannot leave half the notes. */
export function writeNotes(path: string, text: string): void {
  if (text.length > MAX_NOTES_CHARS) throw new NotesTooLong()
  const temp = `${ready(path)}.tmp`
  writeFileSync(temp, text, 'utf8')
  renameSync(temp, path)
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
