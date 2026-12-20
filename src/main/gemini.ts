import type { CacheSettings, Delta, Effort, ModelInfo, StoreLine } from '../shared/types'
import { ApiFailure, Stopped, apiOf, broken, readReply, replyOf, type Reply } from './replies'
import type { ToolDefinition } from './claude'
import { t } from './i18n'

// Adapter between the stored conversation and Gemini's Interactions API, spoken to directly: no SDK.
// Nothing is kept on Google's side (`store: false`): the conversation lives in the context file and all of
// it is sent each time. Messages the app writes itself are stored in one form whatever the API, so they are
// translated here on the way out. A reply is stored as the API returned it and goes back step for step,
// its thoughts with their signatures among them; one written by another API goes as its text and tool calls.

/** Where the requests of one API profile go, and the key they carry. */
export interface Gemini {
  interactions: string
  models: string
  key: string | null
  fetcher: typeof fetch
}

const OFFICIAL = 'https://generativelanguage.googleapis.com/v1beta'

/**
 * The addresses for one API profile.
 * - no URL: the official endpoint;
 * - base URL: `/interactions` is appended to it (so it usually ends in `/v1beta`);
 * - full URL: every request for a reply is sent to exactly that address, and the models are asked for beside it.
 */
export function makeGemini(profile: { urlMode: 'base' | 'full'; url: string }, apiKey: string | null, fetcher: typeof fetch = fetch): Gemini {
  const key = apiKey || process.env['GEMINI_API_KEY'] || process.env['GOOGLE_API_KEY'] || null
  const url = profile.url.trim()
  if (url && profile.urlMode === 'full') {
    let models = url
    try {
      models = new URL('models', url).toString()
    } catch {
      // Not an address: the request will say so.
    }
    return { interactions: url, models, key, fetcher }
  }
  const base = (url || OFFICIAL).replace(/\/+$/, '')
  return { interactions: `${base}/interactions`, models: `${base}/models`, key, fetcher }
}

type Part = { type?: string; text?: string; source?: { type?: string; media_type?: string; data?: string } }
type ToolResult = { type?: string; tool_use_id?: string; content?: unknown; is_error?: boolean }
/** One step of an interaction, or one part of what a step holds: only its type is looked at here. */
type Step = { type?: string; [key: string]: unknown }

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

function content(parts: Part[]): Step[] {
  return parts.flatMap((part): Step[] => {
    if (part.type === 'image' && part.source?.type === 'base64' && part.source.data) return [{ type: 'image', data: part.source.data, mime_type: part.source.media_type }]
    return part.type === 'text' && part.text ? [{ type: 'text', text: part.text }] : []
  })
}

/** The conversation as the Interactions API takes it: the system prompt apart, the rest a list of steps. */
export function toInteractionInput(chain: StoreLine[]): { system: string; input: Step[] } {
  let system = ''
  const input: Step[] = []
  // A tool's answer names the tool, which the stored answer does not: it is found by the call it answers.
  const called = new Map<string, string>()
  for (const line of chain) {
    const raw = line.raw as { role?: string; content?: unknown; steps?: unknown }
    if (raw.role === 'system') system = String(raw.content)
    else if (raw.role === 'assistant') {
      const reply = replyOf(line)
      for (const call of reply.calls) called.set(call.id, call.name)
      if (apiOf(line) === 'gemini-interactions' && Array.isArray(raw.steps)) {
        // Its own steps go back as they came, whichever model wrote them: the thoughts carry signatures the
        // API wants to see again. What a reply that ran into the limit on its length left half done stays out.
        const steps = raw.steps as Step[]
        input.push(...(reply.cutOff ? steps.filter((step) => step.type !== 'function_call') : steps))
        continue
      }
      if (reply.text) input.push({ type: 'model_output', content: [{ type: 'text', text: reply.text }] })
      for (const call of reply.calls) input.push({ type: 'function_call', id: call.id, name: call.name, arguments: call.input ?? {} })
    } else {
      const { parts, results } = userParts(raw)
      // A tool's answer is given as text. Images it returned (a page of the PDF) follow in a message of
      // their own, after all the answers: those have to come right after the calls.
      const shown: Step[] = []
      for (const result of results) {
        const answer = resultParts(result)
        const images = content(answer.filter((p) => p.type === 'image'))
        const said = answer.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('\n\n') || (images.length ? '图片见下一条消息。' : '')
        const id = result.tool_use_id ?? ''
        input.push({ type: 'function_result', name: called.get(id) ?? '', call_id: id, result: { content: [{ type: 'text', text: said }] }, ...(result.is_error ? { is_error: true } : {}) })
        shown.push(...images)
      }
      if (shown.length) input.push({ type: 'user_input', content: [{ type: 'text', text: '以上工具返回的图片：' }, ...shown] })
      const own = content(parts)
      if (own.length) input.push({ type: 'user_input', content: own })
    }
  }
  return { system, input }
}

