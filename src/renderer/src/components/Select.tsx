import { useEffect, useRef, useState } from 'react'
import { Icon } from './Icon'

export interface SelectOption {
  value: string
  label: string
  /** Shown, but cannot be chosen. */
  disabled?: boolean
}

interface Props {
  id?: string
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  disabled?: boolean
  'aria-label'?: string
}

/** How high the list gets at most, with what it keeps from the box: what there must be room for. */
const LIST_ROOM = 272

/**
 * One of a few things to choose from, in the app's own look: the list is the one the models are picked from.
 * The box is as wide as its longest entry, so it does not change with what is chosen. The list opens downwards,
 * or upwards where there is no room below.
 */
export function Select({ id, value, onChange, options, disabled, 'aria-label': label }: Props) {
  const [open, setOpen] = useState(false)
  const [above, setAbove] = useState(false)
  // The entry the arrow keys are on. -1: none.
  const [at, setAt] = useState(-1)
  const boxRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (open) listRef.current?.querySelector('.at')?.scrollIntoView({ block: 'nearest' })
  }, [open, at])

  const show = (): void => {
    const box = boxRef.current?.getBoundingClientRect()
    if (box) {
      const below = window.innerHeight - box.bottom
      setAbove(below < Math.min(LIST_ROOM, options.length * 30 + 20) && box.top > below)
    }
    setAt(options.findIndex((option) => option.value === value))
    setOpen(true)
  }
  const take = (option: SelectOption): void => {
    if (option.disabled) return
    setOpen(false)
    if (option.value !== value) onChange(option.value)
  }
  /** The next entry that can be chosen, `step` entries on from `from`, around the ends. */
  const next = (from: number, step: 1 | -1): number => {
    for (let n = 1; n <= options.length; n++) {
      const index = (((from + step * n) % options.length) + options.length) % options.length
      if (!options[index].disabled) return index
    }
    return -1
  }

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) show()
      else setAt(next(at < 0 && event.key === 'ArrowUp' ? 0 : at, event.key === 'ArrowDown' ? 1 : -1))
    } else if (event.key === 'Home' || event.key === 'End') {
      if (!open) return
      event.preventDefault()
      setAt(event.key === 'Home' ? next(-1, 1) : next(0, -1))
    } else if (event.key === 'Escape') {
      if (!open) return
      // Closes the list only, not what the box is in.
      event.stopPropagation()
      setOpen(false)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (!open) show()
      else if (options[at]) take(options[at])
      else setOpen(false)
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // A letter goes to the next entry that begins with it.
      const letter = event.key.toLowerCase()
      const from = open ? at : options.findIndex((option) => option.value === value)
      for (let n = 1; n <= options.length; n++) {
        const index = (Math.max(from, -1) + n) % options.length
        if (options[index].disabled || !options[index].label.toLowerCase().startsWith(letter)) continue
        if (open) setAt(index)
        else onChange(options[index].value)
        break
      }
    }
  }

  return (
    <div className={['select', open ? 'open' : '', above ? 'above' : ''].filter(Boolean).join(' ')}>
      <button
        type="button"
        id={id}
        ref={boxRef}
        className="select-box"
        disabled={disabled}
        // On the press, not the click: a click on the label the box may stand in is passed on to the box as one.
        onMouseDown={(event) => {
          if (event.button === 0) (open ? setOpen(false) : show())
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
      >
        {/* Every entry is written here and only the chosen one shows: the box takes the width of the longest. */}
        <span className="select-labels">
          {options.map((option) => (
            <span key={option.value} className={option.value === value ? 'on' : undefined} aria-hidden={option.value !== value}>
              {option.label}
            </span>
          ))}
        </span>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} />
      </button>
      {open && (
        // Pressing in the list must not take the focus from the box, which would close the list before the click;
        // nor may a click in it count as one on the label the box may stand in, which would open it again.
        <ul className="model-list" role="listbox" aria-label={label} ref={listRef} onMouseDown={(e) => e.preventDefault()} onClick={(e) => e.preventDefault()}>
          {options.map((option, i) => (
            <li key={option.value} role="option" aria-selected={option.value === value} aria-disabled={option.disabled}>
              <button
                type="button"
                tabIndex={-1}
                disabled={option.disabled}
                className={[option.value === value ? 'on' : '', i === at ? 'at' : ''].join(' ').trim() || undefined}
                onClick={() => take(option)}
              >
                <span>{option.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
