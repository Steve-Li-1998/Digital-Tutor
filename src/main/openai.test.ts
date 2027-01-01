import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { describe, expect, it } from 'vitest'
import type { StoreLine } from '../shared/types'
import { anthropicBackend, openAiBackend, type Backend, type SendArgs } from './backend'
import { toRequest } from './claude'
import { CITATIONS } from './config'
import { gatherDetails, responseCacheOptions, streamChat, streamResponse, toChatMessages, toResponseInput } from './openai'
import { readReply } from './replies'
import { Session, type RunConfig } from './session'
import { loadStore, storePathFor } from './store'

let seq = 0
function line(raw: unknown, meta: Partial<StoreLine['meta']> = {}): StoreLine {
  return { id: `l${++seq}`, parent: null, at: '2026-12-13T10:00:00.000Z', meta: { lane: 'trunk', page: 1, ...meta }, raw }
}

const image = { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } }

/** A reply as each API returns it, saying `text` and, when `call` is given, asking for a page. */
const written = {
  'anthropic-messages': (text: string, call?: string): unknown => ({
    role: 'assistant',
    model: 'claude-x',
    stop_reason: call ? 'tool_use' : 'end_turn',
    content: [
      { type: 'thinking', thinking: 'hm', signature: 'sig' },
      { type: 'text', text },
      ...(call ? [{ type: 'tool_use', id: call, name: 'view_page', input: { page: 2 } }] : []),
    ],
    usage: { input_tokens: 5, output_tokens: 2, cache_read_input_tokens: 100, cache_creation_input_tokens: 30, cache_creation: { ephemeral_1h_input_tokens: 10 } },
  }),
  'openai-chat-completions': (text: string, call?: string): unknown => ({
    role: 'assistant',
    object: 'chat.completion',
    model: 'gpt-x',
    choices: [
      {
        index: 0,
        finish_reason: call ? 'tool_calls' : 'stop',
        message: {
          role: 'assistant',
          content: text,
          reasoning_content: 'pondering',
          ...(call ? { tool_calls: [{ id: call, type: 'function', function: { name: 'view_page', arguments: '{"page":2}' } }] } : {}),
        },
      },
    ],
    usage: { prompt_tokens: 150, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 100, cache_write_tokens: 30 }, cost: 0.002 },
  }),
  'openai-responses': (text: string, call?: string): unknown => ({
    role: 'assistant',
    object: 'response',
    model: 'gpt-x',
    output: [
      { type: 'reasoning', id: 'rs_1', summary: [{ type: 'summary_text', text: 'first' }, { type: 'summary_text', text: 'second' }], encrypted_content: 'sealed' },
      { type: 'message', id: 'msg_1', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] },
      ...(call ? [{ type: 'function_call', id: 'fc_1', call_id: call, name: 'view_page', arguments: '{"page":2}' }] : []),
    ],
    usage: { input_tokens: 150, output_tokens: 20, input_tokens_details: { cached_tokens: 100, cache_write_tokens: 30 } },
  }),
}

describe('readReply', () => {
  it('reads the same things out of a reply, whichever API wrote it', () => {
    expect(readReply('anthropic-messages', written['anthropic-messages']('A', 'c1'))).toMatchObject({
      thinking: 'hm', text: 'A', calls: [{ id: 'c1', name: 'view_page', input: { page: 2 } }], wantsTools: true, refused: false, model: 'claude-x',
      usage: { requests: 1, input: 5, output: 2, cacheRead: 100, cacheWrite5m: 20, cacheWrite1h: 10 },
    })
    // OpenAI counts what came from the cache as input; here it is kept apart.
    expect(readReply('openai-chat-completions', written['openai-chat-completions']('B', 'c2'))).toMatchObject({
      thinking: 'pondering', text: 'B', calls: [{ id: 'c2', name: 'view_page', input: { page: 2 } }], wantsTools: true, model: 'gpt-x',
      usage: { requests: 1, input: 20, output: 20, cacheRead: 100, cacheWrite5m: 30, cacheWrite1h: 0, reportedCost: 0.002 },
    })
    expect(readReply('openai-responses', written['openai-responses']('C', 'c3'))).toMatchObject({
      thinking: 'first\n\nsecond', text: 'C', calls: [{ id: 'c3', name: 'view_page', input: { page: 2 } }], wantsTools: true,
      usage: { requests: 1, input: 20, output: 20, cacheRead: 100 },
    })
    expect(readReply('openai-chat-completions', written['openai-chat-completions']('B'))).toMatchObject({ calls: [], wantsTools: false })
  })

  it('shows the reasoning itself where a Responses provider gives that and no summary', () => {
    // As DeepSeek returns it: an empty summary, the reasoning as the item's content.
    const item = { type: 'reasoning', id: 'rs', summary: [], content: [{ type: 'reasoning_text', text: '逐步推导' }], encrypted_content: 'x' }
    expect(readReply('openai-responses', { output: [item, { type: 'message', content: [{ type: 'output_text', text: '答' }] }] })).toMatchObject({ thinking: '逐步推导', text: '答' })
    // A summary, where there is one, is what is shown.
    const both = { ...item, summary: [{ type: 'summary_text', text: '摘要' }] }
    expect(readReply('openai-responses', { output: [both] }).thinking).toBe('摘要')
  })

  it('tells a refusal, and takes arguments that are not JSON as none', () => {
    expect(readReply('openai-chat-completions', { choices: [{ finish_reason: 'stop', message: { content: null, refusal: 'no' } }] }).refused).toBe(true)
    expect(readReply('openai-chat-completions', { choices: [{ finish_reason: 'content_filter', message: { content: '' } }] }).refused).toBe(true)
    expect(readReply('openai-responses', { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }).refused).toBe(true)
    const broken = { choices: [{ message: { tool_calls: [{ id: 'c', function: { name: 'notes', arguments: '{"action":' } }] } }] }
    expect(readReply('openai-chat-completions', broken).calls).toEqual([{ id: 'c', name: 'notes', input: {} }])
  })
})

