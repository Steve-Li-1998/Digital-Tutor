import type { LocaleSetting } from './i18n'
// Types shared by the main process, the preload bridge and the renderer.

/**
 * What a context says of itself as a whole, in the one row the database has for that: the PDF it belongs to,
 * and what holds for all of its messages at once. Which API profile and model wrote a reply is recorded on that
 * reply, since both can change along the way. Which format the database has is said by the file itself, for
 * all of its tables at once: see `STORE_VERSION`.
 */
export interface StoreInfo {
  pdf: { sha256: string; pages: number }
  createdAt: string
  /**
   * Where the PDF is not cut into segments, and all of it is one conversation: the reader agreed that it goes
   * on without thinking the API no longer accepts, or a page was taken out from between the others or put
   * there. Every request then asks for such thinking to be dropped. Each segment has a yes of its own.
   */
  dropStaleOutside: boolean
  /** The pages the reader wants left out of generation. */
  skipped: number[]
}

/**
 * A stretch of the trunk that is sent as one conversation: what a request of one of its pages carries, in the
 * order it was sent, after the summaries of the pages before its first. It says which pages it holds, one by
 * one, and only ever gains pages at its end: so what was sent of it stays what the cache holds. It lasts as
 * long as something of it can still be in the cache, and goes when a page before its first changes, since it
 * opens with what those pages held.
 *
 * A page can stand in several: in the one it was explained in, in others it joined later as screenshot and
 * text, and in one begun for it alone when something is asked about it after what its segment left in the
 * cache has run out. A request about a page belongs to the newest segment that held the page as it was written
 * when the request was sent: which is told by `created`.
 */
export interface StoreSegment {
  id: string
  /** When it was begun: the time of the first request of it. */
  created: string
  /** The API profile and the model it is sent to: a cache is kept for each, so each has segments of its own. */
  profile: string
  model: string
  /** It takes no further page: it has as many as a segment may, or was begun for one page explained after later ones. */
  closed: boolean
  /**
   * The reader agreed that it goes on without thinking the API no longer accepts, or a page was taken out from
   * between its others. Every request of it asks for such thinking to be dropped.
   */
  dropStaleThinking: boolean
  /**
   * Its pages in the order they were sent, each by the id of the message the page was asked with. `full`: the
   * page goes as it was written: it was explained in this segment, or the segment was begun for it alone.
   * Otherwise it was explained elsewhere meanwhile (by another model, or after later pages) and goes as its
   * screenshot and the text of its explanation.
   */
  pages: Array<{ line: string; full: boolean }>
}

/**
 * First line of a context file of the formats before the database (`context.jsonl`). It describes the file as a whole: the
 * message format and the PDF it belongs to.
 */
