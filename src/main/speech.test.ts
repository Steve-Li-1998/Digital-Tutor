import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { durationOf, type Socket } from './speech'
import { aliyunRecognizer, aliyunSynthesizer, aliyunWords } from './speechAliyun'
import { readVolcFrame, volcFrame, volcRecognizer, volcSynthesizer, volcWords } from './speechVolc'

/** A socket that is not one: what is sent to it is handed to `answer`, which says what comes back. */
function fakeSocket(answer: (sent: string | Uint8Array, socket: FakeSocket) => void, made: FakeSocket[] = []) {
  return class extends FakeSocket {
    constructor(url: string, options: { headers: Record<string, string> }) {
      super(url, options, answer)
      made.push(this)
      queueMicrotask(() => this.fire('open', {}))
    }
  } as unknown as Socket
}

class FakeSocket {
  binaryType = ''
  readyState = 1
  sent: Array<string | Uint8Array> = []
  private listeners = new Map<string, Set<(event: unknown) => void>>()
  constructor(readonly url: string, readonly options: { headers: Record<string, string> }, private readonly answer: (sent: string | Uint8Array, socket: FakeSocket) => void) {}
  addEventListener(type: string, listener: (event: unknown) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)!.add(listener)
  }
  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener)
  }
  fire(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event)
  }
  /** Something comes from the server. */
  give(data: string | Uint8Array): void {
    queueMicrotask(() => this.fire('message', { data: typeof data === 'string' ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) }))
  }
  send(data: string | Uint8Array): void {
    this.sent.push(data)
    this.answer(data, this)
  }
  close(): void {
    this.readyState = 3
    queueMicrotask(() => this.fire('close', {}))
  }
}

const event = (task: string, name: string, payload: object = {}, header: object = {}): string => JSON.stringify({ header: { task_id: task, event: name, ...header }, payload })

