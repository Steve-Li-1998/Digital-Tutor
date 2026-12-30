import type Anthropic from '@anthropic-ai/sdk'
import type { ApiType, CacheSettings, Delta, Effort, ModelInfo, ReplyUsage, StoreLine } from '../shared/types'
import { countReply, makeClient, streamReply, toRequest, type ToolDefinition } from './claude'
import OpenAI from 'openai'
import { countResponse, makeChatGpt, makeOpenAI, planModels, streamChat, streamResponse } from './openai'
import { planProblem } from './chatgpt'
import { signsIn, wireOf } from '../shared/types'
import { t } from './i18n'
import type { GoogleGenAI } from '@google/genai'
import { countInteraction, embedTexts, listModels, makeGemini, streamInteraction } from './gemini'
import { Unsendable, readReply, type Call } from './replies'

/** One request for a reply to the conversation in `chain`. */
export interface SendArgs {
  model: string
  /** Null: send no effort and let the model use its default. */
  effort: Effort | null
  cache: CacheSettings
  chain: StoreLine[]
  /** Not stored with the conversation: every request offers the tools as the app has them now. */
  tools: ToolDefinition[]
  /** The API's own web tools to offer, where this API has them. They run on the provider's side. */
  native: NativeWeb
  /** Anthropic only: ask the API to leave out thinking that no longer matches its conversation. */
  dropStaleThinking: boolean
  /**
   * What the request goes on from: the same for every request that begins as the ones before it did, which is
   * a segment's. A ChatGPT plan keeps its cache by it; the other APIs find theirs by what a request holds.
   * Left out: the request stands alone.
   */
  session?: string
  /**
   * The line after which the requests to come differ from this one, where that is not its end: what is asked
   * for a page's summary is in no request after it. Anthropic keeps its cache up to a mark and has to be told;
   * the other APIs find by themselves how far a request is the same as one before.
   */
  cacheEnd?: string
  signal: AbortSignal
  onDelta: (delta: Delta) => void
}

/** A request as it would be sent, to be asked the size of: nothing comes back of it but a number. */
export type CountArgs = Omit<SendArgs, 'onDelta'>

export interface NativeWeb {
  search: boolean
  fetch: boolean
}

/** Whether an API has a search of its own that any of its models can be given. Chat Completions does not. */
export const hasNativeSearch = (api: ApiType): boolean => api !== 'openai-chat-completions'

/** Whether an API has its own tool that reads a web page. With OpenAI and Gemini, opening pages is part of the search. */
export const hasNativeFetch = (api: ApiType): boolean => api === 'anthropic-messages'

/** The most times the API's own search or reader may run within one reply. */
const NATIVE_MAX_USES = 5

/**
 * Anthropic's own web tools, in the versions every model takes. The page reader is kept from returning
 * more of a long page than the app's own reader would.
 */
function anthropicWebTools(native: NativeWeb): unknown[] {
  return [
    ...(native.search ? [{ type: 'web_search_20250305', name: 'web_search', max_uses: NATIVE_MAX_USES }] : []),
    ...(native.fetch ? [{ type: 'web_fetch_20250910', name: 'web_fetch', max_uses: NATIVE_MAX_USES, max_content_tokens: 20000 }] : []),
  ]
}

/** A reply as it came back, and what the session needs to know of it. */
export interface Turn {
  /** The API's own message, stored as it is. */
  raw: unknown
  /** The tools to answer before the model goes on. Empty: the reply is finished. */
  calls: Call[]
  /** The API broke off a turn of its own tools: the reply is stored and the request repeated, which resumes it. */
  paused: boolean
  refused: boolean
  usage?: ReplyUsage
}

/** One API a profile can speak. The session only ever talks to this. */
export interface Backend {
  api: ApiType
  send(args: SendArgs): Promise<Turn>
  /** The models the endpoint lists. `embedding`: those that turn text into vectors, where the API can tell them apart. */
  models(kind?: 'text' | 'embedding'): Promise<ModelInfo[]>
  /** Turns texts into vectors with an embedding model, one for each, in their order. Left out: the API has no such models. */
  embed?(model: string, texts: string[], signal: AbortSignal): Promise<number[][]>
  /**
   * How many tokens a request would send, as the API itself counts them, without the request being made. Null
   * whenever that comes to nothing: the endpoint does not know the question, or could not be reached. Left out:
   * the API has no such question, or the profile gives no address to ask it at.
   */
  count?(args: CountArgs): Promise<number | null>
}

/** How long an API is waited on to say how many tokens a request holds. */
const COUNT_TIMEOUT_MS = 20_000

/**
 * Asks for a count and answers null where none is to be had. A model whose endpoint does not know the
 * question (many that speak an API lack it) is not asked again for as long as the backend lives.
 */
function counter(ask: (args: CountArgs) => Promise<number | undefined>): (args: CountArgs) => Promise<number | null> {
  const without = new Set<string>()
  return async (args) => {
    if (without.has(args.model)) return null
    try {
      const tokens = await ask({ ...args, signal: AbortSignal.any([args.signal, AbortSignal.timeout(COUNT_TIMEOUT_MS)]) })
      return typeof tokens === 'number' && tokens > 0 ? Math.round(tokens) : null
    } catch (error) {
      const status = (error as { status?: unknown } | null)?.status
      if (status === 404 || status === 405 || status === 501) without.add(args.model)
      return null
    }
  }
}

