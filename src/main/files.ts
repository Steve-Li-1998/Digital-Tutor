import { mkdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

// Everything the app keeps for a PDF sits in one folder of its own: `.tutor/<name of the PDF>`, in the folder
// the PDF is in. A folder full of lecture PDFs so gains one folder, whatever is kept for each of them.

/** The folder, beside the PDFs, that holds one folder for each of them. */
export const KEPT_FOLDER = '.tutor'

/** `C:/course/Lecture 3.pdf` -> `C:/course/.tutor/Lecture 3`. */
export function folderFor(pdfPath: string): string {
  const name = basename(pdfPath).replace(/\.pdf$/i, '')
  // Windows takes no folder whose name ends in a dot or a space.
  return join(dirname(pdfPath), KEPT_FOLDER, /[. ]$/.test(name) || name === '' ? `${name}_` : name)
}

/** One of the files kept for a PDF, by its name within the PDF's folder. */
export function fileFor(pdfPath: string, name: string): string {
  return join(folderFor(pdfPath), name)
}

/** Makes sure the folder a file is about to be written to exists. Answers with the file's path. */
export function ready(path: string): string {
  mkdirSync(dirname(path), { recursive: true })
  return path
}
