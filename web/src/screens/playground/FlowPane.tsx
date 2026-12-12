// Right pane: live Loop Flow (CFG) of the active Playground agent, synced with
// the current thread's execution trace and time-travel scrubber.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, LocateFixed, Pause, Play, RotateCw, SkipForward } from 'lucide-react'
import type { AgentDetail, TraceEvent } from '@/api/types'
import { TopologyCanvas } from '@/components/topology/TopologyCanvas'
import { Button, IconButton, Loading, Segmented, cx } from '@/components/ui'
import { t } from '@/i18n'
import {
  applyTraceToTopology,
  buildLoopFlowTopology,
  filterTopology,
  type TopologyFilter,
  type TopologyJumpTarget,
} from '@/lib/topology'
import { aggregateTraceEvents } from '@/lib/trace'
import { sliceTraceAt } from './replay'

export function FlowPane({
  agent,
  detail,
  loadingDetail,
  events,
  scope,
  sending = false,
  defaultCapabilities,
  onRefresh,
  refreshing,
  onOpenTarget,
}: {
  agent: string
  detail: AgentDetail | null
  loadingDetail: boolean
  events: TraceEvent[] | null
  scope: string
  sending?: boolean
  defaultCapabilities?: readonly string[]
  onRefresh: () => void
  refreshing: boolean
  onOpenTarget?: (target: TopologyJumpTarget) => void
}) {
  const [filter, setFilter] = useState<TopologyFilter>('all')
  const [follow, setFollow] = useState(true)
  const [expandedHelpers, setExpandedHelpers] = useState<Set<string>>(() => new Set())
  const [scrubStep, setScrubStep] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    setExpandedHelpers(new Set())
  }, [agent])

  const handleToggleHelper = useCallback((helperName: string) => {
    setExpandedHelpers((prev) => {
      const next = new Set(prev)
      if (next.has(helperName)) next.delete(helperName)
      else next.add(helperName)
      return next
    })
  }, [])

  const aggregated = useMemo(() => (events ? aggregateTraceEvents(events) : null), [events])
  const scrubEvents = useMemo(() => (aggregated ? aggregated.map((item) => item.event) : null), [aggregated])

  const firstKey = aggregated && aggregated.length > 0 ? aggregated[0].key : ''
  useEffect(() => {
    setScrubStep(null)
    setPlaying(false)
  }, [scope, events === null, firstKey])

  const total = aggregated?.length ?? 0
  useEffect(() => {
    if (!playing || total === 0) return
    const timer = setInterval(() => {
      setScrubStep((cur) => {
        const next = cur === null ? 0 : cur + 1
        if (next >= total - 1) {
          setPlaying(false)
          return total - 1
        }
        return next
      })
    }, 450)
    return () => clearInterval(timer)
  }, [playing, total])

  const activeStep = total === 0 ? null : scrubStep === null ? total - 1 : Math.min(scrubStep, total - 1)
  const isScrubbing = scrubStep !== null && activeStep !== null
  const slice = useMemo(
    () => (scrubEvents && activeStep !== null ? sliceTraceAt(scrubEvents, activeStep) : null),
    [scrubEvents, activeStep],
  )

  const togglePlay = () => {
    if (total === 0) return
    if (playing) {
      setPlaying(false)
      return
    }
    if (scrubStep === null || scrubStep >= total - 1) {
      setScrubStep(0)
    }
    setPlaying(true)
  }

  const baseGraph = useMemo(() => {
    return buildLoopFlowTopology({
      agentName: agent,
      spawn: false,
      source: detail
        ? {
            loop: detail.loop,
            loopFiles: detail.loop_files,
            loopEntry: detail.loop_entry ?? detail.files?.loop_entry,
            capabilities: detail.capabilities,
          }
        : undefined,
      expandedHelpers,
      defaultCapabilities,
    })
  }, [agent, detail, expandedHelpers, defaultCapabilities])

  const graph = useMemo(() => {
    const visible = isScrubbing && slice ? slice.visibleEvents : (scrubEvents ?? [])
    const overlaid = applyTraceToTopology(baseGraph, visible, {
      activeSeq: isScrubbing ? slice?.current?.seq : undefined,
      followLatest: !isScrubbing && (Boolean(sending) || total > 0),
    })
    return filterTopology(overlaid, filter)
  }, [baseGraph, isScrubbing, slice, scrubEvents, sending, total, filter])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line px-2.5 py-2">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('topology.filterAll') },
            { value: 'active', label: t('topology.filterActive') },
            { value: 'errors', label: t('topology.filterErrors') },
          ]}
        />
        <Button
          size="sm"
          icon={LocateFixed}
          variant={follow ? 'primary' : 'default'}
          onClick={() => setFollow((v) => !v)}
        >
          {t('topology.followExecution')}
        </Button>
        {expandedHelpers.size > 0 && (
          <Button size="sm" onClick={() => setExpandedHelpers(new Set())}>
            {t('topology.collapseHelpers')}
          </Button>
        )}
        <div className="flex-1" />
        <IconButton icon={RotateCw} label={t('playground.refreshTrace')} onClick={onRefresh} loading={refreshing} />
      </header>

      {total > 0 && slice && activeStep !== null && (
        <div className="flex shrink-0 flex-col gap-1.5 border-b border-line bg-bg/60 px-2.5 py-2">
          <div className="flex items-center gap-1">
            <IconButton
              icon={ChevronLeft}
              label={t('playground.timeTravelPrev')}
              disabled={activeStep <= 0}
              onClick={() => {
                setPlaying(false)
                setScrubStep(Math.max(0, activeStep - 1))
              }}
            />
            <IconButton
              icon={playing ? Pause : Play}
              label={playing ? t('playground.timeTravelPause') : t('playground.timeTravelPlay')}
              onClick={togglePlay}
            />
            <IconButton
              icon={ChevronRight}
              label={t('playground.timeTravelNext')}
              disabled={activeStep >= total - 1}
              onClick={() => {
                setPlaying(false)
                setScrubStep(Math.min(total - 1, activeStep + 1))
              }}
            />
            <input
              type="range"
              aria-label={t('playground.timeTravelStep', { step: activeStep + 1, total })}
              min={0}
              max={total - 1}
              value={activeStep}
              onChange={(e) => {
                setPlaying(false)
                setScrubStep(Number(e.target.value))
              }}
              className="mx-1 h-1.5 min-w-0 flex-1 cursor-pointer accent-accent"
            />
            <IconButton
              icon={SkipForward}
              label={t('playground.timeTravelLive')}
              disabled={!isScrubbing && !playing}
              onClick={() => {
                setPlaying(false)
                setScrubStep(null)
              }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-xs text-muted">
            <span className={cx('font-semibold', isScrubbing && 'text-accent')}>
              {t('playground.timeTravelStep', { step: activeStep + 1, total })}
            </span>
            <span>{t('playground.timeTravelElapsed', { ms: slice.elapsedMs })}</span>
            {slice.tokensIn + slice.tokensOut > 0 && (
              <span>{t('playground.costTokens', { in: slice.tokensIn, out: slice.tokensOut })}</span>
            )}
            <span>{t('playground.timeTravelOps', { n: slice.opsSoFar })}</span>
            {slice.errorCount > 0 && <span className="text-danger">{t('playground.timeTravelErrors', { n: slice.errorCount })}</span>}
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col">
        {loadingDetail && !detail ? (
          <Loading className="flex-1" />
        ) : (
          <TopologyCanvas
            graph={graph}
            followActive={follow}
            onFollowChange={setFollow}
            onToggleHelper={handleToggleHelper}
            onJump={onOpenTarget}
          />
        )}
      </div>
    </div>
  )
}
