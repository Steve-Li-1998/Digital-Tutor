import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { durationOf, paced, samplesOf, wavOf, type Socket } from './speech'
import { aliyunRecognizer, aliyunSynthesizer, aliyunWords } from './speechAliyun'
import { readVolcFrame, volcFrame, volcRecognizer, volcSynthesizer, volcWords } from './speechVolc'
import { elevenRecognizer, elevenSynthesizer, elevenWords } from './speechElevenLabs'
import { minimaxRecognizer, minimaxSynthesizer, minimaxWords } from './speechMinimax'
import { azureLanguages, azureRecognizer, azureSynthesizer, azureWords, type AzureHearing } from './speechAzure'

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

describe('A limit of requests a minute', () => {
  const none = new AbortController().signal
  /** A clock that moves only by being waited on, and a synthesizer that notes when it was asked. */
  const setup = (limit: number | null, sent: number[] = []) => {
    let time = 1_000_000
    const asked: number[] = []
    const clock = {
      now: () => time,
      rest: async (ms: number, signal: AbortSignal) => {
        if (signal.aborted) throw signal.reason
        time += ms
      },
    }
    const synth = paced({ speak: async () => (asked.push(time), { pcm: new Uint8Array(), rate: 16000 }) }, () => ({ limit, sent }), clock)
    return { synth, asked, pass: (ms: number) => (time += ms) }
  }

  it('holds the request that would be one too many until the first of the minute is a minute old', async () => {
    const { synth, asked, pass } = setup(3)
    for (let i = 0; i < 3; i++) {
      await synth.speak('a', none)
      pass(1000)
    }
    await synth.speak('a', none)
    await synth.speak('a', none)
    expect(asked.map((at) => at - asked[0])).toEqual([0, 1000, 2000, 60_000, 61_000])
  })

  it('holds nothing where there is no limit, and counts what was sent before', async () => {
    const free = setup(null)
    for (let i = 0; i < 50; i++) await free.synth.speak('a', none)
    expect(new Set(free.asked).size).toBe(1)
    const { synth, asked } = setup(1, [1_000_000 - 20_000])
    await synth.speak('a', none)
    expect(asked).toEqual([1_040_000])
  })

  it('gives up the wait when the sentence is no longer wanted', async () => {
    const { synth, asked } = setup(1)
    await synth.speak('a', none)
    const aborter = new AbortController()
    aborter.abort(new Error('gone'))
    await expect(synth.speak('a', aborter.signal)).rejects.toThrow('gone')
    expect(asked).toHaveLength(1)
  })
})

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

describe('Sound as a file', () => {
  it('is given a head that says what it is, and is found again under one', () => {
    const wav = Buffer.from(wavOf(new Uint8Array([1, 2, 3, 4]), 16000))
    expect(wav.byteLength).toBe(48)
    expect(wav.toString('latin1', 0, 4) + wav.toString('latin1', 8, 16) + wav.toString('latin1', 36, 40)).toBe('RIFFWAVEfmt data')
    expect([wav.readUInt16LE(20), wav.readUInt16LE(22), wav.readUInt32LE(24), wav.readUInt32LE(28), wav.readUInt16LE(34), wav.readUInt32LE(40)]).toEqual([1, 1, 16000, 32000, 16, 4])
    expect([...samplesOf(new Uint8Array(wav))]).toEqual([1, 2, 3, 4])
    expect([...samplesOf(new Uint8Array([5, 6, 7]))]).toEqual([5, 6, 7])
  })
})

