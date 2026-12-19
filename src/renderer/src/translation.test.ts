import { describe, expect, it } from 'vitest'
import type { LayoutBlock } from '../../shared/layout'
import { blockAt, coloursOf, evenSizes, lineBoxOf, lineHeightOf, linesOnlyRead, measuredLines, readTable, splitFormulas, tableLines } from './translation'

const pixels = (...runs: Array<[number, [number, number, number]]>): Uint8ClampedArray =>
  new Uint8ClampedArray(runs.flatMap(([count, [r, g, b]]) => Array.from({ length: count }, () => [r, g, b, 255]).flat()))

describe('splitFormulas', () => {
  it('takes the formulas out of a sentence', () => {
    expect(splitFormulas('矩阵 $S(t)$ 是反对称的')).toEqual([{ text: '矩阵 ' }, { formula: 'S(t)' }, { text: ' 是反对称的' }])
    expect(splitFormulas('$a$ 和 $b$')).toEqual([{ formula: 'a' }, { text: ' 和 ' }, { formula: 'b' }])
  })
  it('leaves a sentence without formulas, and a lone dollar sign, as they are', () => {
    expect(splitFormulas('纯文字')).toEqual([{ text: '纯文字' }])
    expect(splitFormulas('costs $5')).toEqual([{ text: 'costs $5' }])
  })
})

describe('evenSizes', () => {
  it('gives sizes that are nearly the same the middle one of them, and leaves the others apart', () => {
    expect(evenSizes([26.5, 40, 29.4, 26.5, 12])).toEqual([26.5, 40, 26.5, 26.5, 12])
    expect(evenSizes([])).toEqual([])
  })
})

describe('coloursOf', () => {
  it('finds dark writing on light paper', () => {
    expect(coloursOf(pixels([900, [255, 255, 255]], [80, [20, 30, 120]], [20, [140, 145, 190]]))).toEqual({ paper: 'rgb(255, 255, 255)', ink: 'rgb(20, 30, 120)' })
  })
  it('finds light writing on dark paper', () => {
    expect(coloursOf(pixels([900, [10, 20, 60]], [100, [250, 250, 250]]))).toEqual({ paper: 'rgb(10, 20, 60)', ink: 'rgb(250, 250, 250)' })
  })
  it('falls back on black or white when no ink can be told', () => {
    expect(coloursOf(pixels([100, [250, 250, 250]])).ink).toBe('rgb(20, 20, 20)')
    expect(coloursOf(pixels([100, [30, 30, 30]])).ink).toBe('rgb(245, 245, 245)')
  })
})

describe('lineHeightOf', () => {
  /** A block ten pixels wide: one row for every letter, `#` for a row of writing and `.` for one of bare paper. */
  const rows = (picture: string): Uint8ClampedArray =>
    new Uint8ClampedArray([...picture].flatMap((row) => Array.from({ length: 10 }, (_, x) => (row === '#' && x > 1 && x < 8 ? [10, 10, 10, 255] : [255, 255, 255, 255])).flat()))
  it('measures the lines that rows of bare paper part', () => {
    expect(lineHeightOf(rows('..########....########....########..'), 10)).toBe(8)
  })
  it('takes a dot standing apart for part of its line, and a speck for nothing', () => {
    expect(lineHeightOf(rows('.#.#######....#....'), 10)).toBe(9)
  })
  it('finds nothing on bare paper', () => {
    expect(lineHeightOf(rows('..........'), 10)).toBeNull()
  })
  it('gives writing of one size the same line, whether a letter reaches below it or not', () => {
    // Measured on one slide, both written in the same size: capitals alone, and with a y and a p.
    const capitals = lineBoxOf(23.1, 'Forward Kinematics')
    const below = lineBoxOf(29.6, 'Taylor expansion')
    expect(Math.abs(capitals - below)).toBeLessThan(0.5)
    expect(lineBoxOf(29.6, '泰勒展开')).toBe(below)
  })
})

describe('linesOnlyRead', () => {
  const block: LayoutBlock = {
    id: '4-1', kind: 'text', box: [0.1, 0.1, 0.9, 0.3], text: 'a core task in the text layer', bullet: false,
    lines: [{ box: [0.1, 0.1, 0.9, 0.2], text: 'a core task' }, { box: [0.1, 0.2, 0.6, 0.3], text: 'in the text layer' }],
  }
  it('gives the lines the PDF has no text of its own for', () => {
    expect(linesOnlyRead([block], [])).toEqual([{ key: '4-1:0', box: [0.1, 0.1, 0.9, 0.2], text: 'a core task' }, { key: '4-1:1', box: [0.1, 0.2, 0.6, 0.3], text: 'in the text layer' }])
    // A piece of the PDF's own text in the second line: that one can be selected as it is.
    expect(linesOnlyRead([block], [[0.3, 0.25]]).map((line) => line.key)).toEqual(['4-1:0'])
    // The footer's text, elsewhere on the page, covers nothing.
    expect(linesOnlyRead([block], [[0.5, 0.95]])).toHaveLength(2)
  })
})

