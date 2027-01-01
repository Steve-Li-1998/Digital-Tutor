import type OpenAI from 'openai'
import { other, type InputItem, type Provider } from '../openai-responses'

// Kimi: Moonshot's API, in China (moonshot.cn) or abroad (moonshot.ai).

/**
 * A message that was broken off, as Kimi takes it back: as one that is complete. A reply that was broken off
 * is kept as it came, its message still being written (or left unfinished, where it ran into the limit on its
 * length), and Kimi refuses a request with such a message in it, which OpenAI takes. The file keeps what it was.
 */
function unfinished(item: InputItem): InputItem {
  const message = item as { type?: string; status?: string }
  return message.type === 'message' && (message.status === 'in_progress' || message.status === 'incomplete') ? ({ ...item, status: 'completed' } as InputItem) : item
}

export const kimi: Provider = {
  ...other,
  is(client: OpenAI): boolean {
    try {
      return /(^|\.)moonshot\.(cn|ai)$/.test(new URL(client.baseURL).hostname)
    } catch {
      return false
    }
  },
  input: (items) => items.map(unfinished),
}
