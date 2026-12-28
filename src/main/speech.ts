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
