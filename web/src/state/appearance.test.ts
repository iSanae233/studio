import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCALE_MAX, SCALE_MIN, normalizeScale, useAppearance } from './appearance'

describe('appearance scale', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      documentElement: {
        dataset: {} as Record<string, string>,
        style: { fontSize: '' },
      },
    })
    useAppearance.getState().resetScale()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('clamps and rounds scale values to 10% steps between 100 and 250', () => {
    expect(normalizeScale(50)).toBe(SCALE_MIN)
    expect(normalizeScale(300)).toBe(SCALE_MAX)
    expect(normalizeScale(134)).toBe(130)
    expect(normalizeScale(136)).toBe(140)
    expect(normalizeScale('bad')).toBe(SCALE_MIN)
    expect(normalizeScale(NaN)).toBe(SCALE_MIN)
  })

  it('updates root rem font-size on setScale, zoomIn, zoomOut, and resetScale', () => {
    const store = useAppearance.getState()
    expect(store.scale).toBe(100)
    expect(document.documentElement.style.fontSize).toBe('16px')

    store.setScale(150)
    expect(useAppearance.getState().scale).toBe(150)
    expect(document.documentElement.style.fontSize).toBe('24px')

    store.zoomIn()
    expect(useAppearance.getState().scale).toBe(160)

    store.setScale(250)
    expect(document.documentElement.style.fontSize).toBe('40px')
    store.zoomIn()
    expect(useAppearance.getState().scale).toBe(250)

    store.zoomOut()
    expect(useAppearance.getState().scale).toBe(240)

    store.resetScale()
    expect(useAppearance.getState().scale).toBe(100)
    expect(document.documentElement.style.fontSize).toBe('16px')
  })
})
