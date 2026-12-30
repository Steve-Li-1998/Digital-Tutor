import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SPEECH_DEFAULTS, type SettingsDraft } from '../shared/types'
import { DEFAULT_LESSON_PROMPT, DEFAULT_PAGE_PROMPT, DEFAULT_SYSTEM_PROMPT, DEFAULT_TRANSLATION_PROMPT, fillPagePrompt, fillSystemPrompt } from './config'
import { defaultMinerUHome } from './mineruLocal'
import { SettingsStore, canEmbed, defaultSettings, embedderOf, normalize, sifterOf, translatorOf, validateDraft, type SecretStore } from './settings'
import { writeConnection } from './chatgpt'

class MemorySecrets implements SecretStore {
  readonly keys = new Map<string, string>()
  get = (id: string): string | null => this.keys.get(id) ?? null
  set = (id: string, key: string): void => void this.keys.set(id, key)
  delete = (id: string): void => void this.keys.delete(id)
}

/** The settings of a first start. The id of their profile is new every time. */
const fresh = (): ReturnType<typeof defaultSettings> => {
  const settings = defaultSettings()
  const id = expect.any(String)
  return { ...settings, activeProfileId: id, profiles: [{ ...settings.profiles[0], id }] }
}

const tmpFile = (): string => join(mkdtempSync(join(tmpdir(), 'tutor-settings-')), 'settings.json')

function draft(overrides: Partial<SettingsDraft> = {}): SettingsDraft {
  return {
    profiles: [
      { id: 'default', name: 'Anthropic', apiType: 'anthropic-messages', urlMode: 'base', url: '', model: 'm1', effort: 'medium', effortEnabled: true, cache: { enabled: true, ttl: '5m' }, concurrency: 4 },
      { id: 'proxy', name: '代理', apiType: 'anthropic-messages', urlMode: 'full', url: 'https://proxy.example/v1/messages', model: 'm2', effort: 'high', effortEnabled: true, cache: { enabled: true, ttl: '5m' }, concurrency: 4 },
    ],
    activeProfileId: 'proxy',
    systemPrompt: 'S',
    lesson: defaultSettings().lesson,
    pagePrompt: 'page {page}/{total}',
    translationPrompt: 'into {language}',
    locale: 'system',
    explainLanguage: '',
    generation: { mode: 'ahead', ahead: 3, autoStart: true },
    summary: { enabled: true, every: 40, keep: 0 },
    web: { search: 'off', maxResults: 5, fetch: false },
    mineru: { service: 'cloud', url: 'http://127.0.0.1:8000', autoStart: false, home: '' },
    translation: { profileId: '', model: '' },
    lookup: { profileId: '', model: '', maxResults: 10, siftProfileId: '', siftModel: '' },
    ...overrides,
  }
}

describe('fillPagePrompt', () => {
  it('fills every placeholder', () => {
    expect(fillPagePrompt('第 {page} 页，共 {total} 页（{page}）', 3, 48)).toBe('第 3 页，共 48 页（3）')
    expect(fillPagePrompt('没有占位符', 1, 2)).toBe('没有占位符')
  })
})

