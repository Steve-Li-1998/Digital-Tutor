import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LocalMinerU, lastLines, localAddress, minerUPaths, uvDownload, type LocalMinerUTexts } from './mineruLocal'

const texts: LocalMinerUTexts = {
  needUv: 'need uv',
  download: (detail) => `download: ${detail}`,
  failed: (step, detail) => `${step}: ${detail}`,
  cancelled: 'cancelled',
  notInstalled: (folder) => `nothing in ${folder}`,
  notStarted: (detail) => `not started: ${detail}`,
  notLocal: 'not local',
}

describe('minerUPaths', () => {
  it('keeps everything of a MinerU in its folder, laid out as the platform has it', () => {
    const windows = minerUPaths(join('C:', 'm'), 'win32')
    expect(windows.kit).toBe(join('C:', 'm', 'venv', 'Scripts', 'mineru-kit.exe'))
    expect(windows.python).toBe(join('C:', 'm', 'venv', 'Scripts', 'python.exe'))
    expect(windows.work).toBe(join('C:', 'm', 'service'))
    expect(minerUPaths('/m', 'linux').kit).toBe(join('/m', 'venv', 'bin', 'mineru-kit'))
  })
})

describe('uvDownload', () => {
  it('names the uv for a Windows computer, and none where the reader brings their own', () => {
    expect(uvDownload('win32', 'x64')).toBe('https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip')
    expect(uvDownload('win32', 'arm64')).toContain('uv-aarch64-pc-windows-msvc.zip')
    expect(uvDownload('win32', 'ia32')).toBeNull()
    expect(uvDownload('darwin', 'arm64')).toBeNull()
  })
})

describe('localAddress', () => {
  it('takes only an address on this computer for one to start a service at', () => {
    expect(localAddress('http://127.0.0.1:8000')).toEqual({ port: 8000 })
    expect(localAddress('http://localhost:8123/')).toEqual({ port: 8123 })
    expect(localAddress('http://192.168.1.5:8000')).toBeNull()
    expect(localAddress('https://127.0.0.1:8000')).toBeNull()
    expect(localAddress('nonsense')).toBeNull()
  })
})

describe('lastLines', () => {
  it('gives what a program said last, as a progress bar left it', () => {
    expect(lastLines('one\ntwo\n\n')).toBe('two')
    expect(lastLines('Fetching 10%\rFetching 50%\rFetching 90%')).toBe('Fetching 90%')
    expect(lastLines('a\nb\nc\nd', 2)).toBe('c\nd')
    expect(lastLines('\u001b[32mgreen\u001b[0m')).toBe('green')
    expect(lastLines('')).toBe('')
  })
})

describe('LocalMinerU', () => {
  const local = (fetched: typeof fetch = () => Promise.reject(new Error('refused'))): LocalMinerU => new LocalMinerU({ texts, onChange: () => {}, fetch: fetched })

  it('knows a MinerU by its program in the folder', () => {
    const home = mkdtempSync(join(tmpdir(), 'mineru-'))
    expect(local().state(home)).toEqual({ state: 'absent' })
    const { kit } = minerUPaths(home)
    mkdirSync(join(kit, '..'), { recursive: true })
    writeFileSync(kit, '')
    expect(local().state(home)).toEqual({ state: 'installed' })
  })

  it('starts nothing where a service answers already', async () => {
    let started = false
    await local(() => Promise.resolve(new Response('{}'))).ensureService({
      home: mkdtempSync(join(tmpdir(), 'mineru-')), url: 'http://127.0.0.1:8000', signal: new AbortController().signal, onStarting: () => (started = true),
    })
    expect(started).toBe(false)
  })

  it('says so where there is nothing to start, or the address is another computer’s', async () => {
    const home = mkdtempSync(join(tmpdir(), 'mineru-'))
    const signal = new AbortController().signal
    await expect(local().ensureService({ home, url: 'http://127.0.0.1:8000', signal, onStarting: () => {} })).rejects.toThrow(`nothing in ${home}`)
    await expect(local().ensureService({ home, url: 'http://192.168.1.5:8000', signal, onStarting: () => {} })).rejects.toThrow('not local')
  })
})
