import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown } from './Markdown'

describe('Markdown', () => {
  it('renders inline and display formulas with KaTeX', () => {
    const html = renderToStaticMarkup(<Markdown text={'更新规则 $\\theta$：\n\n$$\\theta \\leftarrow \\theta - \\eta \\nabla J(\\theta)$$'} />)
    expect(html).toContain('class="katex"')
    expect(html).toContain('katex-display')
    expect(html).not.toContain('$$')
  })

  it('renders bracket-delimited formulas too', () => {
    expect(renderToStaticMarkup(<Markdown text={'设 \\(x^2\\) 为'} />)).toContain('class="katex"')
  })

  it('shows an invalid formula as red source instead of throwing', () => {
    const html = renderToStaticMarkup(<Markdown text={'坏公式 $\\notacommand{1}$ 之后的文字'} />)
    expect(html).toContain('之后的文字')
    expect(html).toContain('#B42318')
  })

  it('keeps a half-written display formula as plain text while streaming', () => {
    const html = renderToStaticMarkup(<Markdown text={'前文 $$\\frac{1}{'} streaming />)
    expect(html).toContain('pending-math')
    expect(html).toContain('前文')
  })

  it('renders bold that Chinese punctuation hides from the parser', () => {
    const html = renderToStaticMarkup(
      <Markdown text={'一个**神经元（Neuron）**只做两步计算：\n\n- $b$：**偏置（bias）**，相当于阈值。\n- **非线性激活函数 + 隐藏层**才是来源。'} />,
    )
    expect(html).toContain('<strong>神经元（Neuron）</strong>只做两步计算')
    expect(html).toContain('<strong>偏置（bias）</strong>，相当于阈值')
    expect(html).toContain('<strong>非线性激活函数 + 隐藏层</strong>才是来源')
    expect(html).not.toContain('**')
  })

  it('leaves asterisks inside code and formulas alone', () => {
    const html = renderToStaticMarkup(<Markdown text={'代码 `a**b**c` 和公式 $x^{**}$ 不变'} />)
    expect(html).toContain('<code>a**b**c</code>')
    expect(html).not.toContain('<strong>')
  })

  it('renders tables, with formulas inside the cells', () => {
    const table = [
      '图中列出的几种激活函数：',
      '',
      '| 函数 | 形状 | 特点 |',
      '|---|---|---|',
      '| Step | 阶跃 | 输出非 0 即 1 |',
      '| Sigmoid | S 形，值域 $(0,1)$ | 平滑，可以解释为概率 |',
      '| ReLU | $\\max(0,z)$ | **默认选择** |',
    ].join('\n')
    const html = renderToStaticMarkup(<Markdown text={table} />)
    expect(html).toContain('<table>')
    expect(html).toContain('<th>函数</th>')
    expect((html.match(/<tr>/g) ?? []).length).toBe(4)
    expect(html).toContain('<td>阶跃</td>')
    // Two formulas, each in its own cell, and bold inside a cell.
    expect((html.match(/class="katex"/g) ?? []).length).toBe(2)
    expect(html).toContain('<strong>默认选择</strong>')
    expect(html).not.toContain('|---|')
  })

  it('does not strike through text between single tildes', () => {
    const html = renderToStaticMarkup(<Markdown text={'大约 3~5 次，误差 ~0.1，~~这句删掉~~'} />)
    expect(html).toContain('3~5 次')
    expect(html).toContain('<del>这句删掉</del>')
  })

  it('renders ordinary Markdown', () => {
    const html = renderToStaticMarkup(<Markdown text={'## 标题\n\n- 一\n- 二\n\n**重点**'} />)
    expect(html).toContain('<h2>标题</h2>')
    expect(html).toContain('<li>一</li>')
    expect(html).toContain('<strong>重点</strong>')
  })
})
