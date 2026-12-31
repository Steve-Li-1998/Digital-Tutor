import { placeAt, type LessonProgress, type LessonSentence, type Mark, type PointMark } from '../../shared/lesson'

/**
 * The sound of a lesson in the window: reading the teacher's sentences out one after the other, with the text
 * and the marks keeping time with the sound, and listening to the reader.
 */

/** What the player tells of the reading. */
export interface PlayerEvents {
  /** So many characters of a sentence have been heard. */
  onHeard(sentence: LessonSentence, characters: number): void
  /**
   * The reading has come to a mark. `ahead`: the point of a line that comes next in the same sentence, and in
   * how many milliseconds the reading gets there: the line can be drawn towards it meanwhile.
   */
  onMark(sentence: LessonSentence, mark: Mark, ahead: { mark: PointMark; in: number } | null): void
  /**
   * A sentence begins whose first mark goes on with a line, in so many milliseconds: a line left open by the
   * sentence before can be drawn towards it from the first word on.
   */
  onAhead(sentence: LessonSentence, ahead: { mark: PointMark; in: number }): void
  onProgress(report: LessonProgress): void
  /** Whether something is being read out or waits to be. */
  onBusy(busy: boolean): void
}

interface Playing {
  sentence: LessonSentence
  /** On the clock of the sound: when it began. */
  began: number
  duration: number
  source: AudioBufferSourceNode | null
  heard: number
  /** How many of its marks have come into effect. */
  marked: number
}

/** Reads sentences out in the order they come. */
export class LessonPlayer {
  private context: AudioContext | null = null
  private queue: LessonSentence[] = []
  private playing: Playing | null = null
  private frame = 0
  private held = false
  private busy = false
  private out: GainNode | null = null

  constructor(private readonly events: PlayerEvents, private silent = false) {}

  private get audio(): AudioContext {
    if (!this.context) {
      this.context = new AudioContext()
      this.out = this.context.createGain()
      this.out.gain.value = this.silent ? 0 : 1
      this.out.connect(this.context.destination)
      // Held before there was anything to read: it is made standing still.
      if (this.held) void this.context.suspend()
    }
    return this.context
  }

  /** Nothing is heard of what is read, which goes on as it was: for the sentences that had their sound already. */
  setSilent(silent: boolean): void {
    this.silent = silent
    if (this.out) this.out.gain.value = silent ? 0 : 1
  }

  add(sentence: LessonSentence): void {
    this.queue.push(sentence)
    this.tell()
    if (!this.playing) this.next()
  }

  private tell(): void {
    const busy = this.playing !== null || this.queue.length > 0
    if (busy !== this.busy) this.events.onBusy((this.busy = busy))
  }

  private next(): void {
    const sentence = this.queue.shift()
    if (!sentence) {
      this.playing = null
      this.tell()
      return
    }
    const audio = this.audio
    let source: AudioBufferSourceNode | null = null
    let duration = 0
    const samples = Math.floor(sentence.pcm.byteLength / 2)
    if (samples > 0) {
      const buffer = audio.createBuffer(1, samples, sentence.rate)
      const view = new DataView(sentence.pcm.buffer, sentence.pcm.byteOffset, samples * 2)
      const channel = buffer.getChannelData(0)
      for (let i = 0; i < samples; i++) channel[i] = view.getInt16(i * 2, true) / 32768
      source = audio.createBufferSource()
      source.buffer = buffer
      source.connect(this.out!)
      duration = buffer.duration * 1000
    }
    const playing: Playing = { sentence, began: audio.currentTime, duration, source, heard: 0, marked: 0 }
    this.playing = playing
    this.events.onProgress({ sentence: sentence.id, at: 'started' })
    const first = [...sentence.marks].sort((a, b) => a.at - b.at)[0]
    const until = first ? (sentence.times[first.at] ?? 0) : 0
    if (source && first && until > 0 && first.mark.kind === 'point' && (first.mark.line === 'to' || first.mark.line === 'end')) {
      this.events.onAhead(sentence, { mark: first.mark, in: until })
    }
    if (source) {
      source.onended = () => {
        if (this.playing === playing) this.finish(playing)
      }
      source.start()
    }
    this.tick()
    // Without sound there is nothing to keep time with: it is all there at once.
    if (!source) this.finish(playing)
  }

