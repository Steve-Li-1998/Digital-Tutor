import { randomUUID } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { TimedWord } from '../shared/lesson'
import { t } from './i18n'
import { SpeechFailure, nodeSocket, type Heard, type Listening, type Recognizer, type Sock, type Socket, type Spoken, type Synthesizer } from './speech'

/**
 * Volcengine (火山引擎, 豆包语音): speech both ways.
 *
 * Speaking goes over its streaming HTTPS interface: one request for a sentence, answered with lines of JSON
 * that carry the sound in pieces and, where the voice has them, when each word is spoken. Listening has only
 * a WebSocket interface with a framing of its own (a header of four bytes, then sizes and a compressed body).
 *
 * Written from the documentation as it stood on 2026-12-28 (docs.volcengine.com/docs/zh/doubao-voice:
 * http-chunked-sse-unidirectional-streaming-v3, large-model-streaming-automatic-speech-recognition-api-1).
 */

export const VOLC_SPEAK_URL = 'https://openspeech.bytedance.com/api/v3/tts/unidirectional'
export const VOLC_LISTEN_URL = 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async'

const SPEAK_RATE = 24000
const LISTEN_RATE = 16000
const PATIENCE_MS = 20_000
/** What ends a stream of speech as it should. */
const DONE = 20000000

export interface VolcAccess {
  /** The key of the new console; with `appId`, the access key of the old one. */
  key: string
  /** Only for an account of the old console, which names an app beside its key. */
  appId: string
}

/** The headers that say who asks, for either console. `app`: what the old console's header for the app is called here. */
function identity(access: VolcAccess, app: 'X-Api-App-Id' | 'X-Api-App-Key'): Record<string, string> {
  if (!access.key) throw new SpeechFailure(t('还没有填写火山引擎的 API Key。'))
  return access.appId.trim() ? { [app]: access.appId.trim(), 'X-Api-Access-Key': access.key } : { 'X-Api-Key': access.key }
}

interface SpokenLine {
  code?: number
  message?: string
  data?: string | null
  sentence?: { words?: Array<{ word?: string; startTime?: number; endTime?: number }> }
}

/** The words of a line of the answer, in milliseconds. The service counts in seconds, from the start of the request's sound. */
export function volcWords(sentence: SpokenLine['sentence']): TimedWord[] {
  return (sentence?.words ?? []).flatMap((word): TimedWord[] =>
    typeof word.word === 'string' && Number.isFinite(word.startTime) && Number.isFinite(word.endTime) ? [{ text: word.word, start: word.startTime! * 1000, end: word.endTime! * 1000 }] : [],
  )
}

export function volcSynthesizer(access: () => VolcAccess, voice: () => { resource: string; voice: string }, fetcher: typeof fetch = fetch): Synthesizer {
  return {
    async speak(text, signal): Promise<Spoken> {
      const { resource, voice: speaker } = voice()
      const response = await fetcher(VOLC_SPEAK_URL, {
        method: 'POST',
        signal,
        headers: { ...identity(access(), 'X-Api-App-Id'), 'X-Api-Resource-Id': resource, 'X-Api-Request-Id': randomUUID(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user: { uid: 'digital-tutor' },
          // When each word is spoken is asked for under two names: the voices of the first generation know the one, those of the second the other.
          req_params: { text, speaker, audio_params: { format: 'pcm', sample_rate: SPEAK_RATE, enable_timestamp: true, enable_subtitle: true } },
        }),
      })
      if (!response.ok || !response.body) throw new SpeechFailure(t('火山引擎语音服务：{detail}', { detail: `${response.status} ${(await response.text().catch(() => '')).slice(0, 300)}`.trim() }))
      const chunks: Buffer[] = []
      const words: TimedWord[] = []
      const take = (line: string): void => {
        if (!line.trim()) return
        let parsed: SpokenLine
        try {
          parsed = JSON.parse(line) as SpokenLine
        } catch {
          return
        }
        if (parsed.code && parsed.code !== DONE) throw new SpeechFailure(t('火山引擎语音服务：{detail}', { detail: String(parsed.message || parsed.code) }))
        if (typeof parsed.data === 'string' && parsed.data) chunks.push(Buffer.from(parsed.data, 'base64'))
        words.push(...volcWords(parsed.sentence))
      }
      const decoder = new TextDecoder()
      let pending = ''
      for await (const piece of response.body as unknown as AsyncIterable<Uint8Array>) {
        pending += decoder.decode(piece, { stream: true })
        const lines = pending.split('\n')
        pending = lines.pop()!
        lines.forEach(take)
      }
      take(pending + decoder.decode())
      const pcm = new Uint8Array(Buffer.concat(chunks))
      return { pcm, rate: SPEAK_RATE, ...(words.length ? { words: words.sort((a, b) => a.start - b.start) } : {}) }
    },
  }
}

