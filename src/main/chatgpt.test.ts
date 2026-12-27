import { createSign, generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { Account, planProblem, readConnection, revoke, signIn, verifyIdToken, writeConnection, type Connection } from './chatgpt'
import { Unsendable } from './replies'

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }
const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')

/** An ID token as OpenAI signs it, with `claims` over the usual ones. */
function idToken(claims: Record<string, unknown> = {}, key = privateKey): string {
  const signed = `${part({ alg: 'RS256', kid: 'k1' })}.${part({ iss: 'https://auth.openai.com', aud: 'oaiapp_1', sub: 'user-1', email: 'reader@example.com', exp: Math.floor(Date.now() / 1000) + 600, ...claims })}`
  return `${signed}.${createSign('RSA-SHA256').update(signed).sign(key).toString('base64url')}`
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** OpenAI's sign-in, standing in for the real one. `token`: what the token endpoint answers a request with. */
function openAi(token: (fields: URLSearchParams) => Response): { fetch: typeof fetch; asked: Array<{ url: string; fields: URLSearchParams }> } {
  const asked: Array<{ url: string; fields: URLSearchParams }> = []
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/.well-known/openid-configuration')) {
      return json({ issuer: 'https://auth.openai.com', authorization_endpoint: 'https://auth.openai.com/api/accounts/authorize', token_endpoint: 'https://auth.openai.com/api/accounts/oauth/token', jwks_uri: 'https://auth.openai.com/jwks', revocation_endpoint: 'https://auth.openai.com/revoke' })
    }
    if (url.endsWith('/jwks')) return json({ keys: [jwk] })
    const fields = new URLSearchParams(String(init?.body ?? ''))
    asked.push({ url, fields })
    return url.endsWith('/revoke') ? new Response(null, { status: 200 }) : token(fields)
  }) as typeof fetch
  return { fetch: fetcher, asked }
}

/** The browser: goes to the sign-in page and comes back to the app with what `answer` adds to the address. */
const browser = (answer: (asked: URLSearchParams) => Record<string, string>, seen: URLSearchParams[] = []) => (url: string): void => {
  const asked = new URL(url).searchParams
  seen.push(asked)
  void fetch(`${asked.get('redirect_uri')}?${new URLSearchParams({ state: asked.get('state') ?? '', ...answer(asked) })}`)
}

const granted = { access_token: 'ACCESS', refresh_token: 'REFRESH', token_type: 'Bearer', expires_in: 3600, scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct' }
const signal = (): AbortSignal => new AbortController().signal

describe('signing in to ChatGPT', () => {
  it('registers the app, exchanges the code and keeps who signed in', async () => {
    const seen: URLSearchParams[] = []
    let nonce = ''
    const openai = openAi(() => json({ ...granted, id_token: idToken({ nonce }) }))
    const connection = await signIn({
      host: 'urn:uuid:host',
      signal: signal(),
      fetch: openai.fetch,
      open: browser((asked) => ((nonce = asked.get('nonce') ?? ''), { code: 'CODE', client_id: 'oaiapp_1' }), seen),
    })
    expect(Object.fromEntries(seen[0])).toMatchObject({
      client_id: 'dynamic_agent_client', agent_name_hint: 'Digital Tutor', ext_agent_host_id: 'urn:uuid:host', response_type: 'code',
      resource: 'https://api.openai.com/v1', code_challenge_method: 'S256', scope: expect.stringContaining('chatgpt.tokens.use.direct'),
    })
    expect(seen[0].get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/)
    // The code is exchanged under the id the app was given, with the address the browser came back to.
    expect(Object.fromEntries(openai.asked[0].fields)).toMatchObject({ grant_type: 'authorization_code', client_id: 'oaiapp_1', code: 'CODE', redirect_uri: seen[0].get('redirect_uri'), resource: 'https://api.openai.com/v1' })
    expect(openai.asked[0].fields.get('code_verifier')).toBeTruthy()
    expect(connection).toMatchObject({ client: 'oaiapp_1', subject: 'user-1', email: 'reader@example.com', access: 'ACCESS', refresh: 'REFRESH' })
    expect(connection.expiresAt).toBeGreaterThan(Date.now() + 3_500_000)
    expect(readConnection(writeConnection(connection))).toEqual(connection)
  })

  it('signs in again under the id it has, and not as another account', async () => {
    const seen: URLSearchParams[] = []
    let nonce = ''
    const openai = openAi(() => json({ ...granted, id_token: idToken({ nonce, sub: 'someone-else' }) }))
    const again = signIn({
      host: 'urn:uuid:host', signal: signal(), fetch: openai.fetch, previous: { client: 'oaiapp_1', subject: 'user-1', email: 'reader@example.com' },
      // A later sign-in may come back without the id.
      open: browser((asked) => ((nonce = asked.get('nonce') ?? ''), { code: 'CODE' }), seen),
    })
    await expect(again).rejects.toThrow('另一个 ChatGPT 账号')
    expect(seen[0].get('client_id')).toBe('oaiapp_1')
    expect(seen[0].has('agent_name_hint')).toBe(false)
    expect(seen[0].get('login_hint')).toBe('reader@example.com')
  })

  it('comes to nothing when the reader does not agree, the tokens are refused, or the plan is not among what was granted', async () => {
    const openai = openAi(() => json({ error: 'invalid_grant' }, 400))
    await expect(signIn({ host: 'h', signal: signal(), fetch: openai.fetch, open: browser(() => ({ error: 'access_denied' })) })).rejects.toThrow('没有在授权页同意')
    expect(openai.asked).toEqual([])
    await expect(signIn({ host: 'h', signal: signal(), fetch: openai.fetch, open: browser(() => ({ code: 'C', client_id: 'oaiapp_1' })) })).rejects.toThrow('invalid_grant')
    let nonce = ''
    const identityOnly = openAi(() => json({ ...granted, scope: 'openid profile email', id_token: idToken({ nonce }) }))
    await expect(signIn({ host: 'h', signal: signal(), fetch: identityOnly.fetch, open: browser((asked) => ((nonce = asked.get('nonce') ?? ''), { code: 'C', client_id: 'oaiapp_1' })) })).rejects.toThrow('套餐额度的许可')
  })

  it('does not take an answer that is not to the sign-in it began, and can be given up', async () => {
    const aborter = new AbortController()
    const openai = openAi(() => json(granted))
    const waiting = signIn({
      host: 'h', signal: aborter.signal, fetch: openai.fetch,
      open: async (url) => {
        const redirect = new URL(url).searchParams.get('redirect_uri')
        expect((await fetch(`${redirect}?state=another&code=X&client_id=oaiapp_9`)).status).toBe(404)
        aborter.abort()
      },
    })
    await expect(waiting).rejects.toThrow('已取消登录')
    expect(openai.asked).toEqual([])
  })
})

describe('an ID token', () => {
  const { fetch: fetcher } = openAi(() => json({}))
  const check = (token: string, nonce?: string): Promise<unknown> => verifyIdToken(token, 'oaiapp_1', 'https://auth.openai.com/jwks', fetcher, nonce)

  it('is taken when OpenAI signed it for this app and this sign-in', async () => {
    expect(await check(idToken({ nonce: 'n' }), 'n')).toEqual({ subject: 'user-1', email: 'reader@example.com' })
  })

  it('is refused when it is signed by another, for another app, from elsewhere, run out, or of another sign-in', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    const wrong = [idToken({}, other), idToken({ aud: 'oaiapp_2' }), idToken({ iss: 'https://example.com' }), idToken({ exp: Math.floor(Date.now() / 1000) - 60 }), idToken({ sub: '' })]
    for (const token of wrong) await expect(check(token)).rejects.toThrow('无法确认')
    await expect(check(idToken({ nonce: 'a' }), 'b')).rejects.toThrow('无法确认')
    await expect(check('not.a.token')).rejects.toThrow('无法确认')
  })
})

