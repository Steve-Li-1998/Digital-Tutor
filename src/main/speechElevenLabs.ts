import type { TimedWord } from '../shared/lesson'
import { t } from './i18n'
import { SpeechFailure, nodeSocket, refusal, samplesOf, type Heard, type Listening, type Recognizer, type Sock, type Socket, type Spoken, type Synthesizer } from './speech'

/**
 * ElevenLabs. Speaking is one request that answers with the sound and with when each character is heard
 * (`/v1/text-to-speech/{voice}/with-timestamps`). Listening is a WebSocket (`/v1/speech-to-text/realtime`) that
 * is sent the sound in pieces and says what it has understood so far; what was said is asked for by committing
 * once, when the reader has stopped.
 *
 * Written from the documentation as it stood on 2026-12-30 (elevenlabs.io/docs/api-reference: text-to-speech
 * convert-with-timestamps, speech-to-text v-1-speech-to-text-realtime). It does not say how the samples of
 * `pcm_…` lie: 16 bits, the low byte first, one channel is taken, as its own examples send them.
 */

export const ELEVEN_URL = 'https://api.elevenlabs.io'

const SPEAK_RATE = 24000
const LISTEN_RATE = 16000
/** How long the server is waited on: to begin, and to say what was said once that is asked for. */
const PATIENCE_MS = 20_000
/** How long the times of the words are waited for once the text has come without them. */
const WORDS_MS = 1500

export interface ElevenAccess {
  /** Where the service is reached. Empty: the address every account has. An account kept in one region has one of its own. */
  url: string
  key: string
}

const base = (access: ElevenAccess): string => (access.url.trim() || ELEVEN_URL).replace(/\/+$/, '')

interface Alignment {
  characters?: string[]
  character_start_times_seconds?: number[]
  character_end_times_seconds?: number[]
}

/** When each character is heard, in milliseconds: every character that is not a space as a word of its own. */
export function elevenWords(alignment: Alignment | null | undefined): TimedWord[] {
  const words: TimedWord[] = []
  const characters = alignment?.characters ?? []
  for (let i = 0; i < characters.length; i++) {
    const start = alignment!.character_start_times_seconds?.[i]
    const end = alignment!.character_end_times_seconds?.[i]
    if (!characters[i]!.trim() || !Number.isFinite(start) || !Number.isFinite(end)) continue
    words.push({ text: characters[i]!, start: start! * 1000, end: end! * 1000 })
  }
  return words
}

export function elevenSynthesizer(access: () => ElevenAccess, voice: () => { model: string; voice: string }, fetcher: typeof fetch = fetch): Synthesizer {
  return {
    async speak(text, signal): Promise<Spoken> {
      const at = access()
      if (!at.key) throw new SpeechFailure(t('还没有填写 ElevenLabs 的 API Key。'))
      const { model, voice: name } = voice()
      if (!name.trim()) throw new SpeechFailure(t('还没有填写 ElevenLabs 的音色 ID。'))
      const response = await fetcher(`${base(at)}/v1/text-to-speech/${encodeURIComponent(name.trim())}/with-timestamps?output_format=pcm_${SPEAK_RATE}`, {
        method: 'POST',
        signal,
        headers: { 'xi-api-key': at.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, ...(model.trim() ? { model_id: model.trim() } : {}) }),
      })
      if (!response.ok) throw new SpeechFailure(t('ElevenLabs 语音服务：{detail}', { detail: await refusal(response) }))
      const answer = (await response.json()) as { audio_base64?: string; alignment?: Alignment | null }
      if (typeof answer.audio_base64 !== 'string') throw new SpeechFailure(t('ElevenLabs 语音服务：{detail}', { detail: t('回应里没有声音') }))
      const words = elevenWords(answer.alignment)
      return { pcm: samplesOf(new Uint8Array(Buffer.from(answer.audio_base64, 'base64'))), rate: SPEAK_RATE, ...(words.length ? { words } : {}) }
    },
  }
}

interface ServerMessage {
  message_type?: string
  text?: string
  error?: string
  words?: Array<{ text?: string; start?: number; end?: number; type?: string }>
}

/** Messages that say nothing could be made of the sound: nothing was said, and that is no failure. */
const NOTHING_SAID = new Set(['insufficient_audio_activity', 'commit_throttled'])

