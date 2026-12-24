import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { describe, expect, it } from 'vitest'
import { remarkTags } from './htmlTags'
import { spacedDetails } from './markdown'

const shown = (text: string, unfinished = false): string =>
  renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm, remarkMath, remarkTags(unfinished)], rehypePlugins: [rehypeKatex] }, spacedDetails(text))).replace(/\n/g, '')

describe('remarkTags', () => {
  it('folds away what stands between <details> and </details>, read as Markdown', () => {
    const folded = '<details><summary>参考答案</summary><p>至少有<strong>四个</strong>。</p></details>'
    expect(shown('<details>\n<summary>参考答案</summary>\n\n至少有**四个**。\n\n</details>')).toBe(folded)
    expect(shown('<details>\n<summary>参考答案</summary>\n至少有**四个**。\n</details>')).toBe(folded)
    expect(shown('<details><summary>参考答案</summary>至少有**四个**。</details>')).toBe(folded)
    expect(shown('<details>\n\n<summary>参考答案</summary>\n\n至少有**四个**。\n\n</details>')).toBe(folded)
  })
  it('reads the line a folded part is headed by as Markdown too', () => {
    expect(shown('<details><summary>**提示**：用 `x` 和 <kbd>K</kbd></summary>内容</details>')).toBe(
      '<details><summary><strong>提示</strong>：用 <code>x</code> 和 <kbd>K</kbd></summary><p>内容</p></details>',
    )
    expect(shown('<details>\n<summary>\n求 $x$\n</summary>\n内容\n</details>')).toMatch(/^<details><summary>求 <span class="katex">.*<\/span><\/summary><p>内容<\/p><\/details>$/)
    expect(shown('<details><summary>还在', true)).toBe('<details><summary>还在</summary></details>')
    expect(shown('- 题\n  <details><summary>答</summary>四</details>\n- 下一题')).toContain('<details><summary>答</summary><p>四</p></details>')
  })
  it('keeps what follows the folded part outside it, and folds one part inside another', () => {
    expect(shown('前\n<details open>\n甲\n<details><summary>乙</summary>丙</details>\n</details>\n后')).toBe(
      '<p>前</p><details open=""><p>甲</p><details><summary>乙</summary><p>丙</p></details></details><p>后</p>',
    )
  })
  it('folds a part still being written, and leaves one never closed as text', () => {
    expect(shown('<details>\n<summary>答案</summary>\n\n还在', true)).toBe('<details><summary>答案</summary><p>还在</p></details>')
    expect(shown('<details>\n\n没有结尾')).toBe('&lt;details&gt;<p>没有结尾</p>')
  })
  it('shows the harmless tags within a line, in pairs', () => {
    expect(shown('H<sub>2</sub>O，x<sup>2</sup>，按 <kbd>Ctrl</kbd>，<mark>重点 **词**</mark>，<u>线</u>')).toBe(
      '<p>H<sub>2</sub>O，x<sup>2</sup>，按 <kbd>Ctrl</kbd>，<mark>重点 <strong>词</strong></mark>，<u>线</u></p>',
    )
    expect(shown('| a |\n|---|\n| 一<br>二<br/>三 |')).toContain('<td>一<br/>二<br/>三</td>')
    expect(shown('没有结尾的 <u>线')).toBe('<p>没有结尾的 &lt;u&gt;线</p>')
  })
  it('leaves all other HTML, and what only looks like it, as text', () => {
    expect(shown('vector<int> 和 a <b> c，<img src="x">')).toBe('<p>vector&lt;int&gt; 和 a &lt;b&gt; c，&lt;img src=&quot;x&quot;&gt;</p>')
    expect(shown('用 `<details>` 和 `<br>` 标签')).toBe('<p>用 <code>&lt;details&gt;</code> 和 <code>&lt;br&gt;</code> 标签</p>')
    expect(shown('```html\n<details>\n<summary>a</summary>\nb\n</details>\n```')).toContain('&lt;details&gt;&lt;summary&gt;a&lt;/summary&gt;b&lt;/details&gt;')
  })
})
