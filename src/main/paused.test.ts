import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PausedStore } from './paused'

const tmpFile = (): string => join(mkdtempSync(join(tmpdir(), 'tutor-paused-')), 'paused.json')

describe('PausedStore', () => {
  it('remembers paused PDFs across restarts, as soon as they are set', () => {
    const file = tmpFile()
    const store = new PausedStore(file)
    expect(store.has('D:\\课件\\a.pdf')).toBe(false)
    store.set('D:\\课件\\a.pdf', true)
    store.set('D:\\课件\\b.pdf', true)
    // A second store stands for the app started again, without a clean shutdown in between.
    const again = new PausedStore(file)
    expect(again.has('D:\\课件\\a.pdf')).toBe(true)
    again.set('D:\\课件\\a.pdf', false)
    const third = new PausedStore(file)
    expect(third.has('D:\\课件\\a.pdf')).toBe(false)
    expect(third.has('D:\\课件\\b.pdf')).toBe(true)
  })

  it('starts empty when the file is missing or damaged', () => {
    const file = tmpFile()
    writeFileSync(file, '{ not json', 'utf8')
    expect(new PausedStore(file).has('x.pdf')).toBe(false)
  })
})
