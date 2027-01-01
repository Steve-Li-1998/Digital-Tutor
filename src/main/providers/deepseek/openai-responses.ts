import type OpenAI from 'openai'
import { other, type Provider } from '../openai-responses'

// DeepSeek (api.deepseek.com). It has two searches, and a model takes one of them: the one of its own,
// `deepseek_web_search`, or the one OpenAI has, `web_search`. A model offered the wrong one either refuses
// the request (400) or does not search at all.

/** The models that take `web_search`. Every other takes DeepSeek's own. */
const WITH_OPENAI_SEARCH = new Set(['deepseek-v4-pro'])

export const deepseek: Provider = {
  ...other,
  is(client: OpenAI): boolean {
    try {
      return /(^|\.)deepseek\.com$/.test(new URL(client.baseURL).hostname)
    } catch {
      return false
    }
  },
  // Its own search says with the answer where each part of it comes from.
  search: (model) => (WITH_OPENAI_SEARCH.has(model) ? undefined : { type: 'deepseek_web_search', marks: true }),
  // Its guide asks for every earlier reply back unchanged, with what `kind` a step is and its `signature`:
  // by that it restores a page that was opened. What a search found is not read again (tried 2027-01: a
  // request holds as many tokens with the pages found as without), and goes back all the same.
  ownSearchSteps: true,
}
