import { describe, expect, it } from 'vitest'
import { costOf, formatCost } from './pricing'

const usage = { requests: 1, input: 1000, output: 2000, cacheRead: 100_000, cacheWrite5m: 10_000, cacheWrite1h: 0 }

describe('costOf', () => {
  it('prices each kind of token at the model rate', () => {
    // 1000 x $4 + 100k x $0.20 + 10k x $4 x 1.25 + 2000 x $20, per million.
    expect(costOf('claude-opus-5-5', usage)).toBeCloseTo((4000 + 20_000 + 50_000 + 40_000) / 1_000_000)
    // An hour-long cache write costs twice the input price.
    expect(costOf('claude-opus-5-5', { ...usage, cacheWrite5m: 0, cacheWrite1h: 10_000 })).toBeCloseTo((4000 + 20_000 + 80_000 + 40_000) / 1_000_000)
  })
  it('tells models with similar names apart and accepts a dated name', () => {
    expect(costOf('claude-opus-5', { ...usage, cacheRead: 0, cacheWrite5m: 0 })).toBeCloseTo((5000 + 50_000) / 1_000_000)
    expect(costOf('claude-opus-5-5-20261001', usage)).toBe(costOf('claude-opus-5-5', usage))
  })
  it('does not guess for a model it has no price for', () => {
    expect(costOf('mock-model', usage)).toBeNull()
    expect(costOf('gpt-5', usage)).toBeNull()
    expect(costOf(undefined, usage)).toBeNull()
  })
})

describe('formatCost', () => {
  it('keeps small amounts readable', () => {
    expect(formatCost(0)).toBe('$0')
    expect(formatCost(0.00123)).toBe('$0.0012')
    expect(formatCost(0.114)).toBe('$0.114')
    expect(formatCost(2.5)).toBe('$2.50')
  })
})
