import { describe, expect, it } from 'vitest'
import type { StoreLine } from '../shared/types'
import { toDisplay } from './claude'
import { readReply } from './replies'
import { sourcesIn } from './sources'

const line = (id: string, raw: unknown, api?: StoreLine['meta']['api_type']): StoreLine =>
  ({ id, parent: null, at: '2026-12-14T00:00:00Z', meta: { lane: 'branch', page: 1, ...(api ? { api_type: api } : {}) }, raw }) as StoreLine

describe('the sources of a search that counts their places in signs', () => {
  it('are put where they belong after an emoji, which the string counts as two', () => {
    // As DeepSeek's own search gave it (2027-01): the places end with the sentences, counted with an emoji as one.
    const text = '🚗 One. 🤖 Two.'
    const annotations = [
      { type: 'url_citation', url: 'https://a.example/x', title: 'A', start_index: 0, end_index: 5 },
      { type: 'url_citation', url: 'https://b.example/y', title: 'B', start_index: 7, end_index: 12 },
    ]
    const message = { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations }] }
    const step = { type: 'web_search_call', id: 's', status: 'completed', action: { type: 'search', queries: ['q'] } }
    const own = readReply('openai-responses', { role: 'assistant', output: [{ ...step, kind: 'deep_search' }, message] }).text
    expect(own).toBe('🚗 One ([a.example](https://a.example/x)). 🤖 Two ([b.example](https://b.example/y)).')
    // OpenAI's own search has no such steps, and its places are taken as they are.
    const plain = readReply('openai-responses', { role: 'assistant', output: [step, message] }).text
    expect(plain).toBe('🚗 On ([a.example](https://a.example/x))e. 🤖 T ([b.example](https://b.example/y))wo.')
  })
})

describe("the API's own web tools", () => {
  const message = {
    role: 'assistant',
    stop_reason: 'end_turn',
    content: [
      { type: 'server_tool_use', id: 'srv1', name: 'web_search', input: { query: 'adam optimizer' } },
      { type: 'web_search_tool_result', tool_use_id: 'srv1', content: [{ type: 'web_search_result', url: 'https://www.a.example/p', title: 'A', encrypted_content: 'x' }] },
      { type: 'server_tool_use', id: 'srv2', name: 'web_fetch', input: { url: 'https://b.example/q' } },
      { type: 'text', text: 'Adam 用动量。', citations: [
        { type: 'web_search_result_location', url: 'https://www.a.example/p', title: 'A', cited_text: '…', encrypted_index: 'i' },
        { type: 'web_search_result_location', url: 'https://www.a.example/p', title: 'A', cited_text: '…', encrypted_index: 'j' },
      ] },
      { type: 'text', text: '没有来源的一句。' },
    ],
  }

  it('reads what Anthropic searched and read, and puts each source after the passage it backs', () => {
    const reply = readReply('anthropic-messages', message)
    expect(reply.web).toEqual([{ kind: 'search', detail: 'adam optimizer' }, { kind: 'fetch', detail: 'https://b.example/q' }])
    expect(reply.text).toBe('Adam 用动量。 ([a.example](https://www.a.example/p))没有来源的一句。')
    expect(reply.sources).toContainEqual({ title: 'A', url: 'https://www.a.example/p', quotes: ['…'] })
    // Searching on the API's side is not a call for the app to answer.
    expect(reply.calls).toEqual([])
    expect(reply.wantsTools).toBe(false)
    expect(reply.paused).toBe(false)
    expect(readReply('anthropic-messages', { ...message, stop_reason: 'pause_turn' }).paused).toBe(true)
  })

  it('shows the searches of a reply that has no steps', () => {
    const view = toDisplay(line('a', message))
    expect(view.actions).toEqual([{ kind: 'search', detail: 'adam optimizer' }, { kind: 'fetch', detail: 'https://b.example/q' }])
  })

  it('reads what the Responses API searched, and adds a link only where the text has none', () => {
    const text = 'Adam 用动量 ([a.example](https://a.example/p))。RMSProp 也是。'
    const response = {
      role: 'assistant',
      output: [
        { type: 'web_search_call', id: 'ws1', status: 'completed', action: { type: 'search', query: 'adam' } },
        { type: 'web_search_call', id: 'ws2', status: 'completed', action: { type: 'search', queries: ['rmsprop', 'momentum'] } },
        { type: 'web_search_call', id: 'ws3', status: 'completed', action: { type: 'open_page', url: 'https://a.example/p' } },
        { type: 'message', content: [{ type: 'output_text', text, annotations: [
          { type: 'url_citation', start_index: 9, end_index: 43, url: 'https://a.example/p', title: 'A' },
          { type: 'url_citation', start_index: 44, end_index: 55, url: 'https://b.example/r', title: 'B' },
        ] }] },
      ],
    }
    const reply = readReply('openai-responses', response)
    expect(reply.web).toEqual([
      { kind: 'search', detail: 'adam' }, { kind: 'search', detail: 'rmsprop' }, { kind: 'search', detail: 'momentum' }, { kind: 'fetch', detail: 'https://a.example/p' },
    ])
    expect(reply.text).toBe(`${text} ([b.example](https://b.example/r))`)
    expect(reply.sources).toEqual([{ title: 'A', url: 'https://a.example/p' }, { title: 'B', url: 'https://b.example/r' }])
    // Endpoints that cite nothing (Kimi) can still say what the search came across.
    const found = { output: [{ type: 'web_search_call', id: 'w', action: { type: 'search', query: 'q', sources: [{ type: 'url', url: 'https://c.example/', title: 'C' }] } }] }
    expect(readReply('openai-responses', found).sources).toEqual([{ title: 'C', url: 'https://c.example/' }])
    expect(reply.wantsTools).toBe(false)
  })
})

