import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { describe, expect, it } from 'vitest'
import { anthropicBackend, openAiBackend, type Backend, type SendArgs } from './backend'
import { classifyError, toDisplay, toRequest } from './claude'
import { toChatMessages, toResponseInput } from './openai'
import { Stopped, replyOf } from './replies'
import type { ApiType, StoreLine } from '../shared/types'

// What is left of a reply that is stopped half way, through the SDKs themselves: they differ in how they end.

const sending = (signal: AbortSignal, onDelta: SendArgs['onDelta']): SendArgs => ({
  model: 'm', effort: null, cache: { enabled: false, ttl: '5m' }, tools: [], native: { search: false, fetch: false }, dropStaleThinking: false,
  chain: [{ id: 'q', parent: null, at: '', meta: { lane: 'branch', page: 1 }, raw: { role: 'user', content: 'Q' } }],
  signal, onDelta,
})

/** An endpoint that sends these events and then nothing more, until the request is given up. */
const hanging = (events: object[]) => async (_url: unknown, init?: RequestInit): Promise<Response> => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder()
      for (const event of events) controller.enqueue(encoder.encode(`${'type' in event ? `event: ${String(event.type)}\n` : ''}data: ${JSON.stringify(event)}\n\n`))
      init?.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')))
    },
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

/** An endpoint that sends these events and then closes or breaks the connection. */
const ending = (events: object[], how: 'closes' | 'breaks') => async (): Promise<Response> => {
  const encoder = new TextEncoder()
  const sent = events.map((event) => encoder.encode(`${'type' in event ? `event: ${String(event.type)}\n` : ''}data: ${JSON.stringify(event)}\n\n`))
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = sent.shift()
      if (next) controller.enqueue(next)
      else if (how === 'closes') controller.close()
      else controller.error(new TypeError('terminated'))
    },
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

async function stopped(backend: Backend, after: string): Promise<unknown> {
  const aborter = new AbortController()
  const args = sending(aborter.signal, (d) => {
    if (d.kind === 'text' && d.delta === after) setTimeout(() => aborter.abort(), 5)
  })
  const error = await backend.send(args).then(() => null, (e: unknown) => e)
  expect(error).toBeInstanceOf(Stopped)
  return (error as Stopped).partial
}

describe('a reply that ran into the limit on its length', () => {
  const line = (api_type: ApiType, raw: object): StoreLine => ({ id: 'a', parent: null, at: '', meta: { lane: 'branch', page: 1, api_type, by: { profile: 'p', model: 'm' } }, raw: { role: 'assistant', ...raw } })
  const claude = (content: object[]): StoreLine => line('anthropic-messages', { stop_reason: 'max_tokens', content })
  const thinking = { type: 'thinking', thinking: 'hm', signature: 'sig' }
  const text = { type: 'text', text: 'half' }
  const chat = line('openai-chat-completions', { choices: [{ finish_reason: 'length', message: { content: 'half', tool_calls: [{ id: 'c', function: { name: 'view_page', arguments: '{"pa' } }] } }] })
  const call = { type: 'function_call', call_id: 'c', name: 'view_page', arguments: '{"pa' }
  const message = { type: 'message', id: 'msg', role: 'assistant', content: [{ type: 'output_text', text: 'half', annotations: [] }] }
  const responses = line('openai-responses', { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [message, { type: 'reasoning', id: 'rs' }, call] })

  it('says so, and asks for no tool', () => {
    for (const each of [claude([thinking, text, { type: 'tool_use', id: 'c', name: 'view_page', input: {} }]), chat, responses]) {
      expect(toDisplay(each)).toMatchObject({ text: 'half', cutOff: true })
      expect(replyOf(each)).toMatchObject({ calls: [], wantsTools: false })
    }
    expect(toDisplay(line('anthropic-messages', { stop_reason: 'end_turn', content: [text] }))).not.toHaveProperty('cutOff')
  })

  it('goes back without the call it left half done, to whichever API', () => {
    const cut = claude([thinking, text, { type: 'tool_use', id: 'c', name: 'view_page', input: {} }])
    expect(toRequest([cut]).messages).toEqual([{ role: 'assistant', content: [thinking, text] }])
    expect(toRequest([claude([thinking])]).messages).toEqual([{ role: 'assistant', content: [{ type: 'text', text: '(no content)' }] }])
    expect(toResponseInput([responses], 'm').input).toEqual([message])
    for (const each of [cut, chat, responses]) expect(toChatMessages([each], 'm')).toEqual([{ role: 'assistant', content: 'half' }])
    expect(toRequest([chat]).messages).toEqual([{ role: 'assistant', content: [text] }])
  })
})

