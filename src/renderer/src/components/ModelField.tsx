import { useEffect, useRef, useState } from 'react'
import type { ModelInfo } from '../../../shared/types'
import { Icon } from './Icon'
import { t } from '../i18n'

interface Props {
  id?: string
  value: string
  onChange: (model: string) => void
  /** The models to pick from. Empty: the field only takes typing. */
  models: ModelInfo[]
  placeholder?: string
}

/**
 * A model name in a form: typed, or picked from the models an endpoint lists. Typing opens the list at the
 * models that match, as in the switch under the question box; the arrow opens all of it.
 */
export function ModelField({ id, value, onChange, models, placeholder }: Props) {
  const [open, setOpen] = useState(false)
  const [filtering, setFiltering] = useState(false)
  // The entry the arrow keys are on. -1: none.
  const [at, setAt] = useState(-1)
  const listRef = useRef<HTMLUListElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    listRef.current?.querySelector('.at')?.scrollIntoView({ block: 'nearest' })
  }, [at])

  // Every word typed has to be somewhere in the name, in any order.
  const words = value.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = filtering ? models.filter((m) => words.every((word) => m.id.toLowerCase().includes(word))) : models
  const listed = open && models.length > 0
  const take = (model: string): void => {
    onChange(model)
    setOpen(false)
  }

  return (
    <div className="model-combo below">
      <input
        id={id}
        ref={inputRef}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value)
          setFiltering(true)
          setOpen(true)
          setAt(-1)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (!listed) {
              setFiltering(false)
              setOpen(true)
            } else if (shown.length) setAt(e.key === 'ArrowDown' ? (at + 1) % shown.length : (at <= 0 ? shown.length : at) - 1)
          } else if (e.key === 'Escape' && listed) {
            // Closes the list only, not what the field is in.
            e.stopPropagation()
            setOpen(false)
          } else if (e.key === 'Enter' && listed && shown[at]) {
            e.preventDefault()
            take(shown[at].id)
          }
        }}
        onBlur={() => setOpen(false)}
        role="combobox"
        aria-expanded={listed}
        aria-autocomplete="list"
        spellCheck={false}
      />
      <button
        type="button"
        className="model-combo-arrow"
        // Keeps the text field from losing focus first, which would close the list.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          // The list closes when the field loses the focus, so the field must have it: the arrow does not take it.
          inputRef.current?.focus()
          setFiltering(false)
          setAt(-1)
          setOpen((v) => !v)
        }}
        disabled={models.length === 0}
        aria-label={t('从列表选择模型')}
        aria-expanded={listed}
        title={t('从列表选择模型')}
      >
        <Icon name="chevron-down" size={14} />
      </button>
      {listed && (
        // Pressing in the list must not take the focus from the field: that would close the list before the click.
        <ul className="model-list" role="listbox" aria-label={t('模型列表')} ref={listRef} onMouseDown={(e) => e.preventDefault()}>
          {shown.length === 0 && <li className="model-list-none">{t('没有匹配的模型')}</li>}
          {shown.map((m, i) => (
            <li key={m.id} role="option" aria-selected={m.id === value}>
              <button type="button" tabIndex={-1} className={[m.id === value ? 'on' : '', i === at ? 'at' : ''].join(' ').trim() || undefined} onClick={() => take(m.id)}>
                <span>{m.id}</span>
                {/* Not every API gives a model a name of its own. */}
                {m.name !== m.id && <small>{m.name}</small>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
