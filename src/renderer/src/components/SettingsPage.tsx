import { useEffect, useState } from 'react'
import type { ApiType, CacheSettings, GenerationSettings, ProfileDraft, SettingsView } from '../../../shared/types'
import { Icon } from './Icon'
import { UsageStats } from './UsageStats'

/** A profile being edited. `key` follows ProfileDraft: undefined keeps, null clears, a string sets. */
type EditProfile = ProfileDraft & { hasKey: boolean }

/** Interface types offered in the settings; only the supported ones can be chosen. */
const API_TYPES: Array<{ value: ApiType; label: string; supported: boolean }> = [
  { value: 'anthropic', label: 'Anthropic', supported: true },
  { value: 'openai', label: 'OpenAI', supported: false },
  { value: 'gemini', label: 'Gemini', supported: false },
]

interface Props {
  onClose: () => void
  onSaved: (view: SettingsView) => void
}

export function SettingsPage({ onClose, onSaved }: Props) {
  const [view, setView] = useState<SettingsView | null>(null)
  const [profiles, setProfiles] = useState<EditProfile[]>([])
  const [activeId, setActiveId] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [systemPrompt, setSystemPrompt] = useState('')
  const [pagePrompt, setPagePrompt] = useState('')
  const [cache, setCache] = useState<CacheSettings>({ enabled: true, ttl: '5m' })
  // Chosen in the panel header, not here; kept only so saving this page does not change it.
  const [generation, setGeneration] = useState<GenerationSettings>({ mode: 'all', ahead: 3 })
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    void window.tutor.getSettings().then((loaded) => {
      setView(loaded)
      setProfiles(loaded.profiles.map((p) => ({ ...p })))
      setActiveId(loaded.activeProfileId)
      setSelectedId(loaded.activeProfileId)
      setSystemPrompt(loaded.systemPrompt)
      setPagePrompt(loaded.pagePrompt)
      setCache(loaded.cache)
      setGeneration(loaded.generation)
    })
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!view) return <div className="settings" role="dialog" aria-label="设置" />

  const selected = profiles.find((p) => p.id === selectedId) ?? profiles[0]
  const patch = (change: Partial<EditProfile>): void =>
    setProfiles((list) => list.map((p) => (p.id === selected.id ? { ...p, ...change } : p)))

  const addProfile = (): void => {
    const id = crypto.randomUUID()
    setProfiles((list) => [
      ...list,
      { id, name: `配置 ${list.length + 1}`, apiType: 'anthropic', urlMode: 'base', url: '', model: view.defaults.model, hasKey: false },
    ])
    setSelectedId(id)
  }

  const removeProfile = (): void => {
    if (profiles.length <= 1) return
    const rest = profiles.filter((p) => p.id !== selected.id)
    setProfiles(rest)
    setSelectedId(rest[0].id)
    if (activeId === selected.id) setActiveId(rest[0].id)
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    const result = await window.tutor.saveSettings({
      profiles: profiles.map(({ hasKey: _hasKey, ...draft }) => draft),
      activeProfileId: activeId,
      systemPrompt,
      pagePrompt,
      cache,
      generation,
    })
    setSaving(false)
    if (result.ok) onSaved(result.value)
    else setError(result.message)
  }

  const keyPlaceholder =
    selected.key === null ? '保存后将清除' : selected.hasKey ? '已保存；留空则不修改' : '未保存；留空则使用环境变量'

  return (
    <div className="settings" role="dialog" aria-label="设置">
      <header className="settings-head">
        <h1>设置</h1>
        <button className="icon-btn" onClick={onClose} aria-label="关闭设置">
          <Icon name="x" />
        </button>
      </header>

      <div className="settings-body">
        <section className="settings-section">
          <h2>API 配置</h2>
          <p className="muted">可以保存多组配置，生成讲解和回答问题时使用标记为“使用中”的那一组。模型在提问框下方选择。</p>
          <div className="profiles">
            <div className="profile-list">
              {profiles.map((p) => (
                <button
                  key={p.id}
                  className={p.id === selected.id ? 'profile-item on' : 'profile-item'}
                  onClick={() => setSelectedId(p.id)}
                >
                  <span className="profile-name">{p.name || '未命名'}</span>
                  {p.id === activeId && <span className="badge">使用中</span>}
                </button>
              ))}
              <button className="profile-add" onClick={addProfile}>
                <Icon name="plus" size={14} />
                添加配置
              </button>
            </div>

            <div className="profile-form">
              <label className="field">
                <span>名称</span>
                <input value={selected.name} onChange={(e) => patch({ name: e.target.value })} />
              </label>

              <label className="field">
                <span>接口类型</span>
                <select value={selected.apiType} onChange={(e) => patch({ apiType: e.target.value as ApiType })}>
                  {API_TYPES.map((type) => (
                    <option key={type.value} value={type.value} disabled={!type.supported}>
                      {type.supported ? type.label : `${type.label}（暂未支持）`}
                    </option>
                  ))}
                </select>
                <small className="muted">这个接口使用哪家的请求格式。目前只支持 Anthropic 格式。</small>
              </label>

              <div className="field">
                <span>地址类型</span>
                <div className="tabs" role="radiogroup" aria-label="地址类型">
                  <button
                    role="radio"
                    aria-checked={selected.urlMode === 'base'}
                    className={selected.urlMode === 'base' ? 'tab on' : 'tab'}
                    onClick={() => patch({ urlMode: 'base' })}
                  >
                    Base URL
                  </button>
                  <button
                    role="radio"
                    aria-checked={selected.urlMode === 'full'}
                    className={selected.urlMode === 'full' ? 'tab on' : 'tab'}
                    onClick={() => patch({ urlMode: 'full' })}
                  >
                    完整 URL
                  </button>
                </div>
              </div>

              <label className="field">
                <span>{selected.urlMode === 'base' ? 'Base URL' : '完整 URL'}</span>
                <input
                  value={selected.url}
                  onChange={(e) => patch({ url: e.target.value })}
                  placeholder={
                    selected.urlMode === 'base' ? '留空使用官方地址 https://api.anthropic.com' : 'https://example.com/v1/messages'
                  }
                  spellCheck={false}
                />
                <small className="muted">
                  {selected.urlMode === 'base'
                    ? '程序会在后面自动加上 /v1/messages。'
                    : '请求会原样发到这个地址，不做任何拼接。'}
                </small>
              </label>

              <label className="field">
                <span>API Key</span>
                <input
                  type="password"
                  value={selected.key ?? ''}
                  onChange={(e) => patch({ key: e.target.value === '' ? undefined : e.target.value })}
                  placeholder={keyPlaceholder}
                  autoComplete="off"
                />
                <small className="muted">密钥保存在系统凭据管理器里，不会写入设置文件。</small>
              </label>

              <div className="profile-actions">
                {selected.id === activeId ? (
                  <span className="badge">使用中</span>
                ) : (
                  <button className="secondary" onClick={() => setActiveId(selected.id)}>
                    设为使用中
                  </button>
                )}
                {selected.hasKey && selected.key !== null && (
                  <button className="link" onClick={() => patch({ key: null })}>
                    清除已保存的密钥
                  </button>
                )}
                <button className="link danger" onClick={removeProfile} disabled={profiles.length <= 1}>
                  删除这组配置
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="settings-section">
          <h2>提示词缓存</h2>
          <p className="muted">
            每次请求都会带上前面所有页的截图和讲解。开启缓存后，这些重复的部分按约十分之一的价格计费，响应也更快。
          </p>
          <label className="check">
            <input type="checkbox" checked={cache.enabled} onChange={(e) => setCache({ ...cache, enabled: e.target.checked })} />
            <span>开启提示词缓存</span>
          </label>
          {cache.enabled && (
            <label className="field inline">
              <span>缓存保留时间</span>
              <select value={cache.ttl} onChange={(e) => setCache({ ...cache, ttl: e.target.value === '1h' ? '1h' : '5m' })}>
                <option value="5m">5 分钟</option>
                <option value="1h">1 小时</option>
              </select>
              <small className="muted">
                {cache.ttl === '5m'
                  ? '写入缓存约为正常输入价格的 1.25 倍。停顿超过 5 分钟后再提问，前面的内容会按原价重新计费一次。'
                  : '写入缓存约为正常输入价格的 2 倍。适合边看边想、两次提问之间经常隔很久的情况。'}
              </small>
            </label>
          )}
          <p className="muted" style={{ margin: '12px 0 0' }}>如果你用的中转接口不支持缓存参数并因此报错，可以关掉它。</p>
        </section>

        <section className="settings-section">
          <h2>提示词</h2>
          <p className="muted">
            修改只影响之后新生成的内容。已经开始生成的课件，继续沿用它开始时的系统提示词。
          </p>
          <div className="field">
            <div className="field-head">
              <label htmlFor="system-prompt">系统提示词</label>
              <button className="link" onClick={() => setSystemPrompt(view.defaults.systemPrompt)}>
                恢复默认
              </button>
            </div>
            <textarea id="system-prompt" rows={10} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} />
          </div>
          <div className="field">
            <div className="field-head">
              <label htmlFor="page-prompt">用户提示词（每页随截图一起发送）</label>
              <button className="link" onClick={() => setPagePrompt(view.defaults.pagePrompt)}>
                恢复默认
              </button>
            </div>
            <textarea id="page-prompt" rows={3} value={pagePrompt} onChange={(e) => setPagePrompt(e.target.value)} />
            <small className="muted">
              可以使用 <code>{'{page}'}</code>（当前页码）和 <code>{'{total}'}</code>（总页数）。
            </small>
          </div>
        </section>

        <section className="settings-section">
          <UsageStats />
        </section>
      </div>

      <footer className="settings-foot">
        {error && <span className="error-text">{error}</span>}
        <button className="secondary" onClick={onClose}>
          取消
        </button>
        <button className="primary" onClick={() => void save()} disabled={saving}>
          {saving ? '正在保存…' : '保存'}
        </button>
      </footer>
    </div>
  )
}
