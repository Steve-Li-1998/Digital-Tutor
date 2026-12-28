import OpenAI, { type ClientOptions } from 'openai'
import type { CacheSettings, Delta, Effort, StoreLine } from '../shared/types'
import { Stopped, apiOf, broken, detailsText, readReply, replyOf, type Reply } from './replies'
import type { ToolDefinition } from './claude'
import { CITATIONS } from './config'
import { t } from './i18n'
import { CHATGPT_API, planProblem } from './chatgpt'

// Adapter between the stored conversation and OpenAI's two APIs: Chat Completions, which most other
// providers speak too, and Responses. Messages the app writes itself (pages, questions, tool results) are
// stored in one form whatever the API, so they are translated here on the way out; a reply is stored as
// the API returned it, and one written by another API is translated as well. What cannot cross is
// thinking: it belongs to the API and model that wrote it.

/**
 * Builds a client for one API profile.
 * - no URL: the official endpoint;
 * - base URL: used as it is, the SDK appends `/chat/completions` or `/responses` (so it usually ends in `/v1`);
 * - full URL: every request is sent to exactly that address.
 */
export function makeOpenAI(profile: { urlMode: 'base' | 'full'; url: string }, apiKey: string | null): OpenAI {
  // The SDK refuses to start without a key. Whether one is needed is for the endpoint to say: a server on the
  // reader's own computer asks for none.
  const options: ClientOptions = { apiKey: apiKey || process.env['OPENAI_API_KEY'] || 'missing' }
  const url = profile.url.trim()
  if (url && profile.urlMode === 'base') options.baseURL = url.replace(/\/+$/, '')
  if (url && profile.urlMode === 'full') options.fetch = (_input, init) => fetch(url, init)
  return new OpenAI(options)
}

/** The clients whose requests are counted against a ChatGPT plan. What the API takes there differs in places. */
const onPlan = new WeakSet<OpenAI>()

/**
 * Builds a client for a profile that is signed in to ChatGPT. `token` gives the token for each request, renewed
 * when it has to be. Requests go to OpenAI itself whatever the environment says, and are not repeated by the
 * SDK: one the plan refuses is refused again.
 */
export function makeChatGpt(token: () => Promise<string>, fetcher?: typeof fetch): OpenAI {
  const client = new OpenAI({ apiKey: token, baseURL: CHATGPT_API, organization: null, project: null, maxRetries: 0, ...(fetcher ? { fetch: fetcher } : {}) })
  onPlan.add(client)
  return client
}

/** The models a ChatGPT plan offers. The list has a shape of its own, and holds models that are not for choosing. */
export async function planModels(client: OpenAI): Promise<Array<{ id: string; name: string }>> {
  const listed = (await client.get('/models')) as { models?: Array<{ slug?: unknown; display_name?: unknown; visibility?: unknown }> } | null
  return (listed?.models ?? []).flatMap((model) =>
    typeof model.slug === 'string' && model.slug && model.visibility === 'list'
      ? [{ id: model.slug, name: typeof model.display_name === 'string' && model.display_name.trim() ? model.display_name.trim() : model.slug }]
      : [],
  )
}

type Part = { type?: string; text?: string; source?: { type?: string; media_type?: string; data?: string } }
type ToolResult = { type?: string; tool_use_id?: string; content?: unknown; is_error?: boolean }

const dataUrl = (part: Part): string | null =>
  part.type === 'image' && part.source?.type === 'base64' && part.source.data ? `data:${part.source.media_type};base64,${part.source.data}` : null

/** The parts of a message the app wrote: its own content, and the tool results among it. */
function userParts(raw: unknown): { parts: Part[]; results: ToolResult[] } {
  const content = (raw as { content?: unknown }).content
  if (typeof content === 'string') return { parts: [{ type: 'text', text: content }], results: [] }
  const blocks = Array.isArray(content) ? (content as Array<Part & ToolResult>) : []
  return { parts: blocks.filter((b) => b.type !== 'tool_result'), results: blocks.filter((b) => b.type === 'tool_result') }
}

