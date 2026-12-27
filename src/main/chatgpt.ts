import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto'
import { createServer } from 'node:http'
import { t } from './i18n'
import { Unsendable } from './replies'

// Sign in with ChatGPT, as OpenAI offers it to open-source apps: the reader signs in to their ChatGPT account
// in the browser and lets this app use their plan, and requests then go to the Responses API with a token in
// place of a key. The app is registered by the first sign-in itself: there is no client secret and nothing to
// apply for. Written from OpenAI's description of the flow
// (https://developers.openai.com/siwc/token-sharing-open-source), with nothing of its DevKit, whose licence
// allows no commercial use and so cannot go into this app.

const ISSUER = 'https://auth.openai.com'
/** What the tokens are asked for: the API the requests go to. */
export const CHATGPT_API = 'https://api.openai.com/v1'
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'
/** The permission to use the plan. A sign-in can succeed without it, and is then of no use here. */
const PLAN_SCOPE = 'chatgpt.tokens.use.direct'
const CALLBACK_PATH = '/auth/callback'
/** The port OpenAI's examples register with. Another is taken when it is in use, which later sign-ins may do. */
const CALLBACK_PORT = 1455
/** What the app is called in the list of connections of the reader's ChatGPT account. */
const APP_NAME = 'Digital Tutor'
/** Where the reader sees and limits how much of their plan the app uses. */
export const CHATGPT_USAGE_URL = 'https://chatgpt.com/settings/usage'
/** How long before a token runs out it is renewed. */
const RENEW_AHEAD_MS = 5 * 60_000
/** How long a sign-in is waited for in the browser. */
const SIGN_IN_TIMEOUT_MS = 10 * 60_000
const REQUEST_TIMEOUT_MS = 30_000

type Fetch = typeof fetch

/** A sign-in as it is kept in the credential store: who signed in, and the tokens that stand for them. */
export interface Connection {
  /** The id the app was registered under by this sign-in. */
  client: string
  /** Who signed in, as OpenAI names the account. */
  subject: string
  /** Their address, to show which account a profile is signed in to. */
  email: string
  access: string
  /** Used once: each renewal brings a new one. */
  refresh: string
  /** When the access token runs out, in milliseconds since 1970. */
  expiresAt: number
}

/** A sign-in read from the credential store. Null for anything else that is kept there, a key included. */
export function readConnection(secret: string | null): Connection | null {
  if (!secret?.startsWith('{')) return null
  try {
    const c = JSON.parse(secret) as Partial<Connection>
    const texts = [c.client, c.subject, c.access, c.refresh]
    if (!texts.every((v) => typeof v === 'string' && v) || typeof c.expiresAt !== 'number') return null
    return { client: c.client!, subject: c.subject!, email: typeof c.email === 'string' ? c.email : '', access: c.access!, refresh: c.refresh!, expiresAt: c.expiresAt }
  } catch {
    return null
  }
}

export const writeConnection = (connection: Connection): string => JSON.stringify(connection)

/** A name for this installation, which a sign-in has to give: made once and kept. */
export const newHostId = (): string => `urn:uuid:${randomUUID()}`

interface Provider {
  authorization_endpoint: string
  token_endpoint: string
  jwks_uri: string
  revocation_endpoint?: string
}

const timed = (signal?: AbortSignal): AbortSignal => {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

/** Where OpenAI says its sign-in is done. Every address has to be OpenAI's own. */
async function provider(fetcher: Fetch, signal?: AbortSignal): Promise<Provider> {
  const response = await fetcher(`${ISSUER}/.well-known/openid-configuration`, { signal: timed(signal) })
  const data = (await response.json().catch(() => null)) as (Provider & { issuer?: string }) | null
  const own = (url: unknown): boolean => typeof url === 'string' && URL.canParse(url) && new URL(url).origin === ISSUER
  if (!response.ok || !data || data.issuer !== ISSUER || !own(data.authorization_endpoint) || !own(data.token_endpoint) || !own(data.jwks_uri)) {
    throw new Error(t('无法确认 ChatGPT 的登录地址，请稍后再试。'))
  }
  return { ...data, revocation_endpoint: own(data.revocation_endpoint) ? data.revocation_endpoint : undefined }
}

/** What OpenAI said when it refused something of the sign-in: the name of the error, and its words if it gave any. */
class Refused extends Error {
  constructor(readonly code: string, readonly status: number, detail: string) {
    super(detail ? `${code}: ${detail}` : code)
  }
}

/** Asks the token endpoint for tokens: for the code of a sign-in, or for a token that renews them. */
async function tokens(at: string, fields: Record<string, string>, fetcher: Fetch, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const response = await fetcher(at, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(fields),
    signal: timed(signal),
  })
  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null
  if (!response.ok) {
    const code = typeof data?.error === 'string' ? data.error : `HTTP ${response.status}`
    throw new Refused(code, response.status, typeof data?.error_description === 'string' ? data.error_description : '')
  }
  if (!data) throw new Error(t('ChatGPT 返回的令牌无法读取，请重新登录。'))
  return data
}

