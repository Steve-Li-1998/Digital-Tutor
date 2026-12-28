import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type {
  ApiProfile, ApiType, Effort, GenerationSettings, LookupSettings, SearchProvider, SummarySettings, TranslationSettings, WebSettings, SettingsDraft, SettingsView, MinerUSettings, LessonSettings, SpeechService } from '../shared/types'
import { API_TYPES, DEFAULT_CONCURRENCY, EFFORTS, SPEECH_SERVICES, apiTypeOf, fitConcurrency, signsIn } from '../shared/types'
import { readConnection } from './chatgpt'
import { fitCache } from '../shared/cache'
import { knownLocale, type LocaleSetting } from '../shared/i18n'
import { DEFAULT_EFFORT, DEFAULT_LESSON_PROMPT, DEFAULT_PAGE_PROMPT, DEFAULT_SYSTEM_PROMPT, DEFAULT_TRANSLATION_PROMPT } from './config'
import { t } from './i18n'
import { defaultMinerUHome } from './mineruLocal'

/** Where API keys live. In the app this is the operating system's credential store. */
export interface SecretStore {
  get(profileId: string): string | null
  set(profileId: string, key: string): void
  delete(profileId: string): void
}

export type StoredProfile = Omit<ApiProfile, 'hasKey' | 'account'>

/** What is written to settings.json. It never contains a key. */
export interface StoredSettings {
  profiles: StoredProfile[]
  activeProfileId: string
  systemPrompt: string
  locale: LocaleSetting
  explainLanguage: string
  pagePrompt: string
  translationPrompt: string
  generation: GenerationSettings
  summary: SummarySettings
  web: WebSettings
  mineru: MinerUSettings
  translation: TranslationSettings
  lookup: LookupSettings
  lesson: LessonSettings
}

/** The most search results the setting can allow; both search services take up to this many. */
export const MAX_SEARCH_RESULTS = 20
/** The most places the setting lets a search of the questions and answers answer with. */
export const MAX_LOOKUP_RESULTS = 50
export const SEARCH_PROVIDERS: SearchProvider[] = ['tavily', 'brave']
/** Where a search service's key is kept in the secret store, next to the profiles' keys. */
const searchKeyId = (provider: SearchProvider): string => `search-${provider}`
/** Where the token for MinerU's service is kept in the secret store. */
const MINERU_KEY_ID = 'mineru'
/** And the key of a MinerU service the reader runs themselves. */
const MINERU_LOCAL_KEY_ID = 'mineru-local'
/** Where the key of a speech service is kept. */
const speechKeyId = (service: SpeechService): string => `speech-${service}`
/** Where such a service listens unless it was started otherwise. */
export const DEFAULT_MINERU_URL = 'http://127.0.0.1:8000'

/** Bounds of the segment length a reader can set. */
export const MIN_SEGMENT_PAGES = 5
export const MAX_SEGMENT_PAGES = 100


/**
 * The settings of a first start. The profile gets an id of its own like any other, so the key of an earlier
 * installation's profile is never taken for this one's.
 */
export function defaultSettings(): StoredSettings {
  const id = randomUUID()
  return {
    profiles: [{ id, name: 'Anthropic', apiType: 'anthropic-messages', cache: fitCache('anthropic-messages'), urlMode: 'base', url: '', model: '', effort: DEFAULT_EFFORT, effortEnabled: true, concurrency: DEFAULT_CONCURRENCY }],
    activeProfileId: id,
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    locale: 'system',
    explainLanguage: '',
    pagePrompt: DEFAULT_PAGE_PROMPT,
    translationPrompt: DEFAULT_TRANSLATION_PROMPT,
    // Nothing is generated (and nothing is spent) until the reader presses start, unless they opt in.
    generation: { mode: 'all', ahead: 3, autoStart: false },
    // Long PDFs are cut into segments so that no request has to carry every page.
    summary: { enabled: true, every: 30, keep: 3 },
    web: { search: 'off', maxResults: 5, fetch: false },
    mineru: { service: 'cloud', url: DEFAULT_MINERU_URL, autoStart: false, home: '' },
    translation: { profileId: '', model: '' },
    lookup: { profileId: '', model: '', maxResults: 10, siftProfileId: '', siftModel: '' },
    lesson: {
      prompt: DEFAULT_LESSON_PROMPT,
      speak: 'aliyun',
      listen: 'aliyun',
      // The models and voices the two services' documentation led with at the end of 2026. Names of this kind change often: all of them can be set.
      aliyun: { url: '', speakModel: 'cosyvoice-v3-flash', voice: 'longanyang', listenModel: 'fun-asr-realtime' },
      volcengine: { appId: '', speakResource: 'seed-tts-2.0', voice: 'zh_female_vv_uranus_bigtts', listenResource: 'volc.seedasr.sauc.duration' },
      // The app does not know how much a model can hold: the reader says at what size a lesson is condensed.
      digestDuring: null,
      digestAtRest: null,
    },
  }
}

