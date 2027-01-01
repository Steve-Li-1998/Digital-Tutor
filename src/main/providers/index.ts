import type OpenAI from 'openai'
import { chatgpt } from './chatgpt/openai-responses'
import { deepseek } from './deepseek/openai-responses'
import { kimi } from './kimi/openai-responses'
import { other, type Provider } from './openai-responses'

/** The providers with a file of their own, then whoever else is not OpenAI. */
const PROVIDERS: Provider[] = [chatgpt, kimi, deepseek, other]

/** OpenAI itself: nothing is done otherwise. */
const OPENAI: Provider = { is: () => true }

/** What the provider a client's requests go to needs done otherwise with the Responses API. */
export function providerOf(client: OpenAI): Provider {
  return PROVIDERS.find((provider) => provider.is(client)) ?? OPENAI
}
