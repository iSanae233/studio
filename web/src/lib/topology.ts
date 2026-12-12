import type { AgentRow, Channel, ScriptPackage, StateSession, TraceEvent } from '@/api/types'
import { splitList } from '@/lib/format'
import { inferLoopEntry } from '@/screens/builder/loopFiles'
import type { AgentDraft } from '@/screens/projects/model'
import { extractLoopFlow } from '@/script/loopFlow'
import { extractLoopModules } from '@/script/topology'
import { lookup } from '@/script/api'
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
  | 'entry'
  | 'decision'
  | 'helper'
  | 'catch'
  | 'exit'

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
  detail?: string
  op?: string
  ops?: string[]
  helperName?: string
  expanded?: boolean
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
  kind: 'ingress' | 'contact' | 'spawn' | 'import' | 'capability' | 'op' | 'flow' | 'true' | 'false' | 'case' | 'loop' | 'catch'
  label?: string
  ops?: string[]
  source: TopologySource
  warning?: string
  live: EdgeLiveStats
}

export interface TopologyGraph {
  scope: 'project' | 'loop'
  mode?: 'modules' | 'flow'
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
  labelW: number
  labelH: number
}

export interface TopologyLayout {
  width: number
  height: number
  nodes: PositionedNode[]
  edges: PositionedEdge[]
}

interface ResourceDefaults {
  model?: string
  memory?: string
  shell?: string
  safety?: string
}

const GENERIC_CONFIG_LABELS = new Set(['model', 'memory', 'safety', 'shell', 'ssh', 'net', 'skill'])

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

function formatCollapsedLabel(ops: string[]): string {
  if (ops.length === 0) return ''
  const specific = ops.filter((o) => !GENERIC_CONFIG_LABELS.has(o))
  const list = specific.length > 0 ? specific : ops
  if (list.length === 1) return list[0]
  return `${list[0]} +${list.length - 1}`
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
  const id = `${edge.from}->${edge.to}`
  const existing = map.get(id)
  if (existing) {
    if (sourcePriority(edge.source) > sourcePriority(existing.source)) {
      existing.source = edge.source
      existing.kind = edge.kind
    }
    const nextOps = [...(existing.ops ?? [])]
    const incoming = edge.ops ?? (edge.label ? [edge.label] : [])
    for (const op of incoming) {
      if (op && !nextOps.includes(op)) nextOps.push(op)
    }
    existing.ops = nextOps
    existing.label = formatCollapsedLabel(nextOps)
    if (edge.warning) {
      if (!existing.warning) existing.warning = edge.warning
      else if (!existing.warning.includes(edge.warning)) existing.warning = `${existing.warning}; ${edge.warning}`
    }
    return existing
  }
  const ops = edge.ops ?? (edge.label ? [edge.label] : [])
  const created: TopologyEdge = {
    id,
    ...edge,
    ops,
    label: formatCollapsedLabel(ops),
    live: { ...emptyEdgeLive(), ...edge.live },
  }
  map.set(id, created)
  return created
}

function draftKey(name: string, spawn: boolean): string {
  return `${spawn ? 'spawn' : 'agent'}:${name}`
}