/** A page, a reply that asks to see another page, the page handed back, and the reply after that. */
function conversation(api: keyof typeof written, model = 'gpt-x'): StoreLine[] {
  const by = { profile: 'P', model }
  // A reply stored before other APIs were supported has no mark, and is Anthropic's.
  const mark = api === 'anthropic-messages' ? {} : { api_type: api }
  return [
    line({ role: 'system', content: 'SYSTEM' }, { lane: 'system', page: null }),
    line({ role: 'user', content: [{ type: 'text', text: '<current_time>now</current_time>' }, image, { type: 'text', text: '第 1 页' }] }),
    line(written[api]('我看看第 2 页', 'call-1'), { step: true, by, ...mark }),
    line({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call-1', content: [image, { type: 'text', text: '第 2 页的截图。' }] }] }, { step: true }),
    line(written[api]('讲解'), { by, ...mark }),
    line({ role: 'user', content: '一个问题' }, { lane: 'branch' }),
  ]
}

describe('toChatMessages', () => {
  it('gives a conversation written by Anthropic to Chat Completions without its thinking', () => {
    const messages = toChatMessages(conversation('anthropic-messages'), 'gpt-x')
    expect(messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'user', 'assistant', 'user'])
    expect(messages[0]).toEqual({ role: 'system', content: 'SYSTEM' })
    expect(messages[1].content).toEqual([
      { type: 'text', text: '<current_time>now</current_time>' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
      { type: 'text', text: '第 1 页' },
    ])
    expect(messages[2]).toEqual({
      role: 'assistant',
      content: '我看看第 2 页',
      tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'view_page', arguments: '{"page":2}' } }],
    })
    // The tool's answer is text; the page it returned follows in a message of its own.
    expect(messages[3]).toEqual({ role: 'tool', tool_call_id: 'call-1', content: '第 2 页的截图。' })
    expect((messages[4].content as Array<{ type: string }>).map((p) => p.type)).toEqual(['text', 'image_url'])
    expect(messages[5]).toEqual({ role: 'assistant', content: '讲解' })
    expect(messages[6]).toEqual({ role: 'user', content: '一个问题' })
    expect(JSON.stringify(messages)).not.toContain('sig')
  })

  it('hands the reasoning a provider attached back to the model that wrote it, under the same name', () => {
    // DeepSeek refuses a request with tools when the earlier replies come back without it.
    const messages = toChatMessages(conversation('openai-chat-completions'), 'gpt-x')
    expect(messages[2]).toEqual({
      role: 'assistant',
      content: '我看看第 2 页',
      reasoning_content: 'pondering',
      tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'view_page', arguments: '{"page":2}' } }],
    })
    expect(messages[5]).toEqual({ role: 'assistant', content: '讲解', reasoning_content: 'pondering' })
    // Some providers call it `reasoning`.
    const renamed = conversation('openai-chat-completions')
    const message = (renamed[4].raw as { choices: Array<{ message: Record<string, unknown> }> }).choices[0].message
    message.reasoning = message.reasoning_content
    delete message.reasoning_content
    expect(toChatMessages(renamed, 'gpt-x')[5]).toEqual({ role: 'assistant', content: '讲解', reasoning: 'pondering' })
  })

  it('leaves that reasoning out for another model', () => {
    expect(JSON.stringify(toChatMessages(conversation('openai-chat-completions'), 'another-model'))).not.toContain('pondering')
  })

  it('hands the pieces of reasoning OpenRouter gave back as they came, in place of the text', () => {
    const details = [{ type: 'reasoning.text', text: 'pondering', signature: 'sig', index: 0 }, { type: 'reasoning.encrypted', data: 'sealed', index: 1 }]
    const lines = conversation('openai-chat-completions')
    const message = (lines[2].raw as { choices: Array<{ message: Record<string, unknown> }> }).choices[0].message
    message.reasoning = message.reasoning_content
    delete message.reasoning_content
    message.reasoning_details = details
    expect(toChatMessages(lines, 'gpt-x')[2]).toEqual({
      role: 'assistant',
      content: '我看看第 2 页',
      reasoning_details: details,
      tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'view_page', arguments: '{"page":2}' } }],
    })
    expect(JSON.stringify(toChatMessages(lines, 'another-model'))).not.toContain('sealed')
  })
})

