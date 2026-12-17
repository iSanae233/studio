import { typescriptLanguage } from '@codemirror/lang-javascript'
import type { SyntaxNode } from '@lezer/common'
import { stringify } from 'yaml'
import type { LoopTestRequest } from '@/api/types'
import { factorySource, makeStandardTool, standardCatalog } from './standardTools.generated'

export type ToolId = keyof typeof standardCatalog.tools
export const ids = Object.keys(standardCatalog.tools) as ToolId[]
export const groups = [...new Set(ids.map((id) => standardCatalog.tools[id].group))]
export const presets = Object.entries(standardCatalog.presets)
type Options = Record<string, unknown>

export function configure(id: ToolId, options: Options) {
  const { invoke, ...spec } = standardCatalog.tools[id]
  for (const key of Object.keys(options)) {
    if (!['fixed', 'defaults', 'description', 'requireRevision', 'timeout'].includes(key)) {
      throw new Error('Unknown option: ' + key)
    }
  }
  const opts = structuredClone(options)
  if (opts.timeout !== undefined) opts.defaults = { ...Object(opts.defaults), timeout: opts.timeout }
  return makeStandardTool(structuredClone(spec), () => {}, opts)
}

export function registration(id: string, options: Options = {}) {
  return 'tool.use("' + id + '"' + (Object.keys(options).length ? ', ' + JSON.stringify(options) : '') + ');'
}

// Keep validation and the exact same runtime call inside the definition.
// Only the trusted, bundled catalog supplies code. Options are data.
export function detached(id: ToolId, options: Options = {}) {
  const { invoke, ...spec } = standardCatalog.tools[id]
  const opts = structuredClone(options)
  if (opts.timeout !== undefined) opts.defaults = { ...Object(opts.defaults), timeout: opts.timeout }
  return [
    '// standard-tool ' + id,
    'tool.def((() => {',
    '  const spec = ' + JSON.stringify(spec, null, 2).replaceAll('\n', '\n  ') + ';',
    '  const invoke = (a: any, run?: any) => ' + invoke + ';',
    '  const options = ' + JSON.stringify(opts) + ';',
    factorySource.trim().split('\n').map((line) => '  ' + line).join('\n'),
    '  return makeStandardTool(spec, invoke, options);',
    '})());',
  ].join('\n')
}

export type Registration = {
  id: string
  from: number
  to: number
  text: string
  options?: Options
  detached: boolean
  kind?: 'use' | 'builtin' | 'detached' | 'set' | 'custom'
  dynamicOptions?: boolean
}

function unquoteString(raw: string): string | null {
  if (raw.length < 2) return null
  const q = raw[0]
  if ((q !== '"' && q !== "'") || raw[raw.length - 1] !== q) return null
  if (q === '"') {
    try {
      return JSON.parse(raw) as string
    } catch {
      return null
    }
  }
  let out = ''
  for (let i = 1; i < raw.length - 1; i++) {
    const ch = raw[i]
    if (ch === '\\' && i + 1 < raw.length - 1) {
      const next = raw[++i]
      if (next === 'n') out += '\n'
      else if (next === 'r') out += '\r'
      else if (next === 't') out += '\t'
      else out += next
    } else {
      out += ch
    }
  }
  return out
}

