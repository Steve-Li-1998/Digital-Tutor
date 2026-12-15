import { describe, expect, it } from 'vitest'
import { siteName, urlKey } from './citations'

describe('siteName', () => {
  it('names a site by the main part of its host', () => {
    expect(siteName('https://www.bilibili.com/video/1')).toBe('bilibili')
    expect(siteName('https://zh.wikipedia.org/wiki/X')).toBe('wikipedia')
    expect(siteName('https://news.sina.com.cn/a')).toBe('sina')
    expect(siteName('https://www.bbc.co.uk/news')).toBe('bbc')
    expect(siteName('http://93.184.216.34/page')).toBe('93.184.216.34')
    expect(siteName('localhost')).toBe('localhost')
  })
})

describe('urlKey', () => {
  it('is the same for addresses of one page', () => {
    expect(urlKey('https://A.example/p/?utm_source=openai#x')).toBe(urlKey('https://a.example/p'))
    expect(urlKey('https://a.example/p.html?originReferrer=kimi')).toBe(urlKey('https://a.example/p.html'))
    expect(urlKey('https://a.example/p?id=1&utm_medium=x')).toBe(urlKey('https://a.example/p?id=1'))
    expect(urlKey('https://a.example/p?id=1')).not.toBe(urlKey('https://a.example/p?id=2'))
  })
})
