import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { CACHE_TTLS, fitCache } from '../../../shared/cache'
import { EXPLAIN_LANGUAGES, LANGUAGE_NAMES, LOCALES, type LocaleSetting } from '../../../shared/i18n'
import { t } from '../i18n'
import { moved } from '../order'
import { MAX_CONCURRENCY, MIN_CONCURRENCY, DEFAULT_CONCURRENCY, fitConcurrency, signsIn } from '../../../shared/types'
import type { LessonSettings, SpeechService } from '../../../shared/types'
import type { ApiType, GenerationSettings, LookupSettings, ModelInfo, VectorSets, ProfileDraft, SearchProvider, SettingsView, SummarySettings, TranslationSettings, WebSettings, MinerUSettings, LocalMinerUState } from '../../../shared/types'
import { Icon } from './Icon'
import { KeyInput } from './KeyInput'
import { LessonSettingsSection } from './LessonSettingsSection'
import { withParts } from './withParts'
import { ModelField } from './ModelField'
import { Select } from './Select'
import { UsageStats } from './UsageStats'

/**
 * A profile being edited. `key` follows ProfileDraft: undefined keeps, null clears, a string sets. `account`:
 * who a profile that is used by signing in is signed in to.
 */
type EditProfile = ProfileDraft & { hasKey: boolean; account?: string }

/** Where the reader sees and limits how much of their ChatGPT plan the app uses. */
const CHATGPT_USAGE_URL = 'https://chatgpt.com/settings/usage'


// The Chinese texts in the tables below are the keys of their translations: they are translated where they
// are shown, since the language is not known yet when this file is loaded.

/** Interface types offered in the settings. */
const API_TYPES: Array<{ value: ApiType; label: string }> = [
  { value: 'anthropic-messages', label: 'Anthropic（Messages）' },
  { value: 'openai-responses', label: 'OpenAI（Responses）' },
  { value: 'openai-chatgpt', label: 'OpenAI（ChatGPT 订阅）' },
  { value: 'openai-chat-completions', label: 'OpenAI 兼容（Chat Completions）' },
  { value: 'gemini-interactions', label: 'Gemini（Interactions）' },
]

/** What each interface type means for the address fields. */
const API_HINTS: Record<ApiType, { note: string; official: string; path: string; full: string }> = {
  'anthropic-messages': {
    note: 'Anthropic 的 Messages 接口，以及兼容它的网关。',
    official: 'https://api.anthropic.com',
    path: '/v1/messages',
    full: 'https://example.com/v1/messages',
  },
  'openai-chat-completions': {
    note: 'OpenAI 的 Chat Completions 接口。OpenRouter、DeepSeek 等大多数其他服务也用这种格式。模型不支持推理时，请在模型选择器里关掉思考强度。',
    official: 'https://api.openai.com/v1',
    path: '/chat/completions',
    full: 'https://example.com/v1/chat/completions',
  },
  'openai-responses': {
    note: 'OpenAI 较新的 Responses 接口：能显示推理摘要，并把推理内容带到后面的请求里。其他服务大多不支持，一般只用于 OpenAI 官方。',
    official: 'https://api.openai.com/v1',
    path: '/responses',
    full: 'https://example.com/v1/responses',
  },
  'gemini-interactions': {
    note: 'Google 的 Interactions 接口，用于 Gemini 3 及以后的模型。对话不保存在 Google 一侧，每次请求都发送完整内容。',
    official: 'https://generativelanguage.googleapis.com/v1',
    path: '/interactions',
    full: 'https://example.com/v1/interactions',
  },
  // Signed in to: it has no address to fill in.
  'openai-chatgpt': {
    note: '用自己的 ChatGPT 账号登录，请求计入 ChatGPT 付费订阅的额度，不需要 API key。走的是 OpenAI 的 Responses 接口；免费账号不能用。',
    official: '',
    path: '',
    full: '',
  },
}

/** Shown as dots in the key field when a key is saved. It is not the key and is never sent anywhere. */

interface Props {
  onClose: () => void
  onSaved: (view: SettingsView) => void
}

