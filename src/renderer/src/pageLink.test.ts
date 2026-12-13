import { describe, expect, it } from 'vitest'
import { insertLink, pageLink, pageOfLink } from './pageLink'

describe('page links', () => {
  it('reads the page out of a link address', () => {
    expect(pageOfLink('#page=12')).toBe(12)
    expect(pageOfLink('https://example.com/a.pdf#page=3')).toBeNull()
    expect(pageOfLink('#section')).toBeNull()
    expect(pageOfLink(undefined)).toBeNull()
  })
  it('writes a link that reads back', () => {
    expect(pageLink(7)).toBe('[第 7 页](#page=7)')
  })
})

describe('insertLink', () => {
  it('puts a page link at the caret, after any selection', () => {
    expect(insertLink('见这里。', 1, 1, { page: 3 })).toEqual({ text: '见[第 3 页](#page=3)这里。', select: [17, 17] })
    expect(insertLink('abc', 0, 3, { page: 2 }).text).toBe('abc[第 2 页](#page=2)')
  })
  it('wraps the selection in a web link and selects the address', () => {
    const made = insertLink('看论文原文', 1, 3, 'web')
    expect(made.text).toBe('看[论文](https://)原文')
    expect(made.text.slice(...made.select)).toBe('https://')
  })
  it('uses a placeholder when nothing is selected', () => {
    const made = insertLink('', 0, 0, 'web')
    expect(made.text).toBe('[链接文字](https://)')
    expect(made.text.slice(...made.select)).toBe('https://')
  })
})