function parseStaticLiteral(source: string, node: SyntaxNode): { ok: true; value: unknown } | { ok: false } {
  switch (node.name) {
    case 'ParenthesizedExpression': {
      const inner = node.firstChild
      let cur = inner
      while (cur && (cur.name === '(' || cur.name === ')' || cur.name === 'LineComment' || cur.name === 'BlockComment')) {
        cur = cur.nextSibling
      }
      return cur ? parseStaticLiteral(source, cur) : { ok: false }
    }
    case 'String': {
      const s = unquoteString(source.slice(node.from, node.to))
      return s === null ? { ok: false } : { ok: true, value: s }
    }
    case 'Number': {
      const n = Number(source.slice(node.from, node.to))
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false }
    }
    case 'UnaryExpression': {
      const txt = source.slice(node.from, node.to).trim()
      if (/^-\s*\d+(?:\.\d+)?$/.test(txt)) {
        const n = Number(txt.replace(/\s+/g, ''))
        return Number.isFinite(n) ? { ok: true, value: n } : { ok: false }
      }
      return { ok: false }
    }
    case 'BooleanLiteral': {
      const txt = source.slice(node.from, node.to)
      if (txt === 'true') return { ok: true, value: true }
      if (txt === 'false') return { ok: true, value: false }
      return { ok: false }
    }
    case 'NullLiteral':
      return { ok: true, value: null }
    case 'ArrayExpression': {
      const arr: unknown[] = []
      for (let ch = node.firstChild; ch; ch = ch.nextSibling) {
        if (ch.name === '[' || ch.name === ']' || ch.name === ',' || ch.name === 'LineComment' || ch.name === 'BlockComment') continue
        if (ch.name === 'SpreadElement') return { ok: false }
        const parsed = parseStaticLiteral(source, ch)
        if (!parsed.ok) return { ok: false }
        arr.push(parsed.value)
      }
      return { ok: true, value: arr }
    }
    case 'ObjectExpression': {
      const obj: Record<string, unknown> = {}
      for (let prop = node.firstChild; prop; prop = prop.nextSibling) {
        if (prop.name === '{' || prop.name === '}' || prop.name === ',' || prop.name === 'LineComment' || prop.name === 'BlockComment') continue
        if (prop.name !== 'Property') return { ok: false }
        let keyName: string | null = null
        let valNode: SyntaxNode | null = null
        let sawColon = false
        for (let ch = prop.firstChild; ch; ch = ch.nextSibling) {
          if (ch.name === 'LineComment' || ch.name === 'BlockComment') continue
          if (ch.name === ':') {
            sawColon = true
            continue
          }
          if (!sawColon) {
            if (ch.name === 'PropertyDefinition' || ch.name === 'PropertyName') {
              keyName = source.slice(ch.from, ch.to)
            } else if (ch.name === 'String') {
              keyName = unquoteString(source.slice(ch.from, ch.to))
            } else {
              return { ok: false }
            }
          } else {
            valNode = ch
          }
        }
        if (!keyName || !valNode || Object.prototype.hasOwnProperty.call(obj, keyName)) return { ok: false }
        const parsed = parseStaticLiteral(source, valNode)
        if (!parsed.ok) return { ok: false }
        obj[keyName] = parsed.value
      }
      return { ok: true, value: obj }
    }
    default:
      return { ok: false }
  }
}

function callArgs(call: SyntaxNode): SyntaxNode[] {
  const argList = call.getChild('ArgList')
  if (!argList) return []
  const args: SyntaxNode[] = []
  for (let ch = argList.firstChild; ch; ch = ch.nextSibling) {
    if (ch.name === '(' || ch.name === ')' || ch.name === ',' || ch.name === 'LineComment' || ch.name === 'BlockComment') continue
    args.push(ch)
  }
  return args
}

function calleePath(source: string, call: SyntaxNode): string {
  const callee = call.firstChild
  if (!callee) return ''
  return source.slice(callee.from, callee.to).replace(/\s+/g, '')
}

function literalToolName(source: string, spec: SyntaxNode): string | null {
  if (spec.name !== 'ObjectExpression') return null
  let name: string | null = null
  for (let prop = spec.firstChild; prop; prop = prop.nextSibling) {
    if (prop.name !== 'Property') {
      if (!['{', '}', ',', 'LineComment', 'BlockComment'].includes(prop.name)) return null
      continue
    }
    const key = prop.firstChild
    const value = prop.lastChild
    if (!key || !value || (key.name !== 'PropertyDefinition' && key.name !== 'String')) return null
    const rawKey = source.slice(key.from, key.to)
    const keyText = key.name === 'String' ? unquoteString(rawKey) : rawKey
    if (keyText === 'name') {
      if (name !== null || value.name !== 'String') return null
      name = unquoteString(source.slice(value.from, value.to))
      if (name === null) return null
    }
  }
  return name
}

