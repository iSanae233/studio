import { hasMessage, t as i18n } from '@/i18n'
import type { Local, Model } from './analysis'
import { relativeImportCandidates } from './project'
import {
  children,
  isKnownGlobal,
  leafName,
  lookup,
  stdlibCompletion,
  stdlibModules,
  type ApiEntry,
} from './api'
import { before, isIdentRune, type Position } from './token'

export type CompletionKind = 'function' | 'field' | 'variable' | 'module' | 'snippet'

/** One suggestion for the editor. */
export interface CompletionItem {
  label: string
  kind: CompletionKind
  detail: string
  documentation: string
  /** Text to insert, in LSP snippet syntax; see stripSnippet. */
  insert: string
  /** The prelude entry behind the item, when it is one. */
  entry?: ApiEntry
}

/** The documentation for the symbol at a position. */
export interface Hover {
  line: number
  col: number
  endLine: number
  endCol: number
  markdown: string
  /** The prelude entry the symbol resolves to, when the path is documented. */
  entry?: ApiEntry
}

/** What is being completed at a position. */
export interface CompletionScope {
  /** Code-point offsets of the typed prefix. */
  start: number
  end: number
  /** The identifier already typed before the cursor. */
  prefix: string
  /** The dotted path before the prefix ("session.state"), or "" at the root. */
  path: string
}

function dotStepBefore(src: ArrayLike<string>, idx: number): number {
  if (idx > 0 && src[idx - 1] === '.') {
    return idx >= 2 && src[idx - 2] === '?' ? 2 : 1
  }
  return 0
}

/** Reads the typed prefix and the dotted path before it from the source text. */
export function completionScope(m: Model, line: number, col: number): CompletionScope {
  const src = m.text.chars
  const off = m.text.offset(line, col)
  let start = off
  while (start > 0 && isIdentRune(src[start - 1])) start--

  let path = ''
  const step = dotStepBefore(src, start)
  if (step > 0) {
    const dot = start - step
    let p = dot
    while (p > 0 && isIdentRune(src[p - 1])) p--
    path = m.text.slice(p, dot)
    while (true) {
      const prevStep = dotStepBefore(src, p)
      if (prevStep === 0) break
      let q = p - prevStep
      while (q > 0 && isIdentRune(src[q - 1])) q--
      if (q === p - prevStep) break
      path = m.text.slice(q, p - prevStep) + '.' + path
      p = q
    }
  }
  return { start, end: off, prefix: m.text.slice(start, off), path }
}

const STANDARD_LOOPS_ENTRIES: Record<string, ApiEntry> = {
  chat: {
    path: 'loops.chat',
    kind: 'function',
    signature: '(options?: LoopOptions) => void',
    summary: 'Runs the standard inbox chat loop using sandclave:loops/v1.',
    capability: 'llm.chat',
    insert: 'chat($1)',
  },
  turn: {
    path: 'loops.turn',
    kind: 'function',
    signature: '(input: string | readonly ChatMessage[], options?: LoopOptions) => TurnResult',
    summary: 'Runs a bounded model turn. Text uses the effective agent instructions. An explicit transcript supplies its own context. The caller handles delivery.',
    capability: 'llm.chat',
    insert: 'turn($1)',
  },
  onText: {
    path: 'loops.onText',
    kind: 'function',
    signature: '(handler: (message: UserTextMessage) => string | TurnResult) => void',
    summary: 'Waits for user text and delivers the text or turn result returned by the handler.',
    insert: 'onText(message => {\n  $1\n  return loops.turn(message.text);\n})',
  },
}

function loopsBindingNames(m: Model): Set<string> {
  const names = new Set<string>()
  for (const sym of m.importedSymbols ?? []) {
    if (sym.fromFile === 'package:sandclave:loops/v1') names.add(sym.name)
  }
  return names
}

/**
 * Returns suggestions at a line/column. The prefix is taken from the text
 * before the cursor; after a dot it lists the fields of the prelude
 * namespace named there.
 */
