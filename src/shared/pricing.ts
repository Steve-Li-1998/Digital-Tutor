import type { ReplyUsage } from './types'

// What a reply cost, worked out from its token counts and Anthropic's list
// prices. An estimate: a gateway may charge differently, and prices change.

/** US dollars per million tokens. */
interface Price {
  input: number
  output: number
  /** Reading from the prompt cache. */
  cacheRead: number
}

// List prices as of November 2026. A cache read costs a tenth of the input price unless listed otherwise.
const tenth = (input: number, output: number): Price => ({ input, output, cacheRead: input / 10 })
const PRICES: Array<[prefix: string, price: Price]> = [
  ['claude-fable-5-2', { input: 8, output: 40, cacheRead: 0.2 }],
  ['claude-mythos-5-2', { input: 8, output: 40, cacheRead: 0.2 }],
  ['claude-fable-5-1', tenth(10, 50)],
  ['claude-mythos-5-1', tenth(10, 50)],
  ['claude-fable-5', tenth(10, 50)],
  ['claude-opus-5-5', { input: 4, output: 20, cacheRead: 0.2 }],
  ['claude-opus-5', tenth(5, 25)],
  ['claude-opus-4-8', tenth(5, 25)],
  ['claude-opus-4-7', tenth(5, 25)],
  ['claude-opus-4-6', tenth(5, 25)],
  ['claude-sonnet-5-5', { input: 2, output: 10, cacheRead: 0.1 }],
  ['claude-sonnet-5', tenth(2, 10)],
  ['claude-sonnet-4-6', tenth(3, 15)],
  ['claude-haiku-5-5', tenth(0.1, 0.5)],
  ['claude-haiku-4-5', tenth(1, 5)],
]

/** Writing to the cache costs more than plain input: 1.25 times for five minutes, twice for an hour. */
const WRITE_5M = 1.25
const WRITE_1H = 2

/** The list price of a model, or null for one this table does not know (another provider, a gateway's own name). */
function priceOf(model: string): Price | null {
  const name = model.toLowerCase()
  // Longest prefix first, so claude-opus-5-5 is not taken for claude-opus-5.
  const match = PRICES.filter(([prefix]) => name === prefix || name.startsWith(`${prefix}-`)).sort((a, b) => b[0].length - a[0].length)[0]
  return match ? match[1] : null
}

/** What a reply cost in US dollars at list price, or null when the model's price is not known. */
export function costOf(model: string | undefined, usage: ReplyUsage): number | null {
  const price = model ? priceOf(model) : null
  if (!price) return null
  const tokens =
    usage.input * price.input +
    usage.cacheRead * price.cacheRead +
    usage.cacheWrite5m * price.input * WRITE_5M +
    usage.cacheWrite1h * price.input * WRITE_1H +
    usage.output * price.output
  return tokens / 1_000_000
}

/** A dollar amount with enough digits to tell small costs apart. */
export function formatCost(dollars: number): string {
  if (dollars === 0) return '$0'
  if (dollars < 0.01) return `$${dollars.toFixed(4)}`
  return `$${dollars.toFixed(dollars < 1 ? 3 : 2)}`
}