describe('normalize', () => {
  it('falls back to defaults for junk', () => {
    expect(normalize(null)).toEqual(fresh())
    expect(normalize({ profiles: 'x', systemPrompt: '  ' })).toEqual(fresh())
  })
  it('keeps the saved system prompt as it is, also one that was the default of an earlier version', () => {
    // The default before this one: a formula on its own line stood between single dollar signs.
    const earlier = DEFAULT_SYSTEM_PROMPT.replace('$$...$$', () => '$...$')
    expect(earlier).not.toBe(DEFAULT_SYSTEM_PROMPT)
    expect(normalize({ systemPrompt: earlier }).systemPrompt).toBe(earlier)
    expect(normalize({}).systemPrompt).toBe(DEFAULT_SYSTEM_PROMPT)
    expect(DEFAULT_SYSTEM_PROMPT).toContain('$$...$$ for one on a line of its own.')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('```html')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('```svg')
    // The default no longer names a language: it has a place for the one in the settings.
    expect(DEFAULT_SYSTEM_PROMPT).toContain('Explain in {language}.')
    expect(fillSystemPrompt(DEFAULT_SYSTEM_PROMPT, 'Deutsch')).toContain('Explain in Deutsch.')
    expect(fillPagePrompt('{page}/{total} in {language}', 2, 9, 'English')).toBe('2/9 in English')
    expect(normalize({}).locale).toBe('system')
    expect(normalize({ locale: 'de' }).locale).toBe('de')
    expect(normalize({ locale: 'klingon' }).locale).toBe('system')
    expect(normalize({ locale: 'zh' }).locale).toBe('zh-Hans')
    // The language of the explanations: the interface's when none is named, and a name of one line.
    expect(normalize({}).explainLanguage).toBe('')
    expect(normalize({ explainLanguage: '  日本語\n ' }).explainLanguage).toBe('日本語')
    expect(normalize({ explainLanguage: 7 }).explainLanguage).toBe('')
    expect(DEFAULT_SYSTEM_PROMPT).toContain('Mermaid')
    expect(DEFAULT_SYSTEM_PROMPT).not.toContain('current time')
  })
  it('repeats three pages after a summary by default, and never more than a segment holds', () => {
    expect(normalize({ summary: { enabled: true, every: 40 } }).summary).toEqual({ enabled: true, every: 40, keep: 3 })
    expect(normalize({ summary: { every: 10, keep: 0 } }).summary.keep).toBe(0)
    expect(normalize({ summary: { every: 10, keep: 25 } }).summary.keep).toBe(10)
    expect(normalize({ summary: { every: 10, keep: -4 } }).summary.keep).toBe(0)
  })
  it('drops broken and duplicate profiles and repairs the active id', () => {
    const result = normalize({
      profiles: [{ id: 'a', name: 'A', url: ' https://a.example ', model: '' }, { id: 'a', name: 'dup' }, { name: 'no id' }, 7],
      activeProfileId: 'gone',
      systemPrompt: 'S',
      pagePrompt: 'P',
    })
    expect(result.profiles).toEqual([
      { id: 'a', name: 'A', apiType: 'anthropic-messages', urlMode: 'base', url: 'https://a.example', model: '', effort: 'medium', effortEnabled: true, cache: { enabled: true, ttl: '5m' }, concurrency: 3 },
    ])
    expect(result.activeProfileId).toBe('a')
    expect(result.systemPrompt).toBe('S')
  })
  it('keeps a known interface type and treats a missing or unknown one as Anthropic', () => {
    const types = normalize({
      profiles: [
        { id: 'a', name: 'A', apiType: 'openai-chat-completions' },
        { id: 'b', name: 'B', apiType: 'something-else' },
        { id: 'c', name: 'C' },
        // As two of them were called before every name said which API it is.
        { id: 'd', name: 'D', apiType: 'openai' },
        { id: 'e', name: 'E', apiType: 'anthropic' },
        { id: 'f', name: 'F', apiType: 'gemini-interactions' },
      ],
    }).profiles.map((p) => p.apiType)
    expect(types).toEqual(['openai-chat-completions', 'anthropic-messages', 'anthropic-messages', 'openai-chat-completions', 'anthropic-messages', 'gemini-interactions'])
  })
  it('keeps valid generation settings and repairs invalid ones', () => {
    // By default nothing starts until the reader presses start.
    expect(normalize({}).generation).toEqual({ mode: 'all', ahead: 3, autoStart: false })
    expect(normalize({ generation: { mode: 'ahead', ahead: 5, autoStart: true } }).generation).toEqual({ mode: 'ahead', ahead: 5, autoStart: true })
    // Settings saved before the start option existed get the default too.
    expect(normalize({ generation: { mode: 'ahead', ahead: 5 } }).generation.autoStart).toBe(false)
    expect(normalize({ generation: { mode: 'weird', ahead: 'x', autoStart: 'yes' } }).generation).toEqual({ mode: 'all', ahead: 3, autoStart: false })
    expect(normalize({ generation: { mode: 'ahead', ahead: 999 } }).generation.ahead).toBe(50)
    expect(normalize({ generation: { mode: 'ahead', ahead: -4 } }).generation.ahead).toBe(0)
  })
  it('keeps a number of requests at the same time within its bounds, and gives a profile saved without one the usual', () => {
    const of = (concurrency?: unknown): number => normalize({ profiles: [{ id: 'a', name: 'A', concurrency }] }).profiles[0].concurrency
    expect([of(), of(1), of(16), of(200), of(0), of(-3), of(500), of(2.6), of('8'), of(Number.NaN)]).toEqual([3, 1, 16, 200, 1, 1, 200, 3, 3, 3])
    expect(normalize({}).profiles[0].concurrency).toBe(3)
  })

  it('keeps valid cache settings and repairs invalid ones', () => {
    const of = (raw: unknown): unknown => normalize(raw).profiles.map((p) => p.cache)
    const profile = (apiType: string, cache?: unknown): unknown => ({ id: apiType, name: apiType, apiType, cache })
    // Each profile has its own, in the lifetimes its API offers.
    expect(of({ profiles: [profile('anthropic-messages', { enabled: false, ttl: '1h' }), profile('openai-responses', { enabled: true, ttl: '12h' })] })).toEqual([
      { enabled: false, ttl: '1h' },
      { enabled: true, ttl: '12h' },
    ])
    // A lifetime of another API becomes the one in the same place; junk becomes the default.
    expect(of({ profiles: [profile('anthropic-messages', { enabled: true, ttl: '12h' }), profile('openai-responses', { enabled: 'yes', ttl: '2d' })] })).toEqual([
      { enabled: true, ttl: '1h' },
      { enabled: true, ttl: '30m' },
    ])
    // Chat Completions has nothing to choose.
    expect(of({ profiles: [profile('openai-chat-completions', { enabled: false, ttl: '1h' })] })).toEqual([{ enabled: true, ttl: '30m' }])
    // Settings from when caching was one setting for all: every profile starts with what it said.
    expect(of({ cache: { enabled: false, ttl: '1h' }, profiles: [profile('anthropic-messages'), profile('openai-responses')] })).toEqual([
      { enabled: false, ttl: '1h' },
      { enabled: false, ttl: '12h' },
    ])
    expect(normalize({ cache: { enabled: false, ttl: '1h' } })).not.toHaveProperty('cache')
  })
})

