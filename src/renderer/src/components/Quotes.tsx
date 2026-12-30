import { inlineQuote, type QuoteItem } from '../quote'
import { t } from '../i18n'
import { Icon } from './Icon'
import { Markdown } from './Markdown'

/** Where a quoted passage is from, for the reader: the page, or what the column says of the page. Empty when it has none. */
export function sourceOf(item: QuoteItem): string {
  if (!item.page) return ''
  return item.from === 'explanation' ? t('第 {page} 页的讲解', { page: item.page }) : t('第 {page} 页', { page: item.page })
}

/**
 * The passages gathered for a question, above the box it is written in: one small chip each, showing the
 * remark on the passage, or the passage itself when nothing was said about it, after the page it is from.
 */
export function QuoteChips({ items, onRemove }: { items: QuoteItem[]; onRemove: (index: number) => void }) {
  if (items.length === 0) return null
  return (
    <div className="ask-chips">
      {items.map((item, i) => {
        const source = sourceOf(item)
        const passage = t('“{text}”', { text: inlineQuote(item.quote) })
        return (
          <span className="ask-chip" key={i} title={[source, item.note, item.note ? passage : item.quote].filter(Boolean).join('\n\n')}>
            <Icon name="message" size={13} />
            <span className="ask-chip-text">
              {source && <span className="ask-chip-source">{source} · </span>}
              {item.note || passage}
            </span>
            <button onClick={() => onRemove(i)} aria-label={t('移除这段引用')} title={t('移除这段引用')}>
              <Icon name="x" size={12} />
            </button>
          </span>
        )
      })}
    </div>
  )
}

/** The quoted passages of a sent message, each in full with formulas rendered, where it is from, and the remark on it. */
export function QuotedPassages({ items }: { items: QuoteItem[] }) {
  return (
    <>
      {items.map((item, i) => (
        <div className="quoted" key={i}>
          <div className="quote-chip">
            <Icon name="reply" size={15} />
            <div className="quote-chip-body">
              <Markdown text={item.quote} />
              {item.page && <span className="quote-source">{sourceOf(item)}</span>}
            </div>
          </div>
          {item.note && <p className="quoted-note">{item.note}</p>}
        </div>
      ))}
    </>
  )
}
