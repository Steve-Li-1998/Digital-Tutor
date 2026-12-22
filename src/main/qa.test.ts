import { describe, expect, it } from 'vitest'
import type { StoreLine } from '../shared/types'
import { newLine } from './store'
import { DEFAULT_HITS, DEFAULT_READ, MAX_HITS, SIFT_PROMPT, askedPages, byKeywords, entriesOf, find, formatFound, formatRead, limitOf, pageText, readSift, sift, unitText, unitsOf, type Unit } from './qa'

const never = new AbortController().signal
const said = (text: string) => ({ role: 'assistant', content: [{ type: 'text', text }] })
const step = (line: StoreLine): StoreLine => {
  line.meta.step = true
  return line
}

/** The explanation of two pages, with what was asked under them. */
function sample() {
  const sys = newLine(null, 'system', null, { role: 'system', content: 'S' })
  const u1 = newLine(sys.id, 'trunk', 1, { role: 'user', content: 'p1' })
  const a1 = newLine(u1.id, 'trunk', 1, said('e1'))
  const u2 = newLine(a1.id, 'trunk', 2, { role: 'user', content: 'p2' })
  const a2 = newLine(u2.id, 'trunk', 2, said('e2'))
  const q1 = newLine(a1.id, 'branch', 1, { role: 'user', content: '什么是梯度下降？' })
  const r1 = newLine(q1.id, 'branch', 1, said('沿着梯度的反方向走。'))
  const q2 = newLine(r1.id, 'branch', 1, { role: 'user', content: '学习率怎么选？' })
  const r2 = newLine(q2.id, 'branch', 1, said('从 0.01 开始试。'))
  const p2 = newLine(a2.id, 'branch', 2, { role: 'user', content: 'What is momentum?' })
  const p2r = newLine(p2.id, 'branch', 2, said('It keeps part of the last step.'))
  return { a1, q1, r1, q2, r2, p2, p2r, all: [sys, u1, a1, u2, a2, q1, r1, q2, r2, p2, p2r] }
}

describe('the questions and answers of a page', () => {
  it('are its questions and replies in the order they were written', () => {
    const { all, q1, r1, q2, r2 } = sample()
    expect(entriesOf(all, 1).map((e) => [e.id, e.role, e.text])).toEqual([
      [q1.id, 'question', '什么是梯度下降？'],
      [r1.id, 'answer', '沿着梯度的反方向走。'],
      [q2.id, 'question', '学习率怎么选？'],
      [r2.id, 'answer', '从 0.01 开始试。'],
    ])
    expect(askedPages(all)).toEqual([1, 2])
  })

  it('take a reply the model used tools in as one answer, without what the tools did', () => {
    const { all, r2 } = sample()
    const q = newLine(r2.id, 'branch', 1, { role: 'user', content: '再看看第 2 页' })
    const looked = step(newLine(q.id, 'branch', 1, { role: 'assistant', content: [{ type: 'text', text: '我先看一下。' }, { type: 'tool_use', id: 't', name: 'view_page', input: { page: 2 } }] }))
    const handed = step(newLine(looked.id, 'branch', 1, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'x' }] }))
    const end = newLine(handed.id, 'branch', 1, said('第 2 页讲的是动量。'))
    const entries = entriesOf([...all, q, looked, handed, end], 1)
    expect(entries.at(-1)).toEqual({ id: looked.id, role: 'answer', text: '我先看一下。\n\n第 2 页讲的是动量。', asked: [q.id] })
  })

  it('give an answer all the questions it follows when more was asked while it was written', () => {
    const { all, r2 } = sample()
    const first = newLine(r2.id, 'branch', 1, { role: 'user', content: '甲' })
    const second = newLine(first.id, 'branch', 1, { role: 'user', content: '乙' })
    const answer = newLine(second.id, 'branch', 1, said('甲和乙一起答。'))
    const lines = [...all, first, second, answer]
    expect(entriesOf(lines, 1).at(-1)?.asked).toEqual([first.id, second.id])
    const unit = unitsOf('', lines, 1).find((u) => u.id === answer.id)
    expect(unit?.question).toBe('甲\n乙')
    // The place begins with the first of the questions.
    const { text } = pageText(entriesOf(lines, 1))
    expect(text.slice(unit!.offset, unit!.offset + unit!.length)).toBe('【提问】\n甲\n\n【提问】\n乙\n\n【回答】\n甲和乙一起答。')
  })

  it('hold every version of an answer, and say which question a later one answers', () => {
    const { all, q1 } = sample()
    const again = newLine(q1.id, 'branch', 1, said('换一种说法：一步步往低处走。'))
    const { text } = pageText(entriesOf([...all, again], 1))
    expect(text).toContain('【回答】\n沿着梯度的反方向走。')
    expect(text.endsWith('【回答】（回答的是前面的提问：“什么是梯度下降？”）\n换一种说法：一步步往低处走。')).toBe(true)
  })

  it('say so when an answer was broken off, and keep a question nothing was answered to', () => {
    const { all, r2 } = sample()
    const q = newLine(r2.id, 'branch', 1, { role: 'user', content: '还有呢？' })
    const part = step(newLine(q.id, 'branch', 1, said('还有一种')))
    const note = step(newLine(part.id, 'branch', 1, { role: 'user', content: '（读者在这里中断了回答。）' }))
    note.meta.stopped = true
    const alone = newLine(note.id, 'branch', 1, { role: 'user', content: '没有回答的问题' })
    const lines = [...all, q, part, note, alone]
    expect(entriesOf(lines, 1).at(-2)?.text).toBe('还有一种\n\n（这条回答没有写完。）')
    expect(unitsOf('', lines, 1).at(-1)).toMatchObject({ id: alone.id, question: '没有回答的问题', answer: '' })
  })
})