// Show declaration sites from literal sets and definitions without editing
// shared bindings or invoking their handlers in Studio.
function inspectToolDeclarations(source: string, call: SyntaxNode): Registration[] | undefined {
  const path = calleePath(source, call)
  const args = callArgs(call)
  if (path !== 'tool.set' && path !== 'tool.def') return undefined
  if (path === 'tool.def' && args[0]?.name === 'CallExpression' && calleePath(source, args[0]) === 'tool.builtin') return undefined
  const makeEntry = (item: SyntaxNode, id: string, kind: 'set' | 'custom', options?: Options, dynamicOptions?: boolean): Registration => ({
    id, kind, from: item.from, to: item.to, text: source.slice(item.from, item.to), detached: false, options, dynamicOptions,
  })
  if (path === 'tool.def') {
    const name = args.length === 1 ? literalToolName(source, args[0]) : null
    return [makeEntry(call, name ?? '', 'custom', undefined, !name)]
  }
  if (args.length !== 1 || args[0].name !== 'ArrayExpression') return [makeEntry(call, '', 'set', undefined, true)]
  const entries: Registration[] = []
  for (let item = args[0].firstChild; item; item = item.nextSibling) {
    if (['[', ']', ',', 'LineComment', 'BlockComment'].includes(item.name)) continue
    if (item.name === 'String') {
      const id = unquoteString(source.slice(item.from, item.to))
      if (id) {
        entries.push(makeEntry(item, id, 'set', {}))
        continue
      }
    }
    if (item.name === 'CallExpression' && calleePath(source, item) === 'tool.builtin') {
      const [idNode, optionsNode] = callArgs(item)
      const id = idNode?.name === 'String' ? unquoteString(source.slice(idNode.from, idNode.to)) : null
      if (id) {
        const parsed = optionsNode ? parseStaticLiteral(source, optionsNode) : { ok: true, value: {} }
        const options = parsed.ok && parsed.value && typeof parsed.value === 'object' && !Array.isArray(parsed.value)
          ? parsed.value as Options : undefined
        entries.push(makeEntry(item, id, 'set', options, !options))
        continue
      }
    }
    const name = literalToolName(source, item)
    entries.push(makeEntry(item, name ?? '', name ? 'custom' : 'set', undefined, !name))
  }
  return entries
}

// Edit only whole top-level statements. Never guess offsets inside a factory,
// a template literal or a user-defined function.
export function registrations(source: string): Registration[] {
  const result: Registration[] = []
  const root = typescriptLanguage.parser.parse(source).topNode
  for (let node = root.firstChild; node; node = node.nextSibling) {
    const declaration = node.name === 'ExportDeclaration' ? node.getChild('VariableDeclaration') : node
    const call = declaration?.getChild('CallExpression')
    if (declaration?.name === 'VariableDeclaration' && call) {
      const declared = calleePath(source, call) === 'tool.set' ? inspectToolDeclarations(source, call) : undefined
      if (declared) result.push(...declared)
      continue
    }
    if (node.name !== 'ExpressionStatement' || !call) continue
    const text = source.slice(node.from, node.to)
    const prev = node.prevSibling
    const callee = calleePath(source, call)
    if (prev?.name === 'LineComment' && callee === 'tool.def') {
      const mark = /^\/\/ standard-tool ([\w.]+)$/.exec(source.slice(prev.from, prev.to))
      if (mark && ids.includes(mark[1] as ToolId)) {
        result.push({
          id: mark[1],
          from: prev.from,
          to: node.to,
          text: source.slice(prev.from, node.to),
          detached: true,
          kind: 'detached',
        })
        continue
      }
    }

    const declared = inspectToolDeclarations(source, call)
    if (declared) {
      result.push(...declared)
      continue
    }

    let targetCall: SyntaxNode | null = null
    let kind: 'use' | 'builtin' | null = null
    if (callee === 'tool.use' || callee === 'tool.builtin') {
      targetCall = call
      kind = callee === 'tool.use' ? 'use' : 'builtin'
    } else if (callee === 'tool.def') {
      const defArgs = callArgs(call)
      if (defArgs.length === 1 && defArgs[0].name === 'CallExpression' && calleePath(source, defArgs[0]) === 'tool.builtin') {
        targetCall = defArgs[0]
        kind = 'builtin'
      }
    }
    if (!targetCall || !kind) continue

    const args = callArgs(targetCall)
    if (args.length === 0 || args.length > 2 || args[0].name !== 'String') continue
    const id = unquoteString(source.slice(args[0].from, args[0].to))
    if (!id || !/^[\w.]+$/.test(id)) continue

    let options: Options | undefined
    let dynamicOptions = false
    if (args.length === 1) {
      options = {}
    } else {
      const parsed = parseStaticLiteral(source, args[1])
      if (parsed.ok && parsed.value && typeof parsed.value === 'object' && !Array.isArray(parsed.value)) {
        options = parsed.value as Options
      } else {
        dynamicOptions = true
      }
    }

    result.push({
      id,
      from: node.from,
      to: node.to,
      text,
      options,
      detached: false,
      kind,
      dynamicOptions,
    })
  }
  return result
}