  /** Brings the text and the marks up to where the sound is. */
  private tick = (): void => {
    cancelAnimationFrame(this.frame)
    const playing = this.playing
    if (!playing) return
    this.reach(playing, (this.audio.currentTime - playing.began) * 1000)
    if (this.playing === playing) this.frame = requestAnimationFrame(this.tick)
  }

  private reach(playing: Playing, elapsed: number): void {
    const { sentence } = playing
    const heard = elapsed >= playing.duration ? sentence.text.length : Math.min(sentence.text.length, placeAt(sentence.times, elapsed + 1))
    const marks = [...sentence.marks].sort((a, b) => a.at - b.at)
    const timeOf = (index: number): number => sentence.times[marks[index]!.at] ?? 0
    while (playing.marked < marks.length && timeOf(playing.marked) <= elapsed) {
      const index = playing.marked++
      const next = marks[index + 1]?.mark
      const ahead = next?.kind === 'point' && (next.line === 'to' || next.line === 'end') ? { mark: next, in: Math.max(0, timeOf(index + 1) - timeOf(index)) } : null
      this.events.onMark(sentence, marks[index]!.mark, ahead)
    }
    if (heard !== playing.heard) this.events.onHeard(sentence, (playing.heard = heard))
  }

  private finish(playing: Playing): void {
    this.reach(playing, Infinity)
    this.events.onProgress({ sentence: playing.sentence.id, at: 'done' })
    this.playing = null
    this.next()
  }

  /** Stops the reading where it is, to go on from there later. */
  hold(): void {
    if (this.held) return
    this.held = true
    void this.context?.suspend()
  }

  release(): void {
    if (!this.held) return
    this.held = false
    void this.context?.resume()
  }

  /** How far the reading has come in the sentence being read, for the main process to know what was heard. */
  cut(): void {
    const playing = this.playing
    if (playing) this.events.onProgress({ sentence: playing.sentence.id, at: 'cut', heard: playing.heard })
  }

  /** Gives up whatever is being read or waits to be. */
  flush(): void {
    cancelAnimationFrame(this.frame)
    const playing = this.playing
    this.playing = null
    this.queue = []
    if (playing?.source) {
      playing.source.onended = null
      try {
        playing.source.stop()
      } catch {
        // Not started yet.
      }
    }
    this.release()
    this.tell()
  }

  close(): void {
    this.flush()
    void this.context?.close()
    this.context = null
  }
}

// ---- listening ----

/** The rate the reader's sound is taken at, which is what the services want. */
export const MIC_RATE = 16000
/** Samples in a piece of sound: 64 ms. */
const FRAME = 1024
const FRAME_MS = (FRAME / MIC_RATE) * 1000
/** A voice has to go on for this long before it counts as speech, and to be silent for this long to have ended. */
const BEGIN_MS = 180
const END_MS = 900
/** How much of the sound from before the voice was noticed is kept: the start of a word is quiet. */
const BEFORE_MS = 400
/** No quieter than this counts as a voice, however quiet the room. */
const FLOOR = 0.012

export interface MicEvents {
  /** The reader has begun to speak. `sound`: what led up to it. */
  onBegin(sound: Uint8Array[]): void
  onSound(sound: Uint8Array): void
  /** They have stopped. `duration`: how long the sound lasted, in milliseconds, with what led up to it. */
  onEnd(duration: number): void
  /** What they were saying is given up: the microphone was muted in the middle of it. */
  onDrop(): void
  /** How loud it is just now, from 0 to 1. */
  onLevel(level: number): void
}

/** Tells speech from silence by how loud each piece of sound is against the room. */
export class VoiceGate {
  private room = FLOOR / 3
  private loud = 0
  private quiet = 0
  speaking = false

