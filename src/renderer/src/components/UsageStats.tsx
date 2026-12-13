import { useEffect, useMemo, useState } from 'react'
import type { UsageDay } from '../../../shared/types'
import { cacheHitRate, dateKey, formatTokens, inScope, level, sum, yearGrid, type Scope } from '../usageStats'

const CELL = 11
const GAP = 3
const MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']

/**
 * Token usage recorded on this computer. The model and period chosen at the
 * top apply to everything below; pointing at a day in the calendar shows that
 * day's numbers until the pointer leaves the calendar.
 */
export function UsageStats() {
  const [days, setDays] = useState<UsageDay[] | null>(null)
  const [scope, setScope] = useState<Scope>({ model: '', year: new Date().getFullYear(), month: 0 })
  const [hovered, setHovered] = useState<string | null>(null)

  useEffect(() => {
    void window.tutor.getUsage().then(setDays)
  }, [])

  const all = days ?? []
  const today = dateKey(new Date())
  const thisYear = new Date().getFullYear()
  const models = useMemo(() => [...new Set(all.map((d) => d.model))].sort(), [all])
  const years = useMemo(
    () => [...new Set([thisYear, ...all.map((d) => Number(d.date.slice(0, 4)))])].sort((a, b) => b - a),
    [all, thisYear],
  )

  const ofModel = useMemo(() => all.filter((d) => inScope(d, { model: scope.model, year: 0, month: 0 })), [all, scope.model])
  const allTime = useMemo(() => sum(ofModel), [ofModel])
  const todayTotals = useMemo(() => sum(ofModel.filter((d) => d.date === today)), [ofModel, today])
  const scopeTotals = useMemo(() => sum(ofModel.filter((d) => inScope(d, scope))), [ofModel, scope])

  // The calendar always shows one year: the chosen one, or the current year for "all time".
  const calendarYear = scope.year || thisYear
  const grid = useMemo(() => yearGrid(calendarYear), [calendarYear])
  const byDate = useMemo(() => {
    const map = new Map<string, UsageDay[]>()
    for (const d of ofModel) {
      if (!d.date.startsWith(`${calendarYear}-`)) continue
      map.set(d.date, [...(map.get(d.date) ?? []), d])
    }
    return new Map([...map].map(([date, list]) => [date, sum(list)]))
  }, [ofModel, calendarYear])
  const busiest = Math.max(0, ...[...byDate.values()].map((t) => t.total))

  const detail = hovered ? (byDate.get(hovered) ?? sum([])) : scopeTotals
  const hit = cacheHitRate(detail)
  const modelLabel = scope.model || '全部模型'
  const periodLabel = scope.year === 0 ? '全部时间' : scope.month ? `${scope.year} 年 ${scope.month} 月` : `${scope.year} 年`
  const detailLabel = hovered ?? periodLabel

  const reset = async (model: string | null): Promise<void> => {
    const question = model
      ? `确定清除 ${model} 的全部用量统计吗？这个操作无法撤销。`
      : '确定清除所有模型的全部用量统计吗？这个操作无法撤销。'
    if (!window.confirm(question)) return
    setDays(await window.tutor.resetUsage(model))
    if (model) setScope((s) => ({ ...s, model: '' }))
  }

  if (!days) return <p className="muted">正在读取…</p>

  return (
    <div className="usage">
      <div className="usage-head">
        <div>
          <h2>用量统计</h2>
          <p className="muted">这台电脑上通过本程序发出的请求所用的 token 数，按接口返回的数字统计。</p>
        </div>
        <div className="usage-filters">
          <select value={scope.model} onChange={(e) => setScope({ ...scope, model: e.target.value })} aria-label="模型">
            <option value="">全部模型</option>
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <select
            value={scope.year}
            onChange={(e) => setScope({ ...scope, year: Number(e.target.value), month: Number(e.target.value) ? scope.month : 0 })}
            aria-label="年份"
          >
            <option value={0}>全部时间</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
          </select>
          {scope.year !== 0 && (
            <select value={scope.month} onChange={(e) => setScope({ ...scope, month: Number(e.target.value) })} aria-label="月份">
              <option value={0}>全年</option>
              {MONTHS.map((name, i) => (
                <option key={name} value={i + 1}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="usage-tiles">
        <div>
          <span className="usage-label">总用量</span>
          <span className="usage-big">
            {formatTokens(allTime.total)} <small>tokens</small>
          </span>
        </div>
        <div>
          <span className="usage-label">今日</span>
          <span className="usage-big">
            {formatTokens(todayTotals.total)} <small>tokens</small>
          </span>
        </div>
      </div>

      <div className="usage-detail" aria-live="polite">
        <div className="usage-detail-head">
          <span className="usage-detail-title">{detailLabel}</span>
          <span className="muted">
            {modelLabel} · 共 {formatTokens(detail.total)} tokens
          </span>
        </div>
        <div className="usage-meter">
          <div className="usage-meter-head">
            <span className="usage-label">缓存命中率</span>
            <span>{(hit * 100).toFixed(1)}%</span>
          </div>
          <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(hit * 100)} aria-label="缓存命中率">
            <span style={{ width: `${hit * 100}%` }} />
          </div>
        </div>
        <dl className="usage-details">
          <div><dt>输入</dt><dd>{formatTokens(detail.input)} <small>tokens</small></dd></div>
          <div><dt>输出</dt><dd>{formatTokens(detail.output)} <small>tokens</small></dd></div>
          <div><dt>其中缓存读取</dt><dd>{formatTokens(detail.cacheRead)} <small>tokens</small></dd></div>
          <div><dt>其中缓存写入</dt><dd>{formatTokens(detail.cacheWrite)} <small>tokens</small></dd></div>
          <div><dt>请求次数</dt><dd>{detail.requests}</dd></div>
        </dl>
      </div>

      <div className="usage-activity-head">
        <h3>每日活动 · {calendarYear} 年</h3>
        <span className="heat-legend" aria-hidden="true">
          少 <i className="heat-cell l0" /> <i className="heat-cell l1" /> <i className="heat-cell l2" /> <i className="heat-cell l3" />{' '}
          <i className="heat-cell l4" /> 多
        </span>
      </div>

      <div className="heat-scroll">
        <div className="heat" style={{ width: grid.columns * (CELL + GAP) - GAP }}>
          <div
            className="heat-grid"
            style={{ gridTemplateColumns: `repeat(${grid.columns}, ${CELL}px)`, gridTemplateRows: `repeat(7, ${CELL}px)`, gap: GAP }}
            onMouseLeave={() => setHovered(null)}
          >
            {grid.cells.map((cell) => {
              const t = byDate.get(cell.date)
              const label = t ? `${cell.date}：${formatTokens(t.total)} tokens` : `${cell.date}：没有用量`
              // With a month chosen, the other months step back.
              const outside = scope.year !== 0 && scope.month !== 0 && Number(cell.date.slice(5, 7)) !== scope.month
              return (
                <button
                  key={cell.date}
                  className={`heat-cell l${level(t?.total ?? 0, busiest)}${cell.date === hovered ? ' on' : ''}${outside ? ' dim' : ''}`}
                  style={{ gridColumn: cell.col + 1, gridRow: cell.row + 1 }}
                  onMouseEnter={() => setHovered(cell.date)}
                  onFocus={() => setHovered(cell.date)}
                  onBlur={() => setHovered(null)}
                  aria-label={label}
                />
              )
            })}
          </div>
          <div className="heat-months" aria-hidden="true">
            {grid.monthColumns.map((col, month) => (
              <span key={month} style={{ left: col * (CELL + GAP) }}>
                {MONTHS[month]}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="usage-reset">
        <button className="link danger" onClick={() => void reset(scope.model)} disabled={!scope.model}>
          {scope.model ? `清除 ${scope.model} 的统计` : '清除所选模型的统计'}
        </button>
        <button className="link danger" onClick={() => void reset(null)} disabled={all.length === 0}>
          清除全部模型的统计
        </button>
      </div>
    </div>
  )
}
