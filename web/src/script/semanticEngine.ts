import { standardLoopMembers } from './standardLoops.generated'
import { GENERATED_API, GENERATED_INTERFACES } from './api.generated'
import { lex } from './lexer'
import type {
  ScriptDiagnostic,
  SemanticCompletionItem,
  SemanticLocation,
  SemanticSignatureInfo,
} from './offsets'
import { parseImports, resolveRelativeImport } from './project'
import { RuneText, type Token } from './token'

// Maps known Prelude calls + option parameter position -> interface name for option-key completion & checking.
const CALL_OPT_TYPES: Record<string, { paramIndex: number; iface: string; unitHint?: string }> = {
  'shell.run': { paramIndex: 1, iface: 'ShellJobOpts', unitHint: 'timeout in seconds' },
  'shell.start': { paramIndex: 1, iface: 'ShellJobOpts', unitHint: 'timeout in seconds' },
  'shell.packages': { paramIndex: 0, iface: 'ShellPackagesOpts' },
  'llm.chat': { paramIndex: 1, iface: 'LLMChatOpts' },
  'llm.stream': { paramIndex: 1, iface: 'LLMChatOpts' },
  'llm.embed': { paramIndex: 1, iface: 'LLMEmbedOpts' },
  'llm.rerank': { paramIndex: 2, iface: 'LLMRerankOpts' },
  'llm.decide': { paramIndex: 2, iface: 'LLMDecideOpts' },
  'tool.use': { paramIndex: 1, iface: 'StandardToolOptions' },
  'tool.def': { paramIndex: 0, iface: 'ToolDefSpec' },
  'session.send': { paramIndex: 1, iface: 'SessionSendOpts' },
  'session.push': { paramIndex: 3, iface: 'SessionSendOpts' },
  'memory.turns.save': { paramIndex: 1, iface: 'TurnWriteOpts' },
  'memory.turns.recent': { paramIndex: 0, iface: 'TurnRecentOpts' },
  'memory.turns.messages': { paramIndex: 0, iface: 'TurnMessagesOpts' },
  'memory.turns.search': { paramIndex: 1, iface: 'TurnSearchOpts' },
  'files.read': { paramIndex: 2, iface: 'FileReadOpts' },
  'files.grep': { paramIndex: 2, iface: 'FileGrepOpts' },
  'files.patch': { paramIndex: 3, iface: 'FilePatchOpts' },
  'files.commit': { paramIndex: 1, iface: 'FileCommitOpts' },
}

const CALL_RETURN_TYPES: Record<string, string> = {
  'session.inbox': 'Message',
  'agent.info': 'AgentInfo',
  'agent.config': 'AgentConfig',
  'agent.request': 'Message',
  'agent.spawn': 'AgentSpawnResult',
  'llm.chat': 'ChatResponse',
  'llm.forward': 'ChatResponse',
  'llm.embed': 'LLMEmbedResult',
  'llm.rerank': 'LLMRerankResult',
  'llm.decide': 'DecisionResponse',
  'shell.run': 'ExecResult',
  'shell.start': 'SandboxJob',
  'shell.status': 'SandboxJob',
  'shell.cancel': 'SandboxJob',
  'shell.packages': 'ShellPackagesResult',
  'files.read': 'FileReadResult',
  'files.grep': 'FileGrepResult',
  'files.patch': 'FilePatchResult',
  'files.commit': 'FileCommitResult',
  'files.checkout': 'FileCheckoutResult',
  'user.current': 'UserCurrent',
  'user.usage': 'UserUsage',
}

const LOOP_INTERFACES: Record<string, readonly { name: string; type: string; doc: string }[]> = {
  LoopOptions: [
    { name: 'tools', type: 'readonly string[]', doc: 'Model-visible tool names to offer in this loop/turn.' },
    { name: 'maxToolRounds', type: 'number', doc: 'Maximum tool-calling rounds (1-8, default 3).' },
    { name: 'maxToolCalls', type: 'number', doc: 'Maximum total tool dispatches (1-32, default 8).' },
  ],
  TurnResult: [
    { name: 'ok', type: 'boolean', doc: 'True when the turn produced a final assistant reply.' },
    { name: 'text', type: 'string', doc: 'Final assistant reply when ok is true.' },
    { name: 'reason', type: 'TurnFailure', doc: 'Failure reason when ok is false.' },
    { name: 'rounds', type: 'number', doc: 'Completed tool rounds.' },
    { name: 'calls', type: 'number', doc: 'Attempted tool calls.' },
  ],
}

LOOP_INTERFACES.AssistantOptions = [
  ...LOOP_INTERFACES.LoopOptions,
  { name: 'history', type: 'number', doc: 'Recent dialogue turns for this sender (1–100, default 20).' },
]

