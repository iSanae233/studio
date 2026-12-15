import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

const EXPLORER_SPLIT_KEY = 'sandclave-studio:split:projects:explorer'
const DOCK_SPLIT_KEY = 'sandclave-studio:split:projects:dock'

export function resetProjectsLayout(): void {
  try {
    localStorage.removeItem(EXPLORER_SPLIT_KEY)
    localStorage.removeItem(DOCK_SPLIT_KEY)
  } catch {
    /* ignore storage errors in restricted environments */
  }
}

interface EditorPrefsState {
  semanticAssist: boolean
  setSemanticAssist: (enabled: boolean) => void
}

export const useEditorPrefs = create<EditorPrefsState>()(
  persist(
    (set) => ({
      semanticAssist: false,
      setSemanticAssist: (semanticAssist) => set({ semanticAssist }),
    }),
    {
      name: 'sandclave-studio:editor-prefs',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ semanticAssist: s.semanticAssist }),
    },
  ),
)