const turn = (api: ApiType, raw: unknown): Turn => {
  const reply = readReply(api, raw)
  return { raw, calls: reply.wantsTools ? reply.calls : [], paused: reply.paused, refused: reply.refused, usage: reply.usage }
}

/** Which message a line became: every line but the system prompt is one. */
function messageOf(chain: StoreLine[], id: string | undefined): number | null {
  if (!id) return null
  const at = chain.filter((line) => (line.raw as { role?: string }).role !== 'system').findIndex((line) => line.id === id)
  return at < 0 ? null : at
}

export function anthropicBackend(client: Anthropic): Backend {
  return {
    api: 'anthropic-messages',
    async send(args) {
      const message = await streamReply(client, args.model, args.effort, args.cache, messageOf(args.chain, args.cacheEnd), toRequest(args.chain, args.native), [...args.tools, ...anthropicWebTools(args.native)], args.dropStaleThinking, args.signal, args.onDelta)
      return turn('anthropic-messages', message)
    },
    async models() {
      const models: ModelInfo[] = []
      for await (const model of client.models.list()) models.push({ id: model.id, name: model.display_name || model.id })
      return models
    },
    count: counter((args) => countReply(client, args.model, args.effort, args.cache, messageOf(args.chain, args.cacheEnd), toRequest(args.chain, args.native), [...args.tools, ...anthropicWebTools(args.native)], args.dropStaleThinking, args.signal)),
  }
}

export function openAiBackend(client: OpenAI, api: 'openai-chat-completions' | 'openai-responses'): Backend {
  return {
    api,
    async send(args) {
      const { raw } = await (api === 'openai-chat-completions' ? streamChat : streamResponse)(client, args)
      return turn(api, raw)
    },
    async models() {
      const models: ModelInfo[] = []
      for await (const model of client.models.list()) {
        // The API has no name for a model beside its id. Some gateways that speak it add one (OpenRouter does).
        const name = (model as { name?: unknown }).name
        models.push({ id: model.id, name: typeof name === 'string' && name.trim() ? name.trim() : model.id })
      }
      return models.sort((a, b) => a.id.localeCompare(b.id))
    },
    async embed(model, texts, signal) {
      // Asked for as plain numbers: not every server that speaks this API knows the packed form the SDK asks for by itself.
      const response = await client.embeddings.create({ model, input: texts, encoding_format: 'float' }, { signal })
      return [...response.data].sort((a, b) => a.index - b.index).map((item) => item.embedding)
    },
    // Chat Completions has no way to ask.
    ...(api === 'openai-responses' ? { count: counter((args) => countResponse(client, args)) } : {}),
  }
}

/**
 * A ChatGPT plan, reached with the token of a sign-in. It is the Responses API, and its replies are stored as
 * that. It has no embedding models, and will not say how many tokens a request holds.
 */
export function chatGptBackend(client: OpenAI): Backend {
  return {
    api: 'openai-responses',
    async send(args) {
      try {
        const { raw } = await streamResponse(client, args)
        return turn('openai-responses', raw)
      } catch (error) {
        if (!(error instanceof OpenAI.APIError)) throw error
        const told = planProblem((error.error as { code?: unknown } | undefined)?.code ?? error.code)
        if (told) throw new Unsendable('error', told)
        // The token was renewed in time and is refused all the same: the sign-in itself is over.
        if (error instanceof OpenAI.AuthenticationError) throw new Unsendable('auth', t('ChatGPT 的登录已失效，请在设置里重新登录。'))
        throw error
      }
    },
    models: () => planModels(client),
  }
}

export function geminiBackend(client: GoogleGenAI): Backend {
  return {
    api: 'gemini-interactions',
    async send(args) {
      const { raw } = await streamInteraction(client, args)
      return turn('gemini-interactions', raw)
    },
    models: (kind) => listModels(client, kind),
    embed: (model, texts, signal) => embedTexts(client, model, texts, signal),
    count: counter((args) => countInteraction(client, args)),
  }
}

/**
 * The backend for one API profile. `token`: for a profile that is signed in to, what gives the token of its
 * sign-in; left out, it is not signed in.
 */
export function makeBackend(profile: { apiType: ApiType; urlMode: 'base' | 'full'; url: string }, apiKey: string | null, token?: () => Promise<string>): Backend {
  if (signsIn(profile.apiType)) {
    return token ? chatGptBackend(makeChatGpt(token)) : unusable(profile.apiType, { code: 'auth', message: t('这组配置还没有登录 ChatGPT。请在设置里登录。') })
  }
  const backend =
    profile.apiType === 'gemini-interactions' ? geminiBackend(makeGemini(profile, apiKey))
    : profile.apiType === 'openai-chat-completions' || profile.apiType === 'openai-responses' ? openAiBackend(makeOpenAI(profile, apiKey), profile.apiType)
    : anthropicBackend(makeClient(profile, apiKey))
  // With a full address every request goes to that one place, which is where replies are asked for: a count
  // sent there would be read as a request for a reply, and there is no telling where else to ask.
  if (!profile.url.trim() || profile.urlMode !== 'full') return backend
  const { count: _count, ...rest } = backend
  return rest
}

/** Stands in for a backend that cannot be used. Every request fails with `problem`, so a question is kept like any other that failed. */
export function unusable(api: ApiType, problem: { code: 'auth' | 'error'; message: string }): Backend {
  const refuse = (): Promise<never> => Promise.reject(new Unsendable(problem.code, problem.message))
  return { api: wireOf(api), send: refuse, models: refuse }
}

