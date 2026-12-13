import { useCallback, useEffect, useState } from 'react'
import { CACHE_TTLS, fitCache } from '../../../shared/cache'
import type { ApiType, GenerationSettings, ProfileDraft, SearchProvider, SettingsView, SummarySettings, WebSettings } from '../../../shared/types'
import { Icon } from './Icon'
import { UsageStats } from './UsageStats'

/** A profile being edited. `key` follows ProfileDraft: undefined keeps, null clears, a string sets. */
type EditProfile = ProfileDraft & { hasKey: boolean }

/** Interface types offered in the settings; only the supported ones can be chosen. */
const API_TYPES: Array<{ value: ApiType; label: string; supported: boolean }> = [
  { value: 'anthropic', label: 'Anthropic', supported: true },
  { value: 'openai', label: 'OpenAI 兼容（Chat Completions）', supported: true },
  { value: 'openai-responses', label: 'OpenAI（Responses）', supported: true },
  { value: 'gemini', label: 'Gemini', supported: false },
]

/** What each interface type means for the address fields, and the model a profile of that type starts with. */
const API_HINTS: Record<ApiType, { note: string; official: string; path: string; full: string; model: string }> = {
  anthropic: {
    note: 'Anthropic 的 Messages 接口，以及兼容它的网关。',
    official: 'https://api.anthropic.com',
    path: '/v1/messages',
    full: 'https://example.com/v1/messages',
    model: 'claude-opus-5-5',
  },
  openai: {
    note: 'OpenAI 的 Chat Completions 接口。OpenRouter、DeepSeek 等大多数其他服务也用这种格式。模型不支持推理时，请在模型选择器里关掉思考强度。',
    official: 'https://api.openai.com/v1',
    path: '/chat/completions',
    full: 'https://example.com/v1/chat/completions',
    model: 'gpt-5.5',
  },
  'openai-responses': {
    note: 'OpenAI 较新的 Responses 接口：能显示推理摘要，并把推理内容带到后面的请求里。其他服务大多不支持，一般只用于 OpenAI 官方。',
    official: 'https://api.openai.com/v1',
    path: '/responses',
    full: 'https://example.com/v1/responses',
    model: 'gpt-5.5',
  },
  gemini: { note: '', official: '', path: '', full: '', model: '' },
}

