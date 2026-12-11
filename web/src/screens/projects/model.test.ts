import { describe, expect, it } from 'vitest'
import {
  buildOrchestratorWorkerScaffold,
  closeTab,
  openTab,
  orderDirtyDrafts,
  type AgentDraft,
  type PackageFileDraft,
  type ProjectTab,
} from './model'
import { initialForm } from '../builder/model'

describe('projects/model', () => {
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

  it('orders dirty drafts: packages -> spawn profiles -> static agents', () => {
    const emptyForm = initialForm('a', null, null, {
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
  })
})
