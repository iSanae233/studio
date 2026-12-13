// Light/dark mode and palette. Saved in localStorage; "system" follows the OS
// until the operator picks a side, like the desktop app's first launch.
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type Mode = 'system' | 'light' | 'dark'
export type Palette = 'sandclave' | 'trans'

export const SCALE_MIN = 100
export const SCALE_MAX = 250
export const SCALE_STEP = 10
export const SCALE_PRESETS = [100, 125, 150, 200, 250] as const

export function normalizeScale(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return SCALE_MIN
  const stepped = Math.round(n / SCALE_STEP) * SCALE_STEP
  return Math.min(SCALE_MAX, Math.max(SCALE_MIN, stepped))
}

// The titles are proper names and stay as they are in every language; the
// descriptions are catalogue keys.
export const PALETTES: { id: Palette; title: string; descriptionKey: string }[] = [
  { id: 'sandclave', title: 'Sandclave', descriptionKey: 'settings.paletteSandclaveDescription' },
  { id: 'trans', title: 'Trans Pride', descriptionKey: 'settings.paletteTransDescription' },
]

export function normalizePalette(p: unknown): Palette {
  return p === 'trans' ? 'trans' : 'sandclave'
}

interface AppearanceState {
  mode: Mode
  palette: Palette
  scale: number
  setMode: (m: Mode) => void
  setPalette: (p: Palette) => void
  setScale: (s: number) => void
  zoomIn: () => void
  zoomOut: () => void
  resetScale: () => void
  toggle: () => void
}

const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null

export function resolveMode(mode: Mode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode
  return media?.matches ? 'light' : 'dark'
}

function apply(mode: Mode, palette: Palette, scale: number) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const resolved = resolveMode(mode)
  const clampedScale = normalizeScale(scale)
  root.dataset.theme = resolved
  root.dataset.palette = palette
  root.style.fontSize = `${(clampedScale / 100) * 16}px`
  try {
    if (mode === 'light' || mode === 'dark') {
      localStorage.setItem('sandclave-cloud:theme', mode)
    }
  } catch {
    /* ignore */
  }
}

export const useAppearance = create<AppearanceState>()(
  persist(
    (set, get) => ({
      mode: 'system',
      palette: 'sandclave',
      scale: SCALE_MIN,
      setMode: (mode) => {
        set({ mode })
        apply(mode, get().palette, get().scale)
      },
      setPalette: (palette) => {
        set({ palette })
        apply(get().mode, palette, get().scale)
      },
      setScale: (next) => {
        const scale = normalizeScale(next)
        set({ scale })
        apply(get().mode, get().palette, scale)
      },
      zoomIn: () => {
        const scale = normalizeScale(get().scale + SCALE_STEP)
        set({ scale })
        apply(get().mode, get().palette, scale)
      },
      zoomOut: () => {
        const scale = normalizeScale(get().scale - SCALE_STEP)
        set({ scale })
        apply(get().mode, get().palette, scale)
      },
      resetScale: () => {
        set({ scale: SCALE_MIN })
        apply(get().mode, get().palette, SCALE_MIN)
      },
      toggle: () => {
        const next = resolveMode(get().mode) === 'light' ? 'dark' : 'light'
        set({ mode: next })
        apply(next, get().palette, get().scale)
      },
    }),
    {
      name: 'sandclave-studio:appearance',
      partialize: (s) => ({ mode: s.mode, palette: s.palette, scale: s.scale }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AppearanceState>
        return {
          ...current,
          ...p,
          palette: normalizePalette(p.palette),
          scale: normalizeScale(p.scale),
        }
      },
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.palette = normalizePalette(state.palette)
          state.scale = normalizeScale(state.scale)
          apply(state.mode, state.palette, state.scale)
        }
      },
    },
  ),
)

media?.addEventListener('change', () => {
  const { mode, palette, scale } = useAppearance.getState()
  if (mode === 'system') apply(mode, palette, scale)
})

/** The resolved light/dark value, re-rendering when it changes (the OS flipping included). */
export function useResolvedMode(): 'light' | 'dark' {
  const mode = useAppearance((s) => s.mode)
  const [, bump] = useState(0)
  useEffect(() => {
    if (mode !== 'system' || !media) return
    const onChange = () => bump((n) => n + 1)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [mode])
  return resolveMode(mode)
}
