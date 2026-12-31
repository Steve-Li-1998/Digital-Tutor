import { describe, expect, it } from 'vitest'
import { MarkReader, SentenceCutter, characterTimes, placeAt, readMark, readMarks, withPoints, writeMark } from './lesson'

describe('marks in what the teacher writes', () => {
  it('are taken out of the text and remember where they stood', () => {
    const { text, marks } = readMarks('看这里，<point page="14" x="0.46" y="0.62"/>右边这一项。<highlight page="14" x="0.06" y="0.53" w="0.58" h="0.2"/>合起来读。')
    expect(text).toBe('看这里，右边这一项。合起来读。')
    expect(marks).toEqual([
      { at: 4, mark: { kind: 'point', page: 14, x: 0.46, y: 0.62 } },
      { at: 10, mark: { kind: 'highlight', page: 14, x: 0.06, y: 0.53, w: 0.58, h: 0.2 } },
    ])
  })

  it('may stand between words', () => {
    const { text, marks } = readMarks('the <point page="2" x="0.5" y="0.5"/>weight matrix')
    expect(text).toBe('the weight matrix')
    expect(marks[0]!.at).toBe(4)
  })

  it('include a passage for the board, which is not spoken', () => {
    const { text, marks } = readMarks('写下来：<board>\n$$a < b$$\n</board>就是这样。')
    expect(text).toBe('写下来：就是这样。')
    expect(marks).toEqual([{ at: 4, mark: { kind: 'board', markdown: '$$a < b$$' } }])
  })

  it('are dropped without a word when written wrongly', () => {
    expect(readMarks('a<point page="1" x="1.4" y="0.5"/>b<point x="0.1" y="0.1"/>c<highlight page="1" x="0.1" y="0.1"/>d')).toEqual({ text: 'abcd', marks: [] })
    expect(readMarks('a<point page="0" x="0.4" y="0.5"/>b').marks).toEqual([])
    // Never closed.
    expect(readMarks('a<point page="1" x="0.4"')).toEqual({ text: 'a', marks: [] })
    expect(readMarks('a<board>half')).toEqual({ text: 'a', marks: [] })
  })

  it('leave alone what only looks like the start of one', () => {
    expect(readMarks('a < b, <pointer> and <b>')).toEqual({ text: 'a < b, <pointer> and <b>', marks: [] })
    expect(readMarks('ends with <')).toEqual({ text: 'ends with <', marks: [] })
  })

  it('drop any other tag that stands alone, which is neither a mark nor something to say', () => {
    expect(readMarks('讲完了。<view_page page="4"/>接着看。')).toEqual({ text: '讲完了。接着看。', marks: [] })
    // As a model typeset it: spaces, and quotes that are not straight.
    expect(readMarks('好。\n<view_page page= “4” />\n<view_page page= “6” />\n下一页。').text).toBe('好。\n\n\n下一页。')
    expect(readMarks('a<br/>b<notes action="read" page=\'3\' />c').text).toBe('abc')
    // What is no tag in full stays: a comparison, a tag that is not closed in itself, one cut off.
    for (const kept of ['x<y 且 y>z', 'if a <b then c', '<figure width=4/>', '<b>bold</b>', 'ends <view_page page="4"']) expect(readMarks(kept).text).toBe(kept)
  })

  it('drop a tool call that a model wrote into its reply as text', () => {
    // As DeepSeek wrote one, down to the quote that does not belong.
    const leaked = '<view_page">\n<parameter name="page">10</｜DSML｜parameter>\n</view_page>'
    expect(readMarks(`这一页讲完了。${leaked}接着看下一页。`).text).toBe('这一页讲完了。接着看下一页。')
    expect(readMarks('好。<｜DSML｜function_calls>\n<｜DSML｜invoke name="view_page">\n<｜DSML｜parameter name="page">3</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜function_calls>再说。').text).toBe('好。再说。')
    expect(readMarks('a<notes>\n<parameter name="action">read</parameter>\n</notes>b').text).toBe('ab')
    // One that never closes is dropped to the end; a mark ahead of it still counts.
    expect(readMarks('看<point page="2" x="0.5" y="0.5"/>这里。<view_page>\n<parameter name="page">4')).toEqual({ text: '看这里。', marks: [{ at: 1, mark: { kind: 'point', page: 2, x: 0.5, y: 0.5 } }] })
    expect(readMarks('a<view_page page=4/>b').text).toBe('ab')
    // A word that only begins like a tool's name is no call.
    expect(readMarks('<notesy> and <b>').text).toBe('<notesy> and <b>')
  })

  it('take the points of a line, each where the drawing has got to in what is said', () => {
    const { text, marks } = readMarks('从这里<point page="3" x="0.2" y="0.31" line="start"/>一直<point page="3" x="0.35" y="0.3" line="to"/>到这里<point page="3" x="0.48" y="0.31" line="end"/>。')
    expect(text).toBe('从这里一直到这里。')
    expect(marks.map((placed) => [placed.at, (placed.mark as { line?: string }).line])).toEqual([[3, 'start'], [5, 'to'], [8, 'end']])
    // Named as something there is not, it is a point by itself.
    expect(readMark('<point page="3" x="0.2" y="0.3" line="curve"/>')).toEqual({ kind: 'point', page: 3, x: 0.2, y: 0.3 })
    expect(writeMark({ kind: 'point', page: 3, x: 0.2, y: 0.3, line: 'to' })).toBe('<point page="3" x="0.2" y="0.3" line="to"/>')
  })

  it('take the mark that takes the highlight away', () => {
    expect(readMarks('看这张图。<clear/>再看右边。')).toEqual({ text: '看这张图。再看右边。', marks: [{ at: 5, mark: { kind: 'clear' } }] })
    expect(readMarks('a<clear />b<clear>c').marks).toHaveLength(2)
    expect(writeMark({ kind: 'clear' })).toBe('<clear/>')
    // A word that only begins like it is left alone.
    expect(readMarks('<clearly>').text).toBe('<clearly>')
  })

  it('take a point at the board: a passage by its number, and the words that tell the part of it', () => {
    expect(readMark('<point board="2"/>')).toEqual({ kind: 'board-point', passage: 2 })
    expect(readMark('<point board="2" text="x_{t+1}"/>')).toEqual({ kind: 'board-point', passage: 2, text: 'x_{t+1}' })
    // Words where the number belongs tell the place by themselves.
    expect(readMark('<point board="the update rule"/>')).toEqual({ kind: 'board-point', passage: 0, text: 'the update rule' })
    expect(readMark('<point board=""/>')).toBeNull()
    // What the reader pointed at is written whole, and comes back as it was whatever it holds.
    const mark = { kind: 'board-point' as const, passage: 3, text: 'if a < b & "c" > d' }
    expect(writeMark(mark)).toBe('<point board="3" text="if a &lt; b &amp; &quot;c&quot; &gt; d"/>')
    expect(readMarks(`这一步${writeMark(mark)}怎么来的`)).toEqual({ text: '这一步怎么来的', marks: [{ at: 3, mark }] })
    expect(withPoints('这一步怎么来的', 1400, null, [{ time: 600, mark }])).toBe(`这一步${writeMark(mark)}怎么来的`)
  })

  it('take a mark written with typeset quotes', () => {
    expect(readMarks('看<point page=“3” x=“0.5” y=“0.5”/>这里').marks).toEqual([{ at: 1, mark: { kind: 'point', page: 3, x: 0.5, y: 0.5 } }])
  })

  it('turn to a page with a mark of its own', () => {
    expect(readMarks('这一页讲完了。<page n="12"/>下一页是损失函数。')).toEqual({ text: '这一页讲完了。下一页是损失函数。', marks: [{ at: 7, mark: { kind: 'page', page: 12 } }] })
    expect(readMarks('a<page page=“3” />b<page number="4">c').marks.map((placed) => placed.mark)).toEqual([{ kind: 'page', page: 3 }, { kind: 'page', page: 4 }])
    expect(writeMark({ kind: 'page', page: 12 })).toBe('<page n="12"/>')
    // Without a page it is nothing, and a tool of a like name is still no mark.
    expect(readMarks('a<page/>b<page n="0"/>c<page_questions page="3"/>d')).toEqual({ text: 'abcd', marks: [] })
    const reader = new MarkReader()
    expect(reader.feed('好。<pa').text).toBe('好。')
    expect(reader.feed('ge n="5"/>看这里').marks).toEqual([{ at: 2, mark: { kind: 'page', page: 5 } }])
  })

  it('read that the teacher waits', () => {
    expect(readMarks('你来说说看？<wait/>')).toEqual({ text: '你来说说看？', marks: [{ at: 6, mark: { kind: 'wait' } }] })
    expect(readMarks('a<wait />b<wait>c').marks).toHaveLength(2)
    expect(writeMark({ kind: 'wait' })).toBe('<wait/>')
    expect(readMarks('<waiting>').text).toBe('<waiting>')
  })

  it('keep a highlight inside the page', () => {
    expect(readMark('<highlight page="3" x="0.8" y="0.9" w="0.5" h="0.5"/>')).toMatchObject({ w: expect.closeTo(0.2), h: expect.closeTo(0.1) })
  })

  it('are found whatever the pieces a text comes in', () => {
    const source = '甲<point page="3" x="0.1" y="0.2"/>乙<board>B</board>丙 < 丁<highlight page="3" x="0" y="0" w="1" h="0.5"/>戊<view_page page= “4” />己 x<y 庚<view_page">\n<parameter name="page">10</｜DSML｜parameter>\n</view_page>辛<｜DSML｜invoke name="notes"></｜DSML｜invoke>壬'
    const whole = readMarks(source)
    for (let size = 1; size <= 7; size++) {
      const reader = new MarkReader()
      let text = ''
      const marks = []
      for (let i = 0; i < source.length; i += size) {
        const got = reader.feed(source.slice(i, i + size))
        text += got.text
        marks.push(...got.marks)
      }
      const rest = reader.end()
      expect({ text: text + rest.text, marks: [...marks, ...rest.marks] }).toEqual(whole)
      expect(reader.length).toBe(whole.text.length)
    }
  })

  it('take a source out of what is spoken', () => {
    const cite = (name: string, url: string) => ({ kind: 'cite', name, url })
    expect(readMarks('双方继续换俘 ([澎湃新闻](https://www.thepaper.cn/expressNews/2026-12-31))；美国方面')).toEqual({
      text: '双方继续换俘 ；美国方面',
      marks: [{ at: 7, mark: cite('澎湃新闻', 'https://www.thepaper.cn/expressNews/2026-12-31') }],
    })
    // Several in one pair of brackets, the brackets of a Chinese text, an address with brackets of its own.
    expect(readMarks('甲（[a](https://a.example/x)、[b](https://b.example/y_(z))）乙')).toEqual({
      text: '甲乙',
      marks: [{ at: 1, mark: cite('a', 'https://a.example/x') }, { at: 1, mark: cite('b', 'https://b.example/y_(z)') }],
    })
    expect(writeMark({ kind: 'cite', name: 'a', url: 'https://a.example/' })).toBe('([a](https://a.example/))')
    // A link that is part of the sentence, and brackets that hold more than links, stay as they are.
    for (const kept of ['f(x) = (a + b)', '([1, 2] 是区间)', '([a](ftp://a.example/))', '区间 [0, 1](闭区间) 上', 'a[i] 和 [x]']) expect(readMarks(kept)).toEqual({ text: kept, marks: [] })
    // What the reader wrote is theirs as it stands.
    expect(readMarks('看 ([a](https://a.example/))', { cites: false }).text).toBe('看 ([a](https://a.example/))')
  })

  it('say a link by its name', () => {
    const link = (name: string, url: string) => ({ kind: 'link', name, url })
    expect(readMarks('可以看 [这篇教程](https://a.example/t_(1)) 了解。')).toEqual({ text: '可以看 这篇教程 了解。', marks: [{ at: 4, mark: link('这篇教程', 'https://a.example/t_(1)') }] })
    // With more than the link in the brackets it is a link, not a source; an address for a name is said as its site.
    expect(readMarks('（见 [a](https://a.example/)）')).toEqual({ text: '（见 a）', marks: [{ at: 3, mark: link('a', 'https://a.example/') }] })
    expect(readMarks('[https://www.bilibili.com/x](https://www.bilibili.com/x)')).toEqual({ text: 'bilibili', marks: [{ at: 0, mark: link('bilibili', 'https://www.bilibili.com/x') }] })
    expect(writeMark({ kind: 'link', name: 'a', url: 'https://a.example/' })).toBe('[a](https://a.example/)')
    expect(readMarks('看 [a](https://a.example/)', { cites: false }).text).toBe('看 [a](https://a.example/)')
    const source = '甲[乙](https://b.example/x)丙 [0, 1] 丁[戊](不是网址)己'
    const whole = readMarks(source)
    expect(whole.text).toBe('甲乙丙 [0, 1] 丁[戊](不是网址)己')
    for (let size = 1; size <= 9; size++) {
      const reader = new MarkReader()
      let text = ''
      const marks = []
      for (let i = 0; i < source.length; i += size) {
        const got = reader.feed(source.slice(i, i + size))
        text += got.text
        marks.push(...got.marks)
      }
      const rest = reader.end()
      expect({ text: text + rest.text, marks: [...marks, ...rest.marks] }).toEqual(whole)
    }
  })

  it('find a source whatever the pieces it comes in, and hold back no more than may be one', () => {
    const source = '甲 (乙) 丙([a](https://a.example/x?y=1), [b](https://b.example/))丁 ([1] 戊)己（[c](https://c.example/)）'
    const whole = readMarks(source)
    expect(whole.text).toBe('甲 (乙) 丙丁 ([1] 戊)己')
    expect(whole.marks).toHaveLength(3)
    for (let size = 1; size <= 9; size++) {
      const reader = new MarkReader()
      let text = ''
      const marks = []
      for (let i = 0; i < source.length; i += size) {
        const got = reader.feed(source.slice(i, i + size))
        text += got.text
        marks.push(...got.marks)
      }
      const rest = reader.end()
      expect({ text: text + rest.text, marks: [...marks, ...rest.marks] }).toEqual(whole)
    }
    const reader = new MarkReader()
    expect(reader.feed('f(').text).toBe('f')
    expect(reader.feed('x) 且 ([a](htt').text).toBe('(x) 且 ')
    // It never closed: it is said as it was written.
    expect(reader.end().text).toBe('([a](htt')
  })

  it('hold nothing back that cannot become a mark', () => {
    const reader = new MarkReader()
    expect(reader.feed('one <').text).toBe('one ')
    // A name alone may still become a tag; what follows it here cannot.
    expect(reader.feed('x').text).toBe('')
    expect(reader.feed(' 且').text).toBe('<x 且')
    expect(reader.feed('two <po').text).toBe('two ')
    expect(reader.feed('int page="1" x="0" y="0"/>').marks).toHaveLength(1)
  })

  it('are written as they are read', () => {
    const mark = { kind: 'point' as const, page: 3, x: 0.4567, y: 0.6 }
    expect(writeMark(mark)).toBe('<point page="3" x="0.457" y="0.6"/>')
    expect(readMark(writeMark(mark))).toEqual({ kind: 'point', page: 3, x: 0.457, y: 0.6 })
  })
})