export function elevenRecognizer(access: () => ElevenAccess, model: () => string, make: Socket = nodeSocket()): Recognizer {
  return {
    rate: LISTEN_RATE,
    listen(onPartial): Listening {
      /** Sound that came before the server was ready for it. */
      let waiting: Uint8Array[] | null = []
      let ended = false
      let socket: Sock | null = null
      let text = ''
      let words: TimedWord[] = []
      let settle: (error?: unknown) => void = () => {}
      const chunk = (pcm: Uint8Array, commit: boolean): string =>
        JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64'), commit, sample_rate: LISTEN_RATE })
      let timer: ReturnType<typeof setTimeout> | undefined
      const wait = (ms: number, then: () => void): void => {
        clearTimeout(timer)
        timer = setTimeout(then, ms)
      }
      // A commit wants sound to go with: a tenth of a second of silence is sent with it.
      const commit = (): void => {
        socket?.send(chunk(new Uint8Array((LISTEN_RATE / 10) * 2), true))
        wait(PATIENCE_MS, () => settle(new SpeechFailure(t('ElevenLabs 的语音服务没有及时回应。'))))
      }
      const running = new Promise<void>((resolve, reject) => {
        settle = (error) => {
          clearTimeout(timer)
          if (error) reject(error)
          else resolve()
        }
        const at = access()
        if (!at.key) return settle(new SpeechFailure(t('还没有填写 ElevenLabs 的 API Key。')))
        const query = new URLSearchParams({ model_id: model().trim() || 'scribe_v2_realtime', audio_format: `pcm_${LISTEN_RATE}`, commit_strategy: 'manual', include_timestamps: 'true' })
        try {
          socket = new make(`${base(at).replace(/^http/i, 'ws')}/v1/speech-to-text/realtime?${query}`, { headers: { 'xi-api-key': at.key } })
        } catch (error) {
          return settle(new SpeechFailure(error instanceof Error ? error.message : String(error)))
        }
        const opened = socket
        wait(PATIENCE_MS, () => settle(new SpeechFailure(t('ElevenLabs 的语音服务没有及时回应。'))))
        // A refused handshake says no more than that it failed: a wrong key is the usual reason.
        opened.addEventListener('error', () => settle(new SpeechFailure(t('连不上 ElevenLabs 的语音服务。请检查地址和 API Key。'))))
        opened.addEventListener('close', () => settle(new SpeechFailure(t('和 ElevenLabs 语音服务的连接断开了。'))))
        opened.addEventListener('message', ((received: { data: unknown }) => {
          if (typeof received.data !== 'string') return
          let message: ServerMessage
          try {
            message = JSON.parse(received.data) as ServerMessage
          } catch {
            return
          }
          const kind = message.message_type ?? ''
          if (kind === 'session_started') {
            clearTimeout(timer)
            for (const sound of waiting ?? []) opened.send(chunk(sound, false))
            waiting = null
            if (ended) commit()
          } else if (kind === 'partial_transcript') {
            onPartial(message.text ?? '')
          } else if (kind === 'committed_transcript') {
            text = message.text ?? ''
            onPartial(text)
            // The same text follows with the times of its words; should it not, the text stands without them.
            if (ended) wait(WORDS_MS, () => settle())
          } else if (kind === 'committed_transcript_with_timestamps') {
            text = message.text ?? text
            words = (message.words ?? []).flatMap((word): TimedWord[] =>
              word.type !== 'spacing' && typeof word.text === 'string' && Number.isFinite(word.start) && Number.isFinite(word.end) ? [{ text: word.text, start: word.start! * 1000, end: word.end! * 1000 }] : [],
            )
            if (ended) settle()
          } else if (NOTHING_SAID.has(kind)) {
            if (ended) settle()
          } else if (typeof message.error === 'string') {
            settle(new SpeechFailure(t('ElevenLabs 语音服务：{detail}', { detail: message.error || kind })))
          }
        }) as (event: never) => void)
      })
      // Until `end` is waited on, nobody hears of a failure: it is told then.
      running.catch(() => {})
      const close = (): void => socket?.close()
      return {
        send(pcm) {
          if (ended) return
          if (waiting) waiting.push(pcm)
          else socket?.send(chunk(pcm, false))
        },
        async end(): Promise<Heard> {
          ended = true
          if (!waiting) commit()
          try {
            await running
          } finally {
            close()
          }
          return { text: text.trim(), ...(words.length ? { words } : {}) }
        },
        cancel() {
          ended = true
          settle(new DOMException('aborted', 'AbortError'))
          close()
        },
      }
    },
  }
}
