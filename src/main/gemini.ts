import { GoogleGenAI } from '@google/genai'
import type { CacheSettings, Delta, Effort, ModelInfo, StoreLine } from '../shared/types'
import { ApiFailure, Stopped, apiOf, broken, readReply, replyOf, type Reply } from './replies'
import type { ToolDefinition } from './claude'
import { t } from './i18n'

// Adapter between the stored conversation and Gemini's Interactions API, spoken through Google's SDK.
// Nothing is kept on Google's side (`store: false`): the conversation lives in the context file and all of
// it is sent each time. Messages the app writes itself are stored in one form whatever the API, so they are
// translated here on the way out. A reply is stored as the API returned it and goes back step for step,
// its thoughts with their signatures among them; one written by another API goes as its text and tool calls.

/**
 * Builds a client for one API profile.
 * - no URL: the official endpoint;
 * - base URL: used as it is, the SDK appends `/interactions` (so it usually ends in `/v1`);
 * - full URL: every request is sent to exactly that address.
 */
export function makeGemini(profile: { urlMode: 'base' | 'full'; url: string }, apiKey: string | null, fetcher: typeof fetch = fetch): GoogleGenAI {
  const url = profile.url.trim()
  return new GoogleGenAI({
    // The SDK refuses to start without a key. Whether one is needed is for the endpoint to say.
    apiKey: apiKey || process.env['GEMINI_API_KEY'] || process.env['GOOGLE_API_KEY'] || 'missing',
    httpOptions: {
      // The version is part of the address a reader gives.
      ...(url && profile.urlMode === 'base' ? { baseUrl: url.replace(/\/+$/, ''), apiVersion: '' } : {}),
      // The SDK hands over a whole request or an address with its options: either way only the address is changed.
      fetch: url && profile.urlMode === 'full' ? (input, init) => (input instanceof Request ? fetcher(new Request(url, input), init) : fetcher(url, init)) : fetcher,
    },
  })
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
      for (const result of results) {
        const id = result.tool_use_id ?? ''
        // A tool's answer goes as its parts, the pictures among them (a page of the PDF).
        const said = content(resultParts(result))
        input.push({ type: 'function_result', name: called.get(id) ?? '', call_id: id, result: said.length ? said : '', ...(result.is_error ? { is_error: true } : {}) })
      }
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
export function interactionRequest(args: Pick<GeminiArgs, 'model' | 'effort' | 'cache' | 'chain' | 'tools' | 'native'>): Record<string, unknown> {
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
    store: false,
    // With an effort the model reasons, and a summary of its thoughts is shown. Gemini has no level above
    // `xhigh`. Models that do not reason refuse these fields.
    ...(args.effort ? { generation_config: { thinking_level: args.effort === 'max' ? 'xhigh' : args.effort, thinking_summaries: 'auto' } } : {}),
    // Gemini caches by itself, and may charge for what it writes: a request that will not be built on writes nothing.
    ...(args.cache.enabled ? {} : { cache_control: { mode: 'off' } }),
  }
}

type Counted = { role: 'user' | 'model'; parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> }

/**
 * A request as Google counts tokens: it has no way to ask of an interaction, only of a list of messages, and
 * takes neither a system prompt nor tools beside them. So all the model would read is laid out as messages:
 * the system prompt and the tools as text ahead of the rest, a call as the text of what it asks, a thought as
 * its summary. The number that comes of it is near what the request holds, not exactly that.
 */
export function toCountContents(args: Pick<GeminiArgs, 'model' | 'effort' | 'cache' | 'chain' | 'tools' | 'native'>): Counted[] {
  const request = interactionRequest(args) as { system_instruction?: string; input: Step[]; tools?: unknown[] }
  const contents: Counted[] = []
  const add = (role: Counted['role'], parts: Counted['parts']): void => {
    if (!parts.length) return
    const last = contents.at(-1)
    if (last?.role === role) last.parts.push(...parts)
    else contents.push({ role, parts: [...parts] })
  }
  const partsOf = (content: unknown): Counted['parts'] =>
    (Array.isArray(content) ? (content as Array<{ type?: string; text?: unknown; data?: unknown; mime_type?: unknown }>) : []).flatMap((part): Counted['parts'] => {
      if (part.type === 'image' && typeof part.data === 'string') return [{ inlineData: { mimeType: String(part.mime_type ?? 'image/jpeg'), data: part.data } }]
      return part.type === 'text' && typeof part.text === 'string' && part.text ? [{ text: part.text }] : []
    })
  const ahead = [request.system_instruction ?? '', request.tools?.length ? JSON.stringify(request.tools) : ''].filter(Boolean).join('\n\n')
  if (ahead) add('user', [{ text: ahead }])
  for (const step of request.input) {
    if (step.type === 'user_input') add('user', partsOf(step['content']))
    else if (step.type === 'model_output') add('model', partsOf(step['content']))
    else if (step.type === 'thought') add('model', partsOf(step['summary']))
    else if (step.type === 'function_call') add('model', [{ text: JSON.stringify({ name: step['name'], arguments: step['arguments'] }) }])
    else if (step.type === 'function_result') add('user', typeof step['result'] === 'string' ? (step['result'] ? [{ text: step['result'] }] : []) : partsOf(step['result']))
  }
  return contents
}