export interface StoreHeader {
  type: 'header'
  /**
   * The format of the file, see `STORE_VERSION`. 2: may hold segments, summaries and tool rounds. 3: also pages
   * left out, replies that were broken off, and questions that joined a reply while it was being written.
   * 4: every reply says which API wrote it, by the names of `ApiType`. 5: every message the app wrote says what
   * its pieces are (`meta.parts`) and no longer has to be told by its wording, which is English from here on;
   * and a reply may have called the tool that looks up earlier questions.
   */
  version: number
  /** Written by earlier versions, when every reply came from Anthropic. Each reply now says its own API (`meta.api_type`). */
  provider?: 'anthropic'
  /**
   * The request parameters the app had when the file was begun. Nothing reads them: what a request is sent with
   * is what the app and the profile say now. A database does not hold them.
   */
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

/**
 * An embedding model a document has vectors of: the profile whose endpoint has it, by id and by the name it
 * had, and the model. `key` names its set of vectors within the file of vectors. Vectors of two models cannot
 * be compared, so each model has a set of its own.
 */
export interface StoreEmbedder {
  key: string
  profileId: string
  profile: string
  model: string
}

/**
 * The vector of an answer with its questions, or of a question nothing was answered to: what a search by
 * meaning compares. `of`: the first line of the answer, or the question, in the context file. Worked out from
 * those lines, so it goes when they are deleted and can be worked out again. Kept in a file of its own beside
 * the context file.
 */
export interface StoreVector {
  type: 'vector'
  of: string
  /** The `key` of the embedding model it was made with. */
  set: string
  /** The vector at length one, each number as a signed byte, in base64. A number is its byte times `scale`. */
  vector: string
  scale: number
}

/** One set of vectors a document has, as the settings show it. */
export interface VectorSet {
  key: string
  /** The profile, by the name it had when the set was begun, and the embedding model. */
  profile: string
  model: string
  /** How many vectors it holds, and how many questions and answers there are to have one. */
  count: number
  total: number
  /** The model can still be asked: its profile is there and has embedding models. */
  usable: boolean
  /** It is the set searches go by now. */
  inUse: boolean
  /** It is of the embedding model chosen in the settings. */
  chosen: boolean
}

/** The sets of vectors a document has, and the embedding model the settings name, if they name one. */
export interface VectorSets {
  sets: VectorSet[]
  chosen: { profile: string; model: string } | null
}

/** In a file of lines: the pages the reader wants left out of generation. The last of these records counts. */
export interface StoreSkips {
  type: 'skips'
  pages: number[]
  at: string
}

/**
 * `trunk`: page screenshots and their explanations. `branch`: questions and answers of one page. Only these two
 * are kept. The others are messages made for a request and gone with it: `system`: the system prompt.
 * `carried`: what opens a segment, the summaries of the earlier pages and the last of those pages in full.
 * `summary`: the request for a page's summary and its reply, of which only the text is kept, with the
 * explanation it sums up. Files of the formats before the database hold lines of all five.
 */
export type Lane = 'system' | 'trunk' | 'branch' | 'summary' | 'carried'

/**
 * One provider-native message, stored as-is in `raw`. `id`/`parent` form the tree: the trunk is one chain, each
 * page following the explanation of the page before it, and each page's questions hang off that page's
 * explanation.
 */
export interface StoreLine {
  id: string
  parent: string | null
  at: string
  /**
   * On the message a page's explanation ends with: what the page holds, in a sentence or two, as the model
   * wrote it right after explaining it. It stands in for the page wherever the page itself is not sent.
   */
  summary?: string
  meta: {
    lane: Lane
    page: number | null
    /**
     * On a reply: the API it was written by, whose shape `raw` has. Messages the app writes itself (pages,
     * questions, tool results) are in one form whatever the API, and say nothing here. Files of the formats
     * 1 and 2 may lack it on a reply, which is Anthropic's then, or have it by an earlier name: see `apiTypeOf`.
     */
    api_type?: ApiType
    /** On a reply: the API profile and the model that were asked to write it. */
    by?: { profile: string; model: string; effort?: Effort }
    /**
     * On a reply: when the request it answers was sent. What the request left in the cache lives from then,
     * not from `at`, which is when the reply was there. Replies written before this was noted lack it: the
     * time of the message before them stands in for it, which is the same but for another answer to a question.
     */
    sent?: string
    /**
     * On a reply: the time zone the reader was in when its request was sent, by its name (`Europe/Berlin`).
     * The message a reply answers tells the model when it was sent, in local time. That is no part of what is
     * kept of the message: it is worked out from `sent` and this whenever the message is sent, so it reads
     * the same wherever the PDF is opened later.
     */
    zone?: string
    /**
     * Part of a reply that is not its end: the model asking to look at a page,
     * or the page handed back to it. The reply ends at the next line without this.
     */
    step?: boolean
    /**
     * How the turn ended. On a reply, what the API said of it, in one wording whichever API it was: see
     * `FinishReason`. On the app's note that a reply was broken off, by the reader or by an error: which of
     * the two. What had been written of the reply stands before the note, as steps: such a reply has no end
     * of its own. Replies from before this was noted lack it.
     */
    finish?: FinishReason
    /** On the note that a reply was broken off by an error: what went wrong, as the reader was told. */
    failed?: string
    /** In a file of lines, on a system line: see `StoreInfo.dropStaleThinking`. */
    dropStaleThinking?: boolean
    /** In a file of lines, on a system line: which segment it starts, counting from 1. Absent means the first. */
    segment?: number
    /**
     * On a message the app wrote whose content is a list: what each piece of it is, in order. Only in a file
     * of lines, where a message held the stamp of its time and the summaries that opened its segment, and on
     * messages made for one request. The database keeps none: what it holds of a message is the message's own.
     */
    parts?: PartKind[]
  }
  raw: unknown
}

/**
 * How a turn of the model's ended. The first five are what the APIs say, each in its own words, put in one
 * wording here: `stop`, it had said what it had to say; `tool_calls`, it asks for tools; `length`, it ran into
 * the limit on its length; `refusal`, it declined; `pause`, the API broke the turn off in the middle of its own
 * tools, to be gone on with. The last two are the app's: the request did not come to an end of its own, because
 * the reader stopped it (`interrupted`) or something went wrong (`error`).
 */
export type FinishReason = 'stop' | 'tool_calls' | 'length' | 'refusal' | 'pause' | 'interrupted' | 'error'
export const FINISH_REASONS: readonly FinishReason[] = ['stop', 'tool_calls', 'length', 'refusal', 'pause', 'interrupted', 'error']

/**
 * What one piece of a message's content is. `time`: the stamp of when it was sent, which the reader is not
 * shown. `summaries`: the summaries of the earlier pages, which open a segment. `own`: the message itself, a page with its prompt or a question with its images.
 */
export type PartKind = 'time' | 'summaries' | 'own'

/** An image attached to a question. */
export interface ImageAttachment {
  mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'
  /** Base64 data, without a `data:` prefix. */
  data: string
}

/** A question as it is sent. */
export interface Question {
  text: string
  images: ImageAttachment[]
}

/** What one reply did with the prompt cache, and when. */
export interface CacheActivity {
  /** When the request was sent: the cache entry's lifetime runs from then. */
  at: string
  /** Tokens read from the cache. */
  read: number
  /** Tokens written to the cache. */
  write: number
}

/** Something found on the web that a reply can cite. */
export interface Source {
  title: string
  url: string
  /** The passages of the page that were cited, where the API gives them. */
  quotes?: string[]
}

/** One place in the notes the model wants to change, with the lines around it. */
export interface NotesHunk {
  /** The heading it stands under, when that is not among the lines. */
  heading: string | null
  lines: Array<{ op: ' ' | '-' | '+'; text: string }>
}

/** A change of the notes the reader is asked to approve. */
export interface NotesChange {
  action: 'append' | 'edit'
  hunks: NotesHunk[]
}

/** One use of a tool, as the interface names it. `notes-kept`: a change of the notes that was not made. */
export interface ToolAction {
  kind: 'page' | 'search' | 'fetch' | 'notes-read' | 'notes-write' | 'notes-kept' | 'time' | 'asked-read' | 'asked-search'
  /**
   * The page number, the search words, or the address; empty for the notes and the clock. `asked-read`: the page
   * whose questions and answers were read; `asked-search`: what was looked for among them.
   */
  detail: string
}

/** The tokens one reply was billed for. A reply during which the model used tools is several requests, added up. */
export interface ReplyUsage {
  requests: number
  /** Input tokens at the normal price: not read from or written to the cache. */
  input: number
  output: number
  cacheRead: number
  /** Written to the cache for five minutes. Also holds writes whose duration the API did not say. */
  cacheWrite5m: number
  /** Written to the cache for an hour. */
  cacheWrite1h: number
  /** What the endpoint itself said the reply cost, in US dollars. Only some gateways report it; the official API does not. */
  reportedCost?: number
}

export type ReplyPart = { thinking: string } | { actions: ToolAction[] } | { text: string }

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
  /** What the model did with its tools while writing this reply, in order: pages looked at, searches, web pages read. */
  actions?: ToolAction[]
  /**
   * The reply in the order it happened: every stretch of thinking, every use of tools and every piece of
   * text, so that each is shown where it came. `thinking` and `text` above hold the same, each in one piece.
   */
  parts?: ReplyPart[]
  /** Token counts of the request (or requests) that produced this reply. */
  usage?: ReplyUsage
  /** The web sources this reply cites, by links in its text. */
  sources?: Source[]
  /** Set when the reply read from or wrote to the prompt cache. */
  cache?: CacheActivity
  /** Images attached to a question. */
  images?: ImageAttachment[]
  /** The reply ran into the limit on its length and ends in the middle. */
  cutOff?: boolean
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
  /** This answer was broken off: it holds what had been written by then, possibly nothing. */
  stopped?: boolean
  /** What went wrong, when it was an error and not the reader that broke it off. */
  failed?: string
}

