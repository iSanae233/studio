import type { ScriptDiagnostic, SemanticLocation, SemanticProvider, SemanticSignatureInfo } from './offsets'
import type { SemanticWorkerRequest, SemanticWorkerResponse } from './semantic.worker'

export function createSemanticProvider(onJumpToDefinition?: (loc: SemanticLocation) => void): SemanticProvider & { dispose: () => void } {
  let worker: Worker | null = null
  let nextId = 1
  let generation = 0
  const pending = new Map<number, { generation: number; resolve: (val: unknown) => void }>()

  const ensureWorker = (): Worker | null => {
    if (typeof Worker === 'undefined') return null
    if (!worker) {
      worker = new Worker(new URL('./semantic.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (ev: MessageEvent<SemanticWorkerResponse>) => {
        const entry = pending.get(ev.data.id)
        if (!entry) return
        pending.delete(ev.data.id)
        // Discard stale replies from superseded document generations.
        if (ev.data.generation !== generation) {
          entry.resolve(null)
          return
        }
        entry.resolve(ev.data.result)
      }
      worker.onerror = () => {
        for (const entry of pending.values()) entry.resolve(null)
        pending.clear()
      }
    }
    return worker
  }

  const call = <T>(build: (id: number, gen: number) => SemanticWorkerRequest): Promise<T | null> => {
    const w = ensureWorker()
    if (!w) return Promise.resolve(null)
    const id = nextId++
    const gen = ++generation
    return new Promise<T | null>((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        resolve(null)
      }, 400)
      pending.set(id, {
        generation: gen,
        resolve: (val) => {
          clearTimeout(timer)
          resolve((val as T) ?? null)
        },
      })
      w.postMessage(build(id, gen))
    })
  }

  return {
    diagnostics: async (source) => (await call<ScriptDiagnostic[]>((id, gen) => ({ id, generation: gen, op: 'diagnostics', source }))) ?? [],
    completions: (source, pos) => call((id, gen) => ({ id, generation: gen, op: 'completions', source, pos })),
    signatureHelp: (source, pos) => call<SemanticSignatureInfo>((id, gen) => ({ id, generation: gen, op: 'signatureHelp', source, pos })),
    definition: (source, pos, activeFile, bundleFiles) =>
      call<SemanticLocation>((id, gen) => ({ id, generation: gen, op: 'definition', source, pos, activeFile, bundleFiles })),
    onJumpToDefinition,
    dispose: () => {
      worker?.terminate()
      worker = null
      pending.clear()
    },
  }
}
