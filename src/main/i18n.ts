import { resolveLocale, translate, type Locale } from '../shared/i18n'
import { dictionaries } from '../shared/locales'

// The language of what the main process says to the reader: error messages and the like. What it says to
// the model (prompts, tool descriptions, what a tool returns) is not translated.

let current: Locale = 'zh-Hans'

/** Called when the settings are read or saved. `system`: the computer's language tag. */
export function setLocale(setting: unknown, system: string | undefined): Locale {
  current = resolveLocale(setting, system)
  return current
}

export const locale = (): Locale => current

/** A message for the reader in the current language. `{name}` places are filled from `values`. */
export function t(text: string, values?: Readonly<Record<string, string | number>>): string {
  return translate(dictionaries[current], text, values)
}
