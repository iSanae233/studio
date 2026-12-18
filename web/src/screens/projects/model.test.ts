import { describe, expect, it } from 'vitest'
import {
  draftSnapshot, tryDraftSnapshot, loopSaveChange, adoptTab, NEW_DRAFT, tabId,
  buildOrchestratorWorkerScaffold,
  closeAgentTabs,
  closeTab,
  openTab,
  orderDirtyDrafts,
  type AgentDraft,
  type PackageFileDraft,
  type ProjectTab,
} from './model'
import type { AgentDetail } from '@/api/types'
import { initialForm } from '../builder/model'

const testForm = () => initialForm('a', null, null, {
  models: [],
  tools: [],
  capabilities: [],
  default_capabilities: [],
  safety_profiles: [],
  memory_profiles: [],
  prompt_keys: [],
  prelude_version: 2,
  templates: [],
})

describe('loop save paths', () => {
  const request = { loop_files: { 'echo.ts': 'code' }, loop_entry: 'echo.ts' }
  const detail = (base: string, sep: string) => ({
    files: { mode: 'file', profile_path: base + 'sandclave.yaml' },
    source_path: base + 'loops' + sep + 'echo.ts',
    managed_file: base + 'studio' + sep + 'loops' + sep + 'echo.ts',
    managed_dir: base + 'studio' + sep + 'loops' + sep + 'echo',
    loop_mode: 'file',
  } as AgentDetail)

  it.each([['/home/user/', '/'], ['C:\\Users\\User Name\\', '\\']])('shows only real path changes under %s', (base, sep) => {
    const d = detail(base, sep)
    expect(loopSaveChange(d, request)).toMatchObject({
      kind: 'copy', current: 'loops' + sep + 'echo.ts', next: ['studio', 'loops', 'echo.ts'].join(sep),
    })
    d.source_path = d.managed_file
    expect(loopSaveChange(d, request)).toBeNull()
    expect(loopSaveChange(d, { ...request, loop_files: { ...request.loop_files, 'lib.ts': '' } })?.kind).toBe('folder')
    d.source_path = d.managed_dir
    d.loop_mode = 'dir'
    expect(loopSaveChange(d, request)).toBeNull()
    expect(loopSaveChange(d, {})?.kind).toBe('file')
  })

  it('keeps full paths when the source is outside the config directory', () => {
    const d = detail('/app/', '/')
    d.source_path = '/app-other/echo.ts'
    expect(loopSaveChange(d, request)).toMatchObject({ current: d.source_path, next: d.managed_file })
  })
})

