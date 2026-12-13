import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { Entry } from '@napi-rs/keyring'
import type {
  Effort,
  ApiResult, DocState, ImageAttachment, ModelInfo, OpenResult, PageView, QaView, SettingsDraft, SettingsView, StreamEvent, UsageDay,
} from '../shared/types'
import { NO_KEY, classifyError, makeClient } from './claude'
import { PausedStore, opensPaused } from './paused'
import { DEFAULT_SEARCH_RESULTS } from './config'
import { Session, type RunConfig } from './session'
import { fetchPage, searchWeb } from './web'
import { SettingsStore, type SecretStore } from './settings'
import { UsageLog, toRecord } from './usage'

let window: BrowserWindow | null = null
let session: Session | null = null
let client: Anthropic | null = null

let settings: SettingsStore
let usageLog: UsageLog
let pausedPdfs: PausedStore

// ---- credentials ----
// Each profile's key lives in the operating system's credential store
// (Windows Credential Manager, macOS Keychain, Linux Secret Service).

const keyEntry = (profileId: string): Entry => new Entry('digital-tutor', `profile:${profileId}`)

const keyring: SecretStore = {
  get(profileId) {
    try {
      return keyEntry(profileId).getPassword()
    } catch (error) {
      console.error('[keyring] could not read a stored key:', error)
      return null
    }
  },
  set: (profileId, key) => keyEntry(profileId).setPassword(key),
  delete(profileId) {
    try {
      keyEntry(profileId).deletePassword()
    } catch {
      // Nothing was stored for this profile.
    }
  },
}

/** The client for the active profile, rebuilt after the settings change. */
function getClient(): Anthropic {
  client ??= makeClient(settings.activeProfile(), settings.activeKey())
  return client
}

/** Whether a request can be sent at all: a saved key for the active profile, or one in the environment. */
function hasKey(): boolean {
  return Boolean(settings.activeKey() || process.env['ANTHROPIC_API_KEY'] || process.env['ANTHROPIC_AUTH_TOKEN'])
}

function runConfig(): RunConfig {
  const { systemPrompt, pagePrompt, cache, summary, web } = settings.get()
  // The search tool is only offered when there is a key to search with.
  const provider = web.search === 'off' ? null : web.search
  const searchKey = provider && settings.searchKey(provider)
  const { name, model, effort, effortEnabled } = settings.activeProfile()
  return {
    profile: name, model, effort: effortEnabled ? effort : null, systemPrompt, pagePrompt, cache, summary,
    web: {
      search: provider && searchKey ? (query, count, signal) =>
            // The model says how many it wants; the setting caps it.
            searchWeb(provider, searchKey, query, Math.min(web.maxResults, Math.max(1, count ?? DEFAULT_SEARCH_RESULTS)), signal) : null,
      fetch: web.fetch ? (url, signal) => fetchPage(url, signal) : null,
    },
  }
}

const failure = (error: unknown): { ok: false; code: 'error'; message: string } => ({
  ok: false,
  code: 'error',
  message: error instanceof Error ? error.message : String(error),
})

const NO_SESSION = { ok: false, code: 'error', message: '还没有打开课件。' } as const

function emit(event: StreamEvent): void {
  window?.webContents.send('stream', event)
}

// The model can ask to look at a page that was never sent. Only the renderer can draw the PDF.
const renders = new Map<number, (data: string | null) => void>()
let renderSeq = 0

function renderPage(page: number): Promise<string | null> {
  if (!window) return Promise.resolve(null)
  const id = ++renderSeq
  return new Promise((resolve) => {
    const done = (data: string | null): void => {
      if (renders.delete(id)) resolve(data)
    }
    renders.set(id, done)
    window?.webContents.send('renderPage', { id, page })
    setTimeout(() => done(null), 20000)
  })
}

