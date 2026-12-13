import type Anthropic from '@anthropic-ai/sdk'
import type OpenAI from 'openai'
import type { ApiType, CacheSettings, Effort, ModelInfo, ReplyUsage, StoreLine } from '../shared/types'
import { makeClient, streamReply, toRequest, type Delta, type ToolDefinition } from './claude'
import { makeOpenAI, streamChat, streamResponse } from './openai'
import { readReply, type Call } from './replies'

/** One request for a reply to the conversation in `chain`. */
export interface SendArgs {
  model: string
  /** Null: send no effort and let the model use its default. */
  effort: Effort | null
  cache: CacheSettings
  chain: StoreLine[]
  /** Not stored with the conversation: every request offers the tools as the app has them now. */
  tools: ToolDefinition[]
  /** Anthropic only: ask the API to leave out thinking that no longer matches its conversation. */
  dropStaleThinking: boolean
  signal: AbortSignal
  onDelta: (delta: Delta) => void
}

/** A reply as it came back, and what the session needs to know of it. */
export interface Turn {
  /** The API's own message, stored as it is. */
  raw: unknown
  /** The tools to answer before the model goes on. Empty: the reply is finished. */
  calls: Call[]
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
  return { raw, calls: reply.wantsTools ? reply.calls : [], refused: reply.refused, usage: reply.usage }
}

export function anthropicBackend(client: Anthropic): Backend {
  return {
    api: 'anthropic',
    async send(args) {
      const message = await streamReply(client, args.model, args.effort, args.cache, toRequest(args.chain), args.tools, args.dropStaleThinking, args.signal, args.onDelta)
      return turn('anthropic', message)
    },
    async models() {
      const models: ModelInfo[] = []
      for await (const model of client.models.list()) models.push({ id: model.id, name: model.display_name || model.id })
      return models
    },
  }
}

export function openAiBackend(client: OpenAI, api: 'openai' | 'openai-responses'): Backend {
  return {
    api,
    async send(args) {
      const { raw } = await (api === 'openai' ? streamChat : streamResponse)(client, args)
      return turn(api, raw)
    },
    async models() {
      const models: ModelInfo[] = []
      for await (const model of client.models.list()) models.push({ id: model.id, name: model.id })
      return models.sort((a, b) => a.id.localeCompare(b.id))
    },
  }
}

/** The backend for one API profile. */
export function makeBackend(profile: { apiType: ApiType; urlMode: 'base' | 'full'; url: string }, apiKey: string | null): Backend {
  if (profile.apiType === 'openai' || profile.apiType === 'openai-responses') return openAiBackend(makeOpenAI(profile, apiKey), profile.apiType)
  return anthropicBackend(makeClient(profile, apiKey))
}

/** The environment variables a profile's key can come from when none is saved. */
export function envKey(apiType: ApiType): string | undefined {
  if (apiType === 'openai' || apiType === 'openai-responses') return process.env['OPENAI_API_KEY']
  return process.env['ANTHROPIC_API_KEY'] || process.env['ANTHROPIC_AUTH_TOKEN']
}