const decode = (part: string): Record<string, unknown> => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>

/**
 * Checks that an ID token is OpenAI's own, made for this app and not run out, and answers with who it names.
 * `nonce`: what the sign-in it answers was started with; left out for the token of a renewal, which has none.
 */
export async function verifyIdToken(idToken: string, client: string, jwksUri: string, fetcher: Fetch, nonce?: string, now: number = Date.now()): Promise<{ subject: string; email: string }> {
  const invalid = (): Error => new Error(t('无法确认 ChatGPT 返回的身份，请重新登录。'))
  const [head, body, signature] = idToken.split('.')
  if (!head || !body || !signature) throw invalid()
  let header: Record<string, unknown>
  let claims: Record<string, unknown>
  try {
    header = decode(head)
    claims = decode(body)
  } catch {
    throw invalid()
  }
  if (header.alg !== 'RS256') throw invalid()
  const response = await fetcher(jwksUri, { signal: timed() })
  const keys = ((await response.json().catch(() => null)) as { keys?: Array<Record<string, unknown>> } | null)?.keys
  // The keys could not be had: nothing is known about the token, which is not the same as its being wrong.
  if (!response.ok || !Array.isArray(keys)) throw new Error(t('暂时无法验证 ChatGPT 返回的身份，请稍后再试。'))
  const key = keys.find((k) => k.kty === 'RSA' && (header.kid === undefined || k.kid === header.kid))
  if (!key) throw invalid()
  let genuine = false
  try {
    genuine = verify('RSA-SHA256', Buffer.from(`${head}.${body}`), createPublicKey({ key: key as never, format: 'jwk' }), Buffer.from(signature, 'base64url'))
  } catch {
    genuine = false
  }
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  const seconds = now / 1000
  if (
    !genuine || claims.iss !== ISSUER || !audience.includes(client) || (audience.length > 1 && claims.azp !== client) ||
    typeof claims.exp !== 'number' || claims.exp < seconds - 5 || typeof claims.sub !== 'string' || !claims.sub ||
    (nonce !== undefined && claims.nonce !== nonce)
  ) throw invalid()
  return { subject: claims.sub, email: typeof claims.email === 'string' ? claims.email : '' }
}

/** The tokens of an answer from the token endpoint, as they are kept. `before`: what a renewal goes on from. */
function connectionOf(data: Record<string, unknown>, client: string, who: { subject: string; email: string }, before?: Connection): Connection {
  const scope = typeof data.scope === 'string' ? data.scope.split(/\s+/) : null
  // A renewal may leave the permissions out when they are as they were.
  if (scope ? !scope.includes(PLAN_SCOPE) : !before) throw new Error(t('这次登录没有得到使用 ChatGPT 套餐额度的许可。请重新登录，并在授权页同意使用套餐额度。'))
  const refresh = typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : before?.refresh
  if (typeof data.access_token !== 'string' || !data.access_token || typeof data.expires_in !== 'number' || !(data.expires_in > 0) || !refresh) {
    throw new Error(t('ChatGPT 返回的令牌不完整，请重新登录。'))
  }
  return { client, ...who, access: data.access_token, refresh, expiresAt: Date.now() + data.expires_in * 1000 }
}

