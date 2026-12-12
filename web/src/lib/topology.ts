import type { AgentRow, Channel, ScriptPackage, StateSession, TraceEvent } from '@/api/types'
import { splitList } from '@/lib/format'
import type { AgentDraft } from '@/screens/projects/model'
import { extractLoopCalls, extractLoopModules } from '@/script/topology'
import { aggregateTraceEvents } from './trace'

export type TopologyNodeKind =
  | 'channel'
  | 'agent'
  | 'spawn'
  | 'package'
  | 'module'
  | 'model'
  | 'memory'
  | 'safety'
  | 'tool'
  | 'shell'
  | 'files'
  | 'http'
  | 'op'

export type TopologySource = 'config' | 'static' | 'runtime'

export type TopologyJumpTarget =
  | { kind: 'agent-config'; name: string; spawn: boolean }
  | { kind: 'agent-loop'; name: string; spawn: boolean; file?: string; line?: number }
  | { kind: 'package-file'; pkg: string; file: string }
  | { kind: 'route'; path: string }

export interface NodeLiveStats {
  busySessions: number
  idleSessions: number
  inFlightOps: number
  calls: number
  errors: number
  totalMs: number
  lastMs?: number
  tokensIn: number
  tokensOut: number
  active?: boolean
}

export interface EdgeLiveStats {
  inFlight: number
  count: number
  errors: number
  lastMs?: number
  active?: boolean
}

export interface TopologyNode {
  id: string
  kind: TopologyNodeKind
  label: string
  subtitle?: string
  column: number
  source: TopologySource
  persistent?: boolean
  jump?: TopologyJumpTarget
  live: NodeLiveStats
}

export interface TopologyEdge {
  id: string
  from: string
  to: string
  kind: 'ingress' | 'contact' | 'spawn' | 'import' | 'capability' | 'op'
  label?: string
  source: TopologySource
  warning?: string
  live: EdgeLiveStats
}

export interface TopologyGraph {
  scope: 'project' | 'loop'
  title: string
  nodes: TopologyNode[]
  edges: TopologyEdge[]
}

export interface PositionedNode extends TopologyNode {
  x: number
  y: number
  w: number
  h: number
}

export interface PositionedEdge extends TopologyEdge {
  path: string
  labelX: number
  labelY: number
}

export interface TopologyLayout {
  width: number
  height: number
  nodes: PositionedNode[]
  edges: PositionedEdge[]
}

function emptyNodeLive(): NodeLiveStats {
  return {
    busySessions: 0,
    idleSessions: 0,
    inFlightOps: 0,
    calls: 0,
    errors: 0,
    totalMs: 0,
    tokensIn: 0,
    tokensOut: 0,
  }
}

function emptyEdgeLive(): EdgeLiveStats {
  return {
    inFlight: 0,
    count: 0,
    errors: 0,
  }
}

function sourcePriority(s: TopologySource): number {
  if (s === 'config') return 3
  if (s === 'static') return 2
  return 1
}

function addNode(map: Map<string, TopologyNode>, node: Omit<TopologyNode, 'live'> & { live?: Partial<NodeLiveStats> }): TopologyNode {
  const existing = map.get(node.id)
  if (existing) {
    if (sourcePriority(node.source) > sourcePriority(existing.source)) {
      existing.source = node.source
    }
    if (!existing.subtitle && node.subtitle) existing.subtitle = node.subtitle
    if (!existing.jump && node.jump) existing.jump = node.jump
    if (node.persistent !== undefined) existing.persistent = node.persistent
    return existing
  }
  const created: TopologyNode = {
    ...node,
    live: { ...emptyNodeLive(), ...node.live },
  }
  map.set(node.id, created)
  return created
}