/**
 * `newer`: written by a later version of the app than this one, which may not understand all of it.
 * `older`: of an earlier format. It is only read until the reader has it converted, where it can be.
 */
export type OpenStatus = 'new' | 'ok' | 'pdf-changed' | 'newer' | 'older'

export interface DocState {
  pdfPath: string
  name: string
  storePath: string
  status: OpenStatus
  /** With `older`: this app can convert the file to the format it writes. */
  convertible?: boolean
  /** Model that new pages and answers will be generated with. */
  model: string
  /** The explained pages, in order. A page the reader removed or skipped is missing. */
  trunk: PageView[]
  /** The pages generation leaves out, as long as they have no explanation. */
  skipped: number[]
  branches: Record<number, QaView[]>
  /**
   * Set when the vectors of this document's questions and answers cannot be used: they were made with an
   * embedding model of a profile that is gone or has no such models any more. Names that profile and model.
   */
  lostEmbedder?: { profile: string; model: string }
  /**
   * Set when the settings name another embedding model than the one this document's vectors are of, and the
   * reader has not said yet whether a set of that one is to be made. `has`: the set searches go by now.
   */
  otherEmbedder?: { has: { profile: string; model: string }; chosen: { profile: string; model: string } }
  summaries: SummaryState
}

/** How things stand with the summaries of a document's explained pages. */
export interface SummaryState {
  /** The explained pages that have no summary, in their order: all of them, whether or not summaries are in use. */
  lacking: number[]
  /** Summaries are being written right now. */
  filling: boolean
  /**
   * While pages left without a summary earlier are being caught up on: how many pages that run began with, and
   * how many of them have theirs by now. Not set for the summary each page gets right after it is explained.
   */
  progress?: { done: number; total: number }
}

/** What a window is told of its document's vectors: the two notices of `DocState`, each null when there is nothing to say. */
export interface VectorNotices {
  lostEmbedder: NonNullable<DocState['lostEmbedder']> | null
  otherEmbedder: NonNullable<DocState['otherEmbedder']> | null
}

export interface OpenResult {
  state: DocState
  pdfData: Uint8Array
  /** Generation waits for the reader: the PDF has explanations already, or new PDFs are not started automatically. */
  paused: boolean
  /** The reader's notes for this PDF, as they are on disk. */
  notes: string
}

export type ApiResult<T> =
  | { ok: true; value: T }
  | {
      ok: false
      /**
       * `stale-thinking`: the API refused because the thinking already in this part of the conversation was
       * written under another system prompt or other tools. The reader decides whether to go on without it (`dropStaleThinking`).
       *
       * `summaries`: a question waited for the summaries of the pages before its own, and they could not be
       * written. `message` is what went wrong with them.
       */
      code: 'auth' | 'refusal' | 'busy' | 'aborted' | 'error' | 'stale-thinking' | 'summaries'
      message: string
      /** The page's thread, when the question was kept in it all the same, with what there is of the answer. */
      thread?: QaView[]
    }

