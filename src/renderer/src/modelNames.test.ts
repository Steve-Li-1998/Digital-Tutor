import { describe, expect, it } from 'vitest'
import { displayName, type NameLists } from './modelNames'

const profiles = [{ id: 'a', name: 'Anthropic' }, { id: 'g', name: 'Gateway' }]
const lists: NameLists = new Map([
  ['a', new Map([['claude-opus-5-5', 'Claude Opus 5.5']])],
  // An API that gives its models no names of their own.
  ['g', new Map([['claude-opus-5-5', 'claude-opus-5-5'], ['qwen-plus', 'qwen-plus']])],
])

describe('displayName', () => {
  it('gives the name the reply’s own profile lists the model under', () => {
    expect(displayName(lists, profiles, 'Anthropic', 'claude-opus-5-5')).toBe('Claude Opus 5.5')
  })

  it('has none for a model that is not listed, or listed by its id alone', () => {
    expect(displayName(lists, profiles, 'Anthropic', 'typed-by-hand')).toBeNull()
    expect(displayName(lists, profiles, 'Gateway', 'qwen-plus')).toBeNull()
    expect(displayName(new Map(), profiles, 'Anthropic', 'claude-opus-5-5')).toBeNull()
  })

  it('does not take the name from another profile when the reply’s own is gone or has none', () => {
    expect(displayName(lists, profiles, 'Deleted', 'claude-opus-5-5')).toBeNull()
    expect(displayName(lists, profiles, undefined, 'claude-opus-5-5')).toBeNull()
    expect(displayName(lists, profiles, 'Gateway', 'claude-opus-5-5')).toBeNull()
  })
})
