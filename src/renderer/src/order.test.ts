import { describe, expect, it } from 'vitest'
import { moved } from './order'

const list = ['a', 'b', 'c', 'd'].map((id) => ({ id }))
const ids = (items: { id: string }[]): string => items.map((item) => item.id).join('')

describe('moved', () => {
  it('moves an item down and up', () => {
    expect(ids(moved(list, 'a', 2))).toBe('bcad')
    expect(ids(moved(list, 'd', 1))).toBe('adbc')
  })
  it('stops at both ends', () => {
    expect(ids(moved(list, 'b', -1))).toBe('bacd')
    expect(ids(moved(list, 'b', 9))).toBe('acdb')
  })
  it('gives back the same list when nothing moves', () => {
    expect(moved(list, 'b', 1)).toBe(list)
    expect(moved(list, 'a', -1)).toBe(list)
    expect(moved(list, 'x', 1)).toBe(list)
  })
})