function addEdge(
  map: Map<string, TopologyEdge>,
  edge: Omit<TopologyEdge, 'id' | 'live'> & { live?: Partial<EdgeLiveStats> },
): TopologyEdge {
  const id = `${edge.from}->${edge.to}:${edge.kind}:${edge.label ?? ''}`
  const existing = map.get(id)
  if (existing) {
    if (sourcePriority(edge.source) > sourcePriority(existing.source)) {
      existing.source = edge.source
    }
    if (!existing.warning && edge.warning) existing.warning = edge.warning
    return existing
  }
  const created: TopologyEdge = {
    id,
    ...edge,
    live: { ...emptyEdgeLive(), ...edge.live },
  }
  map.set(id, created)
  return created
}

function draftKey(name: string, spawn: boolean): string {
  return `${spawn ? 'spawn' : 'agent'}:${name}`
}

function opResourceMapping(op: string, target?: string, model?: string, tool?: string): {
  nodeId: string
  kind: TopologyNodeKind
  label: string
  subtitle?: string
  edgeKind: TopologyEdge['kind']
  edgeLabel: string
  jump?: TopologyJumpTarget
} | null {
  if (op.startsWith('llm.')) {
    const m = model || 'default'
    return {
      nodeId: `model:${m}`,
      kind: 'model',
      label: m,
      subtitle: 'model',
      edgeKind: 'capability',
      edgeLabel: op,
      jump: { kind: 'route', path: '/configuration/models' },
    }
  }
  if (op === 'tools.run') {
    const t = tool || target || 'tools'
    return {
      nodeId: `tool:${t}`,
      kind: 'tool',
      label: t,
      subtitle: 'tool',
      edgeKind: 'capability',
      edgeLabel: 'tools.run',
    }
  }
  if (op === 'agent.request' || op === 'agent.send') {
    const peer = (target || '').replace(/^agent:/, '').trim()
    if (!peer) return null
    return {
      nodeId: `agent:${peer}`,
      kind: 'agent',
      label: peer,
      subtitle: 'agent',
      edgeKind: 'contact',
      edgeLabel: op,
    }
  }
  if (op === 'agent.spawn') {
    const prof = (target || '').trim()
    if (!prof) return null
    return {
      nodeId: `spawn:${prof}`,
      kind: 'spawn',
      label: prof,
      subtitle: 'spawn',
      edgeKind: 'spawn',
      edgeLabel: 'agent.spawn',
    }
  }
  if (op.startsWith('memory.') || op.startsWith('store.')) {
    const label = target || (op.startsWith('memory.') ? 'memory' : 'store')
    return {
      nodeId: `memory:${label}`,
      kind: 'memory',
      label,
      subtitle: op.startsWith('memory.') ? 'memory' : 'store',
      edgeKind: 'capability',
      edgeLabel: op,
      jump: { kind: 'route', path: '/configuration/memory' },
    }
  }
  if (op.startsWith('shell.')) {
    const label = target || 'sandbox'
    return {
      nodeId: `shell:${label}`,
      kind: 'shell',
      label,
      subtitle: 'shell',
      edgeKind: 'capability',
      edgeLabel: op,
    }
  }
  if (op.startsWith('files.')) {
    const label = target || 'workspace'
    return {
      nodeId: `files:${label}`,
      kind: 'files',
      label,
      subtitle: 'files',
      edgeKind: 'capability',
      edgeLabel: op,
    }
  }
  if (op.startsWith('http.') || op.startsWith('search.') || op.startsWith('browser.')) {
    const label = target || op.split('.')[0]
    return {
      nodeId: `http:${label}`,
      kind: 'http',
      label,
      subtitle: op.split('.')[0],
      edgeKind: 'capability',
      edgeLabel: op,
    }
  }
  return null
}

/**
 * Builds the static + live-session project topology graph from project agents,
 * spawn profiles, shared packages, channels, and parsed TypeScript loop calls.
 */
