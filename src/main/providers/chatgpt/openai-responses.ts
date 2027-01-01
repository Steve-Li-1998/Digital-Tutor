import type OpenAI from 'openai'
import type { Provider } from '../openai-responses'

// A ChatGPT plan, reached with the token of a sign-in. Its address is OpenAI's own, so it is told by how its
// client was made (see `makeChatGpt`).

const clients = new WeakSet<OpenAI>()

/** Marks a client as one whose requests are counted against a ChatGPT plan. */
export function onPlan(client: OpenAI): OpenAI {
  clients.add(client)
  return client
}

export const chatgpt: Provider = {
  is: (client) => clients.has(client),
  // There are models that never read `instructions` from the cache, and with every page sent again that is
  // most of what a request costs.
  systemAsMessage: true,
  // Its cache has no choices, and the settings for one are refused.
  noCacheOptions: true,
  // It keeps its cache by the session a request names, and finds nothing for one that names none.
  headers: (session) => (session ? { 'session-id': session } : undefined),
}
