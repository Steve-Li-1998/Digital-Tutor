import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Entry } from '@napi-rs/keyring'
import type {
  Effort,
  ApiResult, DocState, VectorSets, LayoutProgress, LocalMinerUState, TranslationState, SegmentState, ImageAttachment, ModelInfo, NotesChange, OpenResult, PageView, QaView, Question, SettingsDraft, SettingsView, StreamEvent, UsageDay,
} from '../shared/types'
import { fitConcurrency, signsIn } from '../shared/types'
import { makeBackend, type Backend, unusable } from './backend'
import { Gate, gated } from './gate'
import { Account, newHostId, readConnection, revoke, signIn, writeConnection, type Connection } from './chatgpt'
import { slotted } from './secrets'
import { classifyError } from './claude'
import { readReply } from './replies'
import { newLine } from './store'
import { opensPaused } from './paused'
import { DEFAULT_SEARCH_RESULTS, fillLessonPrompt, fillTranslationPrompt } from './config'
import { LESSON_AHEAD_MS, Lesson, lessonEntries } from './lesson'
import { deleteLesson, listLessons, loadLesson } from './lessonStore'
import { paced, type Listening, type Recognizer, type Synthesizer } from './speech'
import { aliyunRecognizer, aliyunSynthesizer } from './speechAliyun'
import { volcRecognizer, volcSynthesizer } from './speechVolc'
import { elevenRecognizer, elevenSynthesizer } from './speechElevenLabs'
import { azureRecognizer, azureSynthesizer } from './speechAzure'
import { minimaxRecognizer, minimaxSynthesizer } from './speechMinimax'
import type { LessonEntry, LessonEvent, LessonInfo, LessonProgress, TimedPoint } from '../shared/lesson'
import { Session, type RunConfig } from './session'
import { fetchPage, searchWeb } from './web'
import { Untranslated, saveAnalysis, translatePage, translationState } from './translation'
import { MINERU_URL, analyse, analyseLocal } from './mineru'
import { LocalMinerU, defaultMinerUHome } from './mineruLocal'
import { SettingsStore, canEmbed, embedderOf, sifterOf, translatorOf, type SecretStore, type StoredProfile } from './settings'
import { LANGUAGE_NAMES, languageKey } from '../shared/i18n'
import { locale, setLocale, t } from './i18n'
import { UsageLog, recordOf } from './usage'
import { applyChoice, choiceOf, type Choice, pdfArgument, pdfKey } from './windows'

/** One window: it shows at most one PDF, with its own session. Settings, keys and usage are shared by all. */
interface Pane {
  window: BrowserWindow
  session: Session | null
  /** The PDF this window was opened for, handed to the interface once when it starts. */
  initialPdf: string | null
  /**
   * The profile, model and effort this window works with. Every window has its own, so two PDFs can be
   * explained by different models side by side. A new window starts with what was picked last.
   */
  choice: Choice
  /** The spoken lesson that goes on in this window, while one does. */
  lesson: Lesson | null
  /** What the reader is saying just now, while it is listened to. */
  hearing: Listening | null
}

/** The open windows, by the id of their web contents: that is what an IPC call says about its sender. */
const panes = new Map<number, Pane>()
const paneOf = (event: { sender: { id: number } }): Pane | undefined => panes.get(event.sender.id)
/** The window that has this PDF open, if any: a PDF is only ever open in one. */
const paneShowing = (pdfPath: string): Pane | undefined =>
  [...panes.values()].find((p) => p.session && pdfKey(p.session.pdfPath) === pdfKey(pdfPath))

function show(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore()
  window.focus()
}

/** One backend per profile, rebuilt after the settings change. */
const clients = new Map<string, Backend>()
/**
 * What keeps the requests to each profile within the number it is set to send at the same time, whatever they
 * are for and whichever window sends them. Kept apart from the clients, which are made anew when the settings
 * change while requests may be under way.
 */
const gates = new Map<string, Gate>()

let settings: SettingsStore
let usageLog: UsageLog

// ---- credentials ----
// Each profile's key lives in the operating system's credential store
// (Windows Credential Manager, macOS Keychain, Linux Secret Service).

const keyEntry = (profileId: string): Entry => new Entry('digital-tutor', `profile:${profileId}`)

// A key is kept in one entry. The tokens of a sign-in are longer than an entry takes, and go into several.
const keyring: SecretStore = slotted((name) => ({
  get() {
    try {
      return keyEntry(name).getPassword()
    } catch (error) {
      console.error('[keyring] could not read a stored key:', error)
      return null
    }
  },
  set: (key) => keyEntry(name).setPassword(key),
  delete() {
    try {
      keyEntry(name).deletePassword()
    } catch {
      // Nothing was stored there.
    }
  },
}))

// ---- signing in to ChatGPT ----

/** The sign-ins of the profiles that are used by signing in, while the app runs: each renews its own tokens. */
const accounts = new Map<string, Account>()
/** The sign-in the reader is in the middle of in their browser, to give it up with. */
let signingIn: AbortController | null = null
/**
 * Sign-ins made on the settings page for profiles that are not saved as ones to sign in to: a new profile, or
 * one whose kind was changed there. They are kept here and nowhere else until the settings are saved, so that
 * the key such a profile may still have is not touched by settings that are never saved. Left without a save,
 * they are ended.
 */
const unsavedSignIns = new Map<string, Connection>()

/** Whether a profile is saved as one that is signed in to. */
const savedToSignIn = (profileId: string): boolean => {
  const profile = settings.profile(profileId)
  return profile !== undefined && signsIn(profile.apiType)
}

/** Ends the sign-ins that waited for a save which did not come. */
function discardSignIns(): void {
  for (const connection of unsavedSignIns.values()) void revoke(connection)
  unsavedSignIns.clear()
}
/** Where this installation's name for sign-ins is kept, next to the keys. It is no secret, but belongs to nothing else. */
const CHATGPT_HOST_ID = 'chatgpt-host'

/** What gives the token of a profile's sign-in. Undefined: it is not signed in, or is no profile that signs in. */
function tokenOf(profile: StoredProfile): (() => Promise<string>) | undefined {
  if (!signsIn(profile.apiType)) return undefined
  const id = profile.id
  let account = accounts.get(id)
  if (!account) {
    const connection = readConnection(settings.keyOf(id))
    if (!connection) return undefined
    // Kept the moment it is renewed: the token that renewed it is spent with that.
    account = new Account(connection, (next) => keyring.set(id, writeConnection(next)))
    accounts.set(id, account)
  }
  const signedIn = account
  return () => signedIn.token()
}

