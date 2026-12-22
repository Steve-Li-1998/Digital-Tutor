import { describe, expect, it } from 'vitest'
import { MAX_PAGE_CHARS, fetchPage, htmlToText, isPublicAddress, searchWeb } from './web'

const live = new AbortController().signal

interface Call {
  url: string
  init?: RequestInit
}

/** A stand-in for `fetch` that answers from a table and records what was asked. */
function fakeFetch(answers: Record<string, () => Response>, calls: Call[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    const answer = answers[url]
    if (!answer) throw new Error(`unexpected request to ${url}`)
    return answer()
  }) as typeof fetch
}

const html = (body: string, headers: Record<string, string> = {}): Response =>
  new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', ...headers } })
const publicHost = async (): Promise<string[]> => ['93.184.216.34']

describe('htmlToText', () => {
  it('keeps the readable text and drops markup, scripts and styles', () => {
    const text = htmlToText(`<html><head><title>Gradient &amp; Descent</title><style>p{color:red}</style></head>
      <body><script>alert(1)</script><h1>Intro</h1><p>Step&nbsp;size is <b>&eta;</b> &lt; 1 &#x4e2d;&#25991;.</p>
      <ul><li>one</li><li>two</li></ul><!-- hidden --></body></html>`)
    expect(text).toBe('Gradient & Descent\n\nIntro\nStep size is &eta; < 1 中文.\n\n- one\n- two')
  })
  it('does not repeat a title the page starts with', () => {
    expect(htmlToText('<title>Same</title><h1>Same</h1><p>body</p>')).toBe('Same\nbody')
  })
})

describe('isPublicAddress', () => {
  it('accepts addresses on the public internet', () => {
    for (const address of ['93.184.216.34', '8.8.8.8', '2606:4700:4700::1111']) expect(isPublicAddress(address)).toBe(true)
  })
  it('rejects this computer, private networks and other special ranges', () => {
    const inside = [
      '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
      '224.0.0.1', '::1', '::', 'fe80::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:c0a8:101', 'not-an-ip',
    ]
    for (const address of inside) expect(isPublicAddress(address), address).toBe(false)
  })
})

describe('fetchPage', () => {
  it('returns the text of a public page', async () => {
    const fetcher = fakeFetch({ 'https://example.com/a': () => html('<p>Hello</p>') })
    expect(await fetchPage('https://example.com/a', live, fetcher, publicHost)).toEqual({ url: 'https://example.com/a', text: 'Hello' })
  })
  it('refuses anything that is not a public http(s) address, without sending a request', async () => {
    const calls: Call[] = []
    const fetcher = fakeFetch({}, calls)
    const local = async (): Promise<string[]> => ['192.168.1.20']
    await expect(fetchPage('file:///C:/secret.txt', live, fetcher, publicHost)).rejects.toThrow('http')
    await expect(fetchPage('http://127.0.0.1:8080/', live, fetcher, publicHost)).rejects.toThrow('internal network')
    await expect(fetchPage('http://[::1]/', live, fetcher, publicHost)).rejects.toThrow('internal network')
    await expect(fetchPage('http://router.lan/', live, fetcher, local)).rejects.toThrow('internal network')
    await expect(fetchPage('https://user:pw@example.com/', live, fetcher, publicHost)).rejects.toThrow('user name')
    await expect(fetchPage('not a url', live, fetcher, publicHost)).rejects.toThrow('valid')
    expect(calls).toEqual([])
  })
  it('follows a redirect to a public page but not into the local network', async () => {
    const redirect = (to: string) => () => new Response(null, { status: 302, headers: { location: to } })
    const fetcher = fakeFetch({
      'https://example.com/old': redirect('/new'),
      'https://example.com/new': () => html('<p>Moved here</p>'),
      'https://example.com/trap': redirect('http://169.254.169.254/latest/meta-data'),
    })
    expect(await fetchPage('https://example.com/old', live, fetcher, publicHost)).toEqual({ url: 'https://example.com/new', text: 'Moved here' })
    await expect(fetchPage('https://example.com/trap', live, fetcher, publicHost)).rejects.toThrow('internal network')
  })
  it('cuts a long page and says so', async () => {
    const fetcher = fakeFetch({ 'https://example.com/long': () => html(`<p>${'x'.repeat(MAX_PAGE_CHARS + 500)}</p>`) })
    const { text } = await fetchPage('https://example.com/long', live, fetcher, publicHost)
    expect(text.length).toBeLessThan(MAX_PAGE_CHARS + 100)
    expect(text).toContain('left out')
  })
  it('reports pages it cannot read', async () => {
    const fetcher = fakeFetch({
      'https://example.com/missing': () => new Response('gone', { status: 404 }),
      'https://example.com/file.zip': () => new Response('PK', { headers: { 'content-type': 'application/zip' } }),
    })
    await expect(fetchPage('https://example.com/missing', live, fetcher, publicHost)).rejects.toThrow('404')
    await expect(fetchPage('https://example.com/file.zip', live, fetcher, publicHost)).rejects.toThrow('cannot be read')
  })
  it('reads plain text and JSON as they are', async () => {
    const fetcher = fakeFetch({
      'https://example.com/data.json': () => new Response('{"a":1}', { headers: { 'content-type': 'application/json' } }),
    })
    expect((await fetchPage('https://example.com/data.json', live, fetcher, publicHost)).text).toBe('{"a":1}')
  })
})

describe('searchWeb', () => {
  it('asks Tavily with the key in the header and lists the results', async () => {
    const calls: Call[] = []
    const fetcher = fakeFetch(
      { 'https://api.tavily.com/search': () => Response.json({ results: [{ title: 'T1', url: 'https://a.example', content: 'C1' }] }) },
      calls,
    )
    expect(await searchWeb('tavily', 'KEY', ' adam optimizer ', 3, live, fetcher)).toEqual([{ title: 'T1', url: 'https://a.example', snippet: 'C1' }])
    expect((calls[0].init?.headers as Record<string, string>).authorization).toBe('Bearer KEY')
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ query: 'adam optimizer', max_results: 3 })
  })
  it('asks Brave with the key in the header and strips the highlight tags', async () => {
    const calls: Call[] = []
    const url = 'https://api.search.brave.com/res/v1/web/search?q=adam%20optimizer&count=7'
    const fetcher = fakeFetch(
      { [url]: () => Response.json({ web: { results: [{ title: 'B1', url: 'https://b.example', description: 'An <strong>Adam</strong> note' }] } }) },
      calls,
    )
    expect(await searchWeb('brave', 'KEY', 'adam optimizer', 7, live, fetcher)).toEqual([{ title: 'B1', url: 'https://b.example', snippet: 'An Adam note' }])
    expect((calls[0].init?.headers as Record<string, string>)['x-subscription-token']).toBe('KEY')
  })
  it('returns nothing when nothing is found, and fails on an error or an empty query', async () => {
    const empty = fakeFetch({ 'https://api.tavily.com/search': () => Response.json({ results: [] }) })
    expect(await searchWeb('tavily', 'KEY', 'zzz', 5, live, empty)).toEqual([])
    const denied = fakeFetch({ 'https://api.tavily.com/search': () => new Response('no', { status: 401 }) })
    await expect(searchWeb('tavily', 'KEY', 'zzz', 5, live, denied)).rejects.toThrow('401')
    await expect(searchWeb('tavily', 'KEY', '  ', 5, live, empty)).rejects.toThrow('empty')
  })
})
