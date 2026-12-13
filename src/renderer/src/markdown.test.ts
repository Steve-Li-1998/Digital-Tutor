import { describe, expect, it } from 'vitest'
import { normalizeMath, splitUnfinishedMath } from './markdown'

describe('normalizeMath', () => {
  it('converts bracket delimiters to dollar delimiters', () => {
    expect(normalizeMath('设 \\(x\\) 满足 \\[x^2 = 1\\]')).toBe('设 $x$ 满足 \n\n$$\nx^2 = 1\n$$\n\n')
  })
  it('leaves inline dollar math alone and puts display math on its own lines', () => {
    expect(normalizeMath('$a$ 和 $$b$$ 后')).toBe('$a$ 和 \n\n$$\nb\n$$\n\n 后')
  })
  it('leaves an unclosed display formula untouched', () => {
    expect(normalizeMath('前 $$a$$ 中 $$\\frac{')).toBe('前 \n\n$$\na\n$$\n\n 中 $$\\frac{')
  })
})

describe('splitUnfinishedMath', () => {
  it('passes complete text through', () => {
    expect(splitUnfinishedMath('公式 $$a+b$$ 结束')).toEqual({ ready: '公式 $$a+b$$ 结束', pending: '' })
  })
  it('holds back a display formula that has not closed yet', () => {
    expect(splitUnfinishedMath('前文 $$a$$ 然后 $$\\frac{1}{')).toEqual({
      ready: '前文 $$a$$ 然后 ',
      pending: '$$\\frac{1}{',
    })
  })
})