/** A tool result's text and images. A result is plain text, or parts like a message's. */
function resultParts(result: ToolResult): Part[] {
  if (typeof result.content === 'string') return [{ type: 'text', text: result.content }]
  return Array.isArray(result.content) ? (result.content as Part[]) : []
}

const textOf = (parts: Part[]): string => parts.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('\n\n')

// ---- Chat Completions ----

type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam
type ChatPart = OpenAI.Chat.Completions.ChatCompletionContentPart

function chatParts(parts: Part[]): ChatPart[] {
  return parts.flatMap((part): ChatPart[] => {
    const url = dataUrl(part)
    if (url) return [{ type: 'image_url', image_url: { url } }]
    return part.type === 'text' && part.text ? [{ type: 'text', text: part.text }] : []
  })
}

/**
 * The reasoning a provider attached to a reply of its own, under the name it used. Chat Completions has no
 * field for it, but providers that think out loud (DeepSeek, Kimi and others) send it as `reasoning_content`
 * or `reasoning`, and want it back: DeepSeek refuses a request with tools whose earlier replies lack it.
 */
function ownReasoning(line: StoreLine, model: string): Record<string, unknown> {
  // Only to the model that wrote it: to another it means nothing, and an API that does not know the field may refuse it.
  if (apiOf(line) !== 'openai-chat-completions' || line.meta.by?.model !== model) return {}
  const message = (line.raw as { choices?: Array<{ message?: Record<string, unknown> }> }).choices?.[0]?.message
  // OpenRouter's pieces carry what the text alone lacks (a signature, reasoning that is sealed), and go back
  // as they came, in place of the text.
  const details = message?.['reasoning_details']
  if (Array.isArray(details) && details.length) return { reasoning_details: details }
  for (const key of ['reasoning_content', 'reasoning']) {
    const value = message?.[key]
    if (typeof value === 'string' && value) return { [key]: value }
  }
  return {}
}

/** One piece of a model's reasoning as OpenRouter gives it: text with a signature, a summary, or sealed data. */
type ReasoningDetail = Record<string, unknown>

/** The fields of such a piece that come in parts and are put together again. */
const DETAIL_PARTS = ['text', 'summary', 'data', 'signature']

/**
 * Adds what one chunk of a stream brought of the reasoning's pieces to those gathered so far. A piece comes in
 * parts, which say by `index` and `type` which piece they belong to; one without an index continues the last
 * piece of its type.
 */
export function gatherDetails(gathered: ReasoningDetail[], parts: unknown): void {
  for (const part of Array.isArray(parts) ? (parts as ReasoningDetail[]) : []) {
    if (!part || typeof part !== 'object') continue
    const last = gathered[gathered.length - 1]
    const into = typeof part['index'] === 'number'
      ? gathered.find((piece) => piece['index'] === part['index'] && piece['type'] === part['type'])
      : last && last['type'] === part['type'] ? last : undefined
    if (!into) {
      gathered.push({ ...part })
      continue
    }
    for (const [key, value] of Object.entries(part)) {
      if (DETAIL_PARTS.includes(key) && typeof value === 'string' && typeof into[key] === 'string') into[key] = (into[key] as string) + value
      else if (value !== null && value !== undefined) into[key] = value
    }
  }
}

/** The conversation as Chat Completions takes it, for `model`. */
export function toChatMessages(chain: StoreLine[], model: string): ChatMessage[] {
  const messages: ChatMessage[] = []
  for (const line of chain) {
    const raw = line.raw as { role?: string; content?: unknown }
    if (raw.role === 'system') messages.push({ role: 'system', content: String(raw.content) })
    else if (raw.role === 'assistant') {
      const reply = replyOf(line)
      messages.push({
        role: 'assistant',
        // Null only goes with tool calls.
        content: reply.text || (reply.calls.length ? null : '(no content)'),
        ...ownReasoning(line, model),
        ...(reply.calls.length
          ? { tool_calls: reply.calls.map((c) => ({ id: c.id, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })) }
          : {}),
      })
    } else {
      const { parts, results } = userParts(raw)
      // A tool's answer can only be text here. Images it returned (a page of the PDF) follow in a message of
      // their own, after all the answers: those have to come right after the calls.
      const shown: ChatPart[] = []
      for (const result of results) {
        const answer = resultParts(result)
        const images = chatParts(answer.filter((p) => p.type === 'image'))
        messages.push({ role: 'tool', tool_call_id: result.tool_use_id ?? '', content: textOf(answer) || (images.length ? 'The images follow in the next message.' : '') })
        shown.push(...images)
      }
      if (shown.length) messages.push({ role: 'user', content: [{ type: 'text', text: 'The images the tool above returned:' }, ...shown] })
      const content = chatParts(parts)
      if (content.length) messages.push({ role: 'user', content: content.every((p) => p.type === 'text') ? content.map((p) => (p as { text: string }).text).join('\n\n') : content })
    }
  }
  return messages
}