/** Shown as dots in the key field when a key is saved. It is not the key and is never sent anywhere. */
const SAVED_KEY_MASK = '•'.repeat(24)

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
  const [generation, setGeneration] = useState<GenerationSettings>({ mode: 'all', ahead: 3, autoStart: false })
  const [summary, setSummary] = useState<SummarySettings>({ enabled: true, every: 30, keep: 3 })
  const [web, setWeb] = useState<WebSettings>({ search: 'off', maxResults: 5, fetch: false })
  // A search key being typed: undefined keeps the saved one, null clears it.
  const [searchKeys, setSearchKeys] = useState<Partial<Record<SearchProvider, string | null>>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [keyFocused, setKeyFocused] = useState(false)
  const [searchKeyFocused, setSearchKeyFocused] = useState(false)

  // Set when the settings were saved from another window while this page was open.
  const [stale, setStale] = useState(false)

  const load = useCallback((): void => {
    void window.tutor.getSettings().then((loaded) => {
      setStale(false)
      setError(null)
      setSearchKeys({})
      setView(loaded)
      setProfiles(loaded.profiles.map((p) => ({ ...p })))
      setActiveId(loaded.activeProfileId)
      setSelectedId(loaded.activeProfileId)
      setSystemPrompt(loaded.systemPrompt)
      setPagePrompt(loaded.pagePrompt)
      setGeneration(loaded.generation)
      setSummary(loaded.summary)
      setWeb(loaded.web)
    })
  }, [])

  useEffect(load, [load])
  useEffect(() => window.tutor.onSettingsChanged(() => setStale(true)), [])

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
      { id, name: `配置 ${list.length + 1}`, apiType: 'anthropic', cache: fitCache('anthropic'), urlMode: 'base', url: '', model: view.defaults.model, effort: view.defaults.effort, effortEnabled: true, hasKey: false },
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
      generation,
      summary,
      web,
      searchKeys,
      revision: view?.revision,
    })
    setSaving(false)
    if (result.ok) onSaved(result.value)
    else setError(result.message)
  }

  // The lifetimes the selected profile's API offers for its cache, or null when it offers no choice.
  const ttls = CACHE_TTLS[selected.apiType]
  const TTL_LABELS = { '5m': '5 分钟', '1h': '1 小时', '30m': '30 分钟', '12h': '12 小时' } as const

  // A saved key never comes back to the interface. Its field shows a row of dots as a stand-in,
  // which gives way to an empty box as soon as the field is focused to type a new key.
  const showMask = selected.hasKey && selected.key === undefined && !keyFocused
  const keyPlaceholder =
    selected.key === null ? '保存后将清除' : selected.hasKey ? '输入新密钥以替换；留空则保持不变' : '未保存；留空则使用环境变量'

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
                <select
                  value={selected.apiType}
                  onChange={(e) => {
                    const apiType = e.target.value as ApiType
                    // A model of the other family would not exist there: start from that type's usual one.
                    const family = (t: ApiType): string => (t === 'anthropic' ? 'anthropic' : 'openai')
                    // Each API has its own cache lifetimes: the short or long one that was chosen carries over as such.
                    const cache = fitCache(apiType, selected.cache)
                    patch(family(apiType) === family(selected.apiType) ? { apiType, cache } : { apiType, cache, model: API_HINTS[apiType].model })
                  }}
                >
                  {API_TYPES.map((type) => (
                    <option key={type.value} value={type.value} disabled={!type.supported}>
                      {type.supported ? type.label : `${type.label}（暂未支持）`}
                    </option>
                  ))}
                </select>
                <small className="muted">{API_HINTS[selected.apiType].note}</small>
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
                    selected.urlMode === 'base' ? `留空使用官方地址 ${API_HINTS[selected.apiType].official}` : API_HINTS[selected.apiType].full
                  }
                  spellCheck={false}
                />
                <small className="muted">
                  {selected.urlMode === 'base'
                    ? `程序会在后面自动加上 ${API_HINTS[selected.apiType].path}。${selected.apiType === 'anthropic' ? '' : '地址通常以 /v1 结尾。'}`
                    : '请求会原样发到这个地址，不做任何拼接。'}
                </small>
              </label>

              <label className="field">
                <span>API Key</span>
                <input
                  type="password"
                  value={showMask ? SAVED_KEY_MASK : (selected.key ?? '')}
                  onFocus={() => setKeyFocused(true)}
                  onBlur={() => setKeyFocused(false)}
                  onChange={(e) => patch({ key: e.target.value === '' ? undefined : e.target.value })}
                  placeholder={keyPlaceholder}
                  autoComplete="off"
                  aria-describedby="key-note"
                />
                <small className="muted" id="key-note">
                  {selected.hasKey && selected.key === undefined ? '已保存。' : ''}密钥保存在系统凭据管理器里，不会写入设置文件。
                </small>
              </label>

              <div className="field">
                <span>提示词缓存</span>
                {ttls ? (
                  <>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={selected.cache.enabled}
                        onChange={(e) => patch({ cache: { ...selected.cache, enabled: e.target.checked } })}
                      />
                      <span>开启，保留</span>
                      <select
                        value={selected.cache.ttl}
                        disabled={!selected.cache.enabled}
                        onChange={(e) => patch({ cache: { ...selected.cache, ttl: e.target.value === ttls[1] ? ttls[1] : ttls[0] } })}
                        aria-label="缓存保留时间"
                      >
                        {ttls.map((ttl) => (
                          <option key={ttl} value={ttl}>
                            {TTL_LABELS[ttl]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <small className="muted">
                      每次请求都会带上前面所有页的截图和讲解；缓存后，这些重复的部分按约十分之一的价格计费。
                      {selected.apiType === 'anthropic'
                        ? selected.cache.ttl === '1h'
                          ? '保留 1 小时：写入缓存约为正常输入价格的 2 倍，适合两次提问之间经常隔很久的情况。'
                          : '保留 5 分钟：写入缓存约为正常输入价格的 1.25 倍；停顿超过 5 分钟后，前面的内容会按原价重新计费一次。'
                        : selected.cache.ttl === '12h'
                          ? '保留 12 小时：写入缓存约为正常输入价格的 2.5 倍。'
                          : '保留 30 分钟：写入缓存约为正常输入价格的 1.25 倍；这是 OpenAI 的默认行为，程序不发送任何缓存参数。'}
                      {selected.apiType === 'anthropic'
                        ? '中转接口不支持缓存参数并因此报错时，可以关掉。'
                        : '这里的设置只支持 GPT-5.6 及以后的模型。更早的模型请保持“开启、30 分钟”：选 12 小时或关闭缓存会被接口拒绝。'}
                    </small>
                  </>
                ) : (
                  <small className="muted">这种接口由服务端自动缓存，约保留 30 分钟，没有可以设置的开关和保留时间。</small>
                )}
              </div>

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
          <h2>讲解生成方式</h2>
          <p className="muted">讲解总是从第一页开始按顺序生成。这里决定什么时候开始，以及一次生成多少。</p>
          <label className="check">
            <input
              type="checkbox"
              checked={generation.autoStart}
              onChange={(e) => setGeneration({ ...generation, autoStart: e.target.checked })}
            />
            <span>打开课件后自动开始生成</span>
          </label>
          <small className="muted option-note">
            {generation.autoStart
              ? '一打开课件就开始生成，不需要操作。'
              : '打开课件后什么都不生成，等你在讲解面板点“开始”才开始。对某份课件点过开始后，下次打开它会接着生成。'}
          </small>
          <label className="check">
            <input type="radio" name="generation-mode" checked={generation.mode === 'all'} onChange={() => setGeneration({ ...generation, mode: 'all' })} />
            <span>打开课件后生成全部页</span>
          </label>
          <small className="muted option-note">翻到哪一页都不用等，但没看的页也会花费用。</small>
          <label className="check">
            <input type="radio" name="generation-mode" checked={generation.mode === 'ahead'} onChange={() => setGeneration({ ...generation, mode: 'ahead' })} />
            <span>
              按阅读进度生成，提前生成到当前页之后
              <input
                className="number-input"
                type="number"
                min={0}
                max={50}
                value={generation.ahead}
                disabled={generation.mode !== 'ahead'}
                onChange={(e) => setGeneration({ ...generation, ahead: Math.min(50, Math.max(0, Math.round(Number(e.target.value) || 0))) })}
                aria-label="提前生成的页数"
              />
              页
            </span>
          </label>
          <small className="muted option-note">只为读到的部分花费用。直接跳到后面的页时，需要先把中间的页补上，会等一会儿。</small>
        </section>

        <section className="settings-section">
          <h2>长课件分段</h2>
          <p className="muted">
            每次请求都要带上前面所有页的截图，页数多了会超出接口的大小限制，费用也越来越高。分段后，每讲完一段就让模型给这一段的每一页写一条概述，下一段从这些概述开始，不再带前面的截图。
          </p>
          <label className="check">
            <input type="checkbox" checked={summary.enabled} onChange={(e) => setSummary({ ...summary, enabled: e.target.checked })} />
            <span>
              每
              <input
                className="number-input"
                type="number"
                min={5}
                max={100}
                value={summary.every}
                disabled={!summary.enabled}
                onChange={(e) => setSummary({ ...summary, every: Math.round(Number(e.target.value) || 0) })}
                onBlur={() => setSummary((s) => { const every = Math.min(100, Math.max(5, s.every)); return { ...s, every, keep: Math.min(s.keep, every) } })}
                aria-label="每段的页数"
              />
              页分一段并生成概述
            </span>
          </label>
          <label className="check check-sub">
            <span>
              新的一段开头附上上一段最后
              <input
                className="number-input"
                type="number"
                min={0}
                max={summary.every}
                value={summary.keep}
                disabled={!summary.enabled}
                onChange={(e) => setSummary({ ...summary, keep: Math.round(Number(e.target.value) || 0) })}
                onBlur={() => setSummary((s) => ({ ...s, keep: Math.min(s.every, Math.max(0, s.keep)) }))}
                aria-label="附上的页数"
              />
              页的截图和讲解原文
            </span>
          </label>
          <small className="muted option-note">
            {summary.enabled
              ? '概述只写本段的页；后面的段开头带上前面各段的概述。附上的几页让讲解在分段处接得上，填 0 则只带概述。模型需要其他页的细节时，会自己取回那一页的截图。'
              : '整份课件始终是一次对话。大约 150 页以上的课件会因为请求过大而无法继续生成。'}
          </small>
          <small className="muted option-note">修改只影响之后的分段，已经生成的内容不变。</small>
        </section>

        <section className="settings-section">
          <h2>联网工具</h2>
          <label className="field inline">
            <span>网页搜索</span>
            <select
              value={web.search}
              onChange={(e) => setWeb({ ...web, search: e.target.value === 'tavily' || e.target.value === 'brave' ? e.target.value : 'off' })}
            >
              <option value="off">关闭</option>
              <option value="tavily">Tavily</option>
              <option value="brave">Brave Search</option>
            </select>
          </label>
          {web.search !== 'off' && (() => {
            const provider = web.search
            const typed = searchKeys[provider]
            // Same as a profile's key: a saved key shows as dots until the field is entered or a new one typed.
            const saved = view.searchKeys[provider] && typed !== null
            const masked = saved && typed === undefined && !searchKeyFocused
            return (
              <>
                <label className="field">
                  <span>{provider === 'tavily' ? 'Tavily' : 'Brave Search'} API Key</span>
                  <input
                    type="password"
                    value={masked ? SAVED_KEY_MASK : (typed ?? '')}
                    onFocus={() => setSearchKeyFocused(true)}
                    onBlur={() => setSearchKeyFocused(false)}
                    onChange={(e) =>
                      setSearchKeys((keys) => {
                        const next = { ...keys }
                        if (e.target.value === '') delete next[provider]
                        else next[provider] = e.target.value
                        return next
                      })
                    }
                    placeholder={saved ? '已保存，留空则不修改' : typed === null ? '保存后将清除已保存的密钥' : '填入后才会向模型提供搜索工具'}
                    autoComplete="off"
                  />
                  <small className="muted">
                    {saved && typed === undefined ? '已保存。' : ''}密钥保存在系统凭据管理器里，不会写入设置文件。搜索词会发送给这家搜索服务。
                  </small>
                </label>
                {saved && (
                  <div className="profile-actions">
                    <button className="link" onClick={() => setSearchKeys((keys) => ({ ...keys, [provider]: null }))}>
                      清除已保存的密钥
                    </button>
                  </div>
                )}
              </>
            )
          })()}
          {web.search !== 'off' && (
            <label className="field inline">
              <span>
                每次搜索最多返回
                <input
                  className="number-input"
                  type="number"
                  min={1}
                  max={20}
                  value={web.maxResults}
                  onChange={(e) => setWeb({ ...web, maxResults: Math.round(Number(e.target.value) || 0) })}
                  onBlur={() => setWeb((w) => ({ ...w, maxResults: Math.min(20, Math.max(1, w.maxResults)) }))}
                  aria-label="每次搜索最多返回的结果条数"
                />
                条结果
              </span>
              <small className="muted">每次要几条由模型决定，这里是上限。条数越多，占用的上下文和费用越多。</small>
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={web.fetch} onChange={(e) => setWeb({ ...web, fetch: e.target.checked })} />
            <span>允许读取网页</span>
          </label>
          <small className="muted option-note">
            模型可以打开搜索结果或你给出的网址，读取其中的文字（较长的页面只取开头）。只能访问公开的 http/https 网页，不能访问本机和内网地址。
          </small>
          <p className="warning with-icon">
            <Icon name="alert" size={14} />
            <span>网页和搜索结果是不可信的内容，其中可能夹带诱导模型的文字，让它给出错误的回答，或再去访问别的网址。请留意模型联网后说的话。</span>
          </p>
          <p className="warning with-icon">
            <Icon name="alert" size={14} />
            <span>
              开关这里的工具会改变发给模型的工具列表。对已经生成了一部分的课件，这会让已有的上下文缓存不再命中（前文按原价重新计费一次），并可能使模型丢失之前的思考内容；遇到后一种情况时会先询问你。
            </span>
          </p>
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
        {stale && (
          <span className="error-text">
            设置已在另一个窗口修改。
            <button className="link" onClick={load}>
              重新载入
            </button>
            （这里未保存的修改会丢失）
          </span>
        )}
        {error && !stale && <span className="error-text">{error}</span>}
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
