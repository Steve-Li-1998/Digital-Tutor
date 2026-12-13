import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PausedStore, opensPaused } from './paused'

const tmpFile = (): string => join(mkdtempSync(join(tmpdir(), 'tutor-paused-')), 'paused.json')

describe('PausedStore', () => {
  it('remembers each choice across restarts, as soon as it is made', () => {
    const file = tmpFile()
    const store = new PausedStore(file)
    expect(store.get('D:\\课件\\a.pdf')).toBeUndefined()
    store.set('D:\\课件\\a.pdf', 'paused')
    store.set('D:\\课件\\b.pdf', 'started')
    // A second store stands for the app started again, without a clean shutdown in between.
    const again = new PausedStore(file)
    expect(again.get('D:\\课件\\a.pdf')).toBe('paused')
    expect(again.get('D:\\课件\\b.pdf')).toBe('started')
    again.set('D:\\课件\\a.pdf', 'started')
    expect(new PausedStore(file).get('D:\\课件\\a.pdf')).toBe('started')
    expect(new PausedStore(file).get('D:\\课件\\c.pdf')).toBeUndefined()
  })

  it('reads the list of paused PDFs written by earlier versions', () => {
    const file = tmpFile()
    writeFileSync(file, JSON.stringify(['x.pdf']), 'utf8')
    const store = new PausedStore(file)
    expect(store.get('x.pdf')).toBe('paused')
    expect(store.get('y.pdf')).toBeUndefined()
  })

  it('starts empty when the file is missing or damaged', () => {
    const file = tmpFile()
    writeFileSync(file, '{ not json', 'utf8')
    expect(new PausedStore(file).get('x.pdf')).toBeUndefined()
  })
})

describe('opensPaused', () => {
  it('follows what the reader chose for this PDF', () => {
    expect(opensPaused('paused', true)).toBe(true)
    expect(opensPaused('started', false)).toBe(false)
  })
  it('follows the setting when nothing was chosen yet', () => {
    expect(opensPaused(undefined, true)).toBe(false)
    expect(opensPaused(undefined, false)).toBe(true)
  })
})
