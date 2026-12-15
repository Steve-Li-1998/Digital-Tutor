import { useCallback, useEffect, useRef, useState } from 'react'
import { EFFORTS, type Effort, type ModelInfo, type SettingsView } from '../../../shared/types'
import { Icon } from './Icon'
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

  // The model field takes typing on the left; the arrow on the right opens the fetched list.
  const [listOpen, setListOpen] = useState(false)
  useEffect(() => setListOpen(false), [open, active.id, active.model])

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

  return (
    <div className="picker" ref={rootRef}>
      {open && (
        <div className="picker-pop" role="dialog" aria-label={t('选择配置和模型')}>
          <label className="picker-row">
            <span>{t('配置')}</span>
            <select
              value={active.id}
              disabled={switching}
              onChange={(e) => {
                const next = settings.profiles.find((p) => p.id === e.target.value)
                if (next) void select(next.id, next.model)
              }}
            >
              {settings.profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>

          <div className="picker-row">
            <span>
              {t('模型')}{list?.state === 'ok' && <em>{models.length}</em>}
            </span>
            <span className="model-combo">
              <input
                value={manual}
                disabled={switching}
                onChange={(e) => setManual(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return
                  setListOpen(false)
                  void select(active.id, manual)
                }}
                // Leaving the field without pressing Enter keeps the model in use.
                onBlur={() => setManual(active.model)}
                spellCheck={false}
                aria-label={t('模型')}
                title={t('可以直接输入模型名，按回车使用')}
              />
              <button
                className="model-combo-arrow"
                // Keeps the text field from losing focus (and resetting) first.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setListOpen((v) => !v)}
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
                <ul className="model-list" role="listbox" aria-label={t('模型列表')}>
                  {options.map((m) => (
                    <li key={m.id} role="option" aria-selected={m.id === active.model}>
                      <button
                        className={m.id === active.model ? 'on' : undefined}
                        onClick={() => {
                          setListOpen(false)
                          void select(active.id, m.id)
                        }}
                      >
                        {m.id}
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

          {manual.trim() !== active.model && manual.trim() !== '' && <p className="picker-note">{t('按回车使用“{model}”。', { model: manual.trim() })}</p>}
          {list?.state === 'error' && <p className="picker-note">{t('没能获取模型列表：{message} 可以手动填写模型名。', { message: list.message })}</p>}
          <p className="picker-note muted">{t('换模型后，已有的讲解和问答保持不变，之后生成的内容由新模型接着写。')}</p>
        </div>
      )}
      <button className="picker-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {switching && <Icon name="loader" size={12} spin />}
        <span className="picker-label">
          <span className="muted">{active.name} ·</span> {active.model || t('未选模型')} {active.effortEnabled && <span className="muted">· {active.effort}</span>}
        </span>
        <Icon name="chevron-down" size={13} />
      </button>
    </div>
  )
}
