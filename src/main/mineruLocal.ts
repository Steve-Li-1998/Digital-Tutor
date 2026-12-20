// A MinerU of the reader's own, on this computer: installing it into a folder, and starting its service
// when a layout is wanted. The two are apart: what was installed by hand can be started from here, and what
// was installed from here can be started by hand.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { LocalMinerUState } from '../shared/types'
import { zipEntries } from './mineru'

/** The folder MinerU keeps itself in when the reader names none: the one MinerU itself would take. */
export const defaultMinerUHome = (): string => join(homedir(), '.mineru')

/** The version this app talks to. */
const PACKAGE = 'mineru>=4.0,<5'
const PYTHON = '3.12'
const TIER = 'standard'

export interface LocalMinerUTexts {
  /** uv is not to be had for this kind of computer: the reader has to install it. */
  needUv: string
  download: (detail: string) => string
  failed: (step: string, detail: string) => string
  cancelled: string
  notInstalled: (folder: string) => string
  notStarted: (detail: string) => string
  /** The address is not one on this computer: nothing to start. */
  notLocal: string
}

/** Where the parts of a MinerU lie in its folder. */
export function minerUPaths(home: string, platform: NodeJS.Platform = process.platform) {
  const windows = platform === 'win32'
  const venv = join(home, 'venv')
  const bin = join(venv, windows ? 'Scripts' : 'bin')
  return {
    home,
    venv,
    python: join(bin, windows ? 'python.exe' : 'python'),
    kit: join(bin, windows ? 'mineru-kit.exe' : 'mineru-kit'),
    /** A uv of the app's own, fetched when the computer has none. */
    uv: join(home, 'tools', windows ? 'uv.exe' : 'uv'),
    /** What the service works in: it keeps the files it is given in the folder it is started from. */
    work: join(home, 'service'),
  }
}

/** The uv to download for this computer; null where the reader has to bring their own. */
export function uvDownload(platform: NodeJS.Platform, arch: string): string | null {
  if (platform !== 'win32') return null
  const cpu = arch === 'x64' ? 'x86_64' : arch === 'arm64' ? 'aarch64' : null
  return cpu ? `https://github.com/astral-sh/uv/releases/latest/download/uv-${cpu}-pc-windows-msvc.zip` : null
}

/** The port and whether the address is this computer's own: only such a service can be started from here. */
export function localAddress(url: string): { port: number } | null {
  try {
    const { hostname, port, protocol } = new URL(url)
    if (protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) return null
    return { port: port ? Number(port) : 80 }
  } catch {
    return null
  }
}

/** The last thing a program said: what is shown while it runs, and what explains its failure. */
export function lastLines(output: string, count = 1): string {
  return output
    // A progress bar rewrites its line: what stands after the last return is what is seen.
    .split(/\r?\n/)
    .map((line) => line.slice(line.lastIndexOf('\r') + 1).replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').trim())
    .filter(Boolean)
    .slice(-count)
    .join('\n')
}

const stopTree = (child: ChildProcess): void => {
  if (child.pid === undefined || child.exitCode !== null) return
  // The service and the installers start programs of their own, which end with them only when told to.
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
  else child.kill('SIGTERM')
}

interface RunArgs {
  command: string
  args: string[]
  env: NodeJS.ProcessEnv
  cwd?: string
  signal: AbortSignal
  onDetail?: (detail: string) => void
}

/** Runs a program to its end. Rejects with what it said last when it fails. */
function run({ command, args, env, cwd, signal, onDetail }: RunArgs): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let said = ''
    const hear = (chunk: Buffer): void => {
      said = (said + chunk.toString('utf8')).slice(-4000)
      const line = lastLines(said)
      if (line) onDetail?.(line)
    }
    child.stdout?.on('data', hear)
    child.stderr?.on('data', hear)
    const abort = (): void => stopTree(child)
    signal.addEventListener('abort', abort, { once: true })
    child.once('error', (error) => {
      signal.removeEventListener('abort', abort)
      reject(error)
    })
    child.once('close', (code) => {
      signal.removeEventListener('abort', abort)
      if (code === 0) resolve()
      else reject(new Error(lastLines(said, 6) || `exit ${code}`))
    })
  })
}

export interface LocalMinerUOptions {
  texts: LocalMinerUTexts
  /** Told whenever what `state` answers has changed. */
  onChange: () => void
  fetch?: typeof fetch
}

export class LocalMinerU {
  private installing: { controller: AbortController; home: string; stage: 'uv' | 'python' | 'package' | 'models'; detail: string } | null = null
  private failure: string | null = null
  private service: { child: ChildProcess; home: string; port: number; said: string } | null = null
  private told = 0

  constructor(private readonly options: LocalMinerUOptions) {}

