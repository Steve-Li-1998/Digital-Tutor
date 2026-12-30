import type { TimedWord } from '../shared/lesson'
import { t } from './i18n'
import { SpeechFailure, joined, refusal, samplesOf, wavOf, type Heard, type Listening, type Recognizer, type Spoken, type Synthesizer } from './speech'

/**
 * MiniMax. Speaking is one request (`/v1/t2a_v2`) that answers with the sound, written in hexadecimal, and
 * with the address of a file that says when each word is heard. Listening takes a file only
 * (`/v1/speech_to_text`): what the reader says is kept until they have stopped and sent as one WAV file, so
 * nothing is understood while they speak.
 *
 * Written from the documentation as it stood on 2026-12-30 (platform.minimax.io/docs/api-reference:
 * speech-t2a-http, speech-to-text, and the same pages of the platform in China). It does not say how the
 * samples of `pcm` lie, nor how the file of the words is laid out. Both were seen on the platform in China on
 * 2026-12-31: one channel of 16 bits, the low byte first, with no head before the samples; and the file is a
 * list of passages, each with its words under `timestamped_words`. A mark of punctuation comes as a word.
 */

/** The platform in China. The international one is `https://api.minimax.io`; a key belongs to one of them. */
export const MINIMAX_URL = 'https://api.minimax.cn'

const SPEAK_RATE = 24000
const LISTEN_RATE = 16000
/** Less sound than this, in milliseconds, is not sent to be understood: the service takes no file that short. */
const LEAST_MS = 100

export interface MinimaxAccess {
  /** Where the service is reached. Empty: the platform in China. */
  url: string
  key: string
}

const base = (access: MinimaxAccess): string => (access.url.trim() || MINIMAX_URL).replace(/\/+$/, '')

interface Passage {
  text?: string
  time_begin?: number
  time_end?: number
  timestamped_words?: Array<{ word?: string; time_begin?: number; time_end?: number }> | null
}

/** The words of the file that tells when each is heard, in milliseconds; a passage without words of its own stands as one. */
export function minimaxWords(file: unknown): TimedWord[] {
  const passages = (Array.isArray(file) ? file : []) as Passage[]
  const timed = (text: unknown, start: unknown, end: unknown): TimedWord[] =>
    typeof text === 'string' && text.trim() && Number.isFinite(start) && Number.isFinite(end) ? [{ text, start: start as number, end: end as number }] : []
  return passages.flatMap((passage) =>
    passage?.timestamped_words?.length ? passage.timestamped_words.flatMap((word) => timed(word?.word, word?.time_begin, word?.time_end)) : timed(passage?.text, passage?.time_begin, passage?.time_end),
  )
}

interface SpokenAnswer {
  data?: { audio?: string; subtitle_file?: string } | null
  base_resp?: { status_code?: number; status_msg?: string }
}

export function minimaxSynthesizer(access: () => MinimaxAccess, voice: () => { model: string; voice: string }, fetcher: typeof fetch = fetch): Synthesizer {
  return {
    async speak(text, signal): Promise<Spoken> {
      const at = access()
      if (!at.key) throw new SpeechFailure(t('还没有填写 MiniMax 的 API Key。'))
      const { model, voice: name } = voice()
      const response = await fetcher(`${base(at)}/v1/t2a_v2`, {
        method: 'POST',
        signal,
        headers: { Authorization: `Bearer ${at.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model.trim(),
          text,
          stream: false,
          voice_setting: { voice_id: name.trim() },
          audio_setting: { sample_rate: SPEAK_RATE, format: 'pcm', channel: 1 },
          language_boost: 'auto',
          output_format: 'hex',
          subtitle_enable: true,
          subtitle_type: 'word',
        }),
      })
      if (!response.ok) throw new SpeechFailure(t('MiniMax 语音服务：{detail}', { detail: await refusal(response) }))
      const answer = (await response.json()) as SpokenAnswer
      // A request that was refused is answered like one that was not: the answer itself says which.
      if (answer.base_resp?.status_code) throw new SpeechFailure(t('MiniMax 语音服务：{detail}', { detail: `${answer.base_resp.status_code} ${answer.base_resp.status_msg ?? ''}`.trim() }))
      if (typeof answer.data?.audio !== 'string' || !answer.data.audio) throw new SpeechFailure(t('MiniMax 语音服务：{detail}', { detail: t('回应里没有声音') }))
      const pcm = samplesOf(new Uint8Array(Buffer.from(answer.data.audio, 'hex')))
      let words: TimedWord[] = []
      if (typeof answer.data.subtitle_file === 'string' && /^https?:\/\//i.test(answer.data.subtitle_file)) {
        // The sound is what matters: without the words it is read at an even pace.
        try {
          const file = await fetcher(answer.data.subtitle_file, { signal })
          if (file.ok) words = minimaxWords(await file.json())
        } catch (error) {
          if (signal.aborted) throw error
        }
      }
      return { pcm, rate: SPEAK_RATE, ...(words.length ? { words } : {}) }
    },
  }
}

export function minimaxRecognizer(access: () => MinimaxAccess, model: () => string, fetcher: typeof fetch = fetch): Recognizer {
  return {
    rate: LISTEN_RATE,
    listen(): Listening {
      const chunks: Uint8Array[] = []
      const aborter = new AbortController()
      let ended = false
      return {
        send(pcm) {
          // What is handed over may be used again by whoever handed it: a copy is kept.
          if (!ended) chunks.push(pcm.slice())
        },
        async end(): Promise<Heard> {
          ended = true
          const at = access()
          if (!at.key) throw new SpeechFailure(t('还没有填写 MiniMax 的 API Key。'))
          const pcm = joined(chunks)
          if (pcm.byteLength < (LISTEN_RATE * 2 * LEAST_MS) / 1000) return { text: '' }
          const form = new FormData()
          form.set('model', model().trim() || 'asr-1.0')
          form.set('file', new Blob([wavOf(pcm, LISTEN_RATE) as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }), 'speech.wav')
          const response = await fetcher(`${base(at)}/v1/speech_to_text`, { method: 'POST', signal: aborter.signal, headers: { Authorization: `Bearer ${at.key}` }, body: form })
          if (!response.ok) throw new SpeechFailure(t('MiniMax 语音服务：{detail}', { detail: await refusal(response) }))
          const answer = (await response.json()) as { text?: string; base_resp?: { status_code?: number; status_msg?: string } }
          if (answer.base_resp?.status_code) throw new SpeechFailure(t('MiniMax 语音服务：{detail}', { detail: `${answer.base_resp.status_code} ${answer.base_resp.status_msg ?? ''}`.trim() }))
          return { text: (answer.text ?? '').trim() }
        },
        cancel() {
          ended = true
          aborter.abort()
        },
      }
    },
  }
}
