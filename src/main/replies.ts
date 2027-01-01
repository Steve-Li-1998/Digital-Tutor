import { urlKey } from '../shared/citations'
import { apiTypeOf, wireOf, type ApiType, type ReplyUsage, type Source, type StoreLine } from '../shared/types'

// A reply is stored as the API that wrote it returned it, and the four APIs return different shapes.
// This module is the one place that knows those shapes: it reads the same few things out of each.

/** A tool the model asked for. */
export interface Call {
  id: string
  name: string
  input: unknown
}

/**
 * Thrown when a request was stopped, or failed (`cause`) after part of the reply had come. `partial` is what had arrived of the reply, as the API's own message,
 * without the parts that cannot be sent back unfinished. Null: nothing that could be kept.
 */
export class Stopped extends Error {
  constructor(readonly partial: { role: string; content?: unknown } | null, readonly cause?: unknown) {
    super('stopped')
  }
}

/** A request that cannot even be sent, e.g. because there is no key: what the reader is told of it. */
export class Unsendable extends Error {
  constructor(readonly code: 'auth' | 'error', message: string) {
    super(message)
  }
}

/** An API answered a request with an error: the HTTP status, and what it said of it. For APIs spoken to without an SDK. */
export class ApiFailure extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

/** What to throw when a request ends early: an error before anything came of the reply stays what it was. */
export const broken = (signal: AbortSignal, partial: { role: string; content?: unknown } | null, error: unknown): unknown =>
  signal.aborted ? new Stopped(partial) : partial ? new Stopped(partial, error) : error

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
  /** What the API's own web tools did during the reply, in order. */
  web: WebAction[]
  /** What the API's own search found, as far as the API says: the pages cited, and those it came across. */
  sources: Source[]
  /** The thinking, the API's own web tools and the text in the order they came within the reply. */
  trail: Array<{ thinking: string } | WebAction | { text: string }>
  /** The reply ran into the limit on its length. A tool call it ended with is only half there, and not among `calls`. */
  cutOff: boolean
  /** The API stopped in the middle of a long turn of its own tools: sent back as it is, it goes on. */
  paused: boolean
}

export interface WebAction {
  kind: 'search' | 'fetch'
  detail: string
}

/** Adds thinking to a reply's trail: thinking that follows thinking is one stretch of it. */
function think(reply: Reply, thinking: string, between: string): void {
  if (!thinking) return
  const last = reply.trail.at(-1)
  if (last && 'thinking' in last) last.thinking += between + thinking
  else reply.trail.push({ thinking })
}

/** Adds text to a reply's trail: text that follows text continues it. */
function say(reply: Reply, text: string, between: string): void {
  if (!text) return
  const last = reply.trail.at(-1)
  if (last && 'text' in last) last.text += between + text
  else reply.trail.push({ text })
}

function did(reply: Reply, action: WebAction): void {
  reply.web.push(action)
  reply.trail.push(action)
}

