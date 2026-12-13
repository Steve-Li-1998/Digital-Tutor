import { describe, expect, it } from 'vitest'
import { fitLayout } from './layout'

describe('fitLayout', () => {
  it('gives the columns the chosen widths when the window is wide enough', () => {
    expect(fitLayout({ thumbs: true, thumbsWidth: 150, aiWidth: 600 }, 1600)).toEqual({ thumbsWidth: 150, aiWidth: 600 })
  })
  it('takes no room for hidden thumbnails', () => {
    expect(fitLayout({ thumbs: false, thumbsWidth: 150, aiWidth: 600 }, 1600)).toEqual({ thumbsWidth: 0, aiWidth: 600 })
  })
  it('narrows the explanation column to keep room for the PDF, but not below its minimum', () => {
    expect(fitLayout({ thumbs: true, thumbsWidth: 132, aiWidth: 900 }, 1200)).toEqual({ thumbsWidth: 132, aiWidth: 748 })
    expect(fitLayout({ thumbs: true, thumbsWidth: 132, aiWidth: 900 }, 600)).toEqual({ thumbsWidth: 132, aiWidth: 340 })
  })
})