function loopOptions(method: string) {
  if (!['chat', 'agent', 'assistant', 'turn', 'execute', 'respond'].includes(method)) return
  return {
    paramIndex: ['chat', 'agent', 'assistant'].includes(method) ? 0 : 1,
    iface: ['assistant', 'respond'].includes(method) ? 'AssistantOptions' : 'LoopOptions',
  }
}

function resolveInterfaceFields(name: string) {
  return GENERATED_INTERFACES[name] ?? LOOP_INTERFACES[name]
}

function cleanTypeName(raw: string): string {
  const base = raw.replace(/\s*\|\s*(?:null|undefined)\b/g, '').trim()
  return resolveInterfaceFields(base) ? base : ''
}

function loopBindingsFromSource(source: string): Set<string> {
  const bindings = new Set<string>()
  for (const imp of parseImports(source)) {
    if (imp.spec !== 'sandclave:loops/v1') continue
    for (const b of imp.bindings) {
      if (!b.isType && b.orig === 'loops') bindings.add(b.local)
    }
  }
  return bindings
}

function inferVarTypes(tokens: Token[], source: string): Map<string, string> {
  const types = new Map<string, string>()

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    // 1. tool.def((info) => ...) -> info: AgentInfo
    if (
      t.lit === 'tool' &&
      tokens[i + 1]?.lit === '.' &&
      tokens[i + 2]?.lit === 'def' &&
      tokens[i + 3]?.lit === '(' &&
      tokens[i + 4]?.lit === '(' &&
      tokens[i + 5]?.kind === 'name'
    ) {
      types.set(tokens[i + 5].lit, 'AgentInfo')
    }

    // 2. const/let/var x: TypeName = ... or const/let/var x = ns.fn(...)
    if (t.lit === 'const' || t.lit === 'let' || t.lit === 'var') {
      const nameTok = tokens[i + 1]
      if (!nameTok || nameTok.kind !== 'name') continue
      if (tokens[i + 2]?.lit === ':' && tokens[i + 3]?.kind === 'name') {
        const ann = cleanTypeName(tokens[i + 3].lit)
        if (ann) types.set(nameTok.lit, ann)
      }
      // Find '=' before ';' or newline
      let eqIdx = -1
      for (let j = i + 2; j < Math.min(tokens.length, i + 12); j++) {
        if (tokens[j].lit === '=') {
          eqIdx = j
          break
        }
        if (tokens[j].lit === ';') break
      }
      if (eqIdx > 0 && tokens[eqIdx + 1]?.kind === 'name') {
        const parts = [tokens[eqIdx + 1].lit]
        let k = eqIdx + 1
        while (tokens[k + 1]?.lit === '.' && tokens[k + 2]?.kind === 'name') {
          parts.push(tokens[k + 2].lit)
          k += 2
        }
        if (tokens[k + 1]?.lit === '(') {
          const callPath = parts.join('.')
          let ret = CALL_RETURN_TYPES[callPath]
          if (!ret && parts.length === 2 && ['turn', 'execute', 'respond', 'plan', 'workflow', 'evaluate', 'review', 'retry'].includes(parts[1]) && loopBindingsFromSource(source).has(parts[0])) {
            ret = 'TurnResult'
          }
          if (ret) types.set(nameTok.lit, ret)
        }
      }
    }
  }
  return types
}

function resolveMemberChainType(rootType: string, chain: string[]): string {
  let cur = rootType
  for (const prop of chain) {
    const fields = resolveInterfaceFields(cur)
    if (!fields) return ''
    const hit = fields.find((f) => f.name === prop)
    if (!hit) return ''
    cur = cleanTypeName(hit.type)
    if (!cur) return ''
  }
  return cur
}

function findEnclosingCall(tokens: Token[], cpPos: number): { path: string; paramIndex: number; inObjectLiteral: boolean } | null {
  // Walk tokens up to cpPos tracking paren/brace stack.
  const stack: Array<{ kind: '(' | '{'; path: string; commas: number }> = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.start >= cpPos) break
    if (t.lit === '(') {
      let path = ''
      if (i > 0 && tokens[i - 1].kind === 'name') {
        const parts = [tokens[i - 1].lit]
        let k = i - 1
        while (k >= 2 && tokens[k - 1].lit === '.' && tokens[k - 2].kind === 'name') {
          parts.unshift(tokens[k - 2].lit)
          k -= 2
        }
        path = parts.join('.')
      }
      stack.push({ kind: '(', path, commas: 0 })
    } else if (t.lit === '{') {
      stack.push({ kind: '{', path: '', commas: 0 })
    } else if (t.lit === ')' || t.lit === '}') {
      const want = t.lit === ')' ? '(' : '{'
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].kind === want) {
          stack.length = s
          break
        }
      }
    } else if (t.lit === ',' && stack.length > 0) {
      stack[stack.length - 1].commas++
    }
  }
  for (let s = stack.length - 1; s >= 0; s--) {
    if (stack[s].kind === '(' && stack[s].path) {
      const topIsBrace = stack[stack.length - 1]?.kind === '{'
      return { path: stack[s].path, paramIndex: stack[s].commas, inObjectLiteral: topIsBrace }
    }
  }
  return null
}