export function buildProjectTopology(input: {
  title: string
  agents: AgentRow[]
  spawns: AgentRow[]
  drafts: Record<string, AgentDraft>
  packages: ScriptPackage[]
  channels: Channel[]
  sessions: StateSession[]
  defaultCapabilities?: readonly string[]
}): TopologyGraph {
  const nodes = new Map<string, TopologyNode>()
  const edges = new Map<string, TopologyEdge>()

  const allEntries: { row: AgentRow; spawn: boolean }[] = [
    ...input.agents.map((row) => ({ row, spawn: false })),
    ...input.spawns.map((row) => ({ row, spawn: true })),
  ]

  const projectAgentNames = new Set(input.agents.map((a) => a.name))
  const projectSpawnNames = new Set(input.spawns.map((s) => s.name))
  const pkgByName = new Map(input.packages.map((p) => [p.name, p]))

  // Session counts per agent & live parent -> child spawn edges.
  const sessionByAgent = new Map<string, { busy: number; idle: number }>()
  const sessionAgentById = new Map<string, string>()
  for (const s of input.sessions) {
    sessionAgentById.set(s.session_id, s.agent)
    const cur = sessionByAgent.get(s.agent) ?? { busy: 0, idle: 0 }
    if (s.busy) cur.busy++
    else cur.idle++
    sessionByAgent.set(s.agent, cur)
  }

  for (const { row, spawn } of allEntries) {
    const nid = spawn ? `spawn:${row.name}` : `agent:${row.name}`
    const draft = input.drafts[draftKey(row.name, spawn)]
    const counts = sessionByAgent.get(row.name) ?? { busy: 0, idle: 0 }
    const entryFile = draft?.loopEntry || 'loop.ts'

    addNode(nodes, {
      id: nid,
      kind: spawn ? 'spawn' : 'agent',
      label: row.name,
      subtitle: spawn ? 'spawn profile' : row.persistent ? 'daemon' : 'agent',
      column: spawn ? 2 : 1,
      source: 'config',
      persistent: row.persistent,
      jump: { kind: 'agent-loop', name: row.name, spawn, file: entryFile },
      live: { busySessions: counts.busy, idleSessions: counts.idle },
    })

    const form = draft?.form
    const rawCaps = form ? form.capabilities : (row.capabilities ?? [])
    const caps = new Set(rawCaps.length > 0 ? rawCaps : (input.defaultCapabilities ?? []))

    // Config-declared model.
    const modelName = form?.model || row.model
    if (modelName) {
      addNode(nodes, {
        id: `model:${modelName}`,
        kind: 'model',
        label: modelName,
        subtitle: 'model',
        column: 3,
        source: 'config',
        jump: { kind: 'route', path: '/configuration/models' },
      })
      addEdge(edges, {
        from: nid,
        to: `model:${modelName}`,
        kind: 'capability',
        label: 'model',
        source: 'config',
      })
    }

    if (form) {
      if (form.memory && form.memory !== 'none') {
        addNode(nodes, {
          id: `memory:${form.memory}`,
          kind: 'memory',
          label: form.memory,
          subtitle: 'memory',
          column: 3,
          source: 'config',
          jump: { kind: 'route', path: '/configuration/memory' },
        })
        addEdge(edges, {
          from: nid,
          to: `memory:${form.memory}`,
          kind: 'capability',
          label: 'memory',
          source: 'config',
        })
      }
      if (form.safety && form.safety !== 'none') {
        addNode(nodes, {
          id: `safety:${form.safety}`,
          kind: 'safety',
          label: form.safety,
          subtitle: 'safety',
          column: 3,
          source: 'config',
          jump: { kind: 'route', path: '/configuration/safety' },
        })
        addEdge(edges, {
          from: nid,
          to: `safety:${form.safety}`,
          kind: 'capability',
          label: 'safety',
          source: 'config',
        })
      }
      if (form.shell) {
        addNode(nodes, {
          id: `shell:${form.shell}`,
          kind: 'shell',
          label: form.shell,
          subtitle: 'shell',
          column: 3,
          source: 'config',
        })
        addEdge(edges, {
          from: nid,
          to: `shell:${form.shell}`,
          kind: 'capability',
          label: 'shell',
          source: 'config',
        })
      }
      if (form.ssh) {
        addNode(nodes, {
          id: `shell:ssh:${form.ssh}`,
          kind: 'shell',
          label: form.ssh,
          subtitle: 'ssh',
          column: 3,
          source: 'config',
        })
        addEdge(edges, {
          from: nid,
          to: `shell:ssh:${form.ssh}`,
          kind: 'capability',
          label: 'ssh',
          source: 'config',
        })
      }
      if (form.net) {
        addNode(nodes, {
          id: `http:net:${form.net}`,
          kind: 'http',
          label: form.net,
          subtitle: 'net acl',
          column: 3,
          source: 'config',
        })
        addEdge(edges, {
          from: nid,
          to: `http:net:${form.net}`,
          kind: 'capability',
          label: 'net',
          source: 'config',
        })
      }
      for (const sk of form.skills) {
        addNode(nodes, {
          id: `tool:${sk}`,
          kind: 'tool',
          label: sk,
          subtitle: 'skill',
          column: 3,
          source: 'config',
        })
        addEdge(edges, {
          from: nid,
          to: `tool:${sk}`,
          kind: 'capability',
          label: 'skill',
          source: 'config',
        })
      }
      for (const peer of splitList(form.canContact)) {
        const peerIsSpawn = projectSpawnNames.has(peer) && !projectAgentNames.has(peer)
        const pid = peerIsSpawn ? `spawn:${peer}` : `agent:${peer}`
        addNode(nodes, {
          id: pid,
          kind: peerIsSpawn ? 'spawn' : 'agent',
          label: peer,
          subtitle: peerIsSpawn ? 'spawn profile' : 'peer agent',
          column: 2,
          source: 'config',
          jump: { kind: 'agent-config', name: peer, spawn: peerIsSpawn },
        })
        addEdge(edges, {
          from: nid,
          to: pid,
          kind: 'contact',
          label: 'can_contact',
          source: 'config',
        })
      }
    }

    // Static TS loop analysis for imports and host calls.
    if (draft) {
      const files = draft.loopFiles && Object.keys(draft.loopFiles).length > 0
        ? draft.loopFiles
        : { [entryFile]: draft.loop }
      const modGraph = extractLoopModules(files, entryFile)
      for (const imp of modGraph.imports) {
        if (imp.kind !== 'package') continue
        const pkg = pkgByName.get(imp.to)
        const pkgFile = pkg?.files?.[0]?.path || 'index.ts'
        addNode(nodes, {
          id: `pkg:${imp.to}`,
          kind: 'package',
          label: imp.to,
          subtitle: 'package',
          column: 1,
          source: 'static',
          jump: { kind: 'package-file', pkg: imp.to, file: pkgFile },
        })
        addEdge(edges, {
          from: nid,
          to: `pkg:${imp.to}`,
          kind: 'import',
          label: 'import',
          source: 'static',
        })
      }

      for (const calls of Object.values(modGraph.callsByFile)) {
        for (const c of calls) {
          const mapped = opResourceMapping(c.op, c.target, modelName, c.op === 'tools.run' ? c.target : undefined)
          if (!mapped) continue
          const missingCap = c.capability && !caps.has(c.capability) ? `missing capability: ${c.capability}` : undefined
          const targetCol = mapped.kind === 'agent' || mapped.kind === 'spawn' ? 2 : 3
          addNode(nodes, {
            id: mapped.nodeId,
            kind: mapped.kind,
            label: mapped.label,
            subtitle: mapped.subtitle,
            column: targetCol,
            source: 'static',
            jump: mapped.jump,
          })
          addEdge(edges, {
            from: nid,
            to: mapped.nodeId,
            kind: mapped.edgeKind,
            label: mapped.edgeLabel,
            source: 'static',
            warning: missingCap,
          })
        }
      }
    }
  }

  // Ingress channels targeting project agents.
  for (const ch of input.channels) {
    const targets = new Set<string>()
    if (ch.agent && projectAgentNames.has(ch.agent)) targets.add(ch.agent)
    for (const a of ch.agents ?? []) {
      if (projectAgentNames.has(a)) targets.add(a)
    }
    if (targets.size === 0) continue

    const cid = `channel:${ch.index}:${ch.name}`
    addNode(nodes, {
      id: cid,
      kind: 'channel',
      label: ch.name || ch.type,
      subtitle: ch.type,
      column: 0,
      source: 'config',
      jump: { kind: 'route', path: '/channels' },
    })
    for (const targetAgent of targets) {
      addEdge(edges, {
        from: cid,
        to: `agent:${targetAgent}`,
        kind: 'ingress',
        label: ch.type,
        source: 'config',
      })
    }
  }

  // Live parent -> child spawn edges from active sessions.
  for (const s of input.sessions) {
    if (!s.parent_id) continue
    const parentAgent = sessionAgentById.get(s.parent_id)
    if (!parentAgent) continue
    const fromId = projectSpawnNames.has(parentAgent) && !projectAgentNames.has(parentAgent)
      ? `spawn:${parentAgent}`
      : `agent:${parentAgent}`
    const toId = projectSpawnNames.has(s.agent) && !projectAgentNames.has(s.agent)
      ? `spawn:${s.agent}`
      : `agent:${s.agent}`
    if (!nodes.has(fromId)) continue
    addNode(nodes, {
      id: toId,
      kind: 'spawn',
      label: s.agent,
      subtitle: 'child session',
      column: 2,
      source: 'runtime',
    })
    addEdge(edges, {
      from: fromId,
      to: toId,
      kind: 'spawn',
      label: 'session',
      source: 'runtime',
    })
  }

  return {
    scope: 'project',
    title: input.title,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
  }
}

