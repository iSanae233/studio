import { parse } from 'yaml'
import { PERSONAL_ASSISTANT, starterShell } from './templates'
import type { AgentDetail, Catalog, Template, LoopTestResult, Mtime } from '@/api/types'
import type { DraftTestSourceInfo } from '../playground/draftTest'
import { inferLoopEntry } from '../builder/loopFiles'
import { buildYAML, initialForm, lf, type BuilderForm } from '../builder/model'

export type ProjectTab =
  | { id: string; kind: 'agent-config'; name: string; spawn: boolean }
  | { id: string; kind: 'agent-loop'; name: string; spawn: boolean; file: string }
  | { id: string; kind: 'agent-prompt'; name: string; spawn: boolean }
  | { id: string; kind: 'agent-yaml'; name: string; spawn: boolean }
  | { id: string; kind: 'agent-scenario'; name: string; spawn?: false; scenarioId: string }
  | { id: string; kind: 'package-file'; pkg: string; file: string }

export type ProjectTabInput =
  | { kind: 'agent-config'; name: string; spawn: boolean }
  | { kind: 'agent-loop'; name: string; spawn: boolean; file: string }
  | { kind: 'agent-prompt'; name: string; spawn: boolean }
  | { kind: 'agent-yaml'; name: string; spawn: boolean }
  | { kind: 'agent-scenario'; name: string; spawn?: false; scenarioId: string }
  | { kind: 'package-file'; pkg: string; file: string }

export interface ScenarioDraft {
  dirty?: boolean
  revision?: string
  path?: string
  generated?: boolean
  id: string
  name: string
  yaml: string
  lastStatus?: 'pass' | 'fail' | 'running'
}

export interface DraftTestRun {
  id: string
  agent: string
  scenarioId: string
  scenarioName: string
  digest: string
  sourceInfo: DraftTestSourceInfo
  result: LoopTestResult | null
  error?: string
  createdAt: string
}

export interface AgentDraft {
  name: string
  spawn: boolean
  detail: AgentDetail | null
  form: BuilderForm
  loop: string
  loopFiles: Record<string, string> | null
  loopEntry: string
  instructions: string
  yaml: string
  rawDirty: boolean
  dirty: boolean
  // Keep the new draft's chat composer through first apply, isolated from other agents.
  runKey?: string
  liveOnly?: boolean
  revision?: string
  mtime: number
}

// One source of truth for editor diagnostics, tests, validation and writes.
// Do not fall back to stale form data when raw YAML is invalid.
export function draftSnapshot(d: AgentDraft) {
  const agent_yaml = d.rawDirty ? d.yaml : buildYAML(d.form, d.detail)
  const config = parse(agent_yaml)
  if (!config || typeof config !== 'object' || Array.isArray(config) ||
      (config.model != null && typeof config.model !== 'string') ||
      (config.project != null && typeof config.project !== 'string') ||
      (config.capabilities != null && (!Array.isArray(config.capabilities) ||
        config.capabilities.some((v: unknown) => typeof v !== 'string')))) {
    return null
  }
  return {
    model: String(config.model ?? ''),
    capabilities: (config.capabilities ?? []) as string[],
    request: {
      agent_yaml,
      loop: d.loopFiles ? (d.loopFiles[d.loopEntry] ?? '') : d.loop,
      loop_files: d.loopFiles ?? undefined,
      loop_entry: d.loopFiles ? d.loopEntry : undefined,
      instructions: d.instructions,
      spawn: d.form.spawn,
      project: String(config.project ?? '').trim() || undefined,
    },
  }
}

// Mirror the runtime's one-file round trip. Only a managed file/folder
// conversion replaces the current source. Other path changes save a copy.
export function loopSaveChange(detail: AgentDetail | null, request: Pick<AgentDetail, 'loop_files' | 'loop_entry'>) {
  if (!detail?.source_path) return null
  const { loop_files: files, loop_entry: entry } = request
  const single = !files || (Object.keys(files).length === 1 && detail.loop_mode === 'file' &&
    detail.managed_file?.split(/[\\/]/).pop() === entry)
  const source = detail.source_path
  const destination = single ? detail.managed_file : detail.managed_dir
  if (!destination || destination === source) return null
  const replace = source === detail.managed_file || source === detail.managed_dir

  // Shorten both paths only when they share the config file's directory.
  const profile = detail.files?.mode === 'file' ? detail.files.profile_path : ''
  const base = profile?.slice(0, Math.max(profile.lastIndexOf('/'), profile.lastIndexOf('\\')) + 1)
  const skip = base && source.startsWith(base) && destination.startsWith(base) ? base.length : 0
  return {
    kind: replace ? (single ? 'file' : 'folder') : 'copy',
    source, destination, current: source.slice(skip), next: destination.slice(skip),
  }
}

export function tryDraftSnapshot(d: AgentDraft) {
  try { return draftSnapshot(d) } catch { return null }
}

export interface PackageFileDraft {
  pkg: string
  file: string
  source: string
  mtime?: Mtime
  dirty: boolean
}