describe('sentences', () => {
  const cut = (pieces: string[]) => {
    const cutter = new SentenceCutter()
    return [...pieces.flatMap((p) => cutter.feed(p)), ...cutter.end()]
  }

  it('end at their marks, and say where they begin', () => {
    expect(cut(['先看这个。再看那个！最后呢？好'])).toEqual([
      { at: 0, text: '先看这个。' },
      { at: 5, text: '再看那个！' },
      { at: 10, text: '最后呢？' },
      { at: 14, text: '好' },
    ])
  })

  it('are the same whatever the pieces', () => {
    const source = 'It is 3.14, roughly. "Really?" she asked.\nYes……就是这样。'
    const whole = cut([source])
    expect(whole.map((s) => s.text)).toEqual(['It is 3.14, roughly. ', '"Really?" ', 'she asked.\n', 'Yes……', '就是这样。'])
    for (let size = 1; size <= 5; size++) {
      const pieces = []
      for (let i = 0; i < source.length; i += size) pieces.push(source.slice(i, i + size))
      expect(cut(pieces)).toEqual(whole)
    }
  })

  it('wait for the next one to begin before one is given out', () => {
    const cutter = new SentenceCutter()
    expect(cutter.feed('完了。')).toEqual([])
    expect(cutter.feed('下')).toEqual([{ at: 0, text: '完了。' }])
  })

  it('pass over what has nothing to say, and still count it', () => {
    expect(cut(['一。\n\n——\n二。'])).toEqual([{ at: 0, text: '一。\n\n' }, { at: 7, text: '二。' }])
  })
})

