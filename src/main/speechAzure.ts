import { createRequire } from 'node:module'
import type { TimedWord } from '../shared/lesson'
import { t } from './i18n'
import { SpeechFailure, type Heard, type Listening, type Recognizer, type Spoken, type Synthesizer } from './speech'

/**
 * Azure AI Speech, through Microsoft's own library (`microsoft-cognitiveservices-speech-sdk`): it is what
 * tells when each word is spoken, and what listens while the reader speaks. The requests that go over plain
 * HTTP do neither.
 *
 * The library is used in two places only, `openSpeaker` and `openListener`; everything else here goes by what
 * those two give, so that it can be tried without the service. It is large, and is loaded when the first of
 * the two is called, not when the app starts.
 */

const SPEAK_RATE = 24000
const LISTEN_RATE = 16000
/** The library counts time in units of a ten-thousandth of a millisecond. */
const TICKS_A_MS = 10_000
/** How long the service is waited on to say that it is through with what it heard. */
const PATIENCE_MS = 20_000
/** The service chooses among this many languages at most when it is to tell by itself which is spoken. */
const LANGUAGES_AT_MOST = 4

export interface AzureAccess {
  key: string
  /** The region the resource is in, as Azure writes it: `eastus`, `westeurope`. */
  region: string
}

/** A connection that speaks with one voice. */
export interface AzureSpeaker {
  /** One text: its sound, and its words as the service counts them. */
  speak(text: string): Promise<{ audio: ArrayBuffer; words: Array<{ text: string; offset: number; duration: number }> }>
  close(): void
}

/** One go of listening, as the library gives it. */
export interface AzureListener {
  write(pcm: Uint8Array): void
  /** No more sound comes: `stopped` is told once everything has been understood. */
  finish(): void
  close(): void
}

export interface AzureHearing {
  /** What is being understood of the passage that is not finished. */
  partial(text: string): void
  /** A passage that is finished, with what the service says of it (`NBest`, where the words are). */
  final(text: string, json: string): void
  failed(detail: string): void
  stopped(): void
}

type Library = typeof import('microsoft-cognitiveservices-speech-sdk')
let loaded: Library | null = null
// Asked for the way the rest of what the app depends on is, which is known to work from inside the packed app.
const library = (): Library => (loaded ??= createRequire(import.meta.url)('microsoft-cognitiveservices-speech-sdk') as Library)

function openSpeaker(access: AzureAccess, voice: string): AzureSpeaker {
  const sdk = library()
  const config = sdk.SpeechConfig.fromSubscription(access.key, access.region.trim())
  config.speechSynthesisVoiceName = voice
  config.speechSynthesisOutputFormat = sdk.SpeechSynthesisOutputFormat.Raw24Khz16BitMonoPcm
  // No place to play the sound is given: it is only wanted back.
  const synthesizer = new sdk.SpeechSynthesizer(config, null)
  let words: Array<{ text: string; offset: number; duration: number }> = []
  synthesizer.wordBoundary = (_sender, event) => {
    if (event.boundaryType === sdk.SpeechSynthesisBoundaryType.Word) words.push({ text: event.text, offset: event.audioOffset, duration: event.duration })
  }
  return {
    speak: (text) =>
      new Promise((resolve, reject) => {
        words = []
        synthesizer.speakTextAsync(
          text,
          (result) => {
            if (result.reason === sdk.ResultReason.SynthesizingAudioCompleted) resolve({ audio: result.audioData, words })
            else reject(new Error(result.errorDetails || 'synthesis was canceled'))
          },
          (error) => reject(new Error(error)),
        )
      }),
    close: () => synthesizer.close(),
  }
}