/**
 * Builds a single-agent Loop Map showing entry, module imports, shared packages,
 * and statically detected host-op call targets.
 */
export function buildLoopTopology(input: {
  agentName: string
  spawn: boolean
  draft?: AgentDraft
  channels: Channel[]
  packages: ScriptPackage[]
  defaultCapabilities?: readonly string[]
}): TopologyGraph {
  const nodes = new Map<string, TopologyNode>()
  const edges = new Map<string, TopologyEdge>()

  const draft = input.draft
  const entryFile = draft?.loopEntry || 'loop.ts'
  const files = draft
    ? (draft.loopFiles && Object.keys(draft.loopFiles).length > 0 ? draft.loopFiles : { [entryFile]: draft.loop })
    : { [entryFile]: '' }
  const modGraph = extractLoopModules(files, entryFile)
  const rawCaps = draft?.form.capabilities ?? []
  const caps = new Set(rawCaps.length > 0 ? rawCaps : (input.defaultCapabilities ?? []))
  const pkgByName = new Map(input.packages.map((p) => [p.name, p]))
  const modelName = draft?.form.model || 'default'

  for (const file of modGraph.files) {
    const isEntry = file === entryFile
    addNode(nodes, {
      id: `mod:${file}`,
      kind: 'module',
      label: isEntry ? `★ ${file}` : file,
      subtitle: isEntry ? 'entry loop' : 'module',
      column: isEntry ? 0 : 1,
      source: 'static',
      jump: { kind: 'agent-loop', name: input.agentName, spawn: input.spawn, file },
    })
  }

  // Channels feeding the entry loop.
  for (const ch of input.channels) {
    const matches = ch.agent === input.agentName || (ch.agents ?? []).includes(input.agentName)
    if (!matches) continue
    const cid = `channel:${ch.index}:${ch.name}`
    addNode(nodes, {
      id: cid,
      kind: 'channel',
      label: ch.name || ch.type,
      subtitle: ch.type,
      column: 0,
      source: 'config',
      jump: { kind: 'route', path: '/channels' },
    })
    addEdge(edges, {
      from: cid,
      to: `mod:${entryFile}`,
      kind: 'ingress',
      label: ch.type,
      source: 'config',
    })
  }

  for (const imp of modGraph.imports) {
    if (imp.kind === 'relative') {
      addEdge(edges, {
        from: `mod:${imp.from}`,
        to: `mod:${imp.to}`,
        kind: 'import',
        label: 'import',
        source: 'static',
      })
    } else {
      const pkg = pkgByName.get(imp.to)
      const pkgFile = pkg?.files?.[0]?.path || 'index.ts'
      addNode(nodes, {
        id: `pkg:${imp.to}`,
        kind: 'package',
        label: imp.to,
        subtitle: 'package',
        column: 1,
        source: 'static',
        jump: { kind: 'package-file', pkg: imp.to, file: pkgFile },
      })
      addEdge(edges, {
        from: `mod:${imp.from}`,
        to: `pkg:${imp.to}`,
        kind: 'import',
        label: 'af-import',
        source: 'static',
      })
    }
  }

  for (const [file, calls] of Object.entries(modGraph.callsByFile)) {
    for (const c of calls) {
      const mapped = opResourceMapping(c.op, c.target, modelName, c.op === 'tools.run' ? c.target : undefined)
      const targetNodeId = mapped ? mapped.nodeId : `op:${c.op}`
      const targetKind: TopologyNodeKind = mapped ? mapped.kind : 'op'
      const targetLabel = mapped ? mapped.label : c.op
      const targetSub = mapped ? mapped.subtitle : 'host op'
      const missingCap = c.capability && !caps.has(c.capability) ? `missing capability: ${c.capability}` : undefined

      addNode(nodes, {
        id: targetNodeId,
        kind: targetKind,
        label: targetLabel,
        subtitle: targetSub,
        column: 2,
        source: 'static',
        jump: mapped?.jump,
      })
      addEdge(edges, {
        from: `mod:${file}`,
        to: targetNodeId,
        kind: mapped?.edgeKind ?? 'op',
        label: c.op,
        source: 'static',
        warning: missingCap,
      })
    }
  }

  return {
    scope: 'loop',
    title: input.agentName,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
  }
}