const none = new AbortController().signal
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('ElevenLabs', () => {
  it('speaks a sentence in one request and reads the sound and when each character is heard', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = []
    const fetcher = (async (url: string, init: RequestInit) => {
      seen.push({ url, init })
      return json({
        audio_base64: Buffer.from(new Uint8Array(4800)).toString('base64'),
        alignment: { characters: ['你', ' ', '好'], character_start_times_seconds: [0, 0.05, 0.06], character_end_times_seconds: [0.05, 0.06, 0.1] },
      })
    }) as unknown as typeof fetch
    const spoken = await elevenSynthesizer(() => ({ key: 'KEY', url: '' }), () => ({ model: 'eleven_flash_v2_5', voice: 'voice/1' }), fetcher).speak('你 好', none)
    expect(spoken.rate).toBe(24000)
    expect(durationOf(spoken)).toBe(100)
    expect(spoken.words).toEqual([{ text: '你', start: 0, end: 50 }, { text: '好', start: 60, end: 100 }])
    expect(seen[0]!.url).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice%2F1/with-timestamps?output_format=pcm_24000')
    expect(seen[0]!.init.headers).toMatchObject({ 'xi-api-key': 'KEY' })
    expect(JSON.parse(seen[0]!.init.body as string)).toEqual({ text: '你 好', model_id: 'eleven_flash_v2_5' })
    expect(elevenWords(null)).toEqual([])
  })

  it('goes to the address of the account, and tells what the service says when it refuses', async () => {
    let asked = ''
    const refuse = (async (url: string) => {
      asked = url
      return json({ detail: { status: 'invalid_api_key', message: 'Invalid API key' } }, 401)
    }) as unknown as typeof fetch
    const synthesizer = elevenSynthesizer(() => ({ key: 'KEY', url: 'https://api.eu.residency.elevenlabs.io/' }), () => ({ model: '', voice: 'v' }), refuse)
    await expect(synthesizer.speak('a', none)).rejects.toThrow('ElevenLabs 语音服务：401 Invalid API key')
    expect(asked.startsWith('https://api.eu.residency.elevenlabs.io/v1/text-to-speech/v/')).toBe(true)
    await expect(elevenSynthesizer(() => ({ key: '', url: '' }), () => ({ model: '', voice: 'v' }), refuse).speak('a', none)).rejects.toThrow('API Key')
  })

  it('listens: sends the sound once the session has begun, commits when the reader stops, and gives the words', async () => {
    const made: FakeSocket[] = []
    const socket = fakeSocket((sent, s) => {
      const message = JSON.parse(sent as string) as { commit: boolean }
      if (!message.commit) s.give(JSON.stringify({ message_type: 'partial_transcript', text: 'hello' }))
      else {
        s.give(JSON.stringify({ message_type: 'committed_transcript', text: 'Hello there.' }))
        s.give(JSON.stringify({ message_type: 'committed_transcript_with_timestamps', text: 'Hello there.', words: [{ text: 'Hello', start: 0.1, end: 0.4, type: 'word' }, { text: ' ', start: 0.4, end: 0.5, type: 'spacing' }, { text: 'there.', start: 0.5, end: 0.9, type: 'word' }] }))
      }
    }, made)
    const partial: string[] = []
    const listening = elevenRecognizer(() => ({ key: 'KEY', url: '' }), () => 'scribe_v2_realtime', socket).listen((text) => partial.push(text))
    // Sound that comes before the session has begun waits for it.
    listening.send(new Uint8Array([1, 2]))
    expect(made[0]!.sent).toEqual([])
    made[0]!.give(JSON.stringify({ message_type: 'session_started', session_id: 's' }))
    await new Promise((resolve) => setTimeout(resolve, 5))
    const heard = await listening.end()
    expect(heard).toEqual({ text: 'Hello there.', words: [{ text: 'Hello', start: 100, end: 400 }, { text: 'there.', start: 500, end: 900 }] })
    expect(partial).toEqual(['hello', 'Hello there.'])
    expect(made[0]!.url).toBe('wss://api.elevenlabs.io/v1/speech-to-text/realtime?model_id=scribe_v2_realtime&audio_format=pcm_16000&commit_strategy=manual&include_timestamps=true')
    expect(made[0]!.options.headers).toEqual({ 'xi-api-key': 'KEY' })
    const sent = made[0]!.sent.map((message) => JSON.parse(message as string) as { message_type: string; audio_base_64: string; commit: boolean; sample_rate: number })
    expect(sent.map((message) => message.commit)).toEqual([false, true])
    expect(sent[0]).toEqual({ message_type: 'input_audio_chunk', audio_base_64: Buffer.from([1, 2]).toString('base64'), commit: false, sample_rate: 16000 })
    expect(made[0]!.readyState).toBe(3)
  })

  it('takes it for nothing said when the service found nothing to understand, and tells of an error', async () => {
    const quiet: FakeSocket[] = []
    const silent = elevenRecognizer(() => ({ key: 'KEY', url: '' }), () => '', fakeSocket((_sent, s) => s.give(JSON.stringify({ message_type: 'insufficient_audio_activity', error: 'too little' })), quiet)).listen(() => {})
    quiet[0]!.give(JSON.stringify({ message_type: 'session_started' }))
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await silent.end()).toEqual({ text: '' })
    const bad: FakeSocket[] = []
    const failing = elevenRecognizer(() => ({ key: 'KEY', url: '' }), () => '', fakeSocket(() => {}, bad)).listen(() => {})
    bad[0]!.give(JSON.stringify({ message_type: 'auth_error', error: 'You must be authenticated' }))
    await new Promise((resolve) => setTimeout(resolve, 5))
    await expect(failing.end()).rejects.toThrow('ElevenLabs 语音服务：You must be authenticated')
  })
})

