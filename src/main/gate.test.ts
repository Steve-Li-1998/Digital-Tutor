import { describe, expect, it } from 'vitest'
import type { Backend, SendArgs, Turn } from './backend'
import { Gate, gated } from './gate'
import { Stopped } from './replies'

/** Work that ends when it is told to, and says how many of its kind ran at once. */
function workshop(): { work: () => Promise<number>; finish: () => void; open: () => number; most: () => number; begun: () => number } {
  const ends: Array<() => void> = []
  let open = 0
  let most = 0
  let begun = 0
  return {
    work: () => new Promise<number>((resolve) => {
      const mine = ++begun
      most = Math.max(most, ++open)
      ends.push(() => {
        open--
        resolve(mine)
      })
    }),
    finish: () => ends.shift()?.(),
    open: () => open,
    most: () => most,
    begun: () => begun,
  }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('Gate', () => {
  it('runs no more at the same time than it is set to, and the rest in the order they came', async () => {
    const shop = workshop()
    const gate = new Gate(() => 2)
    const all = [1, 2, 3, 4, 5].map(() => gate.run(shop.work))
    await settle()
    expect(shop.open()).toBe(2)
    shop.finish()
    await settle()
    expect([shop.open(), shop.begun()]).toEqual([2, 3])
    for (let i = 0; i < 4; i++) {
      shop.finish()
      await settle()
    }
    expect(await Promise.all(all)).toEqual([1, 2, 3, 4, 5])
    expect(shop.most()).toBe(2)
  })

  it('gives the place of work that failed to the next', async () => {
    const gate = new Gate(() => 1)
    const failed = gate.run(() => Promise.reject(new Error('no')))
    const after = gate.run(() => Promise.resolve('yes'))
    await expect(failed).rejects.toThrow('no')
    expect(await after).toBe('yes')
  })

  it('never runs work given up while it waited, and keeps its place for the others', async () => {
    const shop = workshop()
    const gate = new Gate(() => 1)
    const first = gate.run(shop.work)
    const aborter = new AbortController()
    const second = gate.run(shop.work, aborter.signal, () => new Error('given up'))
    const third = gate.run(shop.work)
    aborter.abort()
    await expect(second).rejects.toThrow('given up')
    shop.finish()
    await settle()
    shop.finish()
    expect([await first, await third]).toEqual([1, 2])
    expect(shop.begun()).toBe(2)
    // One given up before it came does not run either.
    await expect(gate.run(shop.work, aborter.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('goes by the number as it is when a place comes free', async () => {
    const shop = workshop()
    let limit = 1
    const gate = new Gate(() => limit)
    const all = [1, 2, 3, 4].map(() => gate.run(shop.work))
    await settle()
    expect(shop.open()).toBe(1)
    limit = 3
    shop.finish()
    await settle()
    expect(shop.open()).toBe(3)
    for (let i = 0; i < 3; i++) shop.finish()
    await Promise.all(all)
  })
})

describe('gated', () => {
  it('counts requests and embeddings of a backend together, and stops a request that waits like one not yet answered', async () => {
    const shop = workshop()
    const turn: Turn = { raw: {}, calls: [], paused: false, refused: false }
    const inner: Backend = {
      api: 'openai-chat-completions',
      send: () => shop.work().then(() => turn),
      models: async () => [{ id: 'm', name: 'm' }],
      embed: () => shop.work().then(() => [[1]]),
    }
    const backend = gated(inner, new Gate(() => 1))
    const args = (signal: AbortSignal): SendArgs => ({ signal } as SendArgs)
    const sent = backend.send(args(new AbortController().signal))
    const embedded = backend.embed!('e', ['x'], new AbortController().signal)
    const aborter = new AbortController()
    const stopped = backend.send(args(aborter.signal))
    await settle()
    expect(shop.open()).toBe(1)
    // The list of models is not held back.
    expect(await backend.models()).toEqual([{ id: 'm', name: 'm' }])
    aborter.abort()
    const error = await stopped.then(() => null, (e: unknown) => e)
    expect(error).toBeInstanceOf(Stopped)
    expect((error as Stopped).partial).toBeNull()
    shop.finish()
    expect(await sent).toBe(turn)
    await settle()
    expect(shop.open()).toBe(1)
    shop.finish()
    expect(await embedded).toEqual([[1]])
    expect(shop.most()).toBe(1)
  })
})