describe('projects/model', () => {
  it('uses raw YAML for model, grants and project and rejects invalid overrides', () => {
    const d = {
      name: 'demo', detail: null, dirty: true, spawn: false, mtime: 0, instructions: '',
      rawDirty: true, yaml: 'model: current\nproject: demo\ncapabilities: [scheduler]',
      form: { ...testForm(), model: 'stale', project: 'old', spawn: false },
      loop: 'stale', loopEntry: 'main.ts', loopFiles: { 'main.ts': 'current' },
    } satisfies AgentDraft
    expect(draftSnapshot(d)).toMatchObject({ model: 'current', capabilities: ['scheduler'],
      request: { project: 'demo', loop: 'current', agent_yaml: d.yaml } })
    expect(tryDraftSnapshot({ ...d, yaml: 'model: [' })).toBeNull()
    expect(tryDraftSnapshot({ ...d, yaml: 'project: []' })).toBeNull()
  })

  it('adopts only the new draft tabs and keeps each file identity', () => {
    const tab = openTab([], { kind: 'agent-loop', name: NEW_DRAFT, spawn: false, file: 'lib/reply.ts' }).tabs[0]
    const saved = adoptTab(tab, 'helper', true)
    expect(saved).toEqual({ kind: 'agent-loop', name: 'helper', spawn: true, file: 'lib/reply.ts', id: tabId(saved) })
    expect(adoptTab(saved, 'other', false)).toBe(saved)
  })


  it('switches main sections in place while keeping other resources open', () => {
    const agent = { name: 'lead', spawn: false }
    const entry = 'main.ts'
    const loop = openTab([], { ...agent, kind: 'agent-loop', file: entry }, entry)
    const helper = openTab(loop.tabs, { ...agent, kind: 'agent-loop', file: 'helper.ts' }, entry)
    const spawn = openTab(helper.tabs, { ...agent, spawn: true, kind: 'agent-config' }, entry)
    const config = openTab(spawn.tabs, { ...agent, kind: 'agent-config' }, entry)
    const prompt = openTab(config.tabs, { ...agent, kind: 'agent-prompt' }, entry)
    expect(prompt.tabs.map(tab => tab.id)).toEqual([prompt.activeId, helper.activeId, spawn.activeId])
    expect(openTab(prompt.tabs, { ...agent, kind: 'agent-loop', file: entry }, entry).tabs).toEqual(spawn.tabs)
  })

  it('opens, dedupes, and closes tabs cleanly', () => {
    let tabs: ProjectTab[] = []
    const r1 = openTab(tabs, { kind: 'agent-config', name: 'lead', spawn: false })
    tabs = r1.tabs
    expect(tabs).toHaveLength(1)
    const r2 = openTab(tabs, { kind: 'agent-config', name: 'lead', spawn: false })
    expect(r2.tabs).toHaveLength(1)
    const r3 = openTab(r2.tabs, { kind: 'agent-loop', name: 'lead', spawn: false, file: 'loop.ts' })
    expect(r3.tabs).toHaveLength(2)
    const closed = closeTab(r3.tabs, r3.activeId, r3.activeId)
    expect(closed.tabs).toHaveLength(1)
    expect(closed.activeId).toBe(r1.activeId)
  })

  it('closes all tabs for a deleted agent or spawn profile', () => {
    let tabs: ProjectTab[] = []
    tabs = openTab(tabs, { kind: 'agent-config', name: 'lead', spawn: false }).tabs
    tabs = openTab(tabs, { kind: 'agent-loop', name: 'lead', spawn: false, file: 'loop.ts' }).tabs
    const pkg = openTab(tabs, { kind: 'package-file', pkg: 'shared', file: 'util.ts' })
    tabs = pkg.tabs
    const leadLoopId = openTab(tabs, { kind: 'agent-loop', name: 'lead', spawn: false, file: 'loop.ts' }).activeId

    const res = closeAgentTabs(tabs, leadLoopId, 'lead', false)
    expect(res.tabs.map((t) => t.id)).toEqual([pkg.activeId])
    expect(res.activeId).toBe(pkg.activeId)

    // Deleting a spawn profile with the same name only closes spawn tabs.
    let mixed: ProjectTab[] = []
    mixed = openTab(mixed, { kind: 'agent-loop', name: 'worker', spawn: false, file: 'loop.ts' }).tabs
    const sp = openTab(mixed, { kind: 'agent-loop', name: 'worker', spawn: true, file: 'loop.ts' })
    const res2 = closeAgentTabs(sp.tabs, sp.activeId, 'worker', true)
    expect(res2.tabs).toHaveLength(1)
    expect(res2.tabs[0].kind).toBe('agent-loop')
    if (res2.tabs[0].kind === 'agent-loop') expect(res2.tabs[0].spawn).toBe(false)
    expect(res2.activeId).toBe(mixed[0].id)
  })

  it('orders dirty drafts: packages -> spawn profiles -> static agents', () => {
    const emptyForm = testForm()
    const agents: AgentDraft[] = [
      {
        name: 'lead',
        spawn: false,
        detail: null,
        form: emptyForm,
        loop: '',
        loopFiles: null,
        loopEntry: 'loop.ts',
        instructions: '',
        yaml: '',
        rawDirty: false,
        dirty: true,
        mtime: 0,
      },
      {
        name: 'worker',
        spawn: true,
        detail: null,
        form: emptyForm,
        loop: '',
        loopFiles: null,
        loopEntry: 'loop.ts',
        instructions: '',
        yaml: '',
        rawDirty: false,
        dirty: true,
        mtime: 0,
      },
    ]
    const pkgs: PackageFileDraft[] = [
      { pkg: 'shared', file: 'util.ts', source: '// af-prelude-version: 2\n', dirty: true },
    ]
    const ordered = orderDirtyDrafts(agents, pkgs)
    expect(ordered.map((x) => (x.kind === 'package-file' ? `pkg:${x.draft.pkg}` : `${x.draft.spawn ? 'spawn' : 'agent'}:${x.draft.name}`))).toEqual([
      'pkg:shared',
      'spawn:worker',
      'agent:lead',
    ])
  })

  it('builds orchestrator + worker multi-file scaffold', () => {
    const sc = buildOrchestratorWorkerScaffold('demo', 'default', 2)
    expect(sc.worker.spawn).toBe(true)
    expect(sc.orchestrator.spawn).toBe(false)
    expect(sc.orchestrator.canContact).toContain(sc.worker.name)
    expect(Object.keys(sc.orchestrator.loopFiles)).toContain('lib/delegation.ts')
    expect(sc.worker.loopFiles['loop.ts']).toContain('msg.provenance?.request_id')
    expect(sc.worker.loopFiles['loop.ts']).toContain('agent.reply(')
    expect(sc.orchestrator.loopFiles['lib/delegation.ts']).toContain('reply.payload?.text')
    expect(sc.orchestrator.loopFiles['loop.ts']).not.toContain('session.send({')
  })
})