/** The backend a profile is spoken to with: by its key, or by its sign-in. What is kept for a sign-in is never sent as a key. */
const backendOf = (profile: StoredProfile): Backend => makeBackend(profile, signsIn(profile.apiType) ? null : settings.keyOf(profile.id), tokenOf(profile))

/** Ends a profile's sign-in here, and at OpenAI as far as that can be done without waiting for it. */
function signOut(profileId: string): void {
  const connection = accounts.get(profileId)?.current ?? readConnection(settings.keyOf(profileId))
  accounts.delete(profileId)
  if (connection) void revoke(connection)
}

/** After a sign-in or a sign-out: every window is told who is signed in, and requests take the new state. */
function accountsChanged(from: Pane | undefined): SettingsView {
  clients.clear()
  for (const pane of panes.values()) if (pane !== from) send(pane, 'settingsChanged', viewFor(pane))
  return viewFor(from)
}

/** The profile a window works with, with the model and effort picked in that window. */
function profileOf(pane: Pane): StoredProfile {
  const profile = settings.profile(pane.choice.profileId)
  // Its profile was deleted in the settings: the window goes on with the one that is active now.
  if (!profile) pane.choice = choiceOf(settings.activeProfile())
  return applyChoice(profile ?? settings.activeProfile(), pane.choice)
}

/** The settings as one window sees them: the same for all, except for which profile and model are in use. */
function viewFor(pane: Pane | undefined): SettingsView {
  const view = settings.view()
  if (!pane) return view
  const mine = profileOf(pane)
  return { ...view, activeProfileId: mine.id, profiles: view.profiles.map((p) => (p.id === mine.id ? applyChoice(p, pane.choice) : p)) }
}

/** The backend for a profile: the API it speaks, at its address, with its key. */
function clientOf(profile: StoredProfile): Backend {
  let client = clients.get(profile.id)
  if (!client) {
    const id = profile.id
    let gate = gates.get(id)
    // The number is read when a place is to be given, so a change in the settings holds at once.
    if (!gate) gates.set(id, (gate = new Gate(() => fitConcurrency(settings.profile(id)?.concurrency))))
    clients.set(id, (client = gated(backendOf(profile), gate)))
  }
  return client
}

/** The backend for a window's profile. */
const getClient = (pane: Pane): Backend => clientOf(profileOf(pane))


/**
 * Makes sure a window's profile has a model. One for which none was ever chosen takes the first model its
 * endpoint lists, and that is saved like any other pick. Resolves with what is wrong when there is none to take.
 */
async function ensureModel(pane: Pane): Promise<string | null> {
  const profile = profileOf(pane)
  if (profile.model) return null
  try {
    const first = (await getClient(pane).models())[0]
    if (!first) return t('这组配置还没有选模型，接口也没有列出任何模型。请在提问框下方的模型选择器里填写模型名。')
    // Another window may have been given one for this profile meanwhile.
    if (!profileOf(pane).model) {
      settings.select(profile.id, first.id)
      pane.choice = choiceOf(settings.profile(profile.id) ?? settings.activeProfile())
      for (const each of panes.values()) send(each, 'settingsChanged', viewFor(each))
    }
    return null
  } catch (error) {
    return t('这组配置还没有选模型，也没能从接口获取模型列表（{detail}）。请在提问框下方的模型选择器里填写模型名。', { detail: classifyError(error).message })
  }
}

/** The failure a request ends in when its profile has no model and none can be found. */
const noModel = async (pane: Pane): Promise<{ ok: false; code: 'error'; message: string } | null> => {
  const problem = await ensureModel(pane)
  return problem ? { ok: false, code: 'error', message: problem } : null
}

/**
 * The name of the language explanations and translations are written in, which is what `{language}` in the
 * prompts stands for: the one the reader chose, and else that of the interface.
 */
const contentLanguage = (): string => settings.get().explainLanguage || LANGUAGE_NAMES[locale()]

/**
 * Asks a profile's model one question in a request of its own, apart from any conversation, and resolves with
 * the text of its answer. What it cost is counted like any other request.
 */
async function askOnce(profile: StoredProfile, system: string, text: string, signal: AbortSignal): Promise<string> {
  const client = clientOf(profile)
  const first = newLine(null, 'system', null, { role: 'system', content: system })
  const asked = newLine(first.id, 'trunk', null, { role: 'user', content: text })
  const turn = await client.send({
    model: profile.model, effort: profile.effortEnabled && profile.effort ? 'low' : null, cache: { ...profile.cache, enabled: false }, chain: [first, asked], tools: [],
    native: { search: false, fetch: false }, dropStaleThinking: false, signal, onDelta: () => {},
  })
  if (turn.usage) usageLog.add(recordOf(profile.model, turn.usage))
  // What comes of this is told to a model, not to the reader: see `errorForModel`.
  if (turn.refused) throw new Error('the model declined the request')
  return readReply(client.api, turn.raw).text
}

function runConfig(pane: Pane): RunConfig {
  const { systemPrompt, pagePrompt, summary, web } = settings.get()
  const language = contentLanguage()
  // The search tool is only offered when there is a key to search with.
  const provider = web.search === 'off' || web.search === 'native' ? null : web.search
  const searchKey = provider && settings.searchKey(provider)
  const { name, model, effort, effortEnabled, cache, concurrency } = profileOf(pane)
  // What was asked under the pages is searched by meaning when an embedding model was chosen for it.
  const chosen = embedderOf(settings.get())
  const sifter = sifterOf(settings.get())
  return {
    profile: name, model, effort: effortEnabled ? effort : null, systemPrompt, pagePrompt, language, cache, concurrency, summary,
    lookup: {
      maxResults: settings.get().lookup.maxResults,
      // Telling what fits from what does not takes little thought, whatever the explanations are given.
      sift: sifter?.model ? (system, text, signal) => askOnce(sifter, system, text, signal) : null,
      current: chosen ? { profileId: chosen.id, profile: chosen.name, model: chosen.model } : null,
      open: (profileId, embedding) => {
        const profile = settings.profile(profileId)
        const embed = profile && canEmbed(profile) ? clientOf(profile).embed : undefined
        return embed ? { embed: (texts, signal) => embed(embedding, texts, signal) } : null
      },
    },
    web: {
      search: provider && searchKey ? (query, count, signal) =>
            // The model says how many it wants; the setting caps it.
            searchWeb(provider, searchKey, query, Math.min(web.maxResults, Math.max(1, count ?? DEFAULT_SEARCH_RESULTS)), signal) : null,
      fetch: web.fetch ? (url, signal) => fetchPage(url, signal) : null,
      native: web.search === 'native',
    },
  }
}

