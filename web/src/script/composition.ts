import { typescriptLanguage } from '@codemirror/lang-javascript'
import type { SyntaxNode } from '@lezer/common'
import type { Catalog } from '@/api/types'
import { behaviors, behaviorCaps, matchBehavior, renderCall, validSettings, type BehaviorCall, type BehaviorId, type Settings } from './behaviors'
import { parseImports } from './project'
import { standardLoopsChatBody, standardLoopsDescriptor, standardLoopsDigest, standardLoopsSpecifier } from './standardLoops.generated'
import {
  configure,
  editRegistration,
  expandRegistrationIds,
  registration,
  resolveStandardRegistrations,
  type StandardRegistrationsResolution,
  type ToolId,
} from './standardTools'
import { standardCatalog, standardToolsDigest } from './standardTools.generated'

export interface CompositionConfigState {
  memory?: string
  capabilities: string[]
  skills: string[]
  rawDirty: boolean
}

export interface CompositionIssue {
  code:
    | 'unregistered-in-chat'
    | 'registered-not-in-chat'
    | 'missing-capability'
    | 'missing-skill'
    | 'missing-memory'
    | 'unknown-policy'
    | 'dynamic-option'
    | 'incompatible-loops'
    | 'incompatible-tools'
    | 'package-conflict'
    | 'collision'
  message: string
  capability?: string
  toolName?: string
  line?: number
}

export interface ChatCallInfo {
  from: number
  to: number
  stmtFrom: number
  stmtTo: number
  hasArgs: boolean
  argFrom?: number
  argTo?: number
  tools?: string[]
  maxToolRounds?: number
  maxToolCalls?: number
  dynamicFields: string[]
}

export interface LoopTarget extends ChatCallInfo {
  id: string
  file: string
  line: number
  method: 'chat' | 'turn' | 'assistant' | 'respond' | 'agent' | 'execute'
  history?: number
  binding: string
  canExpand: boolean
  canAddCommand: boolean
  commands?: Array<{ command: string; reply: string }>
}

export interface CompositionAnalysis {
  preset?: BehaviorCall
  targets: LoopTarget[]
  mode: 'chat' | 'custom'
  compatibleLoops: boolean
  compatibleTools: boolean
  packageConflict: boolean
  loopsBinding?: string
  loopBodyRange?: { from: number; to: number }
  chatCall?: LoopTarget
  canExpand: boolean
  registrations: StandardRegistrationsResolution
  issues: CompositionIssue[]
}

export interface CompositionSnapshot {
  endpoint: string
  cellId: string
  agent: string
  spawn: boolean
  entry: string
  files: Record<string, string>
  rawDirty: boolean
  capabilities: string[]
  skills: string[]
  defaultCapabilities: string[]
  catalogLoopsDigest?: string
  catalogToolsDigest?: string
  preludeVersion: number
  configSource?: string
  memory?: string
  configuredPackages?: string[]
  catalogTools?: string[]
  catalogCapabilities?: string[]
}

export type CompositionIntent = { targetId?: string } & (
  | { kind: 'add-command'; command: string; reply: string }
  | { kind: 'edit-command'; command: string; reply: string }
  | { kind: 'remove-command'; command: string }
  | { kind: 'add-tools'; tools: Array<{ id: ToolId; options?: Record<string, unknown> }> }
  | { kind: 'add-tool'; id: ToolId; options?: Record<string, unknown> }
  | { kind: 'add-preset'; preset: string; only?: ToolId[]; exclude?: ToolId[] }
  | { kind: 'set-chat-tools'; tools: string[] }
  | { kind: 'remove-from-chat'; toolName: string; removeRegistration?: boolean }
  | { kind: 'set-behavior'; behavior: BehaviorId; settings?: Settings }
  | { kind: 'set-limits'; history?: number; maxToolRounds?: number; maxToolCalls?: number }
  | { kind: 'customize-reply' }
  | { kind: 'expand-chat' }
)

export interface TextRangeEdit {
  file: string
  from: number
  to: number
  insert: string
  expectedOld: string
}

export interface ConfigProposal {
  memory?: string
  addCapabilities: string[]
  addSkills: string[]
  notes: string[]
  manualYamlPatch?: string
}

export type CompositionPlan =
  | {
      ok: true
      snapshotDigest: string
      edits: TextRangeEdit[]
      nextFiles: Record<string, string>
      configProposal: ConfigProposal
      summaryKeys: string[]
    }
  | { ok: false; reason: string }

export type CompositionApplyResult =
  | {
      ok: true
      files: Record<string, string>
      inverseFiles: Record<string, string>
      memory?: string
    capabilities?: string[]
      skills?: string[]
    }
  | { ok: false; reason: string }