/**
 * Overlays aggregated live or time-travel trace events onto a topology graph,
 * creating runtime-discovered nodes/edges when execution hits undeclared targets.
 */
export function applyTraceToTopology(
  graph: TopologyGraph,
  events: TraceEvent[],
  opts?: { activeSeq?: number },
): TopologyGraph {
  const nodes = new Map<string, TopologyNode>()
  const edges = new Map<string, TopologyEdge>()
  for (const n of graph.nodes) {
    nodes.set(n.id, { ...n, live: { ...n.live } })
  }
  for (const e of graph.edges) {
    edges.set(e.id, { ...e, live: { ...e.live } })
  }

  const aggregated = aggregateTraceEvents(events)
  const activeSeq = opts?.activeSeq

  const findEntryNodeId = (agentName: string): string => {
    if (graph.scope === 'loop') {
      const entryMod = [...nodes.values()].find((n) => n.kind === 'module' && n.column === 0)
      if (entryMod) return entryMod.id
    }
    const directAgent = `agent:${agentName}`
    if (nodes.has(directAgent)) return directAgent
    const directSpawn = `spawn:${agentName}`
    if (nodes.has(directSpawn)) return directSpawn
    addNode(nodes, {
      id: directAgent,
      kind: 'agent',
      label: agentName || 'agent',
      subtitle: 'runtime',
      column: graph.scope === 'loop' ? 0 : 1,
      source: 'runtime',
    })
    return directAgent
  }

  for (const item of aggregated) {
    const ev = item.event
    const isActive = activeSeq !== undefined && (ev.seq === activeSeq || item.startEvent?.seq === activeSeq || item.endEvent?.seq === activeSeq)
    const srcNodeId = findEntryNodeId(ev.agent)
    const srcNode = nodes.get(srcNodeId)!

    if (item.isOp && ev.op) {
      srcNode.live.calls++
      if (item.running) srcNode.live.inFlightOps++
      if (!ev.ok || ev.err) srcNode.live.errors++
      if (isActive) srcNode.live.active = true

      const mapped = opResourceMapping(ev.op, ev.target, ev.model, ev.tool)
      const dstId = mapped ? mapped.nodeId : `op:${ev.op}`
      const dstNode = addNode(nodes, {
        id: dstId,
        kind: mapped?.kind ?? 'op',
        label: mapped?.label ?? ev.op,
        subtitle: mapped?.subtitle ?? 'host op',
        column: graph.scope === 'loop' ? 2 : mapped && (mapped.kind === 'agent' || mapped.kind === 'spawn') ? 2 : 3,
        source: 'runtime',
        jump: mapped?.jump,
      })

      dstNode.live.calls++
      if (item.running) dstNode.live.inFlightOps++
      if (!ev.ok || ev.err) dstNode.live.errors++
      if (item.durationMs !== undefined) {
        dstNode.live.lastMs = item.durationMs
        dstNode.live.totalMs += item.durationMs
      }
      dstNode.live.tokensIn += ev.tokens_in || 0
      dstNode.live.tokensOut += ev.tokens_out || 0
      if (isActive) dstNode.live.active = true

      // Reuse an existing matching edge from src -> dst if present, else add runtime edge.
      let matchedEdge = [...edges.values()].find((e) => e.from === srcNodeId && e.to === dstId && e.label === ev.op)
        ?? [...edges.values()].find((e) => e.from === srcNodeId && e.to === dstId)
      if (!matchedEdge) {
        matchedEdge = addEdge(edges, {
          from: srcNodeId,
          to: dstId,
          kind: mapped?.edgeKind ?? 'op',
          label: ev.op,
          source: 'runtime',
        })
      }
      matchedEdge.live.count++
      if (item.running) matchedEdge.live.inFlight++
      if (!ev.ok || ev.err) matchedEdge.live.errors++
      if (item.durationMs !== undefined) matchedEdge.live.lastMs = item.durationMs
      if (isActive) matchedEdge.live.active = true
      continue
    }

    if (ev.kind === 'error' || ev.kind === 'safety' || ev.kind === 'turn.skip') {
      if (ev.kind === 'error' || !ev.ok) srcNode.live.errors++
      if (isActive) srcNode.live.active = true
    } else if (ev.kind === 'reply' || ev.kind === 'turn.start' || ev.kind === 'turn.end') {
      if (isActive) srcNode.live.active = true
    }
  }

  return {
    ...graph,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
  }
}