/** Notes a page the API's own search found. One named again adds what was not known of it. */
function found(reply: Reply, url: unknown, title: unknown, quote?: unknown): void {
  if (typeof url !== 'string' || !/^https?:\/\//.test(url)) return
  const name = typeof title === 'string' ? title.trim() : ''
  let source = reply.sources.find((s) => urlKey(s.url) === urlKey(url))
  if (!source) reply.sources.push((source = { title: name || url, url }))
  else if (name && source.title === source.url) source.title = name
  if (typeof quote === 'string' && quote.trim() && !source.quotes?.includes(quote.trim())) (source.quotes ??= []).push(quote.trim())
}

/** A source as a link after the passage it backs, the way the OpenAI API writes its own. */
export const citation = (url: string): string => {
  let host = url
  try {
    host = new URL(url).hostname.replace(/^www\./, '')
  } catch {
    // Not an address: shown as it is.
  }
  return ` ([${host}](${url}))`
}

/**
 * The API a stored line was written by. Files of the formats 1 and 2 are read as they are: a reply there
 * may say nothing, which means Anthropic, or name its API as it was called then.
 */
export function apiOf(line: StoreLine): ApiType {
  return wireOf(apiTypeOf(line.meta.api_type) ?? 'anthropic-messages')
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
  if (api === 'openai-chat-completions') return readChat(raw)
  if (api === 'openai-responses') return readResponse(raw)
  if (api === 'gemini-interactions') return readInteraction(raw)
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
  const reply: Reply = { thinking: '', text: '', calls: [], refused: message.stop_reason === 'refusal', wantsTools: false, web: [], sources: [], trail: [], paused: message.stop_reason === 'pause_turn', cutOff: message.stop_reason === 'max_tokens' || message.stop_reason === 'model_context_window_exceeded' }
  if (typeof message.model === 'string') reply.model = message.model
  if (typeof message.content === 'string') reply.text = message.content
  else if (Array.isArray(message.content)) {
    type Block = { type?: string; thinking?: string; text?: string; id?: string; name?: string; input?: unknown; content?: unknown; citations?: Array<{ type?: string; url?: unknown; title?: unknown; cited_text?: unknown }> | null }
    // Set once something other than text came after text: what the model writes next is a new paragraph.
    let apart = false
    for (const block of message.content as Block[]) {
      if (block.type !== 'text' && reply.text) apart = true
      if (block.type === 'thinking') {
        reply.thinking += block.thinking ?? ''
        think(reply, block.thinking ?? '', '')
      } else if (block.type === 'text') {
        if (apart && block.text) reply.text += '\n\n'
        if (block.text) apart = false
        // What the API's own search found is named on the passage that uses it: each source once, as a link.
        for (const c of block.citations ?? []) if (c.type === 'web_search_result_location') found(reply, c.url, c.title, c.cited_text)
        const urls = (block.citations ?? []).flatMap((c) => (c.type === 'web_search_result_location' && typeof c.url === 'string' ? [c.url] : []))
        const piece = (block.text ?? '') + [...new Set(urls)].map(citation).join('')
        reply.text += piece
        say(reply, piece, '')
      } else if (block.type === 'server_tool_use') {
        const input = (block.input ?? {}) as { query?: unknown; url?: unknown }
        if (block.name === 'web_search' && typeof input.query === 'string') did(reply, { kind: 'search', detail: input.query })
        else if (block.name === 'web_fetch' && typeof input.url === 'string') did(reply, { kind: 'fetch', detail: input.url })
      } else if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) {
        for (const hit of block.content as Array<{ url?: unknown; title?: unknown }>) found(reply, hit.url, hit.title)
      } else if (block.type === 'tool_use' && block.id && block.name) reply.calls.push({ id: block.id, name: block.name, input: block.input })
    }
  }
  if (reply.cutOff) reply.calls = []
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

/** What OpenRouter's pieces of a model's reasoning say in words: the text of those that have one, else their summaries. */
export function detailsText(details: unknown): string {
  if (!Array.isArray(details)) return ''
  return (details as Array<Record<string, unknown> | null>)
    .map((piece) => (typeof piece?.['text'] === 'string' ? piece['text'] : typeof piece?.['summary'] === 'string' ? piece['summary'] : ''))
    .join('')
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
        reasoning_details?: unknown
        tool_calls?: Array<{ id?: unknown; function?: { name?: unknown; arguments?: unknown } }>
      }
    }>
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; cost?: unknown; prompt_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown } | null } | null
  }
  const choice = completion.choices?.[0]
  const message = choice?.message
  const text = (value: unknown): string => (typeof value === 'string' ? value : '')
  const cutOff = choice?.finish_reason === 'length'
  const calls: Call[] = []
  if (!cutOff) for (const call of Array.isArray(message?.tool_calls) ? message.tool_calls : []) {
    const name = text(call.function?.name)
    if (typeof call.id === 'string' && call.id && name) calls.push({ id: call.id, name, input: parseArguments(call.function?.arguments) })
  }
  const reply: Reply = {
    thinking: text(message?.reasoning_content) || text(message?.reasoning) || detailsText(message?.reasoning_details),
    text: text(message?.content),
    calls,
    refused: Boolean(text(message?.refusal)) || choice?.finish_reason === 'content_filter',
    wantsTools: calls.length > 0,
    web: [], sources: [],
    trail: [],
    paused: false,
    cutOff,
  }
  think(reply, reply.thinking, '')
  say(reply, reply.text, '')
  if (typeof completion.model === 'string') reply.model = completion.model
  if (completion.usage) {
    reply.usage = openAiUsage(completion.usage.prompt_tokens, completion.usage.completion_tokens, completion.usage.prompt_tokens_details, completion.usage)
  }
  return reply
}

