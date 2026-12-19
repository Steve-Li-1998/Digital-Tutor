import { describe, expect, it } from 'vitest'
import { readLayout, readMiddle, readMinerU } from './layout'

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
    // Where the formula lies is known all the same, so that it can be pointed at.
    expect(first.kept).toEqual([[0, 0.04, 0.1, 0.08]])
    // And what it says, so that it can be selected.
    expect(first.formulas).toEqual([{ box: [0, 0.04, 0.1, 0.08], text: '$$a = b$$' }])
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

describe('readMiddle', () => {
  const text = (content: string): object => ({ type: 'text', content })
  const middle = (pages: object[], sizes = pages.length): object => ({
    schema: 'docvortex.middle', schema_version: '2.0', is_full_document: true,
    metadata: { file_suffix: 'pdf', producer: { name: 'mineru', version: '4.1.0' } },
    extensions: { docvortex_layout: { version: 1, pages: Array.from({ length: sizes }, (_, page_idx) => ({ page_idx, width_pt: 960, height_pt: 540 })) } },
    pages,
  })

  it('reads paragraphs and headings with their boxes, which are fractions of the page already', () => {
    const [first] = readMiddle(middle([{ page_idx: 0, blocks: [
      { type: 'paragraph_title', index: 0, level: 2, bbox: [0.1, 0.1, 0.6, 0.2], content: [text('Forward Kinematics')] },
      { type: 'text', index: 1, bbox: [0.1, 0.4, 0.5, 0.6], content: [text('\uf0a7 time dependent matrix '), { type: 'equation_inline', content: ' R = R(t) ' }, { type: 'hyperlink', url: 'https://example.org', content: [text(' see here')] }] },
    ] }]))!
    expect(first.blocks).toEqual([
      { id: '1-1', kind: 'title', box: [0.1, 0.1, 0.6, 0.2], lines: [], text: 'Forward Kinematics', bullet: false },
      { id: '1-2', kind: 'text', box: [0.1, 0.4, 0.5, 0.6], lines: [], text: 'time dependent matrix $R = R(t)$ see here', bullet: true },
    ])
  })
  it('leaves out headers, footers, page numbers, pictures, code and formulas without words', () => {
    const [first] = readMiddle(middle([{ page_idx: 0, blocks: [
      { type: 'header', bbox: [0, 0, 1, 0.05], content: [text('Lecture 2')] },
      { type: 'page_number', bbox: [0.9, 0.95, 1, 1], content: [text('7')] },
      { type: 'equation', bbox: [0.2, 0.2, 0.8, 0.3], content: '\\mathbf{x} = \\mathbf{J} \\dot{q}' },
      { type: 'equation', bbox: [0.2, 0.3, 0.8, 0.4], content: 'x = 5 \\text{ if } y > 0' },
      { type: 'code', sub_type: 'code', bbox: [0.1, 0.5, 0.9, 0.6], content: [{ type: 'code_body', bbox: [0.1, 0.5, 0.9, 0.6], content: [text('print(1)')] }, { type: 'code_caption', bbox: [0.1, 0.6, 0.9, 0.65], content: [text('Listing 1: an example')] }] },
      { type: 'image', bbox: [0.1, 0.7, 0.5, 0.9], content: [{ type: 'image_body', bbox: [0.1, 0.7, 0.5, 0.85], image_path: 'images/a.jpg' }, { type: 'image_caption', bbox: [0.1, 0.85, 0.5, 0.9], content: [text('Maine Coon')] }, { type: 'image_footnote', content: [text('no box of its own')] }] },
    ] }]))!
    expect(first.blocks.map((b) => [b.kind, b.text])).toEqual([['formula', 'x = 5 \\text{ if } y > 0'], ['text', 'Listing 1: an example'], ['text', 'Maine Coon']])
    // Where what is left as it stands lies is known all the same: the formula, the code and the picture.
    expect(first.kept).toEqual([[0.2, 0.2, 0.8, 0.3], [0.1, 0.5, 0.9, 0.6], [0.1, 0.7, 0.5, 0.85]])
    // Every formula is known by what it says, the one with words too: on the original it is as much a picture.
    expect(first.formulas).toEqual([
      { box: [0.2, 0.2, 0.8, 0.3], text: '$$\\mathbf{x} = \\mathbf{J} \\dot{q}$$' },
      { box: [0.2, 0.3, 0.8, 0.4], text: '$$x = 5 \\text{ if } y > 0$$' },
    ])
  })
  it('reads a table as its HTML, at the box of its body or else of the table', () => {
    const html = '<table><tr><td>Property</td><td>Uses <eq>\\omega</eq></td></tr></table>'
    const [first] = readMiddle(middle([{ page_idx: 0, blocks: [
      { type: 'table', bbox: [0.1, 0.1, 0.9, 0.5], content: [{ type: 'table_caption', bbox: [0.1, 0.1, 0.9, 0.15], content: [text('Table 1')] }, { type: 'table_body', content: html }] },
      { type: 'table', bbox: [0.1, 0.5, 0.9, 0.9], content: [{ type: 'table_body', bbox: [0.1, 0.55, 0.9, 0.9], content: html }] },
      { type: 'table', bbox: [0.1, 0.9, 0.9, 1], content: [{ type: 'table_body', content: 'a   b\n1   2' }] },
    ] }]))!
    expect(first.blocks.map((b) => [b.kind, b.box])).toEqual([['text', [0.1, 0.1, 0.9, 0.15]], ['table', [0.1, 0.1, 0.9, 0.5]], ['table', [0.1, 0.55, 0.9, 0.9]]])
  })
  it('reads the items of a list one by one where each has a box, and as one block where they have none', () => {
    const [first] = readMiddle(middle([{ page_idx: 0, blocks: [
      { type: 'list', sub_type: 'text', bbox: [0.1, 0.1, 0.9, 0.3], content: [{ type: 'text', bbox: [0.1, 0.1, 0.9, 0.2], content: [text('• first')] }, { type: 'text', bbox: [0.1, 0.2, 0.9, 0.3], content: [text('• second')] }] },
      { type: 'list', sub_type: 'text', bbox: [0.1, 0.4, 0.9, 0.6], content: [{ type: 'text', content: [text('third')] }, { type: 'list', content: [{ type: 'text', content: [text('fourth')] }] }] },
    ] }]))!
    expect(first.blocks.map((b) => [b.text, b.bullet, b.box])).toEqual([['first', true, [0.1, 0.1, 0.9, 0.2]], ['second', true, [0.1, 0.2, 0.9, 0.3]], ['third fourth', false, [0.1, 0.4, 0.9, 0.6]]])
  })
  it('gives every page of the PDF a layout, those it lists no blocks for too', () => {
    const pages = readMiddle(middle([{ page_idx: 2, blocks: [{ type: 'text', bbox: [0, 0, 1, 1], content: [text('on the third page')] }] }], 4))!
    expect(pages.map((p) => p.blocks.map((b) => b.id))).toEqual([[], [], ['3-1'], []])
  })
  it('refuses what is not such a result, and either reader is tried', () => {
    expect(readMiddle({ pdf_info: [] })).toBeNull()
    expect(readMiddle({ schema: 'docvortex.middle', pages: [{ page_idx: -1, blocks: [] }] })).toBeNull()
    expect(readLayout({ pdf_info: [] })).toEqual([])
    expect(readLayout(middle([], 2))).toEqual([{ blocks: [], kept: [], formulas: [] }, { blocks: [], kept: [], formulas: [] }])
    expect(readLayout({ something: 'else' })).toBeNull()
  })
})