/** Listens on this computer for the browser to come back from the sign-in that was started with `state`. */
async function listen(state: string, signal: AbortSignal): Promise<{ redirect: string; answer: Promise<URLSearchParams>; close: () => void }> {
  let settle: (params: URLSearchParams) => void = () => {}
  let fail: (error: Error) => void = () => {}
  const answer = new Promise<URLSearchParams>((resolve, reject) => {
    settle = resolve
    fail = reject
  })
  // It may fail before anyone waits for it.
  answer.catch(() => {})
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    // Anything else that happens to ask this port is not the answer, and must not end the wait for it.
    if (request.method !== 'GET' || url.pathname !== CALLBACK_PATH || url.searchParams.get('state') !== state) {
      response.writeHead(404).end('Not found')
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
    response.end(`<!doctype html><meta charset="utf-8"><title>${APP_NAME}</title><p style="font:17px system-ui;max-width:32rem;margin:18vh auto;padding:24px">${t('已回到 Digital Tutor，可以关闭这个页面。')}</p>`)
    settle(url.searchParams)
  })
  const close = (): void => {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
    server.close()
    server.closeAllConnections()
  }
  const abort = (): void => fail(new Unsendable('error', t('已取消登录。')))
  const timer = setTimeout(() => fail(new Error(t('等了 10 分钟，浏览器里的登录没有完成。'))), SIGN_IN_TIMEOUT_MS)
  const bind = (port: number): Promise<number> =>
    new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', reject)
        const address = server.address()
        resolve(typeof address === 'object' && address ? address.port : port)
      })
    })
  try {
    // Another program may hold the usual port (OpenAI's own tools sign in on it): any free one does as well.
    const port = await bind(CALLBACK_PORT).catch(() => bind(0))
    server.on('error', () => fail(new Error(t('本机接收登录结果的端口出了问题，请重试。'))))
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    return { redirect: `http://127.0.0.1:${port}${CALLBACK_PATH}`, answer, close }
  } catch {
    close()
    throw new Error(t('本机没有可用的端口接收登录结果，请重试。'))
  }
}

export interface SignInOptions {
  /** This installation's name: see `newHostId`. */
  host: string
  /** Shows the page where the reader signs in. */
  open: (url: string) => void | Promise<void>
  /** Aborted: the reader gave the sign-in up. */
  signal: AbortSignal
  /** The sign-in a profile had, when it is signed in again: the app is not registered a second time. */
  previous?: Pick<Connection, 'client' | 'subject' | 'email'>
  fetch?: Fetch
}

/**
 * Signs the reader in to ChatGPT in their browser and resolves with the tokens for their plan. The first
 * sign-in registers the app with their account as it goes.
 */
export async function signIn({ host, open, signal, previous, fetch: fetcher = fetch }: SignInOptions): Promise<Connection> {
  const state = randomBytes(32).toString('base64url')
  const nonce = randomBytes(32).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  const { authorization_endpoint, token_endpoint, jwks_uri } = await provider(fetcher, signal)
  const listener = await listen(state, signal)
  try {
    const query = new URLSearchParams({
      client_id: previous?.client ?? 'dynamic_agent_client',
      response_type: 'code',
      redirect_uri: listener.redirect,
      scope: SCOPES,
      resource: CHATGPT_API,
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      ext_agent_host_id: host,
    })
    // Only a registration names the app. A later sign-in is led to the account it was registered with.
    if (!previous) query.set('agent_name_hint', APP_NAME)
    else if (previous.email) query.set('login_hint', previous.email)
    await open(`${authorization_endpoint}?${query}`)
    const params = await listener.answer
    const refused = params.get('error')
    if (refused) throw new Error(refused === 'access_denied' ? t('没有在授权页同意，登录没有完成。') : t('ChatGPT 没有完成登录：{reason}', { reason: params.get('error_description') || refused }))
    const code = params.get('code')
    const client = params.get('client_id') ?? previous?.client
    if (!code || !client || client === 'dynamic_agent_client' || (previous && client !== previous.client)) throw new Error(t('ChatGPT 没有完成应用的登记，请重新登录。'))
    const data = await tokens(token_endpoint, { grant_type: 'authorization_code', client_id: client, code, code_verifier: verifier, redirect_uri: listener.redirect, resource: CHATGPT_API }, fetcher, signal)
      .catch((error: unknown) => {
        // What an account without a paid plan gets, though the browser let it through.
        if (error instanceof Refused) throw new Error(t('ChatGPT 没有发放令牌（{reason}）。没有付费订阅的账号不能在其他应用里使用套餐额度。', { reason: error.message }))
        throw error
      })
    if (typeof data.id_token !== 'string') throw new Error(t('无法确认 ChatGPT 返回的身份，请重新登录。'))
    const who = await verifyIdToken(data.id_token, client, jwks_uri, fetcher, nonce)
    if (previous && who.subject !== previous.subject) throw new Error(t('这次登录的是另一个 ChatGPT 账号。要换账号，请先退出登录。'))
    return connectionOf(data, client, who)
  } finally {
    listener.close()
  }
}

