import {
  semanticCompletions,
  semanticDefinition,
  semanticDiagnostics,
  semanticSignatureHelp,
} from './semanticEngine'

export type SemanticWorkerRequest =
  | { id: number; generation: number; op: 'diagnostics'; source: string; activeFile?: string; bundleFiles?: Record<string, string>; packageFiles?: Record<string, Record<string, string>> }
  | { id: number; generation: number; op: 'completions'; source: string; pos: number; activeFile?: string; bundleFiles?: Record<string, string>; packageFiles?: Record<string, Record<string, string>> }
  | { id: number; generation: number; op: 'signatureHelp'; source: string; pos: number; activeFile?: string; bundleFiles?: Record<string, string>; packageFiles?: Record<string, Record<string, string>> }
  | { id: number; generation: number; op: 'definition'; source: string; pos: number; activeFile?: string; bundleFiles?: Record<string, string>; packageFiles?: Record<string, Record<string, string>> }

export type SemanticWorkerResponse = {
  id: number
  generation: number
  result: unknown
}

self.onmessage = (ev: MessageEvent<SemanticWorkerRequest>) => {
  const msg = ev.data
  let result: unknown = null
  if (msg.op === 'diagnostics') {
    result = semanticDiagnostics(msg.source)
  } else if (msg.op === 'completions') {
    result = semanticCompletions(msg.source, msg.pos)
  } else if (msg.op === 'signatureHelp') {
    result = semanticSignatureHelp(msg.source, msg.pos)
  } else if (msg.op === 'definition') {
    result = semanticDefinition(msg.source, msg.pos, msg.activeFile, msg.bundleFiles)
  }
  self.postMessage({ id: msg.id, generation: msg.generation, result } satisfies SemanticWorkerResponse)
}