describe('readTable', () => {
  const cell = (parts: unknown[], more: object = {}): object => ({ head: false, columns: 1, rows: 1, parts, ...more })
  it('reads rows and cells with their text and formulas', () => {
    expect(readTable('<table><tr><td>属性</td><td>解析雅可比 <eq>J_A</eq></td></tr><tr><td>需要转换吗？</td><td>是：<eq>\\dot{\\phi}_e = \\text{欧拉角的时间导数}</eq></td></tr></table>')).toEqual([
      [cell([{ text: '属性' }]), cell([{ text: '解析雅可比 ' }, { formula: 'J_A' }])],
      [cell([{ text: '需要转换吗？' }]), cell([{ text: '是：' }, { formula: '\\dot{\\phi}_e = \\text{欧拉角的时间导数}' }])],
    ])
  })
  it('keeps how far a cell spans and which cells are headings', () => {
    expect(readTable('<table><thead><tr><th colspan="2">标题</th></tr></thead><tbody><tr><td rowspan=3>甲</td><td>乙</td></tr></tbody></table>')).toEqual([
      [cell([{ text: '标题' }], { head: true, columns: 2 })],
      [cell([{ text: '甲' }], { rows: 3 }), cell([{ text: '乙' }])],
    ])
  })
  it('takes a less-than sign in a formula for what it is, and reads entities', () => {
    expect(readTable('<table><tr><td><eq>a < b</eq></td><td>x &lt; y &amp; z<br>次行</td></tr></table>')).toEqual([
      [cell([{ formula: 'a < b' }]), cell([{ text: 'x < y & z' }, { text: '\n' }, { text: '次行' }])],
    ])
  })
  it('lets nothing but the table through', () => {
    const rows = readTable('<table><tr><td onclick="x()"><img src=x onerror="alert(1)"><script>alert(2)</script><b>粗体</b></td></tr></table>')
    expect(rows).toEqual([[cell([{ text: 'alert(2)' }, { text: '粗体' }])]])
    expect(readTable('没有表格')).toBeNull()
  })
  it('reads a table whose tags were not closed', () => {
    expect(readTable('<table><tr><td>甲<td>乙<tr><td>丙')).toEqual([[cell([{ text: '甲' }]), cell([{ text: '乙' }])], [cell([{ text: '丙' }])]])
  })
})

describe('blockAt', () => {
  const at = (id: string, box: [number, number, number, number]): LayoutBlock => ({ id, kind: 'text', box, lines: [], text: id, bullet: false })
  const blocks = [at('outer', [0.1, 0.1, 0.9, 0.5]), at('inner', [0.2, 0.2, 0.4, 0.3]), at('below', [0.1, 0.6, 0.9, 0.7])]
  it('finds the block under a point, and the smaller of two that hold it', () => {
    expect(blockAt(blocks, 0.5, 0.4)).toBe('outer')
    expect(blockAt(blocks, 0.3, 0.25)).toBe('inner')
    expect(blockAt(blocks, 0.5, 0.65)).toBe('below')
  })
  it('counts a point just beside a block as on it, and finds nothing on the empty page', () => {
    expect(blockAt(blocks, 0.5, 0.598)).toBe('below')
    expect(blockAt(blocks, 0.5, 0.55)).toBeNull()
    expect(blockAt(blocks, 0.95, 0.3)).toBeNull()
  })
})