/**
 * The profile pages are translated with, with the model chosen for translating. Null when none was chosen:
 * a page is then translated with whatever the explanations are written with.
 */
export function translatorOf(settings: StoredSettings): StoredProfile | null {
  const profile = settings.profiles.find((p) => p.id === settings.translation.profileId)
  return profile ? { ...profile, model: settings.translation.model || profile.model } : null
}

/**
 * Whether a profile's endpoint can have embedding models: Anthropic's API has none, a full URL leads to the
 * conversations only, and a ChatGPT plan is for replies alone.
 */
export const canEmbed = (profile: { apiType: ApiType; urlMode: 'base' | 'full'; url: string }): boolean =>
  profile.apiType !== 'anthropic-messages' && !signsIn(profile.apiType) && !(profile.urlMode === 'full' && profile.url.trim() !== '')

/**
 * The profile whose endpoint embeds the questions and answers, with the embedding model as its model. Null
 * when none is chosen, or the profile no longer has such models: what was asked is then searched by its words.
 */
export function embedderOf(settings: StoredSettings): StoredProfile | null {
  const profile = settings.profiles.find((p) => p.id === settings.lookup.profileId)
  return profile && settings.lookup.model && canEmbed(profile) ? { ...profile, model: settings.lookup.model } : null
}

/**
 * The profile that sifts what a search of the questions and answers found, with the model chosen for it. Null
 * when none was chosen: all that was found goes back.
 */
