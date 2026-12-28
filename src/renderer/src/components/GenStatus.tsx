import { t } from '../i18n'
import { Icon } from './Icon'

interface Props {
  numPages: number
  /** One past the last page that generation got to. */
  generated: number
  explainedCount: number
  nextPage: number
  skipped: number
  generationDone: boolean
  generationIdle: boolean
  generationStopped: boolean
  paused: boolean
  pausing: boolean
  summarizing: string | null
  /** Summaries of pages left without one are being written. */
  summaryProgress: { done: number; total: number } | null
  onPause: () => void
  onResume: () => void
  onRetry: () => void
}

/**
 * How far the explanations of the pages have got, with the button that pauses them or lets them go on. It
 * stands in the top bar of the window, whatever the columns below it show.
 */
export function GenStatus(props: Props) {
  const { numPages, generated } = props
  if (props.summaryProgress) {
    // Summaries being caught up on take the place of what is said of generation, until they are written.
    return (
      <div className="gen-status" role="status">
        <Icon name="loader" size={14} spin />
        <span className="gen-text">
          <span className="gen-state">{t('生成概述中 · ')}</span>
          <span className="gen-count">{t('已完成 {n} / {total}', { n: props.summaryProgress.done, total: props.summaryProgress.total })}</span>
        </span>
        <span className="bar">
          <span style={{ width: `${(props.summaryProgress.done / Math.max(1, props.summaryProgress.total)) * 100}%` }} />
        </span>
      </div>
    )
  }
  if (props.generationDone || numPages <= 0) return null
  // A page (or the summary before it) is being written right now.
  const running = props.pausing || (!props.paused && !props.generationIdle && !props.generationStopped)
  const total = numPages - props.skipped
  return (
    <div className={(props.paused && !props.pausing) || props.generationStopped ? 'gen-status paused' : 'gen-status'} role="status">
      {running && <Icon name="loader" size={14} spin />}
      {/* What is going on, then how far it got. The count is of finished pages, and says so; it sits by
          the bar and is never cut short: where there is little room the words before it give way. */}
      <span className="gen-text" title={running ? t('正在讲第 {page} 页', { page: props.nextPage }) : undefined}>
        <span className="gen-state">
          {props.summarizing
            ? t('生成概述中 · ')
            : props.pausing
              ? t('本页后暂停 · ')
              : props.paused
                ? generated === 0 ? t('未开始 · ') : t('已暂停 · ')
                : props.generationStopped
                  ? t('已中断 · ')
                  : props.generationIdle
                    ? ''
                    : t('讲解生成中 · ')}
        </span>
        <span className="gen-count">{t('已完成 {n} / {total}', { n: props.explainedCount, total })}</span>
      </span>
      <span className="bar">
        <span style={{ width: `${(props.explainedCount / Math.max(1, total)) * 100}%` }} />
      </span>
      {props.paused ? (
        <button
          className="gen-toggle"
          onClick={props.onResume}
          aria-label={generated === 0 ? t('开始生成讲解') : t('继续生成讲解')}
          title={generated === 0 ? t('开始生成讲解') : t('继续生成讲解')}
        >
          <Icon name="play" size={13} />
          {generated === 0 ? t('开始') : t('继续')}
        </button>
      ) : props.generationStopped ? (
        <button className="gen-toggle" onClick={props.onRetry} aria-label={t('继续生成讲解')} title={t('继续生成讲解')}>
          <Icon name="play" size={13} />
          {t('继续')}
        </button>
      ) : (
        <button className="gen-toggle" onClick={props.onPause} aria-label={t('暂停生成讲解')} title={t('讲完当前这一页后暂停')}>
          <Icon name="pause" size={13} />
          {t('暂停')}
        </button>
      )}
    </div>
  )
}
