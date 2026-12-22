import type Anthropic from '@anthropic-ai/sdk'
import type OpenAI from 'openai'
import type { ApiType, CacheSettings, Delta, Effort, ModelInfo, ReplyUsage, StoreLine } from '../shared/types'
import { makeClient, streamReply, toRequest, type ToolDefinition } from './claude'
import { makeOpenAI, streamChat, streamResponse } from './openai'
import type { GoogleGenAI } from '@google/genai'
import { embedTexts, listModels, makeGemini, streamInteraction } from './gemini'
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
  signal: AbortSignal
  onDelta: (delta: Delta) => void
}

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
}

const turn = (api: ApiType, raw: unknown): Turn => {
  const reply = readReply(api, raw)
  return { raw, calls: reply.wantsTools ? reply.calls : [], paused: reply.paused, refused: reply.refused, usage: reply.usage }
}

export function anthropicBackend(client: Anthropic): Backend {
  return {
    api: 'anthropic-messages',
    async send(args) {
      const message = await streamReply(client, args.model, args.effort, args.cache, toRequest(args.chain, args.native), [...args.tools, ...anthropicWebTools(args.native)], args.dropStaleThinking, args.signal, args.onDelta)
      return turn('anthropic-messages', message)
    },
    async models() {
      const models: ModelInfo[] = []
      for await (const model of client.models.list()) models.push({ id: model.id, name: model.display_name || model.id })
      return models
    },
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
  }
}

/** The backend for one API profile. */
export function makeBackend(profile: { apiType: ApiType; urlMode: 'base' | 'full'; url: string }, apiKey: string | null): Backend {
  if (profile.apiType === 'gemini-interactions') return geminiBackend(makeGemini(profile, apiKey))
  if (profile.apiType === 'openai-chat-completions' || profile.apiType === 'openai-responses') return openAiBackend(makeOpenAI(profile, apiKey), profile.apiType)
  return anthropicBackend(makeClient(profile, apiKey))
}

/** Stands in for a backend that cannot be used. Every request fails with `problem`, so a question is kept like any other that failed. */
export function unusable(api: ApiType, problem: { code: 'auth' | 'error'; message: string }): Backend {
  const refuse = (): Promise<never> => Promise.reject(new Unsendable(problem.code, problem.message))
  return { api, send: refuse, models: refuse }
}