export function agentDraftKey(name: string, spawn: boolean): string {
  return `${spawn ? 'spawn' : 'agent'}:${name}`
}

export function packageDraftKey(pkg: string, file: string): string {
  return `pkg:${pkg}:${file}`
}

export function tabId(tab: ProjectTabInput): string {
  switch (tab.kind) {
    case 'agent-config':
      return `${agentDraftKey(tab.name, tab.spawn)}:config`
    case 'agent-prompt':
      return `${agentDraftKey(tab.name, tab.spawn)}:prompt`
    case 'agent-yaml':
      return `${agentDraftKey(tab.name, tab.spawn)}:yaml`
    case 'agent-scenario':
      return `agent:${tab.name}:scenario:${tab.scenarioId}`
    case 'agent-loop':
      return `${agentDraftKey(tab.name, tab.spawn)}:loop:${tab.file}`
    case 'package-file':
      return `pkg:${tab.pkg}:${tab.file}`
  }
}

// With an entry file, the agent's main sections share one document slot.
// Helpers, scenarios and package files remain independently closable.
export function openTab(tabs: ProjectTab[], next: ProjectTabInput, entry?: string): { tabs: ProjectTab[]; activeId: string } {
  const id = tabId(next)
  if (tabs.some((t) => t.id === id)) {
    return { tabs, activeId: id }
  }
  const full = { ...next, id } as ProjectTab
  if (entry && next.kind !== 'package-file' && next.kind !== 'agent-scenario' &&
      (next.kind !== 'agent-loop' || next.file === entry)) {
    const slot = tabs.findIndex(tab => tab.kind !== 'package-file' && tab.kind !== 'agent-scenario' &&
      tab.name === next.name && tab.spawn === next.spawn && (tab.kind !== 'agent-loop' || tab.file === entry))
    if (slot >= 0) return { tabs: tabs.map((tab, i) => i === slot ? full : tab), activeId: id }
  }
  return { tabs: [...tabs, full], activeId: id }
}

export function closeTab(tabs: ProjectTab[], activeId: string, targetId: string): { tabs: ProjectTab[]; activeId: string } {
  const idx = tabs.findIndex((t) => t.id === targetId)
  if (idx < 0) return { tabs, activeId }
  const nextTabs = tabs.filter((t) => t.id !== targetId)
  if (activeId !== targetId) return { tabs: nextTabs, activeId }
  const fallback = nextTabs[Math.min(idx, nextTabs.length - 1)]?.id ?? ''
  return { tabs: nextTabs, activeId: fallback }
}

export function closeAgentTabs(tabs: ProjectTab[], activeId: string, name: string, spawn: boolean): { tabs: ProjectTab[]; activeId: string } {
  const removed = new Set<string>()
  const nextTabs: ProjectTab[] = []
  for (const tab of tabs) {
    if (tab.kind !== 'package-file' && tab.name === name && !!tab.spawn === spawn) {
      removed.add(tab.id)
    } else {
      nextTabs.push(tab)
    }
  }
  if (removed.size === 0) return { tabs, activeId }
  if (!removed.has(activeId)) return { tabs: nextTabs, activeId }
  const activeIdx = tabs.findIndex((t) => t.id === activeId)
  const remainingAfterOrSame = tabs.slice(activeIdx + 1).find((t) => !removed.has(t.id))
  const remainingBefore = [...tabs.slice(0, activeIdx)].reverse().find((t) => !removed.has(t.id))
  return { tabs: nextTabs, activeId: remainingAfterOrSame?.id ?? remainingBefore?.id ?? '' }
}

export type SaveBatchItem =
  | { kind: 'package-file'; draft: PackageFileDraft }
  | { kind: 'agent'; draft: AgentDraft }

export function orderDirtyDrafts(agents: AgentDraft[], pkgFiles: PackageFileDraft[]): SaveBatchItem[] {
  const out: SaveBatchItem[] = []
  for (const pf of pkgFiles) {
    if (pf.dirty) out.push({ kind: 'package-file', draft: pf })
  }
  const dirtyAgents = agents.filter(a => a.dirty || a.liveOnly)
  for (const a of dirtyAgents) {
    if (a.spawn) out.push({ kind: 'agent', draft: a })
  }
  for (const a of dirtyAgents) {
    if (!a.spawn) out.push({ kind: 'agent', draft: a })
  }
  return out
}

// Outside the legal agent name alphabet. This key stays stable while the
// user types a name. Only form.name is sent when creating the definition.
export const NEW_DRAFT = '$new'

export function newAgentDraft(catalog: Catalog, template: Template | null, project: string, spawn: boolean): AgentDraft {
  const form = initialForm(template?.name ?? '', null, template, catalog)
  form.project = project
  form.spawn = spawn
  if (template?.name === PERSONAL_ASSISTANT) form.shell = starterShell(catalog) ?? ''
  return {
    name: NEW_DRAFT, spawn: false, detail: null, form, loop: lf(template?.loop),
    loopFiles: null, loopEntry: 'loop.ts', instructions: lf(template?.instructions),
    yaml: buildYAML(form, null), rawDirty: false, dirty: false, mtime: 0,
  }
}