/** A formula or a piece of code in a text: nothing may be written into it. `block` stands on lines of its own. */
const UNBROKEN = /(```[\s\S]*?(?:```|$)|\$\$[\s\S]*?(?:\$\$|$)|\\\[[\s\S]*?(?:\\\]|$))|`[^`\n]*`|\\\([\s\S]*?(?:\\\)|$)|\$(?!\s)[^$\n]*?[^\s$]\$/g

/**
 * Where a link may be written for a place in the text. A place inside a formula or a piece of code would
 * break it: within a line the link goes after it, and for one on lines of its own to the end of what is
 * written before it, where it reads better than in a paragraph of its own behind it.
 */
function linkPlace(text: string, at: number): { at: number; apart: boolean } {
  for (const found of text.matchAll(UNBROKEN)) {
    const from = found.index
    const to = from + found[0].length
    if (from >= at) break
    if (at >= to) continue
    if (found[1] === undefined) return { at: to, apart: false }
    const before = text.slice(0, from).trimEnd().length
    // Nothing before it: after it, in a paragraph of its own, since on its last line it would be a part of it.
    return before > 0 ? { at: before, apart: false } : { at: to, apart: true }
  }
  return { at, apart: false }
}

/**
 * The text of a reply with its sources as links. The API marks the passage a source backs, and usually has
 * already written the link there; where it has not, the link is put at the end of the passage. Sources that
 * come to stand at the same place are named once.
 */
function cited(text: string, annotations: Array<{ type?: unknown; url?: unknown; start_index?: unknown; end_index?: unknown }> | undefined): string {
  const marks = (annotations ?? [])
    .flatMap((a) => (a.type === 'url_citation' && typeof a.url === 'string' && typeof a.end_index === 'number' ? [{ url: a.url, start: typeof a.start_index === 'number' ? a.start_index : a.end_index, end: a.end_index }] : []))
    .filter((mark) => mark.end <= text.length && !text.slice(mark.start, mark.end).includes(mark.url))
    .map((mark) => ({ url: mark.url, ...linkPlace(text, mark.end) }))
    .filter((mark, index, all) => all.findIndex((other) => other.url === mark.url && other.at === mark.at) === index)
    .sort((a, b) => b.at - a.at)
  let out = text
  for (const mark of marks) {
    const after = out.slice(mark.at)
    const link = mark.apart ? '\n\n' + citation(mark.url).trimStart() + (after === '' || after.startsWith('\n\n') ? '' : '\n\n') : citation(mark.url)
    out = out.slice(0, mark.at) + link + (mark.apart ? after.replace(/^[ \t]*\n?(?!\n)/, '') : after)
  }
  return out
}

/** A response of the Responses API: a list of items, some of them reasoning, text or tool calls. */
function readResponse(raw: unknown): Reply {
  const response = raw as {
    model?: unknown
    status?: unknown
    incomplete_details?: { reason?: unknown } | null
    output?: Array<{
      type?: unknown
      id?: unknown
      summary?: Array<{ text?: unknown }>
      content?: Array<{ type?: unknown; text?: unknown; refusal?: unknown; annotations?: Array<{ type?: unknown; url?: unknown; title?: unknown; start_index?: unknown; end_index?: unknown }> }>
      action?: { type?: unknown; query?: unknown; queries?: unknown; url?: unknown; sources?: unknown } | null
      call_id?: unknown
      name?: unknown
      arguments?: unknown
    }>
    usage?: { input_tokens?: unknown; output_tokens?: unknown; cost?: unknown; input_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown } | null } | null
  }
  const reply: Reply = { thinking: '', text: '', calls: [], refused: false, wantsTools: false, web: [], sources: [], trail: [], paused: false, cutOff: response.status === 'incomplete' && response.incomplete_details?.reason === 'max_output_tokens' }
  if (typeof response.model === 'string') reply.model = response.model
  const summaries: string[] = []
  // A search of a provider's own making (its steps say what `kind` they are; DeepSeek's) counts the places of
  // its sources in signs, where the string here counts some signs as two.
  const bySigns = Array.isArray(response.output) && response.output.some((item) => item.type === 'web_search_call' && 'kind' in item)
  for (const item of Array.isArray(response.output) ? response.output : []) {
    if (item.type === 'reasoning') {
      // OpenAI gives a summary of the reasoning. Others (DeepSeek) give the reasoning itself, as the item's content.
      const summary = (item.summary ?? []).flatMap((part) => (typeof part.text === 'string' && part.text ? [part.text] : []))
      const own = (item.content ?? []).flatMap((part) => (part.type === 'reasoning_text' && typeof part.text === 'string' && part.text ? [part.text] : []))
      summaries.push(...(summary.length ? summary : own))
      think(reply, (summary.length ? summary : own).join('\n\n'), '\n\n')
    } else if (item.type === 'message') {
      // What the model says before and after a search are messages of their own: paragraphs of the one reply.
      if (reply.text && !reply.text.endsWith('\n')) reply.text += '\n\n'
      let said = ''
      for (const part of item.content ?? []) {
        if (part.type === 'output_text' && typeof part.text === 'string') {
          said += cited(part.text, bySigns ? fromSigns(part.text, part.annotations) : part.annotations)
          for (const a of part.annotations ?? []) if (a.type === 'url_citation') found(reply, a.url, a.title)
        }
        else if (part.type === 'refusal') reply.refused = true
      }
      reply.text += said
      say(reply, said, '\n\n')
    } else if (item.type === 'web_search_call') {
      // The API's own search: what it looked for, or the page it opened.
      const action = item.action
      for (const source of Array.isArray(action?.sources) ? (action.sources as Array<{ url?: unknown; title?: unknown } | null>) : []) found(reply, source?.url, source?.title)
      const queries = Array.isArray(action?.queries) ? action.queries : [action?.query]
      if (action?.type === 'open_page' && typeof action.url === 'string') did(reply, { kind: 'fetch', detail: action.url })
      else {
        for (const query of queries) {
          // DeepSeek lists the call's own id among the things it searched for.
          if (typeof query === 'string' && query && query !== `ws_call_id=${String(item.id)}`) did(reply, { kind: 'search', detail: query })
        }
      }
    } else if (item.type === 'function_call' && typeof item.call_id === 'string' && typeof item.name === 'string') {
      reply.calls.push({ id: item.call_id, name: item.name, input: parseArguments(item.arguments) })
    }
  }
  reply.thinking = summaries.join('\n\n')
  if (reply.cutOff) reply.calls = []
  reply.wantsTools = reply.calls.length > 0
  if (response.usage) {
    reply.usage = openAiUsage(response.usage.input_tokens, response.usage.output_tokens, response.usage.input_tokens_details, response.usage)
  }
  return reply
}

/**
 * Places counted in signs (an emoji is one), as places in the string, where a sign beyond the first 65536
 * takes two.
 */
function fromSigns<T extends { start_index?: unknown; end_index?: unknown }>(text: string, annotations: T[] | undefined): T[] | undefined {
  if (!annotations?.length) return annotations
  // For every count of signs, where in the string that many signs end.
  const ends: number[] = [0]
  for (const sign of text) ends.push(ends[ends.length - 1] + sign.length)
  const place = (index: unknown): unknown => (typeof index === 'number' ? ends[Math.max(0, Math.min(index, ends.length - 1))] : index)
  return annotations.map((annotation) => ({ ...annotation, start_index: place(annotation.start_index), end_index: place(annotation.end_index) }))
}

/** Why Gemini gave no answer, when it was the content it would not write or read. */
const GEMINI_BLOCKED = new Set(['safety', 'recitation', 'language', 'prohibited_content', 'spii', 'blocklist', 'content_blocked'])

/**
 * Gemini counts the places its sources back in bytes of the text as UTF-8. Here they are places in the
 * string: one that falls inside a sign moves to the end of that sign.
 */
function inCharacters<T extends { start_index?: unknown; end_index?: unknown }>(text: string, annotations: T[] | undefined): T[] | undefined {
  if (!annotations?.length) return annotations
  // For every place in the string, how many bytes come before it.
  const before: number[] = [0]
  let bytes = 0
  for (const sign of text) {
    const code = sign.codePointAt(0) ?? 0
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
    for (let unit = 0; unit < sign.length; unit++) before.push(bytes)
  }
  const place = (index: unknown): unknown => {
    if (typeof index !== 'number') return index
    const at = before.findIndex((count) => count >= index)
    return at < 0 ? text.length : at
  }
  return annotations.map((annotation) => ({ ...annotation, start_index: place(annotation.start_index), end_index: place(annotation.end_index) }))
}

/**
 * An interaction of Gemini's Interactions API: a list of steps, some of them thoughts, text, searches or tool
 * calls. One that reached the most a request may write is cut off like one that reached its own limit: it is not gone on with.
 */
function readInteraction(raw: unknown): Reply {
  type Annotation = { type?: unknown; url?: unknown; title?: unknown; start_index?: unknown; end_index?: unknown }
  const interaction = raw as {
    model?: unknown
    status?: unknown
    errors?: Array<{ code?: unknown }> | null
    steps?: Array<{
      type?: unknown
      id?: unknown
      name?: unknown
      arguments?: unknown
      summary?: Array<{ text?: unknown }>
      content?: Array<{ type?: unknown; text?: unknown; annotations?: Annotation[] }> | string
      result?: unknown
    }>
    usage?: { total_input_tokens?: unknown; total_cached_tokens?: unknown; total_output_tokens?: unknown; total_thought_tokens?: unknown; total_tool_use_tokens?: unknown; cost?: unknown } | null
  }
  const blocked = (Array.isArray(interaction.errors) ? interaction.errors : []).some((error) => typeof error?.code === 'string' && GEMINI_BLOCKED.has(error.code))
  const reply: Reply = { thinking: '', text: '', calls: [], refused: blocked, wantsTools: false, web: [], sources: [], trail: [], paused: false, cutOff: interaction.status === 'incomplete' || interaction.status === 'requires_continuation' }
  if (typeof interaction.model === 'string') reply.model = interaction.model
  const summaries: string[] = []
  for (const step of Array.isArray(interaction.steps) ? interaction.steps : []) {
    if (step.type === 'thought') {
      const summary = (step.summary ?? []).flatMap((part) => (typeof part.text === 'string' && part.text ? [part.text] : []))
      summaries.push(...summary)
      think(reply, summary.join('\n\n'), '\n\n')
    } else if (step.type === 'model_output') {
      // What the model says before and after a search are steps of their own: paragraphs of the one reply.
      if (reply.text && !reply.text.endsWith('\n')) reply.text += '\n\n'
      let said = ''
      for (const part of typeof step.content === 'string' ? [{ type: 'text', text: step.content }] : (step.content ?? [])) {
        if (part.type !== 'text' || typeof part.text !== 'string') continue
        said += cited(part.text, inCharacters(part.text, part.annotations))
        for (const a of part.annotations ?? []) if (a.type === 'url_citation') found(reply, a.url, a.title)
      }
      reply.text += said
      say(reply, said, '\n\n')
    } else if (step.type === 'google_search_call') {
      const queries = (step.arguments as { queries?: unknown } | null | undefined)?.queries
      for (const query of Array.isArray(queries) ? queries : []) if (typeof query === 'string' && query) did(reply, { kind: 'search', detail: query })
    } else if (step.type === 'google_search_result') {
      // The pages it came across, where the result names any: given as a list, or as one thing.
      for (const hit of Array.isArray(step.result) ? (step.result as Array<{ url?: unknown; title?: unknown } | null>) : [step.result as { url?: unknown; title?: unknown } | null]) found(reply, hit?.url, hit?.title)
    } else if (step.type === 'function_call' && typeof step.id === 'string' && typeof step.name === 'string') {
      reply.calls.push({ id: step.id, name: step.name, input: typeof step.arguments === 'string' ? parseArguments(step.arguments) : (step.arguments ?? {}) })
    }
  }
  reply.thinking = summaries.join('\n\n')
  if (reply.cutOff) reply.calls = []
  reply.wantsTools = reply.calls.length > 0
  if (interaction.usage) {
    // What Gemini counts as input includes what was read from the cache. Its thoughts are output it does
    // not count as such, and what its own tools brought is input likewise. It does not say what it wrote to the cache.
    const read = count(interaction.usage.total_cached_tokens)
    reply.usage = {
      requests: 1,
      input: Math.max(0, count(interaction.usage.total_input_tokens) - read) + count(interaction.usage.total_tool_use_tokens),
      output: count(interaction.usage.total_output_tokens) + count(interaction.usage.total_thought_tokens),
      cacheRead: read,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
      ...reported(interaction.usage),
    }
  }
  return reply
}