describe('a reply that thinks, speaks, searches, thinks and speaks', () => {
  // The shape DeepSeek answers with through the Responses API.
  const response = {
    role: 'assistant',
    output: [
      { type: 'reasoning', summary: [], content: [{ type: 'reasoning_text', text: 'T1' }] },
      { type: 'message', content: [{ type: 'output_text', text: '可以，我来搜一下。' }] },
      { type: 'web_search_call', id: 'call_00_X', status: 'completed', action: { type: 'search', queries: ['今日新闻', 'news today', 'ws_call_id=call_00_X'] } },
      { type: 'reasoning', summary: [], content: [{ type: 'reasoning_text', text: 'T2' }] },
      { type: 'message', content: [{ type: 'output_text', text: '搜到了。' }] },
    ],
  }

  it('shows the thinking and the searches in the order they happened', () => {
    const view = toDisplay(line('a', response, 'openai-responses'))
    const searches = [{ kind: 'search', detail: '今日新闻' }, { kind: 'search', detail: 'news today' }]
    expect(view.parts).toEqual([{ thinking: 'T1' }, { text: '可以，我来搜一下。' }, { actions: searches }, { thinking: 'T2' }, { text: '搜到了。' }])
    // The call's own id, which DeepSeek lists as a query, is not something that was searched for.
    expect(view.actions).toEqual(searches)
  })

  it('keeps what was said before and after the search as separate paragraphs', () => {
    expect(readReply('openai-responses', response).text).toBe('可以，我来搜一下。\n\n搜到了。')
    const message = { role: 'assistant', stop_reason: 'end_turn', content: [
      { type: 'text', text: '我来搜一下。' },
      { type: 'server_tool_use', id: 's', name: 'web_search', input: { query: 'q' } },
      { type: 'text', text: '搜到了' },
      { type: 'text', text: '两条。' },
    ] }
    expect(readReply('anthropic-messages', message).text).toBe('我来搜一下。\n\n搜到了两条。')
  })
})

describe('the web tools under their earlier names', () => {
  it('still finds the sources of a search and of a page that was read', () => {
    const chain = [
      line('a', { role: 'assistant', stop_reason: 'tool_use', content: [
        { type: 'tool_use', id: 'c1', name: 'search_web', input: { query: 'q' } },
        { type: 'tool_use', id: 'c2', name: 'fetch_url', input: { url: 'https://p.example' } },
      ] }),
      line('b', { role: 'user', content: [
        { type: 'tool_result', tool_use_id: 'c1', content: 'One\nURL: https://one.example\nsnippet' },
        { type: 'tool_result', tool_use_id: 'c2', content: 'URL: https://p.example\n\ntext' },
      ] }),
      line('c', { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'c3', name: 'web_search', input: { query: 'q2' } }] }),
      line('d', { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c3', content: 'Three\nURL: https://three.example\nsnippet' }] }),
    ]
    expect(sourcesIn(chain).map((s) => s.title)).toEqual(['One', 'https://p.example', 'Three'])
    expect(toDisplay(chain[2], [chain[0], chain[1]]).actions).toEqual([{ kind: 'search', detail: 'q' }, { kind: 'fetch', detail: 'https://p.example' }])
  })
})
