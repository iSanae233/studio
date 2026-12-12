import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import type { Client } from '@/api/client'
import type { AgentRow, Catalog, Channel, ScriptPackage, State, TraceEvent } from '@/api/types'
import { TopologyCanvas } from '@/components/topology/TopologyCanvas'
import { Button, Chip, Segmented, Select } from '@/components/ui'
import { t } from '@/i18n'
import {
  applyTraceToTopology,
  buildLoopFlowTopology,
  buildLoopTopology,
  buildProjectTopology,
  filterTopology,
  type TopologyFilter,
  type TopologyJumpTarget,
} from '@/lib/topology'
import type { AgentDraft } from './model'

type TopoScope = 'project' | 'loop'
type LoopTopoMode = 'flow' | 'modules'

export function TopologyView({
  projectName,
  agents,
  spawns,
  drafts,
  packages,
  client,
  catalog,
  initialAgent,
  onEnsureDrafts,
  onJump,
}: {
  projectName: string
  agents: AgentRow[]
  spawns: AgentRow[]
  drafts: Record<string, AgentDraft>
  packages: ScriptPackage[]
  client: Client
  catalog: Catalog
  initialAgent?: string
  onEnsureDrafts: (items: { name: string; spawn: boolean }[]) => Promise<void>
  onJump: (target: TopologyJumpTarget) => void
}) {
  const [scope, setScope] = useState<TopoScope>('project')
  const [loopMode, setLoopMode] = useState<LoopTopoMode>('flow')
  const [expandedHelpers, setExpandedHelpers] = useState<Set<string>>(() => new Set())
  const [loopTarget, setLoopTarget] = useState<string>(initialAgent || agents[0]?.name || spawns[0]?.name || '')
  const [filter, setFilter] = useState<TopologyFilter>('all')
  const [liveOn, setLiveOn] = useState(true)
  const [streamStatus, setStreamStatus] = useState<'connecting' | 'live' | 'paused' | 'unavailable'>('connecting')
  const [traceEvents, setTraceEvents] = useState<TraceEvent[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [runtimeState, setRuntimeState] = useState<State | null>(null)

  const allLoopCandidates = useMemo(
    () => [
      ...agents.map((a) => ({ value: `agent:${a.name}`, label: a.name, name: a.name, spawn: false })),
      ...spawns.map((s) => ({ value: `spawn:${s.name}`, label: `${s.name} (${t('projects.sectionSpawns')})`, name: s.name, spawn: true })),
    ],
    [agents, spawns],
  )

  const selectedCandidate = useMemo(() => {
    return (
      allLoopCandidates.find((c) => c.value === loopTarget || c.name === loopTarget) ??
      allLoopCandidates[0] ??
      null
    )
  }, [allLoopCandidates, loopTarget])

  useEffect(() => {
    setExpandedHelpers(new Set())
  }, [selectedCandidate?.value])

  const handleToggleHelper = useCallback((helperName: string) => {
    setExpandedHelpers((prev) => {
      const next = new Set(prev)
      if (next.has(helperName)) next.delete(helperName)
      else next.add(helperName)
      return next
    })
  }, [])

  // Ensure all project agents/spawns have loaded drafts for static TS analysis.
  useEffect(() => {
    const missing = [
      ...agents.map((a) => ({ name: a.name, spawn: false })),
      ...spawns.map((s) => ({ name: s.name, spawn: true })),
    ].filter((x) => !drafts[`${x.spawn ? 'spawn' : 'agent'}:${x.name}`])
    if (missing.length > 0) {
      void onEnsureDrafts(missing)
    }
  }, [agents, spawns, drafts, onEnsureDrafts])

  // Fetch channels once and poll runtime state every 5s for live session counts.
  useEffect(() => {
    const ac = new AbortController()
    void client
      .channels(ac.signal)
      .then((res) => setChannels(res.channels ?? []))
      .catch(() => setChannels([]))
    const pollState = () => {
      void client
        .state(ac.signal)
        .then((st) => setRuntimeState(st))
        .catch(() => {})
    }
    pollState()
    const timer = window.setInterval(pollState, 5000)
    return () => {
      ac.abort()
      window.clearInterval(timer)
    }
  }, [client])

  // Subscribe to multi-agent live SSE trace stream.
  const projectAgentNames = useMemo(
    () => [...agents.map((a) => a.name), ...spawns.map((s) => s.name)],
    [agents, spawns],
  )

  useEffect(() => {
    if (!liveOn) {
      setStreamStatus('paused')
      return
    }
    if (projectAgentNames.length === 0) {
      setStreamStatus('paused')
      return
    }
    const ac = new AbortController()
    setStreamStatus('live')
    void client
      .streamTrace(
        { agents: projectAgentNames, recent: 60 },
        (ev) => {
          setTraceEvents((prev) => {
            const next = [...prev, ev]
            return next.length > 300 ? next.slice(next.length - 300) : next
          })
        },
        ac.signal,
      )
      .catch((err) => {
        if (ac.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return
        setStreamStatus('unavailable')
      })
    return () => ac.abort()
  }, [client, liveOn, projectAgentNames])

  const baseGraph = useMemo(() => {
    if (scope === 'loop' && selectedCandidate) {
      const draft = drafts[`${selectedCandidate.spawn ? 'spawn' : 'agent'}:${selectedCandidate.name}`]
      if (loopMode === 'flow') {
        return buildLoopFlowTopology({
          agentName: selectedCandidate.name,
          spawn: selectedCandidate.spawn,
          draft,
          channels,
          expandedHelpers,
          defaultCapabilities: catalog.default_capabilities ?? undefined,
        })
      }
      return buildLoopTopology({
        agentName: selectedCandidate.name,
        spawn: selectedCandidate.spawn,
        draft,
        channels,
        packages,
        defaultCapabilities: catalog.default_capabilities ?? undefined,
      })
    }
    return buildProjectTopology({
      title: projectName,
      agents,
      spawns,
      drafts,
      packages,
      channels,
      sessions: runtimeState?.sessions ?? [],
      defaultCapabilities: catalog.default_capabilities ?? undefined,
    })
  }, [scope, loopMode, expandedHelpers, selectedCandidate, drafts, channels, packages, catalog.default_capabilities, projectName, agents, spawns, runtimeState?.sessions])

  const scopedEvents = useMemo(() => {
    if (scope === 'loop' && selectedCandidate) {
      return traceEvents.filter((ev) => ev.agent === selectedCandidate.name)
    }
    return traceEvents
  }, [scope, selectedCandidate, traceEvents])

  const graph = useMemo(() => {
    const withTrace = applyTraceToTopology(baseGraph, scopedEvents)
    return filterTopology(withTrace, filter)
  }, [baseGraph, scopedEvents, filter])

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-bg">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface/20 px-3 py-2">
        <Segmented
          value={scope}
          onChange={setScope}
          options={[
            { value: 'project', label: t('topology.scopeProject') },
            { value: 'loop', label: t('topology.scopeLoop') },
          ]}
        />
        {scope === 'loop' && allLoopCandidates.length > 0 && (
          <>
            <Select
              aria-label={t('topology.selectAgent')}
              value={selectedCandidate?.value ?? ''}
              onChange={setLoopTarget}
              options={allLoopCandidates.map((c) => ({ value: c.value, label: c.label }))}
            />
            <Segmented
              value={loopMode}
              onChange={setLoopMode}
              options={[
                { value: 'flow', label: t('topology.loopModeFlow') },
                { value: 'modules', label: t('topology.loopModeModules') },
              ]}
            />
            {loopMode === 'flow' && expandedHelpers.size > 0 && (
              <Button size="sm" onClick={() => setExpandedHelpers(new Set())}>
                {t('topology.collapseHelpers')}
              </Button>
            )}
          </>
        )}
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('topology.filterAll') },
            { value: 'active', label: t('topology.filterActive') },
            { value: 'errors', label: t('topology.filterErrors') },
          ]}
        />
        <div className="flex-1" />
        <Chip tone={streamStatus === 'live' ? 'success' : streamStatus === 'unavailable' ? 'warning' : 'neutral'}>
          {streamStatus === 'live'
            ? t('topology.statusLive')
            : streamStatus === 'unavailable'
              ? t('topology.statusStaticOnly')
              : t('topology.statusPaused')}
        </Chip>
        <Button
          size="sm"
          icon={liveOn ? Pause : Play}
          onClick={() => setLiveOn((v) => !v)}
        >
          {liveOn ? t('topology.pause') : t('topology.resume')}
        </Button>
        <Button
          size="sm"
          icon={RotateCcw}
          disabled={traceEvents.length === 0}
          onClick={() => setTraceEvents([])}
        >
          {t('topology.clearTrace')}
        </Button>
      </div>

      <TopologyCanvas
        graph={graph}
        onJump={onJump}
        onToggleHelper={scope === 'loop' && loopMode === 'flow' ? handleToggleHelper : undefined}
      />
    </div>
  )
}
