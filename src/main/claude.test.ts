import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import { classifyError, errorForModel, makeClient, toDisplay } from './claude'
import { ApiFailure, Stopped, Unsendable } from './replies'
import { newLine } from './store'

interface Seen {
  path: string
  apiKey: string | undefined
  authorization: string | undefined
}

let server: Server
let origin = ''
const seen: Seen[] = []

beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      seen.push({
        path: req.url ?? '',
        apiKey: req.headers['x-api-key'] as string | undefined,
        authorization: req.headers.authorization,
      })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          id: 'm', type: 'message', role: 'assistant', model: 'x',
          content: [{ type: 'text', text: 'ok' }],
          stop_reason: 'end_turn', stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => new Promise<void>((resolve) => void server.close(() => resolve())))

const request = { model: 'x', max_tokens: 8, messages: [{ role: 'user' as const, content: 'hi' }] }

describe('makeClient', () => {
  it('appends /v1/messages to a base URL, with or without a trailing slash', async () => {
    seen.length = 0
    await makeClient({ urlMode: 'base', url: origin }, 'K1').messages.create(request)
    await makeClient({ urlMode: 'base', url: `${origin}/proxy/` }, 'K1').messages.create(request)
    expect(seen.map((s) => s.path)).toEqual(['/v1/messages', '/proxy/v1/messages'])
  })

  it('sends requests to exactly the full URL', async () => {
    seen.length = 0
    await makeClient({ urlMode: 'full', url: `${origin}/custom/endpoint?x=1` }, 'K2').messages.create(request)
    expect(seen[0].path).toBe('/custom/endpoint?x=1')
  })

  it('gives a custom address the key in both header styles', async () => {
    seen.length = 0
    await makeClient({ urlMode: 'base', url: origin }, 'K3').messages.create(request)
    expect(seen[0].apiKey).toBe('K3')
    expect(seen[0].authorization).toBe('Bearer K3')
  })

  it('sends a request when no key was saved: a server on this computer asks for none', async () => {
    const saved = { key: process.env['ANTHROPIC_API_KEY'], token: process.env['ANTHROPIC_AUTH_TOKEN'] }
    delete process.env['ANTHROPIC_API_KEY']
    delete process.env['ANTHROPIC_AUTH_TOKEN']
    try {
      seen.length = 0
      await makeClient({ urlMode: 'base', url: origin }, null).messages.create(request)
      expect(seen.map((s) => s.path)).toEqual(['/v1/messages'])
    } finally {
      if (saved.key !== undefined) process.env['ANTHROPIC_API_KEY'] = saved.key
      if (saved.token !== undefined) process.env['ANTHROPIC_AUTH_TOKEN'] = saved.token
    }
  })
})

describe('classifyError', () => {
  const apiError = (status: number, message: string) =>
    Anthropic.APIError.generate(status, { type: 'error', error: { type: 'x', message } }, undefined, new Headers())

  it('blames the key only when the API rejected it, and quotes what the API said', () => {
    expect(classifyError(apiError(401, 'invalid x-api-key'))).toEqual({ code: 'auth', message: '接口拒绝了这个密钥（401）：invalid x-api-key' })
  })
  it('does not blame the key for a permission, model or quota problem', () => {
    expect(classifyError(apiError(403, 'model not allowed'))).toMatchObject({ code: 'error', message: expect.stringContaining('403') })
    expect(classifyError(apiError(404, 'model: nope'))).toMatchObject({ code: 'error', message: expect.stringContaining('model: nope') })
    expect(classifyError(apiError(429, 'credit balance too low'))).toMatchObject({ code: 'error', message: expect.stringContaining('credit balance too low') })
    expect(classifyError(apiError(500, 'overloaded'))).toMatchObject({ code: 'error' })
  })
  it('does not call an unrelated SDK error a missing key', () => {
    expect(classifyError(new Anthropic.AnthropicError('stream ended unexpectedly'))).toEqual({ code: 'error', message: 'stream ended unexpectedly' })
  })
})

describe('errorForModel', () => {
  const apiError = (status: number, message: string) =>
    Anthropic.APIError.generate(status, { type: 'error', error: { type: 'x', message } }, undefined, new Headers())

  it('says in English what went wrong, with the words of the API, and without the advice the reader gets', () => {
    expect(errorForModel(apiError(401, 'invalid x-api-key'))).toBe('the endpoint answered with an error (HTTP 401): invalid x-api-key')
    expect(errorForModel(apiError(404, 'model: nope'))).toBe('the endpoint answered with an error (HTTP 404): model: nope')
    expect(errorForModel(new ApiFailure(429, 'slow down'))).toBe('the endpoint answered with an error (HTTP 429): slow down')
    expect(errorForModel(new TypeError('fetch failed'))).toBe('the connection failed')
    expect(errorForModel(new Stopped(null))).toBe('the request was cancelled')
    expect(errorForModel(new Stopped(null, new TypeError('terminated')))).toBe('the connection failed')
    // Written for the reader, in their language: not passed on.
    expect(errorForModel(new Unsendable('auth', '当前这组 API 配置没有可用的密钥。'))).toBe('the request could not be sent')
    expect(errorForModel(new Error('no such model'))).toBe('no such model')
  })
})

describe('toDisplay usage', () => {
  const reply = (usage: Record<string, unknown>) => newLine('p', 'branch', 1, { role: 'assistant', content: [{ type: 'text', text: 'A' }], usage })
  const tokens = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 30 }

  it('reads the token counts, splitting cache writes by how long they last', () => {
    const view = toDisplay(reply({ ...tokens, cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 20 } }))
    expect(view.usage).toEqual({ requests: 1, input: 10, output: 5, cacheRead: 100, cacheWrite5m: 10, cacheWrite1h: 20 })
  })
  it('passes on a cost the endpoint reported, and adds it up only when every request has one', () => {
    expect(toDisplay(reply({ ...tokens, cost: 0.0123 })).usage?.reportedCost).toBe(0.0123)
    expect(toDisplay(reply(tokens)).usage?.reportedCost).toBeUndefined()
    const step = (usage: Record<string, unknown>) => {
      const line = reply(usage)
      line.meta.step = true
      return line
    }
    expect(toDisplay(reply({ ...tokens, cost: 0.01 }), [step({ ...tokens, cost: 0.02 })]).usage).toMatchObject({ requests: 2, reportedCost: 0.03 })
    expect(toDisplay(reply({ ...tokens, cost: 0.01 }), [step(tokens)]).usage?.reportedCost).toBeUndefined()
  })
})
