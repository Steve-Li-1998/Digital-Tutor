import Anthropic, { type ClientOptions } from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import type { CacheSettings, Delta, Effort, ImageAttachment, ReplyPart, ReplyUsage, ReplyView, StoreLine, ToolAction } from '../shared/types'
import type { NativeWeb } from './backend'
import { ASKED_TOOL, NOTES_TOOL, REQUEST, TIME_TOOL, VIEW_PAGE_TOOL, isFetchTool, isSearchTool } from './config'
import { t } from './i18n'
import { ApiFailure, Stopped, Unsendable, apiOf, broken, citation, readReply, replyOf, type Call } from './replies'
import { roleOf, partsOf } from './store'

// Adapter between the provider-neutral tree in the store and the Claude API.
// It does two things: turn a chain of stored lines into a request, and pull
// the displayable parts out of a stored raw message.

/**
 * Builds a client for one API profile.
 * - no URL: the official endpoint;
 * - base URL: the SDK appends `/v1/messages` to it;
 * - full URL: every request is sent to exactly that address.
 * Without a key the SDK falls back to ANTHROPIC_API_KEY or an `ant auth login` profile.
 *
 * The SDK sends the key as `Authorization: Bearer`. Many third-party gateways
 * only read `x-api-key`, so a custom address gets the key in that header too.
 */
export function makeClient(profile: { urlMode: 'base' | 'full'; url: string }, apiKey: string | null): Anthropic {
  const options: ClientOptions = {}
  if (apiKey) options.apiKey = apiKey
  // The SDK sends nothing without a key. Whether one is needed is for the endpoint to say: a server on the
  // reader's own computer asks for none, and one that does answers that the key is wrong.
  else if (!process.env['ANTHROPIC_API_KEY'] && !process.env['ANTHROPIC_AUTH_TOKEN']) options.apiKey = 'missing'
  const url = profile.url.trim()
  if (url && profile.urlMode === 'base') options.baseURL = url.replace(/\/+$/, '')
  if (url && profile.urlMode === 'full') options.fetch = (_input, init) => fetch(url, init)
  if (url && apiKey) options.defaultHeaders = { 'x-api-key': apiKey }
  return new Anthropic(options)
}

/** A tool as the app defines it. Each API gets it in its own form. */
export interface ToolDefinition {
  name: string
  description: string
  input_schema: object
}

export interface ClaudeRequest {
  system: string
  messages: Anthropic.MessageParam[]
}

/** Whether a reply used one of the API's own web tools that this request does not offer. */
function usesMissingTool(raw: { content: unknown }, native: NativeWeb): boolean {
  if (!Array.isArray(raw.content)) return false
  return (raw.content as Array<{ type?: string; name?: string }>).some(
    (block) => block.type === 'server_tool_use' && ((block.name === 'web_search' && !native.search) || (block.name === 'web_fetch' && !native.fetch)),
  )
}

/**
 * Builds the request from a chain of stored lines, passing every raw message back unchanged. A reply that
 * another API wrote is given as its text and its tool calls: its thinking does not cross. So is a reply
 * that used a web tool of the API's own which is no longer offered, since the API refuses calls of a tool
 * the request does not define. Its text names the sources as links.
 */
