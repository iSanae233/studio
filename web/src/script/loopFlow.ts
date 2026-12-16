import { loopCapabilities } from './loopMethods'
import { typescriptLanguage } from '@codemirror/lang-javascript'
import type { SyntaxNode } from '@lezer/common'
import { lookup } from './api'
import { parseImports } from './project'

export type FlowNodeKind = 'entry' | 'decision' | 'op' | 'helper' | 'catch' | 'exit'
export type FlowEdgeKind = 'next' | 'true' | 'false' | 'case' | 'loop' | 'catch'

export interface FlowNode {
  id: string
  kind: FlowNodeKind
  label: string
  subtitle: string
  detail?: string
  file: string
  line: number
  op?: string
  ops?: string[]
  capability?: string
  target?: string
  helperName?: string
  helperFile?: string
  helperLine?: number
  expanded?: boolean
}

export interface FlowEdge {
  from: string
  to: string
  kind: FlowEdgeKind
  label?: string
}

export interface LoopFlowGraph {
  entryFile: string
  entryName: string
  nodes: FlowNode[]
  edges: FlowEdge[]
}

const NOISE_OPS = new Set(['log.debug', 'log.info', 'log.warn', 'log.error'])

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
  'store.get',
  'store.put',
  'store.query',
  'store.delete',
  'files.put',
  'files.meta',
  'files.read',
  'files.grep',
  'files.patch',
  'files.list',
  'files.delete',
  'files.commit',
  'files.checkout',
  'files.scratch.put',
  'files.scratch.meta',
  'files.scratch.read',
  'files.scratch.patch',
  'memory.turns.save',
  'memory.turns.recent',
  'memory.turns.messages',
  'memory.turns.search',
])

interface IndexedFunction {
  name: string
  file: string
  line: number
  src: string
  body: SyntaxNode
  directOps: string[]
  directCalls: string[]
  ops: string[]
  effectful: boolean
}

interface ParsedFile {
  file: string
  src: string
  lines: number[]
  root: SyntaxNode
  loopBindings: Set<string>
}

interface ExtractedCall {
  kind: 'op' | 'helper'
  op?: string
  capability?: string
  target?: string
  helper?: IndexedFunction
  textHandler?: SyntaxNode
  callText: string
  line: number
}

interface PendingEdge {
  from: string
  kind: FlowEdgeKind
  label?: string
}

interface LoopFrame {
  continueTarget: string | null
  pendingContinues: PendingEdge[]
  breakExits: PendingEdge[]
  isOuterInboxLoop: boolean
}

interface BreakFrame {
  breakExits: PendingEdge[]
}

function buildLineStarts(src: string): number[] {
  const starts = [0]
  for (let i = 0; i < src.length; i++) {
    if (src.charCodeAt(i) === 10) starts.push(i + 1)
  }
  return starts
}

function lineAt(starts: number[], offset: number): number {
  let lo = 0
  let hi = starts.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (starts[mid] <= offset) lo = mid + 1
    else hi = mid - 1
  }
  return hi + 1
}

function truncate(s: string, max: number): string {
  const clean = s.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  return clean.slice(0, max - 1) + '…'
}

