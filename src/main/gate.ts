import type { Backend, CountArgs } from './backend'
import { Stopped } from './replies'

/**
 * Lets no more than a number of pieces of work run at the same time. The others wait their turn, in the order
 * they came. The number is asked for anew whenever a place may be free, so a change of it holds from then on.
 */
export class Gate {
  private running = 0
  private readonly waiting: Array<() => void> = []

  constructor(private readonly limit: () => number) {}

  /**
   * Runs `work` once there is a place for it. Given up while it still waits, it never runs, and the promise
   * is rejected with what `givenUp` makes.
   */
  async run<T>(work: () => Promise<T>, signal?: AbortSignal, givenUp: () => unknown = () => new DOMException('aborted', 'AbortError')): Promise<T> {
    if (signal?.aborted) throw givenUp()
    if (this.running >= this.most() || this.waiting.length) {
      await new Promise<void>((resolve, reject) => {
        const enter = (): void => {
          signal?.removeEventListener('abort', leave)
          resolve()
        }
        const leave = (): void => {
          const at = this.waiting.indexOf(enter)
          if (at >= 0) this.waiting.splice(at, 1)
          reject(givenUp())
        }
        this.waiting.push(enter)
        signal?.addEventListener('abort', leave, { once: true })
      })
    } else this.running++
    try {
      return await work()
    } finally {
      this.running--
      this.admit()
    }
  }

  private most(): number {
    return Math.max(1, Math.floor(this.limit()) || 1)
  }

  /** Lets in as many of those waiting as there are places. A place is counted as taken before its work begins. */
  private admit(): void {
    while (this.waiting.length && this.running < this.most()) {
      this.running++
      this.waiting.shift()!()
    }
  }
}

/**
 * A backend whose requests all go through `gate`: those that write (an explanation, an answer, a summary, a
 * translation), those that turn text into vectors and those that ask how many tokens a request holds. Listing
 * the models is not held back, since nothing waits on it but the settings.
 */
export function gated(backend: Backend, gate: Gate): Backend {
  const embed = backend.embed?.bind(backend)
  const count = backend.count?.bind(backend)
  return {
    api: backend.api,
    // A request stopped before it was sent has brought nothing, as one stopped before the API answered.
    send: (args) => gate.run(() => backend.send(args), args.signal, () => new Stopped(null)),
    models: (kind) => backend.models(kind),
    ...(embed ? { embed: (model: string, texts: string[], signal: AbortSignal) => gate.run(() => embed(model, texts, signal), signal) } : {}),
    // One given up while it waits has no number to give, like any that came to nothing.
    ...(count ? { count: (args: CountArgs) => gate.run(() => count(args), args.signal).catch(() => null) } : {}),
  }
}
