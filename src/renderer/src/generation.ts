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