describe('reading a page', () => {
  it('gives the whole text when it is short', () => {
    const { all } = sample()
    expect(formatRead(all, 2)).toBe('第 2 页的问答，全文共 60 个字符：\n\n【提问】\nWhat is momentum?\n\n【回答】\nIt keeps part of the last step.')
  })

  it('gives a stretch of a long text, and says where to go on', () => {
    const { all, a1 } = sample()
    const q = newLine(a1.id, 'branch', 3, { role: 'user', content: 'q' })
    const r = newLine(q.id, 'branch', 3, said('字'.repeat(DEFAULT_READ + 100)))
    const lines = [...all, q, r]
    const total = pageText(entriesOf(lines, 3)).text.length
    const first = formatRead(lines, 3)
    expect(first.startsWith(`第 3 页的问答共 ${total} 个字符，以下是位置 0 到 ${DEFAULT_READ} 的部分：`)).toBe(true)
    expect(first.endsWith(`（后面还有：用 offset=${DEFAULT_READ} 接着读。）`)).toBe(true)
    const rest = formatRead(lines, 3, DEFAULT_READ)
    expect(rest.endsWith('字')).toBe(true)
    expect(formatRead(lines, 3, 20, 5)).toContain(`以下是位置 20 到 25 的部分：\n\n字字字字字\n\n`)
  })

  it('names the pages that have something when the page has nothing', () => {
    const { all } = sample()
    expect(formatRead(all, 7)).toBe('第 7 页下没有问答。有问答的页：1、2。')
  })
})

