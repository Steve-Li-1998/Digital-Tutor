import type Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { describe, expect, it } from 'vitest'
import type { StoreLine } from '../shared/types'
import { anthropicBackend, chatGptBackend, makeBackend, openAiBackend, type CountArgs } from './backend'
import { makeChatGpt } from './openai'
import { Unsendable } from './replies'
import { Gate, gated } from './gate'

let seq = 0
const line = (raw: unknown, lane: StoreLine['meta']['lane'] = 'trunk'): StoreLine => ({ id: `b${++seq}`, parent: null, at: '2026-12-25T10:00:00.000Z', meta: { lane, page: 1 }, raw })

const args = (overrides: Partial<CountArgs> = {}): CountArgs => ({
  model: 'model-a',
  effort: 'high',
  cache: { enabled: true, ttl: '1h' },
  chain: [line({ role: 'system', content: 'SYSTEM' }, 'system'), line({ role: 'user', content: 'a page' }), line({ role: 'assistant', content: [{ type: 'text', text: 'E1' }] }), line({ role: 'user', content: '?' }, 'branch')],
  tools: [{ name: 'view_page', description: 'd', input_schema: { type: 'object' } }],
  native: { search: true, fetch: false },
  dropStaleThinking: false,
  signal: new AbortController().signal,
  ...overrides,
})

