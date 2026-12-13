import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it } from 'vitest'
import type { StreamEvent } from '../shared/types'
import { Session, type RunConfig } from './session'
import { loadStore, storePathFor } from './store'

interface SeenRequest {
  cache_control?: { type: string; ttl?: string }
  model: string
  system: string
  messages: Array<{ role: string; content: unknown }>
}

/** A stand-in client: each call takes the next scripted outcome and records the request. */
function fakeClient(script: Array<'fail' | 'refuse' | string>, seen: SeenRequest[]): Anthropic {
  return {
    messages: {
      stream(params: SeenRequest) {
        seen.push(structuredClone(params))
        const next = script.shift() ?? 'fail'
        return {
          async *[Symbol.asyncIterator]() {
            if (next === 'fail') throw new Error('boom')
            yield { type: 'content_block_delta', delta: { type: 'text_delta', text: next } }
          },
          finalMessage: async () => ({
            id: 'msg',
            role: 'assistant',
            model: params.model,
            content: [
              { type: 'thinking', thinking: 'summary', signature: `sig-${next}` },
              { type: 'text', text: next },
            ],
            stop_reason: next === 'refuse' ? 'refusal' : 'end_turn',
            usage: { input_tokens: 7, output_tokens: 3, cache_read_input_tokens: 40, cache_creation_input_tokens: 9 },
          }),
        }
      },
    },
  } as unknown as Anthropic
}

function tmpPdf(): string {
  const path = join(mkdtempSync(join(tmpdir(), 'tutor-session-')), 'lecture.pdf')
  writeFileSync(path, 'not really a pdf')
  return path
}

const config = (overrides: Partial<RunConfig> = {}) => (): RunConfig => ({
  model: 'model-a',
  systemPrompt: 'SYSTEM',
  pagePrompt: 'page {page} of {total}',
  cache: { enabled: true, ttl: '5m' },
  ...overrides,
})

const page = (n: number) => ({ page: n, total: 2, imageBase64: `img${n}` })
const noEmit = (): void => {}

