import type { ScriptDiagnostic, SemanticLocation, SemanticProvider, SemanticSignatureInfo } from './offsets'
import type { SemanticWorkerRequest, SemanticWorkerResponse } from './semantic.worker'

export function createSemanticProvider(onJumpToDefinition?: (loc: SemanticLocation) => void): SemanticProvider & { dispose: () => void } {
  let worker: Worker | null = null
  let nextId = 1
  const genByOp: Record<string, number> = {}
  const pending = new Map<number, { op: string; generation: number; resolve: (val: unknown) => void }>()

  const ensureWorker = (): Worker | null => {
    if (typeof Worker === 'undefined') return null
    if (!worker) {
      worker = new Worker(new URL('./semantic.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (ev: MessageEvent<SemanticWorkerResponse>) => {
        const entry = pending.get(ev.data.id)
        if (!entry) return
        pending.delete(ev.data.id)
        // Discard stale replies from superseded document generations for this op.
        if (ev.data.generation !== genByOp[entry.op]) {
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

  const call = <T>(op: string, build: (id: number, gen: number) => SemanticWorkerRequest): Promise<T | null> => {
    const w = ensureWorker()
    if (!w) return Promise.resolve(null)
    const id = nextId++
    const gen = (genByOp[op] = (genByOp[op] ?? 0) + 1)
    return new Promise<T | null>((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        resolve(null)
      }, 400)
      pending.set(id, {
        op,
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
    diagnostics: async (source, activeFile, bundleFiles, packageFiles) =>
      (await call<ScriptDiagnostic[]>('diagnostics', (id, gen) => ({
        id, generation: gen, op: 'diagnostics', source, activeFile, bundleFiles, packageFiles,
      }))) ?? [],
    completions: (source, pos, activeFile, bundleFiles, packageFiles) =>
      call('completions', (id, gen) => ({ id, generation: gen, op: 'completions', source, pos, activeFile, bundleFiles, packageFiles })),
    signatureHelp: (source, pos, activeFile, bundleFiles, packageFiles) =>
      call<SemanticSignatureInfo>('signatureHelp', (id, gen) => ({
        id, generation: gen, op: 'signatureHelp', source, pos, activeFile, bundleFiles, packageFiles,
      })),
    definition: (source, pos, activeFile, bundleFiles, packageFiles) =>
      call<SemanticLocation>('definition', (id, gen) => ({
        id, generation: gen, op: 'definition', source, pos, activeFile, bundleFiles, packageFiles,
      })),
    onJumpToDefinition,
    dispose: () => {
      worker?.terminate()
      worker = null
      pending.clear()
    },
  }
}