/**
 * What a profile's cache setting means for the Responses API. OpenAI caches by itself and keeps a prompt for
 * 30 minutes, so that lifetime sends nothing. The long one asks for 12 hours; switched off, the request
 * names no place to cache at, which leaves it uncached. Both need a model that knows these options
 * (GPT-5.6 or later). Chat Completions has no such choice and other providers may refuse the field, so
 * there nothing is ever sent.
 */
export function responseCacheOptions(cache: CacheSettings): { prompt_cache_options?: { mode?: 'explicit'; ttl?: '12h' } } {
  if (!cache.enabled) return { prompt_cache_options: { mode: 'explicit' } }
  return cache.ttl === '12h' ? { prompt_cache_options: { ttl: '12h' } } : {}
}

export interface OpenAiArgs {
  model: string
  effort: Effort | null
  cache: CacheSettings
  chain: StoreLine[]
  tools: ToolDefinition[]
  /** The API's own web search, which only the Responses API has. */
  native?: { search: boolean }
  /** What the request goes on from: see `SendArgs`. */
  session?: string
  signal: AbortSignal
  onDelta: (delta: Delta) => void
}

/** Waits for a request to begin. One stopped before it did has brought nothing. */
async function whileWanted<T>(signal: AbortSignal, begun: Promise<T>): Promise<T> {
  try {
    return await begun
  } catch (error) {
    throw signal.aborted ? new Stopped(null) : error
  }
}