describe('when a character is heard', () => {
  it('is shared out evenly without timed words', () => {
    expect(characterTimes('abcd', 400)).toEqual([0, 100, 200, 300, 400])
    expect(characterTimes('', 100)).toEqual([0])
  })

  it('goes by the words a service timed', () => {
    const times = characterTimes('你好，世界', 1000, [
      { text: '你', start: 0, end: 200 },
      { text: '好', start: 200, end: 400 },
      { text: '世', start: 600, end: 800 },
      { text: '界', start: 800, end: 1000 },
    ])
    expect(times).toEqual([0, 200, 400, 600, 800, 1000])
  })

  it('spreads a word of several characters over its time', () => {
    const times = characterTimes('big data', 900, [{ text: 'big', start: 0, end: 300 }, { text: 'data', start: 500, end: 900 }])
    expect(times).toEqual([0, 100, 200, 300, 500, 600, 700, 800, 900])
  })

  it('never runs backwards, and falls back when the words are not those of the text', () => {
    const odd = characterTimes('3 个', 600, [{ text: '三', start: 0, end: 300 }, { text: '个', start: 300, end: 600 }])
    for (let i = 1; i < odd.length; i++) expect(odd[i]!).toBeGreaterThanOrEqual(odd[i - 1]!)
    expect(characterTimes('abc', 300, [{ text: 'x', start: 0, end: 100 }, { text: 'y', start: 100, end: 200 }])).toEqual([0, 100, 200, 300])
  })

  it('tells the place heard at a time', () => {
    const times = [0, 100, 200, 300, 400]
    expect(placeAt(times, 0)).toBe(0)
    expect(placeAt(times, 150)).toBe(2)
    expect(placeAt(times, 9999)).toBe(4)
  })
})

