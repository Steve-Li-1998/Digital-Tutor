import { describe, expect, it } from 'vitest'
import { composeQuestion, formatQuote, inlineQuote, parseQuestion, splitQuote, withQuote } from './quote'

describe('several quotes in one question', () => {
  const items = [
    { quote: '第一段\n$$\nx^2\n$$', note: '这里为什么平方' },
    { quote: '第二段', note: '' },
  ]
  it('writes each quote with the remark on it, then the question, and reads them back', () => {
    const text = composeQuestion(items, '它们有什么关系？')
    expect(text).toBe('> 第一段\n> $$\n> x^2\n> $$\n\n↳ 这里为什么平方\n\n> 第二段\n\n它们有什么关系？')
    expect(parseQuestion(text)).toEqual({ items, body: '它们有什么关系？' })
  })
  it('needs no question after the quotes, and keeps a remark on one line', () => {
    expect(parseQuestion(composeQuestion(items, ''))).toEqual({ items, body: '' })
    expect(composeQuestion([{ quote: 'q', note: ' 两行\n备注 ' }], '')).toBe('> q\n\n↳ 两行 备注')
    // Where a passage is from is its last line.
    const placed = [{ quote: 'a\nb', note: '备注', page: 4 }, { quote: 'c', note: '', page: 12, from: 'explanation' as const }]
    expect(composeQuestion(placed, '问')).toBe('> a\n> b\n> — p. 4\n\n↳ 备注\n\n> c\n> — explanation of p. 12\n\n问')
    expect(parseQuestion(composeQuestion(placed, '问'))).toEqual({ items: placed, body: '问' })
    // A line like it that is all there is of a quote is the quote.
    expect(parseQuestion('> — p. 4')).toEqual({ items: [{ quote: '— p. 4', note: '' }], body: '' })
  })
  it('reads a question stored with a single quote as before, and writes that form for one quote without a remark', () => {
    expect(parseQuestion('> 函数为 $f$\n> 第二行\n\n这是什么意思？')).toEqual({ items: [{ quote: '函数为 $f$\n第二行', note: '' }], body: '这是什么意思？' })
    expect(composeQuestion([{ quote: '函数为 $f$', note: '' }], '为什么？')).toBe(withQuote('函数为 $f$', '为什么？'))
    expect(parseQuestion('学习率是什么？\n> 这行不在开头')).toEqual({ items: [], body: '学习率是什么？\n> 这行不在开头' })
  })
})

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
