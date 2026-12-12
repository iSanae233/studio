import { lookup } from './api'
import { lex } from './lexer'
import { parseImports, resolveRelativeImport } from './project'
import { RuneText, type Token } from './token'

export interface LoopHostCall {
  op: string
  capability?: string
  target?: string
  dynamicTarget?: boolean
  line: number
}

export interface LoopModuleGraph {
  files: string[]
  imports: { from: string; to: string; kind: 'relative' | 'package' }[]
  callsByFile: Record<string, LoopHostCall[]>
}

const TARGETED_OPS = new Set([
  'tools.run',
  'agent.request',
  'agent.send',
  'agent.spawn',
  'session.push',
  'session.push_user',
  'session.state.get',
  'session.state.set',
  'session.state.delete',
  'credential.get',
  'http.request',
  'http.get',
  'http.post',
  'memory.get',
  'memory.put',
  'memory.delete',
  'memory.list',
  'memory.search',
  'store.get',
  'store.put',
  'store.set',
  'store.delete',
  'store.list',
  'store.search',
  'files.read',
  'files.write',
  'files.list',
  'files.stat',
  'files.delete',
  'files.commit',
  'files.checkout',
  'files.search',
  'files.patch',
])

function unquote(lit: string): string {
  if (lit.length >= 2 && ((lit[0] === "'" && lit[lit.length - 1] === "'") || (lit[0] === '"' && lit[lit.length - 1] === '"'))) {
    return lit.slice(1, -1)
  }
  return ''
}

function extractHost(rawUrl: string): string {
  try {
    const u = new URL(rawUrl)
    return u.host || ''
  } catch {
    return ''
  }
}

function extractCallTarget(op: string, toks: Token[], openParenIdx: number): { target?: string; dynamicTarget?: boolean } {
  if (!TARGETED_OPS.has(op)) return {}
  const firstIdx = openParenIdx + 1
  if (firstIdx >= toks.length) return {}
  const first = toks[firstIdx]
  if (first.kind === 'op' && first.lit === ')') return {}

  if (first.kind === 'string') {
    const val = unquote(first.lit).trim()
    if (!val) return {}
    if (op === 'agent.request' || op === 'agent.send') {
      return { target: val.startsWith('agent:') ? val.slice('agent:'.length) : val }
    }
    if (op === 'http.request' || op === 'http.get' || op === 'http.post') {
      const host = extractHost(val)
      return host ? { target: host } : { dynamicTarget: true }
    }
    return { target: val }
  }

  // Support http.request({ url: "https://..." })
  if ((op === 'http.request' || op === 'http.get' || op === 'http.post') && first.kind === 'op' && first.lit === '{') {
    let depth = 0
    for (let i = firstIdx; i < toks.length && i < firstIdx + 40; i++) {
      const tk = toks[i]
      if (tk.kind === 'op' && tk.lit === '{') depth++
      else if (tk.kind === 'op' && tk.lit === '}') {
        depth--
        if (depth <= 0) break
      } else if (
        depth === 1 &&
        (tk.kind === 'name' || tk.kind === 'string') &&
        (tk.lit === 'url' || unquote(tk.lit) === 'url') &&
        toks[i + 1]?.kind === 'op' &&
        toks[i + 1]?.lit === ':' &&
        toks[i + 2]?.kind === 'string'
      ) {
        const host = extractHost(unquote(toks[i + 2].lit).trim())
        if (host) return { target: host }
      }
    }
  }

  if (TARGETED_OPS.has(op)) {
    return { dynamicTarget: true }
  }
  return {}
}

/**
 * Extracts statically visible Prelude v2 host-op calls and literal targets from
 * a single Sandclave TypeScript loop/module source string.
 */
export function extractLoopCalls(source: string): LoopHostCall[] {
  const { tokens } = lex(new RuneText(source))
  const out: LoopHostCall[] = []
  const seen = new Set<string>()

  for (let i = 0; i < tokens.length; i++) {
    const t0 = tokens[i]
    if (t0.kind !== 'name') continue

    let path = ''
    let parenIdx = -1
    if (
      tokens[i + 1]?.kind === 'op' &&
      tokens[i + 1].lit === '.' &&
      tokens[i + 2]?.kind === 'name'
    ) {
      if (
        tokens[i + 3]?.kind === 'op' &&
        tokens[i + 3].lit === '.' &&
        tokens[i + 4]?.kind === 'name' &&
        tokens[i + 5]?.kind === 'op' &&
        tokens[i + 5].lit === '('
      ) {
        path = `${t0.lit}.${tokens[i + 2].lit}.${tokens[i + 4].lit}`
        parenIdx = i + 5
      } else if (tokens[i + 3]?.kind === 'op' && tokens[i + 3].lit === '(') {
        path = `${t0.lit}.${tokens[i + 2].lit}`
        parenIdx = i + 3
      }
    }
    if (!path || parenIdx < 0) continue

    const entry = lookup(path)
    if (!entry || entry.kind !== 'function') continue

    const { target, dynamicTarget } = extractCallTarget(path, tokens, parenIdx)
    const line = t0.line + 1
    const key = `${path}:${target ?? ''}:${line}`
    if (seen.has(key)) continue
    seen.add(key)

    out.push({
      op: path,
      capability: entry.capability,
      target,
      dynamicTarget,
      line,
    })
  }
  return out
}

/**
 * Extracts the multi-file module import graph and per-file Prelude host-op calls
 * for a loop bundle.
 */
export function extractLoopModules(files: Record<string, string>, entryFile: string): LoopModuleGraph {
  const names = Object.keys(files).sort((a, b) => {
    if (a === entryFile) return -1
    if (b === entryFile) return 1
    return a.localeCompare(b)
  })
  const imports: LoopModuleGraph['imports'] = []
  const seenImports = new Set<string>()
  const callsByFile: Record<string, LoopHostCall[]> = {}

  for (const file of names) {
    const src = files[file] ?? ''
    callsByFile[file] = extractLoopCalls(src)
    for (const imp of parseImports(src)) {
      if (imp.isTypeOnly) continue
      if (imp.spec.startsWith('./') || imp.spec.startsWith('../')) {
        const res = resolveRelativeImport(file, imp.spec, files)
        if (res.target) {
          const k = `rel:${file}->${res.target}`
          if (!seenImports.has(k)) {
            seenImports.add(k)
            imports.push({ from: file, to: res.target, kind: 'relative' })
          }
        }
      } else {
        const k = `pkg:${file}->${imp.spec}`
        if (!seenImports.has(k)) {
          seenImports.add(k)
          imports.push({ from: file, to: imp.spec, kind: 'package' })
        }
      }
    }
  }

  return { files: names, imports, callsByFile }
}
