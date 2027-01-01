import type OpenAI from 'openai'

// Where a provider that speaks OpenAI's Responses API differs from OpenAI's own. The app speaks the API as
// OpenAI has it (see `../openai`), and that code names no provider: whatever one of them needs done
// otherwise stands in the folder of that provider here, in the file named for this API, and is asked for
// through `providerOf` (see `./index`).
//
// This is for what is told by who the requests go to. A reply that merely comes in another shape (reasoning
// under another name, say) is read by its shape wherever replies are read, whoever sent it.

export type InputItem = OpenAI.Responses.ResponseInputItem

/** What one provider needs done otherwise. Whatever is left out is as with OpenAI. */
export interface Provider {
  /** Whether the requests of this client go to the provider. Told by the address or the sign-in, not by the name of a model. */
  is(client: OpenAI): boolean
  /** The items of a request as the provider takes them. */
  input?(items: InputItem[]): InputItem[]
  /** Its own search does not mark what it found: the model is told how to. */
  toldToCite?: boolean
  /**
   * The search of its own that a model is offered in place of OpenAI's `web_search`; nothing for a model that
   * takes that one. `marks`: it says with the answer where each part comes from, as OpenAI's does, so the
   * model is not told how to.
   */
  search?(model: string): { type: string; marks?: boolean } | undefined
  /**
   * It takes back the steps of a search of its own making as they came. Such a step says what `kind` it is,
   * which the API as OpenAI has it does not know: nobody else is sent one.
   */
  ownSearchSteps?: boolean
  /** The system prompt leads the conversation as a message, in place of `instructions`. */
  systemAsMessage?: boolean
  /** It takes no settings for its cache. */
  noCacheOptions?: boolean
  /** Headers a request carries. `session`: what the requests of one conversation have in common. */
  headers?(session: string | undefined): Record<string, string> | undefined
}

/** Whether requests go to OpenAI itself. */
function isOpenAi(client: OpenAI): boolean {
  try {
    return /(^|\.)openai\.com$/.test(new URL(client.baseURL).hostname)
  } catch {
    return false
  }
}

/**
 * Whoever speaks the API and is not OpenAI: what holds for all of them, and what a provider with a file of
 * its own begins from.
 */
export const other: Provider = {
  is: (client) => !isOpenAi(client),
  // OpenAI marks what its search found by itself. Others that offer the same search may not (Kimi).
  toldToCite: true,
}