describe('MiniMax', () => {
  it('speaks a sentence in one request, reads the sound from its hexadecimal, and fetches the words', async () => {
    const seen: Array<{ url: string; init?: RequestInit }> = []
    const fetcher = (async (url: string, init?: RequestInit) => {
      seen.push({ url, init })
      if (url === 'https://files.example/sub.json') return json([{ text: '你好。', time_begin: 0, time_end: 100, timestamped_words: [{ word: '你', time_begin: 0, time_end: 40 }, { word: '好', time_begin: 40, time_end: 100 }] }])
      return json({ data: { audio: Buffer.from(new Uint8Array(4800)).toString('hex'), status: 2, subtitle_file: 'https://files.example/sub.json' }, base_resp: { status_code: 0, status_msg: 'success' } })
    }) as unknown as typeof fetch
    const spoken = await minimaxSynthesizer(() => ({ key: 'KEY', url: '' }), () => ({ model: 'speech-2.8-turbo', voice: 'male-qn-qingse' }), fetcher).speak('你好。', none)
    expect(durationOf(spoken)).toBe(100)
    expect(spoken.words).toEqual([{ text: '你', start: 0, end: 40 }, { text: '好', start: 40, end: 100 }])
    expect(seen[0]!.url).toBe('https://api.minimax.cn/v1/t2a_v2')
    expect(seen[0]!.init!.headers).toMatchObject({ Authorization: 'Bearer KEY' })
    expect(JSON.parse(seen[0]!.init!.body as string)).toMatchObject({ model: 'speech-2.8-turbo', text: '你好。', stream: false, voice_setting: { voice_id: 'male-qn-qingse' }, audio_setting: { sample_rate: 24000, format: 'pcm', channel: 1 }, subtitle_enable: true, subtitle_type: 'word' })
  })

  it('speaks without the words when their file cannot be had, and tells of a refusal that comes as an answer', async () => {
    const noFile = (async (url: string) => (url.endsWith('t2a_v2') ? json({ data: { audio: '0000', subtitle_file: 'https://files.example/gone' }, base_resp: { status_code: 0 } }) : new Response('gone', { status: 404 }))) as unknown as typeof fetch
    const spoken = await minimaxSynthesizer(() => ({ key: 'KEY', url: 'https://api.minimax.io' }), () => ({ model: 'm', voice: 'v' }), noFile).speak('a', none)
    expect(spoken.words).toBeUndefined()
    expect(spoken.pcm.byteLength).toBe(2)
    const refuse = (async () => json({ data: null, base_resp: { status_code: 1004, status_msg: 'login fail' } })) as unknown as typeof fetch
    await expect(minimaxSynthesizer(() => ({ key: 'KEY', url: '' }), () => ({ model: 'm', voice: 'v' }), refuse).speak('a', none)).rejects.toThrow('MiniMax 语音服务：1004 login fail')
    // A passage that has no words of its own stands as one.
    expect(minimaxWords([{ text: '一句。', time_begin: 5, time_end: 9 }])).toEqual([{ text: '一句。', start: 5, end: 9 }])
    expect(minimaxWords('nothing')).toEqual([])
  })

  it('listens by keeping the sound until the reader stops and sending it as one file', async () => {
    let sent: { url: string; init: RequestInit } | null = null
    const fetcher = (async (url: string, init: RequestInit) => {
      sent = { url, init }
      return json({ text: ' 你好 ', duration: 1 })
    }) as unknown as typeof fetch
    const recognizer = minimaxRecognizer(() => ({ key: 'KEY', url: '' }), () => 'asr-1.0', fetcher)
    const listening = recognizer.listen(() => {})
    listening.send(new Uint8Array(3200))
    listening.send(new Uint8Array(3200))
    expect(await listening.end()).toEqual({ text: '你好' })
    expect(sent!.url).toBe('https://api.minimax.cn/v1/speech_to_text')
    const form = sent!.init.body as FormData
    expect(form.get('model')).toBe('asr-1.0')
    const file = form.get('file') as File
    expect([file.name, file.type, file.size]).toEqual(['speech.wav', 'audio/wav', 6444])
    // Next to nothing is not sent at all.
    sent = null
    const short = recognizer.listen(() => {})
    short.send(new Uint8Array(100))
    expect(await short.end()).toEqual({ text: '' })
    expect(sent).toBeNull()
  })
})

