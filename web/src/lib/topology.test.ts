import { describe, expect, it } from 'vitest'
import type { AgentRow, Catalog, Channel, ScriptPackage, TraceEvent } from '@/api/types'
import { initialForm } from '@/screens/builder/model'
import type { AgentDraft } from '@/screens/projects/model'
import { applyTraceToTopology, buildLoopTopology, buildProjectTopology, filterTopology, layoutTopology } from './topology'

const TEST_CATALOG: Catalog = {
  models: ['gpt-4o', 'gpt-4o-mini'],
  tools: ['weather'],
  capabilities: ['llm.chat', 'tools', 'agent.request', 'shell.exec'],
  default_capabilities: ['llm.chat'],
  safety_profiles: ['default'],
  memory_profiles: ['conversational'],
  net_profiles: [],
  prompt_keys: [],
  prelude_version: 2,
  templates: [],
}

function makeDraft(name: string, opts: { model?: string; capabilities?: string[]; canContact?: string[]; loop: string }): AgentDraft {
  const base = initialForm(name, null, null, TEST_CATALOG)
  return {
    name,
    spawn: false,
    detail: null,
    form: {
      ...base,
      project: 'demo',
      model: opts.model ?? 'gpt-4o',
      memory: 'conversational',
      skills: ['weather'],
      capabilities: opts.capabilities ?? ['llm.chat', 'tools', 'agent.request'],
      canContact: (opts.canContact ?? []).join(', '),
    },
    loop: opts.loop,
    loopFiles: null,
    loopEntry: 'loop.ts',
    instructions: '',
    yaml: '',
    rawDirty: false,
    dirty: false,
    mtime: 0,
  }
}

describe('topology model and layout', () => {
  const agents: AgentRow[] = [
    { name: 'lead', model: 'gpt-4o', loop: './lead.ts', project: 'demo', spawn: false, persistent: false, capabilities: ['llm.chat', 'tools', 'agent.request'], persisted: true, sessions: 1 },
  ]
  const spawns: AgentRow[] = [
    { name: 'worker', model: 'gpt-4o-mini', loop: './worker.ts', project: 'demo', spawn: true, persistent: false, capabilities: ['llm.chat'], persisted: true, sessions: 0 },
  ]
  const channels: Channel[] = [
    {
      index: 0, name: 'tg-main', type: 'telegram', agent: 'lead', mode: 'poll', path: '', timeout: '30s', async: false, deliver_url: '',
      allow_users: null, media_allow: null, media_max_bytes: 0, has_token: true, has_secret: false, has_secret_token: false,
      token_ref: '', secret_ref: '', secret_token_ref: '', live: true,
    },
  ]
  const packages: ScriptPackage[] = [{ name: 'shared', dir: '', managed: true, files: [{ name: 'helpers.ts', path: 'helpers.ts', source: '' }] }]

  it('builds project topology with config, static TS, and capability warnings', () => {
    const drafts: Record<string, AgentDraft> = {
      'agent:lead': makeDraft('lead', {
        canContact: ['worker'],
        capabilities: ['llm.chat', 'agent.request'], // missing 'tools' and 'shell.exec'
        loop: '// af-prelude-version: 2\nimport { x } from "shared"\nfunction loop() { tools.run("weather", {}); shell.run("ls"); agent.request("agent:worker", {}); }',
      }),
    }
    const g = buildProjectTopology({
      title: 'demo',
      agents,
      spawns,
      drafts,
      packages,
      channels,
      sessions: [{ session_id: 'lead|telegram:1', agent: 'lead', parent_id: '', busy: true }],
    })

    expect(g.nodes.some((n) => n.id === 'channel:0:tg-main')).toBe(true)
    expect(g.nodes.find((n) => n.id === 'agent:lead')?.live.busySessions).toBe(1)
    expect(g.nodes.some((n) => n.id === 'pkg:shared')).toBe(true)
    expect(g.edges.some((e) => e.from === 'agent:lead' && e.to === 'spawn:worker' && e.kind === 'contact')).toBe(true)
    expect(g.edges.find((e) => e.to === 'shell:sandbox')?.warning).toContain('shell.exec')
  })

  it('overlays live in-flight ops, completed latencies, undeclared runtime targets, and activeSeq', () => {
    const base = buildLoopTopology({
      agentName: 'lead',
      spawn: false,
      draft: makeDraft('lead', { loop: '// af-prelude-version: 2\nfunction loop() { llm.chat([]); }' }),
      channels,
      packages,
    })

    const events: TraceEvent[] = [
      { seq: 1, ts: '2026-12-12T00:00:01Z', agent: 'lead', session: 'lead|studio:1', kind: 'op.start', op: 'llm.chat', model: 'gpt-4o', ok: true },
      { seq: 2, ts: '2026-12-12T00:00:02Z', agent: 'lead', session: 'lead|studio:1', kind: 'op.end', op: 'llm.chat', model: 'gpt-4o', ok: true, duration_ms: 340, tokens_in: 50, tokens_out: 20 },
      { seq: 3, ts: '2026-12-12T00:00:03Z', agent: 'lead', session: 'lead|studio:1', kind: 'op.start', op: 'tools.run', tool: 'calc', target: 'calc', ok: true },
      { seq: 4, ts: '2026-12-12T00:00:04Z', agent: 'lead', session: 'lead|studio:1', kind: 'op.end', op: 'http.request', target: 'api.github.com', ok: false, err: '403', duration_ms: 90 },
    ]

    const overlaid = applyTraceToTopology(base, events, { activeSeq: 3 })
    const modelNode = overlaid.nodes.find((n) => n.id === 'model:gpt-4o')
    expect(modelNode?.live.calls).toBe(1)
    expect(modelNode?.live.lastMs).toBe(340)
    expect(modelNode?.live.tokensIn).toBe(50)

    const calcNode = overlaid.nodes.find((n) => n.id === 'tool:calc')
    expect(calcNode?.source).toBe('runtime')
    expect(calcNode?.live.inFlightOps).toBe(1)
    expect(calcNode?.live.active).toBe(true)

    const errOnly = filterTopology(overlaid, 'errors')
    expect(errOnly.nodes.some((n) => n.id === 'http:api.github.com')).toBe(true)
    expect(errOnly.nodes.some((n) => n.id === 'model:gpt-4o')).toBe(false)
  })

  it('produces valid non-NaN SVG layout coordinates including same-column arcs and empty graphs', () => {
    const empty = layoutTopology({ scope: 'project', title: 'empty', nodes: [], edges: [] })
    expect(empty.nodes).toEqual([])
    expect(empty.width).toBeGreaterThan(0)

    const g = buildProjectTopology({
      title: 'demo',
      agents: [
        ...agents,
        { name: 'reviewer', model: 'gpt-4o', loop: './rev.ts', project: 'demo', spawn: false, persistent: false, capabilities: ['llm.chat'], persisted: true, sessions: 0 },
      ],
      spawns,
      drafts: {
        'agent:lead': makeDraft('lead', { canContact: ['reviewer'], loop: '// af-prelude-version: 2\nfunction loop() {}' }),
      },
      packages,
      channels,
      sessions: [],
    })
    const layout = layoutTopology(g)
    expect(layout.nodes.length).toBeGreaterThan(0)
    for (const n of layout.nodes) {
      expect(Number.isFinite(n.x)).toBe(true)
      expect(Number.isFinite(n.y)).toBe(true)
    }
    for (const e of layout.edges) {
      expect(e.path.startsWith('M ')).toBe(true)
    }
  })
})
