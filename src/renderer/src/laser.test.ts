import { describe, expect, it } from 'vitest'
import { DOT_GOES_MS, DOT_STAYS_MS, LINE_FADES_MS, LINE_STAYS_MS, Laser, PULSE_MS, TAIL_MS } from './laser'

describe('a laser pointer', () => {
  it('is nowhere until it is put somewhere, and is there at once on a page it was not on', () => {
    const laser = new Laser()
    expect(laser.at(0)).toEqual({ page: null, dot: null, pieces: [], live: false })
    laser.to(3, 0.2, 0.4, 0)
    expect(laser.at(0)).toEqual({ page: 3, dot: { x: 0.2, y: 0.4, size: 1 }, pieces: [], live: false })
  })

  it('moves over the time it is given, with a tail behind it that fades', () => {
    const laser = new Laser()
    laser.to(3, 0, 0.5, 0)
    laser.to(3, 1, 0.5, 0, { over: 200 })
    const half = laser.at(100)
    expect(half.dot).toMatchObject({ x: 0.5, y: 0.5 })
    expect(half.live).toBe(true)
    expect(half.pieces).toMatchObject([{ x1: 0, x2: 0.5, line: false }])
    expect(laser.at(200).dot).toMatchObject({ x: 1, y: 0.5 })
    // The tail is gone a moment after the dot has come to rest, and then nothing moves any more.
    const rested = laser.at(200 + TAIL_MS + 1)
    expect(rested.pieces).toEqual([])
    expect(rested.live).toBe(false)
    expect(rested.dot).toMatchObject({ x: 1, y: 0.5 })
  })

  it('draws a line that stays until it is ended, and fades a while after', () => {
    const laser = new Laser()
    laser.to(3, 0, 0.5, 0)
    laser.down()
    laser.to(3, 0.5, 0.5, 0, { over: 100, draw: true })
    laser.at(100)
    laser.to(3, 1, 0.5, 100, { over: 100, draw: true })
    laser.at(200)
    // Long after, it is still there in full: nobody has ended it.
    const kept = laser.at(60_000)
    expect(kept.pieces.map((piece) => [piece.x1, piece.x2, piece.strength, piece.line])).toEqual([[0, 0.5, 1, true], [0.5, 1, 1, true]])
    expect(kept.live).toBe(false)
    expect(laser.drawing).toBe(true)
    laser.lift(60_000)
    expect(laser.drawing).toBe(false)
    expect(laser.at(60_000 + LINE_STAYS_MS).pieces).toHaveLength(2)
    const fading = laser.at(60_000 + LINE_STAYS_MS + LINE_FADES_MS / 2)
    expect(fading.pieces[0]!.strength).toBeCloseTo(0.5)
    expect(fading.live).toBe(true)
    expect(laser.at(60_000 + LINE_STAYS_MS + LINE_FADES_MS + 1).pieces).toEqual([])
  })

  it('reaches what it was drawing towards when the line is ended early', () => {
    const laser = new Laser()
    laser.to(3, 0, 0, 0)
    laser.to(3, 1, 1, 0, { over: 1000, draw: true })
    laser.at(100)
    laser.lift(100)
    expect(laser.at(100).dot).toMatchObject({ x: 1, y: 1 })
    expect(laser.at(100).pieces.at(-1)).toMatchObject({ x2: 1, y2: 1, line: true })
  })

  it('leaves everything of a page behind when it goes to another', () => {
    const laser = new Laser()
    laser.to(3, 0, 0, 0)
    laser.to(3, 1, 1, 0, { over: 100, draw: true })
    laser.at(100)
    laser.to(4, 0.5, 0.5, 100)
    expect(laser.at(100)).toEqual({ page: 4, dot: { x: 0.5, y: 0.5, size: 1 }, pieces: [], live: false })
    expect(laser.drawing).toBe(false)
  })

  it('can be hidden with what it drew still fading, and tells whoever watches of every change', () => {
    const laser = new Laser()
    let told = 0
    const stop = laser.watch(() => told++)
    laser.to(3, 0, 0, 0)
    laser.to(3, 1, 0, 0, { over: 100, draw: true })
    laser.at(100)
    laser.hide(100)
    const hidden = laser.at(100)
    expect(hidden.dot).toBeNull()
    expect(hidden.pieces).toHaveLength(1)
    expect(told).toBeGreaterThanOrEqual(3)
    stop()
    const before = told
    laser.clear()
    expect(told).toBe(before)
    expect(laser.at(200)).toEqual({ page: null, dot: null, pieces: [], live: false })
  })

  it('is small while it only follows, grows for a moment when pressed, and is its usual size while it draws', () => {
    const laser = new Laser(true)
    laser.to(3, 0.5, 0.5, 0)
    expect(laser.at(0).dot!.size).toBe(0.5)
    laser.pulse(1000)
    expect(laser.at(1000).dot!.size).toBeGreaterThan(1.5)
    expect(laser.at(1000).live).toBe(true)
    const after = laser.at(1000 + PULSE_MS + 1)
    expect(after.dot!.size).toBe(0.5)
    expect(after.live).toBe(false)
    laser.down()
    expect(laser.at(2000).dot!.size).toBe(1)
    laser.lift(2000)
    expect(laser.at(2000).dot!.size).toBe(0.5)
    // The teacher's is never small.
    const teacher = new Laser()
    teacher.to(3, 0.5, 0.5, 0)
    expect(teacher.at(0).dot!.size).toBe(1)
  })

  it('goes by itself a while after it was put somewhere, or after its line was ended', () => {
    const laser = new Laser(false, DOT_STAYS_MS)
    laser.to(3, 0.2, 0.2, 0)
    laser.to(3, 0.6, 0.2, 1000, { over: 200 })
    expect(laser.at(1200).dot).toMatchObject({ x: 0.6 })
    // Counted from where it arrived, and drawn again until then.
    expect(laser.at(1200 + DOT_STAYS_MS - DOT_GOES_MS)).toMatchObject({ dot: { x: 0.6, size: 1 }, live: true })
    expect(laser.at(1200 + DOT_STAYS_MS - DOT_GOES_MS / 2).dot!.size).toBeCloseTo(0.5)
    expect(laser.at(1200 + DOT_STAYS_MS)).toMatchObject({ dot: null, live: false })
    // Put in the same place once more it is there again, and goes as before; put there again meanwhile, it stays on.
    laser.to(3, 0.6, 0.2, 5000)
    expect(laser.at(5000).dot).toMatchObject({ x: 0.6, y: 0.2, size: 1 })
    laser.to(3, 0.6, 0.2, 7000)
    expect(laser.at(5000 + DOT_STAYS_MS).dot).toMatchObject({ x: 0.6, size: 1 })
    expect(laser.at(7000 + DOT_STAYS_MS).dot).toBeNull()
    // While it draws a line it stays, however long; the end of the line says when it goes.
    laser.to(3, 0.2, 0.5, 10_000)
    laser.down()
    laser.to(3, 0.8, 0.5, 10_000, { over: 500, draw: true })
    expect(laser.at(10_000 + 10 * DOT_STAYS_MS).dot).toMatchObject({ x: 0.8 })
    laser.lift(50_000)
    expect(laser.at(50_000 + DOT_STAYS_MS - DOT_GOES_MS).dot).toMatchObject({ x: 0.8, size: 1 })
    expect(laser.at(50_000 + DOT_STAYS_MS).dot).toBeNull()
    // The reader's own stays where it is.
    const own = new Laser(true)
    own.to(3, 0.5, 0.5, 0)
    expect(own.at(10 * DOT_STAYS_MS)).toMatchObject({ dot: { x: 0.5 }, live: false })
  })
})