function registerIpc(): void {
  ipcMain.on('pageRendered', (_e, args: { id: number; data: string | null }) => {
    renders.get(args.id)?.(typeof args.data === 'string' ? args.data : null)
  })

  ipcMain.handle('pickPdf', async (): Promise<string | null> => {
    if (!window) return null
    const result = await dialog.showOpenDialog(window, {
      title: '打开 PDF 课件',
      properties: ['openFile'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    return result.canceled ? null : result.filePaths[0]
  })

  ipcMain.handle('initialPdf', (): string | null => {
    const arg = process.argv.slice(1).find((a) => /\.pdf$/i.test(a) && existsSync(a))
    return arg ? resolve(arg) : null
  })

  ipcMain.handle('openDocument', (_e, pdfPath: string): ApiResult<OpenResult> => {
    try {
      session?.close()
      const opened = Session.open(pdfPath, runConfig, (model, usage) => usageLog.add(toRecord(model, usage)), renderPage, (text) =>
        window?.webContents.send('notesChanged', text),
      )
      session = opened.session
      const paused = opensPaused(pausedPdfs.get(session.pdfPath), settings.get().generation.autoStart)
      return { ok: true, value: { ...opened.result, paused } }
    } catch (error) {
      session = null
      return failure(error)
    }
  })

  ipcMain.handle('resetDocument', (): ApiResult<DocState> => {
    if (!session) return NO_SESSION
    try {
      return { ok: true, value: session.reset() }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle(
    'generatePage',
    async (_e, args: { page: number; total: number; imageBase64: string }): Promise<ApiResult<PageView>> => {
      if (!session) return NO_SESSION
      if (!hasKey()) return NO_KEY
      try {
        return await session.generatePage(getClient(), args, emit)
      } catch (error) {
        return { ok: false, ...classifyError(error) }
      }
    },
  )

  ipcMain.handle('stopAnswer', (): void => session?.stopAnswer())

  ipcMain.handle('saveNotes', (_e, args: { text: string; base: string }): ApiResult<{ text: string; kept: boolean }> => {
    if (!session) return NO_SESSION
    return session.saveNotes({ text: String(args?.text ?? ''), base: String(args?.base ?? '') })
  })

  ipcMain.handle('dropStaleThinking', (): ApiResult<true> => {
    if (!session) return NO_SESSION
    try {
      return session.dropStaleThinking()
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('pauseGeneration', async (): Promise<void> => {
    if (!session) return
    // Nothing is interrupted: the page being written is finished, and the interface asks for no further one.
    pausedPdfs.set(session.pdfPath, 'paused')
  })

  ipcMain.handle('resumeGeneration', (): void => {
    if (session) pausedPdfs.set(session.pdfPath, 'started')
  })

  // Thread operations that call the model share one shape.
  const threadCall = <A>(
    channel: string,
    run: (current: Session, client: Anthropic, args: A) => Promise<ApiResult<QaView[]>>,
  ): void => {
    ipcMain.handle(channel, async (_e, args: A): Promise<ApiResult<QaView[]>> => {
      if (!session) return NO_SESSION
      if (!hasKey()) return NO_KEY
      try {
        return await run(session, getClient(), args)
      } catch (error) {
        return { ok: false, ...classifyError(error) }
      }
    })
  }
  threadCall<{ page: number; text: string; images?: ImageAttachment[] }>('ask', (s, c, args) => s.ask(c, args, emit))
  threadCall<{ page: number; answerId: string }>('regenerateAnswer', (s, c, args) => s.regenerateAnswer(c, args, emit))
  threadCall<{ page: number; questionId: string; text: string; images?: ImageAttachment[] }>('editQuestion', (s, c, args) => s.editQuestion(c, args, emit))

  ipcMain.handle('deleteQuestion', (_e, args: { page: number; questionId: string }): ApiResult<QaView[]> => {
    if (!session) return NO_SESSION
    try {
      return session.deleteQuestion(args)
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle(
    'switchVersion',
    (_e, args: { page: number; messageId: string; direction: -1 | 1 }): ApiResult<QaView[]> => {
      if (!session) return NO_SESSION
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

  ipcMain.handle('getSettings', (): SettingsView => settings.view())

  ipcMain.handle('listModels', async (_e, profileId: string): Promise<ApiResult<ModelInfo[]>> => {
    const profile = settings.profile(profileId)
    if (!profile) return failure('找不到这组配置。')
    if (profile.urlMode === 'full' && profile.url.trim()) {
      return failure('完整 URL 只指向对话接口，无法从它获取模型列表，请手动填写模型。')
    }
    try {
      const models: ModelInfo[] = []
      for await (const model of makeClient(profile, settings.keyOf(profileId)).models.list()) {
        models.push({ id: model.id, name: model.display_name || model.id })
      }
      return { ok: true, value: models }
    } catch (error) {
      return { ok: false, ...classifyError(error) }
    }
  })

  ipcMain.handle('selectModel', (_e, args: { profileId: string; model: string; effort?: Effort; effortEnabled?: boolean }): ApiResult<SettingsView> => {
    try {
      const view = settings.select(args.profileId, args.model, args.effort, args.effortEnabled)
      client = null
      return { ok: true, value: view }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('saveSettings', (_e, draft: SettingsDraft): ApiResult<SettingsView> => {
    try {
      const view = settings.save(draft)
      client = null
      return { ok: true, value: view }
    } catch (error) {
      return failure(error)
    }
  })
}

function createWindow(): void {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    title: 'Digital Tutor',
    backgroundColor: '#F7F6F2',
    autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, '../preload/index.js') },
  })
  // Links in explanations open in the system browser, never inside the app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  // Surface renderer problems in the terminal that started the app.
  window.webContents.on('preload-error', (_e, path, error) => console.error('[preload-error]', path, error))
  window.webContents.on('render-process-gone', (_e, details) => console.error('[renderer-gone]', details.reason))
  window.webContents.on('console-message', (event) => {
    if (event.level === 'error') console.error('[renderer]', event.message, `(${event.sourceId}:${event.lineNumber})`)
  })
  window.on('closed', () => {
    window = null
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void window.loadURL(devUrl)
  else void window.loadFile(join(__dirname, '../renderer/index.html'))
}

void app.whenReady().then(() => {
  settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'), keyring)
  usageLog = new UsageLog(join(app.getPath('userData'), 'usage.jsonl'))
  pausedPdfs = new PausedStore(join(app.getPath('userData'), 'paused.json'))
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  session?.close()
  if (process.platform !== 'darwin') app.quit()
})