function fnv1a(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

export function computeCompositionSnapshotDigest(s: CompositionSnapshot): string {
  return fnv1a(JSON.stringify([
    s.endpoint, s.cellId, s.agent, s.spawn, s.entry, Object.entries(s.files).sort(([a], [b]) => a.localeCompare(b)),
    s.rawDirty, s.configSource, s.memory, s.capabilities, s.skills, s.defaultCapabilities, s.catalogLoopsDigest, s.catalogToolsDigest,
    s.preludeVersion, s.configuredPackages, s.catalogTools, s.catalogCapabilities,
  ]))
}

function unquote(raw: string): string | null {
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
  // Do not guess the value of an escaped single-quoted literal.
  return raw.includes('\\') ? null : raw.slice(1, -1)
}

type OptionKey = 'history' | 'tools' | 'maxToolRounds' | 'maxToolCalls'
type Range = { from: number; to: number }
interface ParsedTarget extends LoopTarget {
  loopBodyRange?: Range
  values: Partial<Record<OptionKey, Range>>
  optionsAt: number
  optionsPrefix: string
  historyProperty?: Range
  optionsNonempty: boolean
  args: Range
  commandSlot?: {
    canInsert: boolean
    at: number
    param: string
    commands: NonNullable<LoopTarget['commands']>
    ranges: Map<string, { branch: Range; reply: Range }>
  }
  toolsTokens?: Range[]
}

function children(node: SyntaxNode, skip: string[] = []): SyntaxNode[] {
  const out: SyntaxNode[] = []
  for (let n = node.firstChild; n; n = n.nextSibling) {
    if (n.name !== 'LineComment' && n.name !== 'BlockComment' && !skip.includes(n.name)) out.push(n)
  }
  return out
}

function text(source: string, node: Range): string {
  return source.slice(node.from, node.to)
}

function range(node: SyntaxNode): Range {
  return { from: node.from, to: node.to }
}

function parseOptions(source: string, arg: SyntaxNode | undefined, target: ParsedTarget) {
  if (!arg) return
  target.argFrom = arg.from
  target.argTo = arg.to
  const manual = () => {
    target.dynamicFields = ['history', 'tools', 'maxToolRounds', 'maxToolCalls']
    target.tools = target.maxToolRounds = target.maxToolCalls = undefined
  }
  if (arg.name !== 'ObjectExpression') return manual()
  const properties = children(arg, ['{', '}', ','])
  target.optionsNonempty = !!properties.length
  const seen = new Set<string>()
  for (const prop of properties) {
    const [keyNode, colon, value] = children(prop)
    if (prop.name !== 'Property' || !keyNode) return manual()
    const key = keyNode.name === 'String' ? unquote(text(source, keyNode))
      : keyNode.name === 'PropertyDefinition' ? text(source, keyNode) : null
    if (!key || seen.has(key)) return manual()
    seen.add(key)
    if (!(key === 'history' && ['assistant', 'respond'].includes(target.method)) && key !== 'tools' && key !== 'maxToolRounds' && key !== 'maxToolCalls') {
      target.dynamicFields.push(key)
      continue
    }
    if (colon?.name !== ':' || !value) {
      target.dynamicFields.push(key)
      continue
    }
    if (key === 'history') {
      const next = prop.nextSibling
      const prev = prop.prevSibling
      target.historyProperty = {
        from: next?.name !== ',' && prev?.name === ',' ? prev.from : prop.from,
        to: next?.name === ',' ? next.to : prop.to,
      }
    }
    target.values[key] = range(value)
    if (key !== 'tools') {
      const n = Number(text(source, value))
      if (value.name === 'Number' && Number.isInteger(n)) target[key] = n
      else target.dynamicFields.push(key)
      continue
    }
    if (value.name !== 'ArrayExpression') {
      target.dynamicFields.push(key)
      continue
    }
    const names: string[] = []
    const items = children(value, ['[', ']'])
    target.toolsTokens = items.map(range)
    for (const [index, part] of items.entries()) {
      if (index % 2 && part.name === ',') continue
      const name = part.name === 'String' && unquote(text(source, part))?.trim()
      if (!name || names.includes(name)) {
        target.dynamicFields.push(key)
        break
      }
      names.push(name)
    }
    if (!target.dynamicFields.includes(key)) target.tools = names
  }
}

// Return the enclosing scope of a possible local binding. Count declarations
// after a use, too (TDZ/hoisting). Prefer suppressing an uncertain target.
function bindingScope(node: SyntaxNode): SyntaxNode | null {
  let hoisted = false
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === 'ImportDeclaration') return null
    if (parent.name === 'ParamList') return parent.parent
    if (parent.name === 'VariableDeclaration' && parent.getChild('var')) hoisted = true
    if (parent.name === 'FunctionExpression' || parent.name === 'ClassExpression' || parent.name === 'ArrowFunction') return parent
    if (parent.name === 'FunctionDeclaration' && parent.from !== node.parent?.from) return parent
    if (parent.name === 'Block' && (!hoisted || parent.parent?.getChild('ParamList'))) return parent
    if (!hoisted && ['CatchClause', 'ForStatement', 'SwitchBody'].includes(parent.name)) return parent
    if (parent.name === 'Script') return parent
  }
  return null
}