describe('asking an API how many tokens a request holds', () => {
  it('asks Anthropic with the request as it would be sent, but for the length of a reply', async () => {
    const asked: Array<Record<string, unknown>> = []
    const countTokens = async (body: Record<string, unknown>) => {
      asked.push(body)
      return { input_tokens: 1234 }
    }
    const backend = anthropicBackend({ messages: { countTokens }, beta: { messages: { countTokens } } } as unknown as Anthropic)
    expect(await backend.count!(args())).toBe(1234)
    expect(asked[0]).toMatchObject({
      model: 'model-a', system: 'SYSTEM', output_config: { effort: 'high' }, cache_control: { type: 'ephemeral', ttl: '1h' },
      messages: [{ role: 'user' }, { role: 'assistant' }, { role: 'user', content: '?' }],
    })
    expect((asked[0]['tools'] as Array<{ name: string }>).map((tool) => tool.name)).toEqual(['view_page', 'web_search'])
    expect(asked[0]).not.toHaveProperty('max_tokens')
    expect(asked[0]).not.toHaveProperty('betas')
    // Where stale thinking is to be left out, the count is asked for the same way.
    expect(await backend.count!(args({ dropStaleThinking: true }))).toBe(1234)
    expect(asked[1]).toMatchObject({ betas: ['thinking-binding-controls-2026-08-01'], thinking: { block_binding: { prefix_mismatch_behavior: 'drop_block' } } })
  })

  it('counts without the thinking Anthropic refuses as stale, and gives up on any other refusal', async () => {
    const asked: Array<Record<string, unknown>> = []
    const refuse = (message: string) => async (body: Record<string, unknown>) => {
      asked.push(body)
      throw Object.assign(new Error(message), { status: 400 })
    }
    const dropping = async (body: Record<string, unknown>) => (asked.push(body), { input_tokens: 900 })
    const stale = anthropicBackend({ messages: { countTokens: refuse('400 Invalid `signature` in `thinking` block. The block is bound to a different conversation.') }, beta: { messages: { countTokens: dropping } } } as unknown as Anthropic)
    expect(await stale.count!(args())).toBe(900)
    expect(asked).toHaveLength(2)
    expect(asked[0]).not.toHaveProperty('betas')
    expect(asked[1]).toMatchObject({ betas: ['thinking-binding-controls-2026-08-01'], thinking: { block_binding: { prefix_mismatch_behavior: 'drop_block' } } })
    asked.length = 0
    const other = anthropicBackend({ messages: { countTokens: refuse('400 something else') }, beta: { messages: { countTokens: dropping } } } as unknown as Anthropic)
    expect(await other.count!(args())).toBeNull()
    expect(asked).toHaveLength(1)
  })

  it('asks the Responses API with what the model would read, and Chat Completions not at all', async () => {
    const asked: Array<Record<string, unknown>> = []
    const client = { baseURL: 'https://api.openai.com/v1', responses: { inputTokens: { count: async (body: Record<string, unknown>) => (asked.push(body), { input_tokens: 77 }) } } } as unknown as OpenAI
    expect(await openAiBackend(client, 'openai-responses').count!(args())).toBe(77)
    expect(asked[0]).toMatchObject({ model: 'model-a', instructions: 'SYSTEM', reasoning: { effort: 'high' } })
    expect((asked[0]['tools'] as Array<{ type: string }>).map((tool) => tool.type)).toEqual(['function', 'web_search'])
    expect(asked[0]).not.toHaveProperty('stream')
    expect(openAiBackend(client, 'openai-chat-completions').count).toBeUndefined()
  })

  it('has no number where the endpoint gives none, and does not ask one again that does not know the question', async () => {
    let calls = 0
    let status = 500
    const countTokens = async () => {
      calls++
      throw Object.assign(new Error('no'), { status })
    }
    const backend = anthropicBackend({ messages: { countTokens } } as unknown as Anthropic)
    expect(await backend.count!(args())).toBeNull()
    // It failed for now: asked again the next time.
    status = 404
    expect(await backend.count!(args())).toBeNull()
    expect(calls).toBe(2)
    expect(await backend.count!(args())).toBeNull()
    expect(calls).toBe(2)
    // Another model may be known there.
    expect(await backend.count!(args({ model: 'model-b' }))).toBeNull()
    expect(calls).toBe(3)
  })

  it('takes nothing but a number above zero for a count', async () => {
    for (const input_tokens of [0, undefined, 'many']) {
      const backend = anthropicBackend({ messages: { countTokens: async () => ({ input_tokens }) } } as unknown as Anthropic)
      expect(await backend.count!(args())).toBeNull()
    }
  })

  it('does not ask a profile whose address is that of the replies alone', () => {
    for (const apiType of ['anthropic-messages', 'openai-responses', 'gemini-interactions'] as const) {
      expect(makeBackend({ apiType, urlMode: 'full', url: 'https://example.com/v1/reply' }, 'KEY').count).toBeUndefined()
      expect(makeBackend({ apiType, urlMode: 'base', url: 'https://example.com/v1' }, 'KEY').count).toBeDefined()
      expect(makeBackend({ apiType, urlMode: 'full', url: '' }, 'KEY').count).toBeDefined()
    }
  })

  it('goes through the gate like any request, and has no number when it is given up while it waits', async () => {
    let release: () => void = () => {}
    const backend = gated({
      api: 'anthropic-messages',
      send: () => new Promise((resolve) => (release = () => resolve({ raw: {}, calls: [], paused: false, refused: false }))),
      models: async () => [],
      count: async () => 5,
    }, new Gate(() => 1))
    const sent = backend.send({ signal: new AbortController().signal } as never)
    const aborter = new AbortController()
    const waiting = backend.count!(args({ signal: aborter.signal }))
    const second = backend.count!(args())
    aborter.abort()
    expect(await waiting).toBeNull()
    release()
    await sent
    expect(await second).toBe(5)
  })
})

