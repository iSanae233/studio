import { parse, stringify } from 'yaml'
import type { LoopTestRequest, State } from '@/api/types'

export function commandScenarioYaml(command: string, reply: string): string {
  return stringify({ messages: [{ text: command }], expect: [reply] })
}

export interface DraftTestInput {
  agent: string
  isNew?: boolean
  spawn?: boolean
  yaml: string
  loop?: string
  loopFiles?: Record<string, string>
  loopEntry?: string
  instructions?: string
  model?: string
  agentYaml?: string
  savedInstructions?: string
  savedModel?: string
  dirtyPackages?: string[]
  /** Whether the agent has unsaved config edits outside loop/instructions/model. */
  hasUnsavedConfig?: boolean
}

export interface DraftTestSourceInfo {
  mode: 'single' | 'bundle' | 'saved'
  digest: string
  loopSource: 'draft' | 'saved'
  modelSource: 'draft' | 'yaml' | 'saved' | 'default'
  instructionsSource: 'draft' | 'yaml' | 'saved' | 'default'
  mocked: boolean
  warnings: string[]
}

export type DraftTestBuildResult =
  | { ok: true; request: LoopTestRequest; info: DraftTestSourceInfo }
  | { ok: false; blockedReason: string }

function fnv1a(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

export function computeDraftDigest(input: {
  yaml: string
  loop?: string
  loopFiles?: Record<string, string>
  loopEntry?: string
  instructions?: string
  model?: string
  agentYaml?: string
}): string {
  const files = input.loopFiles
    ? Object.keys(input.loopFiles)
        .sort()
        .map((k) => `${k}\0${input.loopFiles![k]}`)
        .join('\0\0')
    : (input.loop ?? '')
  return fnv1a([input.yaml, input.loopEntry ?? '', files, input.instructions ?? '', input.model ?? '', input.agentYaml ?? ''].join('\u0001'))
}

export function supportsDraftLoopTest(runtime: State | null): boolean {
  return runtime !== null
}

export function buildSavedLoopTestRequest(agent: string, yamlText: string): LoopTestRequest {
  let hasAgent = false
  try {
    const doc = parse(yamlText)
    hasAgent = !!(doc && typeof doc === 'object' && !Array.isArray(doc) && typeof (doc as Record<string, unknown>).agent === 'string' && String((doc as Record<string, unknown>).agent).trim())
  } catch {
    hasAgent = false
  }
  return hasAgent ? { yaml: yamlText } : { yaml: yamlText, agent }
}

export function buildDraftLoopTestRequest(input: DraftTestInput): DraftTestBuildResult {
  if (input.spawn) {
    return { ok: false, blockedReason: 'projects.draftTest.blockedSpawn' }
  }
  if (!input.yaml.trim()) {
    return { ok: false, blockedReason: 'projects.draftTest.blockedBlankYaml' }
  }

  let parsed: Record<string, unknown> | null = null
  try {
    const doc = parse(input.yaml)
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      return { ok: false, blockedReason: 'projects.draftTest.blockedInvalidYaml' }
    }
    parsed = doc as Record<string, unknown>
  } catch {
    return { ok: false, blockedReason: 'projects.draftTest.blockedInvalidYaml' }
  }

  const yamlAgent = typeof parsed.agent === 'string' ? parsed.agent.trim() : ''
  if (input.isNew && yamlAgent) {
    return { ok: false, blockedReason: 'projects.draftTest.blockedAgentMismatch' }
  }
  if (yamlAgent && input.agent && yamlAgent !== input.agent) {
    return { ok: false, blockedReason: 'projects.draftTest.blockedAgentMismatch' }
  }
  const yamlLoop = typeof parsed.loop === 'string' ? parsed.loop.trim() : ''
  if (yamlLoop || parsed.loop_source != null || parsed.packages != null) {
    return { ok: false, blockedReason: 'projects.draftTest.blockedYamlLoop' }
  }

  if (input.dirtyPackages && input.dirtyPackages.length > 0) {
    return { ok: false, blockedReason: 'projects.draftTest.blockedDirtyPackage' }
  }

  const bundleKeys = input.loopFiles ? Object.keys(input.loopFiles) : []
  const isBundle = bundleKeys.length > 0
  const warnings: string[] = []
  if (input.hasUnsavedConfig) {
    warnings.push('projects.draftTest.warnUnsavedConfig')
  }

  const req: LoopTestRequest = {
    yaml: input.yaml,
    agent: input.isNew ? undefined : (input.agent || yamlAgent || undefined),
  }

  if (isBundle) {
    const entry = (input.loopEntry ?? '').trim()
    if (!entry || input.loopFiles![entry] === undefined) {
      return { ok: false, blockedReason: 'projects.draftTest.blockedMissingEntry' }
    }
    const allBlank = bundleKeys.every((k) => !input.loopFiles![k].trim())
    if (allBlank || !input.loopFiles![entry].trim()) {
      return { ok: false, blockedReason: 'projects.draftTest.blockedBlankSource' }
    }
    req.loop_files = { ...input.loopFiles }
    req.loop_entry = entry
  } else {
    const src = input.loop ?? ''
    if (!src.trim()) {
      return { ok: false, blockedReason: 'projects.draftTest.blockedBlankSource' }
    }
    req.loop_source = src
  }

  // Match Runtime precedence: nonblank request field > scenario YAML > saved agent > default.
  const yamlInstructions = typeof parsed.instructions === 'string' ? parsed.instructions.trim() : ''
  const yamlModel = typeof parsed.model === 'string' ? parsed.model.trim() : ''
  const draftInstructions = input.instructions?.trim() ?? ''
  const draftModel = input.model?.trim() ?? ''
  const savedInstructions = input.savedInstructions?.trim() ?? ''
  const savedModel = input.savedModel?.trim() ?? ''

  const modelEdited = input.savedModel !== undefined ? draftModel !== savedModel : draftModel !== ''
  const instructionsEdited =
    input.savedInstructions !== undefined ? draftInstructions !== savedInstructions : draftInstructions !== ''

  let modelSource: DraftTestSourceInfo['modelSource'] = 'default'
  if (draftModel && (!yamlModel || modelEdited)) {
    req.model = input.model
    modelSource = input.savedModel !== undefined && !modelEdited ? 'saved' : 'draft'
  } else if (yamlModel) {
    modelSource = 'yaml'
  } else if (!input.isNew && savedModel) {
    modelSource = 'saved'
  }

  let instructionsSource: DraftTestSourceInfo['instructionsSource'] = 'default'
  if (draftInstructions && (!yamlInstructions || instructionsEdited)) {
    req.instructions = input.instructions
    instructionsSource = input.savedInstructions !== undefined && !instructionsEdited ? 'saved' : 'draft'
  } else if (yamlInstructions) {
    instructionsSource = 'yaml'
  } else if (!input.isNew && savedInstructions) {
    instructionsSource = 'saved'
  }

  const digest = computeDraftDigest(input)
  return {
    ok: true,
    request: req,
    info: {
      mode: isBundle ? 'bundle' : 'single',
      digest,
      loopSource: 'draft',
      modelSource,
      instructionsSource,
      mocked: true,
      warnings,
    },
  }
}