describe('finding by words', () => {
  it('finds what holds the words, across pages or within one', async () => {
    const { all, r2, p2r } = sample()
    expect((await find(byKeywords, '学习率', unitsOf('', all), never)).map((u) => u.id)).toEqual([r2.id])
    expect((await find(byKeywords, 'MOMENTUM', unitsOf('', all), never)).map((u) => u.id)).toEqual([p2r.id])
    expect(await find(byKeywords, 'momentum', unitsOf('', all, 1), never)).toEqual([])
  })

  it('gives as many places as were asked for, within what is allowed', async () => {
    const { all, a1 } = sample()
    const many = Array.from({ length: 30 }, (_, i) => newLine(a1.id, 'branch', 1, { role: 'user', content: `学习率 ${i}` }))
    const units = unitsOf('', [...all, ...many])
    expect(await find(byKeywords, '学习率', units, never)).toHaveLength(DEFAULT_HITS)
    expect(await find(byKeywords, '学习率', units, never, 2)).toHaveLength(2)
    expect(limitOf()).toBe(DEFAULT_HITS)
    expect(limitOf(2)).toBe(2)
    expect(limitOf(0)).toBe(1)
    expect(limitOf(999)).toBe(MAX_HITS)
    // The reader's limit: the model gets no more than that, also when it does not say how many it wants.
    expect(limitOf(999, 25)).toBe(25)
    expect(limitOf(undefined, 3)).toBe(3)
  })

  it('finds a stretch of Chinese that is worded a little differently, behind what holds it whole', async () => {
    const { all, r1, r2 } = sample()
    const found = await find(byKeywords, '梯度下降的学习率', unitsOf('', all), never)
    expect(found.map((u) => u.id)).toEqual([r1.id, r2.id])
  })

  it('tells the model where each place is, and how to read it', async () => {
    const { all } = sample()
    const units = unitsOf('', all)
    const found = await find(byKeywords, '学习率', units, never)
    const { text } = pageText(entriesOf(all, 1))
    expect(formatFound(found, [1, 2])).toBe(
      `找到 1 处，最相关的在前。这里只有开头，要看全文就用 page、offset 和 length 读取。\n\n1. 第 1 页，位置 ${text.indexOf('【提问】\n学习率')}，长度 ${'【提问】\n学习率怎么选？\n\n【回答】\n从 0.01 开始试。'.length}\n   问：学习率怎么选？\n   答：从 0.01 开始试。`,
    )
    expect(formatFound([], [1, 2])).toBe('没有找到相关的问答。有问答的页：1、2。')
    expect(formatFound([{ ...found[0], source: '第 2 讲' }], [1])).toContain('1. 来源 第 2 讲，第 1 页，')
  })
})

describe('sifting what a search found', () => {
  const unit = (id: string, question: string, answer: string): Unit => ({ source: '', id, page: 1, offset: 0, length: 1, question, answer })
  const found = [unit('a', 'test', 'ok'), unit('b', 'What is redundancy?', 'More joints than needed.'), unit('c', 'long', 'x'.repeat(5000))]

  it('asks a model which places are about the query, with long answers cut short', async () => {
    const asked: string[] = []
    const kept = await sift(async (system, text) => (asked.push(system, text), 'Here: {"relevant": ["2"]}'), 'redundancy', found, never)
    expect(kept.map((u) => u.id)).toEqual(['b'])
    expect(asked[0]).toBe(SIFT_PROMPT)
    const request = JSON.parse(asked[1]) as { query: string; candidates: Array<{ id: string; question: string; answer: string }> }
    expect(request.query).toBe('redundancy')
    expect(request.candidates.map((c) => [c.id, c.question])).toEqual([['1', 'test'], ['2', 'What is redundancy?'], ['3', 'long']])
    expect(request.candidates[2].answer).toHaveLength(1201)
  })

  it('takes the places in the order the model gives them, each once, and none it made up', () => {
    expect(readSift('{"relevant": [3, "1", 3, 9, "x"]}', found)?.map((u) => u.id)).toEqual(['c', 'a'])
    expect(readSift('{"relevant": []}', found)).toEqual([])
  })

  it('fails when the answer cannot be read, and asks nobody about nothing', async () => {
    expect(readSift('none of them', found)).toBeNull()
    expect(readSift('{"relevant": "2"}', found)).toBeNull()
    await expect(sift(async () => 'sorry', 'q', found, never)).rejects.toThrow()
    expect(await sift(async () => Promise.reject(new Error('not asked')), 'q', [], never)).toEqual([])
  })
})

describe('the text a unit is compared by', () => {
  it('keeps the question when the answer is long', () => {
    const text = unitText({ source: '', id: 'x', page: 1, offset: 0, length: 0, question: '问题', answer: '答'.repeat(100) }, 20)
    expect(text).toHaveLength(20)
    expect(text.startsWith('问：问题\n\n答：答')).toBe(true)
  })
})