describe('tableLines', () => {
  // A table drawn 100 by 60 at the left top quarter of the page, white with black writing.
  const draw = (marks: Array<[number, number, number, number]>): Uint8ClampedArray => {
    const data = new Uint8ClampedArray(100 * 60 * 4).fill(255)
    for (const [x0, y0, x1, y1] of marks)
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.fill(0, (y * 100 + x) * 4, (y * 100 + x) * 4 + 3)
    return data
  }
  const table = (text: string): LayoutBlock => ({ id: 't', kind: 'table', box: [0, 0, 0.5, 0.5], lines: [], text, bullet: false })
  const html = '<table><tr><td>甲</td><td><eq>x^2</eq> 乙</td></tr><tr><td>丙</td><td></td></tr></table>'
  const writing: Array<[number, number, number, number]> = [[10, 10, 30, 20], [60, 8, 90, 22], [10, 40, 20, 50]]

  it('finds the cells by the rulings, and each one by its writing', () => {
    const rulings: Array<[number, number, number, number]> = [[0, 0, 100, 1], [0, 29, 100, 31], [0, 59, 100, 60], [0, 0, 1, 60], [49, 0, 51, 60], [99, 0, 100, 60]]
    const lines = tableLines(table(html), draw([...rulings, ...writing]), 100)
    expect(lines.map((line) => line.text)).toEqual(['甲', '$x^2$ 乙', '丙'])
    expect(lines[0].box).toEqual([0.05, 10 / 120, 0.15, 20 / 120])
    expect(lines[1].box).toEqual([0.3, 8 / 120, 0.45, 22 / 120])
    expect(lines[2].box).toEqual([0.05, 40 / 120, 0.1, 50 / 120])
  })
  it('finds them by the bare paper between where nothing is ruled', () => {
    const lines = tableLines(table(html), draw(writing), 100)
    expect(lines.map((line) => line.text)).toEqual(['甲', '$x^2$ 乙', '丙'])
    expect(lines[1].box).toEqual([0.3, 8 / 120, 0.45, 22 / 120])
  })
  it('gives a cell across two columns the writing of both', () => {
    const lines = tableLines(table('<table><tr><td colspan="2">甲</td></tr><tr><td>乙</td><td>丙</td></tr></table>'), draw([[20, 10, 70, 20], [10, 40, 20, 50], [60, 40, 70, 50]]), 100)
    expect(lines.map((line) => [line.text, line.box[0], line.box[2]])).toEqual([['甲', 0.1, 0.35], ['乙', 0.05, 0.1], ['丙', 0.3, 0.35]])
  })
  it('does not take a line of dense print for a ruling', () => {
    // Two rows parted by a ruling; the upper one holds two lines of print that is ink for most of its length.
    const print = (y: number): Array<[number, number, number, number]> => Array.from({ length: 22 }, (_, n) => [6 + n * 4, y, 9 + n * 4, y + 6])
    const rulings: Array<[number, number, number, number]> = [[0, 0, 100, 1], [0, 34, 100, 35], [0, 59, 100, 60]]
    const lines = tableLines(table('<table><tr><td>one two three four</td></tr><tr><td>乙</td></tr></table>'), draw([...rulings, ...print(6), ...print(20), [10, 42, 30, 50]]), 100)
    // The cell of two lines gives each of them its half of the text.
    expect(lines.map((line) => [line.text, line.box[1], line.box[3]])).toEqual([['one two', 6 / 120, 12 / 120], ['three four', 20 / 120, 26 / 120], ['乙', 42 / 120, 50 / 120]])
  })
  it('reads nothing where there is no table', () => {
    expect(tableLines(table('不是表格'), draw(writing), 100)).toEqual([])
  })
})

describe('measuredLines', () => {
  // A block 100 by 40 pixels in the left top quarter of the page, white with black writing.
  const draw = (marks: Array<[number, number, number, number]>): Uint8ClampedArray => {
    const data = new Uint8ClampedArray(100 * 40 * 4).fill(255)
    for (const [x0, y0, x1, y1] of marks)
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.fill(0, (y * 100 + x) * 4, (y * 100 + x) * 4 + 3)
    return data
  }
  const block = (text: string): LayoutBlock => ({ id: 'b', kind: 'text', box: [0, 0, 0.5, 0.5], lines: [], text, bullet: false })

  it('shares the text out among the lines by how long each is written', () => {
    const lines = measuredLines(block('one two three four five six'), draw([[0, 4, 100, 12], [0, 20, 50, 28]]), 100)
    expect(lines.map((line) => line.text)).toEqual(['one two three four', 'five six'])
    expect(lines[0].box).toEqual([0, 4 / 80, 0.5, 12 / 80])
    expect(lines[1].box).toEqual([0, 20 / 80, 0.25, 28 / 80])
  })
  it('breaks writing without spaces between its signs', () => {
    const lines = measuredLines(block('线性回归模型'), draw([[0, 4, 60, 12], [0, 20, 60, 28]]), 100)
    expect(lines.map((line) => line.text)).toEqual(['线性回', '归模型'])
  })
  it('goes by how wide the words are where that can be measured', () => {
    // Two lines of the same length: by their signs "illicit" and "mammoth" are as long as each other, but
    // written, three narrow words fill a line that one wide word fills.
    const widthOf = (piece: string): number => [...piece].reduce((sum, sign) => sum + ('il'.includes(sign) ? 1 : sign === 'm' ? 6 : 3), 0)
    const lines = measuredLines(block('illi lili illi mmmm'), draw([[0, 4, 80, 12], [0, 20, 80, 28]]), 100, widthOf)
    expect(lines.map((line) => line.text)).toEqual(['illi lili illi', 'mmmm'])
    expect(measuredLines(block('illi lili illi mmmm'), draw([[0, 4, 80, 12], [0, 20, 80, 28]]), 100).map((line) => line.text)).toEqual(['illi lili', 'illi mmmm'])
  })
  it('gives one line the whole text, and bare paper nothing', () => {
    expect(measuredLines(block('one two'), draw([[10, 4, 60, 12]]), 100).map((line) => line.text)).toEqual(['one two'])
    expect(measuredLines(block('one two'), draw([]), 100)).toEqual([])
  })
})