export function sifterOf(settings: StoredSettings): StoredProfile | null {
  const profile = settings.profiles.find((p) => p.id === settings.lookup.siftProfileId)
  return profile ? { ...profile, model: settings.lookup.siftModel || profile.model } : null
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** Turns whatever is on disk into valid settings, falling back to defaults field by field. */
export function normalize(raw: unknown): StoredSettings {
  const base = defaultSettings()
  if (typeof raw !== 'object' || raw === null) return base
  const input = raw as Record<string, unknown>
  const seen = new Set<string>()
  const profiles: StoredProfile[] = []
  // Caching used to be one setting for all profiles: a profile saved then starts with what that said.
  const shared = typeof input.cache === 'object' && input.cache !== null ? (input.cache as Record<string, unknown>) : null
  for (const item of Array.isArray(input.profiles) ? input.profiles : []) {
    if (typeof item !== 'object' || item === null) continue
    const p = item as Record<string, unknown>
    const id = text(p.id).trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    // Settings saved before this field existed are Anthropic profiles.
    const apiType = apiTypeOf(p.apiType) ?? 'anthropic-messages'
    profiles.push({
      id,
      name: text(p.name).trim() || '未命名',
      apiType,
      cache: fitCache(apiType, typeof p.cache === 'object' && p.cache !== null ? (p.cache as Record<string, unknown>) : shared),
      // A profile that is signed in to goes to OpenAI itself and has no address of its own.
      urlMode: p.urlMode === 'full' && !signsIn(apiType) ? 'full' : 'base',
      url: signsIn(apiType) ? '' : text(p.url).trim(),
      // Empty: none chosen yet. The first model the endpoint lists is taken when the profile is first used.
      model: text(p.model).trim(),
      effort: EFFORTS.includes(p.effort as Effort) ? (p.effort as Effort) : DEFAULT_EFFORT,
      effortEnabled: typeof p.effortEnabled === 'boolean' ? p.effortEnabled : true,
      concurrency: fitConcurrency(p.concurrency),
    })
  }
  if (profiles.length === 0) profiles.push(...base.profiles)
  const active = text(input.activeProfileId)
  const generation = (
    typeof input.generation === 'object' && input.generation !== null ? input.generation : {}
  ) as Record<string, unknown>
  const ahead = Math.round(Number(generation.ahead))
  const summary = (typeof input.summary === 'object' && input.summary !== null ? input.summary : {}) as Record<string, unknown>
  const every = Math.round(Number(summary.every))
  const segment = Number.isFinite(every) ? Math.min(MAX_SEGMENT_PAGES, Math.max(MIN_SEGMENT_PAGES, every)) : base.summary.every
  const keep = Math.round(Number(summary.keep))
  const web = (typeof input.web === 'object' && input.web !== null ? input.web : {}) as Record<string, unknown>
  const maxResults = Math.round(Number(web.maxResults))
  const mineru = (typeof input.mineru === 'object' && input.mineru !== null ? input.mineru : {}) as Record<string, unknown>
  const translation = (typeof input.translation === 'object' && input.translation !== null ? input.translation : {}) as Record<string, unknown>
  // A profile that is gone takes the choice with it: its model is no model of another profile.
  const translator = seen.has(text(translation.profileId)) ? text(translation.profileId) : ''
  const lookup = (typeof input.lookup === 'object' && input.lookup !== null ? input.lookup : {}) as Record<string, unknown>
  const embedder = seen.has(text(lookup.profileId)) ? text(lookup.profileId) : ''
  const lookupMax = Math.round(Number(lookup.maxResults))
  const sifter = seen.has(text(lookup.siftProfileId)) ? text(lookup.siftProfileId) : ''
  const lesson = (typeof input.lesson === 'object' && input.lesson !== null ? input.lesson : {}) as Record<string, unknown>
  const aliyun = (typeof lesson.aliyun === 'object' && lesson.aliyun !== null ? lesson.aliyun : {}) as Record<string, unknown>
  const volcengine = (typeof lesson.volcengine === 'object' && lesson.volcengine !== null ? lesson.volcengine : {}) as Record<string, unknown>
  const service = (value: unknown, fallback: SpeechService): SpeechService => (SPEECH_SERVICES.includes(value as SpeechService) ? (value as SpeechService) : fallback)
  const named = (value: unknown, fallback: string): string => text(value).trim() || fallback
  const tokens = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 1000 ? Math.round(value) : null)
  return {
    profiles,
    activeProfileId: seen.has(active) ? active : profiles[0].id,
    // Kept as saved, also when it is a default from an earlier version: only the reader changes it.
    systemPrompt: text(input.systemPrompt).trim() ? text(input.systemPrompt) : base.systemPrompt,
    pagePrompt: text(input.pagePrompt).trim() ? text(input.pagePrompt) : base.pagePrompt,
    translationPrompt: text(input.translationPrompt).trim() ? text(input.translationPrompt) : base.translationPrompt,
    locale: knownLocale(input.locale) ?? 'system',
    // A name, written into a sentence of the prompt: one line, and not a text of its own.
    explainLanguage: text(input.explainLanguage).replace(/\s+/g, ' ').trim().slice(0, 40),
    generation: {
      mode: generation.mode === 'ahead' ? 'ahead' : 'all',
      ahead: Number.isFinite(ahead) ? Math.min(50, Math.max(0, ahead)) : base.generation.ahead,
      autoStart: typeof generation.autoStart === 'boolean' ? generation.autoStart : base.generation.autoStart,
    },
    summary: {
      enabled: typeof summary.enabled === 'boolean' ? summary.enabled : base.summary.enabled,
      every: segment,
      keep: Math.min(segment, Number.isFinite(keep) ? Math.max(0, keep) : base.summary.keep),
    },
    web: {
      search: web.search === 'native' ? 'native' : SEARCH_PROVIDERS.includes(web.search as SearchProvider) ? (web.search as SearchProvider) : 'off',
      maxResults: Number.isFinite(maxResults) ? Math.min(MAX_SEARCH_RESULTS, Math.max(1, maxResults)) : base.web.maxResults,
      fetch: web.fetch === true,
    },
    mineru: { service: mineru.service === 'local' ? 'local' : 'cloud', url: text(mineru.url).trim() || base.mineru.url, autoStart: mineru.autoStart === true, home: text(mineru.home).trim() },
    translation: { profileId: translator, model: translator ? text(translation.model).trim() : '' },
    lookup: {
      profileId: embedder,
      model: embedder ? text(lookup.model).trim() : '',
      maxResults: Number.isFinite(lookupMax) ? Math.min(MAX_LOOKUP_RESULTS, Math.max(1, lookupMax)) : base.lookup.maxResults,
      siftProfileId: sifter,
      siftModel: sifter ? text(lookup.siftModel).trim() : '',
    },
    lesson: {
      prompt: text(lesson.prompt).trim() ? text(lesson.prompt) : base.lesson.prompt,
      speak: service(lesson.speak, base.lesson.speak),
      listen: service(lesson.listen, base.lesson.listen),
      aliyun: {
        url: text(aliyun.url).trim(),
        speakModel: named(aliyun.speakModel, base.lesson.aliyun.speakModel),
        voice: named(aliyun.voice, base.lesson.aliyun.voice),
        listenModel: named(aliyun.listenModel, base.lesson.aliyun.listenModel),
      },
      volcengine: {
        appId: text(volcengine.appId).trim(),
        speakResource: named(volcengine.speakResource, base.lesson.volcengine.speakResource),
        voice: named(volcengine.voice, base.lesson.volcengine.voice),
        listenResource: named(volcengine.listenResource, base.lesson.volcengine.listenResource),
      },
      digestDuring: tokens(lesson.digestDuring),
      digestAtRest: tokens(lesson.digestAtRest),
    },
  }
}

