// The interface is written in Chinese in the source. Another language is a dictionary from each Chinese
// text to its translation: a text without an entry is shown as it is, so nothing is ever blank, and adding
// a language is adding a dictionary.

/** The languages the interface comes in. */
export type Locale = 'zh' | 'en' | 'de'
export const LOCALES: readonly Locale[] = ['zh', 'en', 'de']

/** What the reader chose: one of the languages, or whatever the computer is set to. */
export type LocaleSetting = 'system' | Locale

/** Each language's own name. This is also what `{language}` in the prompts becomes. */
export const LANGUAGE_NAMES: Record<Locale, string> = { zh: '中文', en: 'English', de: 'Deutsch' }

/** Chinese text to its translation. */
export type Dictionary = Readonly<Record<string, string>>

/** The language to show for a setting, given the computer's language tag (e.g. `de-DE`). */
export function resolveLocale(setting: unknown, system: string | undefined): Locale {
  if (LOCALES.includes(setting as Locale)) return setting as Locale
  const tag = (system ?? '').toLowerCase()
  if (tag.startsWith('de')) return 'de'
  if (tag.startsWith('zh')) return 'zh'
  // Anything else gets the language most readers of it will manage.
  return tag ? 'en' : 'zh'
}

/**
 * A text in the language of `dictionary` (null: Chinese, as written), with `{name}` places filled from
 * `values`. A place without a value is left as it is.
 */
export function translate(dictionary: Dictionary | null, text: string, values?: Readonly<Record<string, string | number>>): string {
  const found = dictionary?.[text] ?? text
  return values ? found.replace(/\{(\w+)\}/g, (place, name: string) => (name in values ? String(values[name]) : place)) : found
}
