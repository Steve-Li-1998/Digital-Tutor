import type Anthropic from '@anthropic-ai/sdk'
import type OpenAI from 'openai'
import type { ApiType, CacheSettings, Delta, Effort, ModelInfo, ReplyUsage, StoreLine } from '../shared/types'
import { makeClient, streamReply, toRequest, type ToolDefinition } from './claude'
import { makeOpenAI, streamChat, streamResponse } from './openai'
import type { GoogleGenAI } from '@google/genai'
import { listModels, makeGemini, streamInteraction } from './gemini'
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
  models(): Promise<ModelInfo[]>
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
      for await (const model of client.models.list()) models.push({ id: model.id, name: model.id })
      return models.sort((a, b) => a.id.localeCompare(b.id))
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
    models: () => listModels(client),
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

/** The environment variables a profile's key can come from when none is saved. */
export function envKey(apiType: ApiType): string | undefined {
  if (apiType === 'openai-chat-completions' || apiType === 'openai-responses') return process.env['OPENAI_API_KEY']
  if (apiType === 'gemini-interactions') return process.env['GEMINI_API_KEY'] || process.env['GOOGLE_API_KEY']
  return process.env['ANTHROPIC_API_KEY'] || process.env['ANTHROPIC_AUTH_TOKEN']
}
