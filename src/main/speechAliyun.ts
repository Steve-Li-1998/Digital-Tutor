import { randomUUID } from 'node:crypto'
import type { TimedWord } from '../shared/lesson'
import { t } from './i18n'
import { SpeechFailure, nodeSocket, type Heard, type Listening, type Recognizer, type Sock, type Socket, type Spoken, type Synthesizer } from './speech'

/**
 * Alibaba Cloud Model Studio (百炼 / DashScope): speech both ways over one WebSocket protocol. A task is begun
 * with `run-task`, fed with `continue-task` (text) or binary frames (sound), and ended with `finish-task`; the
 * server answers with `task-started`, `result-generated`, and `task-finished` or `task-failed`. CosyVoice and
 * Qwen-Audio-TTS speak it, and Paraformer, Fun-ASR and Qwen-Audio-ASR listen by it.
 *
 * Written from the documentation as it stood on 2026-12-28 (help.aliyun.com/zh/model-studio:
 * cosyvoice-websocket-api, cosyvoice-server-events, fun-asr-realtime-websocket-api and the pages beside them).
 */

export const ALIYUN_URL = 'wss://dashscope.aliyuncs.com/api-ws/v1/inference'

/** The rate sound is asked for and sent at. */
const SPEAK_RATE = 24000
const LISTEN_RATE = 16000
/** How long the server is waited on to say that a task has begun, or that it is over. */
const PATIENCE_MS = 20_000

export interface AliyunAccess {
  /** Where the service is reached. Empty: the address every account has. A workspace has one of its own. */
  url: string
  key: string
}

interface ServerEvent {
  header?: { event?: string; task_id?: string; error_code?: string; error_message?: string }
  payload?: { output?: { type?: string; sentence?: RawSentence } }
}

interface RawSentence {
  index?: number
  text?: string
  begin_time?: number | null
  end_time?: number | null
  sentence_end?: boolean
  heartbeat?: boolean
  words?: Array<{ text?: string; begin_time?: number; end_time?: number; punctuation?: string }>
}

function connect(access: AliyunAccess, make: Socket): Promise<Sock> {
  if (!access.key) return Promise.reject(new SpeechFailure(t('还没有填写阿里云的 API Key。')))
  return new Promise((resolve, reject) => {
    let socket: Sock
    try {
      socket = new make(access.url.trim() || ALIYUN_URL, { headers: { Authorization: `Bearer ${access.key}` } })
    } catch (error) {
      reject(new SpeechFailure(error instanceof Error ? error.message : String(error)))
      return
    }
    socket.binaryType = 'arraybuffer'
    socket.addEventListener('open', () => resolve(socket), { once: true })
    // A refused handshake says no more than that it failed: a wrong key is the usual reason.
    socket.addEventListener('error', () => reject(new SpeechFailure(t('连不上阿里云的语音服务。请检查地址和 API Key。'))), { once: true })
  })
}

const message = (action: string, task: string, payload: object): string => JSON.stringify({ header: { action, task_id: task, streaming: 'duplex' }, payload })

const failure = (event: ServerEvent): SpeechFailure => new SpeechFailure(t('阿里云语音服务：{detail}', { detail: event.header?.error_message || event.header?.error_code || t('任务失败，没有说明原因') }))

/**
 * Runs one task on a socket. `started` is called once the server has taken it; `onEvent` and `onSound` get
 * what it sends. Resolves when the server says the task is finished.
 */
function task(socket: Sock, id: string, begin: string, handlers: { started: () => void; onEvent: (event: ServerEvent) => void; onSound: (sound: Uint8Array) => void }, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer = setTimeout(() => done(new SpeechFailure(t('阿里云的语音服务没有及时回应。'))), PATIENCE_MS)
    const done = (error?: unknown): void => {
      clearTimeout(timer)
      socket.removeEventListener('message', onMessage)
      socket.removeEventListener('close', onClose)
      signal?.removeEventListener('abort', onAbort)
      if (error) reject(error)
      else resolve()
    }
    const onAbort = (): void => done(new DOMException('aborted', 'AbortError'))
    const onClose = (): void => done(new SpeechFailure(t('和阿里云语音服务的连接断开了。')))
    const onMessage = (received: MessageEvent): void => {
      // As long as something comes, the server is at work.
      clearTimeout(timer)
      timer = setTimeout(() => done(new SpeechFailure(t('阿里云的语音服务没有及时回应。'))), PATIENCE_MS)
      if (typeof received.data !== 'string') {
        handlers.onSound(new Uint8Array(received.data as ArrayBuffer))
        return
      }
      let event: ServerEvent
      try {
        event = JSON.parse(received.data) as ServerEvent
      } catch {
        return
      }
      if (event.header?.task_id !== id) return
      const kind = event.header.event
      if (kind === 'task-started') handlers.started()
      else if (kind === 'result-generated') handlers.onEvent(event)
      else if (kind === 'task-finished') done()
      else if (kind === 'task-failed') done(failure(event))
    }
    if (signal?.aborted) return onAbort()
    socket.addEventListener('message', onMessage)
    socket.addEventListener('close', onClose)
    signal?.addEventListener('abort', onAbort)
    socket.send(begin)
  })
}

