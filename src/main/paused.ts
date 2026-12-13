import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

/**
 * Remembers which PDFs have their automatic generation paused, so reopening
 * one does not start spending again. Written to disk at once on every change.
 */
export class PausedStore {
  private readonly paths: Set<string>

  constructor(private readonly file: string) {
    this.paths = new Set(this.read())
  }

  private read(): string[] {
    if (!existsSync(this.file)) return []
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.file, 'utf8'))
      return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : []
    } catch {
      return []
    }
  }

  has(pdfPath: string): boolean {
    return this.paths.has(pdfPath)
  }

  set(pdfPath: string, paused: boolean): void {
    if (paused === this.paths.has(pdfPath)) return
    if (paused) this.paths.add(pdfPath)
    else this.paths.delete(pdfPath)
    const temp = `${this.file}.tmp`
    writeFileSync(temp, JSON.stringify([...this.paths], null, 2), 'utf8')
    renameSync(temp, this.file)
  }
}