export function complete(m: Model | null | undefined, line: number, col: number): CompletionItem[] {
  if (!m) return []
  if (m.bundleFiles || m.packageFiles || /\b(?:from|import|af-import)\b/.test(m.source)) {
    const lineText = m.text.slice(m.text.starts[line] ?? 0, (m.text.starts[line] ?? 0) + col)
    const impMatch = /(?:\/\/\s*af-import:\s*|from\s+['"]|import\s+['"])([^'"\s]*)$/.exec(lineText)
    if (impMatch) {
      const typed = impMatch[1]
      if (typed.startsWith('.') && m.bundleFiles && m.activeFile) {
        return relativeImportCandidates(m.activeFile, m.bundleFiles)
          .filter((c) => c.spec.startsWith(typed))
          .map((c) => ({
            label: c.spec,
            kind: 'module' as const,
            detail: i18n('script.completion.relativeImport', { file: c.file }),
            documentation: '',
            insert: c.spec,
          }))
      }
      if (!typed.startsWith('.')) {
        const pkgNames = new Set<string>(Object.keys(m.packageFiles ?? {}))
        if (!pkgNames.has('sandclave:loops/v1')) pkgNames.add('sandclave:loops/v1')
        return [...pkgNames]
          .sort()
          .filter((pkg) => pkg.startsWith(typed))
          .map((pkg) => ({
            label: pkg,
            kind: 'module' as const,
            detail: pkg === 'sandclave:loops/v1' ? 'sandclave:loops/v1' : 'package',
            documentation: '',
            insert: pkg,
          }))
      }
    }
  }
  const scope = completionScope(m, line, col)
  const prefix = scope.prefix.toLowerCase()
  const path = scope.path

  // A local variable shadows a prelude namespace of the same name.
  if (path !== '' && localNamed(m, path.split('.')[0], line, col)) return []

  const items: CompletionItem[] = []
  const seen = new Set<string>()
  const add = (it: CompletionItem) => {
    if (it.label === '' || seen.has(it.label)) return
    if (!it.label.toLowerCase().startsWith(prefix)) return
    seen.add(it.label)
    items.push(it)
  }
  const byLabel = (a: CompletionItem, b: CompletionItem) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)

  if (path !== '') {
    const loopsBindings = loopsBindingNames(m)
    if (loopsBindings.has(path)) {
      for (const e of Object.values(STANDARD_LOOPS_ENTRIES)) {
        const item = completionFromEntry(e)
        if (e.path === 'loops.onText') {
          const param = path === 'message' ? 'msg' : 'message'
          item.insert = `onText(${param} => {\n  $1\n  return ${path}.turn(${param}.text);\n})`
        }
        add(item)
      }
      return items.sort(byLabel)
    }
    for (const e of children(path)) add(completionFromEntry(e))
    return items.sort(byLabel)
  }

  const pos: Position = { line, col }
  for (const l of m.locals) {
    if (before(pos, l.decl) || !inScope(l, line, col)) continue
    add({
      label: l.name,
      kind: 'variable',
      detail: i18n(localKindKey[l.kind] ?? 'script.hover.localVariable'),
      documentation: '',
      insert: l.name,
    })
  }
  for (const sym of [...(m.importedSymbols ?? []), ...(m.siblingSymbols ?? [])]) {
    add({
      label: sym.name,
      kind: sym.kind === 'function' ? 'function' : 'variable',
      detail: `${sym.detail} (${i18n('script.completion.imported', { file: sym.fromFile })})`,
      documentation: '',
      insert: sym.kind === 'function' ? `${sym.name}($1)` : sym.name,
    })
  }
  for (const e of children('')) add(completionFromEntry(e))
  for (const name of stdlibCompletion()) {
    add({
      label: name,
      kind: stdlibModules.has(name) ? 'module' : 'function',
      detail: i18n('script.completion.stdlib'),
      documentation: '',
      insert: name,
    })
  }
  for (const name of m.globals) {
    add({ label: name, kind: 'function', detail: i18n('script.completion.chunkFunction'), documentation: '', insert: name })
  }
  return items.sort(byLabel)
}

export function entrySummary(e: Pick<ApiEntry, 'path' | 'summary'>): string {
  const key = 'script.api.' + e.path
  return hasMessage(key) ? i18n(key) : e.summary
}

export function completionFromEntry(e: ApiEntry): CompletionItem {
  const label = leafName(e.path)
  let kind: CompletionKind = 'field'
  if (e.kind === 'function') kind = 'function'
  else if (e.kind === 'table') kind = 'module'
  else if (e.kind === 'variable') kind = 'variable'
  let doc = entrySummary(e)
  if (e.capability) doc += '\n\n' + i18n('script.doc.capability', { capability: e.capability })
  if (e.maintenance) doc += '\n\n' + i18n('script.doc.maintenanceShort')
  return {
    label,
    kind,
    detail: e.signature,
    documentation: doc,
    insert: e.insert || label,
    entry: e,
  }
}

function localNamed(m: Model, name: string, line: number, col: number): boolean {
  return m.locals.some((l) => l.name === name && inScope(l, line, col))
}

function inScope(l: Local, line: number, col: number): boolean {
  const p: Position = { line, col }
  if (before(p, l.start)) return false
  if ((l.end.line !== 0 || l.end.col !== 0) && before(l.end, p)) return false
  return true
}

const localKindKey: Record<Local['kind'], string> = {
  local: 'script.hover.localVariable',
  param: 'script.hover.parameter',
  loop: 'script.hover.loopVariable',
  function: 'script.hover.localFunction',
}