export type TopologyFilter = 'all' | 'active' | 'errors'

/** Filters a topology graph to only active or error-bearing nodes & edges. */
export function filterTopology(graph: TopologyGraph, filter: TopologyFilter): TopologyGraph {
  if (filter === 'all') return graph
  const keepEdge = (e: TopologyEdge) => {
    if (filter === 'active') return e.live.inFlight > 0 || e.live.count > 0 || !!e.live.active
    return e.live.errors > 0 || !!e.warning
  }
  const keepNode = (n: TopologyNode) => {
    if (filter === 'active') {
      return n.live.busySessions > 0 || n.live.inFlightOps > 0 || n.live.calls > 0 || !!n.live.active
    }
    return n.live.errors > 0
  }

  const keptEdges = graph.edges.filter(keepEdge)
  const keptNodeIds = new Set<string>()
  for (const n of graph.nodes) {
    if (keepNode(n)) keptNodeIds.add(n.id)
  }
  for (const e of keptEdges) {
    keptNodeIds.add(e.from)
    keptNodeIds.add(e.to)
  }
  return {
    ...graph,
    nodes: graph.nodes.filter((n) => keptNodeIds.has(n.id)),
    edges: keptEdges.filter((e) => keptNodeIds.has(e.from) && keptNodeIds.has(e.to)),
  }
}