/** Streams one reply through Chat Completions and resolves with the completion put together from the stream. */
export async function streamChat(client: OpenAI, args: OpenAiArgs): Promise<{ raw: unknown; reply: Reply }> {
  const stream = await whileWanted(args.signal, client.chat.completions.create(
    {
      model: args.model,
      messages: toChatMessages(args.chain, args.model),
      tools: args.tools.map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.input_schema as Record<string, unknown> } })),
      stream: true,
      stream_options: { include_usage: true },
      // Without an effort the model uses its own default. Models that do not reason refuse the field.
      ...(args.effort ? { reasoning_effort: args.effort } : {}),
    },
    { signal: args.signal },
  ))
  const message: { role: 'assistant'; content: string | null; refusal?: string; reasoning_content?: string; reasoning?: string; reasoning_details?: ReasoningDetail[]; tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }> } = {
    role: 'assistant',
    content: null,
  }
  const completion: { id?: string; object: string; created?: number; model?: string; usage?: unknown; finish_reason: string | null } = { object: 'chat.completion', finish_reason: null }
  let failure: { error: unknown } | null = null
  try {
    for await (const chunk of stream) {
      completion.id ??= chunk.id
      completion.created ??= chunk.created
      completion.model ??= chunk.model
      if (chunk.usage) completion.usage = chunk.usage
      const choice = chunk.choices?.[0]
      if (!choice) continue
      if (choice.finish_reason) completion.finish_reason = choice.finish_reason
      // The reasoning is not part of the API: providers that show it send it under one of these names.
      const delta = choice.delta as typeof choice.delta & { reasoning_content?: unknown; reasoning?: unknown; reasoning_details?: unknown }
      // It is kept under the name it came with, since that is the name it has to go back under.
      const named = typeof delta.reasoning_content === 'string' ? 'reasoning_content' : typeof delta.reasoning === 'string' ? 'reasoning' : null
      const thinking = named ? (delta[named] as string) : ''
      if (named && thinking) {
        message[named] = (message[named] ?? '') + thinking
        args.onDelta({ kind: 'thinking', delta: thinking })
      }
      // OpenRouter sends the reasoning in pieces as well, which is what has to go back to a model that signs or seals it.
      if (Array.isArray(delta.reasoning_details) && delta.reasoning_details.length) {
        gatherDetails((message.reasoning_details ??= []), delta.reasoning_details)
        // Shown from the pieces only where the chunk has it in no other form.
        const said = named ? '' : detailsText(delta.reasoning_details)
        if (said) args.onDelta({ kind: 'thinking', delta: said })
      }
      if (delta.content) {
        message.content = (message.content ?? '') + delta.content
        args.onDelta({ kind: 'text', delta: delta.content })
      }
      if (delta.refusal) message.refusal = (message.refusal ?? '') + delta.refusal
      for (const part of delta.tool_calls ?? []) {
        const calls = (message.tool_calls ??= [])
        const call = (calls[part.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } })
        if (part.id) call.id = part.id
        if (part.function?.name) call.function.name += part.function.name
        if (part.function?.arguments) call.function.arguments += part.function.arguments
      }
    }
  } catch (error) {
    failure = { error }
  }
  const { finish_reason, ...rest } = completion
  // The SDK ends the stream without a word when it is stopped. A call that came half way cannot be sent back.
  // So does a connection that closes early. Some endpoints never give a reason, but then the usage, which comes last.
  if (failure || (finish_reason === null && (args.signal.aborted || !completion.usage))) {
    // Nor can pieces of reasoning that may lack their end, a signature above all.
    const { tool_calls: _calls, reasoning_details: _details, ...said } = message
    throw broken(args.signal, said.content?.trim() ? { role: 'assistant', ...rest, choices: [{ index: 0, finish_reason, message: said }] } as { role: string } : null, (failure as { error: unknown } | null)?.error ?? new Error(t('接口的回复没有正常结束。')))
  }
  if (message.tool_calls) message.tool_calls = message.tool_calls.filter(Boolean)
  // `role` is how the store tells a reply from the other lines.
  const raw = { role: 'assistant', ...rest, choices: [{ index: 0, finish_reason, message }] }
  return { raw, reply: readReply('openai-chat-completions', raw) }
}

// ---- Responses ----

type InputItem = OpenAI.Responses.ResponseInputItem
type InputContent = OpenAI.Responses.ResponseInputContent

function inputParts(parts: Part[]): InputContent[] {
  return parts.flatMap((part): InputContent[] => {
    const url = dataUrl(part)
    if (url) return [{ type: 'input_image', image_url: url, detail: 'auto' }]
    return part.type === 'text' && part.text ? [{ type: 'input_text', text: part.text }] : []
  })
}

/** A search as it goes back: the list of pages it came across is only given out, not taken. */
function withoutSources(item: InputItem): InputItem {
  const search = item as { type?: string; action?: { sources?: unknown } | null }
  if (search.type !== 'web_search_call' || search.action?.sources === undefined) return item
  const { sources: _sources, ...action } = search.action
  return { ...item, action } as InputItem
}

/** Whether requests go to OpenAI itself. Told by the address, not by the name of a model. */
function isOpenAi(client: OpenAI): boolean {
  try {
    return /(^|\.)openai\.com$/.test(new URL(client.baseURL).hostname)
  } catch {
    return false
  }
}

/** Endpoints that refused to be asked which pages a search came across. */
const withoutSearchSources = new WeakSet<OpenAI>()

