import type { TimedWord } from '../shared/lesson'

/**
 * What a lesson needs of the services that speak and listen, whichever they are. Each service has a module of
 * its own that gives these two (see `speechAliyun.ts`, `speechVolc.ts`).
 */

/** A sentence as it sounds. */
export interface Spoken {
  /** The sound: one channel, 16-bit samples, the low byte first. */
  pcm: Uint8Array
  /** Samples a second. */
  rate: number
  /** When each word is spoken, where the service says. */
  words?: TimedWord[]
}

/** Turns text into speech, a sentence at a time. */
export interface Synthesizer {
  speak(text: string, signal: AbortSignal): Promise<Spoken>
}

/** Waits so many milliseconds, or fails as soon as the signal is aborted. */
const rest = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const stop = (): void => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })

const MINUTE = 60_000

/**
 * A synthesizer that keeps to so many requests a minute: a sentence that would be one too many waits until the
 * minute has room for it, instead of being sent and refused. `pace` is read anew for every sentence: the most
 * requests in any one minute (null: as many as there are), and the times of those sent, which whoever makes
 * this keeps, so that they outlast a lesson.
 */
export function paced(
  synth: Synthesizer,
  pace: () => { limit: number | null; sent: number[] },
  clock: { now(): number; rest(ms: number, signal: AbortSignal): Promise<void> } = { now: Date.now, rest },
): Synthesizer {
  return {
    async speak(text, signal) {
      for (;;) {
        const { limit, sent } = pace()
        if (!limit) break
        const now = clock.now()
        while (sent.length && sent[0] <= now - MINUTE) sent.shift()
        if (sent.length < limit) {
          sent.push(now)
          break
        }
        await clock.rest(sent[sent.length - limit] + MINUTE - now, signal)
      }
      return synth.speak(text, signal)
    },
  }
}

/** What the reader said in one go. */
export interface Heard {
  text: string
  /** When each word was said, in milliseconds from the start of the sound, where the service says. */
  words?: TimedWord[]
}

/** One go of the reader's, while it is listened to. */
export interface Listening {
  /** More of the sound: one channel, 16-bit samples, the low byte first, at the rate the recognizer was opened with. */
  send(pcm: Uint8Array): void
  /** The reader has stopped speaking: resolves with everything that was said. */
  end(): Promise<Heard>
  /** Given up: nothing of it is wanted. */
  cancel(): void
}

/** Turns speech into text. */
export interface Recognizer {
  /** The rate it wants the sound at, in samples a second. */
  rate: number
  /** `onPartial`: what has been understood so far, as it changes. */
  listen(onPartial: (text: string) => void): Listening
}

/** How long a sound of 16-bit samples lasts, in milliseconds. */
export const durationOf = (spoken: Pick<Spoken, 'pcm' | 'rate'>): number => (spoken.pcm.byteLength / 2 / spoken.rate) * 1000

/**
 * Silence for as long as a sentence takes to read to oneself: what a sentence is given where no voice could be
 * had for it, so that it is shown, pointed along and waited for at the pace of one that is spoken. A character
 * of Chinese, Japanese or Korean counts a fifth of a second, any other that is not a space a fifteenth.
 */
export function silenceFor(text: string): Pick<Spoken, 'pcm' | 'rate'> {
  const rate = 8000
  let ms = 0
  for (const character of text) {
    if (/\s/u.test(character)) continue
    ms += /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(character) ? 200 : 1000 / 15
  }
  return { pcm: new Uint8Array(Math.round((Math.max(ms, 300) / 1000) * rate) * 2), rate }
}

/** A service refused, or what it sent could not be read: what the reader is told of it. */
export class SpeechFailure extends Error {}

/** As much of a WebSocket as the services need. Node's own takes the headers of the handshake as its second argument. */
export interface Sock {
  binaryType: string
  readonly readyState: number
  send(data: string | Uint8Array): void
  close(): void
  addEventListener(type: string, listener: (event: never) => void, options?: { once?: boolean }): void
  removeEventListener(type: string, listener: (event: never) => void): void
}
export type Socket = new (url: string, options: { headers: Record<string, string> }) => Sock
export const nodeSocket = (): Socket => WebSocket as unknown as Socket

/** Pieces of sound as one. */
export function joined(chunks: readonly Uint8Array[]): Uint8Array {
  const whole = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0))
  let at = 0
  for (const chunk of chunks) {
    whole.set(chunk, at)
    at += chunk.byteLength
  }
  return whole
}

/** Sound of one channel in 16-bit samples as a WAV file: for a service that takes files only. */
export function wavOf(pcm: Uint8Array, rate: number): Uint8Array {
  const head = Buffer.alloc(44)
  head.write('RIFF', 0, 'latin1')
  head.writeUInt32LE(36 + pcm.byteLength, 4)
  head.write('WAVEfmt ', 8, 'latin1')
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36, 'latin1')
  head.writeUInt32LE(pcm.byteLength, 40)
  return joined([head, pcm])
}

/** The samples of a sound that may have come as a WAV file though bare samples were asked for. */
export function samplesOf(sound: Uint8Array): Uint8Array {
  const text = (at: number): string => String.fromCharCode(...sound.subarray(at, at + 4))
  if (sound.byteLength < 12 || text(0) !== 'RIFF' || text(8) !== 'WAVE') return sound
  const view = new DataView(sound.buffer, sound.byteOffset, sound.byteLength)
  for (let at = 12; at + 8 <= sound.byteLength; ) {
    const size = view.getUint32(at + 4, true)
    if (text(at) === 'data') return sound.subarray(at + 8, Math.min(sound.byteLength, at + 8 + size))
    at += 8 + size + (size & 1)
  }
  return sound
}

/** What a service said went wrong, from an answer that is not the one hoped for. */
export async function refusal(response: Response): Promise<string> {
  const body = (await response.text().catch(() => '')).trim()
  let said = ''
  try {
    const parsed = JSON.parse(body) as { detail?: unknown; error?: unknown; message?: unknown; base_resp?: { status_msg?: unknown } }
    const inner = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'object' && value !== null && typeof (value as { message?: unknown }).message === 'string' ? (value as { message: string }).message : '')
    said = inner(parsed.detail) || inner(parsed.error) || inner(parsed.message) || inner(parsed.base_resp?.status_msg)
  } catch {
    // Not JSON: what came stands as it is.
  }
  return `${response.status} ${said || body.slice(0, 300)}`.trim()
}