export function toRequest(chain: StoreLine[], native: NativeWeb = { search: true, fetch: true }): ClaudeRequest {
  let system = ''
  const messages: Anthropic.MessageParam[] = []
  for (const line of chain) {
    const raw = line.raw as { role: string; content: unknown }
    if (raw.role === 'system') system = String(raw.content)
    else if (raw.role === 'assistant' && (apiOf(line) !== 'anthropic-messages' || usesMissingTool(raw, native))) {
      const reply = replyOf(line)
      const content: Anthropic.ContentBlockParam[] = [
        ...(reply.text ? [{ type: 'text' as const, text: reply.text }] : []),
        ...reply.calls.map((c) => ({ type: 'tool_use' as const, id: c.id, name: c.name, input: c.input ?? {} })),
      ]
      // A message cannot be empty.
      messages.push({ role: 'assistant', content: content.length ? content : [{ type: 'text', text: '(no content)' }] })
    } else if (raw.role === 'assistant') {
      // Stored as the full API response; only role + content go back. One that ran into the limit on its length
      // goes without what it left half done.
      const content = replyOf(line).cutOff ? keepable(raw.content) : raw.content
      messages.push({ role: 'assistant', content: Array.isArray(content) && content.length === 0 ? [{ type: 'text', text: '(no content)' }] : (content as Anthropic.ContentBlockParam[]) })
    } else messages.push({ role: 'user', content: raw.content as Anthropic.MessageParam['content'] })
  }
  return { system, messages }
}

/**
 * What the interface shows for a reply. A reply during which the model looked
 * at pages is stored as several messages: `steps` are the ones before its
 * last, and their thinking and text are shown as part of the one reply. `results`: what the tools of its last
 * message came to, when the reply was left there.
 */
export function toDisplay(line: StoreLine, steps: StoreLine[] = [], results?: StoreLine): ReplyView {
  const view = lineDisplay(line)
  if (!isAssistant(line)) return view
  const parts = steps.filter(isAssistant).map(lineDisplay)
  view.thinking = [...parts.map((p) => p.thinking), view.thinking].filter(Boolean).join('\n\n')
  view.text = [...parts.map((p) => p.text), view.text].filter(Boolean).join('\n\n')
  // Every request of the reply was billed.
  const usages = [...parts.map((p) => p.usage), view.usage].filter((u): u is ReplyUsage => u !== undefined)
  if (usages.length) view.usage = usages.reduce(addUsage)
  // What happened, in order. Within one request the model can think, say something, search on the API's
  // side, think again and go on; the tools the app answers come at the end of a request.
  const shown: ReplyPart[] = []
  const actions: ToolAction[] = []
  for (const [i, step] of [...steps, line].entries()) {
    if (!isAssistant(step)) continue
    // What its tools came to stands in the message after it. Ids are not compared beyond that: some endpoints use one again.
    const failed = failedCalls(step === line ? results : steps[i + 1])
    const reply = replyOf(step)
    const add = (kind: ToolAction['kind'], detail: string): void => {
      if (!detail) return
      const last = shown.at(-1)
      if (last && 'actions' in last) last.actions.push({ kind, detail })
      else shown.push({ actions: [{ kind, detail }] })
      if (!actions.some((x) => x.kind === kind && x.detail === detail)) actions.push({ kind, detail })
    }
    for (const entry of reply.trail) {
      const last = shown.at(-1)
      if ('thinking' in entry) shown.push({ thinking: entry.thinking })
      // Text from two requests of one reply is two paragraphs.
      else if ('text' in entry) last && 'text' in last ? (last.text += `\n\n${entry.text}`) : shown.push({ text: entry.text })
      else add(entry.kind, entry.detail.trim())
    }
    // The tools the app answers come after everything else in the request. The request a reply ends with has none,
    // unless the reply was left there: the reader asked more, or stopped it.
    for (const call of step === line && !step.meta.step ? [] : reply.calls) {
      const action = actionOf(call, failed.includes(call.id))
      if (action) add(action.kind, action.detail)
    }
  }
  if (actions.length) view.actions = actions
  // A reply that is one stretch of thinking and one piece of text needs no more than those two.
  if (shown.length > 2 || actions.length) view.parts = shown
  return view
}

/** The calls a message answers with an error. */
function failedCalls(line: StoreLine | undefined): string[] {
  const content = (line?.raw as { content?: unknown } | undefined)?.content
  if (!Array.isArray(content)) return []
  return (content as Array<{ type?: string; tool_use_id?: string; is_error?: boolean }>).flatMap((block) =>
    block.type === 'tool_result' && block.is_error && block.tool_use_id ? [block.tool_use_id] : [],
  )
}