/** The errors with which the token endpoint says a sign-in is over and nothing will renew it. */
const ENDED = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused'])

/** Renews the tokens of a sign-in. The token used for it is spent with this, so what comes back has to be kept. */
export async function renew(connection: Connection, fetcher: Fetch = fetch): Promise<Connection> {
  const { token_endpoint } = await provider(fetcher)
  const data = await tokens(token_endpoint, { grant_type: 'refresh_token', client_id: connection.client, refresh_token: connection.refresh, resource: CHATGPT_API }, fetcher)
  return connectionOf(data, connection.client, connection, connection)
}

/** Ends a sign-in at OpenAI, so that its tokens cannot be renewed any more. Whether that was confirmed. */
export async function revoke(connection: Pick<Connection, 'client' | 'refresh'>, fetcher: Fetch = fetch): Promise<boolean> {
  try {
    const { revocation_endpoint } = await provider(fetcher)
    if (!revocation_endpoint) return false
    const response = await fetcher(revocation_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: connection.refresh, token_type_hint: 'refresh_token', client_id: connection.client }),
      signal: timed(),
    })
    return response.status === 200
  } catch {
    return false
  }
}

/**
 * The sign-in of one profile while the app runs: hands out its access token, renewed in time. Renewals never
 * overlap, since each spends the token the next one needs, and every one is kept at once through `keep`.
 */
export class Account {
  private renewing: Promise<Connection> | null = null

  constructor(
    private connection: Connection,
    private readonly keep: (connection: Connection) => void,
    private readonly fetcher: Fetch = fetch,
  ) {}

  get current(): Connection {
    return this.connection
  }

  /** The token to send a request with. `fresh`: the API refused the one there is, so another is fetched whatever its age. */
  async token(fresh = false): Promise<string> {
    const left = this.connection.expiresAt - Date.now()
    if (!fresh && left > RENEW_AHEAD_MS) return this.connection.access
    this.renewing ??= renew(this.connection, this.fetcher)
      .then((next) => {
        this.connection = next
        this.keep(next)
        return next
      })
      .finally(() => {
        this.renewing = null
      })
    try {
      return (await this.renewing).access
    } catch (error) {
      if (error instanceof Refused && (ENDED.has(error.code) || error.status === 400 || error.status === 401)) {
        throw new Unsendable('auth', t('ChatGPT 的登录已失效，请在设置里重新登录。'))
      }
      // It could not be renewed just now, but has not run out yet.
      if (!fresh && left > 0) return this.connection.access
      throw error
    }
  }
}

/** What the reader is told of the errors that have to do with the plan, by the code the API gives. Null for any other. */
export function planProblem(code: unknown): string | null {
  switch (code) {
    case 'subscription_sharing_usage_limit_exceeded':
      return t('ChatGPT 套餐给这个应用的用量已经用完。可以在 {url} 查看和调整。', { url: CHATGPT_USAGE_URL })
    case 'subscription_sharing_user_not_eligible':
      return t('这个 ChatGPT 账号不能在其他应用里使用套餐额度。')
    case 'subscription_sharing_usage_unavailable':
    case 'subscription_sharing_user_unavailable':
      return t('ChatGPT 的套餐额度暂时无法使用，请稍后再试。')
    case 'subscription_sharing_invalid_user':
    case 'chatpass_v2_scope_not_authorized':
    case 'chatpass_v2_invalid_authorization_context':
      return t('ChatGPT 的登录已失效，请在设置里重新登录。')
    default:
      return null
  }
}