describe('validateDraft', () => {
  it('accepts a good draft', () => expect(validateDraft(draft())).toBeNull())
  it('rejects bad input with a message', () => {
    expect(validateDraft(draft({ profiles: [] }))).toMatch('至少')
    expect(validateDraft(draft({ activeProfileId: 'nope' }))).toMatch('正在使用')
    expect(validateDraft(draft({ systemPrompt: ' ' }))).toMatch('系统提示词')
    expect(validateDraft(draft({ pagePrompt: '' }))).toMatch('用户提示词')
    const bad = (patch: object): SettingsDraft => draft({ profiles: [{ ...draft().profiles[1], ...patch }], activeProfileId: 'proxy' })
    expect(validateDraft(bad({ url: '' }))).toMatch('完整 URL')
    expect(validateDraft(bad({ url: 'ftp://x' }))).toMatch('有效')
    expect(validateDraft(bad({ url: 'not a url' }))).toMatch('有效')
    // No model is fine: the first one the endpoint lists is taken when the profile is used.
    expect(validateDraft(bad({ model: ' ' }))).toBeNull()
    expect(validateDraft(bad({ apiType: 'something-else' }))).toMatch('暂未支持')
    expect(validateDraft(bad({ apiType: 'gemini-interactions' }))).toBeNull()
    expect(validateDraft(bad({ apiType: 'openai-chat-completions' }))).toBeNull()
    expect(validateDraft(bad({ apiType: 'openai-responses' }))).toBeNull()
    expect(validateDraft(bad({ name: '' }))).toMatch('名称')
  })
})