/**
 * A call of one of the app's tools as the reader is told of it. Null when it names nothing that can be shown.
 * `failed`: it was answered with an error, or the reader said no.
 */
export function actionOf(call: Call, failed = false): ToolAction | null {
  const input = (call.input ?? {}) as { page?: unknown; query?: unknown; url?: unknown; action?: unknown }
  const page = input.page != null && Number.isInteger(Number(input.page)) ? String(input.page) : ''
  const named = (kind: ToolAction['kind'], detail: string): ToolAction | null => (detail ? { kind, detail } : null)
  if (call.name === VIEW_PAGE_TOOL) return named('page', page)
  if (call.name === ASKED_TOOL) return typeof input.query === 'string' && input.query.trim() ? named('asked-search', input.query.trim()) : named('asked-read', page)
  if (isSearchTool(call.name)) return named('search', String(input.query ?? '').trim())
  if (isFetchTool(call.name)) return named('fetch', String(input.url ?? '').trim())
  if (call.name === TIME_TOOL) return named('time', ' ')
  if (call.name === NOTES_TOOL) return named(input.action === 'read' ? 'notes-read' : failed ? 'notes-kept' : 'notes-write', ' ')
  return null
}

/** Extracts the thinking summary, the visible text and the writing model from one stored line. */
function lineDisplay(line: StoreLine): ReplyView {
  if (roleOf(line) === 'assistant') {
    // A reply has the shape of the API that wrote it.
    const reply = replyOf(line)
    const view: ReplyView = { thinking: reply.thinking, text: reply.text, at: line.at }
    if (reply.cutOff) view.cutOff = true
    // Prefer what the app asked for: some gateways answer under a different model name.
    if (line.meta.by) {
      view.model = line.meta.by.model
      view.profile = line.meta.by.profile
      if (line.meta.by.effort) view.effort = line.meta.by.effort
    } else if (reply.model) view.model = reply.model
    if (reply.usage) {
      view.usage = reply.usage
      const write = reply.usage.cacheWrite5m + reply.usage.cacheWrite1h
      if (reply.usage.cacheRead > 0 || write > 0) view.cache = { at: line.at, read: reply.usage.cacheRead, write }
    }
    return view
  }
  // A message the app wrote: text and images, in the one form they are stored in.
  const content = (line.raw as { content: unknown }).content
  if (typeof content === 'string') return { thinking: '', text: content }
  let text = ''
  const images: ImageAttachment[] = []
  type Block = { type: string; text?: string; source?: { type?: string; media_type?: string; data?: string } }
  const parts = partsOf(line)
  for (const [i, block] of (Array.isArray(content) ? (content as Block[]) : []).entries()) {
    // The time stamp on a message is for the model; the reader does not see it.
    if (block.type === 'text') text += parts[i] === 'time' ? '' : (block.text ?? '')
    else if (block.type === 'image' && block.source?.type === 'base64' && block.source.data) {
      images.push({ mediaType: block.source.media_type as ImageAttachment['mediaType'], data: block.source.data })
    }
  }
  const view: ReplyView = { thinking: '', text }
  if (images.length) view.images = images
  return view
}

function addUsage(a: ReplyUsage, b: ReplyUsage): ReplyUsage {
  return {
    requests: a.requests + b.requests,
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite5m: a.cacheWrite5m + b.cacheWrite5m,
    cacheWrite1h: a.cacheWrite1h + b.cacheWrite1h,
    // Only a total when every request reported one.
    ...(a.reportedCost !== undefined && b.reportedCost !== undefined ? { reportedCost: a.reportedCost + b.reportedCost } : {}),
  }
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']

/**
 * The content of a question as the API takes it: plain text, or the images
 * followed by the text when images are attached. Throws on anything that is
 * not an image the API accepts.
 */
export function questionContent(text: string, images: ImageAttachment[] = []): Anthropic.MessageParam['content'] {
  if (images.length === 0) return text
  if (images.length > 10) throw new Error(t('一次最多附 10 张图片。'))
  const blocks: Anthropic.ContentBlockParam[] = images.map((image) => {
    if (!IMAGE_TYPES.includes(image.mediaType) || typeof image.data !== 'string' || !image.data) {
      throw new Error(t('有一张图片的格式不受支持。'))
    }
    return { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } }
  })
  if (text) blocks.push({ type: 'text', text })
  return blocks
}