describe('Alibaba Cloud', () => {
  it('speaks a sentence as one task and reads the sound and the words', async () => {
    const made: FakeSocket[] = []
    const socket = fakeSocket((sent, s) => {
      if (typeof sent !== 'string') return
      const { header, payload } = JSON.parse(sent) as { header: { action: string; task_id: string }; payload: { input?: { text?: string } } }
      if (header.action === 'run-task') s.give(event(header.task_id, 'task-started'))
      if (header.action === 'continue-task') {
        expect(payload.input!.text).toBe('你好。')
        s.give(event(header.task_id, 'result-generated', { output: { type: 'sentence-synthesis', sentence: { index: 0, words: [{ text: '你', begin_time: 0, end_time: 150 }] } } }))
        s.give(new Uint8Array(4800))
        s.give(new Uint8Array(4800))
        s.give(event(header.task_id, 'result-generated', { output: { type: 'sentence-end', sentence: { index: 0, words: [{ text: '你', begin_time: 0, end_time: 200 }, { text: '好', begin_time: 200, end_time: 400 }] } } }))
      }
      if (header.action === 'finish-task') s.give(event(header.task_id, 'task-finished'))
    }, made)
    const synth = aliyunSynthesizer(() => ({ url: '', key: 'KEY' }), () => ({ model: 'tts-model', voice: 'a-voice' }), socket)
    const spoken = await synth.speak('你好。', new AbortController().signal)
    expect(spoken.rate).toBe(24000)
    expect(spoken.pcm.byteLength).toBe(9600)
    expect(durationOf(spoken)).toBe(200)
    expect(spoken.words).toEqual([{ text: '你', start: 0, end: 200 }, { text: '好', start: 200, end: 400 }])
    expect(made[0]!.url).toBe('wss://dashscope.aliyuncs.com/api-ws/v1/inference')
    expect(made[0]!.options.headers).toEqual({ Authorization: 'Bearer KEY' })
    expect(JSON.parse(made[0]!.sent[0] as string).payload).toMatchObject({ task: 'tts', model: 'tts-model', parameters: { voice: 'a-voice', format: 'pcm', sample_rate: 24000, word_timestamp_enabled: true } })
    // The next sentence goes over the same connection.
    await synth.speak('你好。', new AbortController().signal)
    expect(made).toHaveLength(1)
  })

  it('tells of a task that failed, and connects anew after it', async () => {
    const made: FakeSocket[] = []
    const socket = fakeSocket((sent, s) => {
      const { header } = JSON.parse(sent as string) as { header: { action: string; task_id: string } }
      if (header.action === 'run-task') s.give(event(header.task_id, 'task-failed', {}, { error_code: 'InvalidParameter', error_message: 'no such voice' }))
    }, made)
    const synth = aliyunSynthesizer(() => ({ url: 'wss://example.test/x', key: 'KEY' }), () => ({ model: 'm', voice: 'v' }), socket)
    await expect(synth.speak('a', new AbortController().signal)).rejects.toThrow('阿里云语音服务：no such voice')
    await expect(synth.speak('a', new AbortController().signal)).rejects.toThrow()
    expect(made.map((s) => s.url)).toEqual(['wss://example.test/x', 'wss://example.test/x'])
    await expect(aliyunSynthesizer(() => ({ url: '', key: '' }), () => ({ model: 'm', voice: 'v' }), socket).speak('a', new AbortController().signal)).rejects.toThrow('还没有填写阿里云的 API Key')
  })

  it('puts the sentences of a task on one clock', () => {
    const one = [{ text: 'a', begin_time: 0, end_time: 100 }]
    expect(aliyunWords(new Map([[0, one], [1, [{ text: 'b', begin_time: 0, end_time: 50 }]]]))).toEqual([{ text: 'a', start: 0, end: 100 }, { text: 'b', start: 100, end: 150 }])
    expect(aliyunWords(new Map([[1, [{ text: 'b', begin_time: 120, end_time: 170 }]], [0, one]]))).toEqual([{ text: 'a', start: 0, end: 100 }, { text: 'b', start: 120, end: 170 }])
  })

  it('listens: sends the sound once the task has begun, and gives what was said with its words', async () => {
    const made: FakeSocket[] = []
    const socket = fakeSocket((sent, s) => {
      if (typeof sent !== 'string') return
      const { header } = JSON.parse(sent) as { header: { action: string; task_id: string } }
      if (header.action === 'run-task') s.give(event(header.task_id, 'task-started'))
      if (header.action === 'finish-task') {
        s.give(event(header.task_id, 'result-generated', { output: { sentence: { text: '好', sentence_end: false, words: [] } } }))
        s.give(event(header.task_id, 'result-generated', { output: { sentence: { text: '', heartbeat: true } } }))
        s.give(event(header.task_id, 'result-generated', { output: { sentence: { text: '好，我知道了。', sentence_end: true, words: [{ text: '好', begin_time: 170, end_time: 295, punctuation: '，' }, { text: '我', begin_time: 295, end_time: 503 }] } } }))
        s.give(event(header.task_id, 'task-finished'))
      }
    }, made)
    const partial: string[] = []
    const listening = aliyunRecognizer(() => ({ url: '', key: 'KEY' }), () => 'asr-model', socket).listen((text) => partial.push(text))
    listening.send(new Uint8Array([1, 2]))
    await new Promise((resolve) => setTimeout(resolve, 5))
    listening.send(new Uint8Array([3, 4]))
    const heard = await listening.end()
    expect(heard).toEqual({ text: '好，我知道了。', words: [{ text: '好', start: 170, end: 295 }, { text: '我', start: 295, end: 503 }] })
    expect(partial).toEqual(['好', '好，我知道了。'])
    const sent = made[0]!.sent
    expect(JSON.parse(sent[0] as string).payload).toMatchObject({ task: 'asr', model: 'asr-model', parameters: { format: 'pcm', sample_rate: 16000 } })
    expect(sent.slice(1, 3)).toEqual([new Uint8Array([1, 2]), new Uint8Array([3, 4])])
    expect(JSON.parse(sent[3] as string).header.action).toBe('finish-task')
  })
})