/** What the interface needs to know of the segments to tell what a request would find in the cache. */
export interface SegmentState {
  /** Whether long PDFs are cut into segments at all. */
  enabled: boolean
  /** Pages a segment holds at most. */
  every: number
  /** Pages the segment the next page would be written into holds so far. 0 when there is none: the next page begins one. */
  pages: number
  /** The explained pages whose segment is still there: what was sent for them can still be in the cache. */
  kept: number[]
}

/** What arrives of a reply while it is written: more of its thinking or text, or a tool it uses. */
export type Delta = { kind: 'thinking' | 'text'; delta: string } | { kind: 'action'; action: ToolAction }

export type StreamEvent = { lane: 'trunk' | 'branch'; page: number } & (
  | Delta
  /**
   * Summaries of explained pages are being written, before the next page can be. `delta` names the pages
   * (e.g. "第 12 页"), and is empty once that is done.
   */
  | { kind: 'summary'; delta: string }
)

/** How hard the model works on a reply: thinking depth and overall token spend. */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
/** Effort levels, lowest first. */
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

/**
 * The wire format an endpoint speaks, named by the provider that defined it and by which of its APIs it is.
 * Chat Completions is what most other providers speak too.
 *
 * `openai-chatgpt` is a way to reach OpenAI more than a format of its own: the reader signs in to their ChatGPT
 * account and requests are counted against their plan. What comes back is the Responses API's, and is stored
 * as that (`wireOf`): no reply says it came this way.
 */
export type ApiType = 'anthropic-messages' | 'openai-chat-completions' | 'openai-responses' | 'gemini-interactions' | 'openai-chatgpt'
export const API_TYPES: readonly ApiType[] = ['anthropic-messages', 'openai-chat-completions', 'openai-responses', 'gemini-interactions', 'openai-chatgpt']

/** Whether a profile of this type is used by signing in, and so has no address and no key of its own. */
export const signsIn = (api: ApiType): boolean => api === 'openai-chatgpt'

/** The format the replies of a profile of this type have, which is what a stored reply says of itself. */
export const wireOf = (api: ApiType): Exclude<ApiType, 'openai-chatgpt'> => (api === 'openai-chatgpt' ? 'openai-responses' : api)

/** What two of them were called before every name said which API it is: in settings, and in context files up to format 3. */
const EARLIER_API_NAMES: Record<string, ApiType> = { anthropic: 'anthropic-messages', openai: 'openai-chat-completions' }

/** The API a stored name stands for, an earlier name included. Null for anything else. */
export function apiTypeOf(name: unknown): ApiType | null {
  if (typeof name !== 'string') return null
  if (API_TYPES.includes(name as ApiType)) return name as ApiType
  return Object.hasOwn(EARLIER_API_NAMES, name) ? EARLIER_API_NAMES[name] : null
}

/** One API endpoint the app can talk to. The key itself never leaves the main process. */
export interface ApiProfile {
  id: string
  name: string
  apiType: ApiType
  /** `base`: the SDK appends `/v1/messages`. `full`: requests go to exactly this URL. */
  urlMode: 'base' | 'full'
  /** Empty means the official endpoint. */
  url: string
  /** Empty: none chosen yet. The first model the endpoint lists is taken when the profile is first used. */
  model: string
  /** Effort requested with this profile's model, when `effortEnabled`. */
  effort: Effort
  /** Off: no effort is sent and the model uses its own default. */
  effortEnabled: boolean
  /** Prompt caching with this profile. Each API has its own lifetimes, so it belongs to the profile. */
  cache: CacheSettings
  /**
   * How many requests go to this profile's endpoint at the same time, where there are many that do not wait for
   * one another: the summaries of pages that were explained without one. Pages are explained one after the other
   * whatever this says. How many an endpoint takes differs from provider to provider, so it belongs to the profile.
   */
  concurrency: number
  /** Whether a key is saved for it. Of a profile that is used by signing in: whether it is signed in. */
  hasKey: boolean
  /** The account a profile is signed in to, where it is used by signing in. */
  account?: string
}

/** How many requests a profile sends at the same time unless the reader says otherwise, and the bounds of what they can say. */
export const DEFAULT_CONCURRENCY = 3
export const MIN_CONCURRENCY = 1
export const MAX_CONCURRENCY = 200

/** A number of requests at the same time as a profile can have it: whole, within the bounds, the usual one for anything else. */
export function fitConcurrency(value: unknown): number {
  const n = Math.round(Number(value))
  return typeof value === 'number' && Number.isFinite(n) ? Math.min(MAX_CONCURRENCY, Math.max(MIN_CONCURRENCY, n)) : DEFAULT_CONCURRENCY
}

/** Prompt caching: re-reading the already-sent part of a conversation at a lower price. */
export interface CacheSettings {
  enabled: boolean
  /** How long a cached prefix stays usable after it was last read. Which two an API offers: see `CACHE_TTLS`. */
  ttl: CacheTtl
}

/** Anthropic keeps a cached prefix for 5 minutes or an hour, OpenAI's Responses API for 30 minutes or 12 hours. */
export type CacheTtl = '5m' | '1h' | '30m' | '12h'

