import { describe, expect, it } from 'vitest'
import type { AgentRow, Catalog, Channel, ScriptPackage, TraceEvent } from '@/api/types'
import { initialForm } from '@/screens/builder/model'
import type { AgentDraft } from '@/screens/projects/model'
import {
  applyTraceToTopology,
  buildLoopFlowTopology,
  buildLoopTopology,
  buildProjectTopology,
  computeFocusRegion,
  computeFocusTransform,
  filterTopology,
  layoutTopology,
} from './topology'

const TEST_CATALOG: Catalog = {
  models: ['gpt-4o', 'gpt-4o-mini'],
  tools: ['weather'],
  capabilities: ['llm.chat', 'tools', 'agent.request', 'shell.exec', 'files', 'memory'],
  default_capabilities: ['llm.chat'],
  safety_profiles: ['default'],
  memory_profiles: ['conversational', 'diana_mem'],
  net_profiles: [],
  prompt_keys: [],
  prelude_version: 2,
  templates: [],
}

function makeDraft(
  name: string,
  opts: {
    model?: string
    memory?: string
    shell?: string
    capabilities?: string[]
    canContact?: string[]
    loop: string
  },
): AgentDraft {
  const base = initialForm(name, null, null, TEST_CATALOG)
  return {
    name,
    spawn: false,
    detail: null,
    form: {
      ...base,
      project: 'demo',
      model: opts.model ?? 'gpt-4o',
      memory: opts.memory ?? 'conversational',
      shell: opts.shell ?? '',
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

function overlaps(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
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

  it('builds project topology, collapses parallel ops, binds configured defaults, and flags missing caps', () => {
    const drafts: Record<string, AgentDraft> = {
      'agent:lead': makeDraft('lead', {
        canContact: ['worker'],
        memory: 'diana_mem',
        shell: 'workbox_admin',
        capabilities: ['llm.chat', 'agent.request', 'memory'], // missing 'shell.exec' and 'files'
        loop: [
          '// af-prelude-version: 2',
          'import { x } from "shared"',
          'function loop() {',
          '  files.put("workspace", "a.txt", "hi");',
          '  files.read("workspace", "a.txt");',
          '  files.list("workspace");',
          '  memory.recall("q");',
          '  shell.run("ls");',
          '  agent.request("agent:worker", {});',
          '}',
        ].join('\n'),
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

    // Actors (agents + spawns) share Col 1; resources + packages share Col 2.
    expect(g.nodes.find((n) => n.id === 'agent:lead')?.column).toBe(1)
    expect(g.nodes.find((n) => n.id === 'spawn:worker')?.column).toBe(1)
    expect(g.nodes.find((n) => n.id === 'pkg:shared')?.column).toBe(2)

    // Parallel files.* calls collapse into one edge with ops array & concise label.
    const filesEdges = g.edges.filter((e) => e.from === 'agent:lead' && e.to === 'files:workspace')
    expect(filesEdges).toHaveLength(1)
    expect(filesEdges[0].ops).toEqual(['files.put', 'files.read', 'files.list'])
    expect(filesEdges[0].label).toBe('files.put +2')
    expect(filesEdges[0].warning).toContain('files')

    // Untargeted shell.run and memory.search bind to configured profiles instead of creating duplicate sandbox/memory nodes.
    expect(g.nodes.some((n) => n.id === 'shell:sandbox')).toBe(false)
    expect(g.nodes.some((n) => n.id === 'memory:memory')).toBe(false)
    expect(g.edges.find((e) => e.from === 'agent:lead' && e.to === 'shell:workbox_admin')?.warning).toContain('shell.exec')
    expect(g.edges.find((e) => e.from === 'agent:lead' && e.to === 'memory:diana_mem')?.ops).toContain('memory.recall')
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

  it('lays out dense multi-agent topologies with zero node/node, label/node, or label/label overlaps', () => {
    const empty = layoutTopology({ scope: 'project', title: 'empty', nodes: [], edges: [] })
    expect(empty.nodes).toEqual([])
    expect(empty.width).toBeGreaterThan(0)

    const denseAgents: AgentRow[] = [
      { name: 'diana', model: 'chat', loop: './diana.ts', project: 'demo', spawn: false, persistent: false, capabilities: ['llm.chat'], persisted: true, sessions: 1 },
      { name: 'diana-safe', model: 'chat', loop: './safe.ts', project: 'demo', spawn: false, persistent: false, capabilities: ['llm.chat'], persisted: true, sessions: 0 },
    ]
    const denseSpawns: AgentRow[] = [
      { name: 'shell_worker_admin', model: 'chat', loop: './w1.ts', project: 'demo', spawn: true, persistent: false, capabilities: ['llm.chat', 'shell.exec'], persisted: true, sessions: 0 },
      { name: 'shell_worker_guest', model: 'chat', loop: './w2.ts', project: 'demo', spawn: true, persistent: false, capabilities: ['llm.chat', 'shell.exec'], persisted: true, sessions: 0 },
    ]
    const denseLoop = [
      '// af-prelude-version: 2',
      'function loop() {',
      '  files.put("workspace", "a", "1");',
      '  files.get("workspace", "a");',
      '  http.request({ url: "https://api.tavily.com/search" });',
      '  browser.close();',
      '  search.web("q");',
      '  memory.search("q");',
      '  shell.run("ls");',
      '  tools.run("weather", {});',
      '  agent.spawn("shell_worker_admin");',
      '  agent.spawn("shell_worker_guest");',
      '}',
    ].join('\n')

    const g = buildProjectTopology({
      title: 'demo',
      agents: denseAgents,
      spawns: denseSpawns,
      drafts: {
        'agent:diana': makeDraft('diana', { model: 'chat', memory: 'diana_mem', canContact: ['shell_worker_admin', 'shell_worker_guest'], loop: denseLoop }),
        'agent:diana-safe': makeDraft('diana-safe', { model: 'chat', memory: 'diana_mem', canContact: ['shell_worker_guest'], loop: denseLoop }),
        'spawn:shell_worker_admin': makeDraft('shell_worker_admin', { model: 'chat', shell: 'workbox_admin', loop: '// af-prelude-version: 2\nfunction loop() { shell.run("id"); }' }),
        'spawn:shell_worker_guest': makeDraft('shell_worker_guest', { model: 'chat', shell: 'workbox_guest', loop: '// af-prelude-version: 2\nfunction loop() { shell.run("id"); }' }),
      },
      packages,
      channels: [{ ...channels[0], name: 'qq', type: 'qq', agent: 'diana' }],
      sessions: [],
    })

    const layout = layoutTopology(g)
    // 1. Zero node-to-node overlaps.
    for (let i = 0; i < layout.nodes.length; i++) {
      for (let j = i + 1; j < layout.nodes.length; j++) {
        expect(overlaps(layout.nodes[i], layout.nodes[j])).toBe(false)
      }
    }
    // 2. Zero edge-label overlaps with any node, and zero label-to-label overlaps.
    const labelBoxes = layout.edges
      .filter((e) => (e.label ?? '') !== '')
      .map((e) => ({
        x: e.labelX - e.labelW / 2,
        y: e.labelY - e.labelH / 2,
        w: e.labelW,
        h: e.labelH,
      }))
    for (const lb of labelBoxes) {
      for (const n of layout.nodes) {
        expect(overlaps(lb, n)).toBe(false)
      }
    }
    for (let i = 0; i < labelBoxes.length; i++) {
      for (let j = i + 1; j < labelBoxes.length; j++) {
        expect(overlaps(labelBoxes[i], labelBoxes[j])).toBe(false)
      }
    }
  })

  it('builds Loop Flow CFG, correlates live trace events, and lays out without overlaps', () => {
    const loopSrc = [
      '// af-prelude-version: 2',
      'function loop() {',
      '  while (true) {',
      '    const m = session.inbox();',
      '    if (!m) continue;',
      '    if (m.text.startsWith("/skip")) {',
      '      session.skip();',
      '      continue;',
      '    }',
      '    try {',
      '      for (let i = 0; i < 3; i++) {',
      '        const res = llm.chat({ messages: [] });',
      '        if (!res.tool_calls?.length) {',
      '          session.send(res.content);',
      '          break;',
      '        }',
      '        tools.run("weather", {});',
      '      }',
      '    } catch (err) {',
      '      log.error(String(err));',
      '      session.send("error");',
      '    }',
      '  }',
      '}',
    ].join('\n')

    const base = buildLoopFlowTopology({
      agentName: 'lead',
      spawn: false,
      draft: makeDraft('lead', { loop: loopSrc }),
      channels,
    })

    expect(base.mode).toBe('flow')
    expect(base.nodes.some((n) => n.kind === 'channel')).toBe(true)
    expect(base.nodes.some((n) => n.kind === 'entry' && n.op === 'session.inbox')).toBe(true)
    expect(base.nodes.some((n) => n.kind === 'decision')).toBe(true)
    expect(base.nodes.some((n) => n.kind === 'catch')).toBe(true)

    const overlaid = applyTraceToTopology(base, [
      { seq: 1, ts: '2026-12-12T00:00:01Z', agent: 'lead', session: 'lead|studio:1', kind: 'turn.start', ok: true },
      { seq: 2, ts: '2026-12-12T00:00:02Z', agent: 'lead', session: 'lead|studio:1', kind: 'op.end', op: 'llm.chat', model: 'gpt-4o', ok: true, duration_ms: 120, tokens_in: 10, tokens_out: 5 },
      { seq: 3, ts: '2026-12-12T00:00:03Z', agent: 'lead', session: 'lead|studio:1', kind: 'op.start', op: 'tools.run', tool: 'weather', target: 'weather', ok: true },
    ])
    // Flow mode correlates onto existing flow nodes rather than injecting col-3 resource nodes.
    expect(overlaid.nodes.every((n) => n.source !== 'runtime')).toBe(true)
    expect(overlaid.nodes.find((n) => n.op === 'llm.chat')?.live.calls).toBe(1)
    expect(overlaid.nodes.find((n) => n.op === 'tools.run')?.live.inFlightOps).toBe(1)

    const layout = layoutTopology(overlaid)
    for (let i = 0; i < layout.nodes.length; i++) {
      for (let j = i + 1; j < layout.nodes.length; j++) {
        expect(overlaps(layout.nodes[i], layout.nodes[j])).toBe(false)
      }
    }
    const labelBoxes = layout.edges
      .filter((e) => (e.label ?? '') !== '')
      .map((e) => ({
        x: e.labelX - e.labelW / 2,
        y: e.labelY - e.labelH / 2,
        w: e.labelW,
        h: e.labelH,
      }))
    for (const lb of labelBoxes) {
      for (const n of layout.nodes) {
        expect(overlaps(lb, n)).toBe(false)
      }
    }
    for (let i = 0; i < labelBoxes.length; i++) {
      for (let j = i + 1; j < labelBoxes.length; j++) {
        expect(overlaps(labelBoxes[i], labelBoxes[j])).toBe(false)
      }
    }
  })

  it('builds Loop Flow CFG from lightweight LoopFlowSource and infers entry file', () => {
    const g = buildLoopFlowTopology({
      agentName: 'diana',
      spawn: false,
      source: {
        loop: '',
        loopEntry: '00_types.ts',
        loopFiles: {
          '00_types.ts': 'export interface Msg { text: string }',
          '90_loop.ts': [
            '// af-prelude-version: 2',
            'function loop() {',
            '  while (true) {',
            '    const m = session.inbox();',
            '    if (!m.text) { session.skip(); continue; }',
            '    const r = llm.chat({ messages: [] });',
            '    session.send(r.content);',
            '  }',
            '}',
          ].join('\n'),
        },
        capabilities: ['llm.chat'],
      },
    })

    expect(g.mode).toBe('flow')
    expect(g.nodes.some((n) => n.kind === 'channel')).toBe(false)
    expect(g.nodes.some((n) => n.op === 'session.inbox' && n.subtitle?.startsWith('90_loop.ts:'))).toBe(true)
    expect(g.nodes.some((n) => n.op === 'llm.chat')).toBe(true)
  })

  it('folds deep multi-step loops vertically into balanced lanes with clustered linear steps and zero overlaps', () => {
    const deepLoop = [
      '// af-prelude-version: 2',
      'function runGates(m: { text: string }) { return !store.get("gates", m.text); }',
      'function loadMemory(m: { text: string }) { return memory.recall(m.text); }',
      'function loadNotebook() { return store.get("nb", "main"); }',
      'function buildPrompt(m: { text: string }) { return store.get("cfg", "prompt"); }',
      'function auditReply(s: string) { return store.put("audit", "last", s); }',
      'function loop() {',
      '  while (true) {',
      '    const m = session.inbox();',
      '    if (!m) continue;',
      '    if (runGates(m)) {',
      '      session.skip();',
      '      continue;',
      '    }',
      '    if (m.text === "/clear") {',
      '      session.state.delete("hist");',
      '      session.send("cleared");',
      '      continue;',
      '    }',
      '    const mem = loadMemory(m);',
      '    const nb = loadNotebook();',
      '    const p = buildPrompt(m);',
      '    files.list("workspace");',
      '    try {',
      '      for (let i = 0; i < 4; i++) {',
      '        const res = llm.chat({ messages: [{ role: "user", content: p }] });',
      '        if (!res.tool_calls?.length) {',
      '          auditReply(res.content);',
      '          session.send(res.content);',
      '          break;',
      '        }',
      '        tools.run(res.tool_calls[0].name, {});',
      '      }',
      '    } catch (err) {',
      '      log.error(String(err));',
      '      session.send("err");',
      '    }',
      '  }',
      '}',
    ].join('\n')

    const g = buildLoopFlowTopology({
      agentName: 'diana',
      spawn: false,
      source: { loop: deepLoop, capabilities: ['llm.chat', 'tools', 'memory', 'files'] },
    })

    const layout = layoutTopology(g)
    // Compact aspect ratio (not an ultra-wide horizontal ribbon).
    expect(layout.width / layout.height).toBeLessThan(2.6)
    // Sequential linear pipeline steps (loadMemory -> loadNotebook -> buildPrompt -> files.list) are clustered.
    expect((layout.clusters?.length ?? 0)).toBeGreaterThanOrEqual(1)

    // All nodes & labels stay inside canvas bounds.
    for (const n of layout.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(0)
      expect(n.y).toBeGreaterThanOrEqual(0)
      expect(n.x + n.w).toBeLessThanOrEqual(layout.width)
      expect(n.y + n.h).toBeLessThanOrEqual(layout.height)
    }
    for (let i = 0; i < layout.nodes.length; i++) {
      for (let j = i + 1; j < layout.nodes.length; j++) {
        expect(overlaps(layout.nodes[i], layout.nodes[j])).toBe(false)
      }
    }
    const labelBoxes = layout.edges
      .filter((e) => (e.label ?? '') !== '')
      .map((e) => ({
        x: e.labelX - e.labelW / 2,
        y: e.labelY - e.labelH / 2,
        w: e.labelW,
        h: e.labelH,
      }))
    for (const lb of labelBoxes) {
      expect(lb.x).toBeGreaterThanOrEqual(0)
      expect(lb.y).toBeGreaterThanOrEqual(0)
      expect(lb.x + lb.w).toBeLessThanOrEqual(layout.width)
      expect(lb.y + lb.h).toBeLessThanOrEqual(layout.height)
      for (const n of layout.nodes) {
        expect(overlaps(lb, n)).toBe(false)
      }
    }
    for (let i = 0; i < labelBoxes.length; i++) {
      for (let j = i + 1; j < labelBoxes.length; j++) {
        expect(overlaps(labelBoxes[i], labelBoxes[j])).toBe(false)
      }
    }
  })

  it('tracks focusNodeId along execution, disambiguates catch vs normal paths, and computes centered focus framing', () => {
    const loopSrc = [
      '// af-prelude-version: 2',
      'function loop() {',
      '  while (true) {',
      '    const m = session.inbox();',
      '    if (!m) continue;',
      '    try {',
      '      const res = llm.chat({ messages: [{ role: "user", content: m.text }] });',
      '      tools.run("weather", {});',
      '      session.send(res.content);',
      '    } catch (err) {',
      '      log.error(String(err));',
      '      session.send("err");',
      '    }',
      '  }',
      '}',
    ].join('\n')

    const base = buildLoopFlowTopology({
      agentName: 'lead',
      spawn: false,
      source: { loop: loopSrc, capabilities: ['llm.chat', 'tools'] },
    })

    // 1. Live turn.start -> session.inbox
    const s1 = applyTraceToTopology(
      base,
      [{ seq: 1, ts: '2026-12-12T00:00:01Z', agent: 'lead', session: 'lead|studio:1', kind: 'turn.start', ok: true }],
      { followLatest: true },
    )
    const inboxNode = s1.nodes.find((n) => n.op === 'session.inbox')!
    expect(s1.focusNodeId).toBe(inboxNode.id)

    // 2. Normal reply selects non-catch session.send
    const s2 = applyTraceToTopology(
      base,
      [
        { seq: 1, ts: '2026-12-12T00:00:01Z', agent: 'lead', session: 'lead|studio:1', kind: 'turn.start', ok: true },
        { seq: 2, ts: '2026-12-12T00:00:02Z', agent: 'lead', session: 'lead|studio:1', kind: 'op.end', op: 'llm.chat', ok: true, duration_ms: 50 },
        { seq: 3, ts: '2026-12-12T00:00:03Z', agent: 'lead', session: 'lead|studio:1', kind: 'op.end', op: 'tools.run', tool: 'weather', ok: true, duration_ms: 20 },
        { seq: 4, ts: '2026-12-12T00:00:04Z', agent: 'lead', session: 'lead|studio:1', kind: 'reply', ok: true },
      ],
      { followLatest: true },
    )
    const normalSend = s2.nodes.find((n) => n.op === 'session.send' && !n.detail?.includes('"err"'))!
    const catchSend = s2.nodes.find((n) => n.op === 'session.send' && n.detail?.includes('"err"'))!
    expect(s2.focusNodeId).toBe(normalSend.id)

    // 3. Error + reply selects catch session.send
    const s3 = applyTraceToTopology(
      base,
      [
        { seq: 1, ts: '2026-12-12T00:00:01Z', agent: 'lead', session: 'lead|studio:1', kind: 'turn.start', ok: true },
        { seq: 2, ts: '2026-12-12T00:00:02Z', agent: 'lead', session: 'lead|studio:1', kind: 'error', ok: false, err: 'boom' },
        { seq: 3, ts: '2026-12-12T00:00:03Z', agent: 'lead', session: 'lead|studio:1', kind: 'reply', ok: true },
      ],
      { followLatest: true },
    )
    expect(s3.focusNodeId).toBe(catchSend.id)

    // 4. Focus region & transform centering check
    const layout = layoutTopology(s2)
    const llmNode = layout.nodes.find((n) => n.op === 'llm.chat')!
    const region = computeFocusRegion(layout, llmNode.id)!
    expect(region.nodeIds.has(llmNode.id)).toBe(true)
    const tr = computeFocusTransform(layout, llmNode.id, 800, 600)!
    expect(tr.zoom).toBeGreaterThanOrEqual(1)
    expect(tr.zoom).toBeLessThanOrEqual(3)

    const s0 = Math.min(800 / layout.width, 600 / layout.height)
    const cx = region.x + region.w / 2
    const cy = region.y + region.h / 2
    const screenOffsetX = (cx - layout.width / 2) * s0 * tr.zoom + tr.panX
    const screenOffsetY = (cy - layout.height / 2) * s0 * tr.zoom + tr.panY
    expect(Math.abs(screenOffsetX)).toBeLessThanOrEqual(2)
    expect(Math.abs(screenOffsetY)).toBeLessThanOrEqual(2)
  })
})