  /** Takes the loudness of the next piece and answers what has changed with it. */
  take(level: number): 'begin' | 'end' | null {
    const voiced = level > Math.max(FLOOR, this.room * 3.2)
    // How loud the room is: it follows at once when things get quieter, and slowly when they get louder, so that
    // a noise that stays (a fan) becomes the room after a few seconds, while a voice, which has gaps, does not.
    this.room += (level - this.room) * (level < this.room ? 0.3 : 0.004)
    if (!this.speaking) {
      this.loud = voiced ? this.loud + FRAME_MS : 0
      if (this.loud >= BEGIN_MS) {
        this.speaking = true
        this.quiet = 0
        return 'begin'
      }
      return null
    }
    this.quiet = voiced ? 0 : this.quiet + FRAME_MS
    if (this.quiet >= END_MS) {
      this.speaking = false
      this.loud = 0
      return 'end'
    }
    return null
  }

  reset(): void {
    this.speaking = false
    this.loud = this.quiet = 0
  }
}

/** The root mean square of a piece of sound. */
export const loudness = (samples: Float32Array): number => {
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!
  return Math.sqrt(sum / Math.max(1, samples.length))
}

export const toPcm = (samples: Float32Array): Uint8Array => {
  const pcm = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i]! * 32767)))
  return new Uint8Array(pcm.buffer)
}

/** The microphone, cut into what the reader says: each go begins when a voice is heard and ends when it falls silent. */
export class LessonMic {
  private stream: MediaStream | null = null
  private context: AudioContext | null = null
  private node: ScriptProcessorNode | null = null
  private readonly gate = new VoiceGate()
  private before: Uint8Array[] = []
  private pieces = 0
  private muted = false
  /** What the reader said last is still being made out: nothing more is listened for until it is. */
  busy = false

  constructor(private readonly events: MicEvents) {}

  /** Asks for the microphone. Throws when the reader or the system refuses it. */
  async open(): Promise<void> {
    // The gain is left as it is: raised by itself in a quiet moment, it also raises what is left of the lesson's
    // own sound after the echo was taken out, and that is then taken for the reader's voice.
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 } })
    // At the rate the services want: the browser converts.
    const context = new AudioContext({ sampleRate: MIC_RATE })
    this.context = context
    const node = context.createScriptProcessor(FRAME, 1, 1)
    this.node = node
    node.onaudioprocess = (event) => this.hear(event.inputBuffer.getChannelData(0))
    context.createMediaStreamSource(this.stream).connect(node)
    // A node only runs while it leads somewhere; what it leads to is silent.
    const silent = context.createGain()
    silent.gain.value = 0
    node.connect(silent).connect(context.destination)
  }

  /**
   * Whether the reader is listened for. Muted in the middle of saying something, that is given up, and whoever
   * waits for it to end is told: it will not end by itself any more.
   */
  mute(muted: boolean): void {
    this.muted = muted
    if (!muted || !this.gate.speaking) return
    this.gate.reset()
    this.before = []
    this.events.onDrop()
  }

  /** Takes the next piece of sound from the microphone. */
  hear(samples: Float32Array): void {
    const level = loudness(samples)
    this.events.onLevel(Math.min(1, level * 8))
    if (this.muted || this.busy) {
      this.gate.reset()
      this.before = []
      return
    }
    const sound = toPcm(samples)
    const was = this.gate.speaking
    const change = this.gate.take(level)
    if (change === 'begin') {
      this.pieces = this.before.length + 1
      this.events.onBegin([...this.before, sound])
      this.before = []
    } else if (was) {
      this.pieces++
      this.events.onSound(sound)
      if (change === 'end') this.events.onEnd(this.pieces * FRAME_MS)
    } else {
      this.before.push(sound)
      if (this.before.length > BEFORE_MS / FRAME_MS) this.before.shift()
    }
  }

  /** How long ago the go that is being spoken began, counted in its sound. */
  get spoken(): number {
    return this.gate.speaking ? this.pieces * FRAME_MS : 0
  }

  close(): void {
    if (this.node) this.node.onaudioprocess = null
    this.node?.disconnect()
    this.stream?.getTracks().forEach((track) => track.stop())
    void this.context?.close()
    this.stream = null
    this.context = null
    this.node = null
  }
}