describe('the pieces of reasoning in a stream of Chat Completions', () => {
  it('puts the parts of each piece together again', () => {
    const gathered: Array<Record<string, unknown>> = []
    gatherDetails(gathered, [{ type: 'reasoning.text', text: 'Let me ', signature: null, id: null, format: 'anthropic-claude-v1', index: 0 }])
    gatherDetails(gathered, [{ type: 'reasoning.text', text: 'think.', index: 0 }])
    gatherDetails(gathered, [{ type: 'reasoning.text', signature: 'si', index: 0 }])
    gatherDetails(gathered, [{ type: 'reasoning.text', signature: 'g', index: 0 }, { type: 'reasoning.encrypted', data: 'sea', id: 'rs_1', index: 1 }])
    gatherDetails(gathered, [{ type: 'reasoning.encrypted', data: 'led', index: 1 }])
    gatherDetails(gathered, undefined)
    expect(gathered).toEqual([
      { type: 'reasoning.text', text: 'Let me think.', signature: 'sig', id: null, format: 'anthropic-claude-v1', index: 0 },
      { type: 'reasoning.encrypted', data: 'sealed', id: 'rs_1', index: 1 },
    ])
    // Without an index a part continues the last piece of its type.
    const bare: Array<Record<string, unknown>> = []
    gatherDetails(bare, [{ type: 'reasoning.summary', summary: 'a' }])
    gatherDetails(bare, [{ type: 'reasoning.summary', summary: 'b' }, { type: 'reasoning.encrypted', data: 'x' }])
    expect(bare).toEqual([{ type: 'reasoning.summary', summary: 'ab' }, { type: 'reasoning.encrypted', data: 'x' }])
  })

  const chunk = (delta: object, finish_reason: string | null = null): object => ({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason }] })
  const streaming = (events: object[]) => async (): Promise<Response> =>
    new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
  const asked = (onDelta: (delta: { kind: string; delta?: string }) => void) => ({
    model: 'm', effort: null, cache: { enabled: false, ttl: '5m' as const }, tools: [], signal: new AbortController().signal, onDelta: onDelta as never,
    chain: [line({ role: 'user', content: 'Q' }, { lane: 'branch' })],
  })

  it('keeps them with the reply, and shows the reasoning once', async () => {
    const events = [
      chunk({ reasoning: 'Let me ', reasoning_details: [{ type: 'reasoning.text', text: 'Let me ', index: 0 }] }),
      chunk({ reasoning: 'think.', reasoning_details: [{ type: 'reasoning.text', text: 'think.', index: 0 }] }),
      chunk({ reasoning_details: [{ type: 'reasoning.text', signature: 'sig', index: 0 }] }),
      chunk({ content: 'A' }, 'stop'),
      { id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } },
    ]
    const shown: string[] = []
    const client = new OpenAI({ apiKey: 'k', maxRetries: 0, fetch: streaming(events) as never })
    const { raw, reply } = await streamChat(client, asked((d) => { if (d.kind === 'thinking') shown.push(d.delta ?? '') }))
    expect((raw as { choices: Array<{ message: object }> }).choices[0].message).toEqual({
      role: 'assistant', content: 'A', reasoning: 'Let me think.', reasoning_details: [{ type: 'reasoning.text', text: 'Let me think.', signature: 'sig', index: 0 }],
    })
    expect(shown).toEqual(['Let me ', 'think.'])
    expect(reply.thinking).toBe('Let me think.')
  })

  it('shows the reasoning from the pieces where it comes in no other form', async () => {
    const events = [
      chunk({ reasoning_details: [{ type: 'reasoning.summary', summary: 'In short.', index: 0 }, { type: 'reasoning.encrypted', data: 'sealed', index: 1 }] }),
      chunk({ content: 'A' }, 'stop'),
    ]
    const shown: string[] = []
    const client = new OpenAI({ apiKey: 'k', maxRetries: 0, fetch: streaming(events) as never })
    const { reply } = await streamChat(client, asked((d) => { if (d.kind === 'thinking') shown.push(d.delta ?? '') }))
    expect(shown).toEqual(['In short.'])
    expect(reply.thinking).toBe('In short.')
  })
})