export function adoptTab(tab: ProjectTab, name: string, spawn: boolean): ProjectTab {
  if (tab.kind === 'package-file' || tab.name !== NEW_DRAFT) return tab
  const next = tab.kind === 'agent-scenario' ? { ...tab, name } : { ...tab, name, spawn }
  return { ...next, id: tabId(next) }
}

export function draftFromDetail(detail: AgentDetail, catalog: Catalog): AgentDraft {
  const form = initialForm(detail.name, detail, null, catalog)
  const loopFiles = detail.loop_files && Object.keys(detail.loop_files).length > 0
    ? Object.fromEntries(Object.entries(detail.loop_files).map(([k, v]) => [k, lf(v)]))
    : null
  const loopEntry = loopFiles ? inferLoopEntry(loopFiles, detail.loop_entry) : (detail.loop_entry || 'loop.ts')
  let yaml = lf(detail.agent_yaml ?? '')
  if (!yaml) {
    try {
      yaml = buildYAML(form, detail)
    } catch {
      yaml = ''
    }
  }
  return {
    name: detail.name,
    spawn: detail.spawn,
    detail,
    form,
    loop: lf(detail.loop ?? ''),
    loopFiles,
    loopEntry,
    instructions: lf(detail.instructions ?? ''),
    yaml,
    rawDirty: false,
    dirty: false,
    revision: detail.files?.revision,
    mtime: detail.files?.mtime ?? 0,
  }
}

export interface OrchestratorWorkerScaffold {
  pkg: { name: string; file: string; source: string }
  worker: {
    name: string
    spawn: true
    model: string
    loopFiles: Record<string, string>
    loopEntry: string
    instructions: string
    capabilities: string[]
  }
  orchestrator: {
    name: string
    spawn: false
    model: string
    loopFiles: Record<string, string>
    loopEntry: string
    instructions: string
    capabilities: string[]
    canContact: string[]
  }
}

export function buildOrchestratorWorkerScaffold(
  projectName: string,
  defaultModel: string,
  preludeVersion = 2,
): OrchestratorWorkerScaffold {
  const v = preludeVersion > 0 ? preludeVersion : 2
  const directive = `// af-prelude-version: ${v}`
  const pkgName = `${projectName}_shared`
  const workerName = `${projectName}_worker`
  const leadName = `${projectName}_lead`

  return {
    pkg: {
      name: pkgName,
      file: 'protocol.ts',
      source: `${directive}\nexport function formatTaskResult(task: string, output: string): string {\n  return \`[\${task}] \${output}\`\n}\n`,
    },
    worker: {
      name: workerName,
      spawn: true,
      model: defaultModel,
      loopEntry: 'loop.ts',
      loopFiles: {
        'lib/tasks.ts': `${directive}\n// af-import: ${pkgName}\nexport function runTask(prompt: string): string {\n  const res = llm.chat([{ role: 'user', content: prompt }])\n  return formatTaskResult('worker', res.text)\n}\n`,
        'loop.ts': `${directive}\nimport { runTask } from './lib/tasks'\n\nfunction loop(): void {\n  while (true) {\n    const msg = session.inbox()\n    if (msg.type !== 'agent') {\n      session.skip('expected_agent_request')\n      continue\n    }\n    const reqId = msg.provenance?.request_id\n    if (typeof reqId !== 'string' || !reqId) {\n      session.skip('missing_request_id')\n      continue\n    }\n    const text = typeof msg.payload?.text === 'string' ? msg.payload.text : ''\n    const reply = runTask(text)\n    agent.reply(reqId, { text: reply })\n    session.exit()\n  }\n}\n`,
      },
      instructions: 'You are a focused worker sub-agent. Complete the assigned task concisely and return the result.',
      capabilities: ['llm.chat'],
    },
    orchestrator: {
      name: leadName,
      spawn: false,
      model: defaultModel,
      loopEntry: 'loop.ts',
      loopFiles: {
        'lib/delegation.ts': `${directive}\nexport function delegateToWorker(prompt: string): string {\n  const child = agent.spawn('${workerName}')\n  const reply = agent.request(child.address, { text: prompt }, 30)\n  return typeof reply.payload?.text === 'string' ? reply.payload.text : ''\n}\n`,
        'loop.ts': `${directive}\nimport { delegateToWorker } from './lib/delegation'\n\nfunction loop(): void {\n  while (true) {\n    const msg = session.inbox()\n    if (msg.type !== 'user' || !msg.text) {\n      session.skip('expected_user_text')\n      continue\n    }\n    const workerReply = delegateToWorker(msg.text)\n    const finalRes = llm.chat([\n      { role: 'user', content: \`User asked: \${msg.text}\\nWorker reported: \${workerReply}\` },\n    ])\n    session.send(finalRes.text)\n  }\n}\n`,
      },
      instructions: 'You are the project lead orchestrator. Delegate focused sub-tasks to workers and synthesize the final answer.',
      capabilities: ['llm.chat', 'agent.spawn', 'agent.request'],
      canContact: [workerName],
    },
  }
}
