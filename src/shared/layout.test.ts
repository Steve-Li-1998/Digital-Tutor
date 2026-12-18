import { describe, expect, it } from 'vitest'
import { readMinerU } from './layout'

const span = (type: string, content: string, bbox = [0, 0, 10, 10]): object => ({ type, content, bbox })
const block = (type: string, bbox: number[], lines: object[][], more: object = {}): object => ({
  type, bbox, lines: lines.map((spans) => ({ bbox, spans })), ...more,
})
const page = (blocks: object[], size = [1000, 500]): object => ({ page_size: size, para_blocks: blocks, discarded_blocks: [block('footer', [0, 480, 100, 500], [[span('text', 'Lecture 2')]])] })

describe('readMinerU', () => {
  it('reads paragraphs and headings with their boxes as fractions of the page', () => {
    const [first] = readMinerU({ pdf_info: [page([block('title', [100, 50, 600, 100], [[span('text', 'Forward Kinematics')]]), block('text', [100, 200, 500, 300], [[span('text', 'first line')], [span('text', 'second line')]])])] })!
    expect(first.blocks).toEqual([
      { id: '1-1', kind: 'title', box: [0.1, 0.1, 0.6, 0.2], lines: [{ box: [0.1, 0.1, 0.6, 0.2], text: 'Forward Kinematics' }], text: 'Forward Kinematics', bullet: false },
      { id: '1-2', kind: 'text', box: [0.1, 0.4, 0.5, 0.6], lines: [{ box: [0.1, 0.4, 0.5, 0.6], text: 'first line' }, { box: [0.1, 0.4, 0.5, 0.6], text: 'second line' }], text: 'first line second line', bullet: false },
    ])
  })
  it('keeps formulas inside a sentence, and leaves those on a line of their own on the page', () => {
    const [first] = readMinerU({ pdf_info: [page([
      block('text', [0, 0, 100, 10], [[span('inline_equation', ' ( 3 \\times 3 ) '), span('text', 'matrix')]]),
      block('interline_equation', [0, 20, 100, 40], [[span('interline_equation', 'a = b')]]),
    ])] })!
    expect(first.blocks.map((b) => b.text)).toEqual(['$( 3 \\times 3 )$ matrix'])
  })
  it('takes a list bullet off the text and remembers it', () => {
    const [first] = readMinerU({ pdf_info: [page([block('text', [0, 0, 100, 10], [[span('text', '\uf0a7 Taylor expansion')]])])] })!
    expect(first.blocks[0]).toMatchObject({ text: 'Taylor expansion', bullet: true })
  })
  it('reads the captions of a picture, and neither the picture nor code and text without letters', () => {
    const [first] = readMinerU({ pdf_info: [page([
      { type: 'image', bbox: [0, 0, 100, 100], blocks: [block('image_body', [0, 0, 100, 80], [[{ type: 'image', image_path: 'x', bbox: [0, 0, 100, 80] }]]), block('image_caption', [0, 80, 100, 90], [[span('text', 'Maine Coon')]]), block('image_footnote', [0, 90, 100, 100], [[span('text', '')]])] },
      block('code_body', [0, 200, 100, 250], [[span('text', 'print(1)')]]),
      block('text', [0, 300, 100, 350], [[span('text', '[105 112 108] 137 1033')]]),
    ])] })!
    expect(first.blocks.map((b) => b.text)).toEqual(['Maine Coon'])
  })
  it('reads a table as its HTML, at the place of the table itself', () => {
    const table = (html: string): object => ({ type: 'table', bbox: [0, 90, 500, 260], blocks: [block('table_caption', [0, 90, 500, 100], [[span('text', 'Table 1: Jacobians')]]), block('table_body', [0, 100, 500, 250], [[{ type: 'table', html, bbox: [0, 100, 500, 250] }]])] })
    const html = '<table><tr><td>Property</td><td>Uses <eq>\\omega</eq></td></tr></table>'
    const [first] = readMinerU({ pdf_info: [page([table(html), table('<table><tr><td>1</td><td><eq>x</eq></td></tr></table>')])] })!
    expect(first.blocks.map((b) => [b.kind, b.text, b.box])).toEqual([['text', 'Table 1: Jacobians', [0, 0.18, 0.5, 0.2]], ['table', html, [0, 0.2, 0.5, 0.5]], ['text', 'Table 1: Jacobians', [0, 0.18, 0.5, 0.2]]])
  })
  it('reads a formula on its own line only when words are written in it', () => {
    const formula = (latex: string): object => block('interline_equation', [0, 20, 100, 40], [[span('interline_equation', latex)]])
    const [first] = readMinerU({ pdf_info: [page([formula('x = 5 \\text{ if } y > 0'), formula('\\mathrm{d}x = \\mathbf{J} \\mathrm{d}q'), formula('\\operatorname{rank}(J) < n')])] })!
    expect(first.blocks.map((b) => [b.kind, b.text])).toEqual([['formula', 'x = 5 \\text{ if } y > 0'], ['formula', '\\operatorname{rank}(J) < n']])
  })
  it('drops what a broken character table left in the text', () => {
    const [first] = readMinerU({ pdf_info: [page([block('title', [0, 0, 100, 10], [[span('text', 'Image Classifica\u0000on')]])])] })!
    expect(first.blocks[0].text).toBe('Image Classificaon')
  })
  it('gives every page a layout, an empty one too, and numbers the blocks by page', () => {
    const pages = readMinerU({ pdf_info: [page([]), page([block('text', [0, 0, 10, 10], [[span('text', 'a')]])])] })!
    expect(pages.map((p) => p.blocks.map((b) => b.id))).toEqual([[], ['2-1']])
  })
  it('refuses what is not such a result', () => {
    expect(readMinerU({ pages: [] })).toBeNull()
    expect(readMinerU('text')).toBeNull()
  })
})