/** How far ahead explanations are generated automatically. */
export interface GenerationSettings {
  /** `all`: the whole PDF as soon as it is opened. `ahead`: from the start up to a few pages past the one being read. */
  mode: 'all' | 'ahead'
  /** In `ahead` mode: how many pages past the current one. */
  ahead: number
  /** Start generating as soon as a PDF is opened. When false, nothing is generated until the reader presses start. */
  autoStart: boolean
}

/** Cutting a long PDF into segments so a request never carries every page. */
export interface SummarySettings {
  /** Off: the whole PDF stays one conversation, and no page is summarised. */
  enabled: boolean
  /**
   * Pages a segment holds at most. Every page is summarised as soon as it is explained; a segment that spans
   * this many pages is followed by a new one, which starts from the summaries. One also starts wherever the
   * cache of the segment before has run out, or another model takes over.
   */
  every: number
  /**
   * How many of the last pages before a segment are repeated in full (screenshot and explanation) at its
   * start, after the summaries. 0: none. Never more than `every`.
   */
  keep: number
}

export type SearchProvider = 'tavily' | 'brave'

/** Which MinerU analyses the layout of a PDF before it is translated. */
export interface MinerUSettings {
  /** `cloud`: MinerU's hosted service, with a token. `local`: a MinerU service the reader runs themselves. */
  service: 'cloud' | 'local'
  /** Where the reader's own service listens. */
  url: string
  /** Whether the app starts the reader's own service when a layout is wanted and nothing answers at `url`. */
  autoStart: boolean
  /** The folder the reader's own MinerU is in: where it is installed to and started from. Empty: MinerU's usual one. */
  home: string
}

/** How things stand with a MinerU on this computer. */
export type LocalMinerUState =
  | { state: 'absent' }
  | { state: 'installing'; stage: 'uv' | 'python' | 'package' | 'models'; detail: string }
  | { state: 'installed' }
  | { state: 'failed'; message: string }

/** Tools that reach the internet. Both are off unless the reader turns them on. */
export interface WebSettings {
  /**
   * Which search service the search tool uses; `off` leaves the tool out. Its key is kept in the credential store.
   * `native`: the search (and, where there is one, the page reader) of the API itself, run on the provider's side.
   */
  search: 'off' | 'native' | SearchProvider
  /** The most results one search may return; the model asks for a number and gets at most this many. */
  maxResults: number
  /** Offer the tool that reads a web page. */
  fetch: boolean
}

/** What pages are translated with. Translating a page is a request of its own, so it can go to a cheaper model. */
export interface TranslationSettings {
  /** The profile to translate with. Empty: the profile and the model the explanations are written with. */
  profileId: string
  /** The model of that profile to translate with. Empty: the model the profile has. */
  model: string
}

/**
 * What the questions and answers of other pages are searched with when the model looks something up in them.
 * A search by meaning needs an embedding model, which is not one of those that write the explanations.
 */
export interface LookupSettings {
  /** The profile whose endpoint has the embedding model. Empty: none, and the search goes by the words alone. */
  profileId: string
  /** The embedding model. Empty: none either. */
  model: string
  /** The most places one search answers with. How many it wants each time is for the model to say. */
  maxResults: number
  /**
   * The profile whose model says which of the places found are about what was looked for, before they go back.
   * Empty: nobody does, and all of them go back.
   */
  siftProfileId: string
  /** The model of that profile to sift with. Empty: the model the profile has. */
  siftModel: string
}

export interface Settings {
  profiles: ApiProfile[]
  activeProfileId: string
  systemPrompt: string
  /** Sent with each page screenshot; `{page}`, `{total}` and `{language}` are filled in. */
  pagePrompt: string
  /** What a page is translated with. `{language}` stands for the language to translate into. */
  translationPrompt: string
  /** The interface's language. */
  locale: LocaleSetting
  /**
   * The name of the language explanations are written in: what `{language}` in the system prompt and the
   * page prompt stands for. Empty: the interface's language.
   */
  explainLanguage: string
  generation: GenerationSettings
  summary: SummarySettings
  web: WebSettings
  mineru: MinerUSettings
  translation: TranslationSettings
  lookup: LookupSettings
  lesson: LessonSettings
}

/** The page a change of the notes is asked for on when it is asked for in a spoken lesson, which is on no page. */
export const LESSON_PAGE = 0

/** The services that speak and listen in a lesson. */
export type SpeechService = 'aliyun' | 'volcengine' | 'elevenlabs' | 'azure' | 'minimax'
export const SPEECH_SERVICES: readonly SpeechService[] = ['aliyun', 'volcengine', 'elevenlabs', 'azure', 'minimax']

/** The services that are reached at an address the reader may set. Empty stands for the one every account has. */
export const SPEECH_WITH_URL: readonly SpeechService[] = ['aliyun', 'elevenlabs', 'minimax']

/**
 * What each service speaks and listens with unless the reader says otherwise: the models and voices the
 * services' documentation led with at the end of 2026. With Volcengine a "model" is the resource the account
 * is billed by. Azure has no model to speak with, the voice says it all, and what it listens with is the
 * language to listen for. Names of this kind change often: all of them can be set.
 */
