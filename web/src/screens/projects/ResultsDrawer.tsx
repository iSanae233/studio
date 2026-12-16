import { useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, FileCode2, FlaskConical, Play, Sparkles, XCircle } from 'lucide-react'
import { Banner, Button, Chip, cx, toneText } from '@/components/ui'
import { t } from '@/i18n'
import type { ScriptDiagnostic } from '@/script'
import { ComparePane } from '../playground/ComparePane'
import { type TraceFilter } from '../playground/model'
import { TracePane } from '../playground/TracePane'
import {
  exportTraceScenario,
  findCandidateCallSites,
  traceDurationMs,
  type CandidateCallSite,
  type PlaygroundRun,
} from '../playground/replay'
import { NEW_DRAFT, type DraftTestRun } from './model'

export type DrawerTab = 'problems' | 'tests' | 'trace' | 'compare'

function toPlaygroundRun(run: DraftTestRun): PlaygroundRun {
  const res = run.result
  return {
    id: run.id,
    label: `${run.scenarioName} (${new Date(run.createdAt).toLocaleTimeString()})`,
    source: 'replay',
    agent: run.agent,
    createdAt: run.createdAt,
    ok: !!res?.ok,
    durationMs: res ? traceDurationMs(res.events ?? [], res.duration_ms) : 0,
    sends: res?.sends ?? [],
    ops: res?.ops ?? [],
    events: res?.events ?? [],
    assertions: res?.assertions ?? [],
  }
}

