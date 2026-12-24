import { describe, expect, it } from 'vitest'
import { fitLayout, fitPage } from './layout'

describe('fitLayout', () => {
  it('gives the columns the chosen widths when the window is wide enough', () => {
    expect(fitLayout({ thumbs: true, thumbsWidth: 150, ai: true, aiWidth: 600 }, 1600)).toEqual({ thumbsWidth: 150, aiWidth: 600 })
  })
  it('takes no room for hidden thumbnails', () => {
    expect(fitLayout({ thumbs: false, thumbsWidth: 150, ai: true, aiWidth: 600 }, 1600)).toEqual({ thumbsWidth: 0, aiWidth: 600 })
  })
  it('takes no room for a hidden explanation column', () => {
    expect(fitLayout({ thumbs: true, thumbsWidth: 150, ai: false, aiWidth: 600 }, 1600)).toEqual({ thumbsWidth: 150, aiWidth: 0 })
  })
  it('narrows the explanation column to keep room for the PDF, but not below its minimum', () => {
    expect(fitLayout({ thumbs: true, thumbsWidth: 132, ai: true, aiWidth: 900 }, 1200)).toEqual({ thumbsWidth: 132, aiWidth: 548 })
    expect(fitLayout({ thumbs: true, thumbsWidth: 132, ai: true, aiWidth: 900 }, 600)).toEqual({ thumbsWidth: 132, aiWidth: 340 })
  })
  it('lets the explanation column take all the room the PDF does not need in a very wide window', () => {
    expect(fitLayout({ thumbs: true, thumbsWidth: 132, ai: true, aiWidth: 3000 }, 5120)).toEqual({ thumbsWidth: 132, aiWidth: 3000 })
    expect(fitLayout({ thumbs: true, thumbsWidth: 132, ai: true, aiWidth: 9000 }, 5120)).toEqual({ thumbsWidth: 132, aiWidth: 4468 })
    expect(fitLayout({ thumbs: true, thumbsWidth: 132, ai: true, aiWidth: 100 }, 5120)).toEqual({ thumbsWidth: 132, aiWidth: 340 })
  })
})

describe('fitPage', () => {
  it('fills the width with a page that is wide for the room', () => {
    expect(fitPage({ width: 800, height: 700 }, 16 / 9)).toBe(800)
  })
  it('fills the height with a page that is tall for the room', () => {
    expect(fitPage({ width: 800, height: 700 }, 0.5)).toBe(350)
    expect(fitPage({ width: 1400, height: 600 }, 1.5)).toBe(900)
  })
  it('is never negative', () => {
    expect(fitPage({ width: 100, height: -20 }, 1.5)).toBe(0)
  })
})
