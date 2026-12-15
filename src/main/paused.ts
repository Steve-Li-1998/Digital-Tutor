/**
 * Whether a PDF opens with generation stopped. One that has explanations already always does: going on with
 * it is for the reader to ask for. A new one starts by itself only when generation is set to start
 * automatically. Nothing is remembered from the time before: a pause lasts while the PDF is open.
 */
export function opensPaused(explainedPages: number, autoStart: boolean): boolean {
  return explainedPages > 0 || !autoStart
}