function opResourceMapping(
  op: string,
  target?: string,
  defaults?: ResourceDefaults,
  tool?: string,
): {
  nodeId: string
  kind: TopologyNodeKind
  label: string
  subtitle?: string
  edgeKind: TopologyEdge['kind']
  edgeLabel: string
  jump?: TopologyJumpTarget
} | null {
  if (op.startsWith('llm.')) {
    const m = defaults?.model || 'default'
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
    const configuredMem = defaults?.memory && defaults.memory !== 'none' ? defaults.memory : ''
    const label = target || configuredMem || (op.startsWith('memory.') ? 'memory' : 'store')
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
    const label = target || defaults?.shell || 'sandbox'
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
 *
 * Columns:
 * - Col 0: Ingress (Channels)
 * - Col 1: Actors (Agents + Spawn Profiles + Peer Contacts)
 * - Col 2: Resources & Packages (Models, Memory, Safety, Tools, Shell, Files, HTTP, Packages)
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
      column: 1,
      source: 'config',
      persistent: row.persistent,
      jump: { kind: 'agent-loop', name: row.name, spawn, file: entryFile },
      live: { busySessions: counts.busy, idleSessions: counts.idle },
    })

    const form = draft?.form
    const rawCaps = form ? form.capabilities : (row.capabilities ?? [])
    const caps = new Set(rawCaps.length > 0 ? rawCaps : (input.defaultCapabilities ?? []))

    const modelName = form?.model || row.model
    if (modelName) {
      addNode(nodes, {
        id: `model:${modelName}`,
        kind: 'model',
        label: modelName,
        subtitle: 'model',
        column: 2,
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
          column: 2,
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
          column: 2,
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
          column: 2,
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
          column: 2,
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
          column: 2,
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
          column: 2,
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
          column: 1,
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
          column: 2,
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

      const defaults: ResourceDefaults = {
        model: modelName,
        memory: form?.memory,
        shell: form?.shell,
        safety: form?.safety,
      }
      for (const calls of Object.values(modGraph.callsByFile)) {
        for (const c of calls) {
          const mapped = opResourceMapping(c.op, c.target, defaults, c.op === 'tools.run' ? c.target : undefined)
          if (!mapped) continue
          const missingCap = caps.size > 0 && c.capability && !caps.has(c.capability)
            ? `missing capability: ${c.capability}`
            : undefined
          const targetCol = mapped.kind === 'agent' || mapped.kind === 'spawn' ? 1 : 2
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
      column: 1,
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
 * Builds a single-agent Loop Map showing channels (Col 0), entry loop (Col 1),
 * imported modules & packages (Col 2), and host-op call targets (Col 3).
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
  const defaults: ResourceDefaults = {
    model: draft?.form.model || 'default',
    memory: draft?.form.memory,
    shell: draft?.form.shell,
    safety: draft?.form.safety,
  }

  for (const file of modGraph.files) {
    const isEntry = file === entryFile
    addNode(nodes, {
      id: `mod:${file}`,
      kind: 'module',
      label: isEntry ? `★ ${file}` : file,
      subtitle: isEntry ? 'entry loop' : 'module',
      column: isEntry ? 1 : 2,
      source: 'static',
      jump: { kind: 'agent-loop', name: input.agentName, spawn: input.spawn, file },
    })
  }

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
        column: 2,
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
      const mapped = opResourceMapping(c.op, c.target, defaults, c.op === 'tools.run' ? c.target : undefined)
      const targetNodeId = mapped ? mapped.nodeId : `op:${c.op}`
      const targetKind: TopologyNodeKind = mapped ? mapped.kind : 'op'
      const targetLabel = mapped ? mapped.label : c.op
      const targetSub = mapped ? mapped.subtitle : 'host op'
      const missingCap = caps.size > 0 && c.capability && !caps.has(c.capability)
        ? `missing capability: ${c.capability}`
        : undefined

      addNode(nodes, {
        id: targetNodeId,
        kind: targetKind,
        label: targetLabel,
        subtitle: targetSub,
        column: 3,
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
    mode: 'modules',
    title: input.agentName,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
  }
}

export interface LoopFlowSource {
  loop: string
  loopFiles?: Record<string, string> | null
  loopEntry?: string
  capabilities?: readonly string[] | null
}

/**
 * Builds a dynamic control-flow graph (CFG) for a single agent's entry loop,
 * showing conditions, branches, inner tool loops, catch handlers, and
 * cross-file effectful helpers.
 */
export function buildLoopFlowTopology(input: {
  agentName: string
  spawn: boolean
  draft?: AgentDraft
  source?: LoopFlowSource
  channels?: Channel[]
  expandedHelpers?: ReadonlySet<string>
  defaultCapabilities?: readonly string[]
}): TopologyGraph {
  const nodes = new Map<string, TopologyNode>()
  const edges: TopologyEdge[] = []

  const draft = input.draft
  const src = input.source
  const loopFiles = draft ? draft.loopFiles : src?.loopFiles
  const loopText = draft ? draft.loop : (src?.loop ?? '')
  const reportedEntry = draft ? draft.loopEntry : src?.loopEntry
  const hasMultiFiles = Boolean(loopFiles && Object.keys(loopFiles).length > 0)
  const entryFile = hasMultiFiles
    ? inferLoopEntry(loopFiles!, reportedEntry)
    : (reportedEntry || 'loop.ts')
  const files = hasMultiFiles ? loopFiles! : { [entryFile]: loopText }

  const flow = extractLoopFlow(files, entryFile, { expandedHelpers: input.expandedHelpers })
  const rawCaps = draft ? draft.form.capabilities : (src?.capabilities ?? [])
  const caps = new Set(rawCaps.length > 0 ? rawCaps : (input.defaultCapabilities ?? []))

  const matchingChannels = (input.channels ?? []).filter(
    (ch) => ch.agent === input.agentName || (ch.agents ?? []).includes(input.agentName),
  )
  const hasChannels = matchingChannels.length > 0 && flow.nodes.length > 0
  const baseCol = hasChannels ? 1 : 0

  // Compute longest-path DAG column ranks ignoring 'loop' back-edges.
  const rank = new Map<string, number>()
  for (const fn of flow.nodes) rank.set(fn.id, 0)
  const forwardEdges = flow.edges.filter((e) => e.kind !== 'loop')
  for (let pass = 0; pass < flow.nodes.length; pass++) {
    let changed = false
    for (const e of forwardEdges) {
      const rFrom = rank.get(e.from)
      const rTo = rank.get(e.to)
      if (rFrom !== undefined && rTo !== undefined && rTo < rFrom + 1) {
        rank.set(e.to, rFrom + 1)
        changed = true
      }
    }
    if (!changed) break
  }

  const missingCapByNode = new Map<string, string>()
  for (const fn of flow.nodes) {
    const cap = fn.capability ?? (fn.op ? lookup(fn.op)?.capability : undefined)
    if (caps.size > 0 && cap && !caps.has(cap)) {
      missingCapByNode.set(fn.id, `missing capability: ${cap}`)
    }
    const targetFile = fn.helperFile && !fn.expanded ? fn.helperFile : fn.file
    const targetLine = fn.helperLine && !fn.expanded ? fn.helperLine : fn.line
    addNode(nodes, {
      id: fn.id,
      kind: fn.kind,
      label: fn.label,
      subtitle: fn.subtitle,
      detail: fn.detail,
      op: fn.op,
      ops: fn.ops,
      helperName: fn.helperName,
      expanded: fn.expanded,
      column: baseCol + (rank.get(fn.id) ?? 0),
      source: 'static',
      jump: {
        kind: 'agent-loop',
        name: input.agentName,
        spawn: input.spawn,
        file: targetFile,
        line: targetLine,
      },
    })
  }

  if (hasChannels && flow.nodes.length > 0) {
    const firstFlowId = flow.nodes[0].id
    for (const ch of matchingChannels) {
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
      edges.push({
        id: `${cid}->${firstFlowId}|ingress`,
        from: cid,
        to: firstFlowId,
        kind: 'ingress',
        label: ch.type,
        ops: [ch.type],
        source: 'config',
        live: emptyEdgeLive(),
      })
    }
  }

  for (const e of flow.edges) {
    const edgeKind: TopologyEdge['kind'] = e.kind === 'next' ? 'flow' : e.kind
    const warn = missingCapByNode.get(e.to)
    edges.push({
      id: `${e.from}->${e.to}|${edgeKind}|${e.label ?? ''}`,
      from: e.from,
      to: e.to,
      kind: edgeKind,
      label: e.label,
      ops: e.label ? [e.label] : [],
      source: 'static',
      warning: warn,
      live: emptyEdgeLive(),
    })
  }

  return {
    scope: 'loop',
    mode: 'flow',
    title: input.agentName,
    nodes: [...nodes.values()],
    edges,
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
    edges.set(e.id, { ...e, ops: e.ops ? [...e.ops] : undefined, live: { ...e.live } })
  }

  const aggregated = aggregateTraceEvents(events)
  const activeSeq = opts?.activeSeq

  if (graph.mode === 'flow') {
    const bumpNode = (n: TopologyNode, ev: TraceEvent, isActive: boolean, running: boolean, durationMs?: number) => {
      n.live.calls++
      if (running) n.live.inFlightOps++
      if (!ev.ok || ev.err) n.live.errors++
      if (durationMs !== undefined) {
        n.live.lastMs = durationMs
        n.live.totalMs += durationMs
      }
      n.live.tokensIn += ev.tokens_in || 0
      n.live.tokensOut += ev.tokens_out || 0
      if (isActive) n.live.active = true
      for (const e of edges.values()) {
        if (e.to === n.id && e.kind !== 'loop') {
          e.live.count++
          if (running) e.live.inFlight++
          if (!ev.ok || ev.err) e.live.errors++
          if (durationMs !== undefined) e.live.lastMs = durationMs
          if (isActive) e.live.active = true
        }
      }
    }

    const entryNode =
      [...nodes.values()].find((n) => n.kind === 'entry') ??
      [...nodes.values()].find((n) => n.kind !== 'channel') ??
      null

    for (const item of aggregated) {
      const ev = item.event
      const isActive = activeSeq !== undefined && (ev.seq === activeSeq || item.startEvent?.seq === activeSeq || item.endEvent?.seq === activeSeq)

      if (item.isOp && ev.op) {
        const direct = [...nodes.values()].filter((n) => n.op === ev.op || n.ops?.includes(ev.op!))
        const targetStr = ev.tool || ev.target
        const narrowed = targetStr
          ? direct.filter((n) => n.label.includes(targetStr) || n.detail?.includes(targetStr))
          : []
        const matched = narrowed.length > 0 ? narrowed : direct
        for (const n of matched) {
          bumpNode(n, ev, isActive, item.running, item.durationMs)
        }
        continue
      }

      if (ev.kind === 'turn.start' && entryNode) {
        bumpNode(entryNode, ev, isActive, false)
      } else if (ev.kind === 'turn.skip') {
        const skipNodes = [...nodes.values()].filter((n) => n.op === 'session.skip')
        for (const n of skipNodes) bumpNode(n, ev, isActive, false)
      } else if (ev.kind === 'reply') {
        const sendNodes = [...nodes.values()].filter((n) => n.op === 'session.send')
        for (const n of sendNodes) bumpNode(n, ev, isActive, false)
      } else if (ev.kind === 'error') {
        const catchNodes = [...nodes.values()].filter((n) => n.kind === 'catch')
        const targets = catchNodes.length > 0 ? catchNodes : entryNode ? [entryNode] : []
        for (const n of targets) bumpNode(n, ev, isActive, false)
      }
    }

    return {
      ...graph,
      nodes: [...nodes.values()],
      edges: [...edges.values()],
    }
  }

  const findEntryNodeId = (agentName: string): string => {
    if (graph.scope === 'loop') {
      const entryMod = [...nodes.values()].find((n) => n.kind === 'module' && n.column === 1)
        ?? [...nodes.values()].find((n) => n.kind === 'module')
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
      column: 1,
      source: 'runtime',
    })
    return directAgent
  }

  const inferAgentDefaults = (srcNodeId: string): ResourceDefaults => {
    const defaults: ResourceDefaults = {}
    for (const e of edges.values()) {
      if (e.from !== srcNodeId) continue
      const target = nodes.get(e.to)
      if (!target) continue
      if (target.kind === 'model' && !defaults.model) defaults.model = target.label
      if (target.kind === 'memory' && !defaults.memory) defaults.memory = target.label
      if (target.kind === 'shell' && !defaults.shell) defaults.shell = target.label
    }
    return defaults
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

      const defaults = inferAgentDefaults(srcNodeId)
      if (ev.model) defaults.model = ev.model
      const mapped = opResourceMapping(ev.op, ev.target, defaults, ev.tool)
      const dstId = mapped ? mapped.nodeId : `op:${ev.op}`
      const dstCol = graph.scope === 'loop'
        ? 3
        : mapped && (mapped.kind === 'agent' || mapped.kind === 'spawn')
          ? 1
          : 2
      const dstNode = addNode(nodes, {
        id: dstId,
        kind: mapped?.kind ?? 'op',
        label: mapped?.label ?? ev.op,
        subtitle: mapped?.subtitle ?? 'host op',
        column: dstCol,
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

      const edgeKey = `${srcNodeId}->${dstId}`
      let matchedEdge = edges.get(edgeKey)
      if (!matchedEdge) {
        matchedEdge = addEdge(edges, {
          from: srcNodeId,
          to: dstId,
          kind: mapped?.edgeKind ?? 'op',
          label: ev.op,
          source: 'runtime',
        })
      } else {
        const nextOps = [...(matchedEdge.ops ?? [])]
        if (!nextOps.includes(ev.op)) {
          nextOps.push(ev.op)
          matchedEdge.ops = nextOps
          matchedEdge.label = formatCollapsedLabel(nextOps)
        }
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

const NODE_W = 208
const NODE_H = 58
const COL_GAP = 156
const ROW_GAP = 18
const PAD_X = 36
const PAD_Y = 44

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

function cubicPoint(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3
}

/**
 * Deterministic left-to-right layered column layout with:
 * - Actor ordering (agents before spawn profiles) & 2-pass barycenter crossing reduction
 * - Even port distribution on node boundaries
 * - Left-gutter arcs for same-column links
 * - Skip-column obstacle avoidance above/below intermediate columns
 * - 2D collision-free label placement
 */
export function layoutTopology(graph: TopologyGraph): TopologyLayout {
  if (graph.nodes.length === 0) {
    return { width: 420, height: 220, nodes: [], edges: [] }
  }

  const colMap = new Map<number, TopologyNode[]>()
  for (const n of graph.nodes) {
    const list = colMap.get(n.column) ?? []
    list.push(n)
    colMap.set(n.column, list)
  }
  const cols = [...colMap.keys()].sort((a, b) => a - b)
  const colRank = new Map<number, number>()
  cols.forEach((c, idx) => colRank.set(c, idx))

  const kindOrder = (k: TopologyNodeKind): number => {
    if (k === 'agent') return 0
    if (k === 'spawn') return 1
    return 2
  }
  if (graph.mode !== 'flow') {
    for (const c of cols) {
      colMap.get(c)!.sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind) || a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label))
    }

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
            const preds = graph.edges
              .filter((e) => e.to === nid && e.from !== nid && (colRank.get(graph.nodes.find((x) => x.id === e.from)?.column ?? -1) ?? -1) < ci)
              .map((e) => indexOf.get(e.from))
            const valid = preds.filter((x): x is number => x !== undefined)
            return valid.length ? valid.reduce((s, x) => s + x, 0) / valid.length : (indexOf.get(nid) ?? 0)
          }
          return avg(a.id) - avg(b.id)
        })
      }
      refreshIndices()
    }
  }

  // Reserve extra top/bottom space if skip-column or backward loop edges exist.
  const hasSkipOrBackEdges = graph.edges.some((e) => {
    const s = graph.nodes.find((n) => n.id === e.from)
    const d = graph.nodes.find((n) => n.id === e.to)
    if (!s || !d) return false
    const sRank = colRank.get(s.column) ?? 0
    const dRank = colRank.get(d.column) ?? 0
    return dRank < sRank || Math.abs(dRank - sRank) >= 2
  })
  const topPad = hasSkipOrBackEdges ? PAD_Y + 44 : PAD_Y
  const botPad = hasSkipOrBackEdges ? PAD_Y + 48 : PAD_Y

  const maxRows = Math.max(...cols.map((c) => colMap.get(c)!.length))
  const contentHeight = maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP
  const totalHeight = Math.max(240, topPad + botPad + contentHeight)
  const totalWidth = Math.max(440, PAD_X * 2 + cols.length * NODE_W + Math.max(0, cols.length - 1) * COL_GAP)

  const posMap = new Map<string, PositionedNode>()
  const positionedNodes: PositionedNode[] = []
  const colBounds = new Map<number, { minY: number; maxY: number }>()

  cols.forEach((col, colIdx) => {
    const list = colMap.get(col)!
    const colHeight = list.length * NODE_H + Math.max(0, list.length - 1) * ROW_GAP
    const startY = Math.max(topPad, Math.round((totalHeight - colHeight) / 2))
    const x = PAD_X + colIdx * (NODE_W + COL_GAP)
    let minY = Infinity
    let maxY = -Infinity
    list.forEach((n, rowIdx) => {
      const y = startY + rowIdx * (NODE_H + ROW_GAP)
      const pn: PositionedNode = { ...n, x, y, w: NODE_W, h: NODE_H }
      posMap.set(n.id, pn)
      positionedNodes.push(pn)
      if (y < minY) minY = y
      if (y + NODE_H > maxY) maxY = y + NODE_H
    })
    colBounds.set(colIdx, { minY, maxY })
  })

  // Distribute ports per side (left vs right) sorted by opposite endpoint Y.
  const outPortY = new Map<string, number>()
  const inPortY = new Map<string, number>()
  for (const n of positionedNodes) {
    const leftPorts: { edgeId: string; dir: 'in' | 'out'; otherY: number }[] = []
    const rightPorts: { edgeId: string; dir: 'in' | 'out'; otherY: number }[] = []

    for (const e of graph.edges) {
      if (e.from === e.to) continue
      if (e.from === n.id) {
        const dst = posMap.get(e.to)
        if (!dst) continue
        const nRank = colRank.get(n.column) ?? 0
        const dRank = colRank.get(dst.column) ?? 0
        if (dRank > nRank) rightPorts.push({ edgeId: e.id, dir: 'out', otherY: dst.y })
        else leftPorts.push({ edgeId: e.id, dir: 'out', otherY: dst.y })
      } else if (e.to === n.id) {
        const src = posMap.get(e.from)
        if (!src) continue
        const nRank = colRank.get(n.column) ?? 0
        const sRank = colRank.get(src.column) ?? 0
        if (sRank > nRank) rightPorts.push({ edgeId: e.id, dir: 'in', otherY: src.y })
        else leftPorts.push({ edgeId: e.id, dir: 'in', otherY: src.y })
      }
    }

    for (const list of [leftPorts, rightPorts]) {
      list.sort((a, b) => a.otherY - b.otherY || a.edgeId.localeCompare(b.edgeId))
      list.forEach((p, idx) => {
        const frac = (idx + 1) / (list.length + 1)
        const py = n.y + 8 + frac * (n.h - 16)
        if (p.dir === 'out') outPortY.set(p.edgeId, py)
        else inPortY.set(p.edgeId, py)
      })
    }
  }

  const nodeObs: Rect[] = positionedNodes.map((n) => ({ x: n.x - 6, y: n.y - 4, w: n.w + 12, h: n.h + 8 }))
  const placedLabels: Rect[] = []

  const placeLabel = (
    p0x: number, p0y: number,
    p1x: number, p1y: number,
    p2x: number, p2y: number,
    p3x: number, p3y: number,
    labelText: string,
  ): { x: number; y: number; w: number; h: number } => {
    const w = Math.max(48, labelText.length * 6.6 + 16)
    const h = 18
    const candidates = [0.5, 0.36, 0.64, 0.25, 0.75]
    for (const t of candidates) {
      const lx = cubicPoint(p0x, p1x, p2x, p3x, t)
      const ly = cubicPoint(p0y, p1y, p2y, p3y, t)
      const box: Rect = { x: lx - w / 2, y: ly - h / 2, w, h }
      if (!nodeObs.some((nb) => rectsOverlap(box, nb)) && !placedLabels.some((lb) => rectsOverlap(box, lb))) {
        placedLabels.push(box)
        return { x: lx, y: ly, w, h }
      }
    }
    // Fallback: nudge vertically and horizontally around midpoint until free of nodes and prior labels.
    const baseX = cubicPoint(p0x, p1x, p2x, p3x, 0.5)
    const baseY = cubicPoint(p0y, p1y, p2y, p3y, 0.5)
    for (let step = 1; step <= 28; step++) {
      for (const dir of [1, -1]) {
        const ly = baseY + dir * step * 20
        const box: Rect = { x: baseX - w / 2, y: ly - h / 2, w, h }
        if (!nodeObs.some((nb) => rectsOverlap(box, nb)) && !placedLabels.some((lb) => rectsOverlap(box, lb))) {
          placedLabels.push(box)
          return { x: baseX, y: ly, w, h }
        }
      }
    }
    for (let xStep = 1; xStep <= 6; xStep++) {
      for (const xDir of [-1, 1]) {
        const lx = baseX + xDir * xStep * (w * 0.65)
        for (let yStep = 0; yStep <= 8; yStep++) {
          for (const yDir of [1, -1]) {
            const ly = baseY + yDir * yStep * 20
            const box: Rect = { x: lx - w / 2, y: ly - h / 2, w, h }
            if (!nodeObs.some((nb) => rectsOverlap(box, nb)) && !placedLabels.some((lb) => rectsOverlap(box, lb))) {
              placedLabels.push(box)
              return { x: lx, y: ly, w, h }
            }
          }
        }
      }
    }
    const box: Rect = { x: baseX - w / 2, y: baseY - h / 2, w, h }
    placedLabels.push(box)
    return { x: baseX, y: baseY, w, h }
  }

  const positionedEdges: PositionedEdge[] = []
  let sameColCounter = 0
  let skipTopLane = 0
  let skipBotLane = 0
  let backBotLane = 0
  let minRoutedY = 0
  let maxRoutedY = totalHeight

  for (const e of graph.edges) {
    const src = posMap.get(e.from)
    const dst = posMap.get(e.to)
    if (!src || !dst) continue

    const labelText = e.label || ''
    let x1: number
    let y1: number
    let x2: number
    let y2: number
    let cx1 = 0
    let cy1 = 0
    let cx2 = 0
    let cy2 = 0

    if (src.id === dst.id) {
      x1 = src.x + src.w / 2
      y1 = src.y
      x2 = src.x + src.w / 2
      y2 = src.y
      cx1 = x1 - 28
      cy1 = y1 - 44
      cx2 = x1 + 28
      cy2 = y1 - 44
    } else if (Math.abs(src.x - dst.x) < 10) {
      // Same-column edge: route cleanly into the left gutter so it never crosses right-hand fan-outs.
      x1 = src.x
      y1 = outPortY.get(e.id) ?? (src.y + src.h / 2)
      x2 = dst.x
      y2 = inPortY.get(e.id) ?? (dst.y + dst.h / 2)
      const bow = Math.min(92, 38 + (sameColCounter % 4) * 14 + Math.abs(y2 - y1) * 0.12)
      sameColCounter++
      cx1 = x1 - bow
      cy1 = y1
      cx2 = x2 - bow
      cy2 = y2
    } else {
      const srcColIdx = colRank.get(src.column) ?? 0
      const dstColIdx = colRank.get(dst.column) ?? 0
      const forward = dstColIdx > srcColIdx

      if (!forward) {
        // Backward loop edge: route cleanly below all spanned columns so it never crosses intermediate cards.
        x1 = src.x
        y1 = outPortY.get(e.id) ?? (src.y + src.h * 0.72)
        x2 = dst.x + dst.w
        y2 = inPortY.get(e.id) ?? (dst.y + dst.h * 0.72)
        let spanMaxY = Math.max(src.y + src.h, dst.y + dst.h)
        for (let ci = dstColIdx; ci <= srcColIdx; ci++) {
          const b = colBounds.get(ci)
          if (b && b.maxY > spanMaxY) spanMaxY = b.maxY
        }
        const laneY = spanMaxY + 34 + (backBotLane++ % 6) * 24
        cx1 = x1 - 40
        cy1 = laneY
        cx2 = x2 + 40
        cy2 = laneY
        if (laneY + 24 > maxRoutedY) maxRoutedY = laneY + 24
      } else {
        x1 = src.x + src.w
        y1 = outPortY.get(e.id) ?? (src.y + src.h / 2)
        x2 = dst.x
        y2 = inPortY.get(e.id) ?? (dst.y + dst.h / 2)

        let routedAround = false
        if (dstColIdx - srcColIdx >= 2) {
          let obsMinY = Infinity
          let obsMaxY = -Infinity
          for (let ci = srcColIdx + 1; ci < dstColIdx; ci++) {
            const b = colBounds.get(ci)
            if (b) {
              if (b.minY < obsMinY) obsMinY = b.minY
              if (b.maxY > obsMaxY) obsMaxY = b.maxY
            }
          }
          const midY = (y1 + y2) / 2
          if (obsMinY < Infinity && midY >= obsMinY - 12 && midY <= obsMaxY + 12) {
            routedAround = true
            const goTop = Math.abs(midY - obsMinY) <= Math.abs(obsMaxY - midY)
            const laneY = goTop
              ? obsMinY - 26 - (skipTopLane++ % 4) * 16
              : obsMaxY + 26 + (skipBotLane++ % 4) * 16
            const dx = Math.abs(x2 - x1)
            cx1 = x1 + dx * 0.28
            cx2 = x2 - dx * 0.28
            cy1 = laneY
            cy2 = laneY
            if (laneY - 16 < minRoutedY) minRoutedY = laneY - 16
            if (laneY + 16 > maxRoutedY) maxRoutedY = laneY + 16
          }
        }

        if (!routedAround) {
          const dx = Math.max(44, Math.abs(x2 - x1) * 0.45)
          cx1 = x1 + dx
          cy1 = y1
          cx2 = x2 - dx
          cy2 = y2
        }
      }
    }

    const path = `M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}`
    const lbl = placeLabel(x1, y1, cx1, cy1, cx2, cy2, x2, y2, labelText)
    if (lbl.y - lbl.h / 2 - 8 < minRoutedY) minRoutedY = lbl.y - lbl.h / 2 - 8
    if (lbl.y + lbl.h / 2 + 8 > maxRoutedY) maxRoutedY = lbl.y + lbl.h / 2 + 8
    positionedEdges.push({
      ...e,
      path,
      labelX: lbl.x,
      labelY: lbl.y,
      labelW: lbl.w,
      labelH: lbl.h,
    })
  }

  // If any routed curve or label extended above y=0, shift everything down uniformly.
  const shiftY = minRoutedY < 8 ? Math.ceil(8 - minRoutedY) : 0
  if (shiftY > 0) {
    for (const n of positionedNodes) n.y += shiftY
    for (const e of positionedEdges) {
      e.labelY += shiftY
      e.path = e.path.replace(
        /M ([\d.-]+) ([\d.-]+) C ([\d.-]+) ([\d.-]+), ([\d.-]+) ([\d.-]+), ([\d.-]+) ([\d.-]+)/,
        (_, x1, y1, cx1, cy1, cx2, cy2, x2, y2) =>
          `M ${x1} ${Number(y1) + shiftY} C ${cx1} ${Number(cy1) + shiftY}, ${cx2} ${Number(cy2) + shiftY}, ${x2} ${Number(y2) + shiftY}`,
      )
    }
  }

  return {
    width: totalWidth,
    height: Math.max(totalHeight + shiftY, Math.ceil(maxRoutedY + shiftY + 12)),
    nodes: positionedNodes,
    edges: positionedEdges,
  }
}