// ---- listening: the frames ----

const CLIENT_REQUEST = 0b0001
const CLIENT_SOUND = 0b0010
const SERVER_RESPONSE = 0b1001
const SERVER_ERROR = 0b1111
/** In the flags: the last packet of the sound. */
const LAST = 0b0010

/** A frame of the client's: its kind and flags, whether its body is JSON, and the body, compressed. */
export function volcFrame(kind: number, flags: number, json: boolean, body: Uint8Array): Uint8Array {
  const packed = gzipSync(body)
  const frame = Buffer.alloc(8 + packed.byteLength)
  // Version 1 and a header of four bytes; the kind and its flags; how the body is written and that it is compressed.
  frame.set([0x11, (kind << 4) | flags, ((json ? 1 : 0) << 4) | 1, 0], 0)
  frame.writeUInt32BE(packed.byteLength, 4)
  frame.set(packed, 8)
  return new Uint8Array(frame)
}

export interface VolcReply {
  last: boolean
  /** What the server says: the result so far, or of an error what it was. */
  body: unknown
  error: number | null
}

/** Reads a frame of the server's. Null when it is none this app knows. */
export function readVolcFrame(data: Uint8Array): VolcReply | null {
  const frame = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (frame.byteLength < 8) return null
  const kind = frame[1]! >> 4
  const flags = frame[1]! & 0x0f
  const json = frame[2]! >> 4 === 1
  const packed = (frame[2]! & 0x0f) === 1
  let at = (frame[0]! & 0x0f) * 4
  let error: number | null = null
  if (kind === SERVER_RESPONSE) {
    // A number of its own in the order of the packets, where the flags say there is one.
    if (flags & 0b0001) at += 4
    if (flags & 0b0100) at += 4
  } else if (kind === SERVER_ERROR) {
    error = frame.readUInt32BE(at)
    at += 4
  } else return null
  if (frame.byteLength < at + 4) return null
  const size = frame.readUInt32BE(at)
  let body: Buffer = frame.subarray(at + 4, at + 4 + size)
  if (packed && body.byteLength) body = gunzipSync(body)
  let read: unknown = body.toString('utf8')
  if (json || kind === SERVER_ERROR) {
    try {
      read = JSON.parse(read as string)
    } catch {
      // Left as the text it is.
    }
  }
  return { last: (flags & LAST) !== 0, body: read, error }
}

interface Recognized {
  result?: { text?: string; utterances?: Array<{ text?: string; definite?: boolean; words?: Array<{ text?: string; start_time?: number; end_time?: number }> }> }
}