describe('Volcengine', () => {
  const lines = (...objects: object[]): Response => new Response(objects.map((o) => JSON.stringify(o)).join('\n') + '\n')

  it('speaks a sentence over HTTPS and reads the sound and the words', async () => {
    let asked: { url: string; headers: Record<string, string>; body: { req_params: { text: string; speaker: string; audio_params: object } } } | null = null
    const fetcher = (async (url: string, init: RequestInit) => {
      asked = { url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) }
      return lines(
        { code: 0, message: '', data: Buffer.from(new Uint8Array(4800)).toString('base64') },
        { code: 0, message: '', data: null, sentence: { text: '其他', words: [{ word: '其', startTime: 0.205, endTime: 0.315 }, { word: '他。', startTime: 0.315, endTime: 0.515 }] } },
        { code: 0, message: '', data: Buffer.from(new Uint8Array(4800)).toString('base64') },
        { code: 20000000, message: 'ok', data: null },
      )
    }) as unknown as typeof fetch
    const spoken = await volcSynthesizer(() => ({ key: 'KEY', appId: '' }), () => ({ resource: 'seed-tts-2.0', voice: 'a-voice' }), fetcher).speak('其他。', new AbortController().signal)
    expect(spoken.pcm.byteLength).toBe(9600)
    expect(spoken.words).toEqual([{ text: '其', start: 205, end: 315 }, { text: '他。', start: 315, end: 515 }])
    expect(asked!.url).toBe('https://openspeech.bytedance.com/api/v3/tts/unidirectional')
    expect(asked!.headers).toMatchObject({ 'X-Api-Key': 'KEY', 'X-Api-Resource-Id': 'seed-tts-2.0' })
    expect(asked!.body.req_params).toMatchObject({ text: '其他。', speaker: 'a-voice', audio_params: { format: 'pcm', sample_rate: 24000 } })
  })

  it('names the app for an account of the old console, and tells of a refusal', async () => {
    let headers: Record<string, string> = {}
    const refuse = (async (_url: string, init: RequestInit) => {
      headers = init.headers as Record<string, string>
      return lines({ code: 45000000, message: 'speaker permission denied' })
    }) as unknown as typeof fetch
    await expect(volcSynthesizer(() => ({ key: 'ACCESS', appId: '123' }), () => ({ resource: 'r', voice: 'v' }), refuse).speak('a', new AbortController().signal)).rejects.toThrow('火山引擎语音服务：speaker permission denied')
    expect(headers).toMatchObject({ 'X-Api-App-Id': '123', 'X-Api-Access-Key': 'ACCESS' })
    expect(headers['X-Api-Key']).toBeUndefined()
    const down = (async () => new Response('nope', { status: 401 })) as unknown as typeof fetch
    await expect(volcSynthesizer(() => ({ key: 'K', appId: '' }), () => ({ resource: 'r', voice: 'v' }), down).speak('a', new AbortController().signal)).rejects.toThrow('火山引擎语音服务：401 nope')
    expect(volcWords(undefined)).toEqual([])
  })

  /** A frame as the server sends one: a response with a number in the order of packets, or an error. */
  const serverFrame = (body: object, { last = false, error = null as number | null } = {}): Uint8Array => {
    const frame = Buffer.from(volcFrame(error === null ? 0b1001 : 0b1111, 0, true, new TextEncoder().encode(JSON.stringify(body))))
    const head = Buffer.from(frame.subarray(0, 4))
    head[1] = error === null ? (0b1001 << 4) | (last ? 0b0011 : 0b0001) : 0b1111 << 4
    const extra = Buffer.alloc(4)
    if (error === null) extra.writeInt32BE(last ? -2 : 1)
    else extra.writeUInt32BE(error)
    return new Uint8Array(Buffer.concat([head, extra, frame.subarray(4)]))
  }

  it('frames what it sends as the service wants it, and reads what comes back', () => {
    const frame = Buffer.from(volcFrame(0b0010, 0b0010, false, new Uint8Array([1, 2, 3])))
    expect([...frame.subarray(0, 4)]).toEqual([0x11, 0x22, 0x01, 0x00])
    expect(frame.readUInt32BE(4)).toBe(frame.byteLength - 8)
    expect([...gunzipSync(frame.subarray(8))]).toEqual([1, 2, 3])
    expect([...volcFrame(0b0001, 0, true, new Uint8Array()).subarray(0, 4)]).toEqual([0x11, 0x10, 0x11, 0x00])
    expect(readVolcFrame(serverFrame({ result: { text: 'x' } }))).toEqual({ last: false, body: { result: { text: 'x' } }, error: null })
    expect(readVolcFrame(serverFrame({ result: { text: 'x' } }, { last: true }))!.last).toBe(true)
    expect(readVolcFrame(serverFrame({ error: 'bad' }, { error: 45000001 }))).toEqual({ last: false, body: { error: 'bad' }, error: 45000001 })
    expect(readVolcFrame(new Uint8Array([1, 2]))).toBeNull()
  })

  it('listens: sends the request, the sound and its end, and gives what was said with its words', async () => {
    const made: FakeSocket[] = []
    const socket = fakeSocket((sent, s) => {
      const frame = Buffer.from(sent as Uint8Array)
      if (frame[1]! >> 4 === 0b0010 && frame[1]! & 0b0010) {
        s.give(serverFrame({ result: { text: '这是' } }))
        s.give(serverFrame({ result: { text: '这是字节。', utterances: [{ text: '这是字节。', definite: true, words: [{ text: '这', start_time: 740, end_time: 860 }, { text: '是', start_time: 860, end_time: 1020 }] }] } }, { last: true }))
      }
    }, made)
    const partial: string[] = []
    const listening = volcRecognizer(() => ({ key: 'KEY', appId: '' }), () => 'volc.seedasr.sauc.duration', socket).listen((text) => partial.push(text))
    listening.send(new Uint8Array([9, 9]))
    await new Promise((resolve) => setTimeout(resolve, 5))
    const heard = await listening.end()
    expect(heard).toEqual({ text: '这是字节。', words: [{ text: '这', start: 740, end: 860 }, { text: '是', start: 860, end: 1020 }] })
    expect(partial).toEqual(['这是', '这是字节。'])
    expect(made[0]!.url).toBe('wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async')
    expect(made[0]!.options.headers).toMatchObject({ 'X-Api-Key': 'KEY', 'X-Api-Resource-Id': 'volc.seedasr.sauc.duration' })
    const frames = made[0]!.sent.map((f) => Buffer.from(f as Uint8Array))
    expect(frames.map((f) => f[1])).toEqual([0x10, 0x20, 0x22])
    expect(JSON.parse(gunzipSync(frames[0]!.subarray(8)).toString())).toMatchObject({ audio: { format: 'pcm', rate: 16000 }, request: { model_name: 'bigmodel', show_utterances: true } })
    expect([...gunzipSync(frames[1]!.subarray(8))]).toEqual([9, 9])
  })

  it('tells of an error the service sends while it listens', async () => {
    const socket = fakeSocket((sent, s) => {
      if (Buffer.from(sent as Uint8Array)[1]! >> 4 === 0b0001) s.give(serverFrame({ message: 'bad audio' }, { error: 45000151 }))
    })
    const listening = volcRecognizer(() => ({ key: 'KEY', appId: '' }), () => 'r', socket).listen(() => {})
    await new Promise((resolve) => setTimeout(resolve, 5))
    await expect(listening.end()).rejects.toThrow('火山引擎语音服务：45000151')
  })
})