// ---- the spoken lesson ----

/** The service that reads out, as the settings have it now. What it is given is read anew for every sentence. */
function synthesizer(): Synthesizer {
  const of = () => settings.get().lesson.speak
  return paced(bareSynthesizer(), () => {
    const account = of().account
    let sent = spokenAt.get(account)
    if (!sent) spokenAt.set(account, (sent = []))
    return { limit: settings.speechAccount(account)?.limit ?? null, sent }
  })
}

/** When the requests to read out of the last minute were sent, by the account they went to: an account's limit holds across lessons. */
const spokenAt = new Map<string, number[]>()

function bareSynthesizer(): Synthesizer {
  const of = () => settings.get().lesson.speak
  const access = () => speechAccess(of().account)
  const voice = () => ({ model: of().model, voice: of().voice })
  switch (settings.speechAccount(of().account)?.service) {
    case 'volcengine':
      return volcSynthesizer(access, () => ({ resource: of().model, voice: of().voice }))
    case 'elevenlabs':
      return elevenSynthesizer(access, voice)
    case 'azure':
      return azureSynthesizer(access, () => of().voice)
    case 'minimax':
      return minimaxSynthesizer(access, voice)
    default:
      return aliyunSynthesizer(access, voice)
  }
}

/** The service that listens. */
function recognizer(): Recognizer {
  const of = () => settings.get().lesson.listen
  const access = () => speechAccess(of().account)
  const model = () => of().model
  switch (settings.speechAccount(of().account)?.service) {
    case 'volcengine':
      return volcRecognizer(access, model)
    case 'elevenlabs':
      return elevenRecognizer(access, model)
    case 'azure':
      return azureRecognizer(access, model)
    case 'minimax':
      return minimaxRecognizer(access, model)
    default:
      return aliyunRecognizer(access, model)
  }
}

/** How an account with a speech service is reached, as the settings have it now. */
function speechAccess(id: string): { key: string; url: string; appId: string; region: string } {
  const account = settings.speechAccount(id)
  return { key: settings.speechKey(id) ?? '', url: account?.url ?? '', appId: account?.appId ?? '', region: account?.region ?? '' }
}

/** What stands in the way of a lesson, as far as the settings tell. Null: nothing. */
function lessonProblem(): string | null {
  const { lesson } = settings.get()
  if (lesson.digestDuring === null || lesson.digestAtRest === null) return t('还没有填写课堂的两个压缩阈值。请先在设置的“语音课堂”里填写。')
  for (const account of new Set([lesson.speak.account, lesson.listen.account])) {
    if (!settings.speechAccount(account)) return t('还没有语音服务的配置。请先在设置的“语音课堂”里添加。')
    if (!settings.speechKey(account)) return t('还没有填写语音服务的密钥。请先在设置的“语音课堂”里填写。')
  }
  return null
}

/** Ends the lesson of a window, if one goes on, and tells the window what lessons there are now. */
async function endLesson(pane: Pane): Promise<void> {
  const lesson = pane.lesson
  if (!lesson) return
  pane.lesson = null
  pane.hearing?.cancel()
  pane.hearing = null
  const path = pane.session?.forLesson(0)?.path
  try {
    await lesson.end()
  } finally {
    send(pane, 'lesson', { type: 'ended', lessons: path ? listLessons(path) : [] } satisfies LessonEvent)
  }
}

const failure = (error: unknown): { ok: false; code: 'error'; message: string } => ({
  ok: false,
  code: 'error',
  message: error instanceof Error ? error.message : String(error),
})

/** A function, so the message is in the language of the moment it is reported. */
const noSession = (): { ok: false; code: 'error'; message: string } => ({ ok: false, code: 'error', message: t('还没有打开课件。') })

let local: LocalMinerU | null = null
/** The MinerU on this computer, as far as the app installs and starts it. */
function localMinerU(): LocalMinerU {
  local ??= new LocalMinerU({
    onChange: () => {
      for (const pane of panes.values()) send(pane, 'localMinerU', null)
    },
    texts: {
      needUv: t('这台电脑上没有 uv，应用也无法替你下载。请先安装 uv（https://docs.astral.sh/uv/），再来安装 MinerU。'),
      download: (detail) => t('下载 uv 失败：{detail}', { detail }),
      failed: (step, detail) => t('安装 MinerU 时 {step} 失败：{detail}', { step, detail }),
      cancelled: t('已取消。'),
      notInstalled: (folder) => t('在 {folder} 里没有找到 MinerU，无法替你启动服务。请先安装，或者在设置里改成它所在的文件夹。', { folder }),
      notStarted: (detail) => t('本机的 MinerU 服务没有启动起来：{detail}', { detail: detail || t('没有任何输出') }),
      notLocal: t('只能替你启动这台电脑上的 MinerU 服务（地址要是 http://127.0.0.1:端口）。'),
    },
  })
  return local
}

/** Sends to a window's interface, unless the window is gone. */
function send(pane: Pane, channel: string, payload: unknown): void {
  if (!pane.window.isDestroyed()) pane.window.webContents.send(channel, payload)
}

const emitTo = (pane: Pane) => (event: StreamEvent): void => send(pane, 'stream', event)

/**
 * After a save: the window it came from works with what was just chosen there. The other windows keep their
 * own profile and model, and are told of the rest, so none of them goes on showing old settings.
 */
function settingsChanged(from: Pane | undefined): SettingsView {
  clients.clear()
  setLocale(settings.get().locale, app.getLocale())
  if (from) from.choice = choiceOf(settings.activeProfile())
  for (const pane of panes.values()) if (pane !== from) send(pane, 'settingsChanged', viewFor(pane))
  // A profile that went or came back changes which documents can still use their vectors, and an embedding
  // model chosen just now has the documents that are open brought up to date.
  for (const pane of panes.values()) {
    pane.session?.syncVectors()
    tellVectors(pane)
  }
  return viewFor(from)
}

/** Tells a window whether the vectors of its document can still be used: what its notice about that goes by. */
function tellVectors(pane: Pane | undefined): void {
  if (pane?.session) send(pane, 'vectorNotices', pane.session.vectorNotices())
}

// The model can ask to look at a page that was never sent. Only the renderer can draw the PDF.
const renders = new Map<number, (data: string | null) => void>()
let renderSeq = 0

