import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

/** What the reader last chose for a PDF: stop generating, or go on generating. */
export type GenerationChoice = 'paused' | 'started'

/**
 * Remembers, per PDF, whether the reader paused or started automatic
 * generation, so reopening a PDF does what they last chose. A PDF with no
 * entry follows the "start automatically" setting. Written to disk at once
 * on every change.
 */
export class PausedStore {
  private readonly choices: Map<string, GenerationChoice>

  constructor(private readonly file: string) {
    this.choices = this.read()
  }

  private read(): Map<string, GenerationChoice> {
    const choices = new Map<string, GenerationChoice>()
    if (!existsSync(this.file)) return choices
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.file, 'utf8'))
      // Earlier versions stored just the list of paused PDFs.
      const data = Array.isArray(parsed) ? { paused: parsed } : (parsed as { paused?: unknown; started?: unknown })
      const paths = (list: unknown): string[] => (Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : [])
      for (const path of paths(data?.started)) choices.set(path, 'started')
      for (const path of paths(data?.paused)) choices.set(path, 'paused')
    } catch {
      // A damaged file is treated as no choices made.
    }
    return choices
  }

  get(pdfPath: string): GenerationChoice | undefined {
    return this.choices.get(pdfPath)
  }

  set(pdfPath: string, choice: GenerationChoice): void {
    if (this.choices.get(pdfPath) === choice) return
    this.choices.set(pdfPath, choice)
    const of = (wanted: GenerationChoice): string[] => [...this.choices].filter(([, c]) => c === wanted).map(([path]) => path)
    const temp = `${this.file}.tmp`
    writeFileSync(temp, JSON.stringify({ paused: of('paused'), started: of('started') }, null, 2), 'utf8')
    renameSync(temp, this.file)
  }
}

/**
 * Whether a PDF opens with generation stopped: because the reader paused it,
 * or because nothing was chosen yet and generation is set to start by hand.
 */
export function opensPaused(choice: GenerationChoice | undefined, autoStart: boolean): boolean {
  return choice === 'paused' || (choice === undefined && !autoStart)
}