describe('a profile that is signed in to ChatGPT', () => {
  const completed = { id: 'resp_1', object: 'response', model: 'gpt-x', status: 'completed', output: [{ type: 'message', id: 'msg_1', role: 'assistant', content: [{ type: 'output_text', text: 'Hello', annotations: [] }] }], usage: { input_tokens: 10, output_tokens: 2, input_tokens_details: { cached_tokens: 8 } } }
  /** OpenAI, standing in for the real one: keeps what it was asked and answers every request for a reply with `events`. */
  function openAi(answer: () => Response): { fetch: typeof fetch; asked: Array<{ url: string; headers: Headers; body: Record<string, unknown> | null }> } {
    const asked: Array<{ url: string; headers: Headers; body: Record<string, unknown> | null }> = []
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      asked.push({ url: String(input), headers: new Headers(init?.headers), body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null })
      return answer()
    }) as typeof fetch
    return { fetch: fetcher, asked }
  }
  const stream = (events: unknown[]): Response =>
    new Response(events.map((event) => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
  const send = (overrides: Record<string, unknown> = {}) => ({ ...args(), onDelta: () => {}, ...overrides })

  it('sends each request with the token of the sign-in, names its session, and leaves out what a plan refuses', async () => {
    const openai = openAi(() => stream([{ type: 'response.completed', response: completed }]))
    let tokens = 0
    const backend = chatGptBackend(makeChatGpt(async () => `TOKEN-${++tokens}`, openai.fetch))
    const turn = await backend.send(send({ session: 'segment-1', cache: { enabled: true, ttl: '12h' } }))
    const [request] = openai.asked
    expect(request.url).toBe('https://api.openai.com/v1/responses')
    expect(request.headers.get('authorization')).toBe('Bearer TOKEN-1')
    expect(request.headers.get('session-id')).toBe('segment-1')
    // The system prompt leads the conversation, and nothing is said about the cache, which has no choices here.
    expect(request.body).toMatchObject({ model: 'model-a', store: false, stream: true, input: [{ role: 'developer', content: 'SYSTEM' }, { role: 'user' }, { role: 'assistant' }, { role: 'user' }] })
    for (const field of ['instructions', 'prompt_cache_options', 'prompt_cache_key', 'max_output_tokens']) expect(request.body).not.toHaveProperty(field)
    // Stored as what it is: a reply of the Responses API.
    expect(backend.api).toBe('openai-responses')
    expect(turn.usage).toMatchObject({ cacheRead: 8 })
    // A request that stands alone names no session, and each one asks for the token anew.
    await backend.send(send({ cache: { enabled: false, ttl: '30m' } }))
    expect(openai.asked[1].headers.has('session-id')).toBe(false)
    expect(openai.asked[1].headers.get('authorization')).toBe('Bearer TOKEN-2')
    expect(openai.asked[1].body).not.toHaveProperty('prompt_cache_options')
  })

  it('lists the models of the plan that are for choosing, by their names', async () => {
    const openai = openAi(() => new Response(JSON.stringify({ models: [{ slug: 'gpt-a', display_name: 'GPT A', visibility: 'list' }, { slug: 'gpt-hidden', display_name: 'Hidden', visibility: 'hide' }, { slug: 'gpt-b', visibility: 'list' }] }), { headers: { 'content-type': 'application/json' } }))
    expect(await chatGptBackend(makeChatGpt(async () => 'T', openai.fetch)).models()).toEqual([{ id: 'gpt-a', name: 'GPT A' }, { id: 'gpt-b', name: 'gpt-b' }])
    expect(openai.asked[0].url).toBe('https://api.openai.com/v1/models')
  })

  it('says in its own words that the plan is used up or the sign-in over, before a reply and in the middle of one', async () => {
    const refused = (status: number, error: unknown) => (): Response => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } })
    const failing = async (answer: () => Response): Promise<unknown> => chatGptBackend(makeChatGpt(async () => 'T', openAi(answer).fetch)).send(send()).catch((error: unknown) => error)
    const used = await failing(refused(429, { code: 'subscription_sharing_usage_limit_exceeded', message: 'limit' }))
    expect(used).toBeInstanceOf(Unsendable)
    expect((used as Error).message).toContain('用量已经用完')
    const over = await failing(refused(401, { code: 'invalid_token', message: 'no' }))
    expect(over).toMatchObject({ code: 'auth' })
    expect((over as Error).message).toContain('重新登录')
    // Any other error is the API's own.
    expect(await failing(refused(400, { code: 'invalid_parameter', message: 'bad field' }))).toBeInstanceOf(OpenAI.APIError)
    const midway = (await failing(() => stream([{ type: 'response.failed', response: { ...completed, status: 'failed', error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'limit' } } }]))) as { cause?: Error }
    expect(String(midway.cause?.message ?? (midway as Error).message)).toContain('用量已经用完')
  })

  it('has no backend to send with until it is signed in, no embedding and no count of tokens', async () => {
    const profile = { apiType: 'openai-chatgpt', urlMode: 'base', url: '' } as const
    // What is kept for it is never sent as a key.
    const out = makeBackend(profile, 'what-is-kept')
    await expect(out.send(send())).rejects.toMatchObject({ code: 'auth' })
    expect(out.api).toBe('openai-responses')
    const signedIn = makeBackend(profile, null, async () => 'T')
    expect(signedIn.count).toBeUndefined()
    expect(signedIn.embed).toBeUndefined()
  })
})