export function volcRecognizer(access: () => VolcAccess, resource: () => string, make: Socket = nodeSocket()): Recognizer {
  return {
    rate: LISTEN_RATE,
    listen(onPartial): Listening {
      let latest: Recognized = {}
      let waiting: Uint8Array[] | null = []
      let ended = false
      let settle: { resolve: () => void; reject: (error: unknown) => void } | null = null
      let failed: unknown = null
      let over = false
      let socket: Sock | null = null
      let timer: ReturnType<typeof setTimeout> | null = null
      const finish = (error?: unknown): void => {
        if (over) return
        over = true
        if (timer) clearTimeout(timer)
        failed = error ?? null
        if (error) settle?.reject(error)
        else settle?.resolve()
        socket?.close()
      }
      const sound = (pcm: Uint8Array, last: boolean): Uint8Array => volcFrame(CLIENT_SOUND, last ? LAST : 0, false, pcm)
      try {
        socket = new make(VOLC_LISTEN_URL, { headers: { ...identity(access(), 'X-Api-App-Key'), 'X-Api-Resource-Id': resource(), 'X-Api-Connect-Id': randomUUID() } })
        socket.binaryType = 'arraybuffer'
        const opened = socket
        opened.addEventListener('open', () => {
          const request = { user: { uid: 'digital-tutor' }, audio: { format: 'pcm', codec: 'raw', rate: LISTEN_RATE, bits: 16, channel: 1 }, request: { model_name: 'bigmodel', enable_itn: true, enable_punc: true, show_utterances: true, result_type: 'full' } }
          opened.send(volcFrame(CLIENT_REQUEST, 0, true, new TextEncoder().encode(JSON.stringify(request))))
          for (const pcm of waiting ?? []) opened.send(sound(pcm, false))
          waiting = null
          if (ended) opened.send(sound(new Uint8Array(), true))
        })
        opened.addEventListener('message', (received: MessageEvent) => {
          // A frame of text is the server's way of saying that something is wrong.
          if (typeof received.data === 'string') return finish(new SpeechFailure(t('火山引擎语音服务：{detail}', { detail: received.data.slice(0, 300) })))
          const reply = readVolcFrame(new Uint8Array(received.data as ArrayBuffer))
          if (!reply) return
          if (reply.error !== null) {
            const told = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body)
            return finish(new SpeechFailure(t('火山引擎语音服务：{detail}', { detail: `${reply.error} ${told.slice(0, 300)}` })))
          }
          if (reply.body && typeof reply.body === 'object') {
            latest = reply.body as Recognized
            if (typeof latest.result?.text === 'string') onPartial(latest.result.text)
          }
          if (reply.last) finish()
        })
        opened.addEventListener('error', () => finish(new SpeechFailure(t('连不上火山引擎的语音服务。请检查 API Key 和资源 ID。'))))
        opened.addEventListener('close', () => finish(ended ? undefined : new SpeechFailure(t('和火山引擎语音服务的连接断开了。'))))
      } catch (error) {
        finish(error instanceof SpeechFailure ? error : new SpeechFailure(error instanceof Error ? error.message : String(error)))
      }
      return {
        send(pcm) {
          if (ended || over) return
          if (waiting) waiting.push(pcm)
          else socket?.send(sound(pcm, false))
        },
        async end(): Promise<Heard> {
          ended = true
          if (!over) {
            if (!waiting) socket?.send(sound(new Uint8Array(), true))
            timer = setTimeout(() => finish(new SpeechFailure(t('火山引擎的语音服务没有及时回应。'))), PATIENCE_MS)
            await new Promise<void>((resolve, reject) => (settle = { resolve, reject }))
          } else if (failed) throw failed
          const words = (latest.result?.utterances ?? []).flatMap((utterance) =>
            (utterance.words ?? []).flatMap((word): TimedWord[] =>
              typeof word.text === 'string' && Number.isFinite(word.start_time) && Number.isFinite(word.end_time) ? [{ text: word.text, start: word.start_time!, end: word.end_time! }] : [],
            ),
          )
          return { text: (latest.result?.text ?? '').trim(), ...(words.length ? { words } : {}) }
        },
        cancel() {
          ended = true
          finish()
        },
      }
    },
  }
}