export const SPEECH_DEFAULTS: Record<SpeechService, { speak: string; voice: string; listen: string }> = {
  aliyun: { speak: 'cosyvoice-v3-flash', voice: 'longanyang', listen: 'fun-asr-realtime' },
  volcengine: { speak: 'seed-tts-2.0', voice: 'zh_female_vv_uranus_bigtts', listen: 'volc.seedasr.sauc.duration' },
  elevenlabs: { speak: 'eleven_flash_v2_5', voice: 'JBFqnCBsd6RMkjVDRZzb', listen: 'scribe_v2_realtime' },
  azure: { speak: '', voice: 'zh-CN-XiaoxiaoMultilingualNeural', listen: 'zh-CN' },
  minimax: { speak: 'speech-2.8-turbo', voice: 'male-qn-qingse', listen: 'asr-1.0' },
}

/** An account with a speech service: how it is reached. Its key is kept apart, like every key. */
export interface SpeechAccount {
  id: string
  name: string
  service: SpeechService
  /**
   * Where the service is reached, for those of `SPEECH_WITH_URL`. Empty: the address every account has. With
   * Alibaba Cloud a workspace has one of its own, with ElevenLabs an account kept in one region, and MiniMax
   * has one platform in China and one for everywhere else.
   */
  url: string
  /** Volcengine only, and only for an account of the old console, which names an app beside its key. */
  appId: string
  /** Azure only: the region the resource is in, as Azure writes it (`eastus`). */
  region: string
  /**
   * The most requests to read out that are sent in any one minute, a sentence being one request. Left out: as
   * many as there are. For an account the service allows only so many a minute.
   */
  limit?: number
}

/** What a spoken lesson goes by. */
export interface LessonSettings {
  /** The system prompt of a lesson. `{language}` stands for the language to speak in. */
  prompt: string
  /** The accounts with speech services there are to choose from. */
  accounts: SpeechAccount[]
  /**
   * What reads out: the account (empty: none chosen), the model, and the voice, which belongs to the model.
   * With Volcengine the model is the resource the account is billed by; Azure has none.
   */
  speak: { account: string; model: string; voice: string }
  /** What listens, in the same way. With Azure the model is the language to listen for, or several with commas between them. */
  listen: { account: string; model: string }
  /**
   * The sizes, in tokens, at which the conversation of a lesson is replaced by a digest: while the lesson goes
   * on, and when it rests or is left. One pair for every model. Null: not set, and no lesson begins until both are.
   */
  digestDuring: number | null
  digestAtRest: number | null
}

export interface SettingsView extends Settings {
  /** Counts the saves since the app started. A draft says which one it was made from. */
  revision: number
  /** Which search services have a key saved. */
  searchKeys: Record<SearchProvider, boolean>
  /** Whether a token for MinerU's layout analysis is saved. */
  mineruKey: boolean
  /** Whether a key for the reader's own MinerU service is saved. Such a service often needs none. */
  mineruLocalKey: boolean
  /** Which accounts with speech services have a key saved, by their ids. */
  speechKeys: Record<string, boolean>
  defaults: { systemPrompt: string; pagePrompt: string; translationPrompt: string; lessonPrompt: string; mineruUrl: string; mineruHome: string; model: string; effort: Effort }
}

/** `key`: a string sets it, `null` removes it, leaving it out keeps the stored one. */
export interface ProfileDraft extends Omit<ApiProfile, 'hasKey' | 'account'> {
  key?: string | null
}