describe('the sign-in of a profile', () => {
  const connection = (left: number): Connection => ({ client: 'oaiapp_1', subject: 'user-1', email: 'reader@example.com', access: 'OLD', refresh: 'R1', expiresAt: Date.now() + left })

  it('hands out its token as long as it lasts', async () => {
    const openai = openAi(() => json(granted))
    expect(await new Account(connection(3_600_000), () => {}, openai.fetch).token()).toBe('OLD')
    expect(openai.asked).toEqual([])
  })

  it('renews it once when it is about to run out, and keeps what came back', async () => {
    const kept: Connection[] = []
    const openai = openAi(() => json({ access_token: 'NEW', refresh_token: 'R2', token_type: 'Bearer', expires_in: 3600 }))
    const account = new Account(connection(60_000), (next) => void kept.push(next), openai.fetch)
    expect(await Promise.all([account.token(), account.token()])).toEqual(['NEW', 'NEW'])
    expect(openai.asked.map((request) => Object.fromEntries(request.fields))).toEqual([{ grant_type: 'refresh_token', client_id: 'oaiapp_1', refresh_token: 'R1', resource: 'https://api.openai.com/v1' }])
    expect(kept).toEqual([expect.objectContaining({ access: 'NEW', refresh: 'R2', subject: 'user-1', email: 'reader@example.com' })])
    expect(account.current.refresh).toBe('R2')
    // The next one goes on from the new token.
    expect(await account.token()).toBe('NEW')
    expect(openai.asked).toHaveLength(1)
  })

  it('says the sign-in is over when it will not be renewed', async () => {
    const openai = openAi(() => json({ error: 'refresh_token_reused' }, 400))
    const failed = await new Account(connection(60_000), () => {}, openai.fetch).token().catch((error: unknown) => error)
    expect(failed).toBeInstanceOf(Unsendable)
    expect((failed as Unsendable).code).toBe('auth')
  })

  it('goes on with the token it has when it cannot be renewed just now, until that has run out', async () => {
    const down = (async (input: string | URL | Request) => {
      throw new TypeError(`fetch failed: ${String(input)}`)
    }) as typeof fetch
    expect(await new Account(connection(60_000), () => {}, down).token()).toBe('OLD')
    await expect(new Account(connection(-1), () => {}, down).token()).rejects.toThrow('fetch failed')
  })

  it('is ended at OpenAI with the token that renews it', async () => {
    const openai = openAi(() => json({}))
    expect(await revoke(connection(0), openai.fetch)).toBe(true)
    expect(Object.fromEntries(openai.asked[0].fields)).toEqual({ token: 'R1', token_type_hint: 'refresh_token', client_id: 'oaiapp_1' })
  })
})

describe('what is kept for a profile', () => {
  it('is read as a sign-in only when it is one', () => {
    for (const secret of [null, '', 'sk-a-key', '{"client":"oaiapp_1"}', '{not json']) expect(readConnection(secret)).toBeNull()
  })
})

describe('the errors of a plan', () => {
  it('are told in words of the app, and others left as they are', () => {
    expect(planProblem('subscription_sharing_usage_limit_exceeded')).toContain('https://chatgpt.com/settings/usage')
    expect(planProblem('subscription_sharing_user_not_eligible')).toBeTruthy()
    expect(planProblem('rate_limit_exceeded')).toBeNull()
    expect(planProblem(undefined)).toBeNull()
  })
})