const NODE_W = 204
const NODE_H = 64
const COL_GAP = 108
const ROW_GAP = 22
const PAD_X = 28
const PAD_Y = 28

/**
 * Deterministic left-to-right layered column layout with 2-pass barycenter
 * ordering to reduce edge crossings.
 */
export function layoutTopology(graph: TopologyGraph): TopologyLayout {
  if (graph.nodes.length === 0) {
    return { width: 400, height: 220, nodes: [], edges: [] }
  }

  const colMap = new Map<number, TopologyNode[]>()
  for (const n of graph.nodes) {
    const list = colMap.get(n.column) ?? []
    list.push(n)
    colMap.set(n.column, list)
  }
  const cols = [...colMap.keys()].sort((a, b) => a - b)
  for (const c of cols) {
    colMap.get(c)!.sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label))
  }

  // Two-pass barycenter ordering to minimize crossings.
  const indexOf = new Map<string, number>()
  const refreshIndices = () => {
    for (const c of cols) {
      colMap.get(c)!.forEach((n, idx) => indexOf.set(n.id, idx))
    }
  }
  refreshIndices()
  for (let pass = 0; pass < 2; pass++) {
    for (let ci = 1; ci < cols.length; ci++) {
      const list = colMap.get(cols[ci])!
      list.sort((a, b) => {
        const avg = (nid: string) => {
          const preds = graph.edges.filter((e) => e.to === nid && e.from !== nid).map((e) => indexOf.get(e.from))
          const valid = preds.filter((x): x is number => x !== undefined)
          return valid.length ? valid.reduce((s, x) => s + x, 0) / valid.length : (indexOf.get(nid) ?? 0)
        }
        return avg(a.id) - avg(b.id)
      })
    }
    refreshIndices()
  }

  const maxRows = Math.max(...cols.map((c) => colMap.get(c)!.length))
  const totalHeight = Math.max(240, PAD_Y * 2 + maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP)
  const totalWidth = Math.max(420, PAD_X * 2 + cols.length * NODE_W + Math.max(0, cols.length - 1) * COL_GAP)

  const posMap = new Map<string, PositionedNode>()
  const positionedNodes: PositionedNode[] = []
  cols.forEach((col, colIdx) => {
    const list = colMap.get(col)!
    const colHeight = list.length * NODE_H + Math.max(0, list.length - 1) * ROW_GAP
    const startY = Math.max(PAD_Y, Math.round((totalHeight - colHeight) / 2))
    const x = PAD_X + colIdx * (NODE_W + COL_GAP)
    list.forEach((n, rowIdx) => {
      const y = startY + rowIdx * (NODE_H + ROW_GAP)
      const pn: PositionedNode = { ...n, x, y, w: NODE_W, h: NODE_H }
      posMap.set(n.id, pn)
      positionedNodes.push(pn)
    })
  })

  const positionedEdges: PositionedEdge[] = []
  for (const e of graph.edges) {
    const src = posMap.get(e.from)
    const dst = posMap.get(e.to)
    if (!src || !dst) continue

    if (src.id === dst.id) {
      const sx = src.x + src.w / 2
      const sy = src.y
      const path = `M ${sx} ${sy} C ${sx - 28} ${sy - 44}, ${sx + 28} ${sy - 44}, ${sx} ${sy}`
      positionedEdges.push({ ...e, path, labelX: sx, labelY: sy - 34 })
      continue
    }

    if (Math.abs(src.x - dst.x) < 10) {
      // Same-column edge (e.g., agent <-> peer or module -> sibling module): draw clean side arc.
      const x1 = src.x + src.w
      const y1 = src.y + src.h / 2
      const x2 = dst.x + dst.w
      const y2 = dst.y + dst.h / 2
      const bow = Math.min(84, 34 + Math.abs(y2 - y1) * 0.25)
      const path = `M ${x1} ${y1} C ${x1 + bow} ${y1}, ${x2 + bow} ${y2}, ${x2} ${y2}`
      positionedEdges.push({ ...e, path, labelX: x1 + bow * 0.72, labelY: (y1 + y2) / 2 })
      continue
    }

    const forward = dst.x > src.x
    const x1 = forward ? src.x + src.w : src.x
    const y1 = src.y + src.h / 2
    const x2 = forward ? dst.x : dst.x + dst.w
    const y2 = dst.y + dst.h / 2
    const dx = Math.max(40, Math.abs(x2 - x1) * 0.48)
    const cx1 = forward ? x1 + dx : x1 - dx
    const cx2 = forward ? x2 - dx : x2 + dx
    const path = `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`
    positionedEdges.push({ ...e, path, labelX: (x1 + x2) / 2, labelY: (y1 + y2) / 2 - 8 })
  }

  return {
    width: totalWidth,
    height: totalHeight,
    nodes: positionedNodes,
    edges: positionedEdges,
  }
}
