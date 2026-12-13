import type { CacheActivity, PageView, QaView } from '../../shared/types'

const TTL_MS = { '5m': 5 * 60_000, '1h': 60 * 60_000 } as const

/** The most recent reply that read from or wrote to the prompt cache. */
export function lastCacheActivity(trunk: PageView[], branches: Record<number, QaView[]>): CacheActivity | null {
  let last: CacheActivity | null = null
  const consider = (c: CacheActivity | undefined): void => {
    if (c && (!last || c.at > last.at)) last = c
  }
  trunk.forEach((p) => consider(p.cache))
  Object.values(branches).forEach((list) => list.forEach((m) => consider(m.cache)))
  return last
}

export type CacheStatus =
  | { state: 'none' }
  | { state: 'expired'; activity: CacheActivity }
  | { state: 'warm'; activity: CacheActivity; remainingMs: number; fraction: number }

/** Whether the cached prefix is still alive at `now`, given the retention time in the settings. */
export function cacheStatus(activity: CacheActivity | null, ttl: '5m' | '1h', now: number): CacheStatus {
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
  return minutes > 0 ? `${minutes} 分 ${seconds % 60} 秒` : `${seconds} 秒`
}