export interface GeminiArgs {
  model: string
  effort: Effort | null
  cache: CacheSettings
  chain: StoreLine[]
  tools: ToolDefinition[]
  /** Google's own search, which runs on its side. */
  native?: { search: boolean }
  signal: AbortSignal
  onDelta: (delta: Delta) => void
}

/** The body of the request for one reply. */
export function interactionRequest(args: GeminiArgs): Record<string, unknown> {
  const { system, input } = toInteractionInput(args.chain)
  const tools = [
    ...args.tools.map((tool) => ({ type: 'function', name: tool.name, description: tool.description, parameters: tool.input_schema })),
    ...(args.native?.search ? [{ type: 'google_search' }] : []),
  ]
  return {
    model: args.model,
    ...(system ? { system_instruction: system } : {}),
    input,
    ...(tools.length ? { tools } : {}),
    stream: true,
    store: false,
    // With an effort the model reasons, and a summary of its thoughts is shown. Gemini has no level above
    // `xhigh`. Models that do not reason refuse these fields.
    ...(args.effort ? { generation_config: { thinking_level: args.effort === 'max' ? 'xhigh' : args.effort, thinking_summaries: 'auto' } } : {}),
    // Gemini caches by itself, and may charge for what it writes: a request that will not be built on writes nothing.
    ...(args.cache.enabled ? {} : { cache_control: { mode: 'off' } }),
  }
}

const headers = (client: Gemini): Record<string, string> => ({ 'content-type': 'application/json', ...(client.key ? { 'x-goog-api-key': client.key } : {}) })

/** What an API said went wrong, from the body of its answer. */
async function failure(response: Response): Promise<ApiFailure> {
  const body = await response.text().catch(() => '')
  let message = body.trim().slice(0, 500)
  try {
    const said = (JSON.parse(body) as { error?: { message?: unknown } | null }).error?.message
    if (typeof said === 'string' && said) message = said
  } catch {
    // Not JSON: what it sent is shown as it is.
  }
  return new ApiFailure(response.status, message)
}

/** The events of a stream, each the JSON of its `data` lines. */
async function* events(response: Response): AsyncGenerator<Record<string, unknown>> {
  if (!response.body) return
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const read = function* (block: string): Generator<Record<string, unknown>> {
    const data = block.split(/\r?\n/).flatMap((row) => (row.startsWith('data:') ? [row.slice(5).replace(/^ /, '')] : [])).join('\n')
    if (!data || data === '[DONE]') return
    yield JSON.parse(data) as Record<string, unknown>
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done })
      const blocks = buffer.split(/\r?\n\r?\n/)
      buffer = done ? '' : (blocks.pop() ?? '')
      for (const block of blocks) yield* read(block)
      if (done) return
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}

