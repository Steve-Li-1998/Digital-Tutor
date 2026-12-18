import { useState } from 'react'
import { t } from '../i18n'
import { Icon } from './Icon'

const MASK = '•'.repeat(24)

/**
 * The field for a key. A saved key is not handed to this window by itself: it shows as dots, and is fetched
 * only when the reader asks to see it. Shown, it can be changed like one just typed.
 */
export function KeyInput({ typed, saved, stored, onChange, placeholder, describedBy }: {
  /** What was written here. Undefined: nothing, and a saved key stays as it is. */
  typed: string | undefined
  /** A key is saved and is not about to be cleared. */
  saved: boolean
  /** Fetches the saved key. */
  stored: () => Promise<string | null>
  onChange: (typed: string | undefined) => void
  placeholder: string
  describedBy?: string
}) {
  const [focused, setFocused] = useState(false)
  const [shown, setShown] = useState(false)
  const [known, setKnown] = useState<string | null>(null)
  const kept = saved && typed === undefined
  const readable = shown && (typed !== undefined || (kept && known !== null))
  const toggle = async (): Promise<void> => {
    if (!shown && kept && known === null) setKnown(await stored())
    setShown(!shown)
  }
  return (
    <div className="key-input">
      <input
        type={readable ? 'text' : 'password'}
        value={typed ?? (readable ? (known ?? '') : kept && !focused ? MASK : '')}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          // Emptied: the saved key would come back into view at once, so it is hidden again.
          if (e.target.value === '') setShown(false)
          onChange(e.target.value === '' ? undefined : e.target.value)
        }}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        aria-describedby={describedBy}
      />
      {(kept || typed !== undefined) && (
        <button type="button" className="icon-btn small" onClick={() => void toggle()} aria-pressed={readable} aria-label={readable ? t('隐藏密钥') : t('显示密钥')} title={readable ? t('隐藏密钥') : t('显示密钥')}>
          <Icon name={readable ? 'eye-off' : 'eye'} size={16} />
        </button>
      )}
    </div>
  )
}