function openListener(access: AzureAccess, languages: string[], hearing: AzureHearing): AzureListener {
  const sdk = library()
  const config = sdk.SpeechConfig.fromSubscription(access.key, access.region.trim())
  config.requestWordLevelTimestamps()
  const stream = sdk.AudioInputStream.createPushStream(sdk.AudioStreamFormat.getWaveFormatPCM(LISTEN_RATE, 16, 1))
  const audio = sdk.AudioConfig.fromStreamInput(stream)
  let recognizer: InstanceType<Library['SpeechRecognizer']>
  if (languages.length > 1) recognizer = sdk.SpeechRecognizer.FromConfig(config, sdk.AutoDetectSourceLanguageConfig.fromLanguages(languages), audio)
  else {
    config.speechRecognitionLanguage = languages[0]!
    recognizer = new sdk.SpeechRecognizer(config, audio)
  }
  recognizer.recognizing = (_sender, event) => hearing.partial(event.result.text ?? '')
  recognizer.recognized = (_sender, event) => {
    if (event.result.reason === sdk.ResultReason.RecognizedSpeech && event.result.text) hearing.final(event.result.text, event.result.json ?? '')
  }
  recognizer.canceled = (_sender, event) => {
    if (event.reason === sdk.CancellationReason.Error) hearing.failed(event.errorDetails || 'recognition was canceled')
    else hearing.stopped()
  }
  recognizer.sessionStopped = () => hearing.stopped()
  recognizer.startContinuousRecognitionAsync(undefined, (error) => hearing.failed(error))
  return {
    write: (pcm) => stream.write(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength) as ArrayBuffer),
    finish: () => stream.close(),
    close: () => recognizer.close(),
  }
}

const ready = (access: AzureAccess): void => {
  if (!access.key) throw new SpeechFailure(t('还没有填写 Azure 的密钥。'))
  if (!access.region.trim()) throw new SpeechFailure(t('还没有填写 Azure 的区域。'))
}

export function azureSynthesizer(access: () => AzureAccess, voice: () => string, open: (access: AzureAccess, voice: string) => AzureSpeaker | Promise<AzureSpeaker> = openSpeaker): Synthesizer {
  /** A connection whose last sentence ended as it should, and what it was opened with: the next sentence goes over it. */
  let idle: { speaker: AzureSpeaker; made: string } | null = null
  return {
    async speak(text, signal): Promise<Spoken> {
      const at = access()
      ready(at)
      const name = voice().trim()
      if (!name) throw new SpeechFailure(t('还没有填写 Azure 的音色。'))
      const made = `${at.key}\n${at.region}\n${name}`
      if (idle && idle.made !== made) {
        idle.speaker.close()
        idle = null
      }
      const kept = idle?.speaker
      idle = null
      let speaker: AzureSpeaker
      try {
        speaker = kept ?? (await open(at, name))
      } catch (error) {
        throw new SpeechFailure(t('Azure 语音服务：{detail}', { detail: error instanceof Error ? error.message : String(error) }))
      }
      try {
        const spoken = await new Promise<Awaited<ReturnType<AzureSpeaker['speak']>>>((resolve, reject) => {
          const onAbort = (): void => reject(new DOMException('aborted', 'AbortError'))
          if (signal.aborted) return onAbort()
          signal.addEventListener('abort', onAbort, { once: true })
          speaker.speak(text).then(resolve, (error: unknown) => reject(new SpeechFailure(t('Azure 语音服务：{detail}', { detail: error instanceof Error ? error.message : String(error) })))).finally(() => signal.removeEventListener('abort', onAbort))
        })
        idle = { speaker, made }
        const words = spoken.words.map((word): TimedWord => ({ text: word.text, start: word.offset / TICKS_A_MS, end: (word.offset + word.duration) / TICKS_A_MS }))
        return { pcm: new Uint8Array(spoken.audio), rate: SPEAK_RATE, ...(words.length ? { words } : {}) }
      } catch (error) {
        // What a connection is still at when it is given up would get into the next sentence.
        speaker.close()
        throw error
      }
    },
  }
}