/** Returns a message for the first problem in a draft, or null when it can be saved. */
export function validateDraft(draft: SettingsDraft): string | null {
  if (!Array.isArray(draft.profiles) || draft.profiles.length === 0) return t('至少需要一组 API 配置。')
  const ids = new Set<string>()
  for (const p of draft.profiles) {
    const label = p.name?.trim() || t('未命名')
    if (!p.id?.trim() || ids.has(p.id)) return t('配置“{label}”的标识重复或为空。', { label })
    ids.add(p.id)
    if (!p.name?.trim()) return t('每组配置都需要一个名称。')
    if (!API_TYPES.includes(p.apiType)) return t('配置“{label}”的接口类型暂未支持。', { label })
    const url = p.url?.trim() ?? ''
    if (p.urlMode === 'full' && !url) return t('配置“{label}”选择了完整 URL，但没有填写地址。', { label })
    if (url) {
      let parsed: URL | null = null
      try {
        parsed = new URL(url)
      } catch {
        parsed = null
      }
      if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
        return t('配置“{label}”的地址不是有效的 http(s) 网址。', { label })
      }
    }
  }
  if (!ids.has(draft.activeProfileId)) return t('请选择一组正在使用的配置。')
  const search = draft.web?.search
  if (search && search !== 'off' && search !== 'native' && !SEARCH_PROVIDERS.includes(search)) return t('不支持这个搜索服务。')
  if (!draft.systemPrompt?.trim()) return t('系统提示词不能为空。')
  if (!draft.pagePrompt?.trim()) return t('用户提示词不能为空。')
  if (!draft.translationPrompt?.trim()) return t('翻译提示词不能为空。')
  if (!draft.lesson?.prompt?.trim()) return t('课堂提示词不能为空。')
  const speechUrl = draft.lesson.aliyun?.url?.trim() ?? ''
  if (speechUrl && !/^wss:\/\/[^\s/]+/i.test(speechUrl)) return t('阿里云语音服务的地址要以 wss:// 开头。')
  if (draft.mineru?.service === 'local' && !/^https?:\/\/[^\s/]+/i.test(draft.mineru.url?.trim() ?? '')) return t('本机 MinerU 服务的地址要以 http:// 或 https:// 开头。')
  return null
}

/** Settings on disk (settings.json) plus the keys in the secret store. */
export class SettingsStore {
  private current: StoredSettings
  private revision = 0

  constructor(
    private readonly file: string,
    private readonly secrets: SecretStore,
  ) {
    this.current = this.read()
  }