/** Streams one reply through the Interactions API and resolves with the interaction as it came back. */
export async function streamInteraction(client: Gemini, args: GeminiArgs): Promise<{ raw: unknown; reply: Reply }> {
  let response: Response
  try {
    response = await client.fetcher(client.interactions, { method: 'POST', headers: headers(client), body: JSON.stringify(interactionRequest(args)), signal: args.signal })
  } catch (error) {
    // One stopped before it began has brought nothing.
    throw args.signal.aborted ? new Stopped(null) : error
  }
  if (!response.ok) throw await failure(response)

  let begun: object = {}
  let done: { status?: unknown; steps?: unknown; errors?: Array<{ code?: unknown; message?: unknown }> | null } | null = null
  // The steps as they are put together from the stream, the arguments of a call as the text they come as.
  const steps: Step[] = []
  const pieces = new Map<number, string>()
  const finished = new Set<number>()
  let thoughts = 0
  let failed: { error: unknown } | null = null
  try {
    for await (const event of events(response)) {
      const type = event['event_type']
      const index = typeof event['index'] === 'number' ? event['index'] : -1
      if (type === 'interaction.created') begun = (event['interaction'] as object | undefined) ?? {}
      else if (type === 'step.start') {
        const step = { ...(event['step'] as Step | undefined) }
        steps[index] = step
        // A summary of thoughts comes in steps: a blank line between them, as they are stored.
        if (step.type === 'thought' && thoughts++ > 0) args.onDelta({ kind: 'thinking', delta: '\n\n' })
      } else if (type === 'step.delta') {
        const step = steps[index]
        const delta = (event['delta'] ?? {}) as Step & { text?: unknown; signature?: unknown; arguments?: unknown; content?: { text?: unknown } }
        if (!step) continue
        if (delta.type === 'text' && typeof delta.text === 'string') {
          const parts = (Array.isArray(step['content']) ? step['content'] : (step['content'] = [])) as Array<{ type?: string; text?: string }>
          const last = parts.at(-1)
          if (last?.type === 'text') last.text = (last.text ?? '') + delta.text
          else parts.push({ type: 'text', text: delta.text })
          args.onDelta({ kind: 'text', delta: delta.text })
        } else if (delta.type === 'thought_summary' && typeof delta.content?.text === 'string') {
          const summary = (Array.isArray(step['summary']) ? step['summary'] : (step['summary'] = [])) as Array<{ type?: string; text?: string }>
          const last = summary.at(-1)
          if (last?.type === 'text') last.text = (last.text ?? '') + delta.content.text
          else summary.push({ type: 'text', text: delta.content.text })
          args.onDelta({ kind: 'thinking', delta: delta.content.text })
        } else if (delta.type === 'thought_signature') step['signature'] = delta.signature
        else if (delta.type === 'arguments_delta' && typeof delta.arguments === 'string') pieces.set(index, (pieces.get(index) ?? '') + delta.arguments)
        else if (delta.type === step.type) {
          // A step of the API's own tools comes whole in one piece.
          const { type: _type, ...rest } = delta
          Object.assign(step, rest)
        }
      } else if (type === 'step.stop') {
        const step = steps[index]
        if (!step) continue
        const written = pieces.get(index)
        if (written?.trim()) step['arguments'] = JSON.parse(written) as unknown
        finished.add(index)
        // A search is told of when it is asked for, ahead of the answer written from it.
        if (step.type === 'google_search_call') for (const action of readReply('gemini-interactions', { steps: [step] }).web) args.onDelta({ kind: 'action', action })
      } else if (type === 'interaction.completed') done = (event['interaction'] as typeof done) ?? {}
      else if (type === 'error') throw new Error(String((event['error'] as { message?: unknown } | undefined)?.message || t('接口返回了错误。')))
    }
    // It ended, but with nothing made: said as an error unless it was the content it would not answer, which is a refusal.
    const errors = done && Array.isArray(done.errors) ? done.errors : []
    if (done?.status === 'failed' && !readReply('gemini-interactions', done).refused) throw new Error(String(errors[0]?.message || t('接口报告这次生成失败，没有说明原因。')))
  } catch (error) {
    failed = { error }
    done = null
  }
  if (!done) {
    // What has come so far: the finished steps without the calls, and the text being written. A thought is
    // only taken back with its signature, and together with what followed it.
    const output = steps.filter((step, index) => {
      if (!step || step.type === 'function_call') return false
      if (step.type === 'model_output') return (step['content'] as Array<{ text?: string }> | undefined)?.some((part) => part.text?.trim()) === true
      return finished.has(index) && (step.type !== 'thought' || typeof step['signature'] === 'string')
    })
    while (output.at(-1)?.type === 'thought') output.pop()
    const error = failed?.error ?? new Error(t('接口的回复没有正常结束。'))
    throw broken(args.signal, output.length ? ({ role: 'assistant', ...begun, steps: output } as { role: string }) : null, error)
  }
  // `role` is how the store tells a reply from the other lines. The steps are the API's own where it gives
  // them at the end, and otherwise the ones the stream brought.
  const own = Array.isArray(done.steps) && done.steps.length > 0 ? done.steps : steps.filter(Boolean)
  const raw = { role: 'assistant', ...begun, ...done, steps: own }
  return { raw, reply: readReply('gemini-interactions', raw) }
}

/** The models the endpoint lists that write text. */
export async function listModels(client: Gemini): Promise<ModelInfo[]> {
  const models: ModelInfo[] = []
  let page: string | undefined
  do {
    const url = new URL(client.models)
    url.searchParams.set('pageSize', '1000')
    if (page) url.searchParams.set('pageToken', page)
    const response = await client.fetcher(url.toString(), { headers: headers(client) })
    if (!response.ok) throw await failure(response)
    const body = (await response.json()) as { models?: Array<{ name?: unknown; displayName?: unknown; supportedGenerationMethods?: unknown }>; nextPageToken?: unknown }
    for (const model of Array.isArray(body.models) ? body.models : []) {
      if (typeof model.name !== 'string') continue
      // Models for embeddings, pictures and the like are listed too: they say they do not generate content.
      if (Array.isArray(model.supportedGenerationMethods) && !model.supportedGenerationMethods.includes('generateContent')) continue
      const id = model.name.replace(/^models\//, '')
      models.push({ id, name: typeof model.displayName === 'string' && model.displayName ? model.displayName : id })
    }
    page = typeof body.nextPageToken === 'string' && body.nextPageToken ? body.nextPageToken : undefined
  } while (page)
  return models.sort((a, b) => a.id.localeCompare(b.id))
}