/** The conversation as the Responses API takes it: the system prompt apart, the rest a list of items. */
export function toResponseInput(chain: StoreLine[], model: string): { instructions: string; input: InputItem[] } {
  let instructions = ''
  const input: InputItem[] = []
  for (const line of chain) {
    const raw = line.raw as { role?: string; content?: unknown; output?: unknown }
    if (raw.role === 'system') instructions = String(raw.content)
    else if (raw.role === 'assistant') {
      if (apiOf(line) === 'openai-responses' && Array.isArray(raw.output)) {
        // Its own items go back as they came. The reasoning among them only means something to the model
        // that wrote it, so another model gets the rest.
        const same = line.meta.by?.model === model
        let output = raw.output as InputItem[]
        if (replyOf(line).cutOff) {
          // It ran into the limit on its length: what it left half done stays out.
          output = output.filter((item) => (item as { type?: string }).type !== 'function_call')
          while ((output.at(-1) as { type?: string } | undefined)?.type === 'reasoning') output = output.slice(0, -1)
        }
        input.push(...output.filter((item) => same || (item as { type?: string }).type !== 'reasoning').map(withoutSources))
        continue
      }
      const reply = replyOf(line)
      if (reply.text) input.push({ role: 'assistant', content: reply.text })
      for (const call of reply.calls) input.push({ type: 'function_call', call_id: call.id, name: call.name, arguments: JSON.stringify(call.input ?? {}) })
    } else {
      const { parts, results } = userParts(raw)
      for (const result of results) {
        const answer = resultParts(result)
        const output = answer.some((p) => p.type === 'image') ? inputParts(answer) : textOf(answer)
        input.push({ type: 'function_call_output', call_id: result.tool_use_id ?? '', output: output as string })
      }
      const content = inputParts(parts)
      if (content.length) input.push({ role: 'user', content })
    }
  }
  return { instructions, input }
}

/** What a request to the Responses API holds that the model reads. A count of its tokens is asked for with the same. */
function responseBody(client: OpenAI, args: Pick<OpenAiArgs, 'model' | 'effort' | 'chain' | 'tools' | 'native'>) {
  const { instructions, input } = toResponseInput(args.chain, args.model)
  // OpenAI marks what its search found by itself. Others that offer the same search may not (Kimi): the model is told how.
  const toldToCite = args.native?.search === true && !isOpenAi(client)
  const system = toldToCite ? [instructions, CITATIONS].filter(Boolean).join('\n\n') : instructions
  return {
    model: args.model,
    // On a ChatGPT plan the system prompt leads the conversation as a message: there are models that never
    // read `instructions` from the cache, and with every page sent again that is most of what a request costs.
    ...(onPlan.has(client) ? { input: [...(system ? [{ role: 'developer' as const, content: system }] : []), ...input] } : { instructions: system, input }),
    tools: [
      ...args.tools.map((t) => ({ type: 'function' as const, name: t.name, description: t.description, parameters: t.input_schema as Record<string, unknown>, strict: false })),
      // OpenAI's own search runs on its side and comes back as part of the reply.
      ...(args.native?.search ? [{ type: 'web_search' as const }] : []),
    ],
    // With an effort the model reasons: a summary of the reasoning is shown. Models that do not reason refuse the field.
    ...(args.effort ? { reasoning: { effort: args.effort, summary: 'auto' as const } } : {}),
  }
}

/** How many tokens the request for a reply would send, as the API counts them. */
export async function countResponse(client: OpenAI, args: Omit<OpenAiArgs, 'onDelta'>): Promise<number> {
  // Asked once, and given up on rather than tried again: nothing waits on the number.
  const counted = await client.responses.inputTokens.count(responseBody(client, args) as never, { signal: args.signal, maxRetries: 0 })
  return counted.input_tokens
}

