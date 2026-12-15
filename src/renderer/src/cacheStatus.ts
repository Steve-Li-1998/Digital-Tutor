import { TTL_MS } from '../../shared/cache'
import type { CacheActivity, CacheTtl, PageView, QaView, ReplyView } from '../../shared/types'
import { t } from './i18n'

/** The API profile and model a request would go to now. A cache is kept per model, so only their replies count. */
export interface CacheUser {
  profile: string
  model: string
}

/**
 * The last time the cache was used on the way to `page`, by the model in use: what a question asked on this
 * page would find cached. Only the messages of this page's own line count, the explanation and the questions
 * answered under it, each by the time its request was sent. Later pages are left out, though their requests may
 * have kept this page's entry alive: the clock would rather say too little than promise a cache that is gone.
 * On a page without an explanation, the next request is the one that writes it: the last explanation before
 * it counts.
 */
export function cacheActivityAt(
  page: number,
  trunk: PageView[],
  branches: Record<number, QaView[]>,
  using: CacheUser | null,
): CacheActivity | null {
  const explained = trunk.find((p) => p.page === page)
  const here: ReplyView[] = explained ? [explained, ...(branches[page] ?? [])] : trunk.filter((p) => p.page < page).slice(-1)
  let last: CacheActivity | null = null
  for (const reply of here) {
    const c = reply.cache
    if (!c || !byThis(reply, using)) continue
    if (!last || c.at > last.at) last = c
  }
  return last
}

/** A reply from before the profile was recorded is told by its model alone. */
function byThis(reply: ReplyView, using: CacheUser | null): boolean {
  if (!using) return true
  return reply.model === using.model && (reply.profile === undefined || reply.profile === using.profile)
}

export type CacheStatus =
  | { state: 'none' }
  | { state: 'expired'; activity: CacheActivity }
  | { state: 'warm'; activity: CacheActivity; remainingMs: number; fraction: number }

/** Whether the cached prefix is still alive at `now`, given the retention time in the settings. */
export function cacheStatus(activity: CacheActivity | null, ttl: CacheTtl, now: number): CacheStatus {
  if (!activity) return { state: 'none' }
  const total = TTL_MS[ttl]
  const remainingMs = new Date(activity.at).getTime() + total - now
  if (!(remainingMs > 0)) return { state: 'expired', activity }
  return { state: 'warm', activity, remainingMs, fraction: Math.min(1, remainingMs / total) }
}

/** 252000 -> "4 分 12 秒", 45000 -> "45 秒" */
export function formatRemaining(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  return minutes > 0 ? t('{minutes} 分 {seconds} 秒', { minutes, seconds: seconds % 60 }) : t('{seconds} 秒', { seconds })
}
