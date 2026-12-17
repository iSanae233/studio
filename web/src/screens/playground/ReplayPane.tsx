// Replay & Eval pane: runs an `sandclave loop test` YAML scenario against the
// runtime's deterministic scenario runner and shows assertion + trace results.
import { useMemo, useState } from 'react'
import { CheckCircle2, FileCode2, Play, Sparkles, XCircle } from 'lucide-react'
import { errorMessage, type Client } from '@/api/client'
import { parse } from 'yaml'
import { downloadText } from '@/lib/format'
import { prompt } from '@/state/ui'
import { useAsync } from '@/lib/hooks'
import type { LoopTestResult } from '@/api/types'
import { Banner, Button, Chip, cx } from '@/components/ui'
import { CodeEditor } from '@/components/ui/CodeEditor'
import { t } from '@/i18n'
import type { TraceFilter } from './model'
import { buildSavedLoopTestRequest } from './draftTest'
import { portableScenario, starterScenarioYAML, traceDurationMs, type PlaygroundRun } from './replay'
import { TracePane } from './TracePane'

export function ReplayPane({
  client,
  agent,
  onReplace,
  yaml,
  onYaml,
  hasThreadEvents,
  onSeedFromThread,
  onRunRecorded,
}: {
  client: Client
  agent: string
  onReplace: (value: string) => void
  yaml: string
  onYaml: (next: string) => void
  hasThreadEvents: boolean
  onSeedFromThread: () => void
  onRunRecorded: (run: PlaygroundRun) => void
}) {
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const target = useMemo(() => {
    try {
      const value = parse(yaml)?.agent
      return typeof value === 'string' && value.trim() ? value.trim() : agent
    } catch {
      return ''
    }
  }, [agent, yaml])
  const [submitted, setSubmitted] = useState('')
  const [response, setResult] = useState<LoopTestResult | null>(null)
  const result = submitted === yaml ? response : null
  const source = result?.agent || target
  const { data } = useAsync((signal) => client.agent(source, signal), [client, source], { enabled: !!result })
  const agentDetail = data?.name === source ? data : undefined
  const [traceFilter, setTraceFilter] = useState<TraceFilter>('All events')

  const noChecks = result?.ok && result.assertions.length === 0
  const exportCLI = async () => {
    const path = await prompt({
      title: t('projects.exportScenario'), label: t('projects.loopPath'),
      subtitle: t('projects.exportHelp'), initial: './loop.ts', okLabel: t('projects.exportScenario'),
    })
    if (!path?.trim()) return
    try {
      await downloadText('scenario.yaml', portableScenario(yaml, path), 'application/yaml')
    } catch (err) { setError(errorMessage(err)); setSubmitted(yaml); setResult(null) }
  }
  const onRun = async () => {
    if (running) return
    setRunning(true)
    setSubmitted(yaml)
    setResult(null)
    setError('')
    try {
      const res = await client.runLoopTest(buildSavedLoopTestRequest(agent, yaml))
      setResult(res)
      const now = new Date()
      onRunRecorded({
        id: `replay:${now.getTime()}`,
        label: `${res.agent || agent} (${now.toLocaleTimeString()})`,
        source: 'replay',
        agent: res.agent || agent,
        createdAt: now.toISOString(),
        ok: res.ok,
        durationMs: traceDurationMs(res.events, res.duration_ms),
        sends: res.sends ?? [],
        ops: res.ops ?? [],
        events: res.events ?? [],
        assertions: res.assertions ?? [],
        yaml,
      })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-line px-2.5 py-2">
        <Button size="sm" icon={Sparkles} disabled={!hasThreadEvents || running} onClick={onSeedFromThread}>
          {t('playground.replayFromThread')}
        </Button>
        <Button size="sm" icon={FileCode2} disabled={running} onClick={() => onReplace(starterScenarioYAML(agent))}>
          {t('playground.replayTemplate')}
        </Button>
        <Button size="sm" disabled={running || !yaml.trim()} onClick={() => void exportCLI()}>
          {t('projects.exportScenario')}
        </Button>
        <div className="flex-1" />
        <Button variant="primary" size="sm" icon={Play} loading={running} onClick={() => void onRun()}>
          {running ? t('playground.replayRunning') : t('playground.replayRun')}
        </Button>
      </div>

      <div className="shrink-0 border-b border-line p-2">
        <div className="mb-1 break-all text-xs text-muted">{t('playground.target', { agent: source || '—' })}</div>
        <CodeEditor value={yaml} onChange={onYaml} language="yaml" lineWrapping className="h-[190px]" />
      </div>

      <div className="flex min-h-[140px] flex-1 flex-col overflow-y-auto p-2.5">
        {submitted !== yaml && (response || error) && <Banner tone="warning">{t('playground.stale')}</Banner>}
        {submitted === yaml && error && <Banner tone="danger">{error}</Banner>}

        {!response && !error && !running && (
          <p className="py-4 text-center text-sm leading-relaxed text-muted">{t('playground.replayNoResult')}</p>
        )}

        {result && (
          <div className="flex flex-col gap-3">
            <Banner tone={noChecks ? 'neutral' : result.ok ? 'success' : 'danger'}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {noChecks ? t('playground.noChecks') : result.ok ? t('playground.replayPass', { n: result.assertions.length }) : t('playground.replayFail')}
                </span>
                <div className="flex items-center gap-1.5">
                  <Chip>{t('playground.replayDuration', { ms: result.duration_ms })}</Chip>
                  <Chip>{t('playground.timeTravelOps', { n: result.ops.length })}</Chip>
                </div>
              </div>
              {result.error && <div className="mt-1 font-mono text-xs">{result.error}</div>}
            </Banner>

            {result.assertions.length > 0 && (
              <div className="flex flex-col gap-1">
                <div className="text-xs font-semibold text-faint">{t('playground.replayAssertions')}</div>
                {result.assertions.map((a, idx) => (
                  <div
                    key={`${a.kind}-${a.index}-${idx}`}
                    className={cx(
                      'flex items-start gap-2 rounded-ctl border px-2 py-1.5 text-xs',
                      a.ok ? 'border-line bg-bg/60 text-text' : 'border-danger/40 bg-tone-danger text-danger',
                    )}
                  >
                    {a.ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" /> : <XCircle className="mt-0.5 size-3.5 shrink-0 text-danger" />}
                    <div className="min-w-0 flex-1 font-mono">
                      <div className="truncate font-semibold">{`${a.kind}: ${a.expected}`}</div>
                      {!a.ok && (
                        <div className="mt-0.5 whitespace-pre-wrap break-words opacity-90">
                          {t('playground.replayExpectedActual', { expected: a.expected, actual: a.actual || '∅' })}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {result.sends.length > 0 && (
              <div className="flex flex-col gap-1">
                <div className="text-xs font-semibold text-faint">{t('playground.replaySends')}</div>
                {result.sends.map((s, idx) => (
                  <pre key={idx} className="whitespace-pre-wrap break-words rounded-ctl border border-line bg-bg/60 px-2.5 py-1.5 font-sans text-xs text-text">
                    {s}
                  </pre>
                ))}
              </div>
            )}

            {result.events.length > 0 && (
              <div className="flex min-h-[240px] flex-col rounded-ctl border border-line bg-surface">
                <div className="border-b border-line px-2.5 py-1.5 text-xs font-semibold text-faint">{t('playground.replayTrace')}</div>
                <TracePane
                  embedded
                  loopSource={
                    agentDetail
                      ? {
                          loop: agentDetail.loop,
                          loopFiles: agentDetail.loop_files,
                          loopEntry: agentDetail.loop_entry ?? agentDetail.files?.loop_entry,
                          capabilities: agentDetail.capabilities,
                        }
                      : undefined
                  }
                  events={result.events}
                  scope={`replay:${result.duration_ms}:${result.events.length}`}
                  filter={traceFilter}
                  onFilter={setTraceFilter}
                  onRefresh={() => void onRun()}
                  refreshing={running}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