export function ResultsDrawer({
  open,
  onToggleOpen,
  tab,
  onTab,
  diagnostics,
  activeIsLoop,
  hasDirectiveDiag,
  missingCaps,
  onJumpDiagnostic,
  onFixDirective,
  onEnableCapability,
  activeAgent,
  runs,
  selectedRunId,
  onSelectRun,
  currentDigest,
  loopFiles,
  testing,
  onRerunDraft,
  onEditMock,
  onJumpCallSite,
  onCreateRegressionScenario,
  onOpenPlayground,
  onReturnFocus,
}: {
  open: boolean
  onToggleOpen: () => void
  tab: DrawerTab
  onTab: (tab: DrawerTab) => void
  diagnostics: ScriptDiagnostic[]
  activeIsLoop: boolean
  hasDirectiveDiag: boolean
  missingCaps: string[]
  onJumpDiagnostic: (d: ScriptDiagnostic) => void
  onFixDirective: () => void
  onEnableCapability: (cap: string) => void
  activeAgent: string
  runs: DraftTestRun[]
  selectedRunId: string
  onSelectRun: (id: string) => void
  currentDigest: string
  loopFiles: Record<string, string>
  testing: boolean
  onRerunDraft: () => void
  onEditMock: (scenarioId: string) => void
  onJumpCallSite: (site: CandidateCallSite) => void
  onCreateRegressionScenario: (yaml: string) => void
  onOpenPlayground?: () => void
  onReturnFocus: () => void
}) {
  const [traceFilter, setTraceFilter] = useState<TraceFilter>('All events')
  const [exportPreview, setExportPreview] = useState<{
    yaml: string
    redactedCount: number
    incomplete: boolean
  } | null>(null)

  const selectedRun = useMemo(
    () => runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null,
    [runs, selectedRunId],
  )
  const isStale = !!(selectedRun && currentDigest && selectedRun.digest !== currentDigest)
  const [compareBaseId, setCompareBaseId] = useState('')
  const [compareCandId, setCompareCandId] = useState('')
  const playgroundRuns = useMemo(() => runs.map(toPlaygroundRun), [runs])
  const effectiveCandId = playgroundRuns.some((r) => r.id === compareCandId) ? compareCandId : (playgroundRuns[0]?.id ?? '')
  const effectiveBaseId = playgroundRuns.some((r) => r.id === compareBaseId) ? compareBaseId : (playgroundRuns[1]?.id ?? playgroundRuns[0]?.id ?? '')

  const firstFailureSite = useMemo(() => {
    const events = selectedRun?.result?.events ?? []
    const failingOp = events.find((e) => !e.ok && e.op)?.op
    if (!failingOp) return []
    return findCandidateCallSites(loopFiles, failingOp)
  }, [loopFiles, selectedRun])

  const failedCount = selectedRun?.result ? selectedRun.result.assertions.filter((a) => !a.ok).length : 0
  const passedCount = selectedRun?.result ? selectedRun.result.assertions.filter((a) => a.ok).length : 0

  return (
    <div
      className="shrink-0 border-t border-line bg-surface/50"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onReturnFocus()
      }}
    >
      <div className="flex min-h-8 items-center justify-between gap-2 overflow-x-auto px-3">
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggleOpen}
            className="flex items-center gap-1.5 text-xs font-medium text-text"
          >
            {open ? <ChevronDown className="size-3.5 text-faint" /> : <ChevronRight className="size-3.5 text-faint" />}
            <span>{t('projects.drawer.title')}</span>
          </button>
          {(['problems', 'tests', 'trace', 'compare'] as const).map((k) => {
            const count =
              k === 'problems'
                ? diagnostics.length
                : k === 'tests' && selectedRun?.result
                  ? `${passedCount}/${selectedRun.result.assertions.length}`
                  : k === 'trace' && selectedRun?.result
                    ? selectedRun.result.events.length
                    : null
            return (
              <button
                key={k}
                type="button"
                onClick={() => {
                  onTab(k)
                  if (!open) onToggleOpen()
                }}
                className={cx(
                  'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                  tab === k && open ? 'bg-tone-accent text-text' : 'text-muted hover:bg-hover hover:text-text',
                )}
              >
                {t(`projects.drawer.${k}`)}
                {count !== null && <span className="ml-1 font-mono text-[10px] opacity-80">{count}</span>}
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-1.5">
          {tab === 'problems' && hasDirectiveDiag && (
            <Button size="sm" onClick={onFixDirective}>
              {t('projects.insertDirective')}
            </Button>
          )}
          {tab === 'problems' &&
            activeIsLoop &&
            missingCaps.map((cap) => (
              <Button key={cap} size="sm" onClick={() => onEnableCapability(cap)}>
                {t('projects.enableCap', { cap })}
              </Button>
            ))}
          {selectedRun && isStale && (
            <span role="status" title={t('projects.compose.staleHelp')}>
              <Chip tone="warning">{t('projects.draftTest.stale')}</Chip>
            </span>
          )}
          {activeAgent && selectedRun && (
            <Button size="sm" icon={Play} loading={testing} onClick={onRerunDraft}>
              {t('projects.draftTest.rerun')}
            </Button>
          )}
        </div>
      </div>

      {open && (
        <div className="max-h-[min(26vh,14rem)] overflow-y-auto border-t border-line px-3 py-2 text-xs">
          {tab === 'problems' && (
            <div className="space-y-1">
              {diagnostics.length === 0 ? (
                <div className="text-faint">{t('projects.noIssues')}</div>
              ) : (
                diagnostics.map((d, idx) => (
                  <button
                    key={`${d.from}-${d.code ?? idx}`}
                    type="button"
                    onClick={() => onJumpDiagnostic(d)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') onJumpDiagnostic(d)
                    }}
                    className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-hover"
                  >
                    <span className={cx('font-mono text-[11px]', toneText(d.severity === 'error' ? 'danger' : d.severity === 'warning' ? 'warning' : 'neutral'))}>
                      L{d.line}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-text">{d.message}</span>
                    {d.code && <span className="font-mono text-[11px] text-faint">{d.code}</span>}
                  </button>
                ))
              )}
            </div>
          )}

          {tab === 'tests' && (
            <div className="space-y-2">
              {!selectedRun ? (
                <div className="text-faint">{t('projects.draftTest.empty')}</div>
              ) : (
                <>
                  {isStale && <p className="text-warning">{t('projects.compose.staleHelp')}</p>}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {runs.length > 1 && (
                      <select
                        value={selectedRun.id}
                        onChange={(e) => onSelectRun(e.target.value)}
                        className="h-7 rounded border border-line bg-bg px-2 text-xs text-text"
                      >
                        {runs.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.scenarioName} · {r.result?.ok ? 'PASS' : 'FAIL'}
                          </option>
                        ))}
                      </select>
                    )}
                    <Chip
                      tone={
                        selectedRun.result?.ok
                          ? selectedRun.result.assertions.length === 0
                            ? 'neutral'
                            : 'success'
                          : 'danger'
                      }
                    >
                      {selectedRun.result?.ok
                        ? selectedRun.result.assertions.length === 0
                          ? t('projects.draftTest.unasserted')
                          : t('projects.draftTest.passed')
                        : t('projects.draftTest.failed')}
                    </Chip>
                    <Chip tone="accent">{t(`projects.draftTest.source.${selectedRun.sourceInfo.loopSource}`)}</Chip>
                    <Chip tone="neutral">{t('projects.draftTest.modelSource', { src: selectedRun.sourceInfo.modelSource })}</Chip>
                    <Chip tone="neutral">{t('projects.draftTest.instructionsSource', { src: selectedRun.sourceInfo.instructionsSource })}</Chip>
                    <Chip tone="neutral">{t('projects.draftTest.mocked')}</Chip>
                    {selectedRun.sourceInfo.warnings.map((w) => (
                      <Chip key={w} tone="warning">
                        {t(w)}
                      </Chip>
                    ))}
                    <div className="flex-1" />
                    <Button size="sm" icon={FlaskConical} onClick={() => onEditMock(selectedRun.scenarioId)}>
                      {t('projects.draftTest.editMock')}
                    </Button>
                    {selectedRun.result && selectedRun.result.events.length > 0 && (
                      <Button
                        size="sm"
                        icon={Sparkles}
                        onClick={() => {
                          const exp = exportTraceScenario(selectedRun.agent, [], selectedRun.result!.events, selectedRun.agent !== NEW_DRAFT)
                          setExportPreview({
                            yaml: exp.yaml,
                            redactedCount: exp.redactedCount,
                            incomplete: exp.incomplete,
                          })
                        }}
                      >
                        {t('projects.draftTest.exportRegression')}
                      </Button>
                    )}
                  </div>

                  {selectedRun.error && <Banner tone="danger">{selectedRun.error}</Banner>}
                  {selectedRun.result?.error && <Banner tone="danger">{selectedRun.result.error}</Banner>}

                  {selectedRun.result && selectedRun.result.assertions.length > 0 && (
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-line text-[11px] text-faint">
                          <th className="py-1 pr-2">{t('projects.draftTest.colStatus')}</th>
                          <th className="py-1 pr-2">{t('projects.draftTest.colExpected')}</th>
                          <th className="py-1 pr-2">{t('projects.draftTest.colActual')}</th>
                          <th className="py-1">{t('projects.draftTest.colAction')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedRun.result.assertions.map((a, i) => (
                          <tr key={i} className="border-b border-line/50">
                            <td className="py-1 pr-2">
                              {a.ok ? (
                                <CheckCircle2 className="size-3.5 text-success" />
                              ) : (
                                <XCircle className="size-3.5 text-danger" />
                              )}
                            </td>
                            <td className="py-1 pr-2 font-mono text-text">{a.expected}</td>
                            <td className="py-1 pr-2 font-mono text-muted">{a.actual ?? a.err ?? '—'}</td>
                            <td className="py-1">
                              {!a.ok && (
                                <button
                                  type="button"
                                  onClick={() => onEditMock(selectedRun.scenarioId)}
                                  className="text-accent hover:underline"
                                >
                                  {t('projects.draftTest.editMock')}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}

                  {firstFailureSite.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] text-faint">{t('projects.draftTest.candidateSites')}</span>
                      {firstFailureSite.map((site, idx) => (
                        <button
                          key={`${site.file}:${site.line}:${idx}`}
                          type="button"
                          onClick={() => onJumpCallSite(site)}
                          className="inline-flex items-center gap-1 rounded border border-line bg-bg px-1.5 py-0.5 font-mono text-[11px] text-text hover:bg-hover"
                        >
                          <FileCode2 className="size-3 text-accent" />
                          {site.file}:{site.line}
                        </button>
                      ))}
                    </div>
                  )}

                  {exportPreview && (
                    <div className="space-y-2 rounded border border-line bg-bg p-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-text">{t('projects.draftTest.exportPreviewTitle')}</span>
                        <div className="flex items-center gap-1.5">
                          {exportPreview.redactedCount > 0 && (
                            <Chip tone="warning">
                              {t('projects.draftTest.redactedCount', { count: exportPreview.redactedCount })}
                            </Chip>
                          )}
                          {exportPreview.incomplete && (
                            <Chip tone="warning">
                              <AlertTriangle className="mr-1 inline size-3" />
                              {t('projects.draftTest.incompleteExport')}
                            </Chip>
                          )}
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => {
                              onCreateRegressionScenario(exportPreview.yaml)
                              setExportPreview(null)
                            }}
                          >
                            {t('projects.draftTest.saveScenario')}
                          </Button>
                          <Button size="sm" onClick={() => setExportPreview(null)}>
                            {t('common.cancel')}
                          </Button>
                        </div>
                      </div>
                      <pre className="max-h-28 overflow-auto font-mono text-[11px] text-muted">{exportPreview.yaml}</pre>
                    </div>
                  )}

                  {failedCount === 0 && selectedRun.result?.ok && (
                    <div className="text-[11px] text-faint">
                      {t('projects.draftTest.sendsSummary', { count: selectedRun.result.sends.length })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {tab === 'trace' && (
            <div className="space-y-2">
              {!selectedRun?.result ? (
                <div className="text-faint">{t('projects.draftTest.empty')}</div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Chip tone="neutral">{t('projects.draftTest.mocked')}</Chip>
                      <span className="text-[11px] text-muted">{selectedRun.scenarioName}</span>
                    </div>
                    <Button size="sm" disabled={!onOpenPlayground} onClick={onOpenPlayground}>
                      {t('projects.draftTest.openPlayground')}
                    </Button>
                  </div>
                  <div className="h-44 overflow-hidden rounded border border-line">
                    <TracePane
                      events={selectedRun.result.events}
                      scope={selectedRun.id}
                      filter={traceFilter}
                      onFilter={setTraceFilter}
                      onRefresh={onRerunDraft}
                      refreshing={testing}
                      embedded
                      showMap={false}
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'compare' && (
            <div className="space-y-2">
              <div className="flex items-center justify-end">
                <Button size="sm" disabled={!onOpenPlayground} onClick={onOpenPlayground}>
                  {t('projects.draftTest.openPlayground')}
                </Button>
              </div>
              <div className="h-44 overflow-hidden rounded border border-line">
                <ComparePane
                  runs={playgroundRuns}
                  baseId={effectiveBaseId}
                  candId={effectiveCandId}
                  onSelectBase={setCompareBaseId}
                  onSelectCand={setCompareCandId}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
