import type { ApiType, CacheSettings, CacheTtl } from './types'

/**
 * The cache lifetimes each API offers, the short one first. Null: the API caches by itself and offers no
 * choice (Chat Completions, where a prompt is kept for about half an hour, and Gemini, which promises five
 * minutes).
 */
export const CACHE_TTLS: Record<ApiType, readonly [CacheTtl, CacheTtl] | null> = {
  'anthropic-messages': ['5m', '1h'],
  'openai-responses': ['30m', '12h'],
  'openai-chat-completions': null,
  'gemini-interactions': null,
  // Kept by the session a request names. Its settings are refused here.
  'openai-chatgpt': null,
}

export const TTL_MS: Record<CacheTtl, number> = { '5m': 5 * 60_000, '30m': 30 * 60_000, '1h': 60 * 60_000, '12h': 12 * 60 * 60_000 }

/**
 * Cache settings that make sense for an API. A lifetime the API does not have becomes the one that stands
 * in the same place there: the longer of another API's two becomes the longer of this one's. Used when a
 * profile changes its API, and for whatever is read from disk.
 */
export function fitCache(apiType: ApiType, cache?: { enabled?: unknown; ttl?: unknown } | null): CacheSettings {
  const choices = CACHE_TTLS[apiType]
  if (!choices) return { enabled: true, ttl: apiType === 'gemini-interactions' ? '5m' : '30m' }
  const long = cache?.ttl === '1h' || cache?.ttl === '12h'
  return { enabled: typeof cache?.enabled === 'boolean' ? cache.enabled : true, ttl: choices[long ? 1 : 0] }
}
