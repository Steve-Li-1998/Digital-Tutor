import { t } from '../i18n'
import { Icon } from './Icon'

/** One floating notice: something that went wrong, something under way, or the state the record of the PDF is in. */
export interface Toast {
  /** Tells it from the others, and from what it was before: one closed stays closed only while this is the same. */
  id: string
  /** `error` went wrong, `waiting` wants the reader to look, `busy` is under way, `state` is how things stand. */
  kind: 'error' | 'waiting' | 'busy' | 'state'
  text: string
  /** What a click on the text does, and what the pointer says it does. */
  open?: { title: string; run: () => void }
  /** What can be done about it. */
  actions?: Array<{ label: string; run: () => void }>
  /** The cross at its end: puts it away, or calls off what is under way. Without it the notice stays. */
  close?: { label?: string; run: () => void }
}

/** The notices of the app, floating over the page one under the other. Every error is told here. */
export function Toasts({ items }: { items: Toast[] }) {
  if (items.length === 0) return null
  return (
    <div className="toasts">
      {items.map((item) => {
        const text = (
          <>
            <Icon name={item.kind === 'busy' ? 'loader' : 'alert'} size={16} spin={item.kind === 'busy'} />
            <span>{item.text}</span>
          </>
        )
        return (
          <div key={item.id} className={`toast ${item.kind}`} role={item.kind === 'busy' || item.kind === 'state' ? 'status' : 'alert'}>
            <div className="toast-main">
              {item.open ? (
                <button className="toast-text" onClick={item.open.run} title={item.open.title}>
                  {text}
                </button>
              ) : (
                <div className="toast-text">{text}</div>
              )}
              {item.actions && item.actions.length > 0 && (
                <div className="toast-actions">
                  {item.actions.map((action) => (
                    <button key={action.label} className="secondary" onClick={action.run}>
                      {action.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {item.close && (
              <button className="icon-btn" onClick={item.close.run} aria-label={item.close.label ?? t('关闭提示')} title={item.close.label ?? t('关闭提示')}>
                <Icon name="x" size={15} />
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
