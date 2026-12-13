import { describe, expect, it } from 'vitest'
import { generationTarget } from './generation'

describe('generationTarget', () => {
  it('is the whole PDF in "all" mode', () => {
    expect(generationTarget({ mode: 'all', ahead: 3 }, 1, 48)).toBe(48)
  })
  it('is the current page plus the look-ahead in "ahead" mode', () => {
    expect(generationTarget({ mode: 'ahead', ahead: 3 }, 1, 48)).toBe(4)
    expect(generationTarget({ mode: 'ahead', ahead: 3 }, 20, 48)).toBe(23)
    expect(generationTarget({ mode: 'ahead', ahead: 0 }, 7, 48)).toBe(7)
  })
  it('never goes past the last page', () => {
    expect(generationTarget({ mode: 'ahead', ahead: 3 }, 47, 48)).toBe(48)
    expect(generationTarget({ mode: 'ahead', ahead: 3 }, 2, 3)).toBe(3)
  })
})
