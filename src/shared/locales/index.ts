import type { Dictionary, Locale } from '../i18n'
import * as app from './app'
import * as common from './common'
import * as lesson from './lesson'
import * as main from './main'
import * as panel from './panel'
import * as settings from './settings'

// One file per part of the app, each with the same texts in every language. A new language is one more
// export in each of them and one more line here.
const parts = [common, app, panel, settings, main, lesson]

const merge = (pick: (part: { en: Dictionary; de: Dictionary }) => Dictionary): Dictionary => Object.assign({}, ...parts.map(pick))

/** The dictionary of each language. Chinese has none: it is what the source is written in. */
export const dictionaries: Record<Locale, Dictionary | null> = {
  'zh-Hans': null,
  en: merge((part) => part.en),
  de: merge((part) => part.de),
}
