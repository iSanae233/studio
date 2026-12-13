// Shell-level UI state: toasts, modal prompts, the command palette, the rail,
// and the keyboard actions the current screen has registered.
import { create } from 'zustand'
import type { ReactNode } from 'react'
import { errorMessage } from '@/api/client'
import { t } from '@/i18n'
import { readStoredCloudSession, saveStoredCloudSession, type CloudSessionMeta } from '@/lib/cloudBridge'

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export interface Toast {
  id: number
  text: string
  tone: Tone
}

export interface ConfirmOptions {
  title: string
  message: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  /** When set, the confirm button stays disabled until this exact text is typed. */
  typeToConfirm?: string
}

export interface PromptOptions {
  title: string
  subtitle?: string
  label: string
  placeholder?: string
  initial?: string
  okLabel?: string
  multiline?: boolean
  /** Returns an error message, or null/undefined when the value is acceptable. */
  validate?: (value: string) => string | null | undefined
  /** Suggestions offered as the operator types (a datalist). */
  options?: string[]
}

export interface InfoOptions {
  title: string
  message: ReactNode
}

type Dialog =
  | { kind: 'confirm'; opts: ConfirmOptions; resolve: (ok: boolean) => void }
  | { kind: 'prompt'; opts: PromptOptions; resolve: (value: string | null) => void }
  | { kind: 'info'; opts: InfoOptions; resolve: () => void }

/** Keyboard actions a screen can claim while it is mounted. */
export interface ScreenActions {
  /** Ctrl/Cmd+S */
  save?: () => void
  /** Ctrl/Cmd+Enter */
  send?: () => void
  /** Esc (when no dialog or field is in the way) */
  back?: () => void
  /** Alt+R and the shell's refresh command */
  refresh?: () => void
  /** F1; without it F1 opens the documentation */
  help?: () => void
  /** Ctrl/Cmd+F */
  find?: () => void
}

interface UIState {
  toasts: Toast[]
  dialog: Dialog | null
  paletteOpen: boolean
  newAgentOpen: boolean
  newAgentProject: string
  shortcutsOpen: boolean
  railCollapsed: boolean
  guidedTour: boolean
  embedded: boolean
  cloudSession: CloudSessionMeta | null
  actions: ScreenActions
  unsavedGuard: { dirty: boolean; opts?: Partial<ConfirmOptions> } | null
  setPalette: (open: boolean) => void
  setNewAgent: (open: boolean, project?: string) => void
  setShortcuts: (open: boolean) => void
  setGuidedTour: (guidedTour: boolean) => void
  setEmbedded: (embedded: boolean) => void
  setCloudSession: (cloudSession: CloudSessionMeta | null) => void
  setUnsavedGuard: (guard: { dirty: boolean; opts?: Partial<ConfirmOptions> } | null) => void
  toggleRail: () => void
  dismissToast: (id: number) => void
  closeDialog: () => void
}

let nextToast = 1

const RAIL_KEY = 'sandclave-studio:rail-collapsed'

export const useUI = create<UIState>((set) => ({
  toasts: [],
  dialog: null,
  paletteOpen: false,
  newAgentOpen: false,
  newAgentProject: '',
  shortcutsOpen: false,
  guidedTour: false,
  embedded: false,
  cloudSession: readStoredCloudSession(),
  railCollapsed: (() => {
    try {
      return localStorage.getItem(RAIL_KEY) === '1'
    } catch {
      return false
    }
  })(),
  actions: {},
  unsavedGuard: null,
  setPalette: (paletteOpen) => set({ paletteOpen }),
  setNewAgent: (newAgentOpen, project) => set({ newAgentOpen, newAgentProject: newAgentOpen ? (project ?? '') : '' }),
  setShortcuts: (shortcutsOpen) => set({ shortcutsOpen }),
  setGuidedTour: (guidedTour) => set({ guidedTour }),
  setEmbedded: (embedded) => set({ embedded }),
  setCloudSession: (cloudSession) => {
    saveStoredCloudSession(cloudSession)
    set({ cloudSession })
  },
  setUnsavedGuard: (unsavedGuard) => set({ unsavedGuard }),
  toggleRail: () =>
    set((s) => {
      try {
        localStorage.setItem(RAIL_KEY, s.railCollapsed ? '0' : '1')
      } catch {
        /* not persisted */
      }
      return { railCollapsed: !s.railCollapsed }
    }),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  closeDialog: () => {
    const d = useUI.getState().dialog
    if (!d) return
    if (d.kind === 'confirm') d.resolve(false)
    else if (d.kind === 'prompt') d.resolve(null)
    else d.resolve()
  },
}))

/** Shows a transient status message in the corner. */
export function toast(text: string, tone: Tone = 'neutral'): void {
  if (!text) return
  const id = nextToast++
  useUI.setState((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, tone }] }))
  setTimeout(() => useUI.getState().dismissToast(id), tone === 'danger' ? 6000 : 2600)
}

export function toastError(err: unknown): void {
  toast(t('common.error', { message: errorMessage(err) }), 'danger')
}

/** Resolves any currently open dialog negatively before replacing or closing it. */
function dismissActiveDialog(): void {
  const prev = useUI.getState().dialog
  if (!prev) return
  if (prev.kind === 'confirm') prev.resolve(false)
  else if (prev.kind === 'prompt') prev.resolve(null)
  else prev.resolve()
}

/** Asks a yes/no question in a modal. Resolves false on cancel or Esc. */
export function confirm(opts: ConfirmOptions): Promise<boolean> {
  dismissActiveDialog()
  return new Promise((resolve) => {
    let settled = false
    useUI.setState({
      dialog: {
        kind: 'confirm',
        opts,
        resolve: (ok) => {
          if (settled) return
          settled = true
          useUI.setState({ dialog: null })
          resolve(ok)
        },
      },
    })
  })
}

/** Asks for one value in a modal. Resolves null on cancel. */
export function prompt(opts: PromptOptions): Promise<string | null> {
  dismissActiveDialog()
  return new Promise((resolve) => {
    let settled = false
    useUI.setState({
      dialog: {
        kind: 'prompt',
        opts,
        resolve: (value) => {
          if (settled) return
          settled = true
          useUI.setState({ dialog: null })
          resolve(value)
        },
      },
    })
  })
}

/** Shows a message with a single Done button. */
export function info(opts: InfoOptions): Promise<void> {
  dismissActiveDialog()
  return new Promise((resolve) => {
    let settled = false
    useUI.setState({
      dialog: {
        kind: 'info',
        opts,
        resolve: () => {
          if (settled) return
          settled = true
          useUI.setState({ dialog: null })
          resolve()
        },
      },
    })
  })
}

/** A validator for a field that must be filled in; `what` is its translated name. */
export function requireNonEmpty(what: string) {
  return (v: string) => (v.trim() === '' ? t('common.required', { what }) : null)
}

/** Asks to discard unsaved edits if the active screen registered a dirty guard. */
export async function confirmDiscardIfDirty(): Promise<boolean> {
  const g = useUI.getState().unsavedGuard
  if (!g?.dirty) return true
  return confirm({
    title: t('common.discardTitle'),
    message: t('common.discardMessage'),
    confirmLabel: t('common.discard'),
    danger: true,
    ...g.opts,
  })
}
