import { LANGUAGE_NAMES, resolveLocale, translate, type Locale } from '../../shared/i18n'
import { dictionaries } from '../../shared/locales'

// The interface's language. It is set once before anything is drawn and again whenever the setting
// changes; the app then draws itself anew (see `App`), so every text is looked up again.

// Chinese until `setLocale` is called: that is what the texts are written in, and what tests read.
let current: Locale = 'zh-Hans'

export function setLocale(setting: unknown): Locale {
  current = resolveLocale(setting, navigator.language)
  document.documentElement.lang = current
  return current
}

export const locale = (): Locale => current

/** A text of the interface in the current language. `{name}` places are filled from `values`. */
export function t(text: string, values?: Readonly<Record<string, string | number>>): string {
  return translate(dictionaries[current], text, values)
}

export { LANGUAGE_NAMES }