describe('toResponseInput', () => {
  it('sends its own items back as they came, reasoning included, to the model that wrote them', () => {
    const { instructions, input } = toResponseInput(conversation('openai-responses'), 'gpt-x')
    expect(instructions).toBe('SYSTEM')
    const kinds = input.map((item) => ('type' in item && item.type !== 'message' ? item.type : (item as { role: string }).role))
    expect(kinds).toEqual(['user', 'reasoning', 'assistant', 'function_call', 'function_call_output', 'reasoning', 'assistant', 'user'])
    expect(input[1]).toMatchObject({ type: 'reasoning', encrypted_content: 'sealed' })
    expect(input[0]).toEqual({
      role: 'user',
      content: [
        { type: 'input_text', text: '<current_time>now</current_time>' },
        { type: 'input_image', image_url: 'data:image/jpeg;base64,AAAA', detail: 'auto' },
        { type: 'input_text', text: '第 1 页' },
      ],
    })
    // A page handed back keeps its picture: this API takes images in a tool's answer.
    expect(input[4]).toEqual({
      type: 'function_call_output',
      call_id: 'call-1',
      output: [{ type: 'input_image', image_url: 'data:image/jpeg;base64,AAAA', detail: 'auto' }, { type: 'input_text', text: '第 2 页的截图。' }],
    })
  })

  it('leaves the reasoning out for another model, and takes replies of other APIs as text and calls', () => {
    const other = toResponseInput(conversation('openai-responses'), 'gpt-y').input
    expect(other.some((item) => 'type' in item && item.type === 'reasoning')).toBe(false)
    const foreign = toResponseInput(conversation('anthropic-messages'), 'gpt-x').input
    expect(foreign[1]).toEqual({ role: 'assistant', content: '我看看第 2 页' })
    expect(foreign[2]).toEqual({ type: 'function_call', call_id: 'call-1', name: 'view_page', arguments: '{"page":2}' })
    expect(foreign[4]).toEqual({ role: 'assistant', content: '讲解' })
  })
})

describe('responseCacheOptions', () => {
  it('sends nothing for the short lifetime, asks for 12 hours for the long one, and names no cache point when off', () => {
    expect(responseCacheOptions({ enabled: true, ttl: '30m' })).toEqual({})
    expect(responseCacheOptions({ enabled: true, ttl: '12h' })).toEqual({ prompt_cache_options: { ttl: '12h' } })
    expect(responseCacheOptions({ enabled: false, ttl: '12h' })).toEqual({ prompt_cache_options: { mode: 'explicit' } })
  })
})

