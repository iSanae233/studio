import { FileCode2, FlaskConical } from 'lucide-react'
import type { TraceEvent } from '@/api/types'
import { Button, Chip } from '@/components/ui'
import { t } from '@/i18n'
import { findCandidateCallSites, redactSensitiveText, type CandidateCallSite } from '../playground/replay'
import type { DraftTestRun } from './model'

export function InspectorPane({
  selectedRun,
  selectedEvent,
  loopFiles,
  onEditMock,
  onJumpCallSite,
}: {
  selectedRun: DraftTestRun | null
  selectedEvent: TraceEvent | null
  loopFiles: Record<string, string>
  onEditMock: (scenarioId: string) => void
  onJumpCallSite: (site: CandidateCallSite) => void
}) {
  const candidates = selectedEvent?.op ? findCandidateCallSites(loopFiles, selectedEvent.op) : []
  const redactedText = selectedEvent?.text ? redactSensitiveText(selectedEvent.text) : null

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 text-xs">
      {selectedRun ? (
        <div className="space-y-1.5 rounded border border-line bg-surface/40 p-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-text">{selectedRun.scenarioName}</span>
            <Chip tone={selectedRun.result?.ok ? 'success' : 'danger'}>
              {selectedRun.result?.ok ? t('projects.draftTest.passed') : t('projects.draftTest.failed')}
            </Chip>
            <Chip tone="neutral">{t('projects.draftTest.mocked')}</Chip>
          </div>
          <div className="font-mono text-[11px] text-faint">
            {t('projects.inspector.digest', { digest: selectedRun.digest })}
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            <Button size="sm" icon={FlaskConical} onClick={() => onEditMock(selectedRun.scenarioId)}>
              {t('projects.draftTest.editMock')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="text-faint">{t('projects.inspector.noRun')}</div>
      )}

      {selectedEvent ? (
        <div className="space-y-2 rounded border border-line bg-surface/40 p-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono font-semibold text-text">{selectedEvent.op || selectedEvent.kind}</span>
            <Chip tone={selectedEvent.ok ? 'success' : 'danger'}>
              {selectedEvent.ok ? 'ok' : 'err'}
            </Chip>
            {selectedEvent.turn && <span className="font-mono text-[11px] text-faint">{selectedEvent.turn}</span>}
          </div>
          {selectedEvent.err && <div className="font-mono text-[11px] text-danger">{selectedEvent.err}</div>}
          {redactedText && (
            <div className="space-y-1">
              {redactedText.redacted > 0 && (
                <Chip tone="warning">{t('projects.draftTest.redactedCount', { count: redactedText.redacted })}</Chip>
              )}
              <pre className="max-h-40 overflow-auto rounded border border-line bg-bg p-2 font-mono text-[11px] text-muted">
                {redactedText.text}
              </pre>
            </div>
          )}
          {candidates.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-faint">{t('projects.draftTest.candidateSites')}</div>
              {candidates.map((site, idx) => (
                <button
                  key={`${site.file}:${site.line}:${idx}`}
                  type="button"
                  onClick={() => onJumpCallSite(site)}
                  className="flex w-full items-center gap-1.5 rounded border border-line bg-bg px-2 py-1 text-left font-mono text-[11px] text-text hover:bg-hover"
                >
                  <FileCode2 className="size-3 shrink-0 text-accent" />
                  <span className="truncate">
                    {site.file}:{site.line} — {site.snippet}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="text-faint">{t('projects.inspector.selectEvent')}</div>
      )}
    </div>
  )
}