export function editRegistration(source: string, old: Registration | undefined, replacement: string) {
  if (old) {
    if (source.slice(old.from, old.to) !== old.text) throw new Error('Source changed')
    return source.slice(0, old.from) + replacement + source.slice(old.to)
  }
  const root = typescriptLanguage.parser.parse(source).topNode
  let node = root.firstChild
  while (node && ['LineComment', 'BlockComment', 'ImportDeclaration'].includes(node.name)) node = node.nextSibling
  // Insert before an earlier detached tool's marker, never between the
  // marker and the tool it owns.
  const prev = node?.prevSibling
  const marked = prev?.name === 'LineComment' && source.slice(prev.from, prev.to).startsWith('// standard-tool ')
  const at = marked ? prev.from : node?.from ?? source.length
  return source.slice(0, at) + (at && source[at - 1] !== '\n' ? '\n' : '') + replacement + '\n' + source.slice(at)
}

export function mockToolRequest(id: ToolId, options: Options, args: unknown, mock: unknown): LoopTestRequest {
  const { name, invoke } = standardCatalog.tools[id]
  const op = id === 'http.get' ? 'http.request' : id === 'memory.write' ? 'store.put' : id.startsWith('memory.') ? 'store.query' : invoke.split('(')[0]
  const scenario = {
    messages: [{ text: 'Test standard tool' }],
    ...(id === 'files.delete' ? { tools: { [name]: mock } } : { ops: { [op]: JSON.stringify(mock) } }),
  }
  return {
    yaml: stringify(scenario),
    loop_source: [
      '// af-prelude-version: 2',
      registration(id, options),
      'function loop() {',
      '  while (true) {',
      '    session.inbox();',
      '    const result = tools.run("' + name + '", json.decode(' + JSON.stringify(JSON.stringify(args)) + '));',
      '    session.send(json.encode(result));',
      '  }',
      '}',
    ].join('\n'),
  }
}

export function expandRegistrationIds(id: string, options?: Options): ToolId[] | null {
  if (ids.includes(id as ToolId)) {
    return [id as ToolId]
  }
  const preset = presets.find(([key]) => id === 'preset.' + key)?.[1] as ToolId[] | undefined
  const isGroup = groups.includes(id)
  if (!preset && !isGroup) return []
  if (!options) return null

  const base: ToolId[] = preset
    ? [...preset]
    : ids.filter((key) => standardCatalog.tools[key].group === id)

  const { only, exclude } = options
  if (only !== undefined && !Array.isArray(only)) return null
  if (exclude !== undefined && !Array.isArray(exclude)) return null

  const matchList = (list: unknown[], key: ToolId): boolean => {
    const shortSuffix = isGroup && key.startsWith(id + '.') ? key.slice(id.length + 1) : ''
    return list.some((item) => item === key || (shortSuffix !== '' && item === shortSuffix))
  }

  return base.filter((key) => {
    if (Array.isArray(only) && !matchList(only, key)) return false
    if (Array.isArray(exclude) && matchList(exclude, key)) return false
    return true
  })
}

