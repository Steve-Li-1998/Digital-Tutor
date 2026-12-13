import Anthropic, { type ClientOptions } from '@anthropic-ai/sdk'
import type { CacheSettings, Effort, ImageAttachment, ReplyView, StoreLine } from '../shared/types'
import { REQUEST } from './config'
import { roleOf } from './store'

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
  const url = profile.url.trim()
  if (url && profile.urlMode === 'base') options.baseURL = url.replace(/\/+$/, '')
  if (url && profile.urlMode === 'full') options.fetch = (_input, init) => fetch(url, init)
  if (url && apiKey) options.defaultHeaders = { 'x-api-key': apiKey }
  return new Anthropic(options)
}

export interface ClaudeRequest {
  system: string
  messages: Anthropic.MessageParam[]
}

/** Builds the request from a chain of stored lines, passing every raw message back unchanged. */
export function toRequest(chain: StoreLine[]): ClaudeRequest {
  let system = ''
  const messages: Anthropic.MessageParam[] = []
  for (const line of chain) {
    const raw = line.raw as { role: string; content: unknown }
    if (raw.role === 'system') system = String(raw.content)
    else if (raw.role === 'assistant') {
      // Stored as the full API response; only role + content go back.
      messages.push({ role: 'assistant', content: raw.content as Anthropic.ContentBlockParam[] })
    } else messages.push({ role: 'user', content: raw.content as Anthropic.MessageParam['content'] })
  }
  return { system, messages }
}

/** Extracts the thinking summary, the visible text and the writing model from a stored raw message. */
export function toDisplay(line: StoreLine): ReplyView {
  const raw = line.raw as {
    content: unknown
    role?: string
    model?: unknown
    usage?: { cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }
  }
  const content = raw.content
  if (typeof content === 'string') return { thinking: '', text: content }
  let thinking = ''
  let text = ''
  const images: ImageAttachment[] = []
  type Block = { type: string; thinking?: string; text?: string; source?: { type?: string; media_type?: string; data?: string } }
  for (const block of content as Block[]) {
    if (block.type === 'thinking') thinking += block.thinking ?? ''
    else if (block.type === 'text') text += block.text ?? ''
    else if (block.type === 'image' && block.source?.type === 'base64' && block.source.data) {
      images.push({ mediaType: block.source.media_type as ImageAttachment['mediaType'], data: block.source.data })
    }
  }
  const view: ReplyView = { thinking, text }
  if (images.length) view.images = images
  if (raw.role !== 'assistant') return view
  view.at = line.at
  // Replies are stored as the full API response: it names the model and reports cache use.
  // Prefer what the app asked for: some gateways answer under a different model name.
  if (line.meta.by) {
    view.model = line.meta.by.model
    view.profile = line.meta.by.profile
    if (line.meta.by.effort) view.effort = line.meta.by.effort
  } else if (typeof raw.model === 'string') view.model = raw.model
  const read = raw.usage?.cache_read_input_tokens ?? 0
  const write = raw.usage?.cache_creation_input_tokens ?? 0
  if (read > 0 || write > 0) view.cache = { at: line.at, read, write }
  return view
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']

/**
 * The content of a question as the API takes it: plain text, or the images
 * followed by the text when images are attached. Throws on anything that is
 * not an image the API accepts.
 */
export function questionContent(text: string, images: ImageAttachment[] = []): Anthropic.MessageParam['content'] {
  if (images.length === 0) return text
  if (images.length > 10) throw new Error('一次最多附 10 张图片。')
  const blocks: Anthropic.ContentBlockParam[] = images.map((image) => {
    if (!IMAGE_TYPES.includes(image.mediaType) || typeof image.data !== 'string' || !image.data) {
      throw new Error('有一张图片的格式不受支持。')
    }
    return { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } }
  })
  if (text) blocks.push({ type: 'text', text })
  return blocks
}

export function isAssistant(line: StoreLine): boolean {
  return roleOf(line) === 'assistant'
}

export type Delta = { kind: 'thinking' | 'text'; delta: string }

/** Streams one reply and resolves with the complete API message. */
export async function streamReply(
  client: Anthropic,
  model: string,
  effort: Effort | null,
  cache: CacheSettings,
  request: ClaudeRequest,
  signal: AbortSignal,
  onDelta: (delta: Delta) => void,
): Promise<Anthropic.Message> {
  const stream = client.messages.stream(
    {
      model,
      max_tokens: REQUEST.max_tokens,
      thinking: REQUEST.thinking,
      // Without an effort the model uses its own default.
      ...(effort ? { output_config: { effort } } : {}),
      // Caches the growing prefix so each next page / question re-reads it cheaply.
      ...(cache.enabled ? { cache_control: { type: 'ephemeral' as const, ttl: cache.ttl } } : {}),
      system: request.system,
      messages: request.messages,
    },
    { signal },
  )
  for await (const event of stream) {
    if (event.type !== 'content_block_delta') continue
    if (event.delta.type === 'thinking_delta') onDelta({ kind: 'thinking', delta: event.delta.thinking })
    else if (event.delta.type === 'text_delta') onDelta({ kind: 'text', delta: event.delta.text })
  }
  return stream.finalMessage()
}

export type FailureCode = 'auth' | 'aborted' | 'error'

/** What the API itself said went wrong, when it said anything. */
function apiDetail(error: InstanceType<typeof Anthropic.APIError>): string {
  const body = error.error as { error?: { message?: unknown } } | undefined
  const detail = typeof body?.error?.message === 'string' ? body.error.message : error.message
  return detail ? `：${detail}` : ''
}

/**
 * Turns a failure into a code and a message for the reader. `auth` means the
 * key is the thing to fix (missing or rejected); the message always says
 * which, and quotes the API's own words where there are any.
 */
export function classifyError(error: unknown): { code: FailureCode; message: string } {
  if (error instanceof Anthropic.APIUserAbortError) return { code: 'aborted', message: '已取消' }
  if (error instanceof Anthropic.AuthenticationError) {
    return { code: 'auth', message: `接口拒绝了这个密钥（401）${apiDetail(error)}` }
  }
  // The key was accepted but may not do this: usually the model or the endpoint is not available to it.
  if (error instanceof Anthropic.PermissionDeniedError) {
    return { code: 'error', message: `密钥有效，但没有权限（403）${apiDetail(error)}` }
  }
  if (error instanceof Anthropic.NotFoundError) {
    return { code: 'error', message: `接口返回 404，通常是模型名或接口地址不对${apiDetail(error)}` }
  }
  if (error instanceof Anthropic.RateLimitError) return { code: 'error', message: `请求过于频繁或额度不足（429）${apiDetail(error)}` }
  if (error instanceof Anthropic.APIConnectionError) return { code: 'error', message: '网络连接失败，请检查网络和接口地址后重试。' }
  if (error instanceof Anthropic.APIError) return { code: 'error', message: `接口错误 ${error.status ?? ''}${apiDetail(error)}` }
  return { code: 'error', message: error instanceof Error ? error.message : String(error) }
}

/** The failure to report when a request cannot even be sent because no key is available. */
export const NO_KEY = {
  ok: false,
  code: 'auth',
  message: '这组 API 配置没有保存密钥，系统环境变量里也没有找到。',
} as const
