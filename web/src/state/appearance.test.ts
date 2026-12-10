import { describe, expect, it } from 'vitest'
import { PALETTES, normalizePalette, useAppearance } from './appearance'

describe('appearance palette', () => {
  it('defaults to sandclave and puts Sandclave first', () => {
    expect(useAppearance.getState().palette).toBe('sandclave')
    expect(PALETTES.map((p) => p.id)).toEqual(['sandclave', 'trans'])
  })

  it('migrates legacy obsidian and unknown palettes to sandclave while preserving trans', () => {
    expect(normalizePalette('obsidian')).toBe('sandclave')
    expect(normalizePalette('sandclave')).toBe('sandclave')
    expect(normalizePalette('')).toBe('sandclave')
    expect(normalizePalette(undefined)).toBe('sandclave')
    expect(normalizePalette('trans')).toBe('trans')
  })
})
