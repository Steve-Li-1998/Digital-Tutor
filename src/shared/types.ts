// Types shared by the main process, the preload bridge and the renderer.

/** First line of a `.tutor.jsonl` file. One file belongs to one provider and one model. */
export interface StoreHeader {
  type: 'header'
  version: 1
  provider: 'anthropic'
  /** The model the file was started with. Each reply records the model that wrote it. */
  model: string
  /** Request parameters that shape the output; reused when the file is continued. */
  request: Record<string, unknown>
  pdf: { sha256: string; pages: number }
  createdAt: string
}

/**
 * Says which message a page's question thread currently ends at. Written when
 * a question is deleted; a regenerated answer or an edited question moves the
 * end simply by being appended. Messages no longer on the thread stay in the
 * file but are not shown or sent.
 */
export interface StoreHead {
  type: 'head'
  page: number
  /** Id of the last message of the thread, or of the page's explanation when the thread is empty. */
  leaf: string
  at: string
}

export type Lane = 'system' | 'trunk' | 'branch'

/**
 * Every other line: one provider-native message, stored as-is in `raw`.
 * `id`/`parent` form the tree: the trunk is one chain, and each page's
 * questions hang off that page's explanation.
 */
export interface StoreLine {
  id: string
  parent: string | null
  at: string
  meta: { lane: Lane; page: number | null }
  raw: unknown
}

/** An image attached to a question. */
export interface ImageAttachment {
  mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'
  /** Base64 data, without a `data:` prefix. */
  data: string
}

/** What one reply did with the prompt cache, and when. */
export interface CacheActivity {
  at: string
  /** Tokens read from the cache. */
  read: number
  /** Tokens written to the cache. */
  write: number
}

/** What the UI shows for one model reply. */
export interface ReplyView {
  thinking: string
  text: string
  /** Model that wrote this reply, when known. */
  model?: string
  /** Set when the reply read from or wrote to the prompt cache. */
  cache?: CacheActivity
  /** Images attached to a question. */
  images?: ImageAttachment[]
}

export interface PageView extends ReplyView {
  page: number
}

export interface QaView extends ReplyView {
  /** Id of the stored message, used to regenerate, edit or delete it. */
  id: string
  role: 'user' | 'assistant'
}

export type OpenStatus = 'new' | 'ok' | 'pdf-changed'

export interface DocState {
  pdfPath: string
  name: string
  storePath: string
  status: OpenStatus
  /** Model that new pages and answers will be generated with. */
  model: string
  trunk: PageView[]
  branches: Record<number, QaView[]>
}

export interface OpenResult {
  state: DocState
  pdfData: Uint8Array
}

export type ApiResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: 'auth' | 'refusal' | 'busy' | 'aborted' | 'error'; message: string }

export interface StreamEvent {
  lane: 'trunk' | 'branch'
  page: number
  kind: 'thinking' | 'text'
  delta: string
}

/** One API endpoint the app can talk to. The key itself never leaves the main process. */
export interface ApiProfile {
  id: string
  name: string
  /** `base`: the SDK appends `/v1/messages`. `full`: requests go to exactly this URL. */
  urlMode: 'base' | 'full'
  /** Empty means the official endpoint. */
  url: string
  model: string
  hasKey: boolean
}

/** Prompt caching: re-reading the already-sent part of a conversation at a lower price. */
export interface CacheSettings {
  enabled: boolean
  /** How long a cached prefix stays usable after it was last read. */
  ttl: '5m' | '1h'
}

export interface Settings {
  profiles: ApiProfile[]
  activeProfileId: string
  systemPrompt: string
  /** Sent with each page screenshot; `{page}` and `{total}` are filled in. */
  pagePrompt: string
  cache: CacheSettings
}

export interface SettingsView extends Settings {
  defaults: { systemPrompt: string; pagePrompt: string; model: string }
}

/** `key`: a string sets it, `null` removes it, leaving it out keeps the stored one. */
export interface ProfileDraft extends Omit<ApiProfile, 'hasKey'> {
  key?: string | null
}

export interface SettingsDraft extends Omit<Settings, 'profiles'> {
  profiles: ProfileDraft[]
}

/** Token usage of one model on one local calendar day. */
export interface UsageDay {
  /** YYYY-MM-DD in this computer's time zone. */
  date: string
  model: string
  requests: number
  /** Input tokens billed at the normal price. */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export interface ModelInfo {
  id: string
  name: string
}

export interface TutorApi {
  pickPdf(): Promise<string | null>
  /** A PDF path passed on the command line (e.g. "Open with"), if any. */
  initialPdf(): Promise<string | null>
  openDocument(pdfPath: string): Promise<ApiResult<OpenResult>>
  /** Moves the existing context file aside and starts a fresh one. */
  resetDocument(): Promise<ApiResult<DocState>>
  generatePage(args: { page: number; total: number; imageBase64: string }): Promise<ApiResult<PageView>>
  /** Each of these returns the page's question thread as it is afterwards. */
  ask(args: { page: number; text: string; images?: ImageAttachment[] }): Promise<ApiResult<QaView[]>>
  /** Writes a new answer to the same question; the old answer and everything after it leave the thread. */
  regenerateAnswer(args: { page: number; answerId: string }): Promise<ApiResult<QaView[]>>
  /** Asks a reworded question in place of an earlier one; that question and everything after it leave the thread. */
  editQuestion(args: {
    page: number
    questionId: string
    text: string
    images?: ImageAttachment[]
  }): Promise<ApiResult<QaView[]>>
  /** Removes a question and everything after it from the thread. */
  deleteQuestion(args: { page: number; questionId: string }): Promise<ApiResult<QaView[]>>
  copyText(text: string): Promise<void>
  getSettings(): Promise<SettingsView>
  saveSettings(draft: SettingsDraft): Promise<ApiResult<SettingsView>>
  /** Asks the profile's endpoint which models it offers. */
  listModels(profileId: string): Promise<ApiResult<ModelInfo[]>>
  /** Makes a profile the active one and sets the model it uses. */
  selectModel(args: { profileId: string; model: string }): Promise<ApiResult<SettingsView>>
  /** Token usage recorded on this computer, summed per day and model. */
  getUsage(): Promise<UsageDay[]>
  /** Deletes the recorded usage of one model, or of all models when `model` is null. Returns what is left. */
  resetUsage(model: string | null): Promise<UsageDay[]>
  onStream(listener: (event: StreamEvent) => void): () => void
}