function unquote(lit: string): string {
  if (
    lit.length >= 2 &&
    ((lit[0] === "'" && lit[lit.length - 1] === "'") ||
      (lit[0] === '"' && lit[lit.length - 1] === '"') ||
      (lit[0] === '`' && lit[lit.length - 1] === '`'))
  ) {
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

function directChildren(node: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = []
  let ch = node.firstChild
  while (ch) {
    out.push(ch)
    ch = ch.nextSibling
  }
  return out
}

function memberPath(node: SyntaxNode, src: string): string {
  if (node.name === 'VariableName') return src.slice(node.from, node.to)
  if (node.name !== 'MemberExpression') return ''
  const kids = directChildren(node)
  if (kids.length < 3) return ''
  const left = memberPath(kids[0], src)
  const prop = kids[kids.length - 1]
  if (!left || (prop.name !== 'PropertyName' && prop.name !== 'VariableName')) return ''
  return `${left}.${src.slice(prop.from, prop.to)}`
}

function extractTargetFromArgList(op: string, argList: SyntaxNode | null, src: string): string | undefined {
  if (!argList || !TARGETED_OPS.has(op)) return undefined
  const args = directChildren(argList).filter((n) => n.name !== '(' && n.name !== ')' && n.name !== ',')
  const first = args[0]
  if (!first) return undefined

  if (first.name === 'String') {
    const val = unquote(src.slice(first.from, first.to)).trim()
    if (!val) return undefined
    if (op === 'agent.request' || op === 'agent.send') {
      return val.startsWith('agent:') ? val.slice('agent:'.length) : val
    }
    if (op === 'http.request' || op === 'http.get' || op === 'http.post') {
      return extractHost(val) || undefined
    }
    return val
  }

  if ((op === 'http.request' || op === 'http.get' || op === 'http.post') && first.name === 'ObjectExpression') {
    for (const prop of directChildren(first)) {
      if (prop.name !== 'Property') continue
      const pkids = directChildren(prop)
      const keyNode = pkids[0]
      const valNode = pkids[pkids.length - 1]
      if (!keyNode || !valNode) continue
      const keyRaw = src.slice(keyNode.from, keyNode.to)
      const key = keyNode.name === 'String' ? unquote(keyRaw) : keyRaw
      if (key === 'url' && valNode.name === 'String') {
        const host = extractHost(unquote(src.slice(valNode.from, valNode.to)).trim())
        if (host) return host
      }
    }
  }
  return undefined
}

function isNestedFunction(name: string): boolean {
  return name === 'FunctionDeclaration' || name === 'FunctionExpression' || name === 'ArrowFunction'
}

function scanCallsForIndex(node: SyntaxNode, src: string, directOps: Set<string>, directCalls: Set<string>) {
  const visit = (cur: SyntaxNode, isRoot: boolean) => {
    if (!isRoot && isNestedFunction(cur.name)) {
      // Still scan nested closures inside a helper for transitive host ops
    }
    if (cur.name === 'CallExpression') {
      const kids = directChildren(cur)
      const callee = kids[0]
      if (callee) {
        if (callee.name === 'MemberExpression') {
          const path = memberPath(callee, src)
          if (path) {
            const entry = lookup(path)
            if (entry && entry.kind === 'function') directOps.add(path)
          }
        } else if (callee.name === 'VariableName') {
          const fnName = src.slice(callee.from, callee.to)
          if (fnName) directCalls.add(fnName)
        }
      }
    }
    let ch = cur.firstChild
    while (ch) {
      visit(ch, false)
      ch = ch.nextSibling
    }
  }
  visit(node, true)
}

function indexFunctions(parsedFiles: ParsedFile[]): Map<string, IndexedFunction> {
  const fnMap = new Map<string, IndexedFunction>()

  const registerFn = (name: string, file: ParsedFile, offset: number, body: SyntaxNode | null) => {
    if (!name || !body) return
    const directOps = new Set<string>()
    const directCalls = new Set<string>()
    scanCallsForIndex(body, file.src, directOps, directCalls)
    fnMap.set(name, {
      name,
      file: file.file,
      line: lineAt(file.lines, offset),
      src: file.src,
      body,
      directOps: [...directOps],
      directCalls: [...directCalls],
      ops: [],
      effectful: false,
    })
  }

  for (const pf of parsedFiles) {
    for (const top of directChildren(pf.root)) {
      const decl = top.name === 'ExportDeclaration'
        ? directChildren(top).find((c) => c.name === 'FunctionDeclaration' || c.name === 'VariableDeclaration') ?? null
        : top
      if (!decl) continue

      if (decl.name === 'FunctionDeclaration') {
        const kids = directChildren(decl)
        const nameNode = kids.find((c) => c.name === 'VariableDefinition')
        const body = kids.find((c) => c.name === 'Block') ?? null
        if (nameNode && body) {
          registerFn(pf.src.slice(nameNode.from, nameNode.to), pf, decl.from, body)
        }
      } else if (decl.name === 'VariableDeclaration') {
        const kids = directChildren(decl)
        for (let i = 0; i < kids.length; i++) {
          if (kids[i].name !== 'VariableDefinition') continue
          const fnName = pf.src.slice(kids[i].from, kids[i].to)
          const rhs = kids.slice(i + 1).find((c) => c.name === 'ArrowFunction' || c.name === 'FunctionExpression')
          if (!rhs) continue
          const rkids = directChildren(rhs)
          let body = rkids.find((c) => c.name === 'Block') ?? null
          if (!body && rhs.name === 'ArrowFunction') {
            const arrowIdx = rkids.findIndex((c) => c.name === 'Arrow')
            if (arrowIdx >= 0 && arrowIdx + 1 < rkids.length) body = rkids[arrowIdx + 1]
          }
          registerFn(fnName, pf, decl.from, body)
        }
      }
    }
  }

  // Compute transitive ops up to depth 4.
  const resolveOps = (fn: IndexedFunction, depth: number, visiting: Set<string>): string[] => {
    if (depth > 4 || visiting.has(fn.name)) return fn.directOps
    visiting.add(fn.name)
    const set = new Set<string>(fn.directOps)
    for (const calleeName of fn.directCalls) {
      const target = fnMap.get(calleeName)
      if (!target) continue
      for (const op of resolveOps(target, depth + 1, visiting)) set.add(op)
    }
    visiting.delete(fn.name)
    return [...set]
  }

  for (const fn of fnMap.values()) {
    fn.ops = resolveOps(fn, 0, new Set())
    fn.effectful = fn.ops.some((op) => !NOISE_OPS.has(op))
  }

  return fnMap
}

function isNonExecutableTopLevel(name: string): boolean {
  return (
    name === 'FunctionDeclaration' ||
    name === 'InterfaceDeclaration' ||
    name === 'TypeAliasDeclaration' ||
    name === 'ImportDeclaration' ||
    name === 'LineComment' ||
    name === 'BlockComment' ||
    name === 'ExportDeclaration'
  )
}

function stripParens(expr: SyntaxNode): SyntaxNode {
  if (expr.name === 'ParenthesizedExpression') {
    const inner = directChildren(expr).find((c) => c.name !== '(' && c.name !== ')')
    if (inner) return stripParens(inner)
  }
  return expr
}

function isTrivialTrueExpr(node: SyntaxNode, src: string): boolean {
  const inner = stripParens(node)
  const text = src.slice(inner.from, inner.to).trim()
  return text === 'true' || text === '1'
}

/**
 * Extracts a control-flow graph (CFG) from a Sandclave TypeScript loop bundle
 * using Lezer's TypeScript parser.
 */
export function extractLoopFlow(
  files: Record<string, string>,
  entryFile: string,
  opts?: { expandedHelpers?: ReadonlySet<string>; maxNodes?: number },
): LoopFlowGraph {
  const names = Object.keys(files).sort((a, b) => {
    if (a === entryFile) return -1
    if (b === entryFile) return 1
    return a.localeCompare(b)
  })
  if (names.length === 0) {
    return { entryFile, entryName: 'loop', nodes: [], edges: [] }
  }

  const parsedFiles: ParsedFile[] = names.map((file) => {
    const src = files[file] ?? ''
    const tree = typescriptLanguage.parser.parse(src)
    const loopBindings = new Set<string>()
    for (const imp of parseImports(src)) {
      if (imp.spec !== 'sandclave:loops/v1' || imp.isTypeOnly) continue
      for (const b of imp.bindings) {
        if (!b.isType && b.kind === 'named' && b.orig === 'loops') loopBindings.add(b.local)
      }
    }
    return { file, src, lines: buildLineStarts(src), root: tree.topNode, loopBindings }
  })
  const pfByFile = new Map(parsedFiles.map((pf) => [pf.file, pf]))
  const fnIndex = indexFunctions(parsedFiles)

  const loopFn =
    [...fnIndex.values()].find((f) => f.name === 'loop' && f.file === entryFile) ??
    fnIndex.get('loop') ??
    null

  const entryPf = pfByFile.get(entryFile) ?? parsedFiles[0]
  const topExecNodes = directChildren(entryPf.root).filter((c) => !isNonExecutableTopLevel(c.name))

  let entryName = 'loop'
  let rootStmts: SyntaxNode[] = []
  let rootFile = entryPf

  if (loopFn) {
    entryName = loopFn.name
    rootFile = pfByFile.get(loopFn.file) ?? entryPf
    rootStmts = loopFn.body.name === 'Block' ? directChildren(loopFn.body) : [loopFn.body]
  } else if (topExecNodes.length > 0) {
    entryName = entryPf.file
    rootStmts = topExecNodes
  } else {
    const fallbackFn =
      [...fnIndex.values()].find((f) => f.file === entryFile && f.ops.includes('session.inbox')) ??
      [...fnIndex.values()].find((f) => f.file === entryFile) ??
      [...fnIndex.values()][0] ??
      null
    if (fallbackFn) {
      entryName = fallbackFn.name
      rootFile = pfByFile.get(fallbackFn.file) ?? entryPf
      rootStmts = fallbackFn.body.name === 'Block' ? directChildren(fallbackFn.body) : [fallbackFn.body]
    }
  }

  const nodes: FlowNode[] = []
  const edges: FlowEdge[] = []
  const edgeKeys = new Set<string>()
  const maxNodes = opts?.maxNodes ?? 60
  let nodeSeq = 0

  const addFlowNode = (n: Omit<FlowNode, 'id'>): FlowNode | null => {
    if (nodes.length >= maxNodes) return null
    const id = `flow:${++nodeSeq}`
    const created: FlowNode = { id, ...n }
    nodes.push(created)
    return created
  }

  const connect = (pending: PendingEdge[], to: string) => {
    for (const p of pending) {
      const k = `${p.from}|${to}|${p.kind}|${p.label ?? ''}`
      if (edgeKeys.has(k)) continue
      edgeKeys.add(k)
      edges.push({ from: p.from, to, kind: p.kind, label: p.label })
    }
  }

  const loopStack: LoopFrame[] = []
  const breakStack: BreakFrame[] = []
  const callStack = new Set<string>()
  let expandDepth = 0
  let inCatch = false
  let helperReturnExits: PendingEdge[] = []

  const collectExprCalls = (node: SyntaxNode, pf: ParsedFile): ExtractedCall[] => {
    const out: ExtractedCall[] = []
    const walk = (cur: SyntaxNode, isRoot: boolean) => {
      if (!isRoot && isNestedFunction(cur.name)) return
      let ch = cur.firstChild
      while (ch) {
        walk(ch, false)
        ch = ch.nextSibling
      }
      if (cur.name !== 'CallExpression') return
      const kids = directChildren(cur)
      const callee = kids[0]
      const argList = kids.find((c) => c.name === 'ArgList') ?? null
      if (!callee) return
      const line = lineAt(pf.lines, cur.from)

      if (callee.name === 'MemberExpression') {
        const path = memberPath(callee, pf.src)
        if (!path) return
        const [lRoot, lMethod, extra] = path.split('.')
        if (!extra && pf.loopBindings.has(lRoot) && ['chat', 'turn', 'onText', 'assistant', 'agent', 'respond', 'execute', 'plan', 'review', 'evaluate', 'retry', 'events', 'router', 'worker', 'schedule'].includes(lMethod)) {
          const handler = lMethod === 'onText' && argList
            ? argList.getChild('ArrowFunction') ?? argList.getChild('FunctionExpression') : null
          out.push({
            kind: 'op',
            textHandler: handler?.lastChild ?? undefined,
            op: ['turn', 'respond', 'execute', 'plan', 'review', 'evaluate', 'retry'].includes(lMethod) ? 'llm.chat' : 'session.inbox',
            capability: loopCapabilities(lMethod)[0],
            target: lMethod === 'chat' ? 'Chat' : lMethod === 'turn' ? 'Turn' : lMethod,
            callText: pf.src.slice(cur.from, cur.to),
            line,
          })
          return
        }
        const entry = lookup(path)
        if (!entry || entry.kind !== 'function') return
        if (!inCatch && NOISE_OPS.has(path)) return
        out.push({
          kind: 'op',
          op: path,
          capability: entry.capability,
          target: extractTargetFromArgList(path, argList, pf.src),
          callText: pf.src.slice(cur.from, cur.to),
          line,
        })
      } else if (callee.name === 'VariableName') {
        const fnName = pf.src.slice(callee.from, callee.to)
        const fn = fnIndex.get(fnName)
        if (fn && fn.effectful) {
          out.push({
            kind: 'helper',
            helper: fn,
            callText: pf.src.slice(cur.from, cur.to),
            line,
          })
        }
      }
    }
    walk(node, true)
    return out
  }

  const containsInboxCall = (node: SyntaxNode, pf: ParsedFile): boolean => {
    let found = false
    const walk = (cur: SyntaxNode, isRoot: boolean) => {
      if (found || (!isRoot && isNestedFunction(cur.name))) return
      if (cur.name === 'CallExpression') {
        const callee = cur.firstChild
        if (callee && callee.name === 'MemberExpression' && memberPath(callee, pf.src) === 'session.inbox') {
          found = true
          return
        }
      }
      let ch = cur.firstChild
      while (ch) {
        walk(ch, false)
        ch = ch.nextSibling
      }
    }
    walk(node, true)
    return found
  }

  const isSignificant = (node: SyntaxNode, pf: ParsedFile): boolean => {
    let sig = false
    const walk = (cur: SyntaxNode, isRoot: boolean) => {
      if (sig || (!isRoot && isNestedFunction(cur.name))) return
      if (
        cur.name === 'ContinueStatement' ||
        cur.name === 'BreakStatement' ||
        cur.name === 'ReturnStatement' ||
        cur.name === 'ThrowStatement'
      ) {
        sig = true
        return
      }
      if (cur.name === 'CallExpression') {
        const callee = cur.firstChild
        if (callee?.name === 'MemberExpression') {
          const path = memberPath(callee, pf.src)
          const entry = path ? lookup(path) : undefined
          if (entry && entry.kind === 'function' && (inCatch || !NOISE_OPS.has(path))) {
            sig = true
            return
          }
        } else if (callee?.name === 'VariableName') {
          const fn = fnIndex.get(pf.src.slice(callee.from, callee.to))
          if (fn?.effectful) {
            sig = true
            return
          }
        }
      }
      let ch = cur.firstChild
      while (ch) {
        walk(ch, false)
        ch = ch.nextSibling
      }
    }
    walk(node, true)
    return sig
  }

  const emitCall = (call: ExtractedCall, pf: ParsedFile, incoming: PendingEdge[]): PendingEdge[] => {
    if (call.kind === 'op' && call.op) {
      const isInbox = call.op === 'session.inbox'
      const label = isInbox
        ? call.target && call.target !== 'Chat' ? 'loops.' + call.target + '()' : 'session.inbox()'
        : call.target
          ? `${call.op}(${truncate(call.target, 14)})`
          : `${call.op}()`
      const created = addFlowNode({
        kind: isInbox ? 'entry' : 'op',
        label,
        subtitle: `${pf.file}:${call.line}`,
        detail: truncate(call.callText, 80),
        file: pf.file,
        line: call.line,
        op: call.op,
        ops: [call.op],
        capability: call.capability,
        target: call.target,
      })
      if (!created) return incoming
      connect(incoming, created.id)
      if (call.textHandler) {
        // The handler's returns feed the wrapper's single send. An early
        // command return bypasses later model calls, just as it does in the VM.
        const savedReturns = helperReturnExits
        helperReturnExits = []
        expandDepth++
        const start: PendingEdge[] = [{ from: created.id, kind: 'next' }]
        if (call.textHandler.name === 'Block') {
          walkStatement(call.textHandler, pf, start)
        } else {
          let exits = start
          for (const c of collectExprCalls(call.textHandler, pf)) exits = emitCall(c, pf, exits)
          helperReturnExits = exits
        }
        const replies = helperReturnExits
        helperReturnExits = savedReturns
        expandDepth--
        if (replies.length) {
          const send = addFlowNode({
            kind: 'op', label: 'session.send()', subtitle: 'loops.onText',
            file: pf.file, line: call.line, op: 'session.send', ops: ['session.send'],
          })
          if (send) {
            connect(replies, send.id)
            connect([{ from: send.id, kind: 'loop', label: 'next turn' }], created.id)
          }
        }
        return []
      }
      if (isInbox && loopStack.length > 0) {
        const frame = loopStack[loopStack.length - 1]
        if (frame.isOuterInboxLoop && frame.continueTarget === null) {
          frame.continueTarget = created.id
          if (frame.pendingContinues.length > 0) {
            connect(
              frame.pendingContinues.map((p) => ({
                ...p,
                kind: 'loop',
                label: p.label ? `${p.label} · continue` : 'continue',
              })),
              created.id,
            )
            frame.pendingContinues = []
          }
        }
      }
      return [{ from: created.id, kind: 'next' }]
    }

    if (call.kind === 'helper' && call.helper) {
      const fn = call.helper
      const shouldExpand =
        Boolean(opts?.expandedHelpers?.has(fn.name)) &&
        expandDepth < 1 &&
        !callStack.has(fn.name)

      if (shouldExpand) {
        const header = addFlowNode({
          kind: 'helper',
          label: `${fn.name}()`,
          subtitle: `${fn.file}:${fn.line}`,
          detail: `${fn.file}:${fn.line} — ${fn.ops.join(', ')}`,
          file: pf.file,
          line: call.line,
          ops: fn.ops,
          helperName: fn.name,
          helperFile: fn.file,
          helperLine: fn.line,
          expanded: true,
        })
        if (!header) return incoming
        connect(incoming, header.id)

        const helperPf = pfByFile.get(fn.file) ?? pf
        const prevDepth = expandDepth
        const prevReturns = helperReturnExits
        expandDepth = prevDepth + 1
        callStack.add(fn.name)
        helperReturnExits = []

        const stmts = fn.body.name === 'Block' ? directChildren(fn.body) : [fn.body]
        const bodyExits = walkStatements(stmts, helperPf, [{ from: header.id, kind: 'next' }])
        const allExits = [...(bodyExits ?? []), ...helperReturnExits]

        callStack.delete(fn.name)
        helperReturnExits = prevReturns
        expandDepth = prevDepth
        return allExits
      }

      const created = addFlowNode({
        kind: 'helper',
        label: truncate(call.callText, 28),
        subtitle: `${fn.file} · ${fn.ops.slice(0, 2).join(', ')}`,
        detail: `${fn.file}:${fn.line} — ${fn.ops.join(', ')}`,
        file: pf.file,
        line: call.line,
        ops: fn.ops,
        helperName: fn.name,
        helperFile: fn.file,
        helperLine: fn.line,
        expanded: false,
      })
      if (!created) return incoming
      connect(incoming, created.id)
      return [{ from: created.id, kind: 'next' }]
    }

    return incoming
  }

  const walkStatements = (stmts: SyntaxNode[], pf: ParsedFile, incoming: PendingEdge[]): PendingEdge[] | null => {
    let cur: PendingEdge[] | null = incoming
    for (const stmt of stmts) {
      if (cur === null || nodes.length >= maxNodes) break
      cur = walkStatement(stmt, pf, cur)
    }
    return cur
  }

  const walkStatement = (stmt: SyntaxNode, pf: ParsedFile, incoming: PendingEdge[]): PendingEdge[] | null => {
    if (nodes.length >= maxNodes) return incoming

    switch (stmt.name) {
      case '{':
      case '}':
      case ';':
      case 'LineComment':
      case 'BlockComment':
        return incoming

      case 'Block':
        return walkStatements(directChildren(stmt), pf, incoming)

      case 'ExpressionStatement':
      case 'VariableDeclaration': {
        const calls = collectExprCalls(stmt, pf)
        let cur = incoming
        for (const c of calls) cur = emitCall(c, pf, cur)
        return cur
      }

      case 'IfStatement': {
        const kids = directChildren(stmt)
        const paren = kids.find((c) => c.name === 'ParenthesizedExpression')
        const elseIdx = kids.findIndex((c) => c.name === 'else')
        const parenIdx = paren ? kids.indexOf(paren) : -1
        const consequent =
          parenIdx >= 0
            ? kids.slice(parenIdx + 1, elseIdx >= 0 ? elseIdx : undefined).find((c) => c.name !== 'LineComment' && c.name !== 'BlockComment')
            : undefined
        const alternate =
          elseIdx >= 0
            ? kids.slice(elseIdx + 1).find((c) => c.name !== 'LineComment' && c.name !== 'BlockComment')
            : undefined

        const condInner = paren ? stripParens(paren) : null
        const condCalls = condInner ? collectExprCalls(condInner, pf) : []
        const thenSig = consequent ? isSignificant(consequent, pf) : false
        const elseSig = alternate ? isSignificant(alternate, pf) : false

        if (condCalls.length === 0 && !thenSig && !elseSig) {
          return incoming
        }

        const condText = condInner ? pf.src.slice(condInner.from, condInner.to).replace(/\s+/g, ' ').trim() : 'if'
        const line = lineAt(pf.lines, stmt.from)
        const condHelper = condCalls.find((c) => c.helper)?.helper
        const condOps = [...new Set(condCalls.flatMap((c) => (c.op ? [c.op] : (c.helper?.ops ?? []))))]

        const dec = addFlowNode({
          kind: 'decision',
          label: truncate(condText, 28),
          subtitle: condHelper ? `${condHelper.file} · ${condHelper.ops.slice(0, 2).join(', ')}` : `if · ${pf.file}:${line}`,
          detail: condText,
          file: pf.file,
          line,
          ops: condOps.length > 0 ? condOps : undefined,
          helperName: condHelper?.name,
          helperFile: condHelper?.file,
          helperLine: condHelper?.line,
        })
        if (!dec) return incoming
        connect(incoming, dec.id)

        const thenExits = consequent
          ? walkStatement(consequent, pf, [{ from: dec.id, kind: 'true', label: 'true' }])
          : [{ from: dec.id, kind: 'true' as const, label: 'true' }]

        const elseExits = alternate
          ? walkStatement(alternate, pf, [{ from: dec.id, kind: 'false', label: 'false' }])
          : [{ from: dec.id, kind: 'false' as const, label: 'false' }]

        if (thenExits === null && elseExits === null) return null
        return [...(thenExits ?? []), ...(elseExits ?? [])]
      }

      case 'SwitchStatement': {
        const kids = directChildren(stmt)
        const paren = kids.find((c) => c.name === 'ParenthesizedExpression')
        const body = kids.find((c) => c.name === 'SwitchBody')
        if (!body) return incoming

        const clauses: { labels: string[]; stmts: SyntaxNode[]; isDefault: boolean }[] = []
        let curClause: { labels: string[]; stmts: SyntaxNode[]; isDefault: boolean } | null = null
        for (const ch of directChildren(body)) {
          if (ch.name === '{' || ch.name === '}') continue
          if (ch.name === 'CaseLabel' || ch.name === 'DefaultLabel') {
            const isDef = ch.name === 'DefaultLabel'
            const rawLbl = isDef ? 'default' : pf.src.slice(ch.from, ch.to).replace(/^case\s+/, '').replace(/:$/, '').trim()
            if (curClause && curClause.stmts.length === 0) {
              curClause.labels.push(rawLbl)
              if (isDef) curClause.isDefault = true
            } else {
              curClause = { labels: [rawLbl], stmts: [], isDefault: isDef }
              clauses.push(curClause)
            }
          } else if (curClause) {
            curClause.stmts.push(ch)
          }
        }

        if (!clauses.some((cl) => cl.stmts.some((s) => isSignificant(s, pf)))) {
          return incoming
        }

        const discInner = paren ? stripParens(paren) : null
        const discText = discInner ? pf.src.slice(discInner.from, discInner.to).replace(/\s+/g, ' ').trim() : 'expr'
        const line = lineAt(pf.lines, stmt.from)
        const dec = addFlowNode({
          kind: 'decision',
          label: truncate(`switch (${discText})`, 28),
          subtitle: `switch · ${pf.file}:${line}`,
          detail: `switch (${discText})`,
          file: pf.file,
          line,
        })
        if (!dec) return incoming
        connect(incoming, dec.id)

        const switchBreakFrame: BreakFrame = { breakExits: [] }
        breakStack.push(switchBreakFrame)
        let fallthrough: PendingEdge[] | null = []
        let hasDefault = false

        for (const cl of clauses) {
          if (cl.isDefault) hasDefault = true
          const label = truncate(cl.labels.join(' | '), 18)
          const entryEdges: PendingEdge[] = [
            ...(fallthrough ?? []),
            { from: dec.id, kind: cl.isDefault ? 'false' : 'case', label },
          ]
          fallthrough = walkStatements(cl.stmts, pf, entryEdges)
        }

        breakStack.pop()
        const out = [
          ...switchBreakFrame.breakExits,
          ...(fallthrough ?? []),
          ...(hasDefault ? [] : [{ from: dec.id, kind: 'false' as const, label: 'default' }]),
        ]
        return out.length > 0 ? out : null
      }

      case 'WhileStatement':
      case 'ForStatement':
      case 'DoStatement': {
        const kids = directChildren(stmt)
        const body = kids[kids.length - 1]
        if (!body || !isSignificant(body, pf)) return incoming

        const paren = kids.find((c) => c.name === 'ParenthesizedExpression')
        const forSpec = kids.find((c) => c.name === 'ForSpec' || c.name === 'ForOfSpec' || c.name === 'ForInSpec')
        const isInfiniteOuter =
          ((stmt.name === 'WhileStatement' && paren && isTrivialTrueExpr(paren, pf.src)) ||
            (forSpec && pf.src.slice(forSpec.from, forSpec.to).replace(/\s+/g, '') === '(;;)')) &&
          containsInboxCall(body, pf)

        if (isInfiniteOuter) {
          const beforeIdx = nodes.length
          const frame: LoopFrame = {
            continueTarget: null,
            pendingContinues: [],
            breakExits: [],
            isOuterInboxLoop: true,
          }
          loopStack.push(frame)
          breakStack.push(frame)

          const bodyExits = walkStatement(body, pf, incoming)
          const fallbackTarget = nodes[beforeIdx]?.id ?? null
          const target = frame.continueTarget ?? fallbackTarget

          if (target) {
            if (frame.pendingContinues.length > 0) {
              connect(
                frame.pendingContinues.map((p) => ({
                  ...p,
                  kind: 'loop',
                  label: p.label ? `${p.label} · continue` : 'continue',
                })),
                target,
              )
            }
            if (bodyExits && bodyExits.length > 0) {
              connect(
                bodyExits.map((p) => ({
                  ...p,
                  kind: 'loop',
                  label: p.label ?? 'next turn',
                })),
                target,
              )
            }
          }

          breakStack.pop()
          loopStack.pop()
          return frame.breakExits
        }

        const headerNode = paren ?? forSpec
        const rawHeader = headerNode ? pf.src.slice(headerNode.from, headerNode.to).replace(/\s+/g, ' ').trim() : 'loop'
        const kw = stmt.name === 'WhileStatement' ? 'while' : stmt.name === 'DoStatement' ? 'do while' : 'for'
        const headerText = `${kw} ${rawHeader}`
        const line = lineAt(pf.lines, stmt.from)

        const loopDec = addFlowNode({
          kind: 'decision',
          label: truncate(headerText, 28),
          subtitle: `loop · ${pf.file}:${line}`,
          detail: headerText,
          file: pf.file,
          line,
        })
        if (!loopDec) return incoming
        connect(incoming, loopDec.id)

        const frame: LoopFrame = {
          continueTarget: loopDec.id,
          pendingContinues: [],
          breakExits: [],
          isOuterInboxLoop: false,
        }
        loopStack.push(frame)
        breakStack.push(frame)

        const bodyExits = walkStatement(body, pf, [{ from: loopDec.id, kind: 'true', label: 'loop' }])
        const backEdges = [...(bodyExits ?? []), ...frame.pendingContinues]
        if (backEdges.length > 0) {
          connect(
            backEdges.map((p) => ({
              ...p,
              kind: 'loop',
              label: p.label && p.label !== 'loop' ? p.label : 'repeat',
            })),
            loopDec.id,
          )
        }

        breakStack.pop()
        loopStack.pop()
        return [{ from: loopDec.id, kind: 'false', label: 'done' }, ...frame.breakExits]
      }

      case 'TryStatement': {
        const kids = directChildren(stmt)
        const tryBlock = kids.find((c) => c.name === 'Block')
        const catchClause = kids.find((c) => c.name === 'CatchClause')
        const finallyClause = kids.find((c) => c.name === 'FinallyClause')

        const beforeIdx = nodes.length
        const tryExits = tryBlock ? walkStatement(tryBlock, pf, incoming) : incoming
        const tryNodes = nodes.slice(beforeIdx)

        let mergedExits: PendingEdge[] = [...(tryExits ?? [])]
        let allTerminated = tryExits === null
        if (catchClause) {
          const cKids = directChildren(catchClause)
          const catchBlock = cKids.find((c) => c.name === 'Block')
          const errVar = cKids.find((c) => c.name === 'VariableDefinition')
          const errName = errVar ? pf.src.slice(errVar.from, errVar.to) : ''

          const prevInCatch = inCatch
          inCatch = true
          if (catchBlock && isSignificant(catchBlock, pf)) {
            const line = lineAt(pf.lines, catchClause.from)
            const catchNode = addFlowNode({
              kind: 'catch',
              label: errName ? `catch (${errName})` : 'catch',
              subtitle: `${pf.file}:${line}`,
              file: pf.file,
              line,
            })
            if (catchNode) {
              const rep =
                [...tryNodes].reverse().find((n) => n.kind === 'op' || n.kind === 'helper') ??
                tryNodes[0] ??
                null
              if (rep) {
                connect([{ from: rep.id, kind: 'catch', label: 'catch' }], catchNode.id)
              } else {
                connect(
                  incoming.map((p) => ({ ...p, kind: 'catch', label: 'catch' })),
                  catchNode.id,
                )
              }
              const catchExits = walkStatement(catchBlock, pf, [{ from: catchNode.id, kind: 'next' }])
              if (catchExits !== null) {
                allTerminated = false
                mergedExits = [...mergedExits, ...catchExits]
              }
            }
          }
          inCatch = prevInCatch
        }

        if (finallyClause) {
          const fBlock = directChildren(finallyClause).find((c) => c.name === 'Block')
          if (fBlock && isSignificant(fBlock, pf)) {
            return walkStatement(fBlock, pf, mergedExits)
          }
        }
        return allTerminated && mergedExits.length === 0 ? null : mergedExits
      }

      case 'ContinueStatement': {
        const frame = loopStack[loopStack.length - 1]
        if (frame) {
          if (frame.continueTarget) {
            connect(
              incoming.map((p) => ({
                ...p,
                kind: 'loop',
                label: p.label ? `${p.label} · continue` : 'continue',
              })),
              frame.continueTarget,
            )
          } else {
            frame.pendingContinues.push(...incoming)
          }
        }
        return null
      }

      case 'BreakStatement': {
        const frame = breakStack[breakStack.length - 1]
        if (frame) {
          frame.breakExits.push(...incoming)
        }
        return null
      }

      case 'ReturnStatement':
      case 'ThrowStatement': {
        const calls = collectExprCalls(stmt, pf)
        let cur = incoming
        for (const c of calls) cur = emitCall(c, pf, cur)

        const isThrow = stmt.name === 'ThrowStatement'
        if (!isThrow && expandDepth > 0) {
          helperReturnExits.push(...cur)
          return null
        }

        if (isThrow || cur.some((p) => Boolean(p.label))) {
          const line = lineAt(pf.lines, stmt.from)
          const exitNode = addFlowNode({
            kind: 'exit',
            label: isThrow ? 'throw' : 'return',
            subtitle: `${pf.file}:${line}`,
            file: pf.file,
            line,
          })
          if (exitNode) connect(cur, exitNode.id)
        }
        return null
      }

      default:
        return incoming
    }
  }

  walkStatements(rootStmts, rootFile, [])

  return {
    entryFile: rootFile.file,
    entryName,
    nodes,
    edges,
  }
}
