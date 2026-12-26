import { describe, expect, it } from 'vitest'
import type { StoreLine } from '../shared/types'
import { classifyError } from './claude'
import { embedTexts, interactionRequest, listModels, makeGemini, streamInteraction, toCountContents, toInteractionInput, type GeminiArgs } from './gemini'
import { Stopped, readReply } from './replies'

let seq = 0
function line(raw: unknown, meta: Partial<StoreLine['meta']> = {}): StoreLine {
  return { id: `g${++seq}`, parent: null, at: '2026-12-21T10:00:00.000Z', meta: { lane: 'trunk', page: 1, ...meta }, raw }
}

const image = { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } }
const thought = { type: 'thought', signature: 'sig-1', summary: [{ type: 'text', text: 'pondering' }] }
const call = { type: 'function_call', id: 'call-1', name: 'view_page', arguments: { page: 2 } }
const said = (text: string): object => ({ type: 'model_output', content: [{ type: 'text', text }] })
const own = (steps: object[], status = 'completed'): unknown => ({ role: 'assistant', id: 'i1', model: 'gemini-x', status, steps })

/** A page, a reply that asks to see another page, the page handed back, the reply after that, and a question. */
const conversation = (): StoreLine[] => [
  line({ role: 'system', content: 'SYSTEM' }, { lane: 'system', page: null }),
  line({ role: 'user', content: [{ type: 'text', text: 'now' }, image, { type: 'text', text: '第 1 页' }] }),
  line(own([thought, call], 'requires_action'), { step: true, api_type: 'gemini-interactions' }),
  line({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call-1', content: [image, { type: 'text', text: '第 2 页的截图。' }] }] }, { step: true }),
  line(own([thought, said('讲解')]), { api_type: 'gemini-interactions' }),
  line({ role: 'user', content: '一个问题' }, { lane: 'branch' }),
]

describe('readReply', () => {
  it('reads an interaction: thoughts, text, calls and what was used', () => {
    const reply = readReply('gemini-interactions', {
      ...(own([thought, said('A'), call], 'requires_action') as object),
      usage: { total_input_tokens: 150, total_cached_tokens: 100, total_output_tokens: 20, total_thought_tokens: 22, total_tool_use_tokens: 5, total_tokens: 197 },
    })
    expect(reply).toMatchObject({
      thinking: 'pondering', text: 'A', calls: [{ id: 'call-1', name: 'view_page', input: { page: 2 } }], wantsTools: true, refused: false, cutOff: false, model: 'gemini-x',
      // What came from the cache is kept apart from the input, and thoughts are output.
      usage: { requests: 1, input: 55, output: 42, cacheRead: 100, cacheWrite5m: 0, cacheWrite1h: 0 },
    })
  })
  it('takes a reply that ran into a limit for cut off, without the call it ended with', () => {
    for (const status of ['incomplete', 'requires_continuation']) {
      expect(readReply('gemini-interactions', own([said('half'), call], status))).toMatchObject({ text: 'half', cutOff: true, calls: [], wantsTools: false })
    }
  })
  it('takes content the API would not answer for a refusal', () => {
    expect(readReply('gemini-interactions', { status: 'failed', errors: [{ code: 'safety', message: 'no' }], steps: [] }).refused).toBe(true)
    expect(readReply('gemini-interactions', { status: 'failed', errors: [{ code: 'api_error' }], steps: [] }).refused).toBe(false)
  })
  it('tells the searches and puts each source after the passage it backs, counted in bytes', () => {
    const text = '雅可比矩阵是偏导数。它很有用。'
    // "雅可比矩阵是偏导数。" is ten signs of three bytes each.
    const reply = readReply('gemini-interactions', own([
      { type: 'google_search_call', id: 's1', arguments: { queries: ['jacobian', '雅可比'] }, signature: 'x' },
      { type: 'google_search_result', call_id: 's1', result: [{ search_suggestions: '<div/>' }], signature: 'y' },
      { type: 'model_output', content: [{ type: 'text', text, annotations: [{ type: 'url_citation', url: 'https://example.com/j', title: 'J', start_index: 0, end_index: 30 }] }] },
    ]))
    expect(reply.web).toEqual([{ kind: 'search', detail: 'jacobian' }, { kind: 'search', detail: '雅可比' }])
    expect(reply.text).toBe('雅可比矩阵是偏导数。 ([example.com](https://example.com/j))它很有用。')
    expect(reply.sources).toEqual([{ title: 'J', url: 'https://example.com/j' }])
  })
  it('writes no source into a formula or a piece of code, and names one source once at a place', () => {
    const read = (text: string, ends: number[]): string =>
      readReply('gemini-interactions', own([
        { type: 'model_output', content: [{ type: 'text', text, annotations: ends.map((end_index) => ({ type: 'url_citation', url: 'https://example.com/j', title: 'J', start_index: 0, end_index })) }] },
      ])).text
    const link = ' ([example.com](https://example.com/j))'
    // On lines of its own: the links that fall into it go to the end of the sentence before it, as one.
    const matrix = 'The matrix:\n\n$$\\mathbf{J} = \\begin{bmatrix}\n\\frac{\\partial f_1}{\\partial x_1}\n\\end{bmatrix}$$\n\nIts rows.'
    expect(read(matrix, [matrix.indexOf('\\partial f_1') + 3, matrix.indexOf('\\partial x_1') + 5])).toBe(matrix.replace('The matrix:', () => 'The matrix:' + link))
    // Within a line: after it.
    expect(read('With $\\frac{a}{b}$ and `co de` here.', [9])).toBe('With $\\frac{a}{b}$' + link + ' and `co de` here.')
    expect(read('With $\\frac{a}{b}$ and `co de` here.', [26])).toBe('With $\\frac{a}{b}$ and `co de`' + link + ' here.')
    // Nothing before it: after it, as a paragraph between it and what follows.
    expect(read('$$x^2$$\nSo.', [4])).toBe('$$x^2$$\n\n([example.com](https://example.com/j))\n\nSo.')
    expect(read('$$x^2$$', [4])).toBe('$$x^2$$\n\n([example.com](https://example.com/j))')
    expect(read('$$x^2$$\n\nSo.', [4])).toBe('$$x^2$$\n\n([example.com](https://example.com/j))\n\nSo.')
    // At the end of a formula, and in plain text, a link stands where it was put.
    expect(read('With $x$ here.', [8])).toBe('With $x$' + link + ' here.')
    expect(read('Costs $5 here.', [10])).toBe('Costs $5 h' + link + 'ere.')
  })
})

describe('toInteractionInput', () => {
  it('gives its own replies back step for step, and the app\'s messages in the API\'s form', () => {
    const { system, input } = toInteractionInput(conversation())
    expect(system).toBe('SYSTEM')
    const picture = { type: 'image', data: 'AAAA', mime_type: 'image/jpeg' }
    expect(input).toEqual([
      { type: 'user_input', content: [{ type: 'text', text: 'now' }, picture, { type: 'text', text: '第 1 页' }] },
      thought, call,
      // The answer names the tool it answers, and holds the picture the tool returned.
      { type: 'function_result', name: 'view_page', call_id: 'call-1', result: [picture, { type: 'text', text: '第 2 页的截图。' }] },
      thought, said('讲解'),
      { type: 'user_input', content: [{ type: 'text', text: '一个问题' }] },
    ])
  })
  it('gives a reply another API wrote as its text and its calls, without its thinking', () => {
    const { input } = toInteractionInput([
      line({ role: 'user', content: 'p' }),
      line({ role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: 'hm', signature: 's' }, { type: 'text', text: '看看' }, { type: 'tool_use', id: 'c9', name: 'view_page', input: { page: 3 } }] }, { api_type: 'anthropic-messages' }),
      line({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c9', content: '好', is_error: true }] }),
    ])
    expect(input).toEqual([
      { type: 'user_input', content: [{ type: 'text', text: 'p' }] },
      said('看看'),
      { type: 'function_call', id: 'c9', name: 'view_page', arguments: { page: 3 } },
      { type: 'function_result', name: 'view_page', call_id: 'c9', result: [{ type: 'text', text: '好' }], is_error: true },
    ])
  })
  it('leaves out the call a reply that was cut off ended with', () => {
    const { input } = toInteractionInput([line(own([thought, said('half'), call], 'incomplete'), { api_type: 'gemini-interactions' })])
    expect(input).toEqual([thought, said('half')])
  })
})

const args = (over: Partial<GeminiArgs> = {}): GeminiArgs => ({
  model: 'gemini-x', effort: null, cache: { enabled: true, ttl: '5m' }, chain: conversation(), tools: [], signal: new AbortController().signal, onDelta: () => {}, ...over,
})

describe('toCountContents', () => {
  it('lays out all the model would read as messages: the system prompt and tools ahead, calls and thoughts as text', () => {
    const contents = toCountContents(args({ tools: [{ name: 'view_page', description: 'd', input_schema: { type: 'object' } }] }))
    expect(contents.map((c) => c.role)).toEqual(['user', 'model', 'user', 'model', 'user'])
    const [first, called, handed, answer, question] = contents.map((c) => c.parts)
    expect((first[0] as { text: string }).text).toMatch(/^SYSTEM\n\n\[\{"type":"function","name":"view_page"/)
    // The page follows in the same message: its picture, and what is written beside it.
    expect(first.slice(1)).toEqual([{ text: 'now' }, { inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }, { text: '第 1 页' }])
    expect(called).toEqual([{ text: 'pondering' }, { text: '{"name":"view_page","arguments":{"page":2}}' }])
    expect(handed).toEqual([{ inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }, { text: '第 2 页的截图。' }])
    expect(answer).toEqual([{ text: 'pondering' }, { text: '讲解' }])
    expect(question).toEqual([{ text: '一个问题' }])
  })
})

describe('interactionRequest', () => {
  it('keeps nothing on the other side, and names tools, effort and cache only where they are wanted', () => {
    expect(interactionRequest(args())).toMatchObject({ model: 'gemini-x', system_instruction: 'SYSTEM', store: false })
    expect(Object.keys(interactionRequest(args())).sort()).toEqual(['input', 'model', 'store', 'system_instruction'])
    const full = interactionRequest(args({
      effort: 'max', cache: { enabled: false, ttl: '5m' }, native: { search: true },
      tools: [{ name: 'view_page', description: 'd', input_schema: { type: 'object' } }],
    }))
    expect(full).toMatchObject({
      tools: [{ type: 'function', name: 'view_page', description: 'd', parameters: { type: 'object' } }, { type: 'google_search' }],
      // Gemini has no level above xhigh.
      generation_config: { thinking_level: 'xhigh', thinking_summaries: 'auto' },
      cache_control: { mode: 'off' },
    })
    expect(interactionRequest(args({ effort: 'low' }))['generation_config']).toEqual({ thinking_level: 'low', thinking_summaries: 'auto' })
  })
})

/** An endpoint that answers every request with `events` as a stream, or with `status` and `body`. */
function endpoint(events: object[], status = 200, body: object = {}) {
  const asked: Array<{ url: string; headers: Headers; body: Record<string, unknown> | null }> = []
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    const text = await request.text()
    asked.push({ url: request.url, headers: request.headers, body: text ? (JSON.parse(text) as Record<string, unknown>) : null })
    if (status !== 200) return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (request.method === 'GET') return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    const stream = events.map((event) => `event: ${(event as { event_type: string }).event_type}\ndata: ${JSON.stringify(event)}\n\n`).join('')
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }) as typeof fetch
  return { asked, fetcher }
}

const created = { event_type: 'interaction.created', interaction: { id: 'i9', status: 'in_progress', object: 'interaction', model: 'gemini-x' } }
const completed = (status = 'completed'): object => ({ event_type: 'interaction.completed', interaction: { id: 'i9', status, usage: { total_input_tokens: 10, total_output_tokens: 3 } } })
/** A thought, a search, a passage with its source, and a call, as the stream brings them. */
const told = [
  created,
  { event_type: 'step.start', index: 0, step: { type: 'thought' } },
  { event_type: 'step.delta', index: 0, delta: { type: 'thought_summary', content: { type: 'text', text: 'pon' } } },
  { event_type: 'step.delta', index: 0, delta: { type: 'thought_summary', content: { type: 'text', text: 'dering' } } },
  { event_type: 'step.delta', index: 0, delta: { type: 'thought_signature', signature: 'sig-1' } },
  { event_type: 'step.stop', index: 0 },
  { event_type: 'step.start', index: 1, step: { type: 'google_search_call', id: 's1', arguments: {} } },
  { event_type: 'step.delta', index: 1, delta: { type: 'google_search_call', arguments: { queries: ['q'] }, signature: 'x' } },
  { event_type: 'step.stop', index: 1 },
  { event_type: 'step.start', index: 2, step: { type: 'model_output' } },
  { event_type: 'step.delta', index: 2, delta: { type: 'text', text: 'Hel' } },
  { event_type: 'step.delta', index: 2, delta: { type: 'text', text: 'lo' } },
  { event_type: 'step.delta', index: 2, delta: { type: 'text_annotation_delta', annotations: [{ type: 'url_citation', url: 'https://example.com/a', start_index: 0, end_index: 5 }] } },
  { event_type: 'step.stop', index: 2 },
  { event_type: 'step.start', index: 3, step: { type: 'function_call', id: 'call-1', name: 'view_page', arguments: {} } },
  { event_type: 'step.delta', index: 3, delta: { type: 'arguments_delta', arguments: '{"pa' } },
  { event_type: 'step.delta', index: 3, delta: { type: 'arguments_delta', arguments: 'ge":2}' } },
  { event_type: 'step.stop', index: 3 },
]

describe('streamInteraction', () => {
  it('asks the official endpoint with the key, and puts the reply together from the stream', async () => {
    const { asked, fetcher } = endpoint([...told, completed('requires_action')])
    const deltas: unknown[] = []
    const { raw, reply } = await streamInteraction(makeGemini({ urlMode: 'base', url: '' }, 'KEY', fetcher), args({ onDelta: (d) => deltas.push(d) }))
    expect(asked).toHaveLength(1)
    expect(asked[0].url).toBe('https://generativelanguage.googleapis.com/v1/interactions')
    expect(asked[0].headers.get('x-goog-api-key')).toBe('KEY')
    expect(asked[0].body).toMatchObject({ model: 'gemini-x', stream: true, store: false, system_instruction: 'SYSTEM' })
    // The SDK's own option is not something the API is told.
    expect(asked[0].body).not.toHaveProperty('automatic_continuation')
    expect(raw).toMatchObject({
      role: 'assistant', id: 'i9', model: 'gemini-x', status: 'requires_action',
      steps: [
        { type: 'thought', signature: 'sig-1', summary: [{ type: 'text', text: 'pondering' }] },
        { type: 'google_search_call', id: 's1', arguments: { queries: ['q'] }, signature: 'x' },
        { type: 'model_output', content: [{ type: 'text', text: 'Hello', annotations: [{ type: 'url_citation', url: 'https://example.com/a' }] }] },
        { type: 'function_call', id: 'call-1', name: 'view_page', arguments: { page: 2 } },
      ],
    })
    expect(reply).toMatchObject({ thinking: 'pondering', text: 'Hello ([example.com](https://example.com/a))', calls: [{ id: 'call-1', name: 'view_page', input: { page: 2 } }], wantsTools: true, usage: { input: 10, output: 3 } })
    expect(deltas).toEqual([
      { kind: 'thinking', delta: 'pon' }, { kind: 'thinking', delta: 'dering' },
      { kind: 'action', action: { kind: 'search', detail: 'q' } },
      { kind: 'text', delta: 'Hel' }, { kind: 'text', delta: 'lo' },
    ])
  })
  it('takes the steps the API gives at the end over the ones it put together', async () => {
    const final = { event_type: 'interaction.completed', interaction: { id: 'i9', status: 'completed', steps: [said('whole')] } }
    const { fetcher } = endpoint([created, { event_type: 'step.start', index: 0, step: { type: 'model_output' } }, { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'wh' } }, final])
    expect((await streamInteraction(makeGemini({ urlMode: 'base', url: '' }, 'KEY', fetcher), args())).reply.text).toBe('whole')
  })
  it('sends to the address a profile gives', async () => {
    const base = endpoint([created, completed()])
    await streamInteraction(makeGemini({ urlMode: 'base', url: 'https://proxy.example/g/v1beta/' }, 'KEY', base.fetcher), args())
    expect(base.asked[0].url).toBe('https://proxy.example/g/v1beta/interactions')
    const full = endpoint([created, completed()])
    await streamInteraction(makeGemini({ urlMode: 'full', url: 'https://proxy.example/exactly/this' }, 'KEY', full.fetcher), args())
    expect(full.asked[0].url).toBe('https://proxy.example/exactly/this')
  })
  it('keeps what had come of a reply that broke off: the text, and thoughts only with what followed them', async () => {
    const { fetcher } = endpoint(told.slice(0, 12))
    const error = await streamInteraction(makeGemini({ urlMode: 'base', url: '' }, 'KEY', fetcher), args()).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Stopped)
    expect((error as Stopped).partial).toMatchObject({
      role: 'assistant', id: 'i9',
      steps: [{ type: 'thought', signature: 'sig-1' }, { type: 'google_search_call' }, { type: 'model_output', content: [{ type: 'text', text: 'Hello' }] }],
    })
    // Nothing but a thought: nothing to keep.
    const early = endpoint(told.slice(0, 6))
    const nothing = await streamInteraction(makeGemini({ urlMode: 'base', url: '' }, 'KEY', early.fetcher), args()).catch((e: unknown) => e)
    expect(nothing).not.toBeInstanceOf(Stopped)
    expect(classifyError(nothing).message).toContain('没有正常结束')
  })
  it('says what the API said when it refuses a request, or fails in the middle of one', async () => {
    const refused = endpoint([], 400, { error: { code: 'invalid_request', message: 'bad thinking_level' } })
    const error = await streamInteraction(makeGemini({ urlMode: 'base', url: '' }, 'KEY', refused.fetcher), args()).catch((e: unknown) => e)
    expect(classifyError(error)).toEqual({ code: 'error', message: expect.stringMatching(/400.*bad thinking_level/) })
    const key = endpoint([], 401, { error: { code: 'authentication', message: 'API key not valid' } })
    expect(classifyError(await streamInteraction(makeGemini({ urlMode: 'base', url: '' }, 'KEY', key.fetcher), args()).catch((e: unknown) => e)).code).toBe('auth')
    const midway = endpoint([created, { event_type: 'error', error: { code: 'gateway_timeout', message: 'took too long' } }])
    expect(classifyError(await streamInteraction(makeGemini({ urlMode: 'base', url: '' }, 'KEY', midway.fetcher), args()).catch((e: unknown) => e)).message).toContain('took too long')
  })
  it('says that the network failed when the address could not be reached', async () => {
    const down = (async () => { throw new TypeError('fetch failed') }) as typeof fetch
    const error = await streamInteraction(makeGemini({ urlMode: 'base', url: '' }, 'KEY', down), args()).catch((e: unknown) => e)
    expect(classifyError(error).message).toContain('网络连接失败')
    // The SDK tries a few times before it gives up.
  }, 60_000)
})

