import { useEffect, useState } from 'react'
import { AlertTriangle, Code2, Eye, Plus, Sparkles, Trash2 } from 'lucide-react'
import { Button, Chip, Modal } from '@/components/ui'
import { t } from '@/i18n'
import type { CompositionAnalysis, CompositionIntent } from '@/script/composition'
import { standardLoopsLibrarySource } from '@/script/standardLoops.generated'

export function ComposePanel({
  analysis,
  entry,
  activeFile,
  onOpenEntry,
  onAddTools,
  onPlanIntent,
  onJumpToConfig,
  onJumpToExpression,
}: {
  analysis: CompositionAnalysis
  entry: string
  activeFile?: string
  onOpenEntry?: () => void
  onAddTools: () => void
  onPlanIntent: (intent: CompositionIntent) => void
  onJumpToConfig?: () => void
  onJumpToExpression?: () => void
}) {
  const [implOpen, setImplOpen] = useState(false)
  const [roundsInput, setRoundsInput] = useState(String(analysis.chatCall?.maxToolRounds ?? 3))
  const [callsInput, setCallsInput] = useState(String(analysis.chatCall?.maxToolCalls ?? 8))

  useEffect(() => {
    setRoundsInput(String(analysis.chatCall?.maxToolRounds ?? 3))
    setCallsInput(String(analysis.chatCall?.maxToolCalls ?? 8))
  }, [analysis.chatCall?.maxToolCalls, analysis.chatCall?.maxToolRounds])

  const offered = new Set(analysis.chatCall?.tools ?? [])
  const onHelperFile = Boolean(activeFile && activeFile !== entry)

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 text-xs">
      {onHelperFile && onOpenEntry && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded border border-line bg-surface2 px-2.5 py-2">
          <span className="truncate text-muted">{entry}</span>
          <Button size="sm" onClick={onOpenEntry}>
            {t('projects.compose.openEntry')}
          </Button>
        </div>
      )}

      <section className="space-y-2 border-b border-line pb-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-text">{t('projects.compose.behavior')}</span>
          <Chip tone={analysis.mode === 'chat' ? 'accent' : 'neutral'}>
            {analysis.mode === 'chat' ? t('projects.compose.modeChat') : t('projects.compose.modeCustom')}
          </Chip>
        </div>
        {analysis.mode === 'chat' ? (
          <p className="text-muted">{t('projects.compose.modeChatHint')}</p>
        ) : (
          <p className="text-muted">{t('projects.compose.modeCustomHint')}</p>
        )}
        <div className="flex flex-wrap gap-1.5">
          {analysis.mode === 'chat' && (
            <Button
              size="sm"
              icon={Code2}
              disabled={!analysis.canExpand}
              onClick={() => onPlanIntent({ kind: 'expand-chat' })}
            >
              {t('projects.compose.expandChat')}
            </Button>
          )}
          <Button size="sm" icon={Eye} onClick={() => setImplOpen(true)}>
            {t('projects.compose.viewImpl')}
          </Button>
        </div>
      </section>

      <section className="space-y-2 border-b border-line py-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-text">{t('projects.compose.tools')}</span>
          <Button size="sm" icon={Plus} disabled={!analysis.compatibleTools} onClick={onAddTools}>
            {t('projects.compose.addTool')}
          </Button>
        </div>

        {analysis.registrations.tools.length === 0 ? (
          <p className="text-muted">{t('projects.compose.noTools')}</p>
        ) : (
          <div className="space-y-1.5">
            {analysis.registrations.tools.map((tool) => {
              const inChat = analysis.mode === 'chat' ? offered.has(tool.name) : true
              return (
                <div key={tool.id} className="flex items-center justify-between gap-2 rounded border border-line bg-bg px-2.5 py-1.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-text">{tool.id}</span>
                      <span className="font-mono text-[11px] text-faint">{tool.name}</span>
                      <Chip tone={tool.effect === 'read' ? 'neutral' : 'warning'}>{tool.effect}</Chip>
                    </div>
                    {!inChat && analysis.mode === 'chat' && (
                      <div className="mt-0.5 text-[11px] text-warning">{t('projects.compose.registeredNotOffered')}</div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {analysis.mode === 'chat' && !inChat && (
                      <Button
                        size="sm"
                        onClick={() =>
                          onPlanIntent({
                            kind: 'set-chat-tools',
                            tools: [...new Set([...(analysis.chatCall?.tools ?? []), tool.name])],
                          })
                        }
                      >
                        {t('projects.compose.offerInChat')}
                      </Button>
                    )}
                    {analysis.mode === 'chat' && inChat && (
                      <Button
                        size="sm"
                        icon={Trash2}
                        aria-label={t('projects.compose.removeFromChat')}
                        onClick={() => onPlanIntent({ kind: 'remove-from-chat', toolName: tool.name })}
                      />
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {analysis.mode === 'chat' && (
        <section className="space-y-2 border-b border-line py-3">
          <div className="font-semibold text-text">{t('projects.compose.limits')}</div>
          {analysis.chatCall?.dynamicFields.some((f) => f === 'maxToolRounds' || f === 'maxToolCalls') ? (
            <div className="flex items-center justify-between gap-2 rounded border border-line bg-bg px-2.5 py-2">
              <span className="text-muted">{t('projects.compose.computedLimit')}</span>
              {onJumpToExpression && (
                <Button size="sm" onClick={onJumpToExpression}>
                  {t('projects.compose.jumpExpression')}
                </Button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="block text-[11px] text-muted">{t('projects.compose.maxRounds')}</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={roundsInput}
                  onChange={(e) => setRoundsInput(e.target.value)}
                  className="h-7 w-full rounded border border-line bg-bg px-2 font-mono text-xs text-text"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-[11px] text-muted">{t('projects.compose.maxCalls')}</span>
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={callsInput}
                  onChange={(e) => setCallsInput(e.target.value)}
                  className="h-7 w-full rounded border border-line bg-bg px-2 font-mono text-xs text-text"
                />
              </label>
              <div className="col-span-2 flex justify-end">
                <Button
                  size="sm"
                  icon={Sparkles}
                  disabled={!analysis.compatibleLoops}
                  onClick={() =>
                    onPlanIntent({
                      kind: 'set-limits',
                      maxToolRounds: Number(roundsInput) || 3,
                      maxToolCalls: Number(callsInput) || 8,
                    })
                  }
                >
                  {t('projects.compose.reviewChanges')}
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {analysis.issues.length > 0 && (
        <section className="space-y-1.5 pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-text">{t('projects.compose.issues')}</span>
            {onJumpToConfig && (
              <Button size="sm" onClick={onJumpToConfig}>
                {t('projects.compose.openConfig')}
              </Button>
            )}
          </div>
          {analysis.issues.map((issue, idx) => (
            <div key={idx} className="flex items-start gap-2 rounded border border-line bg-bg px-2.5 py-1.5">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
              <span className="text-muted">{issue.message}</span>
            </div>
          ))}
        </section>
      )}

      <Modal open={implOpen} onClose={() => setImplOpen(false)} title={t('projects.compose.implTitle')} width={760}>
        <pre className="max-h-[60vh] overflow-auto rounded border border-line bg-bg p-3 font-mono text-[11px] text-text">
          {standardLoopsLibrarySource}
        </pre>
      </Modal>
    </div>
  )
}
