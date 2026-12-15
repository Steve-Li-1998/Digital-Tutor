import { describe, expect, it } from 'vitest'
import { opensPaused } from './paused'

describe('opensPaused', () => {
  it('starts a new PDF by itself only when generation is set to start automatically', () => {
    expect(opensPaused(0, true)).toBe(false)
    expect(opensPaused(0, false)).toBe(true)
  })

  it('always waits for the reader in a PDF that has explanations already', () => {
    expect(opensPaused(1, true)).toBe(true)
    expect(opensPaused(93, true)).toBe(true)
    expect(opensPaused(93, false)).toBe(true)
  })
})