describe('listModels', () => {
  it('lists the models that write text, by their ids', async () => {
    const { asked, fetcher } = endpoint([], 200, {
      models: [
        { name: 'models/gemini-b', displayName: 'Gemini B', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/embed-1', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
        { name: 'models/gemini-a', supportedGenerationMethods: ['generateContent', 'countTokens'] },
      ],
    })
    expect(await listModels(makeGemini({ urlMode: 'base', url: '' }, 'KEY', fetcher))).toEqual([{ id: 'gemini-a', name: 'gemini-a' }, { id: 'gemini-b', name: 'Gemini B' }])
    expect(asked[0].url).toContain('https://generativelanguage.googleapis.com/v1/models')
  })
})

describe('embedding with Gemini', () => {
  it('lists the models that turn text into vectors when asked for those', async () => {
    const { fetcher } = endpoint([], 200, {
      models: [
        { name: 'models/gemini-b', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/embed-1', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
      ],
    })
    expect(await listModels(makeGemini({ urlMode: 'base', url: '' }, 'KEY', fetcher), 'embedding')).toEqual([{ id: 'embed-1', name: 'Embedding' }])
  })

  it('gives one vector for each text, in their order', async () => {
    const asked: Array<{ url: string; body: { requests?: Array<{ content?: { parts?: Array<{ text?: string }> } }> } }> = []
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      asked.push({ url: request.url, body: JSON.parse(await request.text()) })
      return new Response(JSON.stringify({ embeddings: [{ values: [1, 0] }, { values: [0, 1] }] }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    const vectors = await embedTexts(makeGemini({ urlMode: 'base', url: '' }, 'KEY', fetcher), 'embed-1', ['a', 'b'], new AbortController().signal)
    expect(vectors).toEqual([[1, 0], [0, 1]])
    expect(asked).toHaveLength(1)
    expect(asked[0].url).toContain('models/embed-1:batchEmbedContents')
    expect(asked[0].body.requests?.map((r) => r.content?.parts?.[0]?.text)).toEqual(['a', 'b'])
  })
})