describe('Azure', () => {
  it('speaks over a connection it keeps, and counts the words in milliseconds', async () => {
    const opened: Array<{ region: string; voice: string; closed: boolean }> = []
    const open = (access: { region: string }, voice: string) => {
      const mine = { region: access.region, voice, closed: false }
      opened.push(mine)
      return {
        speak: async (text: string) => {
          if (text === 'bad') throw new Error('voice not found')
          return { audio: new Uint8Array(4800).buffer, words: [{ text: '你好', offset: 500_000, duration: 300_000 }] }
        },
        close: () => void (mine.closed = true),
      }
    }
    let voice = 'zh-CN-XiaoxiaoNeural'
    const synthesizer = azureSynthesizer(() => ({ key: 'KEY', region: 'eastus' }), () => voice, open)
    const spoken = await synthesizer.speak('你好', none)
    expect(spoken.rate).toBe(24000)
    expect(spoken.words).toEqual([{ text: '你好', start: 50, end: 80 }])
    await synthesizer.speak('再来', none)
    expect(opened.length).toBe(1)
    // Another voice is another connection, and so is one that failed.
    voice = 'de-DE-KatjaNeural'
    await synthesizer.speak('Hallo', none)
    expect(opened.map((o) => [o.voice, o.closed])).toEqual([['zh-CN-XiaoxiaoNeural', true], ['de-DE-KatjaNeural', false]])
    await expect(synthesizer.speak('bad', none)).rejects.toThrow('Azure 语音服务：voice not found')
    expect(opened[1]!.closed).toBe(true)
    await expect(azureSynthesizer(() => ({ key: 'KEY', region: ' ' }), () => voice, open).speak('a', none)).rejects.toThrow('区域')
  })

  it('reads the languages to listen for and the words of a passage', () => {
    expect(azureLanguages(' zh-CN， en-US,de-DE , en-US fr-FR;ja-JP ')).toEqual(['zh-CN', 'en-US', 'de-DE', 'fr-FR'])
    expect(azureLanguages(' ')).toEqual(['zh-CN'])
    expect(azureWords(JSON.stringify({ NBest: [{ Words: [{ Word: 'hello', Offset: 1_000_000, Duration: 2_000_000 }, { Word: 'x' }] }] }))).toEqual([{ text: 'hello', start: 100, end: 300 }])
    expect(azureWords('not json')).toEqual([])
  })

  it('listens: hands on the sound, puts the passages together, and ends when the service is through', async () => {
    let hearing: AzureHearing | null = null
    const log: string[] = []
    const open = (_access: unknown, languages: string[], told: AzureHearing) => {
      hearing = told
      log.push(`open ${languages.join('+')}`)
      return { write: (pcm: Uint8Array) => void log.push(`write ${pcm.byteLength}`), finish: () => (log.push('finish'), queueMicrotask(() => told.stopped())), close: () => void log.push('close') }
    }
    const partial: string[] = []
    const listening = azureRecognizer(() => ({ key: 'KEY', region: 'eastus' }), () => 'en-US, zh-CN', open).listen((text) => partial.push(text))
    listening.send(new Uint8Array(320))
    hearing!.partial('hello')
    hearing!.final('Hello.', JSON.stringify({ NBest: [{ Words: [{ Word: 'hello', Offset: 0, Duration: 4_000_000 }] }] }))
    hearing!.partial('how')
    hearing!.final('How are you?', '')
    expect(await listening.end()).toEqual({ text: 'Hello. How are you?', words: [{ text: 'hello', start: 0, end: 400 }] })
    expect(partial).toEqual(['hello', 'Hello.', 'Hello. how', 'Hello. How are you?'])
    expect(log).toEqual(['open en-US+zh-CN', 'write 320', 'finish', 'close'])
  })

  it('writes Chinese passages one after the other, and tells of a failure when it is asked what was said', async () => {
    let hearing: AzureHearing | null = null
    const open = (_access: unknown, _languages: string[], told: AzureHearing) => {
      hearing = told
      return { write: () => {}, finish: () => queueMicrotask(() => told.stopped()), close: () => {} }
    }
    const listening = azureRecognizer(() => ({ key: 'KEY', region: 'eastus' }), () => 'zh-CN', open).listen(() => {})
    hearing!.final('你好。', '')
    hearing!.final('这是什么？', '')
    expect((await listening.end()).text).toBe('你好。这是什么？')
    const failing = azureRecognizer(() => ({ key: 'KEY', region: 'eastus' }), () => 'zh-CN', open).listen(() => {})
    hearing!.failed('401 Unauthorized')
    await expect(failing.end()).rejects.toThrow('Azure 语音服务：401 Unauthorized')
    await expect(azureRecognizer(() => ({ key: '', region: 'eastus' }), () => '', open).listen(() => {}).end()).rejects.toThrow('密钥')
  })
})
