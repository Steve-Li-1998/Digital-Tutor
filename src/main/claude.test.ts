import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeClient } from './claude'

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
})