export function SettingsPage({ onClose, onSaved }: Props) {
  const [view, setView] = useState<SettingsView | null>(null)
  const [profiles, setProfiles] = useState<EditProfile[]>([])
  const listRef = useRef<HTMLDivElement>(null)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [activeId, setActiveId] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [systemPrompt, setSystemPrompt] = useState('')
  const [pagePrompt, setPagePrompt] = useState('')
  const [translationPrompt, setTranslationPrompt] = useState('')
  const [lesson, setLesson] = useState<LessonSettings | null>(null)
  const [speechKeys, setSpeechKeys] = useState<Partial<Record<SpeechService, string | null>>>({})
  const [localeSetting, setLocaleSetting] = useState<LocaleSetting>('system')
  const [explainLanguage, setExplainLanguage] = useState('')
  // A language that is not among those listed is written by hand.
  const [explainOther, setExplainOther] = useState(false)
  const [generation, setGeneration] = useState<GenerationSettings>({ mode: 'all', ahead: 3, autoStart: false })
  const [summary, setSummary] = useState<SummarySettings>({ enabled: true, every: 30, keep: 3 })
  const [web, setWeb] = useState<WebSettings>({ search: 'off', maxResults: 5, fetch: false })
  // A search key being typed: undefined keeps the saved one, null clears it.
  const [searchKeys, setSearchKeys] = useState<Partial<Record<SearchProvider, string | null>>>({})
  // The MinerU token being typed, in the same way.
  const [mineruKey, setMineruKey] = useState<string | null | undefined>(undefined)
  const [mineru, setMineru] = useState<MinerUSettings>({ service: 'cloud', url: '', autoStart: false, home: '' })
  // How things stand with the MinerU in the folder that is typed: asked again whenever an installation moves on.
  const [localMinerU, setLocalMinerU] = useState<LocalMinerUState | null>(null)
  const mineruHome = mineru.home.trim()
  useEffect(() => {
    if (mineru.service !== 'local') return
    let stale = false
    const ask = (): void => {
      void window.tutor.localMinerU(mineruHome).then((state) => {
        if (!stale) setLocalMinerU(state)
      })
    }
    ask()
    const off = window.tutor.onLocalMinerU(ask)
    return () => {
      stale = true
      off()
    }
  }, [mineru.service, mineruHome])
  const [mineruLocalKey, setMineruLocalKey] = useState<string | null | undefined>(undefined)
  const [translation, setTranslation] = useState<TranslationSettings>({ profileId: '', model: '' })
  // The models the profile chosen for translating lists, to pick from. None when it cannot be asked.
  const [translatorModels, setTranslatorModels] = useState<ModelInfo[]>([])
  useEffect(() => {
    setTranslatorModels([])
    if (!translation.profileId) return
    let stale = false
    void window.tutor.listModels(translation.profileId).then((result) => {
      if (!stale && result.ok) setTranslatorModels(result.value)
    })
    return () => {
      stale = true
    }
  }, [translation.profileId])
  const [lookup, setLookup] = useState<LookupSettings>({ profileId: '', model: '', maxResults: 10, siftProfileId: '', siftModel: '' })
  // The embedding models the profile chosen for the search lists, as far as its API can tell them from the others.
  const [embedderModels, setEmbedderModels] = useState<ModelInfo[]>([])
  useEffect(() => {
    setEmbedderModels([])
    if (!lookup.profileId) return
    let stale = false
    void window.tutor.listModels(lookup.profileId, 'embedding').then((result) => {
      if (!stale && result.ok) setEmbedderModels(result.value)
    })
    return () => {
      stale = true
    }
  }, [lookup.profileId])
  // The models the profile chosen for sifting lists, to pick from.
  const [sifterModels, setSifterModels] = useState<ModelInfo[]>([])
  useEffect(() => {
    setSifterModels([])
    if (!lookup.siftProfileId) return
    let stale = false
    void window.tutor.listModels(lookup.siftProfileId).then((result) => {
      if (!stale && result.ok) setSifterModels(result.value)
    })
    return () => {
      stale = true
    }
  }, [lookup.siftProfileId])
  // The sets of vectors the document in this window has. Null: no document is open here.
  const [vectorSets, setVectorSets] = useState<VectorSets | null>(null)
  const loadVectorSets = (): void => {
    void window.tutor.vectorSets().then((result) => setVectorSets(result.ok ? result.value : null))
  }
  useEffect(loadVectorSets, [])
  const addVectorSet = async (): Promise<void> => {
    const result = await window.tutor.renewVectors()
    if (!result.ok) setError(result.message)
    loadVectorSets()
  }
  const removeVectorSet = async (key: string): Promise<void> => {
    const result = await window.tutor.removeVectors(key)
    if (result.ok) setVectorSets(result.value)
    else setError(result.message)
  }
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // The profile the reader is signing in to in their browser. A sign-in left open is given up with the page.
  const [signingIn, setSigningIn] = useState<string | null>(null)
  const signingInRef = useRef(false)
  signingInRef.current = signingIn !== null
  // So are the sign-ins of profiles that were not saved since: they hold only from a save on.
  useEffect(() => () => {
    if (signingInRef.current) void window.tutor.chatgptCancelSignIn()
    void window.tutor.chatgptDiscardSignIns()
  }, [])

  // Set when the settings were saved from another window while this page was open.
  const [stale, setStale] = useState(false)

  const load = useCallback((): void => {
    // What was not saved goes with a reload, the sign-ins that waited for a save among it.
    void window.tutor.chatgptDiscardSignIns()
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
      setTranslationPrompt(loaded.translationPrompt)
      setLesson(loaded.lesson)
      setSpeechKeys({})
      setMineru(loaded.mineru)
      setTranslation(loaded.translation)
      setLookup(loaded.lookup)
      setMineruKey(undefined)
      setMineruLocalKey(undefined)
      setLocaleSetting(loaded.locale)
      setExplainLanguage(loaded.explainLanguage)
      setExplainOther(loaded.explainLanguage !== '' && !EXPLAIN_LANGUAGES.includes(loaded.explainLanguage))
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

  // Chat Completions has no search of its own, so with such a profile in use that choice cannot be made.
  const noNativeSearch = profiles.find((p) => p.id === activeId)?.apiType === 'openai-chat-completions'
  useEffect(() => {
    if (noNativeSearch) setWeb((w) => (w.search === 'native' ? { ...w, search: 'off' } : w))
  }, [noNativeSearch])

  if (!view) return <div className="settings" role="dialog" aria-label={t('设置')} />

  const selected = profiles.find((p) => p.id === selectedId) ?? profiles[0]
  const patch = (change: Partial<EditProfile>): void =>
    setProfiles((list) => list.map((p) => (p.id === selected.id ? { ...p, ...change } : p)))

  // What a sign-in or a sign-out changed is taken over for that profile alone: the rest of the page keeps what
  // was typed. For a profile that is saved as one to sign in to, it holds at once, and is what was saved too.
  const signedAs = (id: string, account: string | null): void => {
    const access = { hasKey: account !== null, account: account ?? undefined }
    setProfiles((list) => list.map((p) => (p.id === id ? { ...p, ...access } : p)))
    setView((v) => v && { ...v, profiles: v.profiles.map((p) => (p.id === id && signsIn(p.apiType) ? { ...p, ...access } : p)) })
  }
  const signIn = async (id: string): Promise<void> => {
    setError(null)
    setSigningIn(id)
    const result = await window.tutor.chatgptSignIn(id)
    setSigningIn(null)
    if (result.ok) signedAs(id, result.value.account)
    else setError(result.message)
  }
  const signOut = async (id: string): Promise<void> => {
    const result = await window.tutor.chatgptSignOut(id)
    if (result.ok) signedAs(id, null)
    else setError(result.message)
  }

  const addProfile = (): void => {
    const id = crypto.randomUUID()
    setProfiles((list) => [
      ...list,
      { id, name: t('配置 {n}', { n: list.length + 1 }), apiType: 'anthropic-messages', cache: fitCache('anthropic-messages'), urlMode: 'base', url: '', model: '', effort: view.defaults.effort, effortEnabled: true, concurrency: DEFAULT_CONCURRENCY, hasKey: false },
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

  // Dragging a profile up or down the list. It takes its new place at once, as soon as the pointer is past
  // the middle of a neighbour. Followed on the window, as the pointer may leave the list.
  const startDrag = (event: React.PointerEvent, id: string): void => {
    if (event.button !== 0) return
    const startY = event.clientY
    let dragging = false
    const move = (e: PointerEvent): void => {
      // A click with a slightly unsteady hand is still a click.
      if (!dragging && Math.abs(e.clientY - startY) < 5) return
      if (!dragging) {
        dragging = true
        setDraggedId(id)
        setSelectedId(id)
      }
      const others = [...(listRef.current?.querySelectorAll<HTMLElement>('.profile-item') ?? [])].filter((row) => row.dataset.id !== id)
      const above = others.filter((row) => {
        const { top, height } = row.getBoundingClientRect()
        return top + height / 2 < e.clientY
      })
      setProfiles((list) => moved(list, id, above.length))
    }
    const stop = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('blur', stop)
      setDraggedId(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('blur', stop)
  }
  const moveByKey = (event: React.KeyboardEvent, id: string, index: number): void => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    event.preventDefault()
    setProfiles((list) => moved(list, id, index + (event.key === 'ArrowUp' ? -1 : 1)))
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    const result = await window.tutor.saveSettings({
      profiles: profiles.map(({ hasKey: _hasKey, account: _account, ...draft }) => draft),
      activeProfileId: activeId,
      systemPrompt,
      pagePrompt,
      translationPrompt,
      locale: localeSetting,
      explainLanguage,
      generation,
      summary,
      web,
      searchKeys,
      mineruKey,
      mineru,
      mineruLocalKey,
      translation,
      lookup,
      lesson: lesson ?? view!.lesson,
      speechKeys,
      revision: view?.revision,
    })
    setSaving(false)
    if (result.ok) onSaved(result.value)
    else setError(result.message)
  }

  // A profile that is signed in to has no address and no key. Signed in to before it is saved as such, the
  // sign-in holds from the save on.
  const plan = signsIn(selected.apiType)
  const saved = view.profiles.find((p) => p.id === selected.id)
  const savedAsPlan = saved !== undefined && signsIn(saved.apiType)

  // The lifetimes the selected profile's API offers for its cache, or null when it offers no choice.
  const ttls = CACHE_TTLS[selected.apiType]
  const TTL_LABELS = { '5m': t('5 分钟'), '1h': t('1 小时'), '30m': t('30 分钟'), '12h': t('12 小时') } as const
  // What caching costs with the chosen API and lifetime. Each case is one whole text, so that a translation
  // can join its sentences in its own way.
  const cacheNote =
    selected.apiType === 'anthropic-messages'
      ? selected.cache.ttl === '1h'
        ? t('每次请求都会带上前面所有页的截图和讲解；缓存后，这些重复的部分按约十分之一的价格计费。保留 1 小时：写入缓存约为正常输入价格的 2 倍，适合两次提问之间经常隔很久的情况。中转接口不支持缓存参数并因此报错时，可以关掉。')
        : t('每次请求都会带上前面所有页的截图和讲解；缓存后，这些重复的部分按约十分之一的价格计费。保留 5 分钟：写入缓存约为正常输入价格的 1.25 倍；停顿超过 5 分钟后，前面的内容会按原价重新计费一次。中转接口不支持缓存参数并因此报错时，可以关掉。')
      : selected.cache.ttl === '12h'
        ? t('每次请求都会带上前面所有页的截图和讲解；缓存后，这些重复的部分按约十分之一的价格计费。保留 12 小时：写入缓存约为正常输入价格的 2.5 倍。这里的设置只支持 GPT-5.6 及以后的模型。更早的模型请保持“开启、30 分钟”：选 12 小时或关闭缓存会被接口拒绝。')
        : t('每次请求都会带上前面所有页的截图和讲解；缓存后，这些重复的部分按约十分之一的价格计费。保留 30 分钟：写入缓存约为正常输入价格的 1.25 倍；这是 OpenAI 的默认行为，程序不发送任何缓存参数。这里的设置只支持 GPT-5.6 及以后的模型。更早的模型请保持“开启、30 分钟”：选 12 小时或关闭缓存会被接口拒绝。')

  // A saved key never comes back to the interface. Its field shows a row of dots as a stand-in,
  // which gives way to an empty box as soon as the field is focused to type a new key.
  const keyPlaceholder =
    selected.key === null ? t('保存后将清除') : selected.hasKey ? t('输入新密钥以替换；留空则保持不变') : t('未保存；留空则使用环境变量')

  return (
    <div className="settings" role="dialog" aria-label={t('设置')}>
      <header className="settings-head">
        {/* No button to close it here: at the right end are the window's own, and Cancel is at the bottom. */}
        <h1>{t('设置')}</h1>
      </header>

      <div className="settings-body">
        <section className="settings-section">
          <h2>{t('界面语言')}</h2>
          <label className="field">
            <Select
              value={localeSetting}
              onChange={(value) => setLocaleSetting(value as LocaleSetting)}
              // Each language under its own name, whatever the interface is in now.
              options={[{ value: 'system', label: t('跟随系统') }, ...LOCALES.map((code) => ({ value: code, label: LANGUAGE_NAMES[code] }))]}
              aria-label={t('界面语言')}
            />
            <small className="muted">
              {t('保存后生效。讲解用哪种语言在下面单独选择。')}
            </small>
          </label>
        </section>

        <section className="settings-section">
          <h2>{t('讲解语言')}</h2>
          <label className="field">
            <Select
              value={explainOther ? 'other' : explainLanguage}
              onChange={(value) => {
                const other = value === 'other'
                setExplainOther(other)
                setExplainLanguage(other ? '' : value)
              }}
              options={[{ value: '', label: t('跟随界面语言') }, ...EXPLAIN_LANGUAGES.map((name) => ({ value: name, label: name })), { value: 'other', label: t('其他…') }]}
              aria-label={t('讲解语言')}
            />
            {explainOther && (
              <input
                type="text"
                value={explainLanguage}
                maxLength={40}
                placeholder={t('语言的名字，例如 日本語')}
                aria-label={t('讲解语言')}
                onChange={(e) => setExplainLanguage(e.target.value)}
              />
            )}
            <small className="muted">
              {t('保存后对之后的请求生效，已经生成的讲解不会改变。提示词里的 {language} 会换成这种语言的名字；课件也翻译成这种语言。')}
            </small>
          </label>
        </section>

        <section className="settings-section">
          <h2>{t('API 配置')}</h2>
          <p className="muted">{t('可以保存多组配置，生成讲解和回答问题时使用标记为“使用中”的那一组。模型在提问框下方选择。')}</p>
          <div className="profiles">
            <div className={draggedId ? 'profile-list dragging' : 'profile-list'} ref={listRef}>
              {profiles.map((p, index) => (
                <button
                  key={p.id}
                  data-id={p.id}
                  className={`profile-item${p.id === selected.id ? ' on' : ''}${p.id === draggedId ? ' dragged' : ''}`}
                  title={profiles.length > 1 ? t('拖动调整顺序（或按 Alt+↑/↓）') : undefined}
                  onClick={() => setSelectedId(p.id)}
                  onPointerDown={(e) => startDrag(e, p.id)}
                  onKeyDown={(e) => moveByKey(e, p.id, index)}
                >
                  <span className="profile-name">{p.name || t('未命名')}</span>
                  {p.id === activeId && <span className="badge">{t('使用中')}</span>}
                </button>
              ))}
              <button className="profile-add" onClick={addProfile}>
                <Icon name="plus" size={14} />
                {t('添加配置')}
              </button>
            </div>

            <div className="profile-form">
              <label className="field">
                <span>{t('名称')}</span>
                <input value={selected.name} onChange={(e) => patch({ name: e.target.value })} />
              </label>

              <label className="field">
                <span>{t('接口类型')}</span>
                <Select
                  value={selected.apiType}
                  onChange={(value) => {
                    const apiType = value as ApiType
                    // A model of the other family would not exist there: none is chosen, and the first one the
                    // endpoint lists is taken when the profile is used.
                    const family = (type: ApiType): string => type.split('-')[0]
                    // Each API has its own cache lifetimes: the short or long one that was chosen carries over as such.
                    const cache = fitCache(apiType, selected.cache)
                    // A key is no sign-in and a sign-in no key: what is saved for the one kind is gone once the other is saved.
                    const kept = saved !== undefined && signsIn(saved.apiType) === signsIn(apiType)
                    // A sign-in made here for a profile that is not saved as such is given up with the kind it was made for.
                    if (signsIn(selected.apiType) && !savedAsPlan && selected.hasKey) void window.tutor.chatgptSignOut(selected.id)
                    const access = { hasKey: kept && saved.hasKey, account: kept ? saved.account : undefined, ...(signsIn(apiType) ? { urlMode: 'base' as const, url: '', key: undefined } : {}) }
                    patch(family(apiType) === family(selected.apiType) ? { apiType, cache, ...access } : { apiType, cache, ...access, model: '' })
                  }}
                  options={API_TYPES.map((type) => ({ value: type.value, label: t(type.label) }))}
                />
                <small className="muted">{t(API_HINTS[selected.apiType].note)}</small>
              </label>

              {plan && (
                <div className="field">
                  <span>{t('ChatGPT 账号')}</span>
                  {selected.hasKey ? (
                    <div className="profile-actions">
                      <span>{selected.account ? t('已登录：{account}', { account: selected.account }) : t('已登录')}</span>
                      <a className="link" href={CHATGPT_USAGE_URL} target="_blank" rel="noreferrer">
                        {t('管理用量')}
                      </a>
                      <button className="link" onClick={() => void signOut(selected.id)}>
                        {t('退出登录')}
                      </button>
                    </div>
                  ) : signingIn === selected.id ? (
                    <div className="profile-actions">
                      <span className="muted" role="status">{t('正在等待浏览器里的登录…')}</span>
                      <button className="link" onClick={() => void window.tutor.chatgptCancelSignIn()}>
                        {t('取消')}
                      </button>
                    </div>
                  ) : (
                    <button className="secondary" onClick={() => void signIn(selected.id)} disabled={signingIn !== null}>
                      {t('用 ChatGPT 登录')}
                    </button>
                  )}
                  {selected.hasKey && !savedAsPlan && <small className="muted">{t('保存设置后生效。不保存就离开设置，这次登录会被撤销。')}</small>}
                  <small className="muted">
                    {t('登录在浏览器里完成，授权页会问是否允许 Digital Tutor 使用你的套餐额度。令牌保存在系统凭据管理器里，不会写入设置文件。用量和上限在 ChatGPT 的设置里查看和调整。')}
                  </small>
                </div>
              )}

              {!plan && (<>
              <div className="field">
                <span>{t('地址类型')}</span>
                <div className="tabs" role="radiogroup" aria-label={t('地址类型')}>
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
                    {t('完整 URL')}
                  </button>
                </div>
              </div>

              <label className="field">
                <span>{selected.urlMode === 'base' ? 'Base URL' : t('完整 URL')}</span>
                <input
                  value={selected.url}
                  onChange={(e) => patch({ url: e.target.value })}
                  placeholder={
                    selected.urlMode === 'base' ? t('留空使用官方地址 {url}', { url: API_HINTS[selected.apiType].official }) : API_HINTS[selected.apiType].full
                  }
                  spellCheck={false}
                />
                <small className="muted">
                  {selected.urlMode !== 'base'
                    ? t('请求会原样发到这个地址，不做任何拼接。')
                    : selected.apiType === 'anthropic-messages'
                      ? t('程序会在后面自动加上 {path}。', { path: API_HINTS[selected.apiType].path })
                      : t('程序会在后面自动加上 {path}。地址通常以 /v1 结尾。', { path: API_HINTS[selected.apiType].path })}
                </small>
              </label>

              <label className="field">
                <span>{t('API Key')}</span>
                <KeyInput
                  key={`${selected.id}:${view.revision}`}
                  typed={selected.key ?? undefined}
                  saved={selected.hasKey && selected.key !== null}
                  stored={() => window.tutor.revealKey({ profile: selected.id })}
                  onChange={(key) => patch({ key })}
                  placeholder={keyPlaceholder}
                  describedBy="key-note"
                />
                <small className="muted" id="key-note">
                  {selected.hasKey && selected.key === undefined
                    ? t('已保存。密钥保存在系统凭据管理器里，不会写入设置文件。')
                    : t('密钥保存在系统凭据管理器里，不会写入设置文件。')}
                </small>
              </label>
              </>)}

              <div className="field">
                <span>{t('提示词缓存')}</span>
                {ttls ? (
                  <>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={selected.cache.enabled}
                        onChange={(e) => patch({ cache: { ...selected.cache, enabled: e.target.checked } })}
                      />
                      <span>{t('开启，保留')}</span>
                      <Select
                        value={selected.cache.ttl}
                        disabled={!selected.cache.enabled}
                        onChange={(value) => patch({ cache: { ...selected.cache, ttl: value === ttls[1] ? ttls[1] : ttls[0] } })}
                        options={ttls.map((ttl) => ({ value: ttl, label: TTL_LABELS[ttl] }))}
                        aria-label={t('缓存保留时间')}
                      />
                    </label>
                    <small className="muted">{cacheNote}</small>
                  </>
                ) : (
                  <>
                  {/* Nothing to choose: what the app goes by is shown all the same, since segments and the clock follow it. */}
                  <label className="check">
                    <input type="checkbox" checked disabled readOnly />
                    <span>{t('开启，保留')}</span>
                    <Select
                      value={selected.cache.ttl}
                      disabled
                      onChange={() => {}}
                      options={[{ value: selected.cache.ttl, label: TTL_LABELS[selected.cache.ttl] }]}
                      aria-label={t('缓存保留时间')}
                    />
                  </label>
                  <small className="muted">
                    {plan
                      ? t('缓存由服务端自动完成，不能关闭，也不能改保留时间。程序按 30 分钟来分段和计时；实际保留多久，OpenAI 没有说明。')
                      : selected.apiType === 'gemini-interactions'
                      ? t('Gemini 由服务端自动缓存，至少保留 5 分钟，没有可以设置的开关和保留时间。重复的部分按约二十分之一的价格计费；Gemini 4 写入缓存约为正常输入价格的 1.25 倍。')
                      : t('这种接口由服务端自动缓存，约保留 30 分钟，没有可以设置的开关和保留时间。')}
                  </small>
                  </>
                )}
              </div>

              <label className="field">
                <span>{t('同时请求数')}</span>
                <input
                  className="number-input"
                  type="number"
                  min={MIN_CONCURRENCY}
                  max={MAX_CONCURRENCY}
                  value={selected.concurrency}
                  onChange={(e) => patch({ concurrency: Math.round(Number(e.target.value) || 0) })}
                  onBlur={() => patch({ concurrency: fitConcurrency(selected.concurrency) })}
                />
                <small className="muted">{t('这组配置同时发出的请求最多几个。讲解、问答、概述、翻译和问答查找都算在内，各个窗口合计；超出的请求排队等候。服务商限制得严就调小。讲解本身始终一页接一页。')}</small>
              </label>

              <div className="profile-actions">
                {selected.id === activeId ? (
                  <span className="badge">{t('使用中')}</span>
                ) : (
                  <button className="secondary" onClick={() => setActiveId(selected.id)}>
                    {t('设为使用中')}
                  </button>
                )}
                {!plan && selected.hasKey && selected.key !== null && (
                  <button className="link" onClick={() => patch({ key: null })}>
                    {t('清除已保存的密钥')}
                  </button>
                )}
                <button className="link danger" onClick={removeProfile} disabled={profiles.length <= 1}>
                  {t('删除这组配置')}
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="settings-section">
          <h2>{t('讲解生成方式')}</h2>
          <p className="muted">{t('讲解总是从第一页开始按顺序生成。这里决定什么时候开始，以及一次生成多少。')}</p>
          <label className="check">
            <input
              type="checkbox"
              checked={generation.autoStart}
              onChange={(e) => setGeneration({ ...generation, autoStart: e.target.checked })}
            />
            <span>{t('打开新课件后自动开始生成')}</span>
          </label>
          <small className="muted option-note">
            {generation.autoStart
              ? t('还没有讲解的课件一打开就开始生成。已经有讲解的课件不会自己接着生成，等你在讲解面板点“继续”。')
              : t('打开课件后什么都不生成，等你在讲解面板点“开始”或“继续”。')}
          </small>
          <label className="check">
            <input type="radio" name="generation-mode" checked={generation.mode === 'all'} onChange={() => setGeneration({ ...generation, mode: 'all' })} />
            <span>{t('打开课件后生成全部页')}</span>
          </label>
          <small className="muted option-note">{t('翻到哪一页都不用等，但没看的页也会花费用。')}</small>
          <label className="check">
            <input type="radio" name="generation-mode" checked={generation.mode === 'ahead'} onChange={() => setGeneration({ ...generation, mode: 'ahead' })} />
            <span>
              {withParts(t('按阅读进度生成，提前生成到当前页之后{n}页'), {
                n: (
                  <input
                    className="number-input"
                    type="number"
                    min={0}
                    max={50}
                    value={generation.ahead}
                    disabled={generation.mode !== 'ahead'}
                    onChange={(e) => setGeneration({ ...generation, ahead: Math.min(50, Math.max(0, Math.round(Number(e.target.value) || 0))) })}
                    aria-label={t('提前生成的页数')}
                  />
                ),
              })}
            </span>
          </label>
          <small className="muted option-note">{t('只为读到的部分花费用。直接跳到后面的页时，需要先把中间的页补上，会等一会儿。')}</small>
        </section>

        <section className="settings-section">
          <h2>{t('长课件分段')}</h2>
          <p className="muted">
            {t('每次请求都要带上前面所有页的截图，页数多了会超出接口的大小限制，费用也越来越高。分段后，每讲完一页就让模型给这一页写一条概述；新的一段从这些概述开始，不再带前面的截图。')}
          </p>
          <label className="check">
            <input type="checkbox" checked={summary.enabled} onChange={(e) => setSummary({ ...summary, enabled: e.target.checked })} />
            <span>
              {withParts(t('给每页生成概述，一段最多{n}页'), {
                n: (
                  <input
                    className="number-input"
                    type="number"
                    min={5}
                    max={100}
                    value={summary.every}
                    disabled={!summary.enabled}
                    onChange={(e) => setSummary({ ...summary, every: Math.round(Number(e.target.value) || 0) })}
                    onBlur={() => setSummary((s) => { const every = Math.min(100, Math.max(5, s.every)); return { ...s, every, keep: Math.min(s.keep, every) } })}
                    aria-label={t('每段的页数')}
                  />
                ),
              })}
            </span>
          </label>
          <label className="check check-sub">
            <span>
              {withParts(t('新的一段开头附上前面最后{n}页的截图和讲解原文'), {
                n: (
                  <input
                    className="number-input"
                    type="number"
                    min={0}
                    max={summary.every}
                    value={summary.keep}
                    disabled={!summary.enabled}
                    onChange={(e) => setSummary({ ...summary, keep: Math.round(Number(e.target.value) || 0) })}
                    onBlur={() => setSummary((s) => ({ ...s, keep: Math.min(s.every, Math.max(0, s.keep)) }))}
                    aria-label={t('附上的页数')}
                  />
                ),
              })}
            </span>
          </label>
          <small className="muted option-note">
            {summary.enabled
              ? t('一段到了页数上限、缓存过期或换了模型时，下一页开始新的一段，开头带上前面各页的概述。附上的几页让讲解在分段处接得上，填 0 则只带概述。模型需要其他页的细节时，会自己取回那一页的截图。')
              : t('整份课件始终是一次对话。大约 150 页以上的课件会因为请求过大而无法继续生成。')}
          </small>
          <small className="muted option-note">{t('修改从下一页起生效，已经生成的内容不变。')}</small>
        </section>

        <section className="settings-section">
          <h2>{t('联网工具')}</h2>
          <label className="field inline">
            <span>{t('网页搜索')}</span>
            <Select
              value={web.search}
              onChange={(value) => setWeb({ ...web, search: value === 'tavily' || value === 'brave' || value === 'native' ? value : 'off' })}
              options={[
                { value: 'off', label: t('关闭') },
                { value: 'tavily', label: 'Tavily' },
                { value: 'brave', label: 'Brave Search' },
                { value: 'native', label: noNativeSearch ? t('模型内建（Chat Completions 接口没有）') : t('模型内建'), disabled: noNativeSearch },
              ]}
            />
          </label>
          {web.search === 'native' && (
            <small className="muted option-note">
              {t('搜索由模型接口自己完成，不需要搜索服务的密钥，按次另外计费，费用不计入这里的用量统计。只有 Anthropic 和 OpenAI Responses 两种接口有内建的搜索；Chat Completions 接口下没有搜索。第三方接口不一定支持，不支持时请求会报错，这时请换一种搜索方式。勾选“允许读取网页”后，Anthropic 接口用它内建的网页读取，其余接口用本程序的。')}
            </small>
          )}
          {web.search !== 'off' && web.search !== 'native' && (() => {
            const provider = web.search
            const typed = searchKeys[provider]
            // Same as a profile's key: a saved key shows as dots until the field is entered or a new one typed.
            const saved = view.searchKeys[provider] && typed !== null
            return (
              <>
                <label className="field">
                  <span>{t('{name} API Key', { name: provider === 'tavily' ? 'Tavily' : 'Brave Search' })}</span>
                  <KeyInput
                    key={`${provider}:${view.revision}`}
                    typed={typed ?? undefined}
                    saved={Boolean(saved)}
                    stored={() => window.tutor.revealKey({ search: provider })}
                    onChange={(key) =>
                      setSearchKeys((keys) => {
                        const next = { ...keys }
                        if (key === undefined) delete next[provider]
                        else next[provider] = key
                        return next
                      })
                    }
                    placeholder={saved ? t('已保存，留空则不修改') : typed === null ? t('保存后将清除已保存的密钥') : t('填入后才会向模型提供搜索工具')}
                  />
                  <small className="muted">
                    {saved && typed === undefined
                      ? t('已保存。密钥保存在系统凭据管理器里，不会写入设置文件。搜索词会发送给这家搜索服务。')
                      : t('密钥保存在系统凭据管理器里，不会写入设置文件。搜索词会发送给这家搜索服务。')}
                  </small>
                </label>
                {saved && (
                  <div className="profile-actions">
                    <button className="link" onClick={() => setSearchKeys((keys) => ({ ...keys, [provider]: null }))}>
                      {t('清除已保存的密钥')}
                    </button>
                  </div>
                )}
              </>
            )
          })()}
          {web.search !== 'off' && web.search !== 'native' && (
            <label className="field inline">
              <span>
                {withParts(t('每次搜索最多返回{n}条结果'), {
                  n: (
                    <input
                      className="number-input"
                      type="number"
                      min={1}
                      max={20}
                      value={web.maxResults}
                      onChange={(e) => setWeb({ ...web, maxResults: Math.round(Number(e.target.value) || 0) })}
                      onBlur={() => setWeb((w) => ({ ...w, maxResults: Math.min(20, Math.max(1, w.maxResults)) }))}
                      aria-label={t('每次搜索最多返回的结果条数')}
                    />
                  ),
                })}
              </span>
              <small className="muted">{t('每次要几条由模型决定，这里是上限。条数越多，占用的上下文和费用越多。')}</small>
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={web.fetch} onChange={(e) => setWeb({ ...web, fetch: e.target.checked })} />
            <span>{t('允许读取网页')}</span>
          </label>
          <small className="muted option-note">
            {t('模型可以打开搜索结果或你给出的网址，读取其中的文字（较长的页面只取开头）。只能访问公开的 http/https 网页，不能访问本机和内网地址。')}
          </small>
          <p className="warning with-icon">
            <Icon name="alert" size={14} />
            <span>{t('网页和搜索结果是不可信的内容，其中可能夹带诱导模型的文字，让它给出错误的回答，或再去访问别的网址。请留意模型联网后说的话。')}</span>
          </p>
          <p className="warning with-icon">
            <Icon name="alert" size={14} />
            <span>
              {t('开关这里的工具会改变发给模型的工具列表。对已经生成了一部分的课件，这会让已有的上下文缓存不再命中（前文按原价重新计费一次），并可能使模型丢失之前的思考内容；遇到后一种情况时会先询问你。')}
            </span>
          </p>
        </section>

        <section className="settings-section">
          <h2>{t('课件翻译')}</h2>
          <p className="muted">
            {t('翻译会把译文盖在课件原来的位置上。为此要先知道每段文字在页面上的位置，这一步由 MinerU 完成。')}
          </p>
          <label className="field inline">
            <span>{t('解析服务')}</span>
            <Select
              value={mineru.service}
              onChange={(value) => setMineru({ ...mineru, service: value === 'local' ? 'local' : 'cloud' })}
              options={[
                { value: 'cloud', label: t('MinerU 云端') },
                { value: 'local', label: t('本机的 MinerU 服务') },
              ]}
            />
          </label>
          {mineru.service === 'local' && (() => {
            const saved = view.mineruLocalKey && mineruLocalKey !== null
            return (
              <>
                <label className="field">
                  <span>{t('服务地址')}</span>
                  <input value={mineru.url} onChange={(e) => setMineru({ ...mineru, url: e.target.value })} placeholder={view.defaults.mineruUrl} spellCheck={false} />
                  <small className="muted">
                    {t('课件只发给这个地址，不经过 MinerU 的服务器。')}
                  </small>
                </label>
                <label className="field">
                  <span>{t('MinerU 所在的文件夹')}</span>
                  <input value={mineru.home} onChange={(e) => setMineru({ ...mineru, home: e.target.value })} placeholder={view.defaults.mineruHome} spellCheck={false} />
                  <small className="muted">{t('安装到这里，也从这里启动。程序和模型都放在这个文件夹里。')}</small>
                </label>
                <div className="field">
                  <span>{t('安装')}</span>
                  {localMinerU?.state === 'installing' ? (
                    <div className="local-mineru">
                      <span className="local-mineru-state">
                        <Icon name="loader" size={15} spin />
                        {localMinerU.stage === 'uv' ? t('正在准备安装工具…')
                          : localMinerU.stage === 'python' ? t('正在准备 Python…')
                            : localMinerU.stage === 'package' ? t('正在安装 MinerU…')
                              : t('正在下载模型（约 2 GB）…')}
                      </span>
                      <button className="secondary" onClick={() => void window.tutor.cancelLocalMinerUInstall()}>{t('取消')}</button>
                      {localMinerU.detail && <small className="muted local-mineru-detail">{localMinerU.detail}</small>}
                    </div>
                  ) : localMinerU?.state === 'installed' ? (
                    <div className="local-mineru">
                      <span className="local-mineru-state"><Icon name="check" size={15} />{t('这个文件夹里已经装有 MinerU。')}</span>
                    </div>
                  ) : (
                    <div className="local-mineru">
                      <span className="local-mineru-state">{t('这个文件夹里还没有 MinerU。')}</span>
                      <button className="secondary" disabled={localMinerU === null} onClick={() => void window.tutor.installLocalMinerU(mineruHome).then(setLocalMinerU)}>
                        {localMinerU?.state === 'failed' ? t('重新安装') : t('安装 MinerU')}
                      </button>
                      {localMinerU?.state === 'failed' && <small className="local-mineru-detail error">{localMinerU.message}</small>}
                      <small className="muted local-mineru-detail">{t('需要联网，下载约 2.6 GB：MinerU 4 的基础包和模型。也可以自己安装，应用只负责连接。')}</small>
                    </div>
                  )}
                </div>
                <label className="check">
                  <input type="checkbox" checked={mineru.autoStart} onChange={(e) => setMineru({ ...mineru, autoStart: e.target.checked })} />
                  <span>{t('需要解析时自动启动服务')}</span>
                </label>
                <p className="muted">
                  {withParts(t('勾选后，点翻译时如果上面的地址没有服务在运行，应用会从这个文件夹启动它，并在退出时关掉。不勾选则要你自己启动（{command}）。'), {
                    command: <code>mineru-kit api-server</code>,
                  })}
                </p>
                <label className="field">
                  <span>{t('服务密钥（可不填）')}</span>
                  <KeyInput
                    key={`mineru-local:${view.revision}`}
                    typed={mineruLocalKey ?? undefined}
                    saved={Boolean(saved)}
                    stored={() => window.tutor.revealKey({ service: 'mineru-local' })}
                    onChange={setMineruLocalKey}
                    placeholder={saved ? t('已保存，留空则不修改') : mineruLocalKey === null ? t('保存后将清除已保存的密钥') : t('只有启动服务时设了密钥才需要')}
                  />
                </label>
                {saved && (
                  <div className="profile-actions">
                    <button className="link" onClick={() => setMineruLocalKey(null)}>
                      {t('清除已保存的密钥')}
                    </button>
                  </div>
                )}
              </>
            )
          })()}
          {mineru.service === 'cloud' && (() => {
            const saved = view.mineruKey && mineruKey !== null
            return (
              <>
                <label className="field">
                  <span>{t('MinerU 令牌')}</span>
                  <KeyInput
                    key={`mineru:${view.revision}`}
                    typed={mineruKey ?? undefined}
                    saved={Boolean(saved)}
                    stored={() => window.tutor.revealKey({ service: 'mineru' })}
                    onChange={setMineruKey}
                    placeholder={saved ? t('已保存，留空则不修改') : mineruKey === null ? t('保存后将清除已保存的密钥') : t('在 mineru.net 的 API 管理页申请')}
                  />
                  <small className="muted">
                    {t('令牌保存在系统凭据管理器里，不会写入设置文件。只有在你点“用 MinerU 解析”时，课件才会上传到 MinerU 的服务器；每份课件只需要解析一次。')}
                  </small>
                </label>
                {saved && (
                  <div className="profile-actions">
                    <button className="link" onClick={() => setMineruKey(null)}>
                      {t('清除已保存的密钥')}
                    </button>
                  </div>
                )}
              </>
            )
          })()}
          {(() => {
            // A profile deleted here takes the choice with it, as it does once saved.
            const translator = profiles.find((p) => p.id === translation.profileId)
            return (
              <>
                <label className="field inline">
                  <span>{t('翻译用的配置')}</span>
                  <Select
                    value={translator?.id ?? ''}
                    onChange={(profileId) => setTranslation({ profileId, model: '' })}
                    options={[{ value: '', label: t('跟随讲解') }, ...profiles.map((p) => ({ value: p.id, label: p.name }))]}
                  />
                </label>
                {translator ? (
                  // Not a label: a press on the list would count as one on the field.
                  <div className="field">
                    <div className="field-head">
                      <label htmlFor="translation-model">{t('翻译用的模型')}</label>
                    </div>
                    <ModelField
                      id="translation-model"
                      value={translation.model}
                      onChange={(model) => setTranslation({ ...translation, model })}
                      models={translatorModels}
                      placeholder={translator.model}
                    />
                    <small className="muted">
                      {t('翻译每一页是一个单独的请求，可以交给便宜的模型。留空则用这组配置自己的模型。修改只影响之后翻译的页。')}
                    </small>
                  </div>
                ) : (
                  <small className="muted option-note">{t('用讲解正在用的那组配置和模型来翻译。')}</small>
                )}
              </>
            )
          })()}
          <div className="field">
            <div className="field-head">
              <label htmlFor="translation-prompt">{t('翻译提示词')}</label>
              <button className="link" onClick={() => setTranslationPrompt(view.defaults.translationPrompt)}>
                {t('恢复默认')}
              </button>
            </div>
            <textarea id="translation-prompt" rows={8} value={translationPrompt} onChange={(e) => setTranslationPrompt(e.target.value)} />
            <small className="muted">
              {withParts(t('{language} 会换成讲解语言的名字。译文按讲解语言分别保存，换一种语言不会丢掉之前的译文。修改只影响之后翻译的页。'), {
                language: <code>{'{language}'}</code>,
              })}
            </small>
          </div>
        </section>

        <section className="settings-section">
          <h2>{t('问答查找')}</h2>
          <p className="muted">
            {t('回答问题时，模型可以查看你在其他页下问过的问题和当时的回答，也可以按内容查找。选了嵌入模型就按含义查找，没有选就按关键词查找。')}
          </p>
          {(() => {
            // Anthropic's API has no embedding models, a ChatGPT plan neither, and a full URL only leads to the conversations.
            const able = profiles.filter((p) => p.apiType !== 'anthropic-messages' && !signsIn(p.apiType) && !(p.urlMode === 'full' && p.url.trim()))
            const embedder = able.find((p) => p.id === lookup.profileId)
            return (
              <>
                <label className="field inline">
                  <span>{t('嵌入模型所在的配置')}</span>
                  <Select
                    value={embedder?.id ?? ''}
                    onChange={(profileId) => setLookup({ ...lookup, profileId, model: '' })}
                    options={[{ value: '', label: t('不用，按关键词查找') }, ...able.map((p) => ({ value: p.id, label: p.name }))]}
                  />
                </label>
                {embedder ? (
                  <div className="field">
                    <div className="field-head">
                      <label htmlFor="lookup-model">{t('嵌入模型')}</label>
                    </div>
                    <ModelField id="lookup-model" value={lookup.model} onChange={(model) => setLookup({ ...lookup, model })} models={embedderModels} />
                    <small className="muted">
                      {t('填这组配置的接口提供的嵌入模型，不是写讲解的模型；留空则按关键词查找。问答的文字会发给它来计算向量，向量保存在课件记录旁边一个单独的文件里。已经有向量的课件会继续用原来的那一套，直到你为它用新的模型再建一套。')}
                    </small>
                  </div>
                ) : (
                  <small className="muted option-note">{t('Anthropic 类型的配置和填了完整 URL 的配置没有嵌入接口，不在可选之列。')}</small>
                )}
              </>
            )
          })()}
          <label className="field inline">
            <span>
              {withParts(t('每次查找最多返回{n}处'), {
                n: (
                  <input
                    className="number-input"
                    type="number"
                    min={1}
                    max={50}
                    value={lookup.maxResults}
                    onChange={(e) => setLookup({ ...lookup, maxResults: Math.round(Number(e.target.value) || 0) })}
                    onBlur={() => setLookup((l) => ({ ...l, maxResults: Math.min(50, Math.max(1, l.maxResults)) }))}
                    aria-label={t('每次查找最多返回的处数')}
                  />
                ),
              })}
            </span>
            <small className="muted">{t('每次要几处由模型决定，不说时是 5 处，这里是上限。按含义查找时，不相关的问答也会排进来凑数，所以不宜太多。')}</small>
          </label>
          {(() => {
            // A profile deleted here takes the choice with it, as it does once saved.
            const sifter = profiles.find((p) => p.id === lookup.siftProfileId)
            return (
              <>
                <label className="field inline">
                  <span>{t('筛选结果用的配置')}</span>
                  <Select
                    value={sifter?.id ?? ''}
                    onChange={(siftProfileId) => setLookup({ ...lookup, siftProfileId, siftModel: '' })}
                    options={[{ value: '', label: t('不筛选') }, ...profiles.map((p) => ({ value: p.id, label: p.name }))]}
                  />
                </label>
                {sifter ? (
                  <div className="field">
                    <div className="field-head">
                      <label htmlFor="sift-model">{t('筛选结果用的模型')}</label>
                    </div>
                    <ModelField id="sift-model" value={lookup.siftModel} onChange={(siftModel) => setLookup({ ...lookup, siftModel })} models={sifterModels} placeholder={sifter.model} />
                    <small className="muted">
                      {t('查找到的问答先交给这个模型，由它判断哪些和要找的内容有关，只有相关的才交给讲解的模型。每次查找多一个请求，可以交给便宜的模型。留空则用这组配置自己的模型。')}
                    </small>
                  </div>
                ) : (
                  <small className="muted option-note">
                    {t('查找到的问答原样交给讲解的模型。按含义查找总会找到最接近的几处，其中不相关的也会留在对话里。')}
                  </small>
                )}
              </>
            )
          })()}
          {vectorSets && (
            <div className="field">
              <div className="field-head">
                <label>{t('当前课件的向量')}</label>
                <button className="link" onClick={loadVectorSets}>
                  {t('刷新')}
                </button>
              </div>
              {vectorSets.sets.length === 0 ? (
                <small className="muted">{t('这份课件还没有向量。')}</small>
              ) : (
                <ul className="vector-sets">
                  {vectorSets.sets.map((set) => (
                    <li key={set.key}>
                      <span>
                        {set.profile} · {set.model}
                      </span>
                      <small className="muted">
                        {[t('{count} / {total} 条问答', { count: set.count, total: set.total }), set.inUse ? t('查找时在用') : '', set.usable ? '' : t('配置不可用')].filter(Boolean).join(' · ')}
                      </small>
                      <button className="link" onClick={() => void removeVectorSet(set.key)}>
                        {t('删除这一套')}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {vectorSets.chosen && !vectorSets.sets.some((set) => set.chosen) && (
                <button className="link" onClick={() => void addVectorSet()}>
                  {t('用已保存的嵌入模型 {model} 建一套', { model: vectorSets.chosen.model })}
                </button>
              )}
              <small className="muted">
                {t('向量保存在这份课件记录旁边的 embeddings.jsonl 里，一个嵌入模型一套。查找时用设置里所选模型的那一套；课件没有那一套时，用最新的一套还能用的。删除向量不影响问答本身，这个文件丢了也只是重新计算。建立和删除都立即生效，不用点保存。')}
              </small>
            </div>
          )}
        </section>

        {lesson && <LessonSettingsSection view={view} lesson={lesson} onLesson={setLesson} keys={speechKeys} onKeys={setSpeechKeys} />}

        <section className="settings-section">
          <h2>{t('提示词')}</h2>
          <p className="muted">
            {t('修改从下一次请求起生效，已经开始的课件也一样。已有的讲解不会变。')}
          </p>
          <div className="field">
            <div className="field-head">
              <label htmlFor="system-prompt">{t('系统提示词')}</label>
              <button className="link" onClick={() => setSystemPrompt(view.defaults.systemPrompt)}>
                {t('恢复默认')}
              </button>
            </div>
            <textarea id="system-prompt" rows={10} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} />
          </div>
          <div className="field">
            <div className="field-head">
              <label htmlFor="page-prompt">{t('用户提示词（每页随截图一起发送）')}</label>
              <button className="link" onClick={() => setPagePrompt(view.defaults.pagePrompt)}>
                {t('恢复默认')}
              </button>
            </div>
            <textarea id="page-prompt" rows={3} value={pagePrompt} onChange={(e) => setPagePrompt(e.target.value)} />
            <small className="muted">
              {withParts(t('可以使用 {page}（当前页码）、{total}（总页数）和 {language}（讲解语言的名字）。'), {
                page: <code>{'{page}'}</code>,
                total: <code>{'{total}'}</code>,
                language: <code>{'{language}'}</code>,
              })}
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
            {withParts(t('设置已在另一个窗口修改。{reload}（这里未保存的修改会丢失）'), {
              reload: (
                <button className="link" onClick={load}>
                  {t('重新载入')}
                </button>
              ),
            })}
          </span>
        )}
        {error && !stale && <span className="error-text">{error}</span>}
        <button className="secondary" onClick={onClose}>
          {t('取消')}
        </button>
        <button className="primary" onClick={() => void save()} disabled={saving}>
          {saving ? t('正在保存…') : t('保存')}
        </button>
      </footer>
    </div>
  )
}