function onlyLoopBody(source: string, root: SyntaxNode): SyntaxNode | undefined {
  const loops = children(root).map(n => n.name === 'ExportDeclaration' ? n.getChild('FunctionDeclaration') : n)
    .filter(n => n?.name === 'FunctionDeclaration' && text(source, n.getChild('VariableDefinition') ?? n) === 'loop')
  const body = loops.length === 1 && loops[0]?.getChild('Block')
  return body && children(body, ['{', '}']).length === 1 ? body : undefined
}

// Keep literal replies at the start of an onText callback editable. Stop at
// the first custom statement. Insertion requires a fully recognized body.
function commandSlot(source: string, call: SyntaxNode, binding: string): ParsedTarget['commandSlot'] {
  const ret = call.parent
  const body = ret?.parent
  const arrow = body?.parent
  const outer = arrow?.parent?.parent
  if (ret?.name !== 'ReturnStatement' || body?.name !== 'Block' || arrow?.name !== 'ArrowFunction' ||
      outer?.name !== 'CallExpression' || !outer.firstChild || text(source, outer.firstChild) !== binding + '.onText') return
  const block = children(body, ['{', '}'])
  const param = arrow.getChild('VariableDefinition') ?? arrow.getChild('ParamList')?.getChild('VariableDefinition')
  if (!param || block.pop()?.from !== ret.from) return
  const nameArg = text(source, param)
  if (![nameArg + '=>', '(' + nameArg + ')=>'].includes(source.slice(arrow.from, body.from).replace(/\s/g, ''))) return
  const arg = call.getChild('ArgList')?.firstChild?.nextSibling
  const needsMessage = call.firstChild && text(source, call.firstChild) === binding + '.respond'
  const directFallback = arg != null && text(source, arg) === (needsMessage ? nameArg : nameArg + '.text') &&
    ret.firstChild?.nextSibling?.from === call.from
  const commands: NonNullable<LoopTarget['commands']> = []
  const ranges = new Map<string, { branch: Range; reply: Range }>()
  for (const branch of block) {
    const condition = branch.getChild('ParenthesizedExpression')?.getChild('BinaryExpression')
    const command = condition?.getChild('String')
    const reply = branch.getChild('ReturnStatement')?.getChild('String')
    if (branch.name !== 'IfStatement' || !command || !reply) break
    const name = unquote(text(source, command))
    if (!name || !/^\/[a-zA-Z0-9_-]+$/.test(name) || ranges.has(name)) break
    if (source.slice(branch.from, command.from).replace(/\s/g, '') !== 'if(' + nameArg + '.text===' ||
        !/^\s*\)\s*return\s*$/.test(source.slice(command.to, reply.from)) ||
        !/^\s*;?$/.test(source.slice(reply.to, branch.to))) break
    const response = unquote(text(source, reply))
    if (response === null) break
    commands.push({ command: name, reply: response })
    ranges.set(name, { branch: range(branch), reply: range(reply) })
  }
  return { canInsert: directFallback && commands.length === block.length, at: ret.from, param: nameArg, commands, ranges }
}

function findTargets(files: Record<string, string>, entry: string, compatible: boolean) {
  let preset: BehaviorCall | undefined
  const targets: ParsedTarget[] = []
  for (const file of [entry, ...Object.keys(files).filter(f => f !== entry).sort()]) {
    const source = files[file]
    if (!source?.includes(standardLoopsSpecifier)) continue
    const imports = parseImports(source)
    const bindings = new Set(imports.filter(i => i.spec === standardLoopsSpecifier && !i.isTypeOnly)
      .flatMap(i => i.bindings.filter(b => b.kind === 'named' && !b.isType && b.orig === 'loops').map(b => b.local)))
    if (!bindings.size) continue
    for (const name of bindings) {
      if (imports.flatMap(i => i.bindings).filter(b => b.local === name).length !== 1) bindings.delete(name)
    }
    const tree = typescriptLanguage.parser.parse(source)
    const shadows: Array<{ name: string; scope: Range }> = []
    const calls: SyntaxNode[] = []
    let invalid = false
    tree.iterate({ enter(n) {
      if (n.type.isError) invalid = true
      if (n.name === 'CallExpression') calls.push(n.node)
      if (n.name === 'VariableDefinition') {
        const name = text(source, n)
        if (!bindings.has(name)) return
        const scope = bindingScope(n.node)
        if (scope) shadows.push({ name, scope })
      }
    } })
    if (invalid) continue
    const loopBody = file === entry ? onlyLoopBody(source, tree.topNode) : undefined
    const ordinal = { chat: 0, turn: 0, assistant: 0, respond: 0, agent: 0, execute: 0 }
    for (const call of calls) {
      const callee = call.firstChild
      const list = call.getChild('ArgList')
      if (!callee || callee.name !== 'MemberExpression' || !list) continue
      const [object, dot, property] = children(callee)
      if (object?.name !== 'VariableName' || dot?.name !== '.' || !property) continue
      const method = text(source, property) as LoopTarget['method']
      const binding = text(source, object)
      if (!bindings.has(binding)) continue
      if (shadows.some(s => s.name === binding && s.scope.from <= call.from && s.scope.to >= call.to)) continue
      if (loopBody && call.parent?.name === 'ExpressionStatement' && call.parent.parent?.from === loopBody.from) {
        preset = matchBehavior(source, call, binding)
        if (preset) break
      }
      if (!Object.hasOwn(ordinal, method)) continue
      const parts = children(list, ['(', ')'])
      const args = parts.filter(n => n.name !== ',')
      const argIndex = ['chat', 'assistant', 'agent'].includes(method) ? 0 : 1
      if (args.some(n => n.name === 'Spread') || args.length < argIndex || args.length > argIndex + 1) continue
      const statement = call.parent!
      const options = args[argIndex]
      const target: ParsedTarget = {
        id: JSON.stringify([file, method, ordinal[method]++]), file, binding, method,
        line: source.slice(0, call.from).split('\n').length,
        ...range(call), stmtFrom: statement.from, stmtTo: statement.to, hasArgs: !!options,
        args: { from: list.from + 1, to: list.to - 1 },
        optionsAt: list.to - 1,
        optionsPrefix: argIndex === 0 ? '' : parts.at(-1)?.name === ',' ? ' ' : ', ',
        optionsNonempty: false, values: {}, dynamicFields: [], canExpand: false, canAddCommand: false,
      }
      parseOptions(source, options, target)
      if (argIndex === 0 && loopBody && statement.name === 'ExpressionStatement' &&
          statement.parent?.from === loopBody.from && !target.dynamicFields.length &&
          !['msg', 'result', '_err', 'session'].includes(binding) &&
          text(source, callee) === binding + '.' + method && !source.slice(callee.to, list.from).trim()) {
        target.loopBodyRange = range(loopBody)
        target.canExpand = compatible
      }
      if (argIndex === 1) target.commandSlot = commandSlot(source, call, binding)
      target.commands = target.commandSlot?.commands
      target.canAddCommand = compatible && standardLoopsDescriptor.methods.includes('onText') && !!(target.canExpand || target.commandSlot?.canInsert)
      targets.push(target)
    }
  }
  return { targets, preset }
}

