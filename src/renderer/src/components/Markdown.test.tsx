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

  it('renders ordinary Markdown', () => {
    const html = renderToStaticMarkup(<Markdown text={'## 标题\n\n- 一\n- 二\n\n**重点**'} />)
    expect(html).toContain('<h2>标题</h2>')
    expect(html).toContain('<li>一</li>')
    expect(html).toContain('<strong>重点</strong>')
  })
})
