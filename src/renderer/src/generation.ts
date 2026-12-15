import type { GenerationSettings } from '../../shared/types'

/**
 * The last page that should have an explanation right now: every page in
 * `all` mode; in `ahead` mode the page being read plus a few after it.
 * Pages are always explained in order from the first, so jumping forward
 * also fills in everything before the page jumped to.
 */
export function generationTarget(settings: GenerationSettings, currentPage: number, numPages: number): number {
  if (settings.mode === 'all') return numPages
  return Math.max(0, Math.min(numPages, currentPage + settings.ahead))
}

/** The page generation goes on with after `page`: the next one that is not to be left out. */
export function pageAfter(page: number, skipped: ReadonlySet<number>): number {
  let next = page + 1
  while (skipped.has(next)) next++
  return next
}
