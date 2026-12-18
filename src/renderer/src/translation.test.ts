import { describe, expect, it } from 'vitest'
import { coloursOf, evenSizes, splitFormulas } from './translation'

const pixels = (...runs: Array<[number, [number, number, number]]>): Uint8ClampedArray =>
  new Uint8ClampedArray(runs.flatMap(([count, [r, g, b]]) => Array.from({ length: count }, () => [r, g, b, 255]).flat()))

describe('splitFormulas', () => {
  it('takes the formulas out of a sentence', () => {
    expect(splitFormulas('矩阵 $S(t)$ 是反对称的')).toEqual([{ text: '矩阵 ' }, { formula: 'S(t)' }, { text: ' 是反对称的' }])
    expect(splitFormulas('$a$ 和 $b$')).toEqual([{ formula: 'a' }, { text: ' 和 ' }, { formula: 'b' }])
  })
  it('leaves a sentence without formulas, and a lone dollar sign, as they are', () => {
    expect(splitFormulas('纯文字')).toEqual([{ text: '纯文字' }])
    expect(splitFormulas('costs $5')).toEqual([{ text: 'costs $5' }])
  })
})

describe('evenSizes', () => {
  it('gives sizes that are nearly the same the middle one of them, and leaves the others apart', () => {
    expect(evenSizes([26.5, 40, 29.4, 26.5, 12])).toEqual([26.5, 40, 26.5, 26.5, 12])
    expect(evenSizes([])).toEqual([])
  })
})

describe('coloursOf', () => {
  it('finds dark writing on light paper', () => {
    expect(coloursOf(pixels([900, [255, 255, 255]], [80, [20, 30, 120]], [20, [140, 145, 190]]))).toEqual({ paper: 'rgb(255, 255, 255)', ink: 'rgb(20, 30, 120)' })
  })
  it('finds light writing on dark paper', () => {
    expect(coloursOf(pixels([900, [10, 20, 60]], [100, [250, 250, 250]]))).toEqual({ paper: 'rgb(10, 20, 60)', ink: 'rgb(250, 250, 250)' })
  })
  it('falls back on black or white when no ink can be told', () => {
    expect(coloursOf(pixels([100, [250, 250, 250]])).ink).toBe('rgb(20, 20, 20)')
    expect(coloursOf(pixels([100, [30, 30, 30]])).ink).toBe('rgb(245, 245, 245)')
  })
})