/** About how many tokens the request for a reply would send (see `toCountContents`). */
export async function countInteraction(client: GoogleGenAI, args: Omit<GeminiArgs, 'onDelta'>): Promise<number | undefined> {
  const counted = await client.models.countTokens({ model: args.model, contents: toCountContents(args), config: { abortSignal: args.signal } })
  return counted.totalTokens
}

/** An error of the SDK as the app tells of one: the HTTP status, and what the API said. Anything else stays what it is. */
function failure(error: unknown): unknown {
  const said = error as { status?: unknown; statusCode?: unknown; error?: { error?: { message?: unknown }; message?: unknown } | null; message?: unknown } | null
  const status = typeof said?.status === 'number' ? said.status : typeof said?.statusCode === 'number' ? said.statusCode : null
  if (status === null) {
    // The SDK wraps what fetch said when the address could not be reached, or the connection was lost.
    for (let cause: unknown = error; cause instanceof Error; cause = cause.cause) {
      if (cause instanceof TypeError && (cause.message === 'fetch failed' || cause.message === 'terminated')) return cause
    }
    return error
  }
  const message = said?.error?.error?.message ?? said?.error?.message ?? said?.message
  return new ApiFailure(status, typeof message === 'string' ? message : '')
}

/** Streams one reply through the Interactions API and resolves with the interaction as it came back. */
export async function streamInteraction(client: GoogleGenAI, args: GeminiArgs): Promise<{ raw: unknown; reply: Reply }> {
  let stream: AsyncIterable<Record<string, unknown>>
  try {
    // A reply longer than one request may write is not gone on with by itself: it ends there, as one cut off.
    const request = { ...interactionRequest(args), stream: true, automatic_continuation: false }
    stream = (await client.interactions.create(request as never, { signal: args.signal })) as unknown as AsyncIterable<Record<string, unknown>>
  } catch (error) {
    // One stopped before it began has brought nothing.
    throw args.signal.aborted ? new Stopped(null) : failure(error)
  }

  let begun: object = {}
  let done: { status?: unknown; steps?: unknown; errors?: Array<{ code?: unknown; message?: unknown }> | null } | null = null
  // The steps as they are put together from the stream, the arguments of a call as the text they come as.
  const steps: Step[] = []
  const pieces = new Map<number, string>()
  const finished = new Set<number>()
  let thoughts = 0
  let failed: { error: unknown } | null = null
  try {
    for await (const event of stream) {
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
        } else if (delta.type === 'text_annotation_delta' && Array.isArray(delta['annotations'])) {
          // What a passage rests on is told after the passage.
          const last = (Array.isArray(step['content']) ? (step['content'] as Array<{ type?: string; annotations?: unknown[] }>) : []).at(-1)
          if (last?.type === 'text') last.annotations = [...(last.annotations ?? []), ...(delta['annotations'] as unknown[])]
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
    failed = { error: failure(error) }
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

/** The models the endpoint lists that write text, or those that turn text into vectors. */
export async function listModels(client: GoogleGenAI, kind: 'text' | 'embedding' = 'text'): Promise<ModelInfo[]> {
  const models: ModelInfo[] = []
  try {
    for await (const model of await client.models.list({ config: { pageSize: 1000 } })) {
      if (!model.name) continue
      // Models for embeddings, pictures and the like are listed too: each says what it can be asked to do.
      if (model.supportedActions && !model.supportedActions.includes(kind === 'embedding' ? 'embedContent' : 'generateContent')) continue
      const id = model.name.replace(/^models\//, '')
      models.push({ id, name: model.displayName || id })
    }
  } catch (error) {
    throw failure(error)
  }
  return models.sort((a, b) => a.id.localeCompare(b.id))
}

/** Turns texts into vectors, one for each, in their order. */
export async function embedTexts(client: GoogleGenAI, model: string, texts: string[], signal: AbortSignal): Promise<number[][]> {
  try {
    const response = await client.models.embedContent({ model, contents: texts, config: { abortSignal: signal } })
    return (response.embeddings ?? []).map((embedding) => embedding.values ?? [])
  } catch (error) {
    throw failure(error)
  }
}
