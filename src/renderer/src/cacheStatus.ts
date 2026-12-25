import { TTL_MS } from '../../shared/cache'
import type { CacheActivity, CacheTtl, PageView, QaView, ReplyView, SegmentState } from '../../shared/types'
import { t } from './i18n'

/** The API profile and model a request would go to now. A cache is kept per model, so only their replies count. */
export interface CacheUser {
  profile: string
  model: string
}

/**
 * What was last sent from a page. `lost`: in a segment that is gone, so nothing of it is cached whatever the time.
 * `ahead`: sent from the page before, for a page that has no explanation yet and would be written into the same
 * segment. Once it has run out the page begins a segment of its own, and nothing was ever cached for that.
 */
export type CacheSeen = CacheActivity & { lost?: true; ahead?: true }

/**
 * The last time the cache was used on the way to `page`, by the model in use: what a question asked on this
 * page would find cached. Only the messages of this page's own line count, the explanation and the questions
 * answered under it, each by the time its request was sent. Later pages are left out, though their requests may
 * have kept this page's entry alive: the clock would rather say too little than promise a cache that is gone.
 * On a page without an explanation, the request that writes it is the one meant: the last explanation before
 * it counts, as long as the page will be written into the same segment. A page that falls into a later segment
 * finds nothing cached: a segment is a conversation of its own. So is a page explained after later ones, and
 * what is sent for a page whose segment is gone: its explanation was written in a conversation that is not
 * sent any more, and only what was asked under it since can have left something in the cache. Where nothing
 * was, the explanation is given all the same, as `lost`: the reader is told that its cache is gone, and since when
 * nothing was sent from here.
 */
export function cacheActivityAt(
  page: number,
  trunk: PageView[],
  branches: Record<number, QaView[]>,
  using: CacheUser | null,
  segment: SegmentState | null = null,
  skipped: ReadonlySet<number> = new Set(),
): CacheSeen | null {
  const explained = trunk.find((p) => p.page === page)
  const before = trunk.filter((p) => p.page < page)
  const cutUp = segment !== null && segment.enabled
  if (!explained && cutUp && (before.length !== trunk.length || !inSegment(page, before.at(-1)?.page ?? 0, segment, skipped))) return null
  const gone = cutUp && !segment.kept.includes(page)
  const here: ReplyView[] = explained ? [...(gone ? [] : [explained]), ...(branches[page] ?? [])] : before.slice(-1)
  let last: CacheActivity | null = null
  for (const reply of here) {
    const c = reply.cache
    if (!c || !byThis(reply, using)) continue
    if (!last || c.at > last.at) last = c
  }
  if (!last && gone && explained?.cache && byThis(explained, using)) return { ...explained.cache, lost: true }
  if (last && !explained && cutUp) return { ...last, ahead: true }
  return last
}

/**
 * Whether `page`, which lies beyond the last explanation (that of page `last`), will be written into the segment
 * the next page goes into, if every page up to it that is not skipped is explained first. By the rule the
 * segments are cut by: one that holds `every` pages takes no more, and where there is none the next page begins one.
 */
function inSegment(page: number, last: number, segment: SegmentState, skipped: ReadonlySet<number>): boolean {
  if (!segment.pages) return false
  let between = 0
  for (let p = last + 1; p < page; p++) if (!skipped.has(p)) between++
  return segment.pages + between < segment.every
}

/** A reply from before the profile was recorded is told by its model alone. */
function byThis(reply: ReplyView, using: CacheUser | null): boolean {
  if (!using) return true
  return reply.model === using.model && (reply.profile === undefined || reply.profile === using.profile)
}

export type CacheStatus =
  | { state: 'none' }
  | { state: 'expired'; activity: CacheSeen }
  | { state: 'warm'; activity: CacheSeen; remainingMs: number; fraction: number }

/** Whether the cached prefix is still alive at `now`, given the retention time in the settings. */
export function cacheStatus(activity: CacheSeen | null, ttl: CacheTtl, now: number): CacheStatus {
  if (!activity) return { state: 'none' }
  if (activity.lost) return { state: 'expired', activity }
  const total = TTL_MS[ttl]
  const remainingMs = new Date(activity.at).getTime() + total - now
  // A segment whose cache ran out takes no more pages: the page ahead begins one, as the main process would say
  // if it were asked again now.
  if (!(remainingMs > 0)) return activity.ahead ? { state: 'none' } : { state: 'expired', activity }
  return { state: 'warm', activity, remainingMs, fraction: Math.min(1, remainingMs / total) }
}

/** 252000 -> "4 分 12 秒", 45000 -> "45 秒" */
export function formatRemaining(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  return minutes > 0 ? t('{minutes} 分 {seconds} 秒', { minutes, seconds: seconds % 60 }) : t('{seconds} 秒', { seconds })
}

/** How long nothing was asked, by its two largest parts: 241_200_000 -> "2 天 19 小时", 4_500_000 -> "1 小时 15 分", 420_000 -> "7 分" */
export function formatIdle(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  if (days > 0) return t('{days} 天 {hours} 小时', { days, hours: hours % 24 })
  if (hours > 0) return t('{hours} 小时 {minutes} 分', { hours, minutes: minutes % 60 })
  return t('{minutes} 分', { minutes })
}
