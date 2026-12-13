import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { applyChoice, choiceOf, pdfArgument, pdfKey } from './windows'

describe('a window\'s choice', () => {
  const saved = { id: 'a', name: 'A', model: 'saved-model', effort: 'medium' as const, effortEnabled: true }
  it('puts the window\'s model and effort in place of the saved ones, for its own profile only', () => {
    const choice = { ...choiceOf(saved), model: 'picked-here', effort: 'high' as const }
    expect(applyChoice(saved, choice)).toEqual({ ...saved, model: 'picked-here', effort: 'high' })
    const other = { ...saved, id: 'b' }
    expect(applyChoice(other, choice)).toBe(other)
  })
  it('starts as what the profile has saved', () => {
    expect(applyChoice(saved, choiceOf(saved))).toEqual(saved)
  })
})

describe('pdfKey', () => {
  it('is the same for two spellings of one file where case does not matter', () => {
    expect(pdfKey('C:/Docs/Lecture.pdf', 'win32')).toBe(pdfKey('c:/docs/../docs/LECTURE.PDF', 'win32'))
    expect(pdfKey('/docs/Lecture.pdf', 'linux')).not.toBe(pdfKey('/docs/lecture.pdf', 'linux'))
  })
})

describe('pdfArgument', () => {
  it('finds the PDF among the arguments, relative to where the command was run', () => {
    const exists = (path: string): boolean => path.endsWith('a.pdf')
    expect(pdfArgument(['app.exe', '--flag', 'a.pdf'], exists, '/work')).toBe(resolve('/work', 'a.pdf'))
    expect(pdfArgument(['app.exe', 'missing.pdf'], exists, '/work')).toBeNull()
    expect(pdfArgument(['a.pdf'], exists)).toBeNull()
  })
})