export function isAssistant(line: StoreLine): boolean {
  return roleOf(line) === 'assistant'
}

/** Beta that lets a request say what to do with thinking blocks that no longer match their conversation. */
const THINKING_BINDING_BETA = 'thinking-binding-controls-2026-08-01'


/** What a finished call of one of the API's own tools does, as the stored reply will name it. */
function ownActions(call: { name: string; json: string }): ToolAction[] {
  try {
    return readReply('anthropic-messages', { content: [{ type: 'server_tool_use', name: call.name, input: JSON.parse(call.json || '{}') }] }).web
  } catch {
    return []
  }
}

/**
 * The blocks of a reply broken off that can be sent back: not a call nobody answered, nor thinking without its
 * signature, and no thinking at the end, where the API does not take it. `later`: what the same turn went on with.
 */
export function keepable(content: unknown, later: unknown = []): unknown[] {
  type Block = { type?: string; id?: string; tool_use_id?: string; text?: string; signature?: string }
  const own = Array.isArray(content) ? (content as Block[]) : []
  const after = Array.isArray(later) ? (later as Block[]) : []
  const answered = new Set([...own, ...after].flatMap((b) => (b.tool_use_id ? [b.tool_use_id] : [])))
  const kept = own.filter((b) => {
    if (b.type === 'tool_use') return false
    if (b.type === 'server_tool_use') return answered.has(b.id ?? '')
    if (b.type === 'text') return Boolean(b.text?.trim())
    return b.type !== 'thinking' || Boolean(b.signature)
  })
  while (after.length === 0 && /thinking$/.test(kept.at(-1)?.type ?? '')) kept.pop()
  return kept
}

/** The SDK's own words for a stream that closed before its end mean nothing to the reader. */
const ended = (error: unknown): unknown =>
  error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError) ? new Error(t('接口的回复没有正常结束。')) : error

/**
 * The messages with the end of what is to be cached marked on the message at `end`: on its last block that
 * can carry the mark, which thinking cannot. Null where the message has none, or is not there.
 */
