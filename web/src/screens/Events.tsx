// Event Center: inspect every inbound/outbound channel event — why a message
// was answered, ignored (session.skip), dropped (allowlist/safety), or failed —
// and drill directly into its session execution trace.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Pause, Play, Radio, RotateCw } from 'lucide-react'
import { ApiError, errorMessage, featureOff } from '@/api/client'
import type { StudioEvent, StudioEventOutcome, TraceEvent } from '@/api/types'
import {
  Banner,
  Button,
  Chip,
  EmptyState,
  Input,
  Page,
  Panel,
  Select,
  StatusChip,
  cx,
  type Tone,
} from '@/components/ui'
import { hasMessage, t } from '@/i18n'
import { localDateTime } from '@/lib/format'
import { TraceInspector } from '@/components/TraceInspector'
import { aggregateTraceEvents, formatTraceDuration, traceFailed, tracePreview } from '@/lib/trace'
import { useDebounced, useScreenActions } from '@/lib/hooks'
import { useClient, useSession } from '@/state/session'
import { eventTurnId, filterTraceForTurn } from './events/model'

const OUTCOME_TONE: Record<StudioEventOutcome, Tone> = {
  answered: 'success',
  ignored: 'warning',
  dropped: 'danger',
  failed: 'danger',
  received: 'neutral',
}

const TRACE_KIND_TONE: Record<string, Tone> = {
  'turn.skip': 'warning',
  error: 'danger',
  safety: 'warning',
  reply: 'success',
  'op.end': 'neutral',
}

function formatTs(unixSec: number): string {
  if (!unixSec) return '—'
  try {
    return localDateTime(new Date(unixSec * 1000))
  } catch {
    return String(unixSec)
  }
}

function eventReasonText(ev: StudioEvent): string {
  if (ev.err && ev.text && ev.err !== ev.text) {
    return `${ev.err} — ${ev.text}`
  }
  if (ev.err) return ev.err
  if (ev.text) return ev.text
  if (ev.text_bytes && ev.text_bytes > 0) return t('events.redactedBytes', { n: ev.text_bytes })
  return '—'
}

