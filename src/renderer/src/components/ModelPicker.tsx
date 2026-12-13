import { useCallback, useEffect, useRef, useState } from 'react'
import type { ModelInfo, SettingsView } from '../../../shared/types'
import { Icon } from './Icon'

type ModelList = { state: 'loading' } | { state: 'ok'; models: ModelInfo[] } | { state: 'error'; message: string }

interface Props {
  settings: SettingsView
  /** Switches the active configuration and/or its model. */
  onSelect: (profileId: string, model: string) => Promise<void>
}

/** The "configuration · model" switch under the question box. */
export function ModelPicker({ settings, onSelect }: Props) {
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
    if (!model.trim() || (profileId === active.id && model === active.model)) return
    setSwitching(true)
    await onSelect(profileId, model.trim())
    setSwitching(false)
  }

  const models = list?.state === 'ok' ? list.models : []
  // Keep the model in use selectable even when the endpoint does not list it.
  const options = models.some((m) => m.id === active.model)
    ? models
    : [{ id: active.model, name: active.model }, ...models]

  return (
    <div className="picker" ref={rootRef}>
      {open && (
        <div className="picker-pop" role="dialog" aria-label="选择配置和模型">
          <label className="picker-row">
            <span>配置</span>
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
              模型{list?.state === 'ok' && <em>{models.length}</em>}
            </span>
            {list?.state === 'ok' ? (
              <select
                value={active.model}
                disabled={switching}
                onChange={(e) => void select(active.id, e.target.value)}
                aria-label="模型"
              >
                {options.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                  </option>
                ))}
              </select>
            ) : list?.state === 'error' ? (
              <span className="picker-manual">
                <input
                  value={manual}
                  onChange={(e) => setManual(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void select(active.id, manual)}
                  spellCheck={false}
                  aria-label="模型"
                />
                <button className="secondary" onClick={() => void select(active.id, manual)} disabled={switching}>
                  使用
                </button>
              </span>
            ) : (
              <span className="muted with-icon">
                <Icon name="loader" size={13} spin /> 正在获取…
              </span>
            )}
            <button
              className="icon-btn small"
              onClick={() => void load(active.id)}
              disabled={list?.state === 'loading'}
              aria-label="重新获取模型列表"
              title="重新获取模型列表"
            >
              <Icon name="refresh" size={14} />
            </button>
          </div>

          {list?.state === 'error' && <p className="picker-note">没能获取模型列表：{list.message} 可以手动填写模型名。</p>}
          <p className="picker-note muted">换模型后，已有的讲解和问答保持不变，之后生成的内容由新模型接着写。</p>
        </div>
      )}
      <button className="picker-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {switching && <Icon name="loader" size={12} spin />}
        <span className="muted">{active.name} ·</span> {active.model}
        <Icon name="chevron-down" size={13} />
      </button>
    </div>
  )
}