describe('a reply stopped half way', () => {
  it('Anthropic: keeps finished thinking and the text, not the block begun after it', async () => {
    const events = [
      { type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, usage: { input_tokens: 5, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hm' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'half' } },
      { type: 'content_block_stop', index: 1 },
      { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'call', name: 'view_page', input: {} } },
      { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"pa' } },
    ]
    const client = new Anthropic({ apiKey: 'k', maxRetries: 0, fetch: hanging(events) as never })
    expect(await stopped(anthropicBackend(client), 'half')).toMatchObject({
      role: 'assistant', content: [{ type: 'thinking', thinking: 'hm', signature: 'sig' }, { type: 'text', text: 'half' }],
    })
  })

  it('Chat Completions: keeps the reasoning and the text, not a call that came half way', async () => {
    const chunk = (delta: object): object => ({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: null }] })
    const events = [chunk({ reasoning_content: 'hm', reasoning_details: [{ type: 'reasoning.text', text: 'hm', index: 0 }] }), chunk({ content: 'half' }), chunk({ tool_calls: [{ index: 0, id: 'call', function: { name: 'view_page', arguments: '{"pa' } }] })]
    const client = new OpenAI({ apiKey: 'k', maxRetries: 0, fetch: hanging(events) as never })
    const partial = await stopped(openAiBackend(client, 'openai-chat-completions'), 'half')
    expect(partial).toMatchObject({ role: 'assistant', choices: [{ message: { reasoning_content: 'hm', content: 'half' } }] })
    expect(JSON.stringify(partial)).not.toContain('tool_calls')
    // Nor the pieces of reasoning, which may lack their signature.
    expect(JSON.stringify(partial)).not.toContain('reasoning_details')
  })

  it('Responses: keeps finished items and the message being written', async () => {
    const reasoning = { type: 'reasoning', id: 'rs', summary: [], encrypted_content: 'sealed' }
    const events = [
      { type: 'response.created', response: { id: 'r', object: 'response', model: 'm', output: [] } },
      { type: 'response.output_item.done', output_index: 0, item: reasoning },
      { type: 'response.output_item.added', output_index: 1, item: { type: 'message', id: 'msg', role: 'assistant', status: 'in_progress', content: [] } },
      { type: 'response.output_text.delta', item_id: 'msg', output_index: 1, content_index: 0, delta: 'half' },
    ]
    const client = new OpenAI({ apiKey: 'k', maxRetries: 0, fetch: hanging(events) as never })
    expect(await stopped(openAiBackend(client, 'openai-responses'), 'half')).toMatchObject({
      role: 'assistant', model: 'm', output: [reasoning, { type: 'message', id: 'msg', content: [{ type: 'output_text', text: 'half' }] }],
    })
    // Reasoning alone cannot be sent back without what followed it.
    const only = new OpenAI({ apiKey: 'k', maxRetries: 0, fetch: hanging([...events.slice(0, 3), { ...events[3], delta: ' ' }]) as never })
    expect(await stopped(openAiBackend(only, 'openai-responses'), ' ')).toBeNull()
  })

  for (const how of ['closes', 'breaks'] as const) {
    it(`does not take a reply for finished when the connection ${how} in the middle of it`, async () => {
      const claude = [
        { type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, usage: { input_tokens: 5, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'half' } },
      ]
      const chat = [{ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content: 'half' }, finish_reason: null }] }]
      const responses = [
        { type: 'response.created', response: { id: 'r', object: 'response', model: 'm', output: [] } },
        { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'msg', role: 'assistant', status: 'in_progress', content: [] } },
        { type: 'response.output_text.delta', item_id: 'msg', output_index: 0, content_index: 0, delta: 'half' },
      ]
      const openai = (events: object[]): OpenAI => new OpenAI({ apiKey: 'k', maxRetries: 0, fetch: ending(events, how) as never })
      const backends = [
        anthropicBackend(new Anthropic({ apiKey: 'k', maxRetries: 0, fetch: ending(claude, how) as never })),
        openAiBackend(openai(chat), 'openai-chat-completions'),
        openAiBackend(openai(responses), 'openai-responses'),
      ]
      for (const backend of backends) {
        const error = await backend.send(sending(new AbortController().signal, () => {})).then(() => null, (e: unknown) => e)
        expect(error).toBeInstanceOf(Stopped)
        expect(classifyError(error).message).toMatch(/^(网络连接失败|接口的回复没有正常结束)/)
        expect(JSON.stringify((error as Stopped).partial)).toContain('half')
      }
    })
  }
})
