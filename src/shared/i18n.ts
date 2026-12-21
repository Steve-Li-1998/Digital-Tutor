// The interface is written in Chinese in the source. Another language is a dictionary from each Chinese
// text to its translation: a text without an entry is shown as it is, so nothing is ever blank, and adding
// a language is adding a dictionary.

/** The languages the interface comes in. */
export type Locale = 'zh-Hans' | 'en' | 'de'
export const LOCALES: readonly Locale[] = ['zh-Hans', 'en', 'de']

/** What a language was called before: read as the language, and written under its name of today. */
export const FORMER_LOCALES: Readonly<Record<string, Locale>> = { zh: 'zh-Hans' }

/** The language a saved value names; null when it names none. */
export function knownLocale(value: unknown): Locale | null {
  if (LOCALES.includes(value as Locale)) return value as Locale
  return typeof value === 'string' && Object.hasOwn(FORMER_LOCALES, value) ? FORMER_LOCALES[value] : null
}

/** What the reader chose: one of the languages, or whatever the computer is set to. */
export type LocaleSetting = 'system' | Locale

/** Each language's own name. This is also what `{language}` in the prompts becomes. */
export const LANGUAGE_NAMES: Record<Locale, string> = { 'zh-Hans': '简体中文', en: 'English', de: 'Deutsch' }

/**
 * The languages offered for the explanations, each under its own name: those of the interface, and ones
 * the interface does not come in yet. Any other is written by hand.
 */
export const EXPLAIN_LANGUAGES: readonly string[] = [LANGUAGE_NAMES['zh-Hans'], '繁體中文', LANGUAGE_NAMES.en, LANGUAGE_NAMES.de]

/** The codes of the languages offered that the interface does not come in. */
const OTHER_CODES: Readonly<Record<string, string>> = { 繁體中文: 'zh-Hant' }

/**
 * What the translations into a language are kept under, given the language's name: its code where it has
 * one, and else the name itself, made fit for the name of a file.
 */
export function languageKey(name: string): string {
  const code = LOCALES.find((locale) => LANGUAGE_NAMES[locale] === name) ?? (Object.hasOwn(OTHER_CODES, name) ? OTHER_CODES[name] : null)
  if (code) return code
  // Not what a file may be called, nor what would end the name early or lead out of the folder.
  return name.replace(/[\\/:*?"<>|.\s\u0000-\u001f]+/g, '_').replace(/^_+|_+$/g, '') || 'other'
}

/** Chinese text to its translation. */
export type Dictionary = Readonly<Record<string, string>>

/** The language to show for a setting, given the computer's language tag (e.g. `de-DE`). */
export function resolveLocale(setting: unknown, system: string | undefined): Locale {
  const chosen = knownLocale(setting)
  if (chosen) return chosen
  const tag = (system ?? '').toLowerCase()
  if (tag.startsWith('de')) return 'de'
  if (tag.startsWith('zh')) return 'zh-Hans'
  // Anything else gets the language most readers of it will manage.
  return tag ? 'en' : 'zh-Hans'
}

/**
 * A text in the language of `dictionary` (null: Chinese, as written), with `{name}` places filled from
 * `values`. A place without a value is left as it is.
 */
export function translate(dictionary: Dictionary | null, text: string, values?: Readonly<Record<string, string | number>>): string {
  const found = dictionary?.[text] ?? text
  return values ? found.replace(/\{(\w+)\}/g, (place, name: string) => (name in values ? String(values[name]) : place)) : found
}
