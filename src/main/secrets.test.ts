import { describe, expect, it } from 'vitest'
import { slotted, type Slot } from './secrets'

/** The places of a credential store, in memory. */
function places(): { kept: Map<string, string>; slot: (name: string) => Slot } {
  const kept = new Map<string, string>()
  return {
    kept,
    slot: (name) => ({ get: () => kept.get(name) ?? null, set: (value) => void kept.set(name, value), delete: () => void kept.delete(name) }),
  }
}

describe('a secret store over places of limited size', () => {
  it('keeps a secret that fits one place there as it is', () => {
    const { kept, slot } = places()
    const store = slotted(slot, 10)
    store.set('a', 'sk-short')
    expect([...kept]).toEqual([['a', 'sk-short']])
    expect(store.get('a')).toBe('sk-short')
    store.delete('a')
    expect(kept.size).toBe(0)
    expect(store.get('a')).toBeNull()
  })

  it('cuts a longer one into pieces at places of their own, and puts it together again', () => {
    const { kept, slot } = places()
    const store = slotted(slot, 10)
    const long = 'x'.repeat(10) + 'y'.repeat(10) + 'zzz'
    store.set('a', long)
    expect(kept.get('a:0')).toBe('x'.repeat(10))
    expect(kept.get('a:2')).toBe('zzz')
    expect([...kept.values()].every((value) => value.length <= 10)).toBe(true)
    expect(store.get('a')).toBe(long)
    // Another secret beside it is not touched.
    store.set('b', 'key')
    store.delete('a')
    expect([...kept]).toEqual([['b', 'key']])
  })

  it('leaves no piece behind when a secret gets shorter', () => {
    const { kept, slot } = places()
    const store = slotted(slot, 10)
    store.set('a', 'p'.repeat(35))
    store.set('a', 'q'.repeat(15))
    expect([...kept.keys()].sort()).toEqual(['a', 'a:0', 'a:1'])
    expect(store.get('a')).toBe('q'.repeat(15))
    store.set('a', 'short')
    expect([...kept]).toEqual([['a', 'short']])
  })

  it('has no secret where a piece of it is gone', () => {
    const { kept, slot } = places()
    const store = slotted(slot, 10)
    store.set('a', 'p'.repeat(25))
    kept.delete('a:1')
    expect(store.get('a')).toBeNull()
  })
})
