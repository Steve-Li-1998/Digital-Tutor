// Types shared by the main process, the preload bridge and the renderer.

/**
 * First line of a `.tutor.jsonl` file. It describes the file as a whole: the
 * message format and the PDF it belongs to. Which API profile and model wrote
 * a reply is recorded on that reply, since both can change along the way.
 */
export interface StoreHeader {
  type: 'header'
  version: 1
  /** The wire format of the stored messages. */
  provider: 'anthropic'
  /** Request parameters that shape the output; reused when the file is continued. */
  request: Record<string, unknown>
  pdf: { sha256: string; pages: number }
  createdAt: string
}

/**
 * Says which message a page's question thread currently ends at. A question
 * can have several answers (regenerated) and a place in the thread several
 * questions (edited); this picks the versions that are shown and sent. The
 * other versions stay in the file and can be switched back to.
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
  meta: {
    lane: Lane
    page: number | null
    /** On a reply: the API profile and the model that were asked to write it. */
    by?: { profile: string; model: string; effort?: Effort }
  }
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
  /** Name of the API profile the reply was requested through, when recorded. */
  profile?: string
  /** Effort the reply was requested with, when recorded. */
  effort?: Effort
  /** When the reply was stored, as an ISO time. */
  at?: string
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
  /** Set when this message has other versions (a regenerated answer, an edited question): which one is shown, counting from 1. */
  versions?: { index: number; count: number }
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
  /** Generation is stopped for this PDF: the reader paused it, or it has not been started by hand yet. */
  paused: boolean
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

/** How hard the model works on a reply: thinking depth and overall token spend. */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
/** Effort levels, lowest first. */
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

/** The wire format an endpoint speaks. Only `anthropic` is implemented so far. */
export type ApiType = 'anthropic' | 'openai' | 'gemini'

/** One API endpoint the app can talk to. The key itself never leaves the main process. */
export interface ApiProfile {
  id: string
  name: string
  apiType: ApiType
  /** `base`: the SDK appends `/v1/messages`. `full`: requests go to exactly this URL. */
  urlMode: 'base' | 'full'
  /** Empty means the official endpoint. */
  url: string
  model: string
  /** Effort requested with this profile's model, when `effortEnabled`. */
  effort: Effort
  /** Off: no effort is sent and the model uses its own default. */
  effortEnabled: boolean
  hasKey: boolean
}

/** Prompt caching: re-reading the already-sent part of a conversation at a lower price. */
export interface CacheSettings {
  enabled: boolean
  /** How long a cached prefix stays usable after it was last read. */
  ttl: '5m' | '1h'
}

/** How far ahead explanations are generated automatically. */
export interface GenerationSettings {
  /** `all`: the whole PDF as soon as it is opened. `ahead`: from the start up to a few pages past the one being read. */
  mode: 'all' | 'ahead'
  /** In `ahead` mode: how many pages past the current one. */
  ahead: number
  /** Start generating as soon as a PDF is opened. When false, nothing is generated until the reader presses start. */
  autoStart: boolean
}

export interface Settings {
  profiles: ApiProfile[]
  activeProfileId: string
  systemPrompt: string
  /** Sent with each page screenshot; `{page}` and `{total}` are filled in. */
  pagePrompt: string
  cache: CacheSettings
  generation: GenerationSettings
}

export interface SettingsView extends Settings {
  defaults: { systemPrompt: string; pagePrompt: string; model: string; effort: Effort }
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
  /** Interrupts automatic generation; the page in progress is dropped and redone on resume. The pause is remembered for this PDF. */
  pauseGeneration(): Promise<void>
  /** Records that the reader started (or resumed) generation for the open PDF. */
  resumeGeneration(): Promise<void>
  /** Each of these returns the page's question thread as it is afterwards. */
  ask(args: { page: number; text: string; images?: ImageAttachment[] }): Promise<ApiResult<QaView[]>>
  /** Writes another answer to the same question; the earlier answer stays available as a version. */
  regenerateAnswer(args: { page: number; answerId: string }): Promise<ApiResult<QaView[]>>
  /** Asks a reworded question in place of an earlier one; the earlier wording stays available as a version. */
  editQuestion(args: {
    page: number
    questionId: string
    text: string
    images?: ImageAttachment[]
  }): Promise<ApiResult<QaView[]>>
  /** Deletes a question and everything after it, from the thread and from the file. */
  deleteQuestion(args: { page: number; questionId: string }): Promise<ApiResult<QaView[]>>
  /** Shows the previous (-1) or next (+1) version of a regenerated answer or an edited question. */
  switchVersion(args: { page: number; messageId: string; direction: -1 | 1 }): Promise<ApiResult<QaView[]>>
  copyText(text: string): Promise<void>
  getSettings(): Promise<SettingsView>
  saveSettings(draft: SettingsDraft): Promise<ApiResult<SettingsView>>
  /** Asks the profile's endpoint which models it offers. */
  listModels(profileId: string): Promise<ApiResult<ModelInfo[]>>
  /** Makes a profile the active one and sets the model it uses. */
  selectModel(args: { profileId: string; model: string; effort?: Effort; effortEnabled?: boolean }): Promise<ApiResult<SettingsView>>
  /** Token usage recorded on this computer, summed per day and model. */
  getUsage(): Promise<UsageDay[]>
  /** Deletes the recorded usage of one model, or of all models when `model` is null. Returns what is left. */
  resetUsage(model: string | null): Promise<UsageDay[]>
  onStream(listener: (event: StreamEvent) => void): () => void
}
