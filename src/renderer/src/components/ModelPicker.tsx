import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EFFORTS, type Effort, type ModelInfo, type SettingsView } from '../../../shared/types'
import { Icon } from './Icon'
import { Select } from './Select'
import { t } from '../i18n'

type ModelList = { state: 'loading' } | { state: 'ok'; models: ModelInfo[] } | { state: 'error'; message: string }

interface Props {
  settings: SettingsView
  /** Switches the active configuration and/or its model. */
  onSelect: (profileId: string, model: string) => Promise<void>
  /** Sets the effort of the active configuration, and whether an effort is sent at all. */
  onEffort: (effort: Effort, enabled: boolean) => Promise<void>
}

/** The "configuration · model" switch under the question box. */
export function ModelPicker({ settings, onSelect, onEffort }: Props) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [lists, setLists] = useState<Record<string, ModelList>>({})
  const [manual, setManual] = useState('')
  const [switching, setSwitching] = useState(false)

  const active = settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0]
  const list = lists[active.id]

  const load = useCallback(async (profileId: string): Promise<void> => {
    setLists((all) => ({ ...all, [profileId]: { state: 'loading' } }))
    const result = await window.tutor.listModels(profileId)
    setLists((all) => ({
      ...all,
      [profileId]: result.ok ? { state: 'ok', models: result.value } : { state: 'error', message: result.message },
    }))
  }, [])

  // The list is fetched live each time the popover opens.
  useEffect(() => {
    if (open) void load(active.id)
  }, [open, active.id, load])

  useEffect(() => setManual(active.model), [active.id, active.model])

  // The slider moves freely while dragged; the choice is saved when it is let go.
  const [effort, setEffort] = useState<Effort>(active.effort)
  useEffect(() => setEffort(active.effort), [active.id, active.effort])
  const commitEffort = (): void => {
    if (effort !== active.effort) void onEffort(effort, active.effortEnabled)
  }

  // The model field takes typing on the left, which opens the fetched list at the models that match; the
  // arrow on the right opens all of it.
  const [listOpen, setListOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const [filtering, setFiltering] = useState(false)
  // The entry the arrow keys are on. -1: none, and Enter takes what was typed.
  const [at, setAt] = useState(-1)
  const listRef = useRef<HTMLUListElement>(null)
  useEffect(() => setListOpen(false), [open, active.id, active.model])
  useEffect(() => {
    listRef.current?.querySelector('[data-at]')?.scrollIntoView({ block: 'nearest' })
  }, [at])

  // How wide the model's name is when nothing is cut off, for the styles: it is not made narrower than nine
  // characters, or than itself where it is shorter than that, and the smaller of a length and a text's own
  // width is not something a style sheet can say. Measured again once the fonts are there.
  const modelRef = useRef<HTMLSpanElement>(null)
  const shownModel = active.model || t('未选模型')
  useLayoutEffect(() => {
    const model = modelRef.current
    if (!model) return
    let current = true
    const measure = (): void => {
      if (!current) return
      const range = document.createRange()
      range.selectNodeContents(model)
      // To the 64th of a pixel the layout counts in, and not above it: a floor wider than the name takes room from
      // the profile's name, and one narrower has the name cut short by a hair, which shows as an ellipsis.
      model.style.setProperty('--own-width', `${Math.floor(range.getBoundingClientRect().width * 64) / 64}px`)
    }
    measure()
    void document.fonts.ready.then(measure)
    return () => {
      current = false
    }
  }, [shownModel])

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const select = async (profileId: string, model: string): Promise<void> => {
    // Another profile may have no model yet: it is switched to all the same, and gets its first one then.
    if (profileId === active.id && (!model.trim() || model === active.model)) return
    setSwitching(true)
    await onSelect(profileId, model.trim())
    setSwitching(false)
  }

  const models = list?.state === 'ok' ? list.models : []
  // Keep the model in use selectable even when the endpoint does not list it.
  const options = !active.model || models.some((m) => m.id === active.model)
    ? models
    : [{ id: active.model, name: active.model }, ...models]
  // Every word typed has to be somewhere in the name, in any order.
  const words = manual.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = filtering ? options.filter((m) => words.every((word) => m.id.toLowerCase().includes(word))) : options
  const typed = manual.trim()
  // While a name is typed it stands first in the list, unless a model is called just that: it is what Enter takes,
  // and the list shows it as that.
  const shown = filtering && typed && !options.some((m) => m.id === typed) ? [{ id: typed, name: typed }, ...matches] : matches
  // The entry Enter takes: the one the arrow keys are on, or else, while a name is typed, that name.
  const target = at >= 0 ? at : filtering && typed ? shown.findIndex((m) => m.id === typed) : -1
  const entered = listOpen && shown[target] ? shown[target].id : typed

  return (
    <div className="picker" ref={rootRef}>
      {open && (
        <div className="picker-pop" role="dialog" aria-label={t('选择配置和模型')}>
          <div className="picker-row">
            <span>{t('配置')}</span>
            <Select
              value={active.id}
              disabled={switching}
              onChange={(id) => {
                const next = settings.profiles.find((p) => p.id === id)
                if (next) void select(next.id, next.model)
              }}
              options={settings.profiles.map((p) => ({ value: p.id, label: p.name }))}
            />
          </div>

          <div className="picker-row">
            <span>
              {t('模型')}{list?.state === 'ok' && <em>{models.length}</em>}
            </span>
            <span className="model-combo">
              <input
                ref={inputRef}
                value={manual}
                disabled={switching}
                onChange={(e) => {
                  setManual(e.target.value)
                  setFiltering(true)
                  setListOpen(true)
                  setAt(-1)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault()
                    if (!listOpen) {
                      setFiltering(false)
                      setListOpen(true)
                    } else if (shown.length) setAt(e.key === 'ArrowDown' ? (target + 1) % shown.length : (target <= 0 ? shown.length : target) - 1)
                  } else if (e.key === 'Escape' && listOpen) {
                    // Closes the list only, not the whole popover.
                    e.stopPropagation()
                    setListOpen(false)
                  } else if (e.key === 'Enter') {
                    setListOpen(false)
                    void select(active.id, entered)
                  }
                }}
                // The name in the field is there to be replaced: typing starts a new one.
                onFocus={(e) => e.target.select()}
                // Leaving the field without pressing Enter keeps the model in use.
                onBlur={() => {
                  setManual(active.model)
                  setListOpen(false)
                }}
                role="combobox"
                aria-expanded={listOpen}
                aria-autocomplete="list"
                spellCheck={false}
                aria-label={t('模型')}
                title={t('可以直接输入模型名，按回车使用')}
              />
              <button
                className="model-combo-arrow"
                // Keeps the text field from losing focus (and resetting) first.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  // The list closes when the field loses the focus, so the field must have it: the arrow does not take it.
                  inputRef.current?.focus()
                  setFiltering(false)
                  setAt(-1)
                  setListOpen((v) => !v)
                }}
                disabled={switching || list?.state !== 'ok'}
                aria-label={t('从列表选择模型')}
                aria-expanded={listOpen}
                title={list?.state === 'ok' ? t('从列表选择模型') : list?.state === 'error' ? t('没能获取模型列表') : t('正在获取模型列表…')}
              >
                {list?.state === 'loading' || !list ? <Icon name="loader" size={13} spin /> : <Icon name="chevron-down" size={14} />}
              </button>
                <button
                  className="model-combo-arrow"
                  onClick={() => void load(active.id)}
                  disabled={list?.state === 'loading'}
                  aria-label={t('重新获取模型列表')}
                  title={t('重新获取模型列表')}
                >
                  <Icon name="refresh" size={13} />
                </button>
                  {listOpen && list?.state === 'ok' && (
                // Pressing in the list must not take the focus from the field: that would close the list before the click.
                <ul className="model-list" role="listbox" aria-label={t('模型列表')} ref={listRef} onMouseDown={(e) => e.preventDefault()}>
                  {shown.length === 0 && <li className="model-list-none">{t('没有匹配的模型')}</li>}
                  {shown.map((m, i) => (
                    <li key={m.id} role="option" aria-selected={filtering ? i === target : m.id === active.model}>
                      <button
                        tabIndex={-1}
                        // While a name is typed, the one marked is what Enter takes; otherwise the model in use, and the
                        // entry the arrow keys are on beside it.
                        className={filtering ? (i === target ? 'on' : undefined) : [m.id === active.model ? 'on' : '', i === at ? 'at' : ''].join(' ').trim() || undefined}
                        data-at={i === target ? '' : undefined}
                        onClick={() => {
                          setListOpen(false)
                          void select(active.id, m.id)
                        }}
                      >
                        <span>{m.id}</span>
                        {/* Not every API gives a model a name of its own. */}
                        {m.name !== m.id && <small>{m.name}</small>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </span>
          </div>

          <div className="picker-row">
            <span>{t('思考强度')}</span>
            <input
              type="checkbox"
              checked={active.effortEnabled}
              onChange={(e) => void onEffort(effort, e.target.checked)}
              aria-label={t('指定思考强度')}
              title={t('关闭后不指定思考强度，由模型使用自己的默认值')}
            />
            <input
              type="range"
              disabled={!active.effortEnabled}
              className="effort-slider"
              min={0}
              max={EFFORTS.length - 1}
              step={1}
              value={EFFORTS.indexOf(effort)}
              onChange={(e) => setEffort(EFFORTS[Number(e.target.value)])}
              onPointerUp={commitEffort}
              onKeyUp={commitEffort}
              onBlur={commitEffort}
              aria-valuetext={effort}
            />
            <span className="effort-value">{active.effortEnabled ? effort : t('默认')}</span>
          </div>

          {entered !== active.model && entered !== '' && <p className="picker-note">{t('按回车使用“{model}”。', { model: entered })}</p>}
          {list?.state === 'error' && <p className="picker-note">{t('没能获取模型列表：{message} 可以手动填写模型名。', { message: list.message })}</p>}
          <p className="picker-note muted">{t('换模型后，已有的讲解和问答保持不变，之后生成的内容由新模型接着写。')}</p>
        </div>
      )}
      <button className="picker-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {switching && <Icon name="loader" size={12} spin />}
        <span className="picker-label">
          <span className="picker-name muted">{active.name} ·</span>
          <span className="picker-model" ref={modelRef}>{shownModel}</span>
          {/* The effort stays whole: where there is too little room, the model's name is cut short, then the profile's. */}
          {active.effortEnabled && <span className="picker-effort muted">· {active.effort}</span>}
        </span>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={13} />
      </button>
    </div>
  )
}