export function semanticCompletions(source: string, utf16Pos: number): { from: number; to: number; items: SemanticCompletionItem[] } | null {
  const rt = new RuneText(source)
  const cpPos = rt.fromUtf16(utf16Pos)
  const { tokens } = lex(source)
  const varTypes = inferVarTypes(tokens, source)

  // 1. Check member chain before cursor: e.g. `res.` or `info.shell.`
  const before = source.slice(0, utf16Pos)
  const chainMatch = before.match(/([A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*)\.([A-Za-z0-9_$]*)$/)
  if (chainMatch) {
    const chain = chainMatch[1].split('.')
    const prefix = chainMatch[2]
    const rootType = varTypes.get(chain[0])
    if (rootType) {
      const iface = resolveMemberChainType(rootType, chain.slice(1))
      const fields = resolveInterfaceFields(iface)
      if (fields && fields.length > 0) {
        const items: SemanticCompletionItem[] = fields
          .filter((f) => !prefix || f.name.toLowerCase().startsWith(prefix.toLowerCase()))
          .map((f) => ({
            label: f.name,
            kind: 'property',
            detail: f.type,
            info: f.doc,
          }))
        if (items.length > 0) {
          return { from: utf16Pos - prefix.length, to: utf16Pos, items }
        }
      }
    }
  }

  // 2. Check option-object key completion inside known Prelude or sandclave:loops/v1 call
  const call = findEnclosingCall(tokens, cpPos)
  if (call && call.inObjectLiteral) {
    let spec = CALL_OPT_TYPES[call.path]
    if (!spec) {
      const [root, method] = call.path.split('.')
      if (loopOptions(method) && loopBindingsFromSource(source).has(root)) {
        spec = loopOptions(method)!
      }
    }
    if (spec && call.paramIndex === spec.paramIndex) {
      const fields = resolveInterfaceFields(spec.iface)
      const keyMatch = before.match(/(?:^|[{,\s])([A-Za-z0-9_$]*)$/)
      const prefix = keyMatch?.[1] ?? ''
      if (fields && fields.length > 0) {
        const items: SemanticCompletionItem[] = fields
          .filter((f) => !prefix || f.name.toLowerCase().startsWith(prefix.toLowerCase()))
          .map((f) => ({
            label: f.name,
            kind: 'property',
            detail: spec.unitHint && f.name === 'timeout' ? `${f.type} (${spec.unitHint})` : f.type,
            info: f.doc,
            insert: `${f.name}: \${1}`,
          }))
        if (items.length > 0) {
          return { from: utf16Pos - prefix.length, to: utf16Pos, items }
        }
      }
    }
  }

  return null
}

export function semanticSignatureHelp(source: string, utf16Pos: number): SemanticSignatureInfo | null {
  const rt = new RuneText(source)
  const cpPos = rt.fromUtf16(utf16Pos)
  const { tokens } = lex(source)
  const call = findEnclosingCall(tokens, cpPos)
  if (!call) return null
  const [root, method] = call.path.split('.')
  if (Object.hasOwn(standardLoopMembers, method) && loopBindingsFromSource(source).has(root)) {
    return { label: standardLoopMembers[method as keyof typeof standardLoopMembers].signature, activeParam: call.paramIndex }
  }
  const entry = GENERATED_API[call.path]
  if (!entry || entry.kind !== 'function') return null
  return {
    label: entry.signature,
    activeParam: call.paramIndex,
    overloads: entry.overloads,
    units: entry.effects?.units,
  }
}

export function semanticDiagnostics(source: string): ScriptDiagnostic[] {
  const rt = new RuneText(source)
  const { tokens } = lex(source)
  const diags: ScriptDiagnostic[] = []

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].lit !== '(' || i === 0 || tokens[i - 1].kind !== 'name') continue
    const parts = [tokens[i - 1].lit]
    let k = i - 1
    while (k >= 2 && tokens[k - 1].lit === '.' && tokens[k - 2].kind === 'name') {
      parts.unshift(tokens[k - 2].lit)
      k -= 2
    }
    const callPath = parts.join('.')
    let spec = CALL_OPT_TYPES[callPath]
    if (!spec && parts.length === 2 && loopOptions(parts[1]) && loopBindingsFromSource(source).has(parts[0])) {
      spec = loopOptions(parts[1])!
    }
    if (!spec) continue
    const fields = resolveInterfaceFields(spec.iface)
    if (!fields || fields.length === 0) continue
    const known = new Set(fields.map((f) => f.name))

    // Walk top-level arguments of this call
    let argIdx = 0
    let depth = 1
    for (let j = i + 1; j < tokens.length && depth > 0; j++) {
      const tok = tokens[j]
      if (tok.lit === '(') { depth++; continue }
      if (tok.lit === ')') { depth--; continue }
      if (depth === 1 && tok.lit === ',') { argIdx++; continue }
      if (depth === 1 && argIdx === spec.paramIndex && tok.lit === '{') {
        // Scan top-level keys inside this object literal
        let braceDepth = 1
        for (let m = j + 1; m < tokens.length && braceDepth > 0; m++) {
          const mt = tokens[m]
          if (mt.lit === '{' || mt.lit === '[' || mt.lit === '(') braceDepth++
          else if (mt.lit === '}' || mt.lit === ']' || mt.lit === ')') braceDepth--
          else if (
            braceDepth === 1 &&
            mt.kind === 'name' &&
            tokens[m + 1]?.lit === ':' &&
            (tokens[m - 1]?.lit === '{' || tokens[m - 1]?.lit === ',')
          ) {
            if (!known.has(mt.lit)) {
              diags.push({
                from: rt.toUtf16(mt.start),
                to: rt.toUtf16(mt.end),
                line: mt.line + 1,
                severity: 'warning',
                code: 'semantic.unknown-option',
                message: `Unknown option "${mt.lit}" for ${spec.iface}`,
              })
            }
          }
        }
        break
      }
    }
  }
  return diags
}