function renderPage(pane: Pane, page: number): Promise<string | null> {
  if (pane.window.isDestroyed()) return Promise.resolve(null)
  const id = ++renderSeq
  return new Promise((resolve) => {
    const gone = (): void => done(null)
    const done = (data: string | null): void => {
      if (!pane.window.isDestroyed()) pane.window.removeListener('closed', gone)
      if (renders.delete(id)) resolve(data)
    }
    renders.set(id, done)
    pane.window.once('closed', gone)
    send(pane, 'renderPage', { id, page })
    setTimeout(() => done(null), 20000)
  })
}

// Questions written while an answer is being worked on wait in the interface, which hands them over.
const takes = new Map<number, (questions: Question[]) => void>()
let takeSeq = 0

function takeWaiting(pane: Pane, page: number): Promise<Question[]> {
  if (pane.window.isDestroyed()) return Promise.resolve([])
  const id = ++takeSeq
  return new Promise((resolve) => {
    const gone = (): void => done([])
    const done = (questions: Question[]): void => {
      takes.delete(id)
      if (!pane.window.isDestroyed()) pane.window.removeListener('closed', gone)
      resolve(questions)
    }
    takes.set(id, done)
    pane.window.once('closed', gone)
    send(pane, 'takeWaiting', { id, page })
  })
}

// A change of the notes waits for the reader, for as long as it takes.
const approvals = new Map<number, (approved: boolean) => void>()
let approvalSeq = 0

function approveNotes(pane: Pane, page: number, change: NotesChange, signal: AbortSignal): Promise<boolean> {
  if (pane.window.isDestroyed() || signal.aborted) return Promise.resolve(false)
  const id = ++approvalSeq
  return new Promise((resolve) => {
    const no = (): void => done(false)
    const done = (approved: boolean): void => {
      approvals.delete(id)
      signal.removeEventListener('abort', no)
      if (!pane.window.isDestroyed()) pane.window.removeListener('closed', no)
      resolve(approved)
    }
    approvals.set(id, done)
    signal.addEventListener('abort', no)
    pane.window.once('closed', no)
    send(pane, 'approveNotes', { id, page, change })
  })
}

/** The layout analysis a window has under way, to call it off. */
const analyses = new Map<Pane, AbortController>()