export interface ResolvedStandardToolEntry {
  id: ToolId
  name: string
  capability: string
  effect: string
  file: string
  registration: Registration
}

export interface StandardRegistrationsResolution {
  registrations: Array<{ file: string; reg: Registration }>
  tools: ResolvedStandardToolEntry[]
  declaredNames: string[]
  capabilities: string[]
  dynamicRegistrations: Array<{ file: string; reg: Registration }>
  collisions: Array<{ name: string; sources: string[] }>
}

export function resolveStandardRegistrations(
  files: Record<string, string>,
  entry: string,
  catalogNativeTools: readonly string[] = [],
): StandardRegistrationsResolution {
  const orderedFiles = [entry, ...Object.keys(files).filter((f) => f !== entry).sort()]
  const allRegs: Array<{ file: string; reg: Registration }> = []
  const toolsByName = new Map<string, ResolvedStandardToolEntry>()
  const nameSources = new Map<string, Set<string>>()
  const customNames = new Set<string>()
  const dynamicRegistrations: Array<{ file: string; reg: Registration }> = []

  const recordSource = (name: string, src: string) => {
    let set = nameSources.get(name)
    if (!set) {
      set = new Set<string>()
      nameSources.set(name, set)
    }
    set.add(src)
  }

  for (const native of catalogNativeTools) {
    recordSource(native, 'native')
  }

  for (const file of orderedFiles) {
    const src = files[file]
    if (typeof src !== 'string') continue
    const regs = registrations(src)
    for (const reg of regs) {
      allRegs.push({ file, reg })
      if (reg.kind === 'custom' && reg.id) {
        customNames.add(reg.id)
        recordSource(reg.id, `${file}:${reg.from}`)
        continue
      }
      if (reg.kind === 'builtin' && reg.text.startsWith('tool.builtin(')) {
        // Standalone tool.builtin(...) returns a spec without registering it unless passed to tool.def.
        continue
      }
      const expanded = expandRegistrationIds(reg.id, reg.options)
      if (expanded === null || !reg.id) {
        dynamicRegistrations.push({ file, reg })
        continue
      }
      for (const tid of expanded) {
        const spec = standardCatalog.tools[tid]
        recordSource(spec.name, `${file}:${reg.from}`)
        toolsByName.set(spec.name, {
          id: tid,
          name: spec.name,
          capability: spec.capability,
          effect: spec.effect,
          file,
          registration: reg,
        })
      }
    }
  }

  const tools = [...toolsByName.values()]
  const declaredNames = [...tools.map((t) => t.name), ...customNames]
  const capabilities = [...new Set(tools.map((t) => t.capability).filter((c) => c !== 'tools'))]
  const collisions: Array<{ name: string; sources: string[] }> = []
  for (const [name, srcs] of nameSources) {
    if (srcs.size > 1) {
      collisions.push({ name, sources: [...srcs] })
    }
  }

  return {
    registrations: allRegs,
    tools,
    declaredNames,
    capabilities,
    dynamicRegistrations,
    collisions,
  }
}

// Seed the skills picker and prevent conflicts with static custom definitions.
export function declaredStandardNames(sources: string[]): string[] {
  const names = new Set<string>()
  for (const src of sources) {
    for (const reg of registrations(src)) {
      if (reg.kind === 'custom') {
        if (reg.id) names.add(reg.id)
        continue
      }
      if (reg.kind === 'builtin' && reg.text.startsWith('tool.builtin(')) continue
      const expanded = expandRegistrationIds(reg.id, reg.options)
      if (!expanded) continue
      for (const tid of expanded) {
        names.add(standardCatalog.tools[tid].name)
      }
    }
  }
  return [...names]
}
