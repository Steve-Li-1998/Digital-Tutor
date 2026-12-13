import type { ApiType, ReplyUsage, StoreLine } from '../shared/types'

// A reply is stored as the API that wrote it returned it, and the three APIs return different shapes.
// This module is the one place that knows those shapes: it reads the same few things out of each.

/** A tool the model asked for. */
export interface Call {
  id: string
  name: string
  input: unknown
}

/** What a stored reply holds, whichever API wrote it. */
export interface Reply {
  /** The thinking the API gave back in readable form: a summary, or nothing. */
  thinking: string
  text: string
  calls: Call[]
  usage?: ReplyUsage
  /** The model as the API named it. */
  model?: string
  /** The model declined to answer. */
  refused: boolean
  /** The model stopped in order to have its tool calls answered. */
  wantsTools: boolean
}

/** The API a stored line was written by. Lines from before other APIs existed say nothing: Anthropic. */
export function apiOf(line: StoreLine): ApiType {
  return line.meta.api_type ?? 'anthropic'
}

export function replyOf(line: StoreLine): Reply {
  return readReply(apiOf(line), line.raw)
}

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

/** A cost some gateways add to the usage they report. Not part of any of the APIs. */
const reported = (usage: { cost?: unknown } | null | undefined): { reportedCost?: number } =>
  typeof usage?.cost === 'number' && Number.isFinite(usage.cost) && usage.cost >= 0 ? { reportedCost: usage.cost } : {}

/** Tool arguments arrive as JSON text from the OpenAI APIs. Text that does not parse counts as no arguments. */
function parseArguments(text: unknown): unknown {
  if (typeof text !== 'string' || !text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

export function readReply(api: ApiType, raw: unknown): Reply {
  if (api === 'openai') return readChat(raw)
  if (api === 'openai-responses') return readResponse(raw)
  return readMessage(raw)
}

/** An Anthropic message. */
function readMessage(raw: unknown): Reply {
  const message = raw as {
    content?: unknown
    model?: unknown
    stop_reason?: unknown
    usage?: {
      input_tokens?: number | null
      output_tokens?: number | null
      cache_read_input_tokens?: number | null
      cache_creation_input_tokens?: number | null
      cost?: unknown
      cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null
    } | null
  }
  const reply: Reply = { thinking: '', text: '', calls: [], refused: message.stop_reason === 'refusal', wantsTools: false }
  if (typeof message.model === 'string') reply.model = message.model
  if (typeof message.content === 'string') reply.text = message.content
  else if (Array.isArray(message.content)) {
    type Block = { type?: string; thinking?: string; text?: string; id?: string; name?: string; input?: unknown }
    for (const block of message.content as Block[]) {
      if (block.type === 'thinking') reply.thinking += block.thinking ?? ''
      else if (block.type === 'text') reply.text += block.text ?? ''
      else if (block.type === 'tool_use' && block.id && block.name) reply.calls.push({ id: block.id, name: block.name, input: block.input })
    }
  }
  reply.wantsTools = message.stop_reason === 'tool_use' && reply.calls.length > 0
  if (message.usage) {
    const write = count(message.usage.cache_creation_input_tokens)
    const hour = count(message.usage.cache_creation?.ephemeral_1h_input_tokens)
    reply.usage = {
      requests: 1,
      input: count(message.usage.input_tokens),
      output: count(message.usage.output_tokens),
      cacheRead: count(message.usage.cache_read_input_tokens),
      cacheWrite1h: hour,
      // Whatever was written and not said to be for an hour.
      cacheWrite5m: Math.max(0, write - hour),
      ...reported(message.usage),
    }
  }
  return reply
}

/**
 * What the OpenAI APIs count as input includes what was read from and written to the cache. Here the three
 * are kept apart, as Anthropic reports them. A cache write is filed as the short-lived kind.
 */
function openAiUsage(input: unknown, output: unknown, details: { cached_tokens?: unknown; cache_write_tokens?: unknown } | null | undefined, usage: { cost?: unknown }): ReplyUsage {
  const read = count(details?.cached_tokens)
  const write = count(details?.cache_write_tokens)
  return {
    requests: 1,
    input: Math.max(0, count(input) - read - write),
    output: count(output),
    cacheRead: read,
    cacheWrite5m: write,
    cacheWrite1h: 0,
    ...reported(usage),
  }
}

/** A chat completion, put together from its stream. Gateways add the model's reasoning under one of two names. */
function readChat(raw: unknown): Reply {
  const completion = raw as {
    model?: unknown
    choices?: Array<{
      finish_reason?: unknown
      message?: {
        content?: unknown
        refusal?: unknown
        reasoning_content?: unknown
        reasoning?: unknown
        tool_calls?: Array<{ id?: unknown; function?: { name?: unknown; arguments?: unknown } }>
      }
    }>
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; cost?: unknown; prompt_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown } | null } | null
  }
  const choice = completion.choices?.[0]
  const message = choice?.message
  const text = (value: unknown): string => (typeof value === 'string' ? value : '')
  const calls: Call[] = []
  for (const call of Array.isArray(message?.tool_calls) ? message.tool_calls : []) {
    const name = text(call.function?.name)
    if (typeof call.id === 'string' && call.id && name) calls.push({ id: call.id, name, input: parseArguments(call.function?.arguments) })
  }
  const reply: Reply = {
    thinking: text(message?.reasoning_content) || text(message?.reasoning),
    text: text(message?.content),
    calls,
    refused: Boolean(text(message?.refusal)) || choice?.finish_reason === 'content_filter',
    wantsTools: calls.length > 0,
  }
  if (typeof completion.model === 'string') reply.model = completion.model
  if (completion.usage) {
    reply.usage = openAiUsage(completion.usage.prompt_tokens, completion.usage.completion_tokens, completion.usage.prompt_tokens_details, completion.usage)
  }
  return reply
}