describe('toRequest', () => {
  it('gives a conversation written through an OpenAI API to Anthropic as text and tool calls', () => {
    for (const api of ['openai-chat-completions', 'openai-responses'] as const) {
      const { system, messages } = toRequest(conversation(api))
      expect(system).toBe('SYSTEM')
      expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user'])
      expect(messages[1].content).toEqual([
        { type: 'text', text: '我看看第 2 页' },
        { type: 'tool_use', id: 'call-1', name: 'view_page', input: { page: 2 } },
      ])
      // What the app wrote goes as it is stored.
      expect(messages[2].content).toEqual([{ type: 'tool_result', tool_use_id: 'call-1', content: [image, { type: 'text', text: '第 2 页的截图。' }] }])
      expect(messages[3].content).toEqual([{ type: 'text', text: '讲解' }])
    }
  })

  it('still passes what Anthropic wrote back untouched', () => {
    const chain = conversation('anthropic-messages')
    expect(toRequest(chain).messages[1].content).toBe((chain[2].raw as { content: unknown }).content)
  })

  it("gives a reply that used the API's own web tools as text once those tools are not offered", async () => {
    const content = [
      { type: 'thinking', thinking: 'hm', signature: 'sig' },
      { type: 'server_tool_use', id: 's', name: 'web_search', input: { query: 'q' } },
      { type: 'web_search_tool_result', tool_use_id: 's', content: [{ type: 'web_search_result', url: 'https://a.example/p', title: 'A', encrypted_content: 'x' }] },
      { type: 'text', text: '结果', citations: [{ type: 'web_search_result_location', url: 'https://a.example/p', title: 'A', cited_text: '…', encrypted_index: 'i' }] },
      { type: 'tool_use', id: 'c', name: 'view_page', input: { page: 2 } },
    ]
    const chain = [line({ role: 'user', content: 'Q' }), line({ role: 'assistant', stop_reason: 'tool_use', content }, { api_type: 'anthropic-messages' })]
    const stored = structuredClone(chain)
    const asText = [{ type: 'text', text: '结果 ([a.example](https://a.example/p))' }, { type: 'tool_use', id: 'c', name: 'view_page', input: { page: 2 } }]
    // What is really sent, with what the profile offers now.
    const sent = async (native: { search: boolean; fetch: boolean }): Promise<unknown> => {
      let request: { messages: Array<{ content: unknown }> } | undefined
      const stream = (params: typeof request): unknown => {
        request = params
        return { async *[Symbol.asyncIterator]() {}, finalMessage: async () => ({ role: 'assistant', content: [] }) }
      }
      await anthropicBackend({ messages: { stream } } as unknown as Anthropic).send({
        model: 'm', effort: null, cache: { enabled: false, ttl: '5m' }, chain, tools: [], native,
        dropStaleThinking: false, signal: new AbortController().signal, onDelta: () => {},
      })
      return request?.messages[1].content
    }
    expect(await sent({ search: false, fetch: true })).toEqual(asText)
    // Offered (again): the reply goes back as it was written.
    expect(await sent({ search: true, fetch: false })).toEqual(content)
    expect(chain).toEqual(stored)
  })
})

describe('a session that changes API on the way', () => {
  const config = (): RunConfig => ({
    profile: 'P', model: 'm', effort: null, systemPrompt: 'SYSTEM', pagePrompt: 'page {page}', cache: { enabled: true, ttl: '5m' },
    summary: { enabled: false, every: 30, keep: 0 }, web: { search: null, fetch: null },
  })
  /** A stand-in for an OpenAI backend: answers with the next scripted reply and records what it was asked. */
  const scripted = (api: 'openai-chat-completions' | 'openai-responses', script: unknown[], seen: SendArgs[]): Backend => ({
    api,
    async send(args) {
      seen.push(args)
      const raw = script.shift()
      const reply = readReply(api, raw)
      return { raw, calls: reply.wantsTools ? reply.calls : [], paused: reply.paused, refused: reply.refused, usage: reply.usage }
    },
    models: async () => [],
  })

  it('stores each reply as its API returned it and hands the whole conversation to the next API', async () => {
    const pdf = join(mkdtempSync(join(tmpdir(), 'tutor-openai-')), 'lecture.pdf')
    writeFileSync(pdf, 'not really a pdf')
    const used: Array<[string, number]> = []
    const { session } = Session.open(pdf, config, (model, usage) => used.push([model, usage.cacheRead]), async () => 'PAGE2')
    const sent: SendArgs[] = []
    // Page 1 through Chat Completions: the model looks at page 2 first.
    const chat = scripted('openai-chat-completions', [written['openai-chat-completions']('看一下', 'call-1'), written['openai-chat-completions']('E1')], sent)
    const first = await session.generatePage(chat, { page: 1, total: 3, imageBase64: 'img1' }, () => {})
    expect(first).toMatchObject({ ok: true, value: { text: '看一下\n\nE1', thinking: 'pondering\n\npondering', actions: [{ kind: 'page', detail: '2' }] } })
    expect(toChatMessages(sent[1].chain, 'm').map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'user'])
    expect(used).toEqual([['m', 100], ['m', 100]])

    // Page 2 through the Responses API, page 3 through Anthropic: each gets everything before it.
    const responses = scripted('openai-responses', [written['openai-responses']('E2')], sent)
    expect((await session.generatePage(responses, { page: 2, total: 3, imageBase64: 'img2' }, () => {})).ok).toBe(true)
    expect(toResponseInput(sent[2].chain, 'm').input.filter((i) => 'role' in i && i.role === 'assistant')).toEqual([
      { role: 'assistant', content: '看一下' },
      { role: 'assistant', content: 'E1' },
    ])
    const asked: Array<{ messages: Array<{ role: string; content: unknown }> }> = []
    const claude = anthropicBackend({
      messages: {
        stream(params: { messages: Array<{ role: string; content: unknown }> }) {
          asked.push(structuredClone(params))
          return {
            async *[Symbol.asyncIterator]() {},
            finalMessage: async () => written['anthropic-messages']('E3'),
          }
        },
      },
    } as unknown as Anthropic)
    expect((await session.generatePage(claude, { page: 3, total: 3, imageBase64: 'img3' }, () => {})).ok).toBe(true)
    expect(asked[0].messages.filter((m) => m.role === 'assistant').map((m) => m.content)).toEqual([
      [{ type: 'text', text: '看一下' }, { type: 'tool_use', id: 'call-1', name: 'view_page', input: { page: 2 } }],
      [{ type: 'text', text: 'E1' }],
      [{ type: 'text', text: 'E2' }],
    ])

    // In the file every reply says which API's shape it has; and it reads back the same.
    const marks = loadStore(storePathFor(pdf)).lines.filter((l) => (l.raw as { role: string } | null)?.role === 'assistant').map((l) => l.meta.api_type)
    expect(marks).toEqual(['openai-chat-completions', 'openai-chat-completions', 'openai-responses', 'anthropic-messages'])
    const again = Session.open(pdf, config).result.state.trunk
    expect(again.map((p) => p.text)).toEqual(['看一下\n\nE1', 'E2', 'E3'])
    expect(again[1].thinking).toBe('first\n\nsecond')
  })
})