/** Describes the symbol at a line/column. */
export function hoverAtPosition(m: Model | null | undefined, line: number, col: number): Hover | null {
  if (!m) return null
  const tokens = m.tokens
  let idx = -1
  let lastOnLine = -1
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.kind === 'eof') break
    if (t.line === line && t.col <= col && col < t.endCol) {
      idx = i
      break
    }
    if (t.line < line && t.endLine === line && col < t.endCol) {
      idx = i
      break
    }
    if (t.endLine === line && t.endCol <= col) {
      lastOnLine = i
      continue
    }
    if (t.line > line) break
  }
  if (idx < 0) idx = lastOnLine
  if (idx < 0 || tokens[idx].kind !== 'name') return null

  let start = idx
  while (
    start >= 2 &&
    (tokens[start - 1].lit === '.' || tokens[start - 1].lit === '?.') &&
    (tokens[start - 2].kind === 'name' || tokens[start - 2].kind === 'keyword')
  ) {
    start -= 2
  }
  let end = idx
  while (
    end + 2 < tokens.length &&
    (tokens[end + 1].lit === '.' || tokens[end + 1].lit === '?.') &&
    tokens[end + 2].kind === 'name'
  ) {
    end += 2
  }
  const parts: string[] = []
  for (let i = start; i <= end; i += 2) parts.push(tokens[i].lit)
  const path = parts.join('.')
  const root = parts[0]

  const range = {
    line: tokens[start].line,
    col: tokens[start].col,
    endLine: tokens[end].endLine,
    endCol: tokens[end].endCol,
  }

  const local = m.locals.find((l) => l.name === root && inScope(l, line, col))
  if (local) {
    return {
      ...range,
      markdown: `**${local.name}**\n\n${i18n('script.hover.declaredAt', { kind: i18n(localKindKey[local.kind] ?? 'script.hover.localVariable'), line: local.decl.line + 1 })}`,
    }
  }
  const entry = lookup(path)
  if (entry) return { ...range, markdown: entryMarkdown(entry), entry }
  const rootEntry = lookup(root)
  if (rootEntry) return { ...range, markdown: `**${parts.join('.')}**\n\n${entrySummary(rootEntry)}` }
  if (m.globals.has(root)) {
    const loopsBindings = loopsBindingNames(m)
    if (parts.length === 2 && loopsBindings.has(root)) {
      const loopEntry = STANDARD_LOOPS_ENTRIES[parts[1]]
      if (loopEntry) {
        return { ...range, markdown: entryMarkdown(loopEntry), entry: loopEntry }
      }
    }
    const imported =
      m.importedSymbols?.find((s) => s.name === root) ??
      m.siblingSymbols?.find((s) => s.name === root)
    if (imported) {
      return {
        ...range,
        markdown: `**${imported.detail}**\n\n${i18n('script.hover.importedFrom', { file: imported.fromFile })}`,
      }
    }
    return { ...range, markdown: `**${root}**\n\n${i18n('script.hover.chunkFunction')}` }
  }
  if (isKnownGlobal(root)) return { ...range, markdown: `**${root}**\n\n${i18n('script.hover.stdlib')}` }
  return null
}

/** The extra hover note for llm.stream (ES6 iterable). */
export function streamNote(): string {
  return i18n('script.doc.streamNote')
}

export function entryMarkdown(e: ApiEntry): string {
  let b = `**${e.signature}**\n\n${entrySummary(e)}`
  if (e.capability) b += '\n\n' + i18n('script.doc.capabilityMarkdown', { capability: e.capability })
  if (e.maintenance) b += `\n\n*${i18n('script.doc.maintenance')}*`
  if (e.path === 'llm.stream') b += '\n\n' + streamNote()
  return b
}

/** Renders hover Markdown as a single plain line. */
export function plainDoc(md: string): string {
  return md
    .replaceAll('\n\n', ' · ')
    .replaceAll('\n', ' ')
    .replaceAll('**', '')
    .replaceAll('`', '')
    .replaceAll('*capability:*', 'capability:')
    .replaceAll('*', '')
    .trim()
}

/**
 * Reduces an LSP snippet to its default text: ${1:name} becomes name, bare
 * tab stops ($0, ${2}) disappear.
 */
export function stripSnippet(s: string): string {
  const rs = Array.from(s)
  let b = ''
  for (let i = 0; i < rs.length; i++) {
    if (rs[i] !== '$') {
      b += rs[i]
      continue
    }
    if (rs[i + 1] === '{') {
      let j = i + 2
      while (j < rs.length && rs[j] !== ':' && rs[j] !== '}') j++
      if (j < rs.length && rs[j] === ':') {
        let k = j + 1
        let depth = 0
        while (k < rs.length) {
          if (rs[k] === '{') {
            depth++
          } else if (rs[k] === '}') {
            if (depth === 0) break
            depth--
          }
          k++
        }
        if (k < rs.length) {
          b += rs.slice(j + 1, k).join('')
          i = k
          continue
        }
      }
      while (j < rs.length && rs[j] !== '}') j++
      i = j
      continue
    }
    if (i + 1 < rs.length && rs[i + 1] >= '0' && rs[i + 1] <= '9') {
      let j = i + 1
      while (j < rs.length && rs[j] >= '0' && rs[j] <= '9') j++
      i = j - 1
      continue
    }
    b += rs[i]
  }
  return b
}