/** A response of the Responses API: a list of items, some of them reasoning, text or tool calls. */
function readResponse(raw: unknown): Reply {
  const response = raw as {
    model?: unknown
    output?: Array<{
      type?: unknown
      summary?: Array<{ text?: unknown }>
      content?: Array<{ type?: unknown; text?: unknown; refusal?: unknown }>
      call_id?: unknown
      name?: unknown
      arguments?: unknown
    }>
    usage?: { input_tokens?: unknown; output_tokens?: unknown; cost?: unknown; input_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown } | null } | null
  }
  const reply: Reply = { thinking: '', text: '', calls: [], refused: false, wantsTools: false }
  if (typeof response.model === 'string') reply.model = response.model
  const summaries: string[] = []
  for (const item of Array.isArray(response.output) ? response.output : []) {
    if (item.type === 'reasoning') {
      // OpenAI gives a summary of the reasoning. Others (DeepSeek) give the reasoning itself, as the item's content.
      const summary = (item.summary ?? []).flatMap((part) => (typeof part.text === 'string' && part.text ? [part.text] : []))
      const own = (item.content ?? []).flatMap((part) => (part.type === 'reasoning_text' && typeof part.text === 'string' && part.text ? [part.text] : []))
      summaries.push(...(summary.length ? summary : own))
    } else if (item.type === 'message') {
      for (const part of item.content ?? []) {
        if (part.type === 'output_text' && typeof part.text === 'string') reply.text += part.text
        else if (part.type === 'refusal') reply.refused = true
      }
    } else if (item.type === 'function_call' && typeof item.call_id === 'string' && typeof item.name === 'string') {
      reply.calls.push({ id: item.call_id, name: item.name, input: parseArguments(item.arguments) })
    }
  }
  reply.thinking = summaries.join('\n\n')
  reply.wantsTools = reply.calls.length > 0
  if (response.usage) {
    reply.usage = openAiUsage(response.usage.input_tokens, response.usage.output_tokens, response.usage.input_tokens_details, response.usage)
  }
  return reply
}