describe('Session', () => {
  it('leaves no file behind when the first request fails', async () => {
    const pdf = tmpPdf()
    const { session } = Session.open(pdf, config())
    const result = await session.generatePage(fakeClient(['fail'], []), page(1), noEmit)
    expect(result.ok).toBe(false)
    expect(existsSync(storePathFor(pdf))).toBe(false)
    expect(session.state().status).toBe('new')

    // The same PDF can then be started with a different model.
    const reopened = Session.open(pdf, config({ model: 'model-b' }))
    expect(reopened.result.state.status).toBe('new')
    expect(reopened.result.state.model).toBe('model-b')
  })

  it('writes header, system prompt, page and reply together on the first success', async () => {
    const pdf = tmpPdf()
    const seen: SeenRequest[] = []
    const events: StreamEvent[] = []
    const { session } = Session.open(pdf, config())
    const result = await session.generatePage(fakeClient(['E1'], seen), page(1), (e) => events.push(e))

    expect(result).toMatchObject({
      ok: true,
      value: { page: 1, thinking: 'summary', text: 'E1', model: 'model-a', cache: { read: 40, write: 9 } },
    })
    expect(events).toEqual([{ lane: 'trunk', page: 1, kind: 'text', delta: 'E1' }])
    expect(seen[0].model).toBe('model-a')
    expect(seen[0].system).toBe('SYSTEM')
    expect(seen[0].messages).toHaveLength(1)
    expect(JSON.stringify(seen[0].messages[0].content)).toContain('page 1 of 2')

    const stored = loadStore(storePathFor(pdf))
    expect(stored.header?.model).toBe('model-a')
    expect(stored.header?.pdf.pages).toBe(2)
    expect(stored.lines.map((l) => [l.meta.lane, (l.raw as { role: string }).role])).toEqual([
      ['system', 'system'],
      ['trunk', 'user'],
      ['trunk', 'assistant'],
    ])
  })

  it('sends the cache setting chosen in the settings', async () => {
    const seen: SeenRequest[] = []
    const on = Session.open(tmpPdf(), config({ cache: { enabled: true, ttl: '1h' } }))
    await on.session.generatePage(fakeClient(['E1'], seen), page(1), noEmit)
    expect(seen[0].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' })

    const off = Session.open(tmpPdf(), config({ cache: { enabled: false, ttl: '5m' } }))
    await off.session.generatePage(fakeClient(['E1'], seen), page(1), noEmit)
    expect('cache_control' in seen[1]).toBe(false)
  })

  it('reports the token usage of every completed request, refused ones included', async () => {
    const used: Array<[string, unknown]> = []
    const { session } = Session.open(tmpPdf(), config(), (model, usage) => used.push([model, usage]))
    const client = fakeClient(['refuse', 'E1', 'fail'], [])
    await session.generatePage(client, page(1), noEmit)
    await session.generatePage(client, page(1), noEmit)
    await session.generatePage(client, page(2), noEmit)
    expect(used).toEqual([
      ['model-a', { input_tokens: 7, output_tokens: 3, cache_read_input_tokens: 40, cache_creation_input_tokens: 9 }],
      ['model-a', { input_tokens: 7, output_tokens: 3, cache_read_input_tokens: 40, cache_creation_input_tokens: 9 }],
    ])
  })

  it('does not store a refused reply', async () => {
    const pdf = tmpPdf()
    const { session } = Session.open(pdf, config())
    const result = await session.generatePage(fakeClient(['refuse'], []), page(1), noEmit)
    expect(result).toMatchObject({ ok: false, code: 'refusal' })
    expect(existsSync(storePathFor(pdf))).toBe(false)
  })

  it('rejects pages out of order', async () => {
    const { session } = Session.open(tmpPdf(), config())
    expect(await session.generatePage(fakeClient(['x'], []), page(2), noEmit)).toMatchObject({ ok: false })
  })

  it('sends a branch only the trunk up to its own page, with thinking blocks unchanged', async () => {
    const pdf = tmpPdf()
    const seen: SeenRequest[] = []
    const client = fakeClient(['E1', 'E2', 'A1', 'A2'], seen)
    const { session } = Session.open(pdf, config())
    await session.generatePage(client, page(1), noEmit)
    await session.generatePage(client, page(2), noEmit)

    // Page 2 saw page 1's explanation, thinking block included.
    expect(seen[1].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(seen[1].messages[1].content).toEqual([
      { type: 'thinking', thinking: 'summary', signature: 'sig-E1' },
      { type: 'text', text: 'E1' },
    ])

    // A question on page 1 does not see page 2.
    const first = await session.ask(client, { page: 1, text: 'Q1' }, noEmit)
    expect(first).toMatchObject({
      ok: true,
      value: [
        { role: 'user', text: 'Q1' },
        { role: 'assistant', thinking: 'summary', text: 'A1', model: 'model-a' },
      ],
    })
    expect(seen[2].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(seen[2].messages[2].content).toBe('Q1')
    expect(JSON.stringify(seen[2].messages)).not.toContain('img2')

    // A follow-up continues the same branch.
    await session.ask(client, { page: 1, text: 'Q2' }, noEmit)
    expect(seen[3].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user'])
    expect(session.state().branches[1].map((m) => m.text)).toEqual(['Q1', 'A1', 'Q2', 'A2'])
  })

  /** One explained page with two questions answered: Q1 A1 Q2 A2. */
  async function withThread(script: string[], seen: SeenRequest[] = []) {
    const pdf = tmpPdf()
    const client = fakeClient(['E1', 'A1', 'A2', ...script], seen)
    const { session } = Session.open(pdf, config())
    await session.generatePage(client, page(1), noEmit)
    await session.ask(client, { page: 1, text: 'Q1' }, noEmit)
    await session.ask(client, { page: 1, text: 'Q2' }, noEmit)
    const texts = (): string[] => session.state().branches[1]?.map((m) => m.text) ?? []
    const ids = (): string[] => session.state().branches[1].map((m) => m.id)
    return { pdf, client, session, seen, texts, ids }
  }

  it('regenerates an answer and drops what came after it', async () => {
    const t = await withThread(['A1b', 'A3'])
    const [, a1] = t.ids()
    const result = await t.session.regenerateAnswer(t.client, { page: 1, answerId: a1 }, noEmit)
    expect(result).toMatchObject({ ok: true, value: [{ text: 'Q1' }, { text: 'A1b' }] })
    expect(t.texts()).toEqual(['Q1', 'A1b'])
    // The model was sent the thread only up to the question being answered again.
    const sent = t.seen[t.seen.length - 1].messages
    expect(sent.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(sent[2].content).toBe('Q1')

    // The next question continues from the new answer, not from the dropped ones.
    await t.session.ask(t.client, { page: 1, text: 'Q3' }, noEmit)
    expect(t.texts()).toEqual(['Q1', 'A1b', 'Q3', 'A3'])
    expect(JSON.stringify(t.seen[t.seen.length - 1].messages)).not.toContain('Q2')

    // Reopening shows the same thread; the dropped messages are still in the file.
    expect(Session.open(t.pdf, config()).result.state.branches[1].map((m) => m.text)).toEqual(['Q1', 'A1b', 'Q3', 'A3'])
    expect(JSON.stringify(loadStore(storePathFor(t.pdf)).lines)).toContain('Q2')
  })

  it('keeps the thread unchanged when a regeneration fails', async () => {
    const t = await withThread(['fail'])
    const [, , , a2] = t.ids()
    expect(await t.session.regenerateAnswer(t.client, { page: 1, answerId: a2 }, noEmit)).toMatchObject({ ok: false })
    expect(t.texts()).toEqual(['Q1', 'A1', 'Q2', 'A2'])
  })

  it('edits a question: asks the new wording in its place and drops what came after', async () => {
    const t = await withThread(['A1c'])
    const [q1] = t.ids()
    const result = await t.session.editQuestion(t.client, { page: 1, questionId: q1, text: 'Q1 reworded' }, noEmit)
    expect(result).toMatchObject({ ok: true, value: [{ role: 'user', text: 'Q1 reworded' }, { role: 'assistant', text: 'A1c' }] })
    const sent = t.seen[t.seen.length - 1].messages
    expect(sent.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(sent[2].content).toBe('Q1 reworded')
    expect(Session.open(t.pdf, config()).result.state.branches[1].map((m) => m.text)).toEqual(['Q1 reworded', 'A1c'])
  })

  it('sends attached images before the question text and shows them again on reopen', async () => {
    const pdf = tmpPdf()
    const seen: SeenRequest[] = []
    const client = fakeClient(['E1', 'A1', 'A1b'], seen)
    const { session } = Session.open(pdf, config())
    await session.generatePage(client, page(1), noEmit)
    const png = { mediaType: 'image/png' as const, data: 'AAAA' }
    const jpg = { mediaType: 'image/jpeg' as const, data: 'BBBB' }

    const asked = await session.ask(client, { page: 1, text: 'what is this?', images: [png, jpg] }, noEmit)
    expect(seen[1].messages[2].content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'BBBB' } },
      { type: 'text', text: 'what is this?' },
    ])
    expect(asked).toMatchObject({ ok: true, value: [{ role: 'user', text: 'what is this?', images: [png, jpg] }, { text: 'A1' }] })
    const reopened = Session.open(pdf, config()).result.state.branches[1]
    expect(reopened[0].images).toEqual([png, jpg])
    // The page screenshot of the trunk is not an attachment of any reply.
    expect(Session.open(pdf, config()).result.state.trunk[0].images).toBeUndefined()

    // Editing can drop an image: the new question carries only what was kept.
    const questionId = reopened[0].id
    const edited = await session.editQuestion(client, { page: 1, questionId, text: 'and now?', images: [jpg] }, noEmit)
    expect(edited).toMatchObject({ ok: true, value: [{ text: 'and now?', images: [jpg] }, { text: 'A1b' }] })
    expect(seen[2].messages[2].content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'BBBB' } },
      { type: 'text', text: 'and now?' },
    ])
  })

  it('accepts an image with no text and rejects a file that is not an image', async () => {
    const seen: SeenRequest[] = []
    const client = fakeClient(['E1', 'A1'], seen)
    const { session } = Session.open(tmpPdf(), config())
    await session.generatePage(client, page(1), noEmit)
    const bad = { mediaType: 'application/pdf', data: 'AAAA' } as never
    expect(await session.ask(client, { page: 1, text: 'x', images: [bad] }, noEmit)).toMatchObject({ ok: false })
    expect(seen).toHaveLength(1)
    const png = { mediaType: 'image/png' as const, data: 'AAAA' }
    expect(await session.ask(client, { page: 1, text: '', images: [png] }, noEmit)).toMatchObject({ ok: true })
    expect(seen[1].messages[2].content).toEqual([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }])
  })

  it('deletes a question and everything after it without calling the model', async () => {
    const t = await withThread([])
    const [q1, , q2] = t.ids()
    const calls = t.seen.length
    expect(t.session.deleteQuestion({ page: 1, questionId: q2 })).toMatchObject({ ok: true, value: [{ text: 'Q1' }, { text: 'A1' }] })
    expect(Session.open(t.pdf, config()).result.state.branches[1].map((m) => m.text)).toEqual(['Q1', 'A1'])

    expect(t.session.deleteQuestion({ page: 1, questionId: q1 })).toEqual({ ok: true, value: [] })
    expect(t.session.state().branches[1]).toBeUndefined()
    expect(Session.open(t.pdf, config()).result.state.branches).toEqual({})
    expect(t.seen.length).toBe(calls)
  })

  it('rejects ids that are not on the current thread', async () => {
    const t = await withThread(['A1b'])
    const [q1, a1, q2, a2] = t.ids()
    await t.session.regenerateAnswer(t.client, { page: 1, answerId: a1 }, noEmit)
    // Q2 and A2 were dropped by the regeneration, so they can no longer be acted on.
    expect(t.session.deleteQuestion({ page: 1, questionId: q2 })).toMatchObject({ ok: false })
    expect(await t.session.regenerateAnswer(t.client, { page: 1, answerId: a2 }, noEmit)).toMatchObject({ ok: false })
    // A question id is not an answer id.
    expect(await t.session.regenerateAnswer(t.client, { page: 1, answerId: q1 }, noEmit)).toMatchObject({ ok: false })
  })

  it('cannot ask about a page that has no explanation yet', async () => {
    const { session } = Session.open(tmpPdf(), config())
    expect(await session.ask(fakeClient(['x'], []), { page: 1, text: 'Q' }, noEmit)).toMatchObject({ ok: false })
  })

  it('resumes from the file and keeps using the stored system prompt', async () => {
    const pdf = tmpPdf()
    const first = Session.open(pdf, config())
    await first.session.generatePage(fakeClient(['E1'], []), page(1), noEmit)

    const seen: SeenRequest[] = []
    const second = Session.open(pdf, config({ systemPrompt: 'CHANGED', pagePrompt: 'new {page}' }))
    expect(second.result.state.status).toBe('ok')
    expect(second.result.state.trunk).toMatchObject([{ page: 1, thinking: 'summary', text: 'E1', model: 'model-a' }])
    expect(second.result.state.trunk[0].cache?.at).toMatch(/^\d{4}-\d\d-\d\dT/)
    await second.session.generatePage(fakeClient(['E2'], seen), page(2), noEmit)
    expect(seen[0].system).toBe('SYSTEM')
    expect(JSON.stringify(seen[0].messages[2].content)).toContain('new 2')
  })

  it('continues the same file when the model changes, recording who wrote each reply', async () => {
    const pdf = tmpPdf()
    const first = Session.open(pdf, config())
    await first.session.generatePage(fakeClient(['E1'], []), page(1), noEmit)

    const seen: SeenRequest[] = []
    const other = Session.open(pdf, config({ model: 'model-b' }))
    expect(other.result.state.status).toBe('ok')
    expect(other.result.state.model).toBe('model-b')
    expect(other.result.state.trunk).toHaveLength(1)

    const result = await other.session.generatePage(fakeClient(['E2'], seen), page(2), noEmit)
    expect(result).toMatchObject({ ok: true, value: { page: 2, text: 'E2', model: 'model-b' } })
    expect(seen[0].model).toBe('model-b')
    // The new model is sent the earlier page unchanged, thinking block included.
    expect(seen[0].messages[1].content).toEqual([
      { type: 'thinking', thinking: 'summary', signature: 'sig-E1' },
      { type: 'text', text: 'E1' },
    ])

    const stored = loadStore(storePathFor(pdf))
    expect(stored.header?.model).toBe('model-a')
    expect(other.session.state().trunk.map((p) => p.model)).toEqual(['model-a', 'model-b'])
  })

  it('is read-only when the PDF changed', async () => {
    const pdf = tmpPdf()
    const first = Session.open(pdf, config())
    await first.session.generatePage(fakeClient(['E1'], []), page(1), noEmit)

    writeFileSync(pdf, 'edited pdf')
    const changed = Session.open(pdf, config())
    expect(changed.result.state.status).toBe('pdf-changed')
    expect(await changed.session.generatePage(fakeClient(['x'], []), page(2), noEmit)).toMatchObject({ ok: false })
  })

  it('archives the old file on reset and starts fresh', async () => {
    const pdf = tmpPdf()
    const first = Session.open(pdf, config())
    await first.session.generatePage(fakeClient(['E1'], []), page(1), noEmit)
    writeFileSync(pdf, 'edited pdf')
    const other = Session.open(pdf, config())
    const state = other.session.reset()
    expect(state.status).toBe('new')
    expect(state.trunk).toEqual([])
    expect(existsSync(storePathFor(pdf))).toBe(false)
  })
})