export function findPreset(source: string) {
  return findTargets({ entry: source }, 'entry', false).preset
}

export function findLoopCommands(files: Record<string, string>, entry: string) {
  return findTargets(files, entry, false).targets.flatMap(target => target.commands ?? [])
}

export function analyzeComposition(
  files: Record<string, string>,
  entry: string,
  config: CompositionConfigState,
  catalog: Pick<Catalog, 'prelude_version' | 'standard_loops_digest' | 'standard_tools_digest' | 'default_capabilities' | 'tools' | 'capabilities'> | null,
  configuredPackages: readonly string[] = [],
  targetId?: string,
): CompositionAnalysis {
  const packageConflict = configuredPackages.includes(standardLoopsSpecifier)
  const compatibleLoops =
    !packageConflict &&
    !!catalog &&
    catalog.prelude_version === 2 &&
    catalog.standard_loops_digest === standardLoopsDigest
  const compatibleTools =
    !!catalog &&
    catalog.prelude_version === 2 &&
    catalog.standard_tools_digest === standardToolsDigest

  const registrations = resolveStandardRegistrations(files, entry, catalog?.tools ?? [])
  const issues: CompositionIssue[] = []

  if (packageConflict) {
    issues.push({
      code: 'package-conflict',
      message: 'A configured package shadows "sandclave:loops/v1"; loop shortcuts are disabled.',
    })
  }
  if (catalog && !compatibleLoops) {
    issues.push({
      code: 'incompatible-loops',
      message: 'This Runtime and Studio use different standard loop library versions.',
    })
  }
  if (catalog && !compatibleTools) {
    issues.push({
      code: 'incompatible-tools',
      message: 'This Runtime and Studio use different standard tool catalogs.',
    })
  }
  for (const col of registrations.collisions) {
    issues.push({
      code: 'collision',
      toolName: col.name,
      message: `Tool "${col.name}" has conflicting definitions (${col.sources.join(', ')}).`,
    })
  }

  const { targets, preset } = findTargets(files, entry, compatibleLoops)
  const selected = targetId !== undefined ? targets.find(t => t.id === targetId) : targets.length === 1 ? targets[0] : undefined
  const mode = selected ? 'chat' : 'custom'

  const effectiveCaps =
    config.capabilities.length > 0 ? config.capabilities : (catalog?.default_capabilities ?? [])
  const hasCaps = effectiveCaps.length > 0

  if (preset && hasCaps) {
    for (const capability of behaviorCaps(preset.behavior, preset.settings)) {
      if (!effectiveCaps.includes(capability)) issues.push({
        code: 'missing-capability', capability, message: preset.behavior.title + ' requires ' + capability + '.',
      })
    }
  }
  if (selected) {
    if (hasCaps && !effectiveCaps.includes('llm.chat')) {
      issues.push({
        code: 'missing-capability',
        capability: 'llm.chat',
        message: 'Chat loop requires the llm.chat capability.',
      })
    }
    if (hasCaps && ['assistant', 'respond'].includes(selected.method) && !effectiveCaps.includes('memory')) {
      issues.push({ code: 'missing-capability', capability: 'memory', message: 'Conversation history requires memory.' })
    }
    if (!config.rawDirty && config.memory === '' && ['assistant', 'respond'].includes(selected.method)) {
      issues.push({ code: 'missing-memory', message: 'Select a memory profile with a dialogue store in Config.' })
    }
    const offered = selected.tools ?? []
    if (offered.length > 0 && hasCaps && !effectiveCaps.includes('tools')) {
      issues.push({
        code: 'missing-capability',
        capability: 'tools',
        message: 'Tool calling requires the tools capability.',
      })
    }
    const registeredNames = new Set(registrations.declaredNames)
    for (const name of offered) {
      if (!catalog?.tools?.includes(name) && !registeredNames.has(name) && registrations.dynamicRegistrations.length === 0) {
        issues.push({
          code: 'unregistered-in-chat',
          toolName: name,
          message: `This call offers "${name}" without a visible registration.`,
        })
      }
      if (config.skills.length > 0 && !config.skills.includes(name)) {
        issues.push({
          code: 'missing-skill',
          toolName: name,
          message: `Skill "${name}" is not in the explicit skills allow-list.`,
        })
      }
    }
    for (const regTool of registrations.tools) {
      if (!selected.dynamicFields.includes('tools') && !offered.includes(regTool.name)) {
        issues.push({
          code: 'registered-not-in-chat',
          toolName: regTool.name,
          message: `${regTool.name} is registered, but this call won't offer it.`,
        })
      }
      if (hasCaps && regTool.capability !== 'tools' && !effectiveCaps.includes(regTool.capability)) {
        issues.push({
          code: 'missing-capability',
          capability: regTool.capability,
          toolName: regTool.name,
          message: `${regTool.name} needs the ${regTool.capability} capability.`,
        })
      }
    }
    for (const dyn of selected.dynamicFields) {
      issues.push({
        code: 'dynamic-option',
        message: `Option "${dyn}" comes from code and is kept manual.`,
      })
    }
  } else {
    if (hasCaps) {
      for (const regTool of registrations.tools) {
        if (regTool.capability !== 'tools' && !effectiveCaps.includes(regTool.capability)) {
          issues.push({
            code: 'missing-capability',
            capability: regTool.capability,
            toolName: regTool.name,
            message: `${regTool.name} needs the ${regTool.capability} capability.`,
          })
        }
      }
    }
  }

  if (config.skills.length === 0 && offeredToolsCount(selected) > 0) {
    issues.push({
      code: 'unknown-policy',
      message: 'Empty skills inherits deployment defaults (all or none depending on policy).',
    })
  }

  return {
    mode,
    preset,
    compatibleLoops,
    compatibleTools,
    packageConflict,
    targets,
    loopsBinding: selected?.binding,
    loopBodyRange: selected?.loopBodyRange,
    chatCall: selected,
    canExpand: Boolean(selected?.canExpand),
    registrations,
    issues,
  }
}