  private read(): StoredSettings {
    if (!existsSync(this.file)) return defaultSettings()
    try {
      return normalize(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch {
      return defaultSettings()
    }
  }

  get(): StoredSettings {
    return this.current
  }

  activeProfile(): StoredProfile {
    return this.current.profiles.find((p) => p.id === this.current.activeProfileId) ?? this.current.profiles[0]
  }

  activeKey(): string | null {
    return this.secrets.get(this.activeProfile().id)
  }

  view(): SettingsView {
    return {
      ...this.current,
      revision: this.revision,
      profiles: this.current.profiles.map((p) => {
        const secret = this.secrets.get(p.id)
        if (!signsIn(p.apiType)) return { ...p, hasKey: secret !== null }
        const connection = readConnection(secret)
        return { ...p, hasKey: connection !== null, ...(connection ? { account: connection.email } : {}) }
      }),
      searchKeys: { tavily: this.searchKey('tavily') !== null, brave: this.searchKey('brave') !== null },
      mineruKey: this.mineruKey() !== null,
      mineruLocalKey: this.mineruLocalKey() !== null,
      speechKeys: { aliyun: this.speechKey('aliyun') !== null, volcengine: this.speechKey('volcengine') !== null },
      defaults: { systemPrompt: DEFAULT_SYSTEM_PROMPT, pagePrompt: DEFAULT_PAGE_PROMPT, translationPrompt: DEFAULT_TRANSLATION_PROMPT, lessonPrompt: DEFAULT_LESSON_PROMPT, mineruUrl: DEFAULT_MINERU_URL, mineruHome: defaultMinerUHome(), model: '', effort: DEFAULT_EFFORT },
    }
  }

  profile(id: string): StoredProfile | undefined {
    return this.current.profiles.find((p) => p.id === id)
  }

  searchKey(provider: SearchProvider): string | null {
    return this.secrets.get(searchKeyId(provider))
  }

  /** The token for MinerU's layout analysis, if one is saved. */
  mineruKey(): string | null {
    return this.secrets.get(MINERU_KEY_ID)
  }

  /** The key of the reader's own MinerU service, if one is saved. */
  mineruLocalKey(): string | null {
    return this.secrets.get(MINERU_LOCAL_KEY_ID)
  }

  /** The key of a speech service, if one is saved. */
  speechKey(service: SpeechService): string | null {
    return this.secrets.get(speechKeyId(service))
  }

  keyOf(id: string): string | null {
    return this.secrets.get(id)
  }

  /** Makes a profile the active one and sets its model (and effort, when given), keeping everything else. */
  select(profileId: string, model: string, effort?: Effort, effortEnabled?: boolean): SettingsView {
    return this.save({
      ...this.current,
      activeProfileId: profileId,
      profiles: this.current.profiles.map((p) => (p.id === profileId ? { ...p, model: model.trim(), effort: effort ?? p.effort, effortEnabled: effortEnabled ?? p.effortEnabled } : p)),
    })
  }

  /** Validates and saves a draft. Throws an Error with a user-facing message if it is invalid. */
  save(draft: SettingsDraft): SettingsView {
    if (draft.revision !== undefined && draft.revision !== this.revision) {
      throw new Error(t('设置已经在另一个窗口修改过。请重新载入设置后再修改，以免覆盖那边的改动。'))
    }
    const problem = validateDraft(draft)
    if (problem) throw new Error(problem)
    const next = normalize({
      ...draft,
      profiles: draft.profiles.map(({ key: _key, ...profile }) => profile),
      searchKeys: undefined,
      mineruKey: undefined,
      mineruLocalKey: undefined,
      speechKeys: undefined,
      revision: undefined,
    })
    // Write through a temporary file so a crash cannot leave half a settings file.
    const temp = `${this.file}.tmp`
    writeFileSync(temp, JSON.stringify(next, null, 2), 'utf8')
    renameSync(temp, this.file)

    const kept = new Set(next.profiles.map((p) => p.id))
    for (const old of this.current.profiles) {
      const now = next.profiles.find((p) => p.id === old.id)
      // What is kept for a profile that is signed in to is no key, and a key is no sign-in: neither outlives
      // the profile's change from the one kind to the other.
      if (!now || signsIn(now.apiType) !== signsIn(old.apiType)) this.secrets.delete(old.id)
    }
    for (const p of draft.profiles) {
      // A sign-in is made and ended by the reader's own steps, never by what a draft says.
      if (signsIn(p.apiType)) continue
      if (p.key === null || p.key?.trim() === '') this.secrets.delete(p.id)
      else if (typeof p.key === 'string') this.secrets.set(p.id, p.key.trim())
    }
    for (const provider of SEARCH_PROVIDERS) {
      const key = draft.searchKeys?.[provider]
      if (key === null || key?.trim() === '') this.secrets.delete(searchKeyId(provider))
      else if (typeof key === 'string') this.secrets.set(searchKeyId(provider), key.trim())
    }
    if (draft.mineruKey === null || draft.mineruKey?.trim() === '') this.secrets.delete(MINERU_KEY_ID)
    else if (typeof draft.mineruKey === 'string') this.secrets.set(MINERU_KEY_ID, draft.mineruKey.trim())
    if (draft.mineruLocalKey === null || draft.mineruLocalKey?.trim() === '') this.secrets.delete(MINERU_LOCAL_KEY_ID)
    else if (typeof draft.mineruLocalKey === 'string') this.secrets.set(MINERU_LOCAL_KEY_ID, draft.mineruLocalKey.trim())
    for (const service of SPEECH_SERVICES) {
      const key = draft.speechKeys?.[service]
      if (key === null || key?.trim() === '') this.secrets.delete(speechKeyId(service))
      else if (typeof key === 'string') this.secrets.set(speechKeyId(service), key.trim())
    }
    this.current = next
    this.revision += 1
    return this.view()
  }
}