describe('the pages a search came across', () => {
  const args = (over: object = {}) => ({
    model: 'm', effort: null, cache: { enabled: false, ttl: '5m' as const }, chain: [], tools: [], native: { search: true, fetch: false },
    signal: new AbortController().signal, onDelta: () => {}, ...over,
  })
  const done = { output: [{ type: 'message', content: [{ type: 'output_text', text: 'A' }] }] }
  const endpoint = (refuses: boolean, status = 400) => {
    const asked: Array<string[] | undefined> = []
    const client = {
      responses: {
        async create(params: { include?: string[] }) {
          asked.push(params.include)
          if (refuses && params.include?.includes('web_search_call.action.sources')) throw Object.assign(new Error('unknown include'), { status })
          return (async function* () { yield { type: 'response.completed', response: done } })()
        },
      },
    } as unknown as OpenAI
    return { client, asked }
  }

  it('are asked for with the search, and only then', async () => {
    const { client, asked } = endpoint(false)
    await streamResponse(client, args() as never)
    await streamResponse(client, args({ native: { search: false, fetch: false } }) as never)
    await streamResponse(client, args({ effort: 'high' }) as never)
    expect(asked).toEqual([['web_search_call.action.sources'], undefined, ['reasoning.encrypted_content', 'web_search_call.action.sources']])
  })

  it('are not asked for again where that is refused; other errors are passed on', async () => {
    const { client, asked } = endpoint(true)
    expect((await streamResponse(client, args() as never)).reply.text).toBe('A')
    await streamResponse(client, args() as never)
    expect(asked).toEqual([['web_search_call.action.sources'], undefined, undefined])
    await expect(streamResponse(endpoint(true, 401).client, args() as never)).rejects.toThrow('unknown include')
  })

  it('are announced with the search, before the answer', async () => {
    const item = { type: 'web_search_call', id: 'w', status: 'completed', action: { type: 'search', query: 'q' } }
    const create = async () => (async function* () {
      yield { type: 'response.output_item.done', item }
      yield { type: 'response.output_text.delta', delta: 'A' }
      yield { type: 'response.completed', response: done }
    })()
    const deltas: unknown[] = []
    await streamResponse({ responses: { create } } as unknown as OpenAI, args({ onDelta: (d: unknown) => deltas.push(d) }) as never)
    expect(deltas).toEqual([{ kind: 'action', action: { kind: 'search', detail: 'q' } }, { kind: 'text', delta: 'A' }])
  })

  it('keep the answer of a reply that ends with nothing in it, its items having come before', async () => {
    const search = { type: 'web_search_call', id: 'w', status: 'completed', action: { type: 'search', query: 'q' } }
    const message = { type: 'message', id: 'm', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'ANSWER', annotations: [] }] }
    const create = async () => (async function* () {
      yield { type: 'response.output_item.done', item: search }
      yield { type: 'response.output_item.added', item: { ...message, content: [] } }
      yield { type: 'response.output_text.delta', delta: 'ANSWER' }
      yield { type: 'response.output_item.done', item: message }
      yield { type: 'response.completed', response: { id: 'r', status: 'completed', output: [], usage: { input_tokens: 5, output_tokens: 2 } } }
    })()
    const { raw, reply } = await streamResponse({ responses: { create } } as unknown as OpenAI, args() as never)
    expect((raw as { output: unknown[] }).output).toEqual([search, message])
    expect(reply.text).toBe('ANSWER')
    expect(reply.web).toEqual([{ kind: 'search', detail: 'q' }])
  })

  it('are to be cited in brackets, where the endpoint is not OpenAI itself', async () => {
    const told = async (baseURL: string, over: object = {}): Promise<string | undefined> => {
      let instructions: string | undefined
      const create = async (params: { instructions?: string }) => {
        instructions = params.instructions
        return (async function* () { yield { type: 'response.completed', response: done } })()
      }
      await streamResponse({ baseURL, responses: { create } } as unknown as OpenAI, args({ chain: [line({ role: 'system', content: 'SYSTEM' })], ...over }) as never)
      return instructions
    }
    expect(await told('https://api.moonshot.cn/v1')).toBe(`SYSTEM\n\n${CITATIONS}`)
    expect(await told('https://api.openai.com/v1')).toBe('SYSTEM')
    // Whoever is not OpenAI, known by name or not.
    expect(await told('https://api.example.com/v1')).toBe(`SYSTEM\n\n${CITATIONS}`)
    expect(await told('https://api.moonshot.cn/v1', { native: { search: false, fetch: false } })).toBe('SYSTEM')
  })

  it('keep a message that was broken off as it came, and send it to Kimi alone as a complete one', async () => {
    const seen: Array<{ input: unknown[] }> = []
    const create = async (body: { input: unknown[] }) => (async function* () {
      seen.push(body)
      yield { type: 'response.output_item.added', item: { type: 'message', id: 'm', role: 'assistant', status: 'in_progress', content: [] } }
      yield { type: 'response.output_text.delta', delta: 'HALF' }
      throw new Error('cut')
    })()
    const failed = (await streamResponse({ responses: { create } } as unknown as OpenAI, args() as never).catch((error: unknown) => error)) as { partial: { output: unknown[] } }
    const old = { type: 'message', id: 'm', role: 'assistant', status: 'in_progress', content: [{ type: 'output_text', text: 'HALF', annotations: [] }] }
    expect(failed.partial.output).toEqual([old])
    const cut = { ...old, id: 'n', status: 'incomplete' }
    const line = { id: 'a', parent: null, at: '', meta: { lane: 'branch' as const, page: 1, api_type: 'openai-responses' as const }, raw: { role: 'assistant', output: [old, cut] } }
    for (const baseURL of ['https://api.openai.com/v1', 'https://api.moonshot.cn/v1', 'https://api.moonshot.ai/v1', 'https://notmoonshot.ai/v1'])
      await streamResponse({ baseURL, responses: { create } } as unknown as OpenAI, args({ chain: [line] }) as never).catch(() => null)
    expect(seen.slice(1).map((body) => (body.input as Array<{ status: string }>).map((item) => item.status))).toEqual([
      ['in_progress', 'incomplete'], ['completed', 'completed'], ['completed', 'completed'], ['in_progress', 'incomplete'],
    ])
    expect(old.status).toBe('in_progress')
  })

  it('are made with the search a model of DeepSeek takes, whose own steps go back to DeepSeek alone', async () => {
    // A step as DeepSeek's own search gave it (2027-01).
    const step = { type: 'web_search_call', id: 'srvtoolu_ds_00_1', status: 'completed', kind: 'deep_search', action: { type: 'search', queries: ['q'], sources: [{ type: 'url', url: 'https://a.example/', title: 'A', snippet: 's' }] } }
    const answer = { type: 'message', id: 'm', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'ANSWER', annotations: [{ type: 'url_citation', url: 'https://a.example/', title: 'A', start_index: 0, end_index: 6 }] }] }
    const said = { id: 'a', parent: null, at: '', meta: { lane: 'branch' as const, page: 1, api_type: 'openai-responses' as const }, raw: { role: 'assistant', output: [step, answer] } }
    const reply = readReply('openai-responses', said.raw)
    expect(reply.web).toEqual([{ kind: 'search', detail: 'q' }])
    expect(reply.sources).toEqual([{ url: 'https://a.example/', title: 'A' }])
    const sent = async (baseURL: string, model: string) => {
      let body: { instructions?: string; input: unknown[]; tools: Array<{ type: string }> } | undefined
      const create = async (params: typeof body) => {
        body = params
        return (async function* () { yield { type: 'response.completed', response: done } })()
      }
      await streamResponse({ baseURL, responses: { create } } as unknown as OpenAI, args({ model, chain: [line({ role: 'system', content: 'SYSTEM' }), said] }) as never)
      return { told: body!.instructions, steps: body!.input.filter((item) => (item as { type?: string }).type === 'web_search_call'), search: body!.tools.at(-1)!.type }
    }
    // As they came, the pages found with them.
    expect(await sent('https://api.deepseek.com/v1', 'deepseek-flash')).toEqual({ told: 'SYSTEM', steps: [step], search: 'deepseek_web_search' })
    expect(await sent('https://api.deepseek.com/v1', 'deepseek-v4-pro')).toEqual({ told: `SYSTEM\n\n${CITATIONS}`, steps: [step], search: 'web_search' })
    expect(await sent('https://api.openai.com/v1', 'deepseek-flash')).toEqual({ told: 'SYSTEM', steps: [], search: 'web_search' })
    expect(await sent('https://api.moonshot.cn/v1', 'm')).toEqual({ told: `SYSTEM\n\n${CITATIONS}`, steps: [], search: 'web_search' })
  })

  it('stay in the file but are not sent back', () => {
    const action = { type: 'search', query: 'q', sources: [{ type: 'url', url: 'https://a.example/', title: 'A' }] }
    const raw = { role: 'assistant', output: [{ type: 'web_search_call', id: 'w', status: 'completed', action }] }
    const line = { id: 'a', parent: null, at: '', meta: { lane: 'branch' as const, page: 1, api_type: 'openai-responses' as const }, raw }
    expect(toResponseInput([line], 'm').input).toEqual([{ type: 'web_search_call', id: 'w', status: 'completed', action: { type: 'search', query: 'q' } }])
    expect(action.sources).toHaveLength(1)
  })
})

