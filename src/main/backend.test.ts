import type Anthropic from '@anthropic-ai/sdk'
import type OpenAI from 'openai'
import { describe, expect, it } from 'vitest'
import type { StoreLine } from '../shared/types'
import { anthropicBackend, makeBackend, openAiBackend, type CountArgs } from './backend'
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
