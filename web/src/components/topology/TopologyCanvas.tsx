import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  ChevronDown,
  ChevronRight,
  CornerDownLeft,
  Cpu,
  Database,
  FileCode2,
  FolderOpen,
  GitBranch,
  Globe,
  Inbox,
  Maximize2,
  Package,
  Radio,
  Shield,
  Terminal,
  Workflow,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Button, Chip, IconButton, cx } from '@/components/ui'
import { t } from '@/i18n'
import {
  computeFocusRegion,
  computeFocusTransform,
  layoutTopology,
  type PositionedNode,
  type TopologyGraph,
  type TopologyJumpTarget,
  type TopologyNodeKind,
} from '@/lib/topology'
import { formatTraceDuration } from '@/lib/trace'

function NodeIcon({ kind, className }: { kind: TopologyNodeKind; className?: string }) {
  switch (kind) {
    case 'channel':
      return <Radio className={className} />
    case 'agent':
      return <Bot className={className} />
    case 'spawn':
      return <Bot className={className} />
    case 'package':
      return <Package className={className} />
    case 'module':
      return <FileCode2 className={className} />
    case 'model':
      return <Cpu className={className} />
    case 'memory':
      return <Database className={className} />
    case 'safety':
      return <Shield className={className} />
    case 'tool':
      return <Wrench className={className} />
    case 'shell':
      return <Terminal className={className} />
    case 'files':
      return <FolderOpen className={className} />
    case 'http':
      return <Globe className={className} />
    case 'op':
      return <Wrench className={className} />
    case 'entry':
      return <Inbox className={className} />
    case 'decision':
      return <GitBranch className={className} />
    case 'helper':
      return <Workflow className={className} />
    case 'catch':
      return <AlertTriangle className={className} />
    case 'exit':
      return <CornerDownLeft className={className} />
  }
}

const MIN_ZOOM = 0.45
const MAX_ZOOM = 10

function estimatePillWidth(text: string): number {
  let width = 16
  for (const ch of text) {
    width += ch.charCodeAt(0) > 0xff ? 11 : 6.6
  }
  return Math.max(48, width)
}