  private env(home: string): NodeJS.ProcessEnv {
    return { ...process.env, MINERU_HOME: home, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
  }

  /** How things stand with the MinerU in this folder. */
  state(home: string): LocalMinerUState {
    if (this.installing) return { state: 'installing', stage: this.installing.stage, detail: this.installing.detail }
    if (existsSync(minerUPaths(home).kit)) return { state: 'installed' }
    return this.failure ? { state: 'failed', message: this.failure } : { state: 'absent' }
  }

  private progress(stage: 'uv' | 'python' | 'package' | 'models', detail = ''): void {
    if (!this.installing) return
    const moved = this.installing.stage !== stage
    this.installing.stage = stage
    this.installing.detail = detail
    // What an installer says changes many times a second.
    const now = Date.now()
    if (!moved && now - this.told < 200) return
    this.told = now
    this.options.onChange()
  }

  /** Installs MinerU into the folder: a Python of its own, the package, and the models. Answers at once. */
  install(home: string): void {
    if (this.installing) return
    const controller = new AbortController()
    this.installing = { controller, home, stage: 'uv', detail: '' }
    this.failure = null
    this.options.onChange()
    void this.installSteps(home, controller.signal)
      .catch((error: unknown) => {
        this.failure = controller.signal.aborted ? this.options.texts.cancelled : error instanceof Error ? error.message : String(error)
      })
      .finally(() => {
        this.installing = null
        this.options.onChange()
      })
  }

  cancelInstall(): void {
    this.installing?.controller.abort()
  }

  private async installSteps(home: string, signal: AbortSignal): Promise<void> {
    const paths = minerUPaths(home)
    const env = this.env(home)
    const { texts } = this.options
    mkdirSync(home, { recursive: true })
    const step = async (stage: 'python' | 'package' | 'models', name: string, command: string, args: string[]): Promise<void> => {
      this.progress(stage)
      try {
        await run({ command, args, env, signal, onDetail: (detail) => this.progress(stage, detail) })
      } catch (error) {
        if (signal.aborted) throw error
        throw new Error(texts.failed(name, error instanceof Error ? error.message : String(error)))
      }
    }
    const uv = await this.uv(paths.uv, env, signal)
    if (!existsSync(paths.python)) await step('python', 'uv venv', uv, ['venv', paths.venv, '--python', PYTHON])
    await step('package', 'uv pip install', uv, ['pip', 'install', '--python', paths.python, '-U', PACKAGE])
    await step('models', 'mineru-kit models download', paths.kit, ['models', 'download', '--tier', TIER])
  }

  /** The uv to install with: the computer's own, or else one fetched for the app. */
  private async uv(own: string, env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<string> {
    this.progress('uv')
    const there = await run({ command: 'uv', args: ['--version'], env, signal }).then(() => true, () => false)
    if (there) return 'uv'
    if (existsSync(own)) return own
    const { texts } = this.options
    const from = uvDownload(process.platform, process.arch)
    if (!from) throw new Error(texts.needUv)
    try {
      const response = await (this.options.fetch ?? fetch)(from, { signal })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const program = zipEntries(new Uint8Array(await response.arrayBuffer())).find((entry) => /(^|\/)uv\.exe$/i.test(entry.name))
      if (!program) throw new Error('uv.exe')
      mkdirSync(join(own, '..'), { recursive: true })
      writeFileSync(own, program.read())
      return own
    } catch (error) {
      if (signal.aborted) throw error
      throw new Error(texts.download(error instanceof Error ? error.message : String(error)))
    }
  }

  private async answers(url: string, signal?: AbortSignal): Promise<boolean> {
    try {
      const timeout = AbortSignal.timeout(2500)
      const response = await (this.options.fetch ?? fetch)(new URL('/v1/health', url), { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
      return response.ok
    } catch {
      return false
    }
  }

  /**
   * Sees to it that the service at `url` answers: starts the MinerU in `home` when nothing does, and waits
   * until it is ready. `onStarting` is told when it had to be started.
   */
  async ensureService(args: { home: string; url: string; signal: AbortSignal; onStarting: () => void; limit?: number }): Promise<void> {
    const { home, url, signal } = args
    if (await this.answers(url, signal)) return
    const { texts } = this.options
    const address = localAddress(url)
    if (!address) throw new Error(texts.notLocal)
    const paths = minerUPaths(home)
    if (!existsSync(paths.kit)) throw new Error(texts.notInstalled(home))
    args.onStarting()
    if (this.service && (this.service.child.exitCode !== null || this.service.port !== address.port || this.service.home !== home)) this.stopService()
    if (!this.service) {
      mkdirSync(paths.work, { recursive: true })
      // With its models loaded before it answers: loading them at the first task makes it deaf to what asks how that task is getting on.
      const child = spawn(paths.kit, ['api-server', '--host', '127.0.0.1', '--port', String(address.port), '--tier', TIER, '--preload-models'], {
        env: this.env(home), cwd: paths.work, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      })
      const service = { child, home, port: address.port, said: '' }
      const hear = (chunk: Buffer): void => {
        service.said = (service.said + chunk.toString('utf8')).slice(-4000)
      }
      child.stdout?.on('data', hear)
      child.stderr?.on('data', hear)
      child.once('error', (error) => {
        service.said += `\n${error.message}`
      })
      this.service = service
    }
    const service = this.service
    const until = Date.now() + (args.limit ?? 180_000)
    for (;;) {
      if (signal.aborted) throw new Error(texts.cancelled)
      if (await this.answers(url, signal)) return
      if (service.child.exitCode !== null || service.child.pid === undefined || Date.now() > until) {
        const said = lastLines(service.said, 6)
        if (this.service === service) this.stopService()
        throw new Error(texts.notStarted(said))
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }

  /** Stops the service this app started. One the reader started themselves is theirs to stop. */
  stopService(): void {
    if (!this.service) return
    stopTree(this.service.child)
    this.service = null
  }
}
