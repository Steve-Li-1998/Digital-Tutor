import { describe, expect, it } from 'vitest'
import { mermaidMath, normalizeMath,splitLooseStrong, splitUnfinishedMath, withoutUnfinishedLink } from './markdown'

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
  it('leaves code as it was written', () => {
    for (const code of [
      '```mermaid\nflowchart LR\n  A["$$\\dot{q}$$"]\n```',
      '```js\nconst r = /\\((.*?)\\)/, s = /\\[a\\]/\n```\n',
      '~~~\n$$a$$\n```\n$$b$$\n~~~',
      '- 例子\n  ```\n  $$a$$\n  ```\n',
      '```\n$$a$$ 还在写',
      '写成 `$$a$$` 或 ``\\(b\\)`` 都行',
    ]) expect(normalizeMath(code)).toBe(code)
  })
  it('still finds the formulas around code', () => {
    expect(normalizeMath('\\(a\\)\n```\n\\(b\\)\n```\n\\(c\\) `\\(d\\)` \\(e\\)')).toBe('$a$\n```\n\\(b\\)\n```\n$c$ `\\(d\\)` $e$')
    expect(normalizeMath('$$\\text{``引用\'\'}$$')).toBe('\n\n$$\n\\text{``引用\'\'}\n$$\n\n')
  })
})

describe('mermaidMath', () => {
  it('gives formulas in single dollars the form Mermaid draws, and nothing else', () => {
    expect(mermaidMath('A["速度 $\\dot{q}$ 和 $x_1$"] --> B["$$y^2$$"]')).toBe('A["速度 $$\\dot{q}$$ 和 $$x_1$$"] --> B["$$y^2$$"]')
    expect(mermaidMath('A["$5 到 $10"]')).toBe('A["$5 到 $10"]')
  })
  it('ends the rows of a matrix in a way Mermaid leaves alone', () => {
    expect(mermaidMath('A["a\\\\b $$1 \\\\ 2$$"]')).toBe('A["a\\\\b $$1 \\cr  2$$"]')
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
  it('does not take dollars in code for a formula', () => {
    for (const text of ['`$$` 是公式的标记', '```\n$$a', '```\necho $$\n```\n后文']) expect(splitUnfinishedMath(text)).toEqual({ ready: text, pending: '' })
    expect(splitUnfinishedMath('```\n$$\n```\n然后 $$x')).toEqual({ ready: '```\n$$\n```\n然后 ', pending: '$$x' })
  })
})

describe('splitLooseStrong', () => {
  it('finds bold that ends in a bracket and is followed by a character', () => {
    expect(splitLooseStrong('一个**神经元（Neuron）**只做两步计算：')).toEqual([
      { strong: false, text: '一个' },
      { strong: true, text: '神经元（Neuron）' },
      { strong: false, text: '只做两步计算：' },
    ])
  })
  it('finds several in one line and leaves the rest alone', () => {
    expect(splitLooseStrong('**偏置（bias）**和**激活函数（activation function）**。')).toEqual([
      { strong: true, text: '偏置（bias）' },
      { strong: false, text: '和' },
      { strong: true, text: '激活函数（activation function）' },
      { strong: false, text: '。' },
    ])
  })
  it('does not treat stray or spaced asterisks as bold', () => {
    expect(splitLooseStrong('2 ** 3 等于 8')).toEqual([{ strong: false, text: '2 ** 3 等于 8' }])
    expect(splitLooseStrong('没有加粗')).toEqual([{ strong: false, text: '没有加粗' }])
    expect(splitLooseStrong('只有一半 **开头')).toEqual([{ strong: false, text: '只有一半 **开头' }])
  })
})

describe('withoutUnfinishedLink', () => {
  it('holds back a link until it is complete, one in brackets until they are closed', () => {
    expect(withoutUnfinishedLink('增长。（[财新](https://a.exa')).toBe('增长。')
    expect(withoutUnfinishedLink('增长。 ([财新](https://a.example/)')).toBe('增长。')
    expect(withoutUnfinishedLink('增长。（[财')).toBe('增长。')
    expect(withoutUnfinishedLink('增长。（[财新]')).toBe('增长。')
    expect(withoutUnfinishedLink('去 [财新](https://a')).toBe('去 ')
    for (const whole of ['增长。（[财新](https://a.example/)）', '去 [财新](https://a.example/)', '区间 [0, 1) 上的 a[3]']) expect(withoutUnfinishedLink(whole)).toBe(whole)
  })
})
