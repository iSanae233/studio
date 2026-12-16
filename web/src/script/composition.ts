import { typescriptLanguage } from '@codemirror/lang-javascript'
import type { SyntaxNode } from '@lezer/common'
import type { Catalog } from '@/api/types'
import { parseImports } from './project'
import { standardLoopsChatBody, standardLoopsDescriptor, standardLoopsDigest } from './standardLoops.generated'
import {
  editRegistration,
  expandRegistrationIds,
  registration,
  resolveStandardRegistrations,
  type StandardRegistrationsResolution,
  type ToolId,
} from './standardTools'
import { standardCatalog, standardToolsDigest } from './standardTools.generated'

export interface CompositionConfigState {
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

export interface CompositionAnalysis {
  mode: 'chat' | 'custom'
  compatibleLoops: boolean
  compatibleTools: boolean
  packageConflict: boolean
  loopsBinding?: string
  loopBodyRange?: { from: number; to: number }
  chatCall?: ChatCallInfo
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
  configuredPackages?: string[]
  catalogTools?: string[]
  catalogCapabilities?: string[]
}

export type CompositionIntent =
  | { kind: 'add-tool'; id: ToolId; options?: Record<string, unknown> }
  | { kind: 'add-preset'; preset: string; only?: ToolId[]; exclude?: ToolId[] }
  | { kind: 'set-chat-tools'; tools: string[] }
  | { kind: 'remove-from-chat'; toolName: string; removeRegistration?: boolean }
  | { kind: 'set-limits'; maxToolRounds?: number; maxToolCalls?: number }
  | { kind: 'expand-chat' }

export interface TextRangeEdit {
  file: string
  from: number
  to: number
  insert: string
  expectedOld: string
}

export interface ConfigProposal {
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
  const filePart = Object.keys(s.files)
    .sort()
    .map((k) => `${k}\0${s.files[k]}`)
    .join('\0\0')
  return fnv1a(
    [
      s.endpoint,
      s.cellId,
      s.agent,
      s.spawn ? '1' : '0',
      s.entry,
      filePart,
      s.rawDirty ? '1' : '0',
      s.capabilities.join(','),
      s.skills.join(','),
      s.catalogLoopsDigest ?? '',
      s.catalogToolsDigest ?? '',
      String(s.preludeVersion),
    ].join('\u0001'),
  )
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
  return raw.slice(1, -1).replace(/\\(.)/g, '$1')
}

function parseStaticObjectForChat(
  source: string,
  node: SyntaxNode,
): { tools?: string[]; maxToolRounds?: number; maxToolCalls?: number; dynamicFields: string[] } {
  const dynamicFields: string[] = []
  let tools: string[] | undefined
  let maxToolRounds: number | undefined
  let maxToolCalls: number | undefined

  if (node.name !== 'ObjectExpression') {
    return { dynamicFields: ['options'] }
  }
  const seen = new Set<string>()
  for (let ch = node.firstChild; ch; ch = ch.nextSibling) {
    if (ch.name === '{' || ch.name === '}' || ch.name === ',' || ch.name === 'LineComment' || ch.name === 'BlockComment') continue
    if (ch.name !== 'Property') {
      dynamicFields.push('spread')
      continue
    }
    let key: string | null = null
    let val: SyntaxNode | null = null
    let colon = false
    for (let p = ch.firstChild; p; p = p.nextSibling) {
      if (p.name === 'LineComment' || p.name === 'BlockComment') continue
      if (p.name === ':') {
        colon = true
        continue
      }
      if (!colon) {
        if (p.name === 'PropertyDefinition' || p.name === 'PropertyName') key = source.slice(p.from, p.to)
        else if (p.name === 'String') key = unquote(source.slice(p.from, p.to))
        else key = null
      } else {
        val = p
      }
    }
    if (!key || !val || seen.has(key)) {
      dynamicFields.push(key ?? 'computed')
      continue
    }
    seen.add(key)
    if (key === 'tools') {
      if (val.name !== 'ArrayExpression') {
        dynamicFields.push('tools')
      } else {
        const list: string[] = []
        let ok = true
        for (let el = val.firstChild; el; el = el.nextSibling) {
          if (el.name === '[' || el.name === ']' || el.name === ',' || el.name === 'LineComment' || el.name === 'BlockComment') continue
          if (el.name !== 'String') {
            ok = false
            break
          }
          const s = unquote(source.slice(el.from, el.to))
          if (s === null) {
            ok = false
            break
          }
          list.push(s)
        }
        if (ok) tools = list
        else dynamicFields.push('tools')
      }
    } else if (key === 'maxToolRounds' || key === 'maxToolCalls') {
      if (val.name === 'Number') {
        const n = Number(source.slice(val.from, val.to))
        if (Number.isInteger(n)) {
          if (key === 'maxToolRounds') maxToolRounds = n
          else maxToolCalls = n
        } else {
          dynamicFields.push(key)
        }
      } else {
        dynamicFields.push(key)
      }
    }
  }
  return { tools, maxToolRounds, maxToolCalls, dynamicFields }
}

function findChatLoopInEntry(
  source: string,
  bindingName: string,
): { loopBodyRange?: { from: number; to: number }; chatCall?: ChatCallInfo; canExpand: boolean } {
  const root = typescriptLanguage.parser.parse(source).topNode
  const loopFns: SyntaxNode[] = []
  for (let node = root.firstChild; node; node = node.nextSibling) {
    let fnNode: SyntaxNode | null = null
    if (node.name === 'FunctionDeclaration') fnNode = node
    else if (node.name === 'ExportDeclaration') fnNode = node.getChild('FunctionDeclaration')
    if (!fnNode) continue
    const nameNode = fnNode.getChild('VariableDefinition')
    if (nameNode && source.slice(nameNode.from, nameNode.to) === 'loop') {
      loopFns.push(fnNode)
    }
  }
  if (loopFns.length !== 1) return { canExpand: false }
  const fn = loopFns[0]
  const body = fn.getChild('Block')
  if (!body) return { canExpand: false }

  const stmts: SyntaxNode[] = []
  for (let ch = body.firstChild; ch; ch = ch.nextSibling) {
    if (ch.name === '{' || ch.name === '}' || ch.name === 'LineComment' || ch.name === 'BlockComment') continue
    stmts.push(ch)
  }
  if (stmts.length !== 1 || stmts[0].name !== 'ExpressionStatement') {
    return { loopBodyRange: { from: body.from, to: body.to }, canExpand: false }
  }
  const stmt = stmts[0]
  const call = stmt.firstChild
  if (!call || call.name !== 'CallExpression') {
    return { loopBodyRange: { from: body.from, to: body.to }, canExpand: false }
  }
  const callee = call.firstChild
  if (!callee || callee.name !== 'MemberExpression') {
    return { loopBodyRange: { from: body.from, to: body.to }, canExpand: false }
  }
  const calleeText = source.slice(callee.from, callee.to).replace(/\s+/g, '')
  if (calleeText !== `${bindingName}.chat`) {
    return { loopBodyRange: { from: body.from, to: body.to }, canExpand: false }
  }

  const argList = call.getChild('ArgList')
  const args: SyntaxNode[] = []
  if (argList) {
    for (let ch = argList.firstChild; ch; ch = ch.nextSibling) {
      if (ch.name === '(' || ch.name === ')' || ch.name === ',' || ch.name === 'LineComment' || ch.name === 'BlockComment') continue
      args.push(ch)
    }
  }
  if (args.length > 1) return { loopBodyRange: { from: body.from, to: body.to }, canExpand: false }

  const parsedOpts =
    args.length === 1 ? parseStaticObjectForChat(source, args[0]) : { tools: undefined, maxToolRounds: undefined, maxToolCalls: undefined, dynamicFields: [] }

  const hasCollision = /\b(?:msg|result|_err)\b/.test(source.slice(fn.from, fn.to))
  return {
    loopBodyRange: { from: body.from, to: body.to },
    chatCall: {
      from: call.from,
      to: call.to,
      stmtFrom: stmt.from,
      stmtTo: stmt.to,
      hasArgs: args.length === 1,
      argFrom: args[0]?.from,
      argTo: args[0]?.to,
      ...parsedOpts,
    },
    canExpand: !hasCollision && parsedOpts.dynamicFields.length === 0,
  }
}

export function analyzeComposition(
  files: Record<string, string>,
  entry: string,
  config: CompositionConfigState,
  catalog: Pick<Catalog, 'prelude_version' | 'standard_loops_digest' | 'standard_tools_digest' | 'default_capabilities' | 'tools' | 'capabilities'> | null,
  configuredPackages: readonly string[] = [],
): CompositionAnalysis {
  const entrySrc = files[entry] ?? ''
  const packageConflict = configuredPackages.includes('sandclave:loops/v1')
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

  let loopsBinding: string | undefined
  for (const imp of parseImports(entrySrc)) {
    if (imp.spec !== 'sandclave:loops/v1') continue
    const found = imp.bindings.find((b) => !b.isType && b.kind === 'named' && b.orig === 'loops')
    if (found) {
      loopsBinding = found.local
      break
    }
  }

  const found = loopsBinding ? findChatLoopInEntry(entrySrc, loopsBinding) : { canExpand: false }
  const mode: 'chat' | 'custom' = found.chatCall ? 'chat' : 'custom'

  const effectiveCaps =
    config.capabilities.length > 0 ? config.capabilities : (catalog?.default_capabilities ?? [])
  const hasCaps = effectiveCaps.length > 0

  if (found.chatCall) {
    if (hasCaps && !effectiveCaps.includes('llm.chat')) {
      issues.push({
        code: 'missing-capability',
        capability: 'llm.chat',
        message: 'Chat loop requires the llm.chat capability.',
      })
    }
    const offered = found.chatCall.tools ?? []
    if (offered.length > 0 && hasCaps && !effectiveCaps.includes('tools')) {
      issues.push({
        code: 'missing-capability',
        capability: 'tools',
        message: 'Tool calling requires the tools capability.',
      })
    }
    const registeredNames = new Set(registrations.declaredNames)
    for (const name of offered) {
      if (!registeredNames.has(name) && registrations.dynamicRegistrations.length === 0) {
        issues.push({
          code: 'unregistered-in-chat',
          toolName: name,
          message: `Chat offers "${name}" without a visible registration.`,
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
      if (!offered.includes(regTool.name)) {
        issues.push({
          code: 'registered-not-in-chat',
          toolName: regTool.name,
          message: `${regTool.name} is registered, but this chat won't offer it.`,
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
    for (const dyn of found.chatCall.dynamicFields) {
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

  if (config.skills.length === 0 && offeredToolsCount(found.chatCall) > 0) {
    issues.push({
      code: 'unknown-policy',
      message: 'Empty skills inherits deployment defaults (all or none depending on policy).',
    })
  }

  return {
    mode,
    compatibleLoops,
    compatibleTools,
    packageConflict,
    loopsBinding,
    loopBodyRange: found.loopBodyRange,
    chatCall: found.chatCall,
    canExpand: Boolean(found.canExpand && compatibleLoops),
    registrations,
    issues,
  }
}

function offeredToolsCount(call?: ChatCallInfo): number {
  return call?.tools?.length ?? 0
}

function formatChatOptions(opts: { tools?: string[]; maxToolRounds?: number; maxToolCalls?: number }): string {
  const parts: string[] = []
  if (opts.tools && opts.tools.length > 0) {
    parts.push(`tools: [${opts.tools.map((t) => JSON.stringify(t)).join(', ')}]`)
  }
  if (opts.maxToolRounds !== undefined) {
    parts.push(`maxToolRounds: ${opts.maxToolRounds}`)
  }
  if (opts.maxToolCalls !== undefined) {
    parts.push(`maxToolCalls: ${opts.maxToolCalls}`)
  }
  return parts.length > 0 ? `{ ${parts.join(', ')} }` : ''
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

function planSingleFileTransform(snapshot: CompositionSnapshot, nextEntryText: string, configProposal: ConfigProposal, summaryKeys: string[]): CompositionPlan {
  const curEntry = snapshot.files[snapshot.entry] ?? ''
  return {
    ok: true,
    snapshotDigest: computeCompositionSnapshotDigest(snapshot),
    edits: [
      {
        file: snapshot.entry,
        from: 0,
        to: curEntry.length,
        insert: nextEntryText,
        expectedOld: curEntry,
      },
    ],
    nextFiles: { ...snapshot.files, [snapshot.entry]: nextEntryText },
    configProposal,
    summaryKeys,
  }
}

export function planCompositionEdit(snapshot: CompositionSnapshot, intent: CompositionIntent): CompositionPlan {
  const catalogLike: Pick<Catalog, 'prelude_version' | 'standard_loops_digest' | 'standard_tools_digest' | 'default_capabilities' | 'tools' | 'capabilities'> = {
    prelude_version: snapshot.preludeVersion,
    standard_loops_digest: snapshot.catalogLoopsDigest,
    standard_tools_digest: snapshot.catalogToolsDigest,
    default_capabilities: snapshot.defaultCapabilities,
    tools: snapshot.catalogTools ?? null,
    capabilities: snapshot.catalogCapabilities ?? null,
  }
  const analysis = analyzeComposition(
    snapshot.files,
    snapshot.entry,
    { capabilities: snapshot.capabilities, skills: snapshot.skills, rawDirty: snapshot.rawDirty },
    catalogLike,
    snapshot.configuredPackages ?? [],
  )

  if (!analysis.compatibleLoops && (intent.kind === 'expand-chat' || intent.kind === 'set-chat-tools' || intent.kind === 'set-limits')) {
    return { ok: false, reason: 'Runtime standard loops library is incompatible or missing.' }
  }
  if (!analysis.compatibleTools && (intent.kind === 'add-tool' || intent.kind === 'add-preset')) {
    return { ok: false, reason: 'Runtime standard tools catalog is incompatible or missing.' }
  }

  const entrySrc = snapshot.files[snapshot.entry] ?? ''

  if (intent.kind === 'expand-chat') {
    if (!analysis.canExpand || !analysis.chatCall || !analysis.loopBodyRange || !analysis.loopsBinding) {
      return { ok: false, reason: 'Chat loop cannot be expanded safely; edit manually.' }
    }
    const optsArg = analysis.chatCall.hasArgs && analysis.chatCall.argFrom !== undefined && analysis.chatCall.argTo !== undefined
      ? `, ${entrySrc.slice(analysis.chatCall.argFrom, analysis.chatCall.argTo)}`
      : ''
    const expandedBody = standardLoopsChatBody
      .trimEnd()
      .replaceAll('/*__LOOPS_BINDING__*/', analysis.loopsBinding)
      .replaceAll('/*__LOOPS_OPTS_ARG__*/', optsArg)
      .split('\n')
      .map((line) => (line ? `  ${line}` : line))
      .join('\n')
    const nextEntry =
      entrySrc.slice(0, analysis.loopBodyRange.from) +
      `{\n${expandedBody}\n}` +
      entrySrc.slice(analysis.loopBodyRange.to)
    return planSingleFileTransform(
      snapshot,
      nextEntry,
      { addCapabilities: [], addSkills: [], notes: [] },
      ['compose.plan.expandChat'],
    )
  }

  if (intent.kind === 'add-tool') {
    const spec = standardCatalog.tools[intent.id]
    if (!spec) return { ok: false, reason: `Unknown tool: ${intent.id}` }
    let nextEntry = entrySrc
    const existingReg = analysis.registrations.registrations.find(
      (r) => r.file === snapshot.entry && r.reg.id === intent.id,
    )?.reg
    const regStmt = registration(intent.id, intent.options ?? {})
    if (!existingReg) {
      nextEntry = editRegistration(nextEntry, undefined, regStmt)
    } else if (intent.options) {
      nextEntry = editRegistration(nextEntry, existingReg, regStmt)
    }

    // Re-analyze chat call offsets on updated entry if we have a chat call.
    if (analysis.chatCall && analysis.loopsBinding) {
      const updated = findChatLoopInEntry(nextEntry, analysis.loopsBinding)
      if (updated.chatCall && !updated.chatCall.dynamicFields.includes('tools')) {
        const nextTools = [...new Set([...(updated.chatCall.tools ?? []), spec.name])]
        const optsText = formatChatOptions({
          tools: nextTools,
          maxToolRounds: updated.chatCall.maxToolRounds,
          maxToolCalls: updated.chatCall.maxToolCalls,
        })
        const callInsert = `${analysis.loopsBinding}.chat(${optsText})`
        nextEntry = nextEntry.slice(0, updated.chatCall.from) + callInsert + nextEntry.slice(updated.chatCall.to)
      }
    }

    const baseCaps = snapshot.capabilities.length > 0 ? snapshot.capabilities : snapshot.defaultCapabilities
    const addCaps = ['tools', spec.capability].filter((c, i, arr) => arr.indexOf(c) === i && !baseCaps.includes(c))
    const addSkills = snapshot.skills.length > 0 && !snapshot.skills.includes(spec.name) ? [spec.name] : []
    const notes: string[] = []
    if (snapshot.skills.length === 0) {
      notes.push(`Empty skills inherits deployment policy; adding ${spec.name} explicitly restricts skills to [${spec.name}].`)
    }
    return planSingleFileTransform(
      snapshot,
      nextEntry,
      {
        addCapabilities: addCaps,
        addSkills,
        notes,
        manualYamlPatch: snapshot.rawDirty ? formatManualYamlPatch(addCaps, addSkills) : undefined,
      },
      ['compose.plan.addTool'],
    )
  }

  if (intent.kind === 'add-preset') {
    const presetTools = standardCatalog.presets[intent.preset as keyof typeof standardCatalog.presets] as ToolId[] | undefined
    if (!presetTools) return { ok: false, reason: `Unknown preset: ${intent.preset}` }
    const opts: Record<string, unknown> = {}
    if (intent.only && intent.only.length > 0) opts.only = intent.only
    if (intent.exclude && intent.exclude.length > 0) opts.exclude = intent.exclude
    const effectiveIds = expandRegistrationIds(`preset.${intent.preset}`, opts) ?? []
    if (effectiveIds.length === 0) return { ok: false, reason: 'Selected preset has no tools.' }

    let nextEntry = editRegistration(entrySrc, undefined, registration(`preset.${intent.preset}`, opts))
    if (analysis.chatCall && analysis.loopsBinding) {
      const updated = findChatLoopInEntry(nextEntry, analysis.loopsBinding)
      if (updated.chatCall && !updated.chatCall.dynamicFields.includes('tools')) {
        const addedNames = effectiveIds.map((id) => standardCatalog.tools[id].name)
        const nextTools = [...new Set([...(updated.chatCall.tools ?? []), ...addedNames])]
        const optsText = formatChatOptions({
          tools: nextTools,
          maxToolRounds: updated.chatCall.maxToolRounds,
          maxToolCalls: updated.chatCall.maxToolCalls,
        })
        nextEntry =
          nextEntry.slice(0, updated.chatCall.from) +
          `${analysis.loopsBinding}.chat(${optsText})` +
          nextEntry.slice(updated.chatCall.to)
      }
    }

    const baseCaps = snapshot.capabilities.length > 0 ? snapshot.capabilities : snapshot.defaultCapabilities
    const neededCaps = ['tools', ...effectiveIds.map((id) => standardCatalog.tools[id].capability)]
    const addCaps = neededCaps.filter((c, i, arr) => arr.indexOf(c) === i && !baseCaps.includes(c))
    const neededSkills = effectiveIds.map((id) => standardCatalog.tools[id].name)
    const addSkills = snapshot.skills.length > 0 ? neededSkills.filter((s) => !snapshot.skills.includes(s)) : []
    return planSingleFileTransform(
      snapshot,
      nextEntry,
      {
        addCapabilities: addCaps,
        addSkills,
        notes: [],
        manualYamlPatch: snapshot.rawDirty ? formatManualYamlPatch(addCaps, addSkills) : undefined,
      },
      ['compose.plan.addPreset'],
    )
  }

  if (intent.kind === 'set-chat-tools' || intent.kind === 'remove-from-chat' || intent.kind === 'set-limits') {
    if (!analysis.chatCall || !analysis.loopsBinding) {
      return { ok: false, reason: 'No simple loops.chat() call found in entry.' }
    }
    let nextEntry = entrySrc
    if (intent.kind === 'remove-from-chat' && intent.removeRegistration) {
      const match = analysis.registrations.registrations.find(
        (r) =>
          r.file === snapshot.entry &&
          !r.reg.dynamicOptions &&
          (standardCatalog.tools[r.reg.id as ToolId]?.name === intent.toolName),
      )
      if (match) {
        nextEntry = editRegistration(nextEntry, match.reg, '')
      }
    }
    const updated = findChatLoopInEntry(nextEntry, analysis.loopsBinding)
    if (!updated.chatCall) return { ok: false, reason: 'loops.chat() call changed unexpectedly.' }
    if (intent.kind === 'set-limits' && updated.chatCall.dynamicFields.some((f) => f === 'maxToolRounds' || f === 'maxToolCalls')) {
      return { ok: false, reason: 'Round or call limit comes from code.' }
    }
    const nextTools =
      intent.kind === 'set-chat-tools'
        ? intent.tools
        : intent.kind === 'remove-from-chat'
          ? (updated.chatCall.tools ?? []).filter((t) => t !== intent.toolName)
          : updated.chatCall.tools
    const rounds =
      intent.kind === 'set-limits'
        ? intent.maxToolRounds
        : updated.chatCall.maxToolRounds
    const calls =
      intent.kind === 'set-limits'
        ? intent.maxToolCalls
        : updated.chatCall.maxToolCalls
    if (rounds !== undefined && (!Number.isInteger(rounds) || rounds < standardLoopsDescriptor.bounds.maxToolRounds.min || rounds > standardLoopsDescriptor.bounds.maxToolRounds.max)) {
      return { ok: false, reason: 'maxToolRounds must be an integer between 1 and 8.' }
    }
    if (calls !== undefined && (!Number.isInteger(calls) || calls < standardLoopsDescriptor.bounds.maxToolCalls.min || calls > standardLoopsDescriptor.bounds.maxToolCalls.max)) {
      return { ok: false, reason: 'maxToolCalls must be an integer between 1 and 32.' }
    }
    const optsText = formatChatOptions({
      tools: nextTools,
      maxToolRounds: rounds,
      maxToolCalls: calls,
    })
    nextEntry =
      nextEntry.slice(0, updated.chatCall.from) +
      `${analysis.loopsBinding}.chat(${optsText})` +
      nextEntry.slice(updated.chatCall.to)

    return planSingleFileTransform(
      snapshot,
      nextEntry,
      { addCapabilities: [], addSkills: [], notes: [] },
      ['compose.plan.updateChat'],
    )
  }

  return { ok: false, reason: 'Unsupported edit intent.' }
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
    inverseFiles[edit.file] = cur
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
    capabilities: nextCaps,
    skills: nextSkills,
  }
}