describe('what Anthropic does on its side', () => {
  it('is told while the reply is written: the search, then the passage with its source', async () => {
    const events = [
      { type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 's', name: 'web_search', input: {} } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"query":' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '"adam"}' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_delta', index: 1, delta: { type: 'citations_delta', citation: { type: 'web_search_result_location', url: 'https://a.example/p' } } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'T' } },
      { type: 'content_block_stop', index: 1 },
    ]
    const client = { messages: { stream: () => ({ async *[Symbol.asyncIterator]() { yield* events }, finalMessage: async () => written['anthropic-messages']('T') }) } }
    const deltas: unknown[] = []
    const chain = [line({ role: 'system', content: 'S' }), line({ role: 'user', content: [{ type: 'text', text: 'Q' }] })]
    await anthropicBackend(client as unknown as Anthropic).send({
      model: 'm', effort: null, cache: { enabled: false, ttl: '5m' }, chain, tools: [], native: { search: true, fetch: false },
      dropStaleThinking: false, signal: new AbortController().signal, onDelta: (d) => deltas.push(d),
    })
    expect(deltas).toEqual([
      { kind: 'action', action: { kind: 'search', detail: 'adam' } },
      { kind: 'text', delta: 'T' },
      { kind: 'text', delta: ' ([a.example](https://a.example/p))' },
    ])
  })
})