function registerIpc(): void {
  ipcMain.on('notesApproved', (_e, args: { id: number; approved: boolean }) => approvals.get(args.id)?.(args.approved === true))
  ipcMain.on('waitingTaken', (_e, args: { id: number; questions: Question[] }) => takes.get(args.id)?.(args.questions))


  ipcMain.on('pageRendered', (_e, args: { id: number; data: string | null }) => {
    renders.get(args.id)?.(typeof args.data === 'string' ? args.data : null)
  })

  ipcMain.handle('chooseModel', async (e): Promise<ApiResult<SettingsView>> => {
    const pane = paneOf(e)
    if (!pane) return failure(t('没有找到这个窗口。'))
    return (await noModel(pane)) ?? { ok: true, value: viewFor(pane) }
  })

  ipcMain.handle('newWindow', (): void => {
    createWindow(null)
  })

  ipcMain.handle('translation', (e): ApiResult<TranslationState> => {
    const session = paneOf(e)?.session
    if (!session) return noSession()
    return { ok: true, value: translationState(session.pdfPath, languageKey(contentLanguage())) }
  })

  ipcMain.handle('analyseLayout', async (e, args: { numPages: number }): Promise<ApiResult<TranslationState>> => {
    const pane = paneOf(e)
    if (!pane?.session) return noSession()
    const { service, url, autoStart, home } = settings.get().mineru
    const token = settings.mineruKey()
    if (service === 'cloud' && !token) return { ok: false, code: 'error', message: t('还没有填写 MinerU 的令牌，请在设置里填写。') }
    const pdfPath = pane.session.pdfPath
    analyses.get(pane)?.abort()
    const running = new AbortController()
    analyses.set(pane, running)
    const close = (): void => running.abort()
    pane.window.once('closed', close)
    try {
      const common = {
        pdf: readFileSync(pdfPath),
        signal: running.signal,
        onProgress: (progress: LayoutProgress) => send(pane, 'layoutProgress', progress),
        texts: {
          refused: (detail: string) => t('MinerU 没有接受这次请求：{detail}', { detail }),
          badToken: t('MinerU 不接受这个令牌，可能填错了或者已经过期。'),
          failed: (detail: string) => t('MinerU 解析失败：{detail}', { detail }),
          tooLong: t('MinerU 解析了很久还没有完成，已经停止等待。'),
          unreadable: t('MinerU 返回的结果里没有找到可用的版面信息。'),
          unreachable: t('连不上本机的 MinerU 服务（{url}）。请确认它已经启动，地址也没有填错。', { url }),
        },
      }
      // Their own service is started for them where they asked for that; else it is only connected to.
      if (service === 'local' && autoStart) {
        await localMinerU().ensureService({ home: home || defaultMinerUHome(), url, signal: running.signal, onStarting: () => send(pane, 'layoutProgress', { stage: 'starting' }) })
      }
      const { archive, layout } =
        service === 'local'
          ? await analyseLocal({ ...common, url, key: settings.mineruLocalKey() })
          : // Another address only where a test says so.
            await analyse({ ...common, token: token ?? '', base: process.env['DIGITAL_TUTOR_MINERU_URL'] || MINERU_URL })
      if (layout.length !== args.numPages) {
        return { ok: false, code: 'error', message: t('解析结果有 {found} 页，这份课件有 {pages} 页，不是同一份文件。', { found: layout.length, pages: args.numPages }) }
      }
      // Another PDF was opened in this window meanwhile: the layout still belongs to the one it was made for.
      saveAnalysis(pdfPath, archive)
      return { ok: true, value: translationState(pdfPath, languageKey(contentLanguage())) }
    } catch (error) {
      if (running.signal.aborted) return { ok: false, code: 'aborted', message: t('已取消解析。') }
      return failure(error)
    } finally {
      if (analyses.get(pane) === running) analyses.delete(pane)
      if (!pane.window.isDestroyed()) pane.window.removeListener('closed', close)
    }
  })

  ipcMain.handle('localMinerU', (_e, home: string): LocalMinerUState => localMinerU().state(home || defaultMinerUHome()))
  ipcMain.handle('installLocalMinerU', (_e, home: string): LocalMinerUState => {
    localMinerU().install(home || defaultMinerUHome())
    return localMinerU().state(home || defaultMinerUHome())
  })
  ipcMain.handle('cancelLocalMinerUInstall', (): void => localMinerU().cancelInstall())

  ipcMain.handle('cancelLayout', (e): void => {
    const pane = paneOf(e)
    if (pane) analyses.get(pane)?.abort()
  })

  ipcMain.handle('translatePage', async (e, args: { page: number; imageBase64: string }): Promise<ApiResult<Record<string, string>>> => {
    const pane = paneOf(e)
    if (!pane?.session) return noSession()
    // With the profile and model chosen for translating, or else with those of the explanations.
    const own = translatorOf(settings.get())
    if (own && !own.model) return failure(t('翻译用的那组配置还没有选模型。请在设置的“课件翻译”里填写模型名。'))
    const missing = own ? null : await noModel(pane)
    if (missing) return missing
    const { model, effort, effortEnabled, cache } = own ?? profileOf(pane)
    const gone = new AbortController()
    const close = (): void => gone.abort()
    pane.window.once('closed', close)
    try {
      const translated = await translatePage(
        own ? clientOf(own) : getClient(pane),
        {
          pdfPath: pane.session.pdfPath, page: args.page, imageBase64: args.imageBase64, model,
          // Translated into the language of the explanations, unless the reader's prompt names another: either
          // way the translation is kept under that language.
          prompt: fillTranslationPrompt(settings.get().translationPrompt, contentLanguage()), locale: languageKey(contentLanguage()),
          // Putting sentences into another language takes little thought, whatever the explanations are given.
          effort: effortEnabled && effort ? 'low' : null,
          cache, signal: gone.signal, onUsage: (used, usage) => usageLog.add(recordOf(used, usage)),
        },
        { noLayout: t('还没有这份课件的版面解析结果。'), unreadable: t('模型返回的译文无法识别，请再试一次。') },
      )
      return { ok: true, value: translated }
    } catch (error) {
      return error instanceof Untranslated ? failure(error) : { ok: false, ...classifyError(error) }
    } finally {
      if (!pane.window.isDestroyed()) pane.window.removeListener('closed', close)
    }
  })

  ipcMain.handle('showWindow', (e): void => {
    const window = paneOf(e)?.window
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  })

  ipcMain.handle('pickPdf', async (e): Promise<string | null> => {
    const pane = paneOf(e)
    if (!pane) return null
    const result = await dialog.showOpenDialog(pane.window, {
      title: t('打开 PDF 课件'),
      properties: ['openFile'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    return result.canceled ? null : result.filePaths[0]
  })

  ipcMain.handle('initialPdf', (e): string | null => {
    const pane = paneOf(e)
    const pdf = pane?.initialPdf ?? null
    if (pane) pane.initialPdf = null
    return pdf
  })

  ipcMain.handle('openDocument', async (e, pdfPath: string): Promise<ApiResult<OpenResult>> => {
    const pane = paneOf(e)
    if (!pane) return noSession()
    // Two windows writing one context file would not know of each other: the window that has it comes forward.
    const other = paneShowing(pdfPath)
    if (other && other !== pane) {
      show(other.window)
      return { ok: false, code: 'error', message: t('这份课件已经在另一个窗口打开，已切换到那个窗口。') }
    }
    try {
      // A lesson belongs to the PDF it is given on.
      await endLesson(pane).catch(() => {})
      // An answer being written is kept as far as it got, before the file is read: it can be the same one.
      await pane.session?.close()
      const opened = Session.open(
        pdfPath,
        () => runConfig(pane),
        (model, usage) => usageLog.add(recordOf(model, usage)),
        (page) => renderPage(pane, page),
        (text) => send(pane, 'notesChanged', text),
        (page) => takeWaiting(pane, page),
        (page, change, signal) => approveNotes(pane, page, change, signal),
      )
      pane.session = opened.session
      // A document shown before may still be writing summaries: what it has to say is not for this one.
      opened.session.tellSummaries = (state) => {
        if (pane.session === opened.session) send(pane, 'summaries', state)
      }
      const paused = opensPaused(opened.result.state.trunk.length, settings.get().generation.autoStart)
      return { ok: true, value: { ...opened.result, paused } }
    } catch (error) {
      pane.session = null
      return failure(error)
    }
  })

  ipcMain.handle('skipPage', (e, args: { page: number; skip: boolean; total: number }): ApiResult<number[]> => {
    const session = paneOf(e)?.session
    if (!session) return noSession()
    try {
      return session.skipPage(args)
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('removeExplanation', (e, args: { page: number; following: boolean }): ApiResult<DocState> => {
    const session = paneOf(e)?.session
    if (!session) return noSession()
    try {
      return session.removeExplanation(args)
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('convertDocument', (e): ApiResult<DocState> => {
    const session = paneOf(e)?.session
    if (!session) return noSession()
    try {
      return { ok: true, value: session.convert() }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('renewVectors', (e): ApiResult<DocState> => {
    const result = paneOf(e)?.session?.renewVectors() ?? noSession()
    tellVectors(paneOf(e))
    return result
  })
  ipcMain.handle('keepVectors', (e): ApiResult<DocState> => {
    const result = paneOf(e)?.session?.keepVectors() ?? noSession()
    tellVectors(paneOf(e))
    return result
  })
  ipcMain.handle('vectorSets', (e): ApiResult<VectorSets> => {
    const session = paneOf(e)?.session
    return session ? { ok: true, value: session.vectorSets() } : noSession()
  })
  ipcMain.handle('removeVectors', (e, key: unknown): ApiResult<VectorSets> => {
    const result = paneOf(e)?.session?.removeVectors(String(key)) ?? noSession()
    tellVectors(paneOf(e))
    return result
  })

  ipcMain.handle('resetDocument', (e): ApiResult<DocState> => {
    const session = paneOf(e)?.session
    if (!session) return noSession()
    try {
      return { ok: true, value: session.reset() }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle(
    'generatePage',
    async (e, args: { page: number; total: number; imageBase64: string }): Promise<ApiResult<PageView>> => {
      const pane = paneOf(e)
      if (!pane?.session) return noSession()
      try {
        return (await noModel(pane)) ?? (await pane.session.generatePage(getClient(pane), args, emitTo(pane)))
      } catch (error) {
        return { ok: false, ...classifyError(error) }
      }
    },
  )

  ipcMain.handle('segmentState', (e): SegmentState => {
    const { enabled, every } = settings.get().summary
    return paneOf(e)?.session?.segmentState() ?? { enabled, every, pages: 0, kept: [] }
  })

  ipcMain.handle('rewriteTokens', async (e, page: number): Promise<number | null> => {
    const pane = paneOf(e)
    if (!pane?.session || !Number.isInteger(page)) return null
    try {
      // Only a number that may be had or not: a profile without a model is not given one for it, nor complained of.
      return profileOf(pane).model ? await pane.session.rewriteTokens(getClient(pane), page) : null
    } catch {
      return null
    }
  })

  ipcMain.handle('summarizePages', async (e): Promise<ApiResult<true>> => {
    const pane = paneOf(e)
    if (!pane?.session) return noSession()
    try {
      return (await noModel(pane)) ?? (await pane.session.summarizePages(getClient(pane), emitTo(pane)))
    } catch (error) {
      return { ok: false, ...classifyError(error) }
    }
  })

  ipcMain.handle('stopAnswer', (e): void => paneOf(e)?.session?.stopAnswer())

  ipcMain.handle('lessons', (e): LessonInfo[] => {
    const path = paneOf(e)?.session?.forLesson(0)?.path
    try {
      return path ? listLessons(path) : []
    } catch {
      return []
    }
  })

  ipcMain.handle('lessonEntries', (e, id: string): ApiResult<LessonEntry[]> => {
    const pane = paneOf(e)
    const path = pane?.session?.forLesson(0)?.path
    if (!pane || !path) return noSession()
    try {
      if (pane.lesson?.id === id) return { ok: true, value: pane.lesson.entries() }
      const stored = loadLesson(path, String(id))
      return stored ? { ok: true, value: lessonEntries(stored.lines) } : { ok: false, code: 'error', message: t('没有找到这一课。') }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('lessonBegin', async (e, args: { page: number; total: number; resume?: string; silent?: boolean }): Promise<ApiResult<{ id: string; entries: LessonEntry[] }>> => {
    const pane = paneOf(e)
    if (!pane?.session) return noSession()
    if (pane.lesson) return { ok: false, code: 'busy', message: t('已经在上课了。') }
    const told = lessonProblem()
    if (told) return { ok: false, code: 'error', message: told }
    const missing = await noModel(pane)
    if (missing) return missing
    const session = pane.session
    const given = session.forLesson(Math.max(0, Math.round(Number(args.total)) || 0))
    if (!given) return { ok: false, code: 'error', message: t('这份讲解是只读的。') }
    const { path, ...rest } = given
    const host = {
      ...rest,
      model: () => {
        const { name, model, effort, effortEnabled, cache } = profileOf(pane)
        return { profile: name, model, effort: effortEnabled ? effort : null, cache }
      },
      prompt: () => fillLessonPrompt(settings.get().lesson.prompt, contentLanguage()),
      limits: () => ({ during: settings.get().lesson.digestDuring ?? Infinity, atRest: settings.get().lesson.digestAtRest ?? Infinity }),
      ahead: () => LESSON_AHEAD_MS,
    }
    const emit = (event: LessonEvent): void => {
      // Only while this lesson is the window's: one that is being left has nothing more to show.
      if (pane.lesson === lesson || event.type === 'problem') send(pane, 'lesson', event)
    }
    const page = Math.max(1, Math.round(Number(args.page)) || 1)
    let lesson: Lesson | null = null
    try {
      lesson = typeof args.resume === 'string' ? Lesson.resume(path, args.resume, host, getClient(pane), synthesizer(), emit) : Lesson.begin(path, host, getClient(pane), synthesizer(), emit, page)
    } catch (error) {
      return failure(error)
    }
    if (!lesson) return { ok: false, code: 'error', message: t('没有找到这一课。') }
    lesson.setSilent(args.silent === true)
    pane.lesson = lesson
    return { ok: true, value: { id: lesson.id, entries: lesson.entries() } }
  })

  ipcMain.handle('lessonEnd', async (e): Promise<void> => {
    const pane = paneOf(e)
    if (pane) await endLesson(pane).catch(() => {})
  })

  ipcMain.handle('lessonProgress', (e, report: LessonProgress): void => paneOf(e)?.lesson?.progress(report))

  // A lesson that was taken up waits until the reader has it go on.
  ipcMain.handle('lessonGo', (e, page: number): void => paneOf(e)?.lesson?.go(Math.max(1, Math.round(Number(page)) || 1)))

  // Whether the lesson is read out is the window's to say, and holds for whichever lesson it has.
  ipcMain.handle('lessonSilent', (e, silent: boolean): void => paneOf(e)?.lesson?.setSilent(silent === true))

  // What the reader types in a lesson is said like anything they say aloud. Where they pointed shortly before
  // goes with it: there is no telling at which word, so it all stands after what they wrote. So do pictures.
  ipcMain.handle('lessonSay', async (e, args: { text: string; page: number; points?: Array<TimedPoint['mark']>; images?: ImageAttachment[] }): Promise<ApiResult<void>> => {
    try {
      const pane = paneOf(e)
      const points = (Array.isArray(args.points) ? args.points : []).map((mark): TimedPoint => ({ time: 1, mark }))
      const images = Array.isArray(args.images) ? args.images : []
      const entry = await pane?.lesson?.say({ text: String(args.text ?? ''), page: Math.max(1, Math.round(Number(args.page)) || 1), duration: 0, points, images })
      if (pane && entry) send(pane, 'lesson', { type: 'said', text: entry.text, final: true, entry } satisfies LessonEvent)
      return { ok: true, value: undefined }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('lessonHear', (e, sound: Uint8Array | null): void => {
    const pane = paneOf(e)
    if (!pane?.lesson) return
    // The first sound of what the reader says opens the ear.
    pane.hearing ??= recognizer().listen((text) => send(pane, 'lesson', { type: 'said', text, final: false } satisfies LessonEvent))
    if (sound) pane.hearing.send(new Uint8Array(sound))
  })

  /**
   * The reader has stopped speaking. Answers with what they said: nothing when it was no speech after all, and
   * the lesson goes on as if nothing had been. Otherwise the teacher is broken off and answers.
   */
  ipcMain.handle('lessonHeard', async (e, args: { page: number; duration: number; points: TimedPoint[] } | null): Promise<ApiResult<string>> => {
    const pane = paneOf(e)
    const hearing = pane?.hearing
    if (!pane || !hearing) return { ok: true, value: '' }
    pane.hearing = null
    if (!args) {
      hearing.cancel()
      return { ok: true, value: '' }
    }
    try {
      const heard = await hearing.end()
      if (!heard.text || !pane.lesson) return { ok: true, value: '' }
      const entry = await pane.lesson.say({ text: heard.text, page: Math.max(1, Math.round(Number(args.page)) || 1), duration: Number(args.duration) || 0, words: heard.words, points: Array.isArray(args.points) ? args.points : [] })
      if (entry) send(pane, 'lesson', { type: 'said', text: entry.text, final: true, entry } satisfies LessonEvent)
      return { ok: true, value: heard.text }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('lessonDelete', (e, id: string): LessonInfo[] => {
    const pane = paneOf(e)
    const path = pane?.session?.forLesson(0)?.path
    if (!pane || !path || pane.lesson?.id === id) return path ? listLessons(path) : []
    deleteLesson(path, String(id))
    return listLessons(path)
  })

  ipcMain.handle('saveNotes', (e, args: { text: string; base: string }): ApiResult<{ text: string; kept: boolean }> => {
    const session = paneOf(e)?.session
    if (!session) return noSession()
    return session.saveNotes({ text: String(args?.text ?? ''), base: String(args?.base ?? '') })
  })

  ipcMain.handle('dropStaleThinking', (e): ApiResult<true> => {
    const session = paneOf(e)?.session
    if (!session) return noSession()
    try {
      return session.dropStaleThinking()
    } catch (error) {
      return failure(error)
    }
  })

  // Thread operations that call the model share one shape.
  const threadCall = <A>(
    channel: string,
    run: (current: Session, client: Backend, args: A, emit: (event: StreamEvent) => void) => Promise<ApiResult<QaView[]>>,
  ): void => {
    ipcMain.handle(channel, async (e, args: A): Promise<ApiResult<QaView[]>> => {
      const pane = paneOf(e)
      if (!pane?.session) return noSession()
      const { session } = pane
      try {
        const problem = await noModel(pane)
        return await run(session, problem ? unusable(profileOf(pane).apiType, problem) : getClient(pane), args, emitTo(pane))
      } catch (error) {
        return { ok: false, ...classifyError(error) }
      }
    })
  }
  threadCall<{ page: number; questions: Question[] }>('ask', (s, c, args, emit) => s.ask(c, args, emit))
  threadCall<{ page: number; answerId: string }>('regenerateAnswer', (s, c, args, emit) => s.regenerateAnswer(c, args, emit))
  threadCall<{ page: number; questionId: string; text: string; images?: ImageAttachment[] }>('editQuestion', (s, c, args, emit) => s.editQuestion(c, args, emit))

  ipcMain.handle('deleteAnswer', (e, args: { page: number; messageId: string }): ApiResult<QaView[]> => {
    const session = paneOf(e)?.session
    if (!session) return noSession()
    try {
      return session.deleteAnswer(args)
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('deleteQuestion', (e, args: { page: number; questionId: string }): ApiResult<QaView[]> => {
    const session = paneOf(e)?.session
    if (!session) return noSession()
    try {
      return session.deleteQuestion(args)
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle(
    'switchVersion',
    (e, args: { page: number; messageId: string; direction: -1 | 1 }): ApiResult<QaView[]> => {
      const session = paneOf(e)?.session
      if (!session) return noSession()
      try {
        return session.switchVersion(args)
      } catch (error) {
        return failure(error)
      }
    },
  )

  ipcMain.handle('copyText', async (_e, text: string): Promise<void> => {
    await clipboard.writeText(String(text))
  })

  ipcMain.handle('getUsage', (): UsageDay[] => usageLog.days())

  ipcMain.handle('resetUsage', (_e, model: string | null): UsageDay[] => {
    usageLog.reset(model ?? undefined)
    return usageLog.days()
  })

  ipcMain.handle('getSettings', (e): SettingsView => viewFor(paneOf(e)))

  // A saved key goes to a window only when the reader asks to see it there.
  ipcMain.handle('revealKey', (_e, of: { profile?: unknown; search?: unknown } | null): string | null => {
    if (typeof of?.profile === 'string') {
      const profile = settings.profile(of.profile)
      // The tokens of a sign-in are nothing to look at, and never leave this process.
      return profile && !signsIn(profile.apiType) ? settings.keyOf(of.profile) : null
    }
    if ((of as { service?: unknown } | null)?.service === 'mineru') return settings.mineruKey()
    if ((of as { service?: unknown } | null)?.service === 'mineru-local') return settings.mineruLocalKey()
    const speech = (of as { speech?: unknown } | null)?.speech
    if (typeof speech === 'string') return settings.speechAccount(speech) ? settings.speechKey(speech) : null
    return of?.search === 'tavily' || of?.search === 'brave' ? settings.searchKey(of.search) : null
  })

  ipcMain.handle('listModels', async (_e, profileId: string, kind?: unknown): Promise<ApiResult<ModelInfo[]>> => {
    const profile = settings.profile(profileId)
    if (!profile) return failure(t('找不到这组配置。'))
    if (profile.urlMode === 'full' && profile.url.trim()) {
      return failure(t('完整 URL 只指向对话接口，无法从它获取模型列表，请手动填写模型。'))
    }
    try {
      return { ok: true, value: await backendOf(profile).models(kind === 'embedding' ? 'embedding' : 'text') }
    } catch (error) {
      return { ok: false, ...classifyError(error) }
    }
  })

  ipcMain.handle('selectModel', (e, args: { profileId: string; model: string; effort?: Effort; effortEnabled?: boolean }): ApiResult<SettingsView> => {
    try {
      // Saved as well, so the next window (and the next start) begins with what was picked last.
      settings.select(args.profileId, args.model, args.effort, args.effortEnabled)
      return { ok: true, value: settingsChanged(paneOf(e)) }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('chatgptSignIn', async (e, profileId: string): Promise<ApiResult<{ account: string }>> => {
    if (typeof profileId !== 'string' || !profileId) return failure(t('找不到这组配置。'))
    signingIn?.abort()
    const aborter = (signingIn = new AbortController())
    try {
      let host = keyring.get(CHATGPT_HOST_ID)
      if (!host) keyring.set(CHATGPT_HOST_ID, (host = newHostId()))
      const connection = await signIn({ host, open: (url) => shell.openExternal(url), signal: aborter.signal })
      const before = unsavedSignIns.get(profileId)
      if (before) void revoke(before)
      unsavedSignIns.delete(profileId)
      if (savedToSignIn(profileId)) {
        signOut(profileId)
        keyring.set(profileId, writeConnection(connection))
        accountsChanged(paneOf(e))
      } else unsavedSignIns.set(profileId, connection)
      return { ok: true, value: { account: connection.email } }
    } catch (error) {
      return { ok: false, ...classifyError(error) }
    } finally {
      if (signingIn === aborter) signingIn = null
    }
  })

  ipcMain.handle('chatgptCancelSignIn', (): void => signingIn?.abort())

  ipcMain.handle('chatgptSignOut', (e, profileId: string): ApiResult<true> => {
    const unsaved = unsavedSignIns.get(profileId)
    if (unsaved) {
      void revoke(unsaved)
      unsavedSignIns.delete(profileId)
    } else if (savedToSignIn(profileId)) {
      signOut(profileId)
      keyring.delete(profileId)
      accountsChanged(paneOf(e))
    }
    return { ok: true, value: true }
  })

  ipcMain.handle('chatgptDiscardSignIns', (): void => discardSignIns())

  ipcMain.handle('saveSettings', (e, draft: SettingsDraft): ApiResult<SettingsView> => {
    try {
      // A profile that is deleted, or made another kind, is signed out with that. Told to OpenAI only once the
      // save went through: a draft that is refused changes nothing.
      const leaving = settings.get().profiles.filter((p) => {
        const next = draft.profiles?.find((d) => d.id === p.id)
        return signsIn(p.apiType) && (!next || !signsIn(next.apiType))
      })
      const ended = leaving.map((p) => accounts.get(p.id)?.current ?? readConnection(settings.keyOf(p.id)))
      settings.save(draft)
      for (const p of leaving) accounts.delete(p.id)
      for (const connection of ended) if (connection) void revoke(connection)
      // The sign-ins that waited for this save hold from now on, where their profile was saved as one to sign in to.
      for (const [id, connection] of unsavedSignIns) {
        if (!savedToSignIn(id)) continue
        keyring.set(id, writeConnection(connection))
        accounts.delete(id)
        unsavedSignIns.delete(id)
      }
      discardSignIns()
      return { ok: true, value: settingsChanged(paneOf(e)) }
    } catch (error) {
      return failure(error)
    }
  })
}

/**
 * The height of the app's top bar, which the window buttons are drawn into at the same height (`--top-bar` in
 * the styles). Windows opens the snap layouts of the maximise button about an ordinary title bar below the top
 * of the window, wherever the button ends: over a bar this tall they cover the lower part of the button.
 */
const TOP_BAR_HEIGHT = 56

/** The sessions of closed windows that still have to write down what there was of an answer. */
const closing = new Set<Promise<void>>()

/** Opens a window, for `pdf` when one is given. A PDF that is already open brings its window forward instead. */
function createWindow(pdf: string | null): void {
  const showing = pdf && paneShowing(pdf)
  if (showing) return show(showing.window)
  // A further window is set off a little from the one in front, so it does not hide it exactly.
  const front = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const [x, y] = front && !front.isMaximized() ? front.getPosition().map((n) => n + 28) : []
  const window = new BrowserWindow({
    ...(x === undefined ? {} : { x, y }),
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    title: 'Digital Tutor',
    backgroundColor: '#F7F6F2',
    autoHideMenuBar: true,
    // On Windows and Linux the window has no title bar of its own: the app's top bar is what it is dragged by,
    // and its three buttons are drawn over the right end of that bar (see `.topbar` in the styles).
    ...(process.platform === 'win32' || process.platform === 'linux'
      ? { titleBarStyle: 'hidden' as const, titleBarOverlay: { color: '#00000000', symbolColor: '#55524a', height: TOP_BAR_HEIGHT } }
      : {}),
    // A window behind another one, or minimised, goes on generating: pages are drawn for the model in the
    // interface, and a throttled window would stop drawing them.
    webPreferences: { preload: join(__dirname, '../preload/index.js'), backgroundThrottling: false },
  })
  // Links in explanations open in the system browser, never inside the app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  // A demonstration runs in a frame holding the page written for it; that frame never goes anywhere else.
  window.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !/^about:(srcdoc|blank)$/.test(event.url)) event.preventDefault()
  })
  // Surface renderer problems in the terminal that started the app.
  window.webContents.on('preload-error', (_e, path, error) => console.error('[preload-error]', path, error))
  window.webContents.on('render-process-gone', (_e, details) => console.error('[renderer-gone]', details.reason))
  window.webContents.on('console-message', (event) => {
    if (event.level === 'error') console.error('[renderer]', event.message, `(${event.sourceId}:${event.lineNumber})`)
  })
  const id = window.webContents.id
  const pane: Pane = { window, session: null, initialPdf: pdf, choice: choiceOf(settings.activeProfile()), lesson: null, hearing: null }
  panes.set(id, pane)
  window.on('closed', () => {
    // Whatever this window was writing stops with it; the other windows go on.
    pane.hearing?.cancel()
    if (pane.lesson) {
      // Nothing is asked of the model for a window that is gone: the lesson is kept as far as it was heard.
      const left = pane.lesson.leave().then(() => {}, () => {}).finally(() => closing.delete(left))
      closing.add(left)
    }
    if (pane.session) {
      const closed = pane.session.close().finally(() => closing.delete(closed))
      closing.add(closed)
    }
    panes.delete(id)
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void window.loadURL(devUrl)
  else void window.loadFile(join(__dirname, '../renderer/index.html'))
}

// One process serves every window: the settings, the usage log and the open PDFs are then known in one place.
// A second start hands its PDF (if any) to the running process and ends.
const first = app.requestSingleInstanceLock()
if (!first) app.quit()
else {
  app.on('second-instance', (_event, argv, cwd) => {
    if (app.isReady()) createWindow(pdfArgument(argv, existsSync, cwd))
  })
}

void app.whenReady().then(() => {
  if (!first) return
  // The app has a light interface only, and says so. A window without a title bar of its own keeps a thin edge
  // of the system's on its left, right and bottom (three pixels wide on a display at 150%), which the system
  // paints by this: left to a dark system it is a black line around a light window, with square corners
  // inside the round ones. Once there is a dark interface, this has to be whichever the interface is (see
  // CLAUDE.md).
  nativeTheme.themeSource = 'light'
  // Windows shows notifications only for an app it knows by this name: the one the installer registers,
  // and when run from the sources the program itself.
  if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'local.digitaltutor.app' : process.execPath)
  settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'), keyring)
  setLocale(settings.get().locale, app.getLocale())
  usageLog = new UsageLog(join(app.getPath('userData'), 'usage.db'), join(app.getPath('userData'), 'usage.jsonl'))
  registerIpc()
  createWindow(pdfArgument(process.argv, existsSync))
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(null)
  })
})

// The service this app started ends with it; one the reader started is left running.
app.on('will-quit', () => {
  local?.stopService()
  signingIn?.abort()
  discardSignIns()
  usageLog?.close()
})

app.on('window-all-closed', () => {
  if (process.platform === 'darwin') return
  const limit = new Promise((resolve) => setTimeout(resolve, 3000))
  void Promise.race([Promise.allSettled([...closing]), limit]).then(() => {
    // Opened again meanwhile.
    if (panes.size === 0) app.quit()
  })
})