describe('where the reader pointed', () => {
  it('is written in at the word they were saying', () => {
    const said = withPoints('这一项是什么意思', 1600, null, [{ time: 600, mark: { kind: 'point', page: 3, x: 0.4, y: 0.6 } }])
    expect(said).toBe('这一项<point page="3" x="0.4" y="0.6"/>是什么意思')
    expect(readMarks(said)).toEqual({ text: '这一项是什么意思', marks: [{ at: 3, mark: { kind: 'point', page: 3, x: 0.4, y: 0.6 } }] })
  })

  it('does not split a word of letters, and keeps the order of several', () => {
    const said = withPoints('what is this term', 1700, null, [
      { time: 1350, mark: { kind: 'point', page: 1, x: 0.2, y: 0.2 } },
      { time: 100, mark: { kind: 'point', page: 1, x: 0.1, y: 0.1 } },
    ])
    expect(said).toBe('what<point page="1" x="0.1" y="0.1"/> is this term<point page="1" x="0.2" y="0.2"/>')
  })

  it('is written in as a line where they drew one, each of its points at the word of its moment', () => {
    const said = withPoints('从这里一直到这里', 1600, null, [
      { time: 400, mark: { kind: 'point', page: 2, x: 0.1, y: 0.5, line: 'start' } },
      { time: 1000, mark: { kind: 'point', page: 2, x: 0.3, y: 0.5, line: 'to' } },
      { time: 1600, mark: { kind: 'point', page: 2, x: 0.5, y: 0.5, line: 'end' } },
    ])
    expect(said).toBe('从这<point page="2" x="0.1" y="0.5" line="start"/>里一直<point page="2" x="0.3" y="0.5" line="to"/>到这里<point page="2" x="0.5" y="0.5" line="end"/>')
  })

  it('stands after what they wrote when there is no telling at which word it was', () => {
    const typed = withPoints('这里为什么是负号', 0, null, [{ time: 1, mark: { kind: 'point', page: 2, x: 0.1, y: 0.5, line: 'start' } }, { time: 1, mark: { kind: 'point', page: 2, x: 0.3, y: 0.5, line: 'end' } }])
    expect(typed).toBe('这里为什么是负号<point page="2" x="0.1" y="0.5" line="start"/><point page="2" x="0.3" y="0.5" line="end"/>')
  })

  it('leaves what was said alone when nothing was pointed at', () => {
    expect(withPoints('abc', 300, null, [])).toBe('abc')
  })
})