export function semanticDefinition(
  source: string,
  utf16Pos: number,
  activeFile = 'loop.ts',
  bundleFiles: Record<string, string> = {},
): SemanticLocation | null {
  const rt = new RuneText(source)
  const cpPos = rt.fromUtf16(utf16Pos)
  const { tokens } = lex(source)
  const targetTok = tokens.find((t) => t.kind === 'name' && cpPos >= t.start && cpPos <= t.end)
  if (!targetTok) return null
  const ident = targetTok.lit

  // 1. Check ES imports in active file
  const imports = parseImports(source)
  for (const imp of imports) {
    const bound = imp.bindings.find((b) => (b.local || b.orig) === ident)
    if (!bound) continue
    const resolved = resolveRelativeImport(activeFile, imp.spec, bundleFiles).target
    const targetSrc = resolved ? bundleFiles[resolved] : undefined
    if (resolved && targetSrc) {
      const tRt = new RuneText(targetSrc)
      const { tokens: targetToks } = lex(targetSrc)
      for (let i = 0; i < targetToks.length - 1; i++) {
        const cur = targetToks[i]
        const nxt = targetToks[i + 1]
        if ((cur.lit === 'function' || cur.lit === 'const' || cur.lit === 'let' || cur.lit === 'interface' || cur.lit === 'type') && nxt.lit === bound.orig) {
          return {
            file: resolved,
            from: tRt.toUtf16(nxt.start),
            to: tRt.toUtf16(nxt.end),
            line: nxt.line + 1,
            col: nxt.col + 1,
          }
        }
      }
    }
  }

  // 2. Fallback: declaration in current file
  for (let i = 0; i < tokens.length - 1; i++) {
    const cur = tokens[i]
    const nxt = tokens[i + 1]
    if ((cur.lit === 'function' || cur.lit === 'const' || cur.lit === 'let' || cur.lit === 'interface' || cur.lit === 'type') && nxt.lit === ident) {
      return {
        file: activeFile,
        from: rt.toUtf16(nxt.start),
        to: rt.toUtf16(nxt.end),
        line: nxt.line + 1,
        col: nxt.col + 1,
      }
    }
  }
  return null
}

export function semanticReferences(
  ident: string,
  activeFile = 'loop.ts',
  bundleFiles: Record<string, string> = {},
): SemanticLocation[] {
  const files = { ...bundleFiles }
  const out: SemanticLocation[] = []
  for (const file of Object.keys(files).sort()) {
    const src = files[file]
    if (!src) continue
    const rt = new RuneText(src)
    const { tokens } = lex(src)
    for (const tok of tokens) {
      if (tok.kind === 'name' && tok.lit === ident) {
        out.push({
          file: file || activeFile,
          from: rt.toUtf16(tok.start),
          to: rt.toUtf16(tok.end),
          line: tok.line + 1,
          col: tok.col + 1,
        })
      }
    }
  }
  return out
}
