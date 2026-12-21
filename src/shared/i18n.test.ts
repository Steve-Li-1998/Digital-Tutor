import { describe, expect, it } from 'vitest'
import { languageKey, resolveLocale, translate } from './i18n'
import { dictionaries } from './locales'

describe('resolveLocale', () => {
  it('takes the language that was chosen, and otherwise follows the computer', () => {
    expect(resolveLocale('de', 'zh-CN')).toBe('de')
    expect(resolveLocale('system', 'de-AT')).toBe('de')
    expect(resolveLocale('system', 'zh-TW')).toBe('zh-Hans')
    // What Chinese was called before is still read.
    expect(resolveLocale('zh', 'en-US')).toBe('zh-Hans')
    expect(resolveLocale('zh-Hans', 'en-US')).toBe('zh-Hans')
    expect(resolveLocale('system', 'fr-FR')).toBe('en')
    expect(resolveLocale(undefined, undefined)).toBe('zh-Hans')
    expect(resolveLocale('xx', 'en-US')).toBe('en')
  })
})

describe('languageKey', () => {
  it('is the code of a language that has one, and else its name as a file may be called', () => {
    expect(languageKey('简体中文')).toBe('zh-Hans')
    expect(languageKey('繁體中文')).toBe('zh-Hant')
    expect(languageKey('Deutsch')).toBe('de')
    expect(languageKey('日本語')).toBe('日本語')
    expect(languageKey('Português (Brasil)')).toBe('Português_(Brasil)')
    expect(languageKey('../a:b')).toBe('a_b')
    expect(languageKey('...')).toBe('other')
  })
})

describe('translate', () => {
  const de = { 暂停: 'Pause', '第 {page} 页': 'Seite {page}' }
  it('looks a text up, fills its places, and falls back to the text itself', () => {
    expect(translate(de, '暂停')).toBe('Pause')
    expect(translate(de, '第 {page} 页', { page: 3 })).toBe('Seite 3')
    expect(translate(null, '第 {page} 页', { page: 3 })).toBe('第 3 页')
    expect(translate(de, '没有翻译的 {x}', { x: 1 })).toBe('没有翻译的 1')
    expect(translate(de, '{a} 和 {b}', { a: 1 })).toBe('1 和 {b}')
  })
})

describe('the dictionaries', () => {
  it('keep every place of the text they translate, so no value is lost or left unfilled', () => {
    const places = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
    for (const [locale, dictionary] of Object.entries(dictionaries)) {
      if (!dictionary) continue
      for (const [source, translated] of Object.entries(dictionary)) {
        expect(places(translated), `${locale}: ${source}`).toEqual(places(source))
        expect(translated.trim(), `${locale}: ${source}`).not.toBe('')
      }
    }
  })
  it('translate the same texts into every language', () => {
    expect(Object.keys(dictionaries.de ?? {}).sort()).toEqual(Object.keys(dictionaries.en ?? {}).sort())
  })
})
