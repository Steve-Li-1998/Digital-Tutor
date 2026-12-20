import { useEffect, useState } from 'react'
import type { CacheActivity, CacheSettings } from '../../../shared/types'
import { cacheStatus, formatIdle, formatRemaining } from '../cacheStatus'
import { formatTokens } from '../usageStats'
import { t } from '../i18n'

const R = 8
// The pie is a circle of half the radius drawn with a stroke as wide as the
// radius: a dash of that stroke is a filled wedge.
const PIE_R = (R - 2.2) / 2
const PIE_C = 2 * Math.PI * PIE_R

/**
 * A line above the question box once the cached context may have gone, saying how long nothing was asked
 * here and how much the next request has to write again: what the last one read from the cache and wrote to
 * it, where the API tells of that. What has been said since comes on top of it.
 */
export function CacheNote({ settings, last }: { settings: CacheSettings; last: CacheActivity | null }) {
  const [now, setNow] = useState(() => Date.now())
  // It counts in minutes: looked at twice a minute.
  useEffect(() => {
    setNow(Date.now())
    if (!last) return
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [last, settings.ttl])
  if (!settings.enabled || cacheStatus(last, settings.ttl, now).state !== 'expired' || !last) return null
  const time = formatIdle(now - new Date(last.at).getTime())
  const held = last.read + last.write
  return (
    <p className="cache-note">
      {held > 0
        ? t('提示词缓存可能已过期（已空闲 {time}），下次需要重新写入约 {tokens} tokens。', { time, tokens: formatTokens(held) })
        : t('提示词缓存可能已过期（已空闲 {time}）。', { time })}
    </p>
  )
}

/**
 * A small timer next to the send button, shown while prompt caching is on.
 * While the cached context is alive it is a pie: the filled wedge is the time
 * left, and its edge sweeps clockwise like a clock hand until nothing is left.
 * The tooltip says how long is left and what the last request read and wrote.
 */
export function CacheIndicator({ settings, last }: { settings: CacheSettings; last: CacheActivity | null }) {
  const [now, setNow] = useState(() => Date.now())
  const status = cacheStatus(last, settings.ttl, now)

  // Tick once a second only while there is something to count down.
  useEffect(() => {
    setNow(Date.now())
    if (!last) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [last, settings.ttl])

  if (!settings.enabled) return null

  const tokens = (a: CacheActivity): string =>
    t('这里上次的请求从缓存读取 {read} tokens，写入 {write}，共 {total}。', { read: formatTokens(a.read), write: formatTokens(a.write), total: formatTokens(a.read + a.write) })
  const tip =
    status.state === 'none'
      ? t('提示词缓存已开启，当前模型在这一页的位置还没有缓存。')
      : status.state === 'warm'
        ? t('缓存有效，约 {time}后过期。{tokens}', { time: formatRemaining(status.remainingMs), tokens: tokens(status.activity) })
        : t('缓存已过期，下次请求会把前面的内容按原价重新计费一次。{tokens}', { tokens: tokens(status.activity) })

  return (
    <span className={`cache-indicator ${status.state}`} tabIndex={0} role="img" aria-label={tip} data-tip={tip}>
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <circle className="cache-track" cx="10" cy="10" r={R} strokeWidth="1.6" />
        {status.state === 'warm' ? (
          <circle
            className="cache-pie"
            cx="10"
            cy="10"
            r={PIE_R}
            strokeWidth={PIE_R * 2}
            // The wedge starts where the elapsed time ends and runs to 12 o'clock.
            strokeDasharray={`${PIE_C * status.fraction} ${PIE_C}`}
            strokeDashoffset={-PIE_C * (1 - status.fraction)}
            transform="rotate(-90 10 10)"
          />
        ) : (
          <path className="cache-hand" d="M10 5.6V10" strokeWidth="1.6" strokeLinecap="round" />
        )}
      </svg>
    </span>
  )
}