export function markedAt(messages: Anthropic.MessageParam[], end: number, mark: Anthropic.CacheControlEphemeral): Anthropic.MessageParam[] | null {
  const message = messages[end]
  if (!message) return null
  const blocks: Anthropic.ContentBlockParam[] = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : [...(message.content as Anthropic.ContentBlockParam[])]
  const at = blocks.findLastIndex((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking' && !(b.type === 'text' && !b.text))
  if (at < 0) return null
  blocks[at] = { ...blocks[at], cache_control: mark } as Anthropic.ContentBlockParam
  return messages.map((m, i) => (i === end ? ({ ...m, content: blocks } as Anthropic.MessageParam) : m))
}

/**
 * What a request for a reply says besides how long the reply may be. A count of its tokens is asked for with the same.
 *
 * The API keeps in its cache what a request holds up to a mark, and a later request reads it only where it
 * holds the same up to that mark. Left to itself the mark is at the end of the request, which suits a
 * conversation that goes on from there. `cacheEnd` is for a request whose end nothing goes on from: the
 * message (counted from the first) after which the requests to come differ.
 */
function requestBody(model: string, effort: Effort | null, cache: CacheSettings, cacheEnd: number | null, request: ClaudeRequest, tools: unknown[]) {
  const mark = { type: 'ephemeral' as const, ttl: cache.ttl === '1h' ? ('1h' as const) : ('5m' as const) }
  const marked = cache.enabled && cacheEnd !== null ? markedAt(request.messages, cacheEnd, mark) : null
  return {
    model,
    thinking: REQUEST.thinking,
    // Without an effort the model uses its own default.
    ...(effort ? { output_config: { effort } } : {}),
    // Caches the growing prefix so each next page / question re-reads it cheaply.
    ...(cache.enabled && !marked ? { cache_control: mark } : {}),
    tools: tools as Anthropic.ToolUnion[],
    system: request.system,
    messages: marked ?? request.messages,
  }
}

/** With this the API leaves thinking blocks out that no longer match their conversation, instead of refusing the request. */
const DROP_STALE = { ...REQUEST.thinking, block_binding: { prefix_mismatch_behavior: 'drop_block' as const } }

/**
 * How many tokens the request for a reply would send, as the API counts them. Nothing is written and nothing billed.
 * A request the API refuses for thinking that no longer matches its conversation (see `isStaleThinking`) is
 * counted as it would be sent once the reader has agreed to leave that thinking out: without it.
 */
export async function countReply(
  client: Anthropic,
  model: string,
  effort: Effort | null,
  cache: CacheSettings,
  cacheEnd: number | null,
  request: ClaudeRequest,
  tools: unknown[],
  dropStaleThinking: boolean,
  signal: AbortSignal,
): Promise<number> {
  const body = requestBody(model, effort, cache, cacheEnd, request, tools)
  // Asked once, and given up on rather than tried again: nothing waits on the number.
  const options = { signal, maxRetries: 0 }
  const counted = dropStaleThinking
    ? await client.beta.messages.countTokens(
        { ...body, betas: [THINKING_BINDING_BETA], tools: tools as Anthropic.Beta.BetaToolUnion[], thinking: DROP_STALE, messages: body.messages as Anthropic.Beta.BetaMessageParam[] } as never,
        options,
      )
    : await client.messages.countTokens(body as never, options).catch((error: unknown) => {
        if (!isStaleThinking(error) || signal.aborted) throw error
        return countReply(client, model, effort, cache, cacheEnd, request, tools, true, signal).then((input_tokens) => ({ input_tokens }))
      })
  return counted.input_tokens
}

/** Streams one reply and resolves with the complete API message. Rejects with `Stopped` when it is broken off. */
export async function streamReply(
  client: Anthropic,
  model: string,
  effort: Effort | null,
  cache: CacheSettings,
  /** See `requestBody`. */
  cacheEnd: number | null,
  request: ClaudeRequest,
  /** Not stored with the conversation: every request offers the tools as the app has them now. */
  tools: unknown[],
  /**
   * The API ties each thinking block to the system prompt, tools and messages it was produced after, and
   * can refuse a request where they differ (see `isStaleThinking`). With this set it is asked to leave the
   * blocks that no longer match out instead.
   */
  dropStaleThinking: boolean,
  signal: AbortSignal,
  onDelta: (delta: Delta) => void,
): Promise<Anthropic.Message> {
  const body = { ...requestBody(model, effort, cache, cacheEnd, request, tools), max_tokens: REQUEST.max_tokens }
  const stream = dropStaleThinking
    ? client.beta.messages.stream(
        {
          ...body,
          betas: [THINKING_BINDING_BETA],
          tools: tools as Anthropic.Beta.BetaToolUnion[],
          thinking: DROP_STALE,
          messages: body.messages as Anthropic.Beta.BetaMessageParam[],
        },
        { signal },
      )
    : client.messages.stream(body, { signal })
  // What a passage cites is told beside it, and is shown after it as in the finished reply (see `readReply`).
  const cited = new Set<string>()
  // One of the API's own tools being called: what it is given arrives in pieces.
  let own: { name: string; json: string } | null = null
  // What has come so far. The SDK lets go of it when the connection closes early.
  let arrived: { role: string; content: unknown } | undefined
  try {
    for await (const event of stream) {
      arrived = stream.currentMessage ?? arrived
      if (event.type === 'content_block_start' && event.content_block.type === 'server_tool_use') own = { name: event.content_block.name, json: '' }
      if (event.type === 'content_block_stop') {
        if (cited.size) onDelta({ kind: 'text', delta: [...cited].map(citation).join('') })
        cited.clear()
        if (own) for (const action of ownActions(own)) onDelta({ kind: 'action', action })
        own = null
      }
      if (event.type !== 'content_block_delta') continue
      if (event.delta.type === 'input_json_delta' && own) own.json += event.delta.partial_json
      if (event.delta.type === 'citations_delta' && event.delta.citation.type === 'web_search_result_location') cited.add(event.delta.citation.url)
      if (event.delta.type === 'thinking_delta') onDelta({ kind: 'thinking', delta: event.delta.thinking })
      else if (event.delta.type === 'text_delta') onDelta({ kind: 'text', delta: event.delta.text })
    }
    // Stored as it came back either way; the beta response only adds fields.
    return (await stream.finalMessage()) as Anthropic.Message
  } catch (error) {
    const message = arrived
    const content = keepable(message?.content)
    throw broken(signal, message && content.length ? { ...message, content } : null, ended(error))
  }
}

/**
 * Whether a request was refused because thinking blocks in it were written under different tools or a
 * different system prompt: the tools changed with an update of the app, or the conversation predates them.
 * The documented way to tell is this sentence of the message; the error carries no code.
 */
export function isStaleThinking(error: unknown): boolean {
  const e = error as { status?: unknown; message?: unknown } | null
  return e?.status === 400 && String(e.message).includes('bound to a different conversation')
}

export type FailureCode = 'auth' | 'aborted' | 'error'

/** What the API itself said went wrong, when it said anything. */
function apiDetail(error: { error?: unknown; message: string }): string {
  const body = error.error as { error?: { message?: unknown } } | undefined
  return typeof body?.error?.message === 'string' ? body.error.message : error.message
}

/**
 * A failure in words for the model: what went wrong, in English like everything else the model is told, and
 * without the advice `classifyError` has for the reader, who is told in their own language. The API's own
 * words are quoted where there are any.
 */
export function errorForModel(error: unknown): string {
  if (error instanceof Stopped) return error.cause ? errorForModel(error.cause) : 'the request was cancelled'
  // Its message is written for the reader: the profile is not set up to be asked.
  if (error instanceof Unsendable) return 'the request could not be sent'
  if (error instanceof Anthropic.APIUserAbortError || error instanceof OpenAI.APIUserAbortError) return 'the request was cancelled'
  if (error instanceof Anthropic.APIConnectionError || error instanceof OpenAI.APIConnectionError) return 'the connection failed'
  if (error instanceof TypeError && (error.message === 'fetch failed' || error.message === 'terminated')) return 'the connection failed'
  const said = (status: unknown, detail: string): string => `the endpoint answered with an error${status ? ` (HTTP ${String(status)})` : ''}${detail ? `: ${detail}` : ''}`
  if (error instanceof ApiFailure) return said(error.status, error.message)
  if (error instanceof OpenAI.APIError) {
    const own = (error.error as { message?: unknown } | undefined)?.message
    return said(error.status, typeof own === 'string' && own ? own : error.message || '')
  }
  if (error instanceof Anthropic.APIError) return said(error.status, apiDetail(error))
  return error instanceof Error ? error.message : String(error)
}

/** A message for the reader, followed by the API's own words where there are any. */
const withDetail = (message: string, detail: string): string => (detail ? t('{message}：{detail}', { message, detail }) : message)

/**
 * Turns a failure into a code and a message for the reader. `auth` means the
 * key is the thing to fix (missing or rejected); the message always says
 * which, and quotes the API's own words where there are any.
 */
export function classifyError(error: unknown): { code: FailureCode; message: string } {
  if (error instanceof Unsendable) return { code: error.code, message: error.message }
  if (error instanceof Stopped) return error.cause ? classifyError(error.cause) : { code: 'aborted', message: t('已取消') }
  if (error instanceof OpenAI.APIError) return classifyOpenAi(error)
  if (error instanceof ApiFailure) {
    if (error.status === 401) return { code: 'auth', message: withDetail(t('接口拒绝了这个密钥（401）'), error.message) }
    if (error.status === 403) return { code: 'error', message: withDetail(t('密钥有效，但没有权限（403）'), error.message) }
    if (error.status === 404) return { code: 'error', message: withDetail(t('接口返回 404，通常是模型名或接口地址不对'), error.message) }
    if (error.status === 429) return { code: 'error', message: withDetail(t('请求过于频繁或额度不足（429）'), error.message) }
    return { code: 'error', message: withDetail(t('接口错误 {status}', { status: error.status }), error.message) }
  }
  // What fetch says when it could not reach the address at all.
  if (error instanceof TypeError && error.message === 'fetch failed') return { code: 'error', message: t('网络连接失败，请检查网络和接口地址后重试。') }
  if (error instanceof Anthropic.APIUserAbortError) return { code: 'aborted', message: t('已取消') }
  if (error instanceof Anthropic.AuthenticationError) {
    return { code: 'auth', message: withDetail(t('接口拒绝了这个密钥（401）'), apiDetail(error)) }
  }
  // The key was accepted but may not do this: usually the model or the endpoint is not available to it.
  if (error instanceof Anthropic.PermissionDeniedError) {
    return { code: 'error', message: withDetail(t('密钥有效，但没有权限（403）'), apiDetail(error)) }
  }
  if (error instanceof Anthropic.NotFoundError) {
    return { code: 'error', message: withDetail(t('接口返回 404，通常是模型名或接口地址不对'), apiDetail(error)) }
  }
  if (error instanceof Anthropic.RateLimitError) return { code: 'error', message: withDetail(t('请求过于频繁或额度不足（429）'), apiDetail(error)) }
  if (error instanceof Anthropic.APIConnectionError) return { code: 'error', message: t('网络连接失败，请检查网络和接口地址后重试。') }
  if (error instanceof Anthropic.APIError) return { code: 'error', message: withDetail(t('接口错误 {status}', { status: error.status ?? '' }), apiDetail(error)) }
  // What fetch says when the connection is lost in the middle of a reply.
  if (error instanceof TypeError && error.message === 'terminated') return { code: 'error', message: t('网络连接失败，请检查网络和接口地址后重试。') }
  return { code: 'error', message: error instanceof Error ? error.message : String(error) }
}

/** The same for the OpenAI SDK, whose errors have the same names but are classes of their own. */
function classifyOpenAi(error: InstanceType<typeof OpenAI.APIError>): { code: FailureCode; message: string } {
  // Its body is the error object itself, where Anthropic's wraps it once more.
  const own = (error.error as { message?: unknown } | undefined)?.message
  const detail = typeof own === 'string' && own ? own : error.message || ''
  if (error instanceof OpenAI.APIUserAbortError) return { code: 'aborted', message: t('已取消') }
  if (error instanceof OpenAI.AuthenticationError) return { code: 'auth', message: withDetail(t('接口拒绝了这个密钥（401）'), detail) }
  if (error instanceof OpenAI.PermissionDeniedError) return { code: 'error', message: withDetail(t('密钥有效，但没有权限（403）'), detail) }
  if (error instanceof OpenAI.NotFoundError) return { code: 'error', message: withDetail(t('接口返回 404，通常是模型名或接口地址不对'), detail) }
  if (error instanceof OpenAI.RateLimitError) return { code: 'error', message: withDetail(t('请求过于频繁或额度不足（429）'), detail) }
  if (error instanceof OpenAI.APIConnectionError) return { code: 'error', message: t('网络连接失败，请检查网络和接口地址后重试。') }
  return { code: 'error', message: withDetail(t('接口错误 {status}', { status: error.status ?? '' }), detail) }
}