/** Streams one reply through the Responses API and resolves with the response as it came back. */
export async function streamResponse(client: OpenAI, args: OpenAiArgs): Promise<{ raw: unknown; reply: Reply }> {
  const create = (searchSources: boolean) => client.responses.create(
    {
      ...responseBody(client, args),
      stream: true,
      // Nothing is kept on OpenAI's side: the conversation lives in the context file and is sent each time.
      store: false,
      // A ChatGPT plan refuses these settings: its cache has no choices.
      ...(onPlan.has(client) ? {} : responseCacheOptions(args.cache)),
      // The reasoning itself comes back sealed so that it can be handed to the model again.
      ...(args.effort || searchSources
        ? { include: [...(args.effort ? ['reasoning.encrypted_content' as const] : []), ...(searchSources ? ['web_search_call.action.sources' as const] : [])] }
        : {}),
    },
    // A ChatGPT plan keeps its cache by the session a request names, and finds nothing for one that names none.
    { signal: args.signal, ...(onPlan.has(client) && args.session ? { headers: { 'session-id': args.session } } : {}) },
  )
  // The pages a search came across are asked for, to tell the links that come from it. Not every endpoint
  // that speaks this API knows the question: one that refuses the request is asked again without it.
  const searchSources = args.native?.search === true && !withoutSearchSources.has(client)
  const stream = await whileWanted(args.signal, create(searchSources).catch(async (error: unknown) => {
    const status = (error as { status?: unknown } | null)?.status
    if (!searchSources || (status !== 400 && status !== 422)) throw error
    const second = await create(false)
    withoutSearchSources.add(client)
    return second
  }))
  let response: unknown = null
  // What has come so far, in case the reply is broken off: the finished items, and the message being written.
  let failure: { error: unknown } | null = null
  let begun: object = {}
  const items: Array<{ type?: string }> = []
  let writing: { item: object; text: string } | null = null
  let summaries = 0
  try {
    for await (const event of stream) {
      if (event.type === 'response.created') begun = event.response
      else if (event.type === 'response.output_item.added' && event.item.type === 'message') writing = { item: event.item, text: '' }
      else if (event.type === 'response.output_item.done') {
        items.push(event.item)
        if (event.item.type === 'message') writing = null
      }
      if (event.type === 'response.output_text.delta') {
        if (writing) writing.text += event.delta
        args.onDelta({ kind: 'text', delta: event.delta })
      }
      else if (event.type === 'response.reasoning_summary_part.added') {
        // A summary comes in parts: a blank line between them, as they are stored.
        if (summaries++ > 0) args.onDelta({ kind: 'thinking', delta: '\n\n' })
      } else if (event.type === 'response.reasoning_summary_text.delta') args.onDelta({ kind: 'thinking', delta: event.delta })
      // The reasoning itself, where a provider sends that and no summary of it (DeepSeek).
      else if (event.type === 'response.reasoning_text.delta') args.onDelta({ kind: 'thinking', delta: event.delta })
      // A search is told of when it is done, ahead of the answer written from it.
      else if (event.type === 'response.output_item.done' && event.item.type === 'web_search_call') {
        for (const action of readReply('openai-responses', { output: [event.item] }).web) args.onDelta({ kind: 'action', action })
      } else if (event.type === 'response.completed' || event.type === 'response.incomplete') response = event.response
      else if (event.type === 'response.failed') throw new Error(planProblem(event.response.error?.code) ?? (event.response.error?.message || t('接口报告这次生成失败，没有说明原因。')))
      else if (event.type === 'error') throw new Error(event.message || t('接口返回了错误。'))
    }
  } catch (error) {
    failure = { error }
  }
  if (!response) {
    const output = items.filter((item) => item.type !== 'function_call')
    // Assigned in the loop above, which the compiler does not follow.
    const open = writing as { item: object; text: string } | null
    if (open?.text.trim()) output.push({ ...open.item, content: [{ type: 'output_text', text: open.text, annotations: [] }] } as { type?: string })
    // Reasoning is only taken back together with what followed it.
    while (output.at(-1)?.type === 'reasoning') output.pop()
    const error = (failure as { error: unknown } | null)?.error ?? new Error(t('接口的回复没有正常结束。'))
    throw broken(args.signal, output.length ? { role: 'assistant', ...begun, output } as { role: string } : null, error)
  }
  // `role` is how the store tells a reply from the other lines.
  const whole = response as { output?: unknown }
  // A reply has been seen to end with nothing in it, every item of it having come before (a ChatGPT plan, after
  // a search of its own): the items are the reply then.
  const sent = Array.isArray(whole.output) && whole.output.length === 0 && items.length ? { output: items } : {}
  const raw = { role: 'assistant', ...whole, ...sent }
  return { raw, reply: readReply('openai-responses', raw) }
}