describe('SettingsStore', () => {
  it('refuses a draft made from settings that were saved again since, and takes one made from the latest', () => {
    const store = new SettingsStore(tmpFile(), new MemorySecrets())
    const opened = store.view().revision
    // Another window saves first.
    const saved = store.save(draft({ systemPrompt: 'theirs', revision: opened }))
    expect(saved.revision).toBe(opened + 1)
    expect(() => store.save(draft({ systemPrompt: 'mine', revision: opened }))).toThrow('另一个窗口')
    expect(store.get().systemPrompt).toBe('theirs')
    expect(store.save(draft({ systemPrompt: 'mine', revision: saved.revision })).systemPrompt).toBe('mine')
    // Picking a model is a save as well.
    expect(store.select('default', 'some-model').revision).toBe(opened + 3)
    expect(JSON.stringify(store.get())).not.toContain('revision')
  })
  it('starts with defaults and reports no key', () => {
    const store = new SettingsStore(tmpFile(), new MemorySecrets())
    const view = store.view()
    expect(view.profiles).toEqual([{ ...fresh().profiles[0], hasKey: false }])
    expect(view.defaults).toEqual({ systemPrompt: DEFAULT_SYSTEM_PROMPT, pagePrompt: DEFAULT_PAGE_PROMPT, translationPrompt: DEFAULT_TRANSLATION_PROMPT, lessonPrompt: DEFAULT_LESSON_PROMPT, mineruUrl: 'http://127.0.0.1:8000', mineruHome: defaultMinerUHome(), model: '', effort: 'medium' })
  })

  it('saves settings without ever writing a key to the file', () => {
    const file = tmpFile()
    const secrets = new MemorySecrets()
    const store = new SettingsStore(file, secrets)
    const d = draft()
    d.profiles[1].key = ' sk-secret '
    const view = store.save(d)

    expect(view.activeProfileId).toBe('proxy')
    expect(view.profiles.map((p) => p.hasKey)).toEqual([false, true])
    expect(secrets.keys.get('proxy')).toBe('sk-secret')
    expect(readFileSync(file, 'utf8')).not.toContain('sk-secret')
    expect(store.activeProfile().model).toBe('m2')
    expect(store.activeKey()).toBe('sk-secret')

    // A new store reads the same settings back from disk.
    expect(new SettingsStore(file, secrets).get()).toEqual(store.get())
  })

  it('keeps, replaces and clears keys as the draft says', () => {
    const secrets = new MemorySecrets()
    const store = new SettingsStore(tmpFile(), secrets)
    const first = draft()
    first.profiles[0].key = 'k-default'
    first.profiles[1].key = 'k-proxy'
    store.save(first)

    const second = draft()
    second.profiles[1].key = null // clear; profile 0 has no `key` field, so it is kept
    store.save(second)
    expect(secrets.keys.get('default')).toBe('k-default')
    expect(secrets.keys.has('proxy')).toBe(false)
  })

  it('keeps the MinerU token in the secret store only, and sets, keeps and clears it like the other keys', () => {
    const file = tmpFile()
    const secrets = new MemorySecrets()
    const store = new SettingsStore(file, secrets)
    expect(store.view().mineruKey).toBe(false)
    expect(store.save(draft({ mineruKey: ' tok-123 ' })).mineruKey).toBe(true)
    expect(store.mineruKey()).toBe('tok-123')
    expect(readFileSync(file, 'utf8')).not.toContain('tok-123')
    expect(readFileSync(file, 'utf8')).not.toContain('mineruKey')
    expect(store.save(draft()).mineruKey).toBe(true)
    expect(store.save(draft({ mineruKey: null })).mineruKey).toBe(false)
    expect(secrets.keys.has('mineru')).toBe(false)
  })

  it('keeps the address of an own MinerU service, wants it to be one, and keeps the key of that service apart', () => {
    const secrets = new MemorySecrets()
    const store = new SettingsStore(tmpFile(), secrets)
    expect(store.get().mineru).toEqual({ service: 'cloud', url: 'http://127.0.0.1:8000', autoStart: false, home: '' })
    expect(() => store.save(draft({ mineru: { service: 'local', url: 'localhost:8000', autoStart: false, home: '' } }))).toThrow()
    const view = store.save(draft({ mineru: { service: 'local', url: ' http://192.168.1.5:8000 ', autoStart: false, home: '' }, mineruLocalKey: 'k1' }))
    expect(view.mineru).toEqual({ service: 'local', url: 'http://192.168.1.5:8000', autoStart: false, home: '' })
    expect([view.mineruLocalKey, view.mineruKey]).toEqual([true, false])
    expect(store.mineruLocalKey()).toBe('k1')
    // An address is not asked for while the hosted service is the one in use.
    expect(store.save(draft({ mineru: { service: 'cloud', url: '', autoStart: false, home: '' } })).mineru).toEqual({ service: 'cloud', url: 'http://127.0.0.1:8000', autoStart: false, home: '' })
  })

  it('translates with the profile and model chosen for it, and with those of the explanations when none is', () => {
    const store = new SettingsStore(tmpFile(), new MemorySecrets())
    expect(store.save(draft()).translation).toEqual({ profileId: '', model: '' })
    expect(translatorOf(store.get())).toBeNull()

    // A model of its own, or the one the profile has.
    expect(store.save(draft({ translation: { profileId: 'default', model: ' small ' } })).translation).toEqual({ profileId: 'default', model: 'small' })
    expect(translatorOf(store.get())).toMatchObject({ id: 'default', model: 'small' })
    store.save(draft({ translation: { profileId: 'default', model: '' } }))
    expect(translatorOf(store.get())).toMatchObject({ id: 'default', model: 'm1' })

    // Its profile is deleted: translating goes with the explanations again.
    store.save(draft({ translation: { profileId: 'proxy', model: 'small' } }))
    expect(store.save(draft({ profiles: [draft().profiles[0]], activeProfileId: 'default', translation: { profileId: 'proxy', model: 'small' } })).translation).toEqual({ profileId: '', model: '' })
    expect(translatorOf(store.get())).toBeNull()

    // Settings saved before there was such a choice, and junk.
    expect(normalize({}).translation).toEqual({ profileId: '', model: '' })
    expect(normalize({ translation: { profileId: 7, model: 'x' } }).translation).toEqual({ profileId: '', model: '' })
  })

  it('searches what was asked with the embedding model chosen for it, where the profile can have one', () => {
    const openai = { id: 'oa', name: 'OpenAI', apiType: 'openai-chat-completions' as const, urlMode: 'base' as const, url: '', model: 'gpt', effort: 'medium' as const, effortEnabled: true, cache: { enabled: true, ttl: '5m' as const }, concurrency: 4 }
    const profiles = [...draft().profiles, openai]
    const store = new SettingsStore(tmpFile(), new MemorySecrets())
    expect(store.save(draft({ profiles })).lookup).toEqual({ profileId: '', model: '', maxResults: 10, siftProfileId: '', siftModel: '' })
    expect(embedderOf(store.get())).toBeNull()

    expect(store.save(draft({ profiles, lookup: { profileId: 'oa', model: ' text-embedding-3-small ', maxResults: 10, siftProfileId: '', siftModel: '' } })).lookup).toEqual({ profileId: 'oa', model: 'text-embedding-3-small', maxResults: 10, siftProfileId: '', siftModel: '' })
    expect(embedderOf(store.get())).toMatchObject({ id: 'oa', model: 'text-embedding-3-small' })

    // No model: the model the profile writes with is no embedding model.
    store.save(draft({ profiles, lookup: { profileId: 'oa', model: '', maxResults: 10, siftProfileId: '', siftModel: '' } }))
    expect(embedderOf(store.get())).toBeNull()
    // Anthropic's API has no embedding models, and a full URL only leads to the conversations.
    store.save(draft({ profiles, lookup: { profileId: 'default', model: 'x', maxResults: 10, siftProfileId: '', siftModel: '' } }))
    expect(embedderOf(store.get())).toBeNull()
    store.save(draft({ profiles: [...draft().profiles, { ...openai, urlMode: 'full', url: 'https://example.com/v1/chat/completions' }], lookup: { profileId: 'oa', model: 'x', maxResults: 10, siftProfileId: '', siftModel: '' } }))
    expect(embedderOf(store.get())).toBeNull()

    // Its profile is deleted, settings from before there was such a choice, and junk.
    expect(store.save(draft({ lookup: { profileId: 'oa', model: 'x', maxResults: 10, siftProfileId: '', siftModel: '' } })).lookup).toEqual({ profileId: '', model: '', maxResults: 10, siftProfileId: '', siftModel: '' })
    expect(normalize({}).lookup).toEqual({ profileId: '', model: '', maxResults: 10, siftProfileId: '', siftModel: '' })
    expect(normalize({ lookup: { profileId: 7, model: 'x', maxResults: 10, siftProfileId: '', siftModel: '' } }).lookup).toEqual({ profileId: '', model: '', maxResults: 10, siftProfileId: '', siftModel: '' })
    // How many places a search may answer with is kept within bounds.
    expect(normalize({ lookup: { maxResults: 999 } }).lookup.maxResults).toBe(50)
    expect(normalize({ lookup: { maxResults: 0 } }).lookup.maxResults).toBe(1)
    expect(normalize({ lookup: { maxResults: 'many' } }).lookup.maxResults).toBe(10)

    // What was found is sifted with the profile and model chosen for that, or not at all.
    expect(sifterOf(store.get())).toBeNull()
    store.save(draft({ profiles, lookup: { profileId: '', model: '', maxResults: 10, siftProfileId: 'default', siftModel: ' small ' } }))
    expect(sifterOf(store.get())).toMatchObject({ id: 'default', model: 'small' })
    store.save(draft({ profiles, lookup: { profileId: '', model: '', maxResults: 10, siftProfileId: 'default', siftModel: '' } }))
    expect(sifterOf(store.get())).toMatchObject({ id: 'default', model: 'm1' })
    expect(store.save(draft({ lookup: { profileId: '', model: '', maxResults: 10, siftProfileId: 'oa', siftModel: 'x' } })).lookup).toMatchObject({ siftProfileId: '', siftModel: '' })
  })

  it('removes the key of a deleted profile', () => {
    const secrets = new MemorySecrets()
    const store = new SettingsStore(tmpFile(), secrets)
    const first = draft()
    first.profiles[1].key = 'k-proxy'
    store.save(first)
    store.save(draft({ profiles: [draft().profiles[0]], activeProfileId: 'default' }))
    expect(secrets.keys.has('proxy')).toBe(false)
  })

  it('refuses an invalid draft and leaves everything unchanged', () => {
    const file = tmpFile()
    const store = new SettingsStore(file, new MemorySecrets())
    const before = store.get()
    expect(() => store.save(draft({ systemPrompt: '' }))).toThrow('系统提示词')
    expect(store.get()).toBe(before)
  })

  it('survives a corrupt settings file', () => {
    const file = tmpFile()
    writeFileSync(file, '{ not json', 'utf8')
    expect(new SettingsStore(file, new MemorySecrets()).get()).toEqual(fresh())
  })

  it('gives the first profile an id of its own, which stays once the settings are saved', () => {
    const file = tmpFile()
    const secrets = new MemorySecrets()
    secrets.set('default', 'key-of-an-earlier-installation')
    const store = new SettingsStore(file, secrets)
    const { id } = store.get().profiles[0]
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    expect(store.get().activeProfileId).toBe(id)
    expect(store.view().profiles[0].hasKey).toBe(false)
    expect(new SettingsStore(tmpFile(), secrets).get().profiles[0].id).not.toBe(id)

    store.save({ ...store.get(), profiles: [{ ...store.get().profiles[0], key: 'mine' }] })
    const again = new SettingsStore(file, secrets)
    expect(again.get().profiles[0].id).toBe(id)
    expect(again.activeKey()).toBe('mine')
    expect(secrets.keys.get('default')).toBe('key-of-an-earlier-installation')
  })

  it('keeps a profile that is signed in to ChatGPT without an address, and says who is signed in', () => {
    const secrets = new MemorySecrets()
    const store = new SettingsStore(tmpFile(), secrets)
    const plan = { id: 'plan', name: 'ChatGPT', apiType: 'openai-chatgpt', urlMode: 'full', url: 'https://example.com/v1/responses', model: '', effort: 'medium', effortEnabled: true, cache: { enabled: false, ttl: '12h' }, concurrency: 3 } as const
    store.save(draft({ profiles: [...draft().profiles, plan] }))
    expect(store.profile('plan')).toMatchObject({ apiType: 'openai-chatgpt', urlMode: 'base', url: '', cache: { enabled: true, ttl: '30m' } })
    expect(store.view().profiles.at(-1)).toMatchObject({ hasKey: false })
    expect(canEmbed(store.profile('plan')!)).toBe(false)

    secrets.set('plan', writeConnection({ client: 'oaiapp_1', subject: 'user-1', email: 'reader@example.com', access: 'A', refresh: 'R', expiresAt: 1 }))
    expect(store.view().profiles.at(-1)).toMatchObject({ hasKey: true, account: 'reader@example.com' })
    // What a draft says of a key neither ends the sign-in nor replaces it.
    store.save({ ...draft({ profiles: [...draft().profiles, { ...plan, key: null }] }), revision: store.view().revision })
    store.save({ ...draft({ profiles: [...draft().profiles, { ...plan, key: 'sk-typed' }] }), revision: store.view().revision })
    expect(store.view().profiles.at(-1)).toMatchObject({ hasKey: true, account: 'reader@example.com' })
    // A key is not taken for a sign-in.
    secrets.set('plan', 'sk-a-key')
    expect(store.view().profiles.at(-1)).toMatchObject({ hasKey: false })
  })

  it('drops what is kept for a profile when it changes between a key and a sign-in', () => {
    const secrets = new MemorySecrets()
    const store = new SettingsStore(tmpFile(), secrets)
    const next = (apiType: 'openai-chatgpt' | 'openai-responses', key?: string): void => {
      const [first, second] = draft().profiles
      store.save({ ...draft({ profiles: [first, { ...second, apiType, urlMode: 'base', url: '', cache: { enabled: true, ttl: '30m' }, ...(key ? { key } : {}) }] }), revision: store.view().revision })
    }
    next('openai-responses', 'sk-a-key')
    expect(secrets.get('proxy')).toBe('sk-a-key')
    // Its key would otherwise be read as a sign-in, and found to be none.
    next('openai-chatgpt')
    expect(secrets.get('proxy')).toBeNull()
    secrets.set('proxy', writeConnection({ client: 'oaiapp_1', subject: 'u', email: '', access: 'A', refresh: 'R', expiresAt: 1 }))
    // And its tokens would be sent as a key to wherever the profile points.
    next('openai-responses')
    expect(secrets.get('proxy')).toBeNull()
    // Between two kinds that both have a key, the key stays.
    next('openai-responses', 'sk-b')
    store.save({ ...draft({ profiles: [draft().profiles[0], { ...draft().profiles[1], apiType: 'openai-chat-completions', urlMode: 'base', url: '' }] }), revision: store.view().revision })
    expect(secrets.get('proxy')).toBe('sk-b')
  })
})