/** The languages to listen for, from what the reader wrote: one, or several with commas between them. */
export function azureLanguages(written: string): string[] {
  const languages = [...new Set(written.split(/[,，;；\s]+/).map((language) => language.trim()).filter(Boolean))]
  return (languages.length ? languages : ['zh-CN']).slice(0, LANGUAGES_AT_MOST)
}

/** The words of a finished passage, in milliseconds from the start of the sound. */
export function azureWords(json: string): TimedWord[] {
  let parsed: { NBest?: Array<{ Words?: Array<{ Word?: string; Offset?: number; Duration?: number }> }> }
  try {
    parsed = JSON.parse(json) as typeof parsed
  } catch {
    return []
  }
  return (parsed.NBest?.[0]?.Words ?? []).flatMap((word): TimedWord[] =>
    typeof word.Word === 'string' && Number.isFinite(word.Offset) && Number.isFinite(word.Duration) ? [{ text: word.Word, start: word.Offset! / TICKS_A_MS, end: (word.Offset! + word.Duration!) / TICKS_A_MS }] : [],
  )
}

/** Passages as one text: a space between two where the one before ends in a letter or a mark of a script that writes spaces. */
const together = (passages: readonly string[]): string =>
  passages.reduce((whole, passage) => (whole && passage && /[\u0021-\u024F]$/u.test(whole) ? `${whole} ${passage}` : whole + passage), '')

export function azureRecognizer(
  access: () => AzureAccess,
  languages: () => string,
  open: (access: AzureAccess, languages: string[], hearing: AzureHearing) => AzureListener | Promise<AzureListener> = openListener,
): Recognizer {
  return {
    rate: LISTEN_RATE,
    listen(onPartial): Listening {
      const finals: string[] = []
      const words: TimedWord[] = []
      /** Sound that came before there was a connection to hand it to. */
      let waiting: Uint8Array[] | null = []
      let ended = false
      let given = false
      let timer: ReturnType<typeof setTimeout> | undefined
      let settle: (error?: unknown) => void = () => {}
      let listener: AzureListener | null = null
      const running = new Promise<void>((resolve, reject) => {
        settle = (error) => {
          clearTimeout(timer)
          if (error) reject(error)
          else resolve()
        }
        const failed = (error: unknown): void => settle(error instanceof SpeechFailure ? error : new SpeechFailure(t('Azure 语音服务：{detail}', { detail: error instanceof Error ? error.message : String(error) })))
        try {
          const at = access()
          ready(at)
          const opening = open(at, azureLanguages(languages()), {
            partial: (text) => onPartial(together([...finals, text])),
            final: (text, json) => {
              finals.push(text)
              words.push(...azureWords(json))
              onPartial(together(finals))
            },
            failed: (detail) => settle(new SpeechFailure(t('Azure 语音服务：{detail}', { detail }))),
            stopped: () => settle(),
          })
          Promise.resolve(opening).then((opened) => {
            listener = opened
            // Given up while it was being opened: it is closed as it comes.
            if (given) return close()
            for (const sound of waiting ?? []) opened.write(sound)
            waiting = null
            if (ended) opened.finish()
          }, failed)
        } catch (error) {
          failed(error)
        }
      })
      // Until `end` is waited on, nobody hears of a failure: it is told then.
      running.catch(() => {})
      const close = (): void => {
        try {
          listener?.close()
        } catch {
          // Closed already.
        }
      }
      return {
        send(pcm) {
          if (ended) return
          if (waiting) waiting.push(pcm.slice())
          else listener?.write(pcm)
        },
        async end(): Promise<Heard> {
          ended = true
          if (!waiting) listener?.finish()
          timer = setTimeout(() => settle(new SpeechFailure(t('Azure 的语音服务没有及时回应。'))), PATIENCE_MS)
          try {
            await running
          } finally {
            close()
          }
          return { text: together(finals).trim(), ...(words.length ? { words } : {}) }
        },
        cancel() {
          ended = true
          given = true
          settle(new DOMException('aborted', 'AbortError'))
          close()
        },
      }
    },
  }
}
