import { describe, expect, it } from 'vitest'
import { LessonMic, VoiceGate, loudness, toPcm } from './lessonAudio'

describe('telling speech from silence', () => {
  /** Feeds pieces of 64 ms at a loudness and gives what changed, piece by piece. */
  const run = (gate: VoiceGate, level: number, pieces: number): Array<'begin' | 'end' | null> => Array.from({ length: pieces }, () => gate.take(level))

  it('takes a voice for speech once it has gone on a little, and for over once it has been silent a while', () => {
    const gate = new VoiceGate()
    expect(run(gate, 0.002, 20).every((change) => change === null)).toBe(true)
    expect(run(gate, 0.1, 3)).toEqual([null, null, 'begin'])
    expect(run(gate, 0.1, 10).every((change) => change === null)).toBe(true)
    // A pause within a sentence does not end it.
    expect(run(gate, 0.002, 8).every((change) => change === null)).toBe(true)
    expect(run(gate, 0.1, 2)).toEqual([null, null])
    const silence = run(gate, 0.002, 15)
    expect(silence.indexOf('end')).toBe(14)
    expect(gate.speaking).toBe(false)
  })

  it('passes over a short noise', () => {
    const gate = new VoiceGate()
    expect([...run(gate, 0.3, 2), ...run(gate, 0.002, 5), ...run(gate, 0.3, 2)].every((change) => change === null)).toBe(true)
  })

  it('learns how loud the room is, and wants a voice to stand out from it', () => {
    const gate = new VoiceGate()
    run(gate, 0.03, 200)
    // What would be a voice in a quiet room is the room here.
    expect(run(gate, 0.05, 6).every((change) => change === null)).toBe(true)
    expect(run(gate, 0.2, 3)).toContain('begin')
  })
})

describe('the microphone', () => {
  const setup = () => {
    const told: string[] = []
    const mic = new LessonMic({ onBegin: () => told.push('begin'), onSound: () => {}, onEnd: () => told.push('end'), onDrop: () => told.push('drop'), onLevel: () => {} })
    const feed = (level: number, pieces: number): void => {
      for (let i = 0; i < pieces; i++) mic.hear(new Float32Array(1024).fill(level))
    }
    return { mic, told, feed }
  }

  it('tells when the reader begins to speak and when they have stopped', () => {
    const { told, feed } = setup()
    feed(0.2, 5)
    feed(0, 20)
    expect(told).toEqual(['begin', 'end'])
  })

  it('gives up what was being said when it is muted in the middle, and says so', () => {
    const { mic, told, feed } = setup()
    feed(0.2, 5)
    mic.mute(true)
    expect(told).toEqual(['begin', 'drop'])
    // Nothing more comes of it, and nothing is heard while it is muted.
    feed(0, 20)
    feed(0.2, 10)
    expect(told).toEqual(['begin', 'drop'])
    mic.mute(false)
    feed(0.2, 5)
    expect(told).toEqual(['begin', 'drop', 'begin'])
  })

  it('says nothing of being muted while nobody speaks, and hears nothing while the last thing said is made out', () => {
    const { mic, told, feed } = setup()
    mic.mute(true)
    mic.mute(false)
    mic.busy = true
    feed(0.2, 10)
    expect(told).toEqual([])
    mic.busy = false
    feed(0.2, 5)
    expect(told).toEqual(['begin'])
  })
})

describe('sound as numbers', () => {
  it('is measured and packed as 16-bit samples, the low byte first', () => {
    expect(loudness(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5)
    expect(loudness(new Float32Array())).toBe(0)
    expect([...toPcm(new Float32Array([0, 1, -1, 2]))]).toEqual([0, 0, 0xff, 0x7f, 0x01, 0x80, 0xff, 0x7f])
  })
})