export default function Events() {
  const client = useClient()
  const [channel, setChannel] = useState('')
  const [agent, setAgent] = useState('')
  const [chat, setChat] = useState('')
  const [status, setStatus] = useState('')
  const debouncedChannel = useDebounced(channel, 250)
  const debouncedAgent = useDebounced(agent, 250)
  const debouncedChat = useDebounced(chat, 250)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [pollBlocked, setPollBlocked] = useState(false)

  const [events, setEvents] = useState<StudioEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const [selected, setSelected] = useState<StudioEvent | null>(null)
  const [trace, setTrace] = useState<TraceEvent[]>([])
  const [traceLoading, setTraceLoading] = useState(false)
  const [traceError, setTraceError] = useState('')
  const [traceNonce, setTraceNonce] = useState(0)

  const navigate = useNavigate()
  const localCapture = useSession(s => s.runtime?.studio_trace_details === true)
  const mounted = useRef(true)
  const reqAbort = useRef<AbortController | null>(null)
  const traceGen = useRef(0)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      reqAbort.current?.abort()
    }
  }, [])

  const loadEvents = useCallback(
    async (silent = false) => {
      reqAbort.current?.abort()
      const ac = new AbortController()
      reqAbort.current = ac
      if (silent) setRefreshing(true)
      else setLoading(true)
      try {
        const list = await client.studioEvents(
          {
            channel: debouncedChannel.trim() || undefined,
            agent: debouncedAgent.trim() || undefined,
            chat: debouncedChat.trim() || undefined,
            status: status || undefined,
            limit: 100,
          },
          ac.signal,
        )
        if (!mounted.current || ac.signal.aborted) return
        setEvents(list)
        setError(null)
        setPollBlocked(false)
        setSelected((prev) => {
          if (!prev) return list[0] ?? null
          const match = list.find((e) => e.id === prev.id && e.direction === prev.direction && e.ts === prev.ts)
          return match ?? list[0] ?? null
        })
      } catch (err) {
        if (!mounted.current || ac.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
        setError(err)
        if (
          (err instanceof ApiError && (err.status === 403 || err.status === 503)) ||
          featureOff(err) !== null
        ) {
          setPollBlocked(true)
        }
      } finally {
        if (mounted.current && reqAbort.current === ac) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [client, debouncedChannel, debouncedAgent, debouncedChat, status],
  )

  useEffect(() => {
    void loadEvents(false)
  }, [loadEvents])

  useEffect(() => {
    if (!autoRefresh || pollBlocked) return
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      void loadEvents(true)
    }
    const timer = window.setInterval(tick, 4000)
    const onVisible = () => {
      if (!document.hidden) void loadEvents(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [autoRefresh, pollBlocked, loadEvents])

  const refreshManual = useCallback(() => {
    setTraceNonce((n) => n + 1)
    void loadEvents(true)
  }, [loadEvents])

  useScreenActions({ refresh: refreshManual })

  const selectedSession = selected?.session_id ?? ''
  const selectedTurn = eventTurnId(selected)
  const selectedHasTrace = selected?.has_trace ?? false
  const [openKey, setOpenKey] = useState<string | null>(null)
  const aggregatedTrace = useMemo(() => aggregateTraceEvents(trace), [trace])
  const inspected = aggregatedTrace.find(item => item.key === openKey)
  const thread = inspected?.event.thread

  useEffect(() => {
    const gen = ++traceGen.current
    setOpenKey(null)
    setTrace([])
    setTraceError('')
    if (!selectedSession || !selectedHasTrace) {
      setTraceLoading(false)
      return
    }
    const ac = new AbortController()
    setTraceLoading(true)
    client
      .studioSessionTrace(selectedSession, ac.signal, selectedTurn || undefined)
      .then((res) => {
        if (!mounted.current || traceGen.current !== gen || ac.signal.aborted) return
        setTrace(filterTraceForTurn(res.events ?? [], selectedTurn))
      })
      .catch((err) => {
        if (!mounted.current || traceGen.current !== gen || ac.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return
        setTraceError(errorMessage(err))
      })
      .finally(() => {
        if (mounted.current && traceGen.current === gen) setTraceLoading(false)
      })
    return () => ac.abort()
  }, [client, selectedSession, selectedTurn, selectedHasTrace, traceNonce])

  const off = featureOff(error)
  const outcomeOptions = [
    { value: '', label: t('events.outcome.all') },
    { value: 'answered', label: t('events.outcome.answered') },
    { value: 'ignored', label: t('events.outcome.ignored') },
    { value: 'dropped', label: t('events.outcome.dropped') },
    { value: 'failed', label: t('events.outcome.failed') },
    { value: 'received', label: t('events.outcome.received') },
  ]

  return (
    <Page
      title={t('events.title')}
      subtitle={t('events.subtitle')}
      scroll={false}
      actions={
        <>
          <Button
            icon={autoRefresh ? Pause : Play}
            onClick={() => setAutoRefresh((v) => !v)}
          >
            {autoRefresh ? t('events.pauseAuto') : t('events.autoRefresh')}
          </Button>
          <Button icon={RotateCw} loading={refreshing} onClick={refreshManual}>
            {t('common.refresh')}
          </Button>
        </>
      }
      banner={
        error && !off ? (
          <Banner tone="danger">{errorMessage(error)}</Banner>
        ) : null
      }
    >
      {off ? (
        <EmptyState title={t('common.notEnabled')} guidance={off} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="grid shrink-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Input
              aria-label={t('events.filter.channel')}
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
              placeholder={t('events.filter.channelPlaceholder')}
              mono
            />
            <Input
              aria-label={t('events.filter.agent')}
              value={agent}
              onChange={(e) => setAgent(e.target.value)}
              placeholder={t('events.filter.agentPlaceholder')}
              mono
            />
            <Input
              aria-label={t('events.filter.chat')}
              value={chat}
              onChange={(e) => setChat(e.target.value)}
              placeholder={t('events.filter.chatPlaceholder')}
              mono
            />
            <Select
              aria-label={t('events.filter.outcome')}
              value={status}
              onChange={setStatus}
              options={outcomeOptions}
            />
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
            <Panel flush className="flex min-h-0 flex-col overflow-hidden lg:col-span-7">
              <div className="flex items-center justify-between border-b border-line px-3 py-2 text-xs font-semibold text-faint">
                <span>{t('events.listHeading')}</span>
                <span className="font-mono tabular-nums">{t('events.count', { n: events.length })}</span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-line/60">
                {loading && events.length === 0 ? (
                  <div className="p-6 text-center text-sm text-muted">{t('events.loading')}</div>
                ) : events.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 p-6">
                    <EmptyState title={t('events.emptyTitle')} guidance={t('events.emptyGuidance')} />
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button size="sm" onClick={() => navigate('/playground')}>{t('events.emptyPlayground')}</Button>
                      <Button size="sm" onClick={() => navigate('/channels')}>{t('events.emptyChannels')}</Button>
                    </div>
                  </div>
                ) : (
                  events.map((ev, idx) => {
                    const isSelected =
                      selected !== null &&
                      selected.id === ev.id &&
                      selected.direction === ev.direction &&
                      selected.ts === ev.ts
                    return (
                      <button
                        key={`${ev.id}-${ev.direction}-${ev.ts}-${idx}`}
                        type="button"
                        onClick={() => setSelected(ev)}
                        className={cx(
                          'w-full px-3 py-2.5 text-left transition-colors hover:bg-hover',
                          isSelected && 'bg-surface2',
                        )}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusChip tone={OUTCOME_TONE[ev.outcome] ?? 'neutral'}>
                            {hasMessage(`events.outcome.${ev.outcome}`) ? t(`events.outcome.${ev.outcome}`) : ev.outcome}
                          </StatusChip>
                          {ev.channel && <Chip tone="accent">{ev.channel}</Chip>}
                          {ev.agent && <span className="min-w-0 max-w-full truncate font-mono text-xs text-text" title={ev.agent}>{ev.agent}</span>}
                          {ev.chat && <span className="min-w-0 max-w-full truncate font-mono text-xs text-muted" title={ev.chat}>{ev.chat}</span>}
                          <span className="ml-auto shrink-0 font-mono text-xs text-faint tabular-nums">{formatTs(ev.ts)}</span>
                        </div>
                        <div className="mt-1 truncate text-sm text-text">{eventReasonText(ev)}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-3 font-mono text-xs text-faint">
                          <span className="shrink-0">{hasMessage(`events.direction.${ev.direction}`) ? t(`events.direction.${ev.direction}`) : ev.direction}</span>
                          {ev.status && <span className="min-w-0 max-w-full truncate" title={ev.status}>{ev.status}</span>}
                          {ev.sender && <span className="min-w-0 max-w-full truncate" title={ev.sender}>{ev.sender}</span>}
                          {ev.has_trace && (
                            <span className="inline-flex shrink-0 items-center gap-1 text-accent">
                              <Radio className="size-3" />
                              {t('events.hasTrace')}
                            </span>
                          )}
                        </div>
                      </button>
                    )
                  })
                )}
              </div>
            </Panel>

            <Panel flush className="flex min-h-0 flex-col overflow-hidden lg:col-span-5">
              <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2 text-xs font-semibold text-faint">
                <span className="shrink-0">{t('events.inspectorHeading')}</span>
                {selected?.session_id && (
                  <span className="min-w-0 truncate pl-2 font-mono text-xs text-muted" title={selected.session_id}>
                    {selected.session_id}
                  </span>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {!selected ? (
                  <div className="py-8 text-center text-sm text-muted">{t('events.selectPrompt')}</div>
                ) : (
                  <div className="flex flex-col gap-3">
                    <div className="rounded-ctl border border-line bg-surface2 p-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusChip tone={OUTCOME_TONE[selected.outcome] ?? 'neutral'}>
                          {hasMessage(`events.outcome.${selected.outcome}`) ? t(`events.outcome.${selected.outcome}`) : selected.outcome}
                        </StatusChip>
                        {selected.status && <Chip>{selected.status}</Chip>}
                        {selected.channel && <Chip tone="accent">{selected.channel}</Chip>}
                        <span className="ml-auto font-mono text-faint">{formatTs(selected.ts)}</span>
                      </div>
                      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
                        <div className="min-w-0">
                          <dt className="truncate text-faint">{t('events.detail.agent')}</dt>
                          <dd className="break-all font-mono text-text" title={selected.agent || undefined}>{selected.agent || '—'}</dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="truncate text-faint">{t('events.detail.chat')}</dt>
                          <dd className="break-all font-mono text-text" title={selected.chat || undefined}>{selected.chat || '—'}</dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="truncate text-faint">{t('events.detail.sender')}</dt>
                          <dd className="break-all font-mono text-text" title={selected.sender || undefined}>{selected.sender || '—'}</dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="truncate text-faint">{t('events.detail.direction')}</dt>
                          <dd className="break-all font-mono text-text">
                            {selected.direction
                              ? (hasMessage(`events.direction.${selected.direction}`) ? t(`events.direction.${selected.direction}`) : selected.direction)
                              : '—'}
                          </dd>
                        </div>
                      </dl>
                      {(selected.text || selected.err || (selected.text_bytes ?? 0) > 0) && (
                        <div className="mt-2 border-t border-line/60 pt-2">
                          <div className="text-faint">{t('events.detail.payload')}</div>
                          <pre className="mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere] font-mono text-xs text-text">
                            {eventReasonText(selected)}
                          </pre>
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs font-semibold text-faint">
                        <span>{t('events.traceHeading')}</span>
                      </div>
                      {!selected.session_id || !selected.has_trace ? (
                        <div className="rounded-ctl border border-line/70 px-3 py-2 text-xs text-muted">
                          {t('events.noTraceForEvent')}
                        </div>
                      ) : traceLoading ? (
                        <div className="px-2 py-3 text-xs text-muted">{t('events.traceLoading')}</div>
                      ) : traceError ? (
                        <Banner tone="danger">{traceError}</Banner>
                      ) : aggregatedTrace.length === 0 ? (
                        <div className="rounded-ctl border border-line/70 px-3 py-2 text-xs text-muted">
                          {selectedTurn ? t('events.traceEmptyTurn') : t('events.traceEmpty')}
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          {aggregatedTrace.map((item) => {
                            const ev = item.event
                            const tone: Tone = item.isOp
                              ? item.running
                                ? 'accent'
                                : traceFailed(ev)
                                  ? 'danger'
                                  : 'neutral'
                              : (TRACE_KIND_TONE[ev.kind] ?? (ev.ok ? 'neutral' : 'danger'))
                            const durationText = item.isOp
                              ? item.running
                                ? t('events.opRunning')
                                : formatTraceDuration(item.durationMs)
                              : typeof ev.duration_ms === 'number' && ev.duration_ms > 0
                                ? formatTraceDuration(ev.duration_ms)
                                : ''
                            const preview = ev.err || (item.isOp ? tracePreview(item) : ev.text)
                            const tokCount = (ev.tokens_in || 0) + (ev.tokens_out || 0)
                            return (
                              <button type="button" key={item.key} onClick={() => setOpenKey(item.key)}
                                title={t('playground.showRawEvent')}
                                className="w-full rounded-ctl border border-line/80 px-2.5 py-1.5 text-left text-xs hover:bg-surface2 focus-visible:bg-surface2">
                                <span className="flex flex-wrap items-center gap-1.5">
                                  <StatusChip tone={tone} pulse={item.running}>
                                    {item.isOp ? ev.op || ev.kind : ev.kind}
                                  </StatusChip>
                                  {!item.isOp && ev.op && <Chip>{ev.op}</Chip>}
                                  {ev.tool && <Chip tone="accent">{ev.tool}</Chip>}
                                  {ev.model && <Chip>{ev.model}</Chip>}
                                  {tokCount > 0 && (
                                    <span className="font-mono text-faint">
                                      {t('playground.costTokens', { in: ev.tokens_in || 0, out: ev.tokens_out || 0 })}
                                    </span>
                                  )}
                                  {durationText !== '' && (
                                    <span
                                      className={cx(
                                        'ml-auto font-mono tabular-nums',
                                        item.running ? 'text-accent' : 'text-faint',
                                      )}
                                    >
                                      {durationText}
                                    </span>
                                  )}
                                </span>
                                {preview && (
                                  <span
                                    className={cx(
                                      'mt-1 line-clamp-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] font-mono text-xs',
                                      ev.err ? 'text-danger' : 'text-muted',
                                    )}
                                  >
                                    {preview}
                                  </span>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </Panel>
          </div>
        </div>
      )}
      <TraceInspector item={inspected} onClose={() => setOpenKey(null)}
        captureAction={localCapture && inspected && thread && selected?.channel === 'studio' ? (
          <Button size="sm" onClick={() => navigate('/playground?' + new URLSearchParams({
            agent: inspected.event.agent, thread,
          }))}>{t('events.emptyPlayground')}</Button>
        ) : undefined}
      />
    </Page>
  )
}