/** The words of the sentences a task was spoken in, on one clock that starts with the sound. */
export function aliyunWords(sentences: ReadonlyMap<number, NonNullable<RawSentence['words']>>): TimedWord[] {
  const words: TimedWord[] = []
  let offset = 0
  for (const index of [...sentences.keys()].sort((a, b) => a - b)) {
    const raw = sentences.get(index)!.filter((word) => typeof word.text === 'string' && Number.isFinite(word.begin_time) && Number.isFinite(word.end_time))
    if (!raw.length) continue
    // The documentation does not say whether a later sentence counts from its own start or from the task's:
    // one that begins before the sentence ahead of it ended counts from its own.
    const last = words.at(-1)?.end ?? 0
    if (raw[0]!.begin_time! < last) offset = last
    for (const word of raw) words.push({ text: word.text!, start: word.begin_time! + offset, end: word.end_time! + offset })
  }
  return words
}

export function aliyunSynthesizer(access: () => AliyunAccess, voice: () => { model: string; voice: string }, make: Socket = nodeSocket()): Synthesizer {
  /** A connection whose last task ended as it should: the next sentence goes over it. */
  let idle: Sock | null = null
  return {
    async speak(text, signal): Promise<Spoken> {
      const socket = idle?.readyState === 1 ? idle : await connect(access(), make)
      idle = null
      const id = randomUUID()
      const chunks: Uint8Array[] = []
      const sentences = new Map<number, NonNullable<RawSentence['words']>>()
      const { model, voice: name } = voice()
      const begin = message('run-task', id, {
        task_group: 'audio', task: 'tts', function: 'SpeechSynthesizer', model,
        parameters: { text_type: 'PlainText', voice: name, format: 'pcm', sample_rate: SPEAK_RATE, word_timestamp_enabled: true },
        input: {},
      })
      try {
        await task(socket, id, begin, {
          started: () => {
            socket.send(message('continue-task', id, { input: { text } }))
            socket.send(message('finish-task', id, { input: {} }))
          },
          onEvent: (event) => {
            const sentence = event.payload?.output?.sentence
            // The list grows with every event of a sentence and its last entry may still change: the latest stands.
            if (sentence?.words?.length) sentences.set(sentence.index ?? 0, sentence.words)
          },
          onSound: (sound) => chunks.push(sound),
        }, signal)
      } catch (error) {
        // A task left unfinished cannot be followed by another on the same connection.
        socket.close()
        throw error
      }
      idle = socket
      const pcm = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0))
      let at = 0
      for (const chunk of chunks) {
        pcm.set(chunk, at)
        at += chunk.byteLength
      }
      const words = aliyunWords(sentences)
      return { pcm, rate: SPEAK_RATE, ...(words.length ? { words } : {}) }
    },
  }
}

export function aliyunRecognizer(access: () => AliyunAccess, model: () => string, make: Socket = nodeSocket()): Recognizer {
  return {
    rate: LISTEN_RATE,
    listen(onPartial): Listening {
      const id = randomUUID()
      const aborter = new AbortController()
      /** Sound that came before the server was ready for it. */
      let waiting: Uint8Array[] | null = []
      let ended = false
      let socket: Sock | null = null
      const final = new Map<number, RawSentence>()
      let open: RawSentence | null = null
      let count = 0
      const textOf = (): string => [...[...final.keys()].sort((a, b) => a - b).map((key) => final.get(key)!.text ?? ''), open?.text ?? ''].join('')
      const finish = (): void => socket?.send(message('finish-task', id, { input: {} }))
      const running = connect(access(), make).then((connected) => {
        socket = connected
        const begin = message('run-task', id, { task_group: 'audio', task: 'asr', function: 'recognition', model: model(), parameters: { format: 'pcm', sample_rate: LISTEN_RATE }, input: {} })
        return task(connected, id, begin, {
          started: () => {
            for (const sound of waiting ?? []) connected.send(sound)
            waiting = null
            if (ended) finish()
          },
          onEvent: (event) => {
            const sentence = event.payload?.output?.sentence
            if (!sentence || sentence.heartbeat) return
            if (sentence.sentence_end) {
              final.set(count++, sentence)
              open = null
            } else open = sentence
            onPartial(textOf())
          },
          onSound: () => {},
        }, aborter.signal)
      })
      // Until `end` is waited on, nobody hears of a failure: it is told then.
      running.catch(() => {})
      const close = (): void => socket?.close()
      return {
        send(pcm) {
          if (ended) return
          if (waiting) waiting.push(pcm)
          else socket?.send(pcm)
        },
        async end(): Promise<Heard> {
          ended = true
          if (!waiting) finish()
          try {
            await running
          } finally {
            close()
          }
          const words: TimedWord[] = []
          for (const key of [...final.keys()].sort((a, b) => a - b)) {
            for (const word of final.get(key)!.words ?? []) {
              if (typeof word.text === 'string' && Number.isFinite(word.begin_time) && Number.isFinite(word.end_time)) words.push({ text: word.text, start: word.begin_time!, end: word.end_time! })
            }
          }
          return { text: textOf().trim(), ...(words.length ? { words } : {}) }
        },
        cancel() {
          ended = true
          aborter.abort()
          close()
        },
      }
    },
  }
}
