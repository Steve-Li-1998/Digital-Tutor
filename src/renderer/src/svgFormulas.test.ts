import { describe, expect, it } from 'vitest'
import { hasFormula, hasMarks, plain, textParts } from './svgFormulas'

describe('formulas in the text of a drawing', () => {
  it('tells the formulas from the writing around them, however they are marked', () => {
    expect(textParts('策略 $\\pi(a \\mid s)$ 的值')).toEqual([{ text: '策略 ' }, { tex: '\\pi(a \\mid s)' }, { text: ' 的值' }])
    expect(textParts('$$\\frac{1}{2}$$')).toEqual([{ tex: '\\frac{1}{2}' }])
    expect(textParts('\\(x_t\\) and $y$')).toEqual([{ tex: 'x_t' }, { text: ' and ' }, { tex: 'y' }])
    expect(textParts('a \\$ sign in $\\$5$')).toEqual([{ text: 'a $ sign in ' }, { tex: '\\$5' }])
  })
  it('reads dollar signs that stand for money as writing', () => {
    expect(hasFormula('costs $5 and $10')).toBe(false)
    expect(hasFormula('a $ b $ c')).toBe(false)
    expect(hasFormula('no formula')).toBe(false)
    expect(hasFormula('reward $r_t$')).toBe(true)
  })
  it('takes a dollar sign with a backslash before it as money, shown without the backslash', () => {
    expect(hasFormula('cost \\$5 or pay in US\\$ later')).toBe(false)
    expect(hasFormula('\\$5 costs$')).toBe(false)
    expect(hasMarks('cost \\$5')).toBe(true)
    expect(hasMarks('cost 5')).toBe(false)
    expect(plain('cost \\$5 or US\\$')).toBe('cost $5 or US$')
    expect(textParts('\\$5 for $x$')).toEqual([{ text: '$5 for ' }, { tex: 'x' }])
  })
})
