import { describe, expect, it } from 'vitest'
import { formatQuote, inlineQuote, splitQuote, withQuote } from './quote'

describe('formatQuote', () => {
  it('prefixes every line and leaves room for the question', () => {
    expect(formatQuote('函数为 $f_{s,m}(x)$')).toBe('> 函数为 $f_{s,m}(x)$\n\n')
    expect(formatQuote(' 第一行\n\n$$\nx^2\n$$ ')).toBe('> 第一行\n>\n> $$\n> x^2\n> $$\n\n')
  })
})

describe('withQuote', () => {
  it('puts the quote before the question and round-trips through splitQuote', () => {
    const text = withQuote('第一行\n$$\nx^2\n$$', '为什么？')
    expect(text).toBe('> 第一行\n> $$\n> x^2\n> $$\n\n为什么？')
    expect(splitQuote(text)).toEqual({ quote: '第一行\n$$\nx^2\n$$', body: '为什么？' })
  })
  it('is just the question without a quote, and just the quote without a question', () => {
    expect(withQuote('', '为什么？')).toBe('为什么？')
    expect(withQuote('只有引用', '')).toBe('> 只有引用')
  })
})

describe('inlineQuote', () => {
  it('puts everything on one line and keeps formulas renderable', () => {
    expect(inlineQuote('更新规则是 $\\theta$：\n\n$$\n\\theta \\leftarrow \\theta - \\eta\n$$\n\n要点')).toBe(
      '更新规则是 $\\theta$： $\\theta \\leftarrow \\theta - \\eta$ 要点',
    )
  })
})

describe('splitQuote', () => {
  it('separates the opening quote from the question', () => {
    expect(splitQuote('> 函数为 $f$\n> 第二行\n\n这是什么意思？')).toEqual({ quote: '函数为 $f$\n第二行', body: '这是什么意思？' })
  })
  it('round-trips with formatQuote', () => {
    const selection = '第一行\n\n$$\nx^2\n$$'
    expect(splitQuote(formatQuote(selection) + '为什么？')).toEqual({ quote: selection, body: '为什么？' })
  })
  it('leaves a plain question alone', () => {
    expect(splitQuote('学习率是什么？\n> 这行不在开头')).toEqual({ quote: '', body: '学习率是什么？\n> 这行不在开头' })
  })
  it('handles a quote with no question after it', () => {
    expect(splitQuote('> 只有引用')).toEqual({ quote: '只有引用', body: '' })
  })
})