export interface SettingsDraft extends Omit<Settings, 'profiles'> {
  profiles: ProfileDraft[]
  /** Search service keys, like a profile's `key`: a string sets it, `null` removes it, leaving it out keeps it. */
  searchKeys?: Partial<Record<SearchProvider, string | null>>
  /** The token for MinerU's layout analysis, like the other keys: a string sets it, `null` removes it, leaving it out keeps it. */
  mineruKey?: string | null
  /** The key of the reader's own MinerU service, in the same way. */
  mineruLocalKey?: string | null
  /** The keys of the speech services, in the same way. */
  speechKeys?: Record<string, string | null | undefined>
  /**
   * The `revision` of the settings this draft was edited from. When the settings were saved from another
   * window since, the draft is refused instead of undoing that save. Left out: saved whatever happened.
   */
  revision?: number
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

/** How far a layout analysis is. `parsing` says how many pages are done, once the service tells. */
export type LayoutProgress = { stage: 'starting' | 'uploading' | 'waiting' | 'downloading' } | { stage: 'parsing'; done: number; total: number }

/** The translation of the PDF, as the interface shows it. */
export interface TranslationState {
  /** Where the text sits, page by page, read from the analysis kept next to the PDF. Null: there is none yet. */
  layout: import('./layout').PageLayout[] | null
  /** By page number: the translation of each block by its id. A page that is not in it was not translated. */
  pages: Record<number, Record<string, string>>
}

export interface ModelInfo {
  id: string
  name: string
}

export interface TutorApi {
  pickPdf(): Promise<string | null>
  /** A PDF path passed on the command line (e.g. "Open with"), if any. */
  /**
   * Gives this window's profile a model when none was chosen: the first one its endpoint lists. Answers with
   * the settings as they are afterwards.
   */
  chooseModel(): Promise<ApiResult<SettingsView>>
  /** Opens another window. Each window shows its own PDF; settings, keys and usage are shared. */
  newWindow(): Promise<void>
  /** The translation of the PDF in this window, as far as there is one. */
  translation(): Promise<ApiResult<TranslationState>>
  /**
   * Has MinerU's service analyse the PDF in this window, which uploads it there, and takes the layout it
   * answers with. Progress comes through `onLayoutProgress`.
   */
  analyseLayout(args: { numPages: number }): Promise<ApiResult<TranslationState>>
  /** Calls a running analysis off. */
  cancelLayout(): Promise<void>
  onLayoutProgress(listener: (progress: LayoutProgress) => void): () => void
  /** How things stand with the MinerU in a folder on this computer. Empty: MinerU's usual folder. */
  localMinerU(home: string): Promise<LocalMinerUState>
  /** Starts installing MinerU into the folder; how it goes comes through `onLocalMinerU`. */
  installLocalMinerU(home: string): Promise<LocalMinerUState>
  cancelLocalMinerUInstall(): Promise<void>
  /** Told whenever an installation has moved on: ask `localMinerU` again. */
  onLocalMinerU(listener: () => void): () => void
  /** Translates one page, given as an image, and answers with the translation of its blocks. */
  translatePage(args: { page: number; imageBase64: string }): Promise<ApiResult<Record<string, string>>>
  /** Brings this window to the front. */
  showWindow(): Promise<void>
  /** The PDF this window was opened for, if any. Answered once. */
  initialPdf(): Promise<string | null>
  openDocument(pdfPath: string): Promise<ApiResult<OpenResult>>
  /** Moves the existing context file aside and starts a fresh one. */
  resetDocument(): Promise<ApiResult<DocState>>
  /** Begins a set of vectors for this document with the embedding model chosen in the settings; the sets there are stay. */
  renewVectors(): Promise<ApiResult<DocState>>
  /** The reader's no to a set of the embedding model chosen in the settings: the document goes on with the set it has, and is not asked again. */
  keepVectors(): Promise<ApiResult<DocState>>
  /** The sets of vectors the document in this window has, and whether an embedding model is chosen to begin another with. */
  vectorSets(): Promise<ApiResult<VectorSets>>
  /** Deletes one set of vectors from the document in this window. Answers with the sets that are left. */
  removeVectors(key: string): Promise<ApiResult<VectorSets>>
  /** Converts a context file of an earlier format to the one this app writes. The file as it was is kept beside it. */
  convertDocument(): Promise<ApiResult<DocState>>
  generatePage(args: { page: number; total: number; imageBase64: string }): Promise<ApiResult<PageView>>
  /** How far the segment being written has got. */
  segmentState(): Promise<SegmentState>
  /**
   * How many tokens the next question on a page would send, as the API of the profile in use counts them. Null
   * where that is not to be had: the API cannot be asked, the PDF is not cut into segments, or the request failed.
   */
  rewriteTokens(page: number): Promise<number | null>
  /**
   * Has every explained page summarised that lacks its summary: called after each page, while what was sent
   * for it is still in the cache, and when the reader asks for it. Otherwise that is done when the next page is
   * asked for. There is one such run at a time: a call while one is under way waits for that one and answers
   * as it does.
   */
  summarizePages(): Promise<ApiResult<true>>
  /** Each of these returns the page's question thread as it is afterwards. */
  ask(args: { page: number; questions: Question[] }): Promise<ApiResult<QaView[]>>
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
  /**
   * Leaves a page out of generation, or takes that back. Only for pages generation has not come past: after
   * that a page is explained by asking for it. Resolves with all the pages left out.
   */
  skipPage(args: { page: number; skip: boolean; total: number }): Promise<ApiResult<number[]>>
  /** Removes the explanation of a page, or of it and all after it (`following`), with the questions asked there. */
  removeExplanation(args: { page: number; following: boolean }): Promise<ApiResult<DocState>>
  /** Deletes one version of an answer that has several, and what was asked after it. */
  deleteAnswer(args: { page: number; messageId: string }): Promise<ApiResult<QaView[]>>
  /** Shows the previous (-1) or next (+1) version of a regenerated answer or an edited question. */
  switchVersion(args: { page: number; messageId: string; direction: -1 | 1 }): Promise<ApiResult<QaView[]>>
  copyText(text: string): Promise<void>
  getSettings(): Promise<SettingsView>
  /** A saved key, for the reader to look at in the settings. Null: none is saved. */
  revealKey(of: { profile: string } | { search: SearchProvider } | { service: 'mineru' | 'mineru-local' } | { speech: string }): Promise<string | null>
  saveSettings(draft: SettingsDraft): Promise<ApiResult<SettingsView>>
  /**
   * Signs a profile in to ChatGPT: the browser opens, and this resolves with the account once the reader has
   * signed in there and agreed, or with what went wrong. One sign-in is under way at a time. The profile need
   * not be saved yet, or saved as one that is signed in to: the sign-in then holds from the next save of the
   * settings, and is ended if they are left without one (`chatgptDiscardSignIns`).
   */
  chatgptSignIn(profileId: string): Promise<ApiResult<{ account: string }>>
  /** Gives up the sign-in that is under way. */
  chatgptCancelSignIn(): Promise<void>
  /** Signs a profile out: its tokens are ended at OpenAI and removed here. */
  chatgptSignOut(profileId: string): Promise<ApiResult<true>>
  /** Ends the sign-ins that wait for the settings to be saved: the settings page was left, or loaded anew. */
  chatgptDiscardSignIns(): Promise<void>
  /** Asks the profile's endpoint which models it offers. `embedding`: those that turn text into vectors, where the API can tell. */
  listModels(profileId: string, kind?: 'text' | 'embedding'): Promise<ApiResult<ModelInfo[]>>
  /** Makes a profile the active one and sets the model it uses. */
  selectModel(args: { profileId: string; model: string; effort?: Effort; effortEnabled?: boolean }): Promise<ApiResult<SettingsView>>
  /** Token usage recorded on this computer, summed per day and model. */
  getUsage(): Promise<UsageDay[]>
  /** Deletes the recorded usage of one model, or of all models when `model` is null. Returns what is left. */
  resetUsage(model: string | null): Promise<UsageDay[]>
  /** Stops the answer being written. The question and what was written of the answer stay in the thread. */
  stopAnswer(): Promise<void>
  /** The spoken lessons given on the PDF in this window, the latest first. */
  lessons(): Promise<import('./lesson').LessonInfo[]>
  /** What was said in a lesson and heard, in order. */
  lessonEntries(id: string): Promise<ApiResult<import('./lesson').LessonEntry[]>>
  /** Begins a lesson with the reader on `page`, or takes one up again (`resume`). What it says comes through `onLesson`. */
  lessonBegin(args: { page: number; total: number; resume?: string; silent?: boolean }): Promise<ApiResult<{ id: string; entries: import('./lesson').LessonEntry[] }>>
  /** Leaves the lesson. Resolves once it is put away; `onLesson` tells of the lessons there are then. */
  lessonEnd(): Promise<void>
  /** Has a lesson that was taken up go on, with this page open. It waits until then, or until something is said. */
  lessonGo(page: number): Promise<void>
  /** Tells how far the reading has come. */
  lessonProgress(report: import('./lesson').LessonProgress): Promise<void>
  /** Says something to the teacher in writing. `points`: where the reader pointed or drew shortly before, in order. */
  lessonSay(args: { text: string; page: number; points?: Array<import('./lesson').TimedPoint['mark']>; images?: ImageAttachment[] }): Promise<ApiResult<void>>
  /** Whether the lesson is only shown, not read out: no sentence is sent to be spoken while it is. */
  lessonSilent(silent: boolean): Promise<void>
  /** More of the sound of what the reader is saying: one channel, 16-bit samples at 16 kHz. */
  lessonHear(sound: Uint8Array): Promise<void>
  /**
   * The reader has stopped speaking: where they pointed meanwhile, and how long they spoke. Null: it was no
   * speech after all. Answers with what was understood, which is empty when nothing was.
   */
  lessonHeard(args: { page: number; duration: number; points: import('./lesson').TimedPoint[] } | null): Promise<ApiResult<string>>
  lessonDelete(id: string): Promise<import('./lesson').LessonInfo[]>
  onLesson(listener: (event: import('./lesson').LessonEvent) => void): () => void
  /**
   * Registers where questions come from that were written while an answer is being worked on. Asked each time
   * the model has used its tools, before the request that goes on with it: what is handed over goes along,
   * each question as a message of its own.
   */
  onTakeWaiting(take: (page: number) => Question[]): () => void
  /**
   * Saves the notes from the editor. `base` is the text the editor started from; when the model changed the
   * file in the meantime the two are combined if possible. Resolves with what is now on disk, and `kept: false`
   * when the editor's text could not be combined and was not saved.
   */
  saveNotes(args: { text: string; base: string }): Promise<ApiResult<{ text: string; kept: boolean }>>
  /**
   * Registers how the reader is asked about a change the model wants to make to the notes, while it answers a
   * question of `page`. Nothing is written unless this resolves with true. Stopping the answer counts as a no.
   */
  onApproveNotes(ask: (page: number, change: NotesChange) => Promise<boolean>): () => void
  /** Called when the model changed the notes. */
  onNotesChanged(listener: (text: string) => void): () => void
  /** After a `stale-thinking` refusal: records that the refused part of the conversation goes on without that thinking. */
  dropStaleThinking(): Promise<ApiResult<true>>
  /** Registers how a page is drawn when the model asks to look at one. Resolves with JPEG base64, or null. */
  onRenderPage(render: (page: number) => Promise<string | null>): () => void
  /** Called when the settings were changed from another window. */
  onSettingsChanged(listener: (view: SettingsView) => void): () => void
  /** Told whenever what there is to say of this window's document's vectors may have changed. */
  onVectorNotices(listener: (notices: VectorNotices) => void): () => void
  /** Told whenever a page of this window's document gained its summary, and when writing summaries begins and ends. */
  onSummaries(listener: (state: SummaryState) => void): () => void
  onStream(listener: (event: StreamEvent) => void): () => void
}