export function TopologyCanvas({
  graph,
  compact = false,
  followActive = false,
  onFollowChange,
  onJump,
  onToggleHelper,
}: {
  graph: TopologyGraph
  compact?: boolean
  followActive?: boolean
  onFollowChange?: (next: boolean) => void
  onJump?: (target: TopologyJumpTarget) => void
  onToggleHelper?: (helperName: string) => void
}) {
  const layout = useMemo(() => layoutTopology(graph), [graph])
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [smoothCamera, setSmoothCamera] = useState(false)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const prevFocusIdRef = useRef<string | undefined>(undefined)
  const dragRef = useRef<{ active: boolean; moved: boolean; sx: number; sy: number; ox: number; oy: number }>({
    active: false,
    moved: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0,
  })

  const focusAnchorId = hoveredId ?? selectedId ?? (followActive ? (graph.focusNodeId ?? null) : null)
  const focusRegion = useMemo(
    () => (focusAnchorId ? computeFocusRegion(layout, focusAnchorId) : null),
    [layout, focusAnchorId],
  )
  const connectedIds = focusRegion?.nodeIds ?? null

  useEffect(() => {
    const focusId = graph.focusNodeId
    const prevFocus = prevFocusIdRef.current
    prevFocusIdRef.current = focusId

    if (!followActive) return
    if (!focusId) {
      if (prevFocus) {
        setSmoothCamera(true)
        setZoom(1)
        setPan({ x: 0, y: 0 })
      }
      return
    }
    const el = viewportRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const tr = computeFocusTransform(layout, focusId, rect.width, rect.height, MAX_ZOOM)
    if (!tr) return
    setSmoothCamera(true)
    setZoom(tr.zoom)
    setPan({ x: tr.panX, y: tr.panY })
  }, [followActive, graph.focusNodeId, layout])

  const selectedNode: PositionedNode | null = useMemo(
    () => layout.nodes.find((n) => n.id === selectedId) ?? null,
    [layout.nodes, selectedId],
  )

  const selectedWarnings = useMemo(() => {
    if (!selectedNode) return [] as string[]
    return layout.edges
      .filter((e) => (e.from === selectedNode.id || e.to === selectedNode.id) && e.warning)
      .map((e) => e.warning!)
  }, [layout.edges, selectedNode])

  const selectedOps = useMemo(() => {
    if (!selectedNode) return [] as string[]
    const set = new Set<string>(selectedNode.ops ?? [])
    for (const e of layout.edges) {
      if (e.from !== selectedNode.id && e.to !== selectedNode.id) continue
      if (graph.mode === 'flow') continue
      for (const op of e.ops ?? (e.label ? [e.label] : [])) set.add(op)
    }
    return [...set]
  }, [layout.edges, selectedNode, graph.mode])

  const showAllPills = graph.mode === 'flow' || layout.edges.length <= 10

  const isEdgeHighlighted = (e: (typeof layout.edges)[number]) =>
    hoveredId === e.from ||
    hoveredId === e.to ||
    selectedId === e.from ||
    selectedId === e.to ||
    e.live.count > 0 ||
    e.live.inFlight > 0 ||
    !!e.live.active ||
    e.live.errors > 0 ||
    !!e.warning

  const sortedEdges = useMemo(() => {
    const quiet: typeof layout.edges = []
    const hot: typeof layout.edges = []
    for (const e of layout.edges) {
      if (isEdgeHighlighted(e)) hot.push(e)
      else quiet.push(e)
    }
    return [...quiet, ...hot]
  }, [layout.edges, hoveredId, selectedId])

  const resetView = () => {
    setSmoothCamera(false)
    onFollowChange?.(false)
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }

  if (layout.nodes.length === 0) {
    return (
      <div className="flex h-full min-h-[200px] items-center justify-center p-6 text-center text-sm text-muted">
        {t('topology.empty')}
      </div>
    )
  }

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-bg">
      {/* Top-right zoom controls */}
      <div className="pointer-events-auto absolute right-2.5 top-2.5 z-10 flex items-center gap-1 rounded-ctl border border-line bg-surface/90 p-0.5 backdrop-blur-sm">
        <IconButton
          icon={ZoomOut}
          size="sm"
          label={t('topology.zoomOut')}
          onClick={() => {
            setSmoothCamera(false)
            setZoom((z) => Math.max(MIN_ZOOM, Number((z / 1.25).toFixed(2))))
          }}
        />
        <span className="px-1 font-mono text-[11px] tabular-nums text-muted">{Math.round(zoom * 100)}%</span>
        <IconButton
          icon={ZoomIn}
          size="sm"
          label={t('topology.zoomIn')}
          onClick={() => {
            setSmoothCamera(false)
            setZoom((z) => Math.min(MAX_ZOOM, Number((z * 1.25).toFixed(2))))
          }}
        />
        <IconButton icon={Maximize2} size="sm" label={t('topology.fit')} onClick={resetView} />
      </div>

      {/* Interactive pan/zoom SVG viewport */}
      <div
        ref={viewportRef}
        className="min-h-0 flex-1 cursor-grab overflow-hidden active:cursor-grabbing"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('[data-topo-node]')) return
          dragRef.current = { active: true, moved: false, sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y }
        }}
        onPointerMove={(e) => {
          if (!dragRef.current.active) return
          const dx = e.clientX - dragRef.current.sx
          const dy = e.clientY - dragRef.current.sy
          if (!dragRef.current.moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
            dragRef.current.moved = true
            setSmoothCamera(false)
            onFollowChange?.(false)
          }
          setPan({
            x: dragRef.current.ox + dx,
            y: dragRef.current.oy + dy,
          })
        }}
        onPointerUp={() => {
          dragRef.current.active = false
        }}
        onPointerLeave={() => {
          dragRef.current.active = false
        }}
        onWheel={(e) => {
          if (!e.ctrlKey && !e.metaKey) return
          e.preventDefault()
          setSmoothCamera(false)
          const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
          setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((z * factor).toFixed(2)))))
        }}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest('[data-topo-node]')) return
          resetView()
        }}
      >
        <svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          preserveAspectRatio="xMidYMid meet"
          className="select-none"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
            transition: smoothCamera ? 'transform 380ms cubic-bezier(0.22, 1, 0.36, 1)' : undefined,
          }}
        >
          <defs>
            <marker id="topo-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="var(--af-faint)" />
            </marker>
            <marker id="topo-arrow-accent" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="var(--af-accent)" />
            </marker>
            <marker id="topo-arrow-danger" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="var(--af-danger)" />
            </marker>
          </defs>

          {/* Layer 0: Sequential-step cluster backdrops (behind edges & nodes) */}
          {(layout.clusters ?? []).map((c) => (
            <rect
              key={c.id}
              x={c.x}
              y={c.y}
              width={c.w}
              height={c.h}
              rx={12}
              fill="color-mix(in srgb, var(--af-surface2) 45%, transparent)"
              stroke="var(--af-line)"
              strokeWidth={1}
              strokeDasharray="4 3"
            />
          ))}

          {/* Layer 0.5: Focus spotlight halo around active/selected neighborhood */}
          {focusRegion && (selectedId || (followActive && graph.focusNodeId)) && !hoveredId && (
            <rect
              x={focusRegion.x}
              y={focusRegion.y}
              width={focusRegion.w}
              height={focusRegion.h}
              rx={18}
              fill="color-mix(in srgb, var(--af-accent) 7%, transparent)"
              stroke="color-mix(in srgb, var(--af-accent) 30%, transparent)"
              strokeWidth={1.5}
              className="pointer-events-none"
              style={{ transition: 'all 320ms cubic-bezier(0.22, 1, 0.36, 1)' }}
            />
          )}

          {/* Layer 1: Edge strokes (quiet first, highlighted on top, all behind nodes) */}
          {sortedEdges.map((e) => {
            const isDim = connectedIds !== null && !connectedIds.has(e.from) && !connectedIds.has(e.to)
            const isErr = e.live.errors > 0 || !!e.warning
            const isActive = e.live.inFlight > 0 || !!e.live.active
            const isObserved = e.live.count > 0
            const isHovered = hoveredId === e.from || hoveredId === e.to || selectedId === e.from || selectedId === e.to
            const stroke = isErr
              ? 'var(--af-danger)'
              : isActive || isObserved || isHovered
                ? 'var(--af-accent)'
                : 'var(--af-line)'
            const markerEnd = isErr
              ? 'url(#topo-arrow-danger)'
              : isActive || isObserved || isHovered
                ? 'url(#topo-arrow-accent)'
                : 'url(#topo-arrow)'
            const dash = e.live.inFlight > 0
              ? '6 4'
              : e.kind === 'loop' || e.kind === 'catch'
                ? '4 3'
                : graph.mode !== 'flow' && e.source === 'static'
                  ? '3 3'
                  : undefined
            const fullOps = e.ops?.join(', ') || e.label || ''

            return (
              <g key={e.id} opacity={isDim ? 0.2 : 1} style={{ transition: 'opacity 250ms ease' }}>
                <path
                  d={e.path}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={isActive || isHovered ? 2.2 : isObserved || isErr ? 1.75 : 1.25}
                  strokeDasharray={dash}
                  markerEnd={markerEnd}
                >
                  {fullOps && <title>{fullOps}</title>}
                  {e.live.inFlight > 0 && (
                    <animate attributeName="stroke-dashoffset" from="20" to="0" dur="0.8s" repeatCount="indefinite" />
                  )}
                </path>
              </g>
            )
          })}

          {/* Layer 2: Node cards */}
          {layout.nodes.map((n) => {
            const isDim = connectedIds !== null && !connectedIds.has(n.id)
            const isSelected = selectedId === n.id
            const isErr = n.live.errors > 0
            const isActive = n.live.inFlightOps > 0 || n.live.busySessions > 0 || !!n.live.active
            const hasActivity = n.live.calls > 0 || n.live.idleSessions > 0

            const borderColor = isErr
              ? 'var(--af-danger)'
              : isSelected || isActive || hasActivity
                ? 'var(--af-accent)'
                : n.kind === 'decision'
                  ? 'color-mix(in srgb, var(--af-warning) 55%, var(--af-line))'
                  : n.kind === 'catch'
                    ? 'color-mix(in srgb, var(--af-danger) 45%, var(--af-line))'
                    : n.kind === 'entry'
                      ? 'color-mix(in srgb, var(--af-accent) 45%, var(--af-line))'
                      : 'var(--af-line)'

            const fillColor =
              n.kind === 'decision'
                ? 'color-mix(in srgb, var(--af-warning) 8%, var(--af-surface))'
                : n.kind === 'catch'
                  ? 'color-mix(in srgb, var(--af-danger) 6%, var(--af-surface))'
                  : 'var(--af-surface)'

            return (
              <g
                key={n.id}
                data-topo-node="1"
                transform={`translate(${n.x}, ${n.y})`}
                opacity={isDim ? 0.22 : 1}
                style={{ transition: 'opacity 250ms ease' }}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredId(n.id)}
                onMouseLeave={() => setHoveredId((cur) => (cur === n.id ? null : cur))}
                onClick={() => setSelectedId((cur) => (cur === n.id ? null : n.id))}
                onDoubleClick={() => {
                  if (n.helperName && onToggleHelper) onToggleHelper(n.helperName)
                }}
              >
                {n.id === graph.focusNodeId && (n.live.inFlightOps > 0 || n.live.active) && (
                  <rect
                    x={-4}
                    y={-4}
                    width={n.w + 8}
                    height={n.h + 8}
                    rx={n.kind === 'decision' ? 18 : 13}
                    fill="none"
                    stroke={isErr ? 'var(--af-danger)' : 'var(--af-accent)'}
                    strokeWidth={2.5}
                    opacity={0.55}
                    className="animate-pulse pointer-events-none"
                  />
                )}
                <rect
                  x={0}
                  y={0}
                  width={n.w}
                  height={n.h}
                  rx={n.kind === 'decision' ? 14 : 9}
                  fill={fillColor}
                  stroke={borderColor}
                  strokeWidth={isSelected || isActive ? 2 : 1.25}
                  strokeDasharray={n.source === 'runtime' ? '4 2' : undefined}
                />
                <foreignObject x={0} y={0} width={n.w} height={n.h}>
                  <div className="flex h-full w-full flex-col justify-between px-[10px] py-[7px] text-left">
                    <div className="flex min-w-0 items-center gap-[6px]">
                      <NodeIcon
                        kind={n.kind}
                        className={cx(
                          'size-[14px] shrink-0',
                          isErr
                            ? 'text-danger'
                            : isActive
                              ? 'text-accent'
                              : n.kind === 'decision'
                                ? 'text-warning'
                                : n.kind === 'catch'
                                  ? 'text-danger'
                                  : n.kind === 'entry'
                                    ? 'text-accent'
                                    : 'text-muted',
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate font-mono text-[11px] font-semibold leading-[14px] text-text">
                        {n.label}
                      </span>
                      {n.helperName && onToggleHelper && (
                        n.expanded
                          ? <ChevronDown className="size-[12px] shrink-0 text-muted" />
                          : <ChevronRight className="size-[12px] shrink-0 text-muted" />
                      )}
                      {(n.live.inFlightOps > 0 || n.live.busySessions > 0) && (
                        <span className="size-[8px] shrink-0 animate-pulse rounded-full bg-accent" />
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-[6px] text-[10px] leading-[12px] text-muted">
                      <span className="truncate font-mono">{n.subtitle || n.kind}</span>
                      <span className="shrink-0 font-mono tabular-nums">
                        {n.live.errors > 0
                          ? t('topology.nodeErr', { n: n.live.errors })
                          : n.live.lastMs !== undefined
                            ? formatTraceDuration(n.live.lastMs)
                            : n.live.calls > 0
                              ? `×${n.live.calls}`
                              : n.live.busySessions + n.live.idleSessions > 0
                                ? t('topology.nodeSess', { n: n.live.busySessions + n.live.idleSessions })
                                : n.source === 'runtime'
                                  ? t('topology.sourceRuntime')
                                  : ''}
                      </span>
                    </div>
                  </div>
                </foreignObject>
              </g>
            )
          })}

          {/* Layer 3: Edge label pills (above nodes, collision-resolved) */}
          {sortedEdges.map((e) => {
            const isDim = connectedIds !== null && !connectedIds.has(e.from) && !connectedIds.has(e.to)
            const isErr = e.live.errors > 0 || !!e.warning
            const isActive = e.live.inFlight > 0 || !!e.live.active
            const isObserved = e.live.count > 0
            const isHovered = hoveredId === e.from || hoveredId === e.to || selectedId === e.from || selectedId === e.to
            const showPill = showAllPills || isHovered || isObserved || isActive || isErr
            if (!showPill) return null

            const badgeParts: string[] = []
            if (e.live.lastMs !== undefined) badgeParts.push(formatTraceDuration(e.live.lastMs))
            if (e.live.count > 1) badgeParts.push(`×${e.live.count}`)
            const badge = badgeParts.join(' · ') || e.label || ''
            if (badge === '' || (compact && !isObserved && !isErr && !isActive && !isHovered)) return null

            const pillW = estimatePillWidth(badge)
            return (
              <g key={`lbl:${e.id}`} transform={`translate(${e.labelX}, ${e.labelY})`} opacity={isDim ? 0.15 : 1} className="pointer-events-none">
                <rect
                  x={-pillW / 2}
                  y={-9}
                  width={pillW}
                  height={18}
                  rx={5}
                  fill="var(--af-surface)"
                  stroke={isErr ? 'var(--af-danger)' : isActive || isObserved || isHovered ? 'var(--af-accent)' : 'var(--af-line)'}
                  strokeWidth={1}
                />
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={10}
                  fontFamily="var(--af-font-mono, monospace)"
                  fill={isErr ? 'var(--af-danger)' : isActive || isObserved || isHovered ? 'var(--af-accent)' : 'var(--af-muted)'}
                >
                  {badge}
                </text>
              </g>
            )
          })}
        </svg>
      </div>

      {/* Bottom legend & selected-node inspector */}
      {!compact && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-surface/40 px-3 py-1.5 text-xs">
          {selectedNode ? (
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <span className="min-w-0 max-w-full break-all font-mono font-semibold text-text">{selectedNode.label}</span>
              <Chip>{selectedNode.subtitle || selectedNode.kind}</Chip>
              {selectedNode.detail && selectedNode.detail !== selectedNode.label && (
                <code className="max-w-[320px] truncate rounded bg-bg px-1.5 py-0.5 font-mono text-[11px] text-muted">
                  {selectedNode.detail}
                </code>
              )}
              {selectedNode.live.calls > 0 && (
                <Chip tone="accent">
                  {t('topology.inspectorCalls', { n: selectedNode.live.calls })}
                  {selectedNode.live.lastMs !== undefined ? ` · ${formatTraceDuration(selectedNode.live.lastMs)}` : ''}
                </Chip>
              )}
              {selectedNode.live.tokensIn + selectedNode.live.tokensOut > 0 && (
                <Chip>{t('playground.costTokens', { in: selectedNode.live.tokensIn, out: selectedNode.live.tokensOut })}</Chip>
              )}
              {selectedOps.slice(0, 6).map((op) => (
                <Chip key={op}>{op}</Chip>
              ))}
              {selectedWarnings.map((w, i) => (
                <Chip key={i} tone="danger">
                  {w}
                </Chip>
              ))}
              {selectedNode.helperName && onToggleHelper && (
                <Button size="sm" onClick={() => onToggleHelper(selectedNode.helperName!)}>
                  {t(selectedNode.expanded ? 'topology.collapseHelper' : 'topology.expandHelper')}
                </Button>
              )}
              {selectedNode.jump && onJump && (
                <Button size="sm" icon={ArrowUpRight} onClick={() => onJump(selectedNode.jump!)}>
                  {t('topology.openTarget')}
                </Button>
              )}
              <IconButton icon={X} size="sm" label={t('common.close')} onClick={() => setSelectedId(null)} />
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 bg-line" />
                {t('topology.legendConfig')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 border-t border-dashed border-muted" />
                {t('topology.legendStatic')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 bg-accent" />
                {t('topology.legendLive')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 bg-danger" />
                {t('topology.legendError')}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
