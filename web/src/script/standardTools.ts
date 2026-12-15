import { typescriptLanguage } from '@codemirror/lang-javascript'
import { stringify } from 'yaml'
import type { LoopTestRequest } from '@/api/types'
import { factorySource, makeStandardTool, standardCatalog } from './standardTools.generated'

export type ToolId = keyof typeof standardCatalog.tools
export const ids = Object.keys(standardCatalog.tools) as ToolId[]
export const groups = [...new Set(ids.map(id => standardCatalog.tools[id].group))]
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

export function registration(id: ToolId, options: Options = {}) {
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
    factorySource.trim().split('\n').map(line => '  ' + line).join('\n'),
    '  return makeStandardTool(spec, invoke, options);',
    '})());',
  ].join('\n')
}

export type Registration = { id: string; from: number; to: number; text: string; options?: Options; detached: boolean }

// Edit only whole top-level statements. Never guess offsets inside a factory,
// a template literal or a user-defined function.
export function registrations(source: string) {
  const result: Registration[] = []
  const root = typescriptLanguage.parser.parse(source).topNode
  for (let node = root.firstChild; node; node = node.nextSibling) {
    const call = node.getChild('CallExpression')
    if (node.name !== 'ExpressionStatement' || !call) continue
    const text = source.slice(node.from, node.to)
    const prev = node.prevSibling
    if (prev?.name === 'LineComment' && /^tool\.def\(/.test(text)) {
      const mark = /^\/\/ standard-tool ([\w.]+)$/.exec(source.slice(prev.from, prev.to))
      if (mark && ids.includes(mark[1] as ToolId)) {
        result.push({ id: mark[1], from: prev.from, to: node.to, text: source.slice(prev.from, node.to), detached: true })
      }
      continue
    }
    const match = /^tool\.use\(\s*(['"])([\w.]+)\1\s*(?:,\s*([\s\S]+))?\)\s*;?$/.exec(text)
    if (!match) continue
    let options: Options | undefined
    try {
      const parsed = JSON.parse(match[3] ?? '{}')
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) options = parsed
    } catch { /* hand-written expressions remain read-only */ }
    result.push({ id: match[2], from: node.from, to: node.to, text, options, detached: false })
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
  const op = id === 'memory.write' ? 'store.put' : id.startsWith('memory.') ? 'store.query' : invoke.split('(')[0]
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

// Only statically recoverable selections are used to seed the skills picker.
// Existing skills (including arbitrary script tools) are preserved by checkLabels.
export function declaredStandardNames(sources: string[]): string[] {
  const names = new Set<string>()
  for (const src of sources) {
    for (const { id, options } of registrations(src)) {
      const preset = presets.find(([key]) => id === 'preset.' + key)?.[1]
      for (const key of ids) {
        const spec = standardCatalog.tools[key]
        if (key === id) names.add(spec.name)
        if (!options || (id !== spec.group && !preset?.includes(key))) continue
        const member = key.slice(id.length + 1)
        const { only, exclude } = options
        if (Array.isArray(only) && !only.includes(key) && !only.includes(member)) continue
        if (Array.isArray(exclude) && (exclude.includes(key) || exclude.includes(member))) continue
        names.add(spec.name)
      }
    }
  }
  return [...names]
}
