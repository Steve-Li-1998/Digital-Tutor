import { describe, expect, it } from 'vitest'
import { changeEnd, changed, redone, startHistory, undone } from './notesHistory'

describe('the history of the notes', () => {
  it('takes typing back in steps, not letter by letter', () => {
    let h = startHistory('')
    h = changed(h, 'a', true, 0)
    h = changed(h, 'ab', true, 300)
    h = changed(h, 'ab c', true, 2000)
    expect((h = undone(h)).now).toBe('ab')
    expect((h = undone(h)).now).toBe('')
    expect(undone(h)).toBe(h)
    expect(redone(redone(h)).now).toBe('ab c')
  })
  it('begins a new step now and then when the typing does not pause', () => {
    let h = startHistory('')
    for (let i = 1; i <= 100; i++) h = changed(h, 'x'.repeat(i), true, i * 100)
    expect(h.past.length).toBeGreaterThan(1)
  })
  it('keeps a change of the model a step of its own between the typing around it', () => {
    let h = changed(startHistory('a'), 'ab', true, 0)
    h = changed(h, 'ab!', false, 100)
    h = changed(h, 'ab!c', true, 200)
    expect((h = undone(h)).now).toBe('ab!')
    expect((h = undone(h)).now).toBe('ab')
    expect(undone(h).now).toBe('a')
  })
  it('forgets what was undone once something new is written, and notes nothing when nothing changed', () => {
    const h = undone(changed(startHistory('a'), 'b', false, 0))
    expect(changed(h, 'a', false, 1)).toBe(h)
    expect(changed(h, 'c', true, 1).future).toEqual([])
  })
  it('keeps a limited number of steps', () => {
    let h = startHistory('0')
    for (let i = 1; i <= 300; i++) h = changed(h, String(i), false, i)
    expect(h.past.length).toBe(200)
  })
  it('puts the caret where the change is', () => {
    expect(changeEnd('abXcd', 'abcd')).toBe(2)
    expect(changeEnd('abcd', 'abXYcd')).toBe(4)
    expect(changeEnd('aa', 'aaa')).toBe(2)
  })
})