describe('the settings of a lesson', () => {
  const account = { id: 'a1', name: 'Mine', service: 'volcengine' as const, url: '', appId: '', region: '' }

  it('start with a prompt, no account with a speech service and no sizes', () => {
    const { lesson } = defaultSettings()
    expect(lesson).toEqual({ prompt: DEFAULT_LESSON_PROMPT, accounts: [], speak: { account: '', model: '', voice: '' }, listen: { account: '', model: '' }, digestDuring: null, digestAtRest: null })
    expect(normalize({}).lesson).toEqual(lesson)
  })

  it('keep what was set and fall back field by field', () => {
    const { lesson } = normalize({
      lesson: {
        prompt: 'MINE',
        accounts: [{ id: ' a1 ', name: '', service: 'aliyun', url: ' wss://ws.example/x ', appId: '12' }, { id: 'a2', name: 'Volc', service: 'volcengine', url: 'wss://no', appId: ' 12 ' }, { id: 'a2', name: 'Twice', service: 'aliyun' }, { id: 'a3', service: 'nobody' }],
        speak: { account: 'a2', model: ' my-resource ', voice: '' },
        listen: { account: 'gone', model: 'its-model' },
        digestDuring: 120000.4,
        digestAtRest: 'many',
      },
    })
    expect(lesson).toMatchObject({ prompt: 'MINE', digestDuring: 120000, digestAtRest: null })
    // An account has the fields of its own service only.
    expect(lesson.accounts).toEqual([{ id: 'a1', name: '未命名', service: 'aliyun', url: 'wss://ws.example/x', appId: '', region: '' }, { id: 'a2', name: 'Volc', service: 'volcengine', url: '', appId: '12', region: '' }])
    expect(lesson.speak).toEqual({ account: 'a2', model: 'my-resource', voice: SPEECH_DEFAULTS.volcengine.voice })
    // An account that is gone takes its model with it: the first there is stands in, with what its service starts with.
    expect(lesson.listen).toEqual({ account: 'a1', model: SPEECH_DEFAULTS.aliyun.listen })
  })

  it('make accounts of what was set for each service before there were accounts', () => {
    const old = { prompt: 'MINE', speak: 'volcengine', listen: 'aliyun', aliyun: { url: '', speakModel: 'a-speak', voice: 'a-voice', listenModel: 'a-listen' }, volcengine: { appId: ' 12 ', speakResource: 'v-speak', voice: 'v-voice', listenResource: 'v-listen' }, digestDuring: 100000, digestAtRest: 50000 }
    // A service nothing was entered for, with no key kept, becomes no account.
    const one = normalize({ lesson: old }).lesson
    expect(one.accounts).toEqual([{ id: 'volcengine', name: '火山引擎（豆包语音）', service: 'volcengine', url: '', appId: '12', region: '' }])
    expect(one.speak).toEqual({ account: 'volcengine', model: 'v-speak', voice: 'v-voice' })
    expect(one.listen).toEqual({ account: 'volcengine', model: SPEECH_DEFAULTS.volcengine.listen })
    // With its key kept it does, under the id its key is kept by.
    const both = normalize({ lesson: old }, (id) => id === 'aliyun').lesson
    expect(both.accounts.map((a) => a.id)).toEqual(['aliyun', 'volcengine'])
    expect(both.listen).toEqual({ account: 'aliyun', model: 'a-listen' })
    expect(both).toMatchObject({ prompt: 'MINE', digestDuring: 100000, digestAtRest: 50000 })
    expect(normalize({ lesson: { speak: 'aliyun', listen: 'aliyun' } }).lesson.accounts).toEqual([])

    // The store asks its keys, so a key entered before is found again without being entered anew.
    const file = tmpFile()
    writeFileSync(file, JSON.stringify({ ...defaultSettings(), lesson: { ...old, volcengine: { ...old.volcengine, appId: '' } } }))
    const secrets = new MemorySecrets()
    secrets.set('speech-volcengine', 'sk-old')
    const store = new SettingsStore(file, secrets)
    expect(store.get().lesson.accounts.map((a) => a.id)).toEqual(['volcengine'])
    expect(store.view().speechKeys).toEqual({ volcengine: true })
    expect(store.speechKey(store.get().lesson.speak.account)).toBe('sk-old')
  })

  it('are refused without a prompt, with an account without a name, or with an address that is no wss address', () => {
    const lesson = defaultSettings().lesson
    const aliyun = { ...account, service: 'aliyun' as const }
    expect(validateDraft(draft({ lesson: { ...lesson, prompt: ' ' } }))).toContain('课堂提示词')
    expect(validateDraft(draft({ lesson: { ...lesson, accounts: [{ ...aliyun, url: 'https://x.example' }] } }))).toContain('wss://')
    expect(validateDraft(draft({ lesson: { ...lesson, accounts: [{ ...aliyun, url: 'wss://x.example/y' }] } }))).toBeNull()
    expect(validateDraft(draft({ lesson: { ...lesson, accounts: [{ ...account, name: ' ' }] } }))).toContain('名称')
    expect(validateDraft(draft({ lesson: { ...lesson, accounts: [account, account] } }))).toContain('Mine')
  })

  it('give an account of the later services the fields of its own service, and take an https address only', () => {
    const { lesson } = normalize({
      lesson: {
        accounts: [
          { id: 'e', name: 'Eleven', service: 'elevenlabs', url: ' https://api.eu.residency.elevenlabs.io ', appId: '1', region: 'eastus' },
          { id: 'z', name: 'Azure', service: 'azure', url: 'https://no', region: ' westeurope ' },
          { id: 'm', name: 'Mini', service: 'minimax', url: '', region: 'x' },
        ],
        speak: { account: 'z', model: 'left over', voice: '' },
        listen: { account: 'z', model: '' },
      },
    })
    expect(lesson.accounts).toEqual([
      { id: 'e', name: 'Eleven', service: 'elevenlabs', url: 'https://api.eu.residency.elevenlabs.io', appId: '', region: '' },
      { id: 'z', name: 'Azure', service: 'azure', url: '', appId: '', region: 'westeurope' },
      { id: 'm', name: 'Mini', service: 'minimax', url: '', appId: '', region: '' },
    ])
    expect(lesson.speak.voice).toBe(SPEECH_DEFAULTS.azure.voice)
    expect(lesson.listen.model).toBe('zh-CN')
    const mine = defaultSettings().lesson
    const eleven = { ...account, service: 'elevenlabs' as const }
    expect(validateDraft(draft({ lesson: { ...mine, accounts: [{ ...eleven, url: 'wss://x.example' }] } }))).toContain('https://')
    expect(validateDraft(draft({ lesson: { ...mine, accounts: [{ ...eleven, service: 'minimax', url: 'https://api.minimax.io' }] } }))).toBeNull()
  })

  it('keep the key of each account with the other keys, never in the file, and no longer than the account', () => {
    const file = tmpFile()
    const secrets = new MemorySecrets()
    const store = new SettingsStore(file, secrets)
    expect(store.view().speechKeys).toEqual({})
    const lesson = { ...defaultSettings().lesson, accounts: [account, { ...account, id: 'a2', name: 'Other' }] }
    const saved = store.save(draft({ lesson, speechKeys: { a1: ' sk-speech ', a2: 'sk-other', gone: 'sk-nobody' } }))
    expect(saved.speechKeys).toEqual({ a1: true, a2: true })
    expect(store.speechKey('a1')).toBe('sk-speech')
    expect(secrets.get('speech-gone')).toBeNull()
    expect(saved.lesson.speak.account).toBe('a1')
    expect(readFileSync(file, 'utf8')).not.toContain('sk-speech')
    // Left out of a draft, a key stays; null removes it.
    expect(store.save(draft({ lesson })).speechKeys.a1).toBe(true)
    expect(store.save(draft({ lesson, speechKeys: { a1: null } })).speechKeys).toEqual({ a1: false, a2: true })
    // The key of one service is none of the other's, and a key goes with its account.
    store.save(draft({ lesson, speechKeys: { a1: 'sk-again' } }))
    store.save(draft({ lesson: { ...lesson, accounts: [{ ...account, service: 'aliyun' }] } }))
    expect(secrets.get('speech-a1')).toBeNull()
    expect(secrets.get('speech-a2')).toBeNull()
  })
})
