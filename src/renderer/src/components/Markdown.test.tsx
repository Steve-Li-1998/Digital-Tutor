import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown } from './Markdown'
import { demoDocument } from './HtmlDemo'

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
  it('turns the numbers of cited sources into links named after the site', () => {
    const sources = [
      { id: 1, title: 'Meme wiki', url: 'https://www.cnmeme.com/entry' },
      { id: 2, title: 'A video', url: 'https://www.bilibili.com/video/1' },
    ]
    const html = renderToStaticMarkup(
      <Markdown text={'来源是主播 [1]。例子很多 [2][1]，但 [9] 不存在，代码 `a[1]` 和下标 x[2] 不是引用。'} sources={sources} />,
    )
    expect(html.match(/class="cite"/g)).toHaveLength(3)
    expect(html).toContain('href="https://www.cnmeme.com/entry"')
    expect(html).toContain('>cnmeme</a>')
    expect(html).toContain('>bilibili</a>')
    expect(html).toContain('target="_blank"')
    // Everything else is left as written.
    expect(html).toContain('[9] 不存在')
    expect(html).toContain('<code>a[1]</code>')
    expect(html).toContain('x[2]')
  })
  it('leaves bracketed numbers alone when the reply has no sources', () => {
    expect(renderToStaticMarkup(<Markdown text={'见 [1] 和 [2]'} />)).toContain('见 [1] 和 [2]')
  })
  it('marks links to a page of the PDF and opens web links outside the app', () => {
    const html = renderToStaticMarkup(<Markdown text={'见 [第 3 页](#page=3) 和 [论文](https://example.com/p) 以及 [别的](other.md)'} />)
    expect(html).toContain('<a href="#page=3" class="page-link" title="跳到第 3 页">第 3 页</a>')
    expect(html).toContain('<a href="https://example.com/p" target="_blank" rel="noreferrer">论文</a>')
    expect(html).toContain('<a href="other.md">别的</a>')
  })
  it('gives a code block a copy button and leaves inline code alone', () => {
    const html = renderToStaticMarkup(<Markdown text={'行内 `x`\n\n```cpp\nint main() {}\n```'} />)
    expect(html.match(/class="code-copy"/g)).toHaveLength(1)
    expect(html).toContain('<div class="code-block named"><div class="code-lang">cpp</div><pre><code class="language-cpp">int main() {}')
  })
  it('shows a Mermaid block as its source until the diagram is drawn', () => {
    // Drawing happens in the browser after mounting; a static render shows what is there before that.
    const html = renderToStaticMarkup(<Markdown text={'```mermaid\ngraph TD\n  A --> B\n```'} />)
    expect(html).toContain('<code class="language-mermaid">graph TD')
    expect(html).not.toContain('mermaid-error')
  })
  it('shows a whole SVG block as a picture and an unfinished one as its source', () => {
    const html = renderToStaticMarkup(<Markdown text={'```svg\n<svg viewBox="0 0 10 10"><script>alert(1)</script><circle r="4"/></svg>\n```'} />)
    // Loaded as a picture, so nothing in it becomes part of the page; the namespace it left out is added.
    expect(html).toContain('<div class="svg-figure"><img src="data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<circle')
    expect(renderToStaticMarkup(<Markdown text={'```xml\n<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>\n```'} />)).toContain('class="svg-figure"')
    const unfinished = renderToStaticMarkup(<Markdown text={'```svg\n<svg viewBox="0 0 10 10"><circle r="4"/>\n```'} />)
    expect(unfinished).not.toContain('svg-figure')
    expect(unfinished).toContain('class="code-block')
    expect(renderToStaticMarkup(<Markdown text={'```xml\n<note>hi</note>\n```'} />)).not.toContain('svg-figure')
  })
  it('runs a whole HTML page in a closed frame and shows anything less as its source', () => {
    const page = '<!DOCTYPE html>\n<html><head><meta http-equiv="Content-Security-Policy" content="default-src *"></head><body><script>draw()</script></body></html>'
    const html = renderToStaticMarkup(<Markdown text={'```html\n' + page + '\n```'} />)
    // Scripts only: no access to the app's own origin, no forms, no pop-ups, no leaving the frame.
    expect(html).toContain('<iframe sandbox="allow-scripts"')
    // The app's rule on what may be loaded comes before anything the page says.
    const shown = demoDocument(page)
    expect(shown.indexOf("default-src 'none'")).toBeGreaterThan(0)
    expect(shown.indexOf("default-src 'none'")).toBeLessThan(shown.indexOf('default-src *'))
    expect(shown.match(/<!DOCTYPE/gi)).toHaveLength(1)
    for (const less of ['<html><body><p>没写完', '<div><script>x()</script></div>', '<p>一段示例</p>']) {
      const out = renderToStaticMarkup(<Markdown text={'```html\n' + less + '\n```'} />)
      expect(out).not.toContain('<iframe')
      expect(out).toContain('class="code-block')
    }
  })
})