function offeredToolsCount(call?: ChatCallInfo): number {
  return call?.tools?.length ?? 0
}

function formatManualYamlPatch(addCaps: string[], addSkills: string[]): string | undefined {
  if (addCaps.length === 0 && addSkills.length === 0) return undefined
  const lines: string[] = []
  if (addCaps.length > 0) {
    lines.push('capabilities:')
    for (const c of addCaps) lines.push(`  - ${c}`)
  }
  if (addSkills.length > 0) {
    lines.push('skills:')
    for (const s of addSkills) lines.push(`  - ${s}`)
  }
  return lines.join('\n')
}

function fail(reason: string): CompositionPlan {
  return { ok: false, reason }
}

function indentation(source: string, at: number): string {
  return /^[ \t]*/.exec(source.slice(source.lastIndexOf('\n', at - 1) + 1, at))?.[0] ?? ''
}

// A compact insertion (typically tool.use) can share a file with an options
// edit. Both offsets must refer to the original source, never an intermediate.
function insertion(source: string, updated: string): { at: number; insert: string } {
  let at = source.length
  const size = updated.length - source.length
  while (at > 0 && source[at - 1] === updated[at + size - 1]) at--
  return { at, insert: updated.slice(at, at + size) }
}

export function planCompositionEdit(snapshot: CompositionSnapshot, intent: CompositionIntent): CompositionPlan {
  const analysis = analyzeComposition(snapshot.files, snapshot.entry, snapshot, {
    prelude_version: snapshot.preludeVersion,
    standard_loops_digest: snapshot.catalogLoopsDigest,
    standard_tools_digest: snapshot.catalogToolsDigest,
    default_capabilities: snapshot.defaultCapabilities,
    tools: snapshot.catalogTools ?? null,
    capabilities: snapshot.catalogCapabilities ?? null,
  }, snapshot.configuredPackages, intent.targetId)
  const target = analysis.chatCall as ParsedTarget | undefined
  const switchingPreset = intent.kind === 'set-behavior' && analysis.preset && intent.targetId === undefined
  if (!switchingPreset && !target && (intent.targetId !== undefined || analysis.targets.length)) return fail('Select the call to edit.')
  const register = intent.kind === 'add-tool' || intent.kind === 'add-tools' || intent.kind === 'add-preset'
  if ((!register || target) && !analysis.compatibleLoops) return fail('Runtime standard loops library is incompatible or missing.')
  if ((register || intent.kind === 'set-chat-tools' || intent.kind === 'remove-from-chat') && !analysis.compatibleTools) {
    return fail('Runtime standard tools catalog is incompatible or missing.')
  }
  const entry = snapshot.entry
  const source = snapshot.files[entry]
  if (source === undefined) return fail('Missing entry file.')
  const edits: TextRangeEdit[] = []
  const update = (file: string, from: number, to: number, insert: string) => {
    const expectedOld = snapshot.files[file].slice(from, to)
    if (expectedOld !== insert) edits.push({ file, from, to, expectedOld, insert })
  }
  const proposal: ConfigProposal = { addCapabilities: [], addSkills: [], notes: [] }
  const finish = (): CompositionPlan => {
    if (!edits.length) return fail('No changes to review.')
    const nextFiles = { ...snapshot.files }
    const affected = new Set<string>()
    // Applying in descending order keeps all original UTF-16 ranges valid.
    edits.sort((a, b) => b.from - a.from)
    for (const edit of edits) {
      const before = nextFiles[edit.file]
      if (before.slice(edit.from, edit.to) !== edit.expectedOld) return fail('Overlapping source edits.')
      nextFiles[edit.file] = before.slice(0, edit.from) + edit.insert + before.slice(edit.to)
      affected.add(edit.file)
    }
    for (const file of affected) {
      let invalid = false
      typescriptLanguage.parser.parse(nextFiles[file]).iterate({ enter(node) { if (node.type.isError) invalid = true } })
      if (invalid) return fail('Resolve syntax errors before composing.')
    }
    return {
      ok: true, snapshotDigest: computeCompositionSnapshotDigest(snapshot), edits, nextFiles,
      configProposal: proposal, summaryKeys: ['compose.plan.' + intent.kind],
    }
  }

  if (intent.kind === 'set-behavior') {
    const current = analysis.preset ?? target
    const next = behaviors.find(item => item.id === intent.behavior)
    if (!current || !next || (!analysis.preset && !target?.canExpand)) {
      return fail('Edit the behavior in code to preserve custom options.')
    }
    const settings = intent.settings ?? next.defaults
    if (!validSettings(next, settings)) return fail('Check the behavior settings.')
    const base = snapshot.capabilities.length ? snapshot.capabilities : snapshot.defaultCapabilities
    proposal.addCapabilities = behaviorCaps(next, settings).filter(cap => !base.includes(cap))
    const unavailable = proposal.addCapabilities.find(cap => snapshot.catalogCapabilities?.length && !snapshot.catalogCapabilities.includes(cap))
    if (unavailable) return fail('This Runtime does not offer ' + unavailable + '.')
    if (next.id === 'assistant' && snapshot.memory === '') proposal.memory = 'conversational'
    if (snapshot.rawDirty && (proposal.memory || proposal.addCapabilities.length)) {
      proposal.manualYamlPatch = [
        proposal.addCapabilities.length && formatManualYamlPatch([...base, ...proposal.addCapabilities], []),
        proposal.memory && 'memory: ' + proposal.memory,
      ].filter(Boolean).join('\n')
    }
    // Moving between the three model loops preserves tool options. Replacing
    // an entire preset requires a recognized, comment-free call in loop().
    if (analysis.preset || Object.keys(next.defaults).length) {
      if (!analysis.preset && /\/[/*]/.test(text(source, current))) return fail('Edit the commented call in code.')
      if (['msg', 'result', 'request', 'text', 'session', 'String'].includes(current.binding)) {
        return fail('Use a different import alias before switching behaviors.')
      }
      update(entry, current.from, current.to, renderCall(next, settings, current.binding))
      return finish()
    }
    if (!target) return fail('Select the call to edit.')
    if (target.historyProperty && next.id !== 'assistant') {
      const field = target.historyProperty
      if (/\/[/*]/.test(text(snapshot.files[target.file], field))) return fail('Edit the commented history option in code.')
      update(target.file, field.from, field.to, '')
    }
    const start = target.from + target.binding.length + 1
    update(target.file, start, start + target.method.length, intent.behavior)
    return finish()
  }
  if (intent.kind === 'edit-command' || intent.kind === 'remove-command') {
    const ranges = target?.commandSlot?.ranges.get(intent.command)
    if (!target || !standardLoopsDescriptor.methods.includes('onText') || !ranges) return fail('This command needs a manual edit.')
    if (intent.kind === 'edit-command') {
      if (!intent.reply.trim()) return fail('Enter a reply.')
      update(target.file, ranges.reply.from, ranges.reply.to, JSON.stringify(intent.reply))
    } else {
      const src = snapshot.files[target.file]
      const { from, to } = ranges.branch
      const start = src.lastIndexOf('\n', from - 1) + 1
      const end = src.indexOf('\n', to) + 1
      const ownLine = end > 0 && !src.slice(start, from).trim() && !src.slice(to, end).trim()
      update(target.file, ownLine ? start : from, ownLine ? end : to, '')
    }
    return finish()
  }
  if (intent.kind === 'add-command' || intent.kind === 'customize-reply' || intent.kind === 'expand-chat') {
    if (!target) return fail('This loop needs a manual edit.')
    const allowed = intent.kind === 'add-command' ? target.canAddCommand :
      intent.kind === 'expand-chat' ? target.canExpand : target.canExpand && target.canAddCommand
    if (!allowed) return fail('This loop needs a manual edit.')
    const file = target.file
    const src = snapshot.files[file]
    const indent = indentation(src, target.from)
    const args = text(src, target.args)
    const fallback = target.method === 'assistant' ? 'respond(msg' : target.method === 'agent' ? 'execute(msg.text' : 'turn(msg.text'
    const suffix = (target.hasArgs ? ', ' : '') + args
    if (intent.kind !== 'expand-chat') {
      if (intent.kind === 'add-command' && (!/^\/[a-zA-Z0-9_-]+$/.test(intent.command) || !intent.reply.trim())) {
        return fail('Enter a slash command and a reply.')
      }
      const branch = intent.kind === 'customize-reply'
        ? '// if (msg.text === "/ping") return "pong";'
        : 'if (' + (target.commandSlot?.param ?? 'msg') + '.text === ' + JSON.stringify(intent.command) + ') return ' + JSON.stringify(intent.reply) + ';'
      if (target.commandSlot && intent.kind === 'add-command') {
        const { at, commands } = target.commandSlot
        if (commands.some(c => c.command === intent.command)) return fail('This command already exists.')
        update(file, at, at, branch + '\n' + indentation(src, at))
      } else {
        update(file, target.from, target.to, [
          target.binding + '.onText(msg => {',
          indent + '  ' + branch,
          indent + '  return ' + target.binding + '.' + fallback + suffix + ');',
          indent + '})',
        ].join('\n'))
      }
    } else {
      const expanded = standardLoopsChatBody.trimEnd().split('\n').join('\n' + indent)
        .replace('.turn(msg.text', '.' + fallback)
        .replaceAll('/*__LOOPS_BINDING__*/', () => target.binding)
        .replaceAll('/*__LOOPS_OPTS_ARG__*/', () => suffix)
      const end = src[target.to] === ';' ? target.to + 1 : target.to
      update(file, target.from, end, expanded)
    }
    return finish()
  }

  let names: string[] | undefined
  const additions: ToolId[] = []
  if (register) {
    const statements: string[] = []
    if (intent.kind === 'add-preset') {
      const id = 'preset.' + intent.preset
      const options = { only: intent.only, exclude: intent.exclude }
      const members = expandRegistrationIds(id, options)
      const all = expandRegistrationIds(id, {})
      if (!members?.length || [...(intent.only ?? []), ...(intent.exclude ?? [])].some(k => !all?.includes(k))) {
        return fail('Invalid or empty preset selection.')
      }
      additions.push(...members)
      statements.push(registration(id, options))
    } else {
      for (const item of intent.kind === 'add-tools' ? intent.tools : [intent]) {
        if (!Object.hasOwn(standardCatalog.tools, item.id)) return fail('Unknown standard tool.')
        try {
          configure(item.id, item.options ?? {})
          statements.push(registration(item.id, item.options))
        } catch {
          return fail('Invalid standard tool options.')
        }
        additions.push(item.id)
      }
    }
    const requested = additions.map(id => standardCatalog.tools[id].name)
    if (!requested.length || new Set(requested).size !== requested.length ||
        requested.some(name => analysis.registrations.declaredNames.includes(name) || snapshot.catalogTools?.includes(name))) {
      return fail('Choose tools without conflicting registrations.')
    }
    const edit = insertion(source, editRegistration(source, undefined, statements.join('\n')))
    update(entry, edit.at, edit.at, edit.insert)
    if (target) names = [...new Set([...(target.tools ?? []), ...requested])]
  } else if (intent.kind === 'set-chat-tools') {
    names = intent.tools
  } else if (intent.kind === 'remove-from-chat') {
    if (intent.removeRegistration) return fail('Manage registrations separately to preserve other turns.')
    names = target?.tools?.filter(name => name !== intent.toolName)
  }
  const offered = names?.filter(name => !target?.tools?.includes(name)) ?? []
  if (register || offered.length) {
    const specs = [...additions.map(id => standardCatalog.tools[id]),
      ...analysis.registrations.tools.filter(t => offered.includes(t.name))]
    const base = snapshot.capabilities.length ? snapshot.capabilities : snapshot.defaultCapabilities
    const required = [...(target ? ['llm.chat'] : []), 'tools', ...specs.map(t => t.capability)]
    if (snapshot.catalogCapabilities?.length && required.some(c => !base.includes(c) && !snapshot.catalogCapabilities?.includes(c))) {
      return fail('A required capability is unavailable on this runtime.')
    }
    proposal.addCapabilities = [...new Set(required.filter(c => !base.includes(c)))]
    if (snapshot.skills.length) {
      proposal.addSkills = [...new Set([...offered, ...specs.map(t => t.name)].filter(name => !snapshot.skills.includes(name)))]
    } else {
      proposal.notes.push('Empty skills inherits deployment policy. Check access before running live.')
    }
    if (snapshot.rawDirty) proposal.manualYamlPatch = formatManualYamlPatch(proposal.addCapabilities, proposal.addSkills)
  }
  if (!target) return register ? finish() : fail('No recognized call selected.')

  const file = target.file
  const src = snapshot.files[file]
  const missing: string[] = []
  const patch = (key: OptionKey, value: string) => {
    const existing = target.values[key]
    if (existing) update(file, existing.from, existing.to, value)
    else missing.push(key + ': ' + value)
  }
  if (intent.kind === 'set-limits') {
    if (intent.history !== undefined) {
      if (!['assistant', 'respond'].includes(target.method) || target.dynamicFields.includes('history') ||
          !Number.isInteger(intent.history) || intent.history < 1 || intent.history > 100) return fail('History must be 1–100 turns.')
      patch('history', String(intent.history))
    }
    for (const key of ['maxToolRounds', 'maxToolCalls'] as const) {
      const n = intent[key]
      if (n === undefined) continue
      if (target.dynamicFields.includes(key)) return fail('This limit comes from code.')
      const { min, max } = standardLoopsDescriptor.bounds[key]
      if (!Number.isInteger(n) || n < min || n > max) return fail(key + ' must be an integer between ' + min + ' and ' + max + '.')
      patch(key, String(n))
    }
  }
  if (names) {
    if (target.dynamicFields.includes('tools')) return fail('This tool selection comes from code.')
    if (names.some(n => !n || n !== n.trim()) || names.length !== new Set(names).size) return fail('Invalid or duplicate tool names.')
    const list = target.values.tools
    const literal = (items: string[]) => items.map(n => JSON.stringify(n)).join(', ')
    if (list && target.tools?.every((name, i) => names[i] === name)) {
      // Append after the last literal, leaving trailing commas and comments alone.
      const extra = names.slice(target.tools.length)
      if (extra.length) {
        const last = target.toolsTokens?.[(target.tools.length - 1) * 2]
        const at = last?.to ?? list.from + 1
        update(file, at, at, (last ? ', ' : '') + literal(extra))
      }
    } else if (list && target.tools && target.toolsTokens &&
        JSON.stringify(target.tools.filter(name => names.includes(name))) === JSON.stringify(names)) {
      // Remove only the literal and following comma. Previous commas stay
      // valid as trailing commas and adjacent comments are never consumed.
      for (const [i, token] of target.toolsTokens.entries()) {
        if (!names.includes(target.tools[Math.floor(i / 2)])) update(file, token.from, token.to, '')
      }
    } else {
      if (list && /\/[/*]/.test(text(src, list))) return fail('Edit the commented tool list in code.')
      patch('tools', '[' + literal(names) + ']')
    }
  }
  if (missing.length) {
    const values = missing.join(', ')
    if (target.argFrom === undefined) {
      update(file, target.optionsAt, target.optionsAt, target.optionsPrefix + '{ ' + values + ' }')
    } else {
      const at = target.argFrom + 1
      const spacing = /\s/.test(src[at]) ? '' : ' '
      update(file, at, at, ' ' + values + (target.optionsNonempty ? ',' : '') + spacing)
    }
  }
  return finish()
}

export function applyCompositionEdit(
  currentSnapshot: CompositionSnapshot,
  plan: Extract<CompositionPlan, { ok: true }>,
  applyConfig = false,
): CompositionApplyResult {
  if (computeCompositionSnapshotDigest(currentSnapshot) !== plan.snapshotDigest) {
    return { ok: false, reason: 'stale' }
  }
  const nextFiles = { ...currentSnapshot.files }
  const inverseFiles: Record<string, string> = {}
  for (const edit of plan.edits) {
    const cur = nextFiles[edit.file] ?? ''
    if (cur.slice(edit.from, edit.to) !== edit.expectedOld) {
      return { ok: false, reason: 'stale' }
    }
    inverseFiles[edit.file] ??= cur
    nextFiles[edit.file] = cur.slice(0, edit.from) + edit.insert + cur.slice(edit.to)
  }

  let nextCaps: string[] | undefined
  let nextSkills: string[] | undefined
  if (applyConfig && !currentSnapshot.rawDirty) {
    if (plan.configProposal.addCapabilities.length > 0) {
      const base = currentSnapshot.capabilities.length > 0 ? currentSnapshot.capabilities : currentSnapshot.defaultCapabilities
      nextCaps = [...new Set([...base, ...plan.configProposal.addCapabilities])]
    }
    if (plan.configProposal.addSkills.length > 0) {
      nextSkills = [...new Set([...currentSnapshot.skills, ...plan.configProposal.addSkills])]
    }
  }

  return {
    ok: true,
    files: nextFiles,
    inverseFiles,
    memory: applyConfig && !currentSnapshot.rawDirty ? plan.configProposal.memory : undefined,
    capabilities: nextCaps,
    skills: nextSkills,
  }
}