describe('the models an OpenAI endpoint lists', () => {
  const listing = (models: unknown[]): OpenAI =>
    ({
      models: {
        list: () => ({
          async *[Symbol.asyncIterator]() {
            yield* models
          },
        }),
      },
    }) as unknown as OpenAI

  it('have the name a gateway gives them, and their id where it gives none', async () => {
    const client = listing([
      // OpenAI itself says no more than the id.
      { id: 'gpt-x', object: 'model', created: 1, owned_by: 'openai' },
      // OpenRouter adds a name.
      { id: 'anthropic/claude-opus', name: 'Anthropic: Claude Opus' },
      { id: 'blank', name: '  ' },
      { id: 'odd', name: 7 },
    ])
    expect(await openAiBackend(client, 'openai-chat-completions').models()).toEqual([
      { id: 'anthropic/claude-opus', name: 'Anthropic: Claude Opus' },
      { id: 'blank', name: 'blank' },
      { id: 'gpt-x', name: 'gpt-x' },
      { id: 'odd', name: 'odd' },
    ])
  })
})

describe('embedding with an OpenAI endpoint', () => {
  it('asks for plain numbers and gives the vectors in the order of the texts', async () => {
    const asked: unknown[] = []
    const client = {
      embeddings: {
        create: async (body: unknown, options: unknown) => {
          asked.push(body, options)
          return { data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] }
        },
      },
    } as unknown as OpenAI
    const signal = new AbortController().signal
    expect(await openAiBackend(client, 'openai-chat-completions').embed?.('embed-x', ['a', 'b'], signal)).toEqual([[1, 0], [0, 1]])
    expect(asked).toEqual([{ model: 'embed-x', input: ['a', 'b'], encoding_format: 'float' }, { signal }])
  })
})
